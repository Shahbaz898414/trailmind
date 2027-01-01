"use client";

import { useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  Check,
  CheckCircle2,
  GitMerge,
  RefreshCw,
  ShieldAlert,
  Split,
  X,
} from "lucide-react";

import { useAuth } from "@/components/auth/auth-provider";
import { useAsyncResource } from "@/hooks/use-async-resource";
import { flushSyncQueue, type FlushResult } from "@/lib/offline/sync-engine";
import {
  isConflictFlagged,
  listPendingMutations,
  resolveMutation,
} from "@/lib/offline/mutation-queue";
import type { SyncOperation } from "@/types/travel";

/**
 * Conflict & pending-change resolution — reads the REAL outbox
 * (`syncQueue` in IndexedDB). Flagged conflicts are skipped by the sync
 * engine until the user picks retry (apply my local change) or discard
 * (keep the remote version).
 */
export default function ConflictResolutionPage() {
  const { user } = useAuth();
  const uid = user?.uid ?? null;

  const [reloadKey, setReloadKey] = useState(0);
  const [busyOpId, setBusyOpId] = useState<string | null>(null);
  const [commitState, setCommitState] = useState<"idle" | "syncing" | "done" | "error">(
    "idle"
  );
  const [commitResult, setCommitResult] = useState<string | null>(null);

  const queueKey = uid ? `sync-queue:${uid}:${reloadKey}` : null;
  const { data: ops, loading, error } = useAsyncResource<SyncOperation[]>(
    queueKey,
    async () => listPendingMutations()
  );

  const allOps = ops ?? [];
  const conflicts = allOps.filter((isConflictFlagged));
  const others = allOps.filter((op) => !isConflictFlagged(op));
  const pendingCount = conflicts.length;

  const handleResolve = async (
    op: SyncOperation,
    resolution: "retry" | "discard"
  ) => {
    if (busyOpId) return;
    setBusyOpId(op.id);
    try {
      await resolveMutation(op.id, resolution);
      setReloadKey((k) => k + 1);
    } finally {
      setBusyOpId(null);
    }
  };

  const handleCommit = async () => {
    if (!uid || commitState === "syncing") return;
    setCommitState("syncing");
    setCommitResult(null);
    try {
      const res: FlushResult = await flushSyncQueue(uid);
      if (res.status === "offline") {
        setCommitState("error");
        setCommitResult(
          "You're offline — changes stay queued and will sync automatically on reconnect."
        );
      } else if (res.status === "unconfigured") {
        setCommitState("error");
        setCommitResult(
          "Backend not configured — nothing can sync until Firebase credentials are set."
        );
      } else if (res.status === "already-running") {
        setCommitState("done");
        setCommitResult("A sync pass is already running.");
      } else {
        setCommitState("done");
        setCommitResult(
          `Applied ${res.applied} change(s). ${
            res.conflicts
              ? `${res.conflicts} conflict(s) need review below.`
              : ""
          } ${res.permanent ? `${res.permanent} permanently failed.` : ""} ${
            res.stoppedEarly
              ? "Stopped early (network hiccup — will retry)."
              : ""
          }`.trim()
        );
      }
      setReloadKey((k) => k + 1);
    } catch (err) {
      setCommitState("error");
      setCommitResult(
        err instanceof Error ? err.message : "Sync failed — will retry later."
      );
    }
  };

  return (
    <div className="w-full min-h-screen bg-surface">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 flex flex-col gap-6">
        {/* Top Breadcrumb */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs text-on-surface-variant font-mono">
            <Link href="/downloads" className="hover:text-primary transition-colors flex items-center gap-1 font-semibold">
              <ArrowLeft className="size-3.5" /> Downloads Hub
            </Link>
            <span>/</span>
            <span className="text-primary font-bold">Sync Queue & Conflicts</span>
          </div>
        </div>

        {/* Header Banner */}
        <div className="bg-white rounded-2xl border border-border shadow-sm p-6 sm:p-8 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div className="flex flex-col gap-1.5 max-w-2xl">
            <div className="flex items-center gap-2">
              <span className="px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-900 text-xs font-bold font-mono">
                {conflicts.length > 0
                  ? `${conflicts.length} CONFLICT(S) NEED REVIEW`
                  : "NO FLAGGED CONFLICTS"}
              </span>
              <span className="text-xs text-secondary font-bold">
                {allOps.length} operation(s) queued
              </span>
            </div>
            <h1 className="font-heading text-2xl sm:text-3xl font-bold text-primary tracking-tight">
              Sync Queue & Conflict Resolution
            </h1>
            <p className="text-xs text-on-surface-variant leading-relaxed">
              Changes made while offline are queued here. Conflicts (the server changed the
              same record since your edit) are held until you choose: retry applies your local
              version; discard keeps the server&apos;s version.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={handleCommit}
              disabled={!uid || commitState === "syncing"}
              className="px-5 py-2.5 rounded-xl bg-primary hover:bg-primary-container text-white text-xs font-bold shadow-md transition-all flex items-center gap-2 cursor-pointer disabled:opacity-70"
            >
              <RefreshCw
                className={`size-4 ${commitState === "syncing" ? "animate-spin" : ""}`}
              />
              <span>
                {commitState === "syncing"
                  ? "Syncing…"
                  : `Sync Now (${allOps.length} queued)`}
              </span>
            </button>
          </div>
        </div>

        {commitResult && (
          <div
            className={`p-3.5 rounded-xl border text-xs font-semibold flex items-center gap-2 ${
              commitState === "error"
                ? "bg-red-50 border-red-200 text-red-800"
                : "bg-secondary-fixed/50 border-primary/20 text-primary"
            }`}
          >
            {commitState === "error" ? (
              <ShieldAlert className="size-4 shrink-0" />
            ) : (
              <CheckCircle2 className="size-4 shrink-0" />
            )}
            <span>{commitResult}</span>
          </div>
        )}

        {loading && (
          <div className="bg-white rounded-2xl border border-border p-8 text-center text-sm text-on-surface-variant">
            Loading sync queue…
          </div>
        )}

        {error && (
          <div className="bg-white rounded-2xl border border-border p-8 text-center">
            <p className="text-sm text-error font-semibold">{error}</p>
            <p className="text-xs text-on-surface-variant mt-1">
              The offline store may be unavailable in this browser.
            </p>
          </div>
        )}

        {!loading && !error && allOps.length === 0 && (
          <div className="bg-white rounded-2xl border border-border p-10 text-center flex flex-col items-center gap-3">
            <CheckCircle2 className="size-8 text-emerald-600" />
            <div>
              <h3 className="font-heading text-lg font-bold text-primary">
                Queue is empty
              </h3>
              <p className="text-sm text-on-surface-variant mt-1">
                Every change has reached Firestore — nothing is waiting and no conflicts are
                flagged.
              </p>
            </div>
          </div>
        )}

        {/* Flagged Conflicts */}
        {conflicts.length > 0 && (
          <div className="flex flex-col gap-4">
            <h2 className="font-heading text-xl font-bold text-primary">
              Conflicts — Your Decision Needed ({conflicts.length})
            </h2>

            <div className="flex flex-col gap-4">
              {conflicts.map((op) => (
                <div
                  key={op.id}
                  className="bg-white rounded-2xl border border-amber-300 p-6 shadow-sm flex flex-col gap-4"
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-border/60 pb-3">
                    <div>
                      <h3 className="font-heading font-bold text-base text-primary">
                        {op.entity} · {op.entityId.slice(0, 12)}…
                      </h3>
                      <span className="text-xs text-on-surface-variant font-mono">
                        {op.operation.toUpperCase()} queued {op.createdAt.slice(0, 16).replace("T", " ")}{" "}
                        · {op.attempts} attempt(s)
                      </span>
                    </div>
                    <span className="px-3 py-1 rounded-full text-xs font-bold font-mono bg-amber-100 text-amber-900">
                      Server changed this record first
                    </span>
                  </div>

                  <p className="text-xs text-on-surface-variant font-mono break-all">
                    {op.lastError}
                  </p>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="p-4 rounded-xl border-2 border-border bg-surface-container-low flex flex-col justify-between gap-3">
                      <div className="flex flex-col gap-1">
                        <span className="font-mono font-bold text-primary uppercase text-xs">
                          Your local change
                        </span>
                        <p className="font-mono text-xs text-on-surface-variant mt-1 break-all">
                          {op.payload
                            ? JSON.stringify(op.payload).slice(0, 240)
                            : "(change payload)"}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleResolve(op, "retry")}
                        disabled={busyOpId !== null}
                        className="w-full py-2.5 rounded-lg bg-primary hover:bg-primary-container text-white text-xs font-bold transition-colors disabled:opacity-60 flex items-center justify-center gap-1.5"
                      >
                        <Split className="size-3.5" />
                        Retry — apply my version
                      </button>
                    </div>

                    <div className="p-4 rounded-xl border-2 border-border bg-surface-container-low flex flex-col justify-between gap-3">
                      <div className="flex flex-col gap-1">
                        <span className="font-mono font-bold text-blue-900 uppercase text-xs">
                          Server version
                        </span>
                        <p className="font-mono text-xs text-on-surface-variant mt-1 break-all">
                          The record in Firestore as of the failed attempt. Keeping it drops
                          your queued edit.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleResolve(op, "discard")}
                        disabled={busyOpId !== null}
                        className="w-full py-2.5 rounded-lg bg-white border border-border hover:bg-surface-container text-on-surface text-xs font-bold transition-colors disabled:opacity-60 flex items-center justify-center gap-1.5"
                      >
                        <X className="size-3.5" />
                        Discard — keep server version
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Other pending (non-conflict) operations */}
        {others.length > 0 && (
          <div className="flex flex-col gap-4">
            <h2 className="font-heading text-xl font-bold text-primary">
              Waiting to Sync ({others.length})
            </h2>
            <div className="bg-white rounded-2xl border border-border shadow-sm divide-y divide-border">
              {others.map((op) => (
                <div
                  key={op.id}
                  className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                >
                  <div className="flex items-center gap-2">
                    <GitMerge className="size-4 text-secondary shrink-0" />
                    <span className="font-semibold text-primary">
                      {op.entity} · {op.operation.toUpperCase()}
                    </span>
                    <span className="font-mono text-on-surface-variant break-all">
                      {op.entityId.slice(0, 16)}…
                    </span>
                  </div>
                  <span className="font-mono text-on-surface-variant shrink-0">
                    {op.attempts > 0
                      ? `${op.attempts} attempt(s)${op.lastError ? ` — ${op.lastError.slice(0, 80)}` : ""}`
                      : `queued ${op.createdAt.slice(0, 16).replace("T", " ")}`}
                  </span>
                </div>
              ))}
            </div>
            <p className="text-[11px] text-on-surface-variant flex items-center gap-1.5">
              <Check className="size-3.5 text-emerald-600" />
              These apply automatically the next time the sync engine runs while online.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
