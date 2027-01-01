/**
 * Sync engine against the REAL Auth + Firestore emulators.
 *
 * What is proven here (no mocks — every assertion is a server-side truth):
 *   - queued creates are idempotent (existing remote doc = already applied)
 *   - a base-matched update applies and advances the conflict counter
 *   - a stale-base update is FLAGGED and remote data is never overwritten
 *   - resolveMutation("retry") then applies the local edit (the base markers
 *     are dropped — regression guard for the last-writer-wins contract)
 *   - resolveMutation("discard") keeps the remote data and drops the local edit
 *   - the same conflict flow for `updatedAt`-based entities (activities)
 *   - foreign-uid operations are never flushed
 *   - an offline device skips the pass honestly (status "offline")
 *   - a mid-pass failure while the device "goes offline" stops the pass
 *     (stoppedEarly) and the op is retried; after reconnect the same real
 *     server rejection is flagged `permanent:` instead of retrying forever
 *   - a queued document CREATE is flagged permanent (uploads need a connection)
 *
 * The Firebase config env vars below are set BEFORE any app module loads
 * (config.ts parses process.env once at import time) and point exclusively at
 * the local emulator — nothing here can reach a production project.
 */
import "fake-indexeddb/auto";

import assert from "node:assert/strict";
import net from "node:net";
import { describe, it, before, after } from "node:test";

process.env.NEXT_PUBLIC_FIREBASE_API_KEY = "demo-api-key";
process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN = "demo-trailmind.firebaseapp.com";
process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID = "demo-trailmind";
process.env.NEXT_PUBLIC_FIREBASE_APP_ID = "1:000000000000:web:emulator-test";
process.env.NEXT_PUBLIC_USE_FIREBASE_EMULATORS = "true";

const { getOfflineDb } = await import("../../src/lib/offline/db.ts");
const queue = await import("../../src/lib/offline/mutation-queue.ts");
const { flushSyncQueue } = await import("../../src/lib/offline/sync-engine.ts");
const { getFirebaseDb, getFirebaseAuth } = await import(
  "../../src/lib/firebase/client.ts"
);
const { timestampToIso } = await import("../../src/lib/firebase/firestore.ts");
const fs = await import("firebase/firestore");
const fbAuth = await import("firebase/auth");

async function waitForPort(port: number, timeoutMs = 60_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const open = await new Promise<boolean>((resolve) => {
      const socket = net.connect({ host: "127.0.0.1", port }, () => {
        socket.destroy();
        resolve(true);
      });
      socket.on("error", () => resolve(false));
    });
    if (open) return;
    if (Date.now() > deadline) {
      throw new Error(`Emulator port ${port} did not open in ${timeoutMs}ms`);
    }
    await new Promise((r) => setTimeout(r, 250));
  }
}

/** Temporarily forces `navigator.onLine`; returns a restore function. */
function setNavigatorOnline(value: boolean): () => void {
  const nav = globalThis.navigator as
    | (Navigator & { onLine?: boolean })
    | undefined;
  if (!nav) return () => {};
  const hadOwn = Object.prototype.hasOwnProperty.call(nav, "onLine");
  const prior = nav.onLine;
  Object.defineProperty(nav, "onLine", {
    value,
    configurable: true,
    writable: true,
  });
  return () => {
    if (hadOwn && prior !== undefined) {
      Object.defineProperty(nav, "onLine", {
        value: prior,
        configurable: true,
        writable: true,
      });
    } else {
      Reflect.deleteProperty(nav, "onLine");
    }
  };
}

/** Run-scoped ids so repeated runs against a long-lived emulator always
 *  create fresh documents (a plain set() on an existing doc is an UPDATE and
 *  the version rules would then reject it). */
const RUN = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
const tripId = (name: string) => `trip-${name}-${RUN}`;

/** A trip payload that satisfies every rule in firestore.rules validTrip(). */
function tripPayload(title: string): Record<string, unknown> {
  return {
    title,
    destination: "Kyoto",
    region: "Kansai",
    country: "Japan",
    countryCode: "JP",
    startDate: "2026-04-01",
    endDate: "2026-04-12",
    durationDays: 12,
    status: "upcoming",
    travelers: 2,
    offlineStatus: "not_downloaded",
    offlineSizeMb: 0,
    offlineReady: false,
    coverImage: "",
    heroImage: null,
    summary: "",
    terrainType: "",
    averageElevation: "",
    packWeightKg: 8.5,
    maxWeightKg: 12,
    satelliteSyncCadence: "",
    budget: { currency: "JPY", total: 0, spent: 0 },
    placesCount: 0,
    version: 1,
    createdAt: null,
    updatedAt: null,
  };
}

