/**
 * Sync engine with no Firebase configuration: the honest "unconfigured"
 * outcome instead of pretending anything synced. Env is deliberately NOT
 * set in this file — each test file runs in its own process.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

describe("sync engine without configuration", () => {
  it("flushSyncQueue reports unconfigured and applies nothing", async () => {
    const { flushSyncQueue } = await import("../src/lib/offline/sync-engine.ts");
    const res = await flushSyncQueue("any-user");
    assert.deepEqual(res, {
      status: "unconfigured",
      applied: 0,
      conflicts: 0,
      permanent: 0,
      stoppedEarly: false,
    });
  });

  it("engine state starts idle with zero counters", async () => {
    const { getSyncEngineState } = await import(
      "../src/lib/offline/sync-engine.ts"
    );
    const state = getSyncEngineState();
    assert.equal(state.status, "idle");
    if (state.status === "idle") {
      assert.equal(state.pending, 0);
      assert.equal(state.conflicts, 0);
    }
  });

  it("subscribeSyncState fires immediately with the current state", async () => {
    const { subscribeSyncState } = await import(
      "../src/lib/offline/sync-engine.ts"
    );
    let seen: string | null = null;
    const unsubscribe = subscribeSyncState((s) => {
      seen = s.status;
    });
    unsubscribe();
    assert.equal(seen, "idle");
  });
});
