/**
 * Mutation queue (outbox) contract tests — Dexie `syncQueue` against a real
 * in-memory IndexedDB (fake-indexeddb). No mocks: the actual queue module and
 * the actual Dexie schema are exercised.
 */
import "fake-indexeddb/auto";

import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";

import { getOfflineDb } from "../src/lib/offline/db.ts";
import {
  enqueueMutation,
  flagMutationConflict,
  getQueueCounts,
  isConflictFlagged,
  isSkippedMutation,
  listPendingMutations,
  recordMutationFailure,
  removeMutation,
  resolveMutation,
} from "../src/lib/offline/mutation-queue.ts";

const UID = "user-queue-test";

beforeEach(async () => {
  await getOfflineDb().syncQueue.clear();
});

describe("mutation queue", () => {
  it("enqueue stores the operation with honest initial state", async () => {
    const op = await enqueueMutation({
      uid: UID,
      entity: "trip",
      entityId: "trip-1",
      operation: "update",
      payload: { title: "Changed offline" },
      baseVersion: 3,
    });

    assert.equal(op.attempts, 0);
    assert.equal(op.lastError, undefined);
    assert.equal(op.baseVersion, 3);
    assert.ok(!Number.isNaN(Date.parse(op.createdAt)), "createdAt is ISO");

    const pending = await listPendingMutations();
    assert.equal(pending.length, 1);
    assert.equal(pending[0].id, op.id);
    assert.equal(pending[0].uid, UID);
  });

  it("listPendingMutations returns operations oldest-first", async () => {
    await getOfflineDb().syncQueue.bulkPut([
      {
        id: "op-later",
        uid: UID,
        entity: "trip",
        entityId: "t",
        operation: "update",
        createdAt: "2026-01-02T00:00:00.000Z",
        attempts: 0,
        payload: {},
      },
      {
        id: "op-earlier",
        uid: UID,
        entity: "trip",
        entityId: "t",
        operation: "update",
        createdAt: "2026-01-01T00:00:00.000Z",
        attempts: 0,
        payload: {},
      },
    ]);

    const pending = await listPendingMutations();
    assert.deepEqual(
      pending.map((op) => op.id),
      ["op-earlier", "op-later"]
    );
  });

  it("filters by entity when asked", async () => {
    await enqueueMutation({
      uid: UID,
      entity: "trip",
      entityId: "t1",
      operation: "create",
      payload: {},
    });
    await enqueueMutation({
      uid: UID,
      entity: "activity",
      entityId: "a1",
      operation: "create",
      payload: { tripId: "t1" },
    });

    const trips = await listPendingMutations("trip");
    assert.equal(trips.length, 1);
    assert.equal(trips[0].entity, "trip");
  });

  it("recordMutationFailure keeps the op for retry with attempts + honest error", async () => {
    const op = await enqueueMutation({
      uid: UID,
      entity: "trip",
      entityId: "t1",
      operation: "update",
      payload: { title: "x" },
    });

    await recordMutationFailure(op, "network is down");

    const [stored] = await listPendingMutations();
    assert.equal(stored.attempts, 1);
    assert.equal(stored.lastError, "network is down");
    assert.ok(!isConflictFlagged(stored), "transient failure is not a conflict");
    assert.ok(!isSkippedMutation(stored), "transient failure stays eligible for retry");
  });

  it("flagMutationConflict marks the op skipped until the user resolves it", async () => {
    const op = await enqueueMutation({
      uid: UID,
      entity: "trip",
      entityId: "t1",
      operation: "update",
      payload: { title: "x" },
      baseVersion: 1,
    });

    await flagMutationConflict(op, "remote version 2 moved past 1");

    const [stored] = await listPendingMutations();
    assert.ok(isConflictFlagged(stored));
    assert.ok(isSkippedMutation(stored));
    assert.ok(stored.lastError?.startsWith("conflict:"));

    const counts = await getQueueCounts();
    assert.deepEqual(counts, { pending: 1, conflicts: 1 });
  });

  it('resolveMutation "retry" clears the conflict AND the base markers so the next pass can actually apply', async () => {
    const op = await enqueueMutation({
      uid: UID,
      entity: "trip",
      entityId: "t1",
      operation: "update",
      payload: { title: "Local wins" },
      baseVersion: 1,
      baseUpdatedAt: "2026-04-01T10:00:00.000Z",
    });
    await flagMutationConflict(op, "remote version 2 moved past 1");

    await resolveMutation(op.id, "retry");

    const [stored] = await listPendingMutations();
    assert.equal(stored.lastError, undefined, "conflict flag cleared");
    assert.equal(stored.attempts, 0, "attempt counter reset");
    // Regression guard: if the base markers survived, the engine would re-run
    // the same base check and flag the identical conflict forever — the local
    // change could never apply despite the user choosing "retry".
    assert.equal(stored.baseVersion, undefined, "base version dropped (last-writer-wins)");
    assert.equal(stored.baseUpdatedAt, undefined, "base timestamp dropped");
    assert.ok(!isSkippedMutation(stored), "eligible for the next flush");
  });

  it('resolveMutation "discard" drops the queued change (remote wins)', async () => {
    const op = await enqueueMutation({
      uid: UID,
      entity: "trip",
      entityId: "t1",
      operation: "update",
      payload: { title: "Dropped" },
      baseVersion: 1,
    });
    await flagMutationConflict(op, "remote moved");

    await resolveMutation(op.id, "discard");

    assert.equal((await listPendingMutations()).length, 0);
    assert.deepEqual(await getQueueCounts(), { pending: 0, conflicts: 0 });
  });

  it("resolveMutation on a missing id is a no-op (no throw)", async () => {
    await resolveMutation("does-not-exist", "retry");
    assert.equal((await listPendingMutations()).length, 0);
  });

  it("removeMutation deletes a completed operation", async () => {
    const op = await enqueueMutation({
      uid: UID,
      entity: "trip",
      entityId: "t1",
      operation: "create",
      payload: {},
    });
    await removeMutation(op.id);
    assert.equal((await listPendingMutations()).length, 0);
  });

  it("getQueueCounts counts pending and conflicted ops independently", async () => {
    const a = await enqueueMutation({
      uid: UID,
      entity: "trip",
      entityId: "a",
      operation: "update",
      payload: {},
    });
    await enqueueMutation({
      uid: UID,
      entity: "activity",
      entityId: "b",
      operation: "update",
      payload: {},
    });
    const c = await enqueueMutation({
      uid: UID,
      entity: "trip",
      entityId: "c",
      operation: "update",
      payload: {},
    });
    await flagMutationConflict(a, "conflict: remote moved");
    await flagMutationConflict(c, "conflict: remote moved");

    assert.deepEqual(await getQueueCounts(), { pending: 3, conflicts: 2 });
  });

  it("enqueue fails honestly when IndexedDB is unavailable", async () => {
    const hadOwn = Object.prototype.hasOwnProperty.call(globalThis, "indexedDB");
    const prior = (globalThis as { indexedDB?: IDBFactory }).indexedDB;
    Reflect.deleteProperty(globalThis, "indexedDB");
    try {
      await assert.rejects(
        enqueueMutation({
          uid: UID,
          entity: "trip",
          entityId: "t1",
          operation: "create",
          payload: {},
        }),
        /IndexedDB is unavailable/
      );
    } finally {
      if (hadOwn && prior !== undefined) {
        Reflect.set(globalThis, "indexedDB", prior);
      }
    }
  });
});