/** An activity payload that satisfies firestore.rules validActivity(). */
function activityPayload(
  overrides: Record<string, unknown> = {}
): Record<string, unknown> {
  return {
    day: 1,
    date: "2026-04-01",
    timeSlot: "09:00 – 10:00",
    title: "Morning hike",
    category: "Nature",
    location: "Kyoto",
    coordinates: "",
    duration: "",
    elevation: "",
    crowdLevel: "Moderate",
    status: "confirmed",
    image: null,
    description: "",
    solarEphemeris: null,
    notes: "",
    audioKey: "",
    order: 0,
    createdAt: null,
    updatedAt: null,
    ...overrides,
  };
}

describe("sync engine against the emulators", () => {
  let uid = "";

  function tripRef(id: string) {
    const db = getFirebaseDb();
    assert.ok(db, "Firestore is configured in this test");
    return fs.doc(db, "users", uid, "trips", id);
  }

  async function seedTrip(id: string, title: string, version = 1) {
    await fs.setDoc(tripRef(id), { ...tripPayload(title), version });
  }

  async function readTrip(id: string) {
    const snap = await fs.getDoc(tripRef(id));
    assert.ok(snap.exists(), `trip ${id} exists remotely`);
    return snap.data() as Record<string, unknown>;
  }

  /** Simulates a second device editing the same trip (version + 1). */
  async function bumpRemoteTrip(id: string, title: string) {
    await fs.updateDoc(tripRef(id), { title, version: fs.increment(1) });
  }

  async function pending() {
    return queue.listPendingMutations();
  }

  before(async () => {
    await waitForPort(8080);
    await waitForPort(9099);
    await getOfflineDb().syncQueue.clear();

    const email = `sync-${RUN}@trailmind.test`;
    const cred = await fbAuth.createUserWithEmailAndPassword(
      getFirebaseAuth(),
      email,
      "Sup3r-Secret!Pass"
    );
    uid = cred.user.uid;
  });

  after(async () => {
    await getOfflineDb().syncQueue.clear();
  });

  it("applies queued creates idempotently: existing remote wins, missing remote is created", async () => {
    await seedTrip(tripId("existing"), "Remote original");

    await queue.enqueueMutation({
      uid,
      entity: "trip",
      entityId: tripId("existing"),
      operation: "create",
      payload: tripPayload("Local attempt"),
    });
    await queue.enqueueMutation({
      uid,
      entity: "trip",
      entityId: tripId("new"),
      operation: "create",
      payload: tripPayload("Brand new"),
    });

    const res = await flushSyncQueue(uid);
    assert.deepEqual(res, {
      status: "ok",
      applied: 2,
      conflicts: 0,
      permanent: 0,
      stoppedEarly: false,
    });

    const existing = await readTrip(tripId("existing"));
    assert.equal(existing.title, "Remote original", "idempotent create must not overwrite remote");
    const created = await readTrip(tripId("new"));
    assert.equal(created.title, "Brand new");
    assert.equal(created.version, 1);
    assert.equal((await pending()).length, 0, "applied ops leave the outbox");
  });

  it("applies an update whose base version still matches and advances the counter", async () => {
    await seedTrip(tripId("update"), "Original");

    await queue.enqueueMutation({
      uid,
      entity: "trip",
      entityId: tripId("update"),
      operation: "update",
      payload: tripPayload("Renamed offline"),
      baseVersion: 1,
    });

    const res = await flushSyncQueue(uid);
    assert.equal(res.status, "ok");
    assert.equal(res.applied, 1);
    assert.equal(res.conflicts, 0);

    const remote = await readTrip(tripId("update"));
    assert.equal(remote.title, "Renamed offline");
    assert.equal(remote.version, 2, "version advanced by exactly one");
    assert.equal((await pending()).length, 0);
  });

  it("flags a version conflict without touching remote; retry then applies the local edit", async () => {
    const id = tripId("conflict");
    await seedTrip(id, "Base");
    await bumpRemoteTrip(id, "Changed elsewhere"); // v2 — another device

    const op = await queue.enqueueMutation({
      uid,
      entity: "trip",
      entityId: id,
      operation: "update",
      payload: tripPayload("My local edit"),
      baseVersion: 1, // the edit was based on v1 — stale now
    });

    let res = await flushSyncQueue(uid);
    assert.equal(res.applied, 0, "conflicted op is not applied");
    assert.equal(res.conflicts, 1);

    const [flagged] = await pending();
    assert.ok(flagged && flagged.id === op.id);
    assert.ok(
      (flagged.lastError ?? "").startsWith("conflict:"),
      `flagged as conflict, got: ${flagged.lastError}`
    );
    assert.ok(queue.isSkippedMutation(flagged), "skipped until resolved");

    let remote = await readTrip(id);
    assert.equal(remote.title, "Changed elsewhere", "conflict must never overwrite remote");

    // The user chose their local version (last-writer-wins).
    await queue.resolveMutation(op.id, "retry");
    res = await flushSyncQueue(uid);
    assert.equal(res.conflicts, 0);
    assert.equal(res.applied, 1, "retry applies after the base markers are dropped");

    remote = await readTrip(id);
    assert.equal(remote.title, "My local edit");
    assert.equal(remote.version, 3, "v2 + 1");
    assert.equal((await pending()).length, 0);
  });

  it("discard drops the local edit and keeps the remote data", async () => {
    const id = tripId("discard");
    await seedTrip(id, "Base");
    await bumpRemoteTrip(id, "Remote kept"); // v2

    const op = await queue.enqueueMutation({
      uid,
      entity: "trip",
      entityId: id,
      operation: "update",
      payload: tripPayload("Local discarded"),
      baseVersion: 1,
    });

    let res = await flushSyncQueue(uid);
    assert.equal(res.conflicts, 1);

    await queue.resolveMutation(op.id, "discard");
    res = await flushSyncQueue(uid);
    assert.deepEqual(res, {
      status: "ok",
      applied: 0,
      conflicts: 0,
      permanent: 0,
      stoppedEarly: false,
    });

    const remote = await readTrip(id);
    assert.equal(remote.title, "Remote kept");
    assert.equal(remote.version, 2, "remote untouched by the discarded edit");
    assert.equal((await pending()).length, 0);
  });

  it("flags an activity updatedAt conflict; retry applies after the base timestamp is dropped", async () => {
    const id = tripId("act");
    await seedTrip(id, "Trip for activities");
    const db = getFirebaseDb();
    assert.ok(db);
    const actRef = fs.doc(db, "users", uid, "trips", id, "itinerary", "act-1");
    // Real server timestamps (activityPayload defaults them to null, which
    // timestampToIso maps to "" — the conflict check needs a real base).
    await fs.setDoc(actRef, {
      ...activityPayload(),
      createdAt: fs.serverTimestamp(),
      updatedAt: fs.serverTimestamp(),
    });

    const first = await fs.getDoc(actRef);
    const baseUpdatedAt = timestampToIso(first.data()?.updatedAt);
    assert.ok(baseUpdatedAt, "seeded activity carries an updatedAt");

    // Another device edits the activity — updatedAt moves. An explicit
    // future timestamp guarantees the ISO differs from the base even if the
    // two writes land in the same millisecond.
    await fs.updateDoc(actRef, {
      title: "Changed elsewhere",
      updatedAt: fs.Timestamp.fromMillis(Date.now() + 60_000),
    });

    const op = await queue.enqueueMutation({
      uid,
      entity: "activity",
      entityId: "act-1",
      operation: "update",
      payload: { ...activityPayload({ title: "Local edit" }), tripId: id },
      baseUpdatedAt,
    });

    let res = await flushSyncQueue(uid);
    assert.equal(res.applied, 0);
    assert.equal(res.conflicts, 1);
    let remote = (await fs.getDoc(actRef)).data();
    assert.equal(remote?.title, "Changed elsewhere", "conflict must never overwrite remote");

    await queue.resolveMutation(op.id, "retry");
    res = await flushSyncQueue(uid);
    assert.equal(res.applied, 1);
    remote = (await fs.getDoc(actRef)).data();
    assert.equal(remote?.title, "Local edit");
    assert.equal((await pending()).length, 0);
  });

  it("never flushes operations that belong to a different user", async () => {
    const op = await queue.enqueueMutation({
      uid: "someone-else",
      entity: "trip",
      entityId: tripId("foreign"),
      operation: "update",
      payload: tripPayload("Not mine"),
      baseVersion: 1,
    });

    const res = await flushSyncQueue(uid);
    assert.equal(res.applied, 0, "foreign op not applied to this user's data");

    const remaining = await pending();
    assert.equal(remaining.length, 1, "foreign op stays queued for its owner");
    assert.equal(remaining[0].uid, "someone-else");
    await queue.removeMutation(op.id);
  });

  it("skips the pass honestly while the device reports offline", async () => {
    const op = await queue.enqueueMutation({
      uid,
      entity: "trip",
      entityId: tripId("offline"),
      operation: "update",
      payload: tripPayload("Queued for later"),
    });

    const restore = setNavigatorOnline(false);
    try {
      const res = await flushSyncQueue(uid);
      assert.deepEqual(res, {
        status: "offline",
        applied: 0,
        conflicts: 0,
        permanent: 0,
        stoppedEarly: false,
      });
      assert.equal((await pending()).length, 1, "queue untouched while offline");
    } finally {
      restore();
    }
    await queue.removeMutation(op.id);
  });

  it("stops the pass mid-way when the device goes offline, then flags the op permanent after reconnect", async () => {
    const id = tripId("transient");
    await seedTrip(id, "Seeded");

    const op1 = await queue.enqueueMutation({
      uid,
      entity: "trip",
      entityId: id,
      operation: "update",
      payload: tripPayload("First applies"),
    });
    // Distinct createdAt so op1 is guaranteed to run first (oldest-first).
    await new Promise((r) => setTimeout(r, 5));
    // The server will reject this one (invalid status enum → permission-denied).
    const op2 = await queue.enqueueMutation({
      uid,
      entity: "trip",
      entityId: id,
      operation: "update",
      payload: { ...tripPayload("Never applies"), status: "teleporting" },
    });

    // flushSyncQueue's online entry-check runs synchronously; flipping the
    // flag right after the call means the pass STARTS online and the device
    // "goes offline mid-pass" — exactly the documented transient scenario.
    const pass = flushSyncQueue(uid);
    const restore = setNavigatorOnline(false);
    let res;
    try {
      res = await pass;
    } finally {
      restore();
    }

    assert.equal(res.status, "ok");
    assert.equal(res.applied, 1, "op1 was applied before the failure");
    assert.equal(res.stoppedEarly, true, "transient failure stops the pass");
    assert.equal(res.permanent, 0);

    const remote = await readTrip(id);
    assert.equal(remote.title, "First applies");

    const remaining = await pending();
    assert.equal(remaining.length, 1, "op2 kept for a later retry");
    assert.equal(remaining[0].id, op2.id);
    assert.equal(remaining[0].attempts, 1, "attempt recorded honestly");
    assert.ok(
      !(remaining[0].lastError ?? "").startsWith("permanent:"),
      "still eligible while the failure looks transient"
    );

    // Back online: the same op fails again — now it is a real server rejection.
    const res2 = await flushSyncQueue(uid);
    assert.equal(res2.applied, 0);
    assert.equal(res2.permanent, 1, "repeated real rejection is surfaced, not retried forever");
    const [flagged] = await pending();
    assert.ok(flagged && flagged.id === op2.id);
    assert.ok(
      (flagged.lastError ?? "").startsWith("permanent:"),
      `flagged permanent, got: ${flagged.lastError}`
    );
    assert.equal(flagged.attempts, 2);
    assert.ok(op1.id !== flagged.id, "op1 already left the outbox");

    await queue.removeMutation(flagged.id);
  });

  it("flags a queued document creation as permanent (uploads genuinely need a connection)", async () => {
    const op = await queue.enqueueMutation({
      uid,
      entity: "document",
      entityId: `doc-${RUN}`,
      operation: "create",
      payload: {},
    });

    const res = await flushSyncQueue(uid);
    assert.equal(res.permanent, 1);
    assert.equal(res.applied, 0);

    const [flagged] = await pending();
    assert.ok(flagged && flagged.id === op.id);
    assert.ok(
      (flagged.lastError ?? "").startsWith("permanent:"),
      `flagged permanent, got: ${flagged.lastError}`
    );
    await queue.removeMutation(op.id);
  });
});
