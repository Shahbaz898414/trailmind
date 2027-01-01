"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  CheckCircle2,
  Database,
  HardDrive,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";

import { useAuth } from "@/components/auth/auth-provider";
import {
  getSyncEngineState,
  subscribeSyncState,
  flushSyncQueue,
  type SyncEngineState,
} from "@/lib/offline/sync-engine";
import {
  formatBytes,
  getStorageEstimate,
} from "@/lib/offline/storage-manager";
import { getQueueCounts } from "@/lib/offline/mutation-queue";

const IDLE_ENGINE: SyncEngineState = { status: "idle", pending: 0, conflicts: 0 };

/**
 * Live monitor for what's actually happening on this device: sync engine
 * state, outbox counts, and browser storage usage. There is no background
 * "download" pipeline — trip data is mirrored by Firestore's offline cache
 * and the Dexie mirror, and that's what this screen reports honestly.
 */
export default function DownloadProgressMonitorPage() {
  const { user } = useAuth();
  const uid = user?.uid ?? null;

  const engine = useSyncExternalStore(
    subscribeSyncState,
    getSyncEngineState,
    () => IDLE_ENGINE
  );

  const [counts, setCounts] = useState<{ pending: number; conflicts: number }>({
    pending: 0,
    conflicts: 0,
  });
  const [storage, setStorage] = useState<string>("Calculating browser storage…");
  const [flushing, setFlushing] = useState(false);
  const [flushMsg, setFlushMsg] = useState<string | null>(null);

  const refreshCounts = () => {
    getQueueCounts()
      .then(setCounts)
      .catch(() => undefined);
  };

  useEffect(() => {
    let cancelled = false;
    refreshCounts();
    getStorageEstimate().then((est) => {
      if (cancelled || !est) return;
      setStorage(
        est.quotaBytes !== null
          ? `${formatBytes(est.usageBytes)} used of ${formatBytes(est.quotaBytes)} quota`
          : `${formatBytes(est.usageBytes)} used`
      );
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleFlush = async () => {
    if (!uid || flushing) return;
    setFlushing(true);
    setFlushMsg(null);
    try {
      const res = await flushSyncQueue(uid);
      if (res.status === "offline") {
        setFlushMsg("Offline — changes stay queued until the connection returns.");
      } else if (res.status === "unconfigured") {
        setFlushMsg("Backend not configured — nothing to sync.");
      } else if (res.status === "already-running") {
        setFlushMsg("A sync pass is already running.");
      } else {
        setFlushMsg(
          `Applied ${res.applied}. ${res.conflicts} conflict(s), ${res.permanent} permanent failure(s).`
        );
      }
    } catch (err) {
      setFlushMsg(err instanceof Error ? err.message : "Sync failed.");
    } finally {
      setFlushing(false);
      refreshCounts();
    }
  };

  return (
    <div className="w-full min-h-screen bg-surface">
      <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-8 flex flex-col gap-6">
        {/* Top Breadcrumb */}
        <div className="flex items-center justify-between">
          <Link
            href="/downloads"
            className="text-xs text-on-surface-variant hover:text-primary transition-colors flex items-center gap-1 font-semibold"
          >
            <ArrowLeft className="size-3.5" /> Back to Downloads Hub
          </Link>
          <span className="font-mono text-xs text-secondary font-bold">
            SYNC ENGINE MONITOR
          </span>
        </div>

        {/* Primary Status Card */}
        <div className="bg-white rounded-3xl border border-border shadow-xl p-6 sm:p-10 flex flex-col gap-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-border pb-6">
            <div className="flex flex-col gap-1">
              <span className="font-mono text-xs uppercase tracking-widest text-secondary font-bold">
                OFFLINE MIRROR & SYNC STATUS
              </span>
              <h1 className="font-heading text-2xl sm:text-3xl font-bold text-primary tracking-tight">
                {engine.status === "syncing"
                  ? `Syncing ${engine.processed} / ${engine.total}…`
                  : engine.status === "error"
                  ? "Sync error"
                  : counts.pending > 0
                  ? `${counts.pending} change(s) waiting to sync`
                  : "Everything synced"}
              </h1>
              <p className="text-xs text-on-surface-variant">
                {engine.status === "error"
                  ? engine.message
                  : "Trip data lives in Firestore, mirrored to this device's IndexedDB for offline reads."}
              </p>
            </div>

            <button
              type="button"
              onClick={handleFlush}
              disabled={!uid || flushing}
              className="px-4 py-2.5 rounded-xl bg-primary hover:bg-primary-container text-white text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-60"
            >
              <RefreshCw
                className={`size-4 ${flushing || engine.status === "syncing" ? "animate-spin" : ""}`}
              />
              <span>{flushing ? "Syncing…" : "Sync Now"}</span>
            </button>
          </div>

          {flushMsg && (
            <p className="text-xs font-semibold text-primary">{flushMsg}</p>
          )}

          {/* Status tiles */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2">
            <div className="p-4 rounded-xl bg-surface-container-low border border-border flex items-center justify-between">
              <div className="flex items-center gap-3">
                <RefreshCw className="size-5 text-primary" />
                <div>
                  <span className="font-semibold text-xs text-primary block">
                    Engine State
                  </span>
                  <span className="text-[11px] text-on-surface-variant capitalize">
                    {engine.status}
                  </span>
                </div>
              </div>
              <CheckCircle2
                className={`size-4 ${
                  engine.status === "error" ? "text-amber-600" : "text-emerald-600"
                }`}
              />
            </div>

            <div className="p-4 rounded-xl bg-surface-container-low border border-border flex items-center justify-between">
              <div className="flex items-center gap-3">
                <Database className="size-5 text-primary" />
                <div>
                  <span className="font-semibold text-xs text-primary block">
                    Outbox Queue
                  </span>
                  <span className="text-[11px] text-on-surface-variant">
                    {counts.pending} pending · {counts.conflicts} conflicted
                  </span>
                </div>
              </div>
              {counts.conflicts > 0 ? (
                <Link
                  href="/downloads/sync"
                  className="text-[11px] font-bold text-amber-700 underline"
                >
                  Resolve
                </Link>
              ) : (
                <CheckCircle2 className="size-4 text-emerald-600" />
              )}
            </div>

            <div className="p-4 rounded-xl bg-surface-container-low border border-border flex items-center justify-between">
              <div className="flex items-center gap-3">
                <HardDrive className="size-5 text-primary" />
                <div>
                  <span className="font-semibold text-xs text-primary block">
                    Browser Storage
                  </span>
                  <span className="text-[11px] text-on-surface-variant">{storage}</span>
                </div>
              </div>
              <ShieldCheck className="size-4 text-emerald-600" />
            </div>
          </div>

          <p className="text-[11px] text-on-surface-variant border-t border-border pt-4">
            This app has no large binary downloads (no map tiles, model weights, or audio
            bundles). Offline readiness means your records are mirrored in IndexedDB — see the
            Downloads Hub to mark trips offline-ready.
          </p>
        </div>
      </div>
    </div>
  );
}
