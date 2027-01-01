"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import {
  ArrowRight,
  CheckCircle2,
  CloudDownload,
  Cpu,
  Database,
  Download,
  FileCheck,
  HardDrive,
  Layers,
  MapPin,
  Mountain,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  Zap,
} from "lucide-react";

import { useAuth } from "@/components/auth/auth-provider";
import { useAsyncResource } from "@/hooks/use-async-resource";
import { flushSyncQueue } from "@/lib/offline/sync-engine";
import { formatBytes, getStorageEstimate } from "@/lib/offline/storage-manager";
import {
  getDeviceModelState,
  subscribeDeviceModelState,
} from "@/lib/ai/hybrid-model";
import {
  listTrips,
  updateTrip,
  type TripRecord,
} from "@/services/trips";

type Pack = {
  tripId: string;
  name: string;
  region: string;
  sizeMb: number;
  status: "ready" | "downloading" | "sync_required" | "not_downloaded";
  version: string;
  lastUpdated: string;
  offlineReady: boolean;
};

const IDLE_MODEL_STATE = { status: "idle" as const };

export default function DownloadsPage() {
  const { user } = useAuth();
  const uid = user?.uid ?? null;

  const [reloadKey, setReloadKey] = useState(0);
  const [packActionError, setPackActionError] = useState<string | null>(null);
  const [busyTripId, setBusyTripId] = useState<string | null>(null);
  const deviceModel = useSyncExternalStore(
    subscribeDeviceModelState,
    getDeviceModelState,
    () => IDLE_MODEL_STATE
  );

  const tripsKey = uid ? `downloads-trips:${uid}:${reloadKey}` : null;
  const { data: dbTrips } = useAsyncResource<TripRecord[]>(tripsKey, async () => {
    if (!uid) return [];
    const page = await listTrips(uid, { pageSize: 50 });
    return page.items;
  });

  const [isSyncing, setIsSyncing] = useState(false);
  const [syncLabel, setSyncLabel] = useState("Sync All Trips Now");
  const [storageMetrics, setStorageMetrics] = useState<{
    usedLabel: string;
    percent: number;
    detail: string;
  }>({
    usedLabel: "0 B",
    percent: 0,
    detail: "Calculating browser storage quota…",
  });

  useEffect(() => {
    let cancelled = false;
    getStorageEstimate().then((est) => {
      if (!cancelled && est) {
        const pct = est.quotaBytes
          ? Math.min(100, Math.round((est.usageBytes / est.quotaBytes) * 100))
          : 0;
        setStorageMetrics({
          usedLabel:
            est.quotaBytes !== null
              ? `${formatBytes(est.usageBytes)} / ${formatBytes(est.quotaBytes)}`
              : formatBytes(est.usageBytes),
          percent: pct,
          detail:
            est.quotaBytes !== null
              ? `${pct}% Utilized • ${formatBytes(Math.max(0, est.quotaBytes - est.usageBytes))} Free`
              : `${formatBytes(est.usageBytes)} used`,
        });
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const basePacks: Pack[] = (dbTrips ?? []).map((t) => ({
    tripId: t.id,
    name: t.title,
    region: t.region || t.destination,
    sizeMb: t.offlineSizeMb,
    status:
      t.offlineStatus === "downloaded"
        ? "ready"
        : t.offlineStatus === "downloading"
        ? "downloading"
        : t.offlineStatus === "sync_required"
        ? "sync_required"
        : "not_downloaded",
    version: `v${t.version}.0`,
    lastUpdated: t.updatedAt.slice(0, 10),
    offlineReady: t.offlineReady,
  }));

  const packs = basePacks;

  const handleSyncAll = async () => {
    setIsSyncing(true);
    setSyncLabel("Synchronizing Storage Packages...");
    try {
      if (user?.uid) {
        const res = await flushSyncQueue(user.uid);
        const pending = res.conflicts + res.permanent;
        setSyncLabel(
          pending > 0
            ? `Synced ${res.applied} (${pending} pending)`
            : "All Packages Synchronized"
        );
      } else {
        setSyncLabel("Sign in to sync");
      }
    } catch {
      setSyncLabel("Offline — Queued for Reconnect");
    } finally {
      setTimeout(() => {
        setIsSyncing(false);
        setSyncLabel("Sync All Trips Now");
      }, 2000);
    }
  };

  /**
   * "Download pack" is real: it flips the trip's `offlineStatus` to
   * `downloaded` in Firestore (and the Dexie mirror), which is what the
   * rest of the app reads for offline readiness. There is no large binary
   * bundle — the mirrored trip data itself is what stays available offline.
   */
  const handleDownload = async (tripId: string) => {
    if (!uid || busyTripId) return;
    setBusyTripId(tripId);
    setPackActionError(null);
    try {
      await updateTrip(uid, tripId, { offlineStatus: "downloaded" });
      setReloadKey((k) => k + 1);
    } catch (err) {
      setPackActionError(
        err instanceof Error ? err.message : "Could not mark the trip offline-ready."
      );
    } finally {
      setBusyTripId(null);
    }
  };

  const handleDelete = async (tripId: string) => {
    if (!uid || busyTripId) return;
    setBusyTripId(tripId);
    setPackActionError(null);
    try {
      await updateTrip(uid, tripId, { offlineStatus: "not_downloaded" });
      setReloadKey((k) => k + 1);
    } catch (err) {
      setPackActionError(
        err instanceof Error ? err.message : "Could not update the trip."
      );
    } finally {
      setBusyTripId(null);
    }
  };

  return (
    <div className="w-full min-h-screen bg-surface">
      <div className="max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 py-6 flex flex-col gap-8">
        {/* Header Section */}
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 pt-2">
          <div className="flex flex-col gap-1.5 max-w-2xl">
            <div className="flex items-center gap-2">
              <span className="px-2.5 py-0.5 rounded-full bg-secondary-fixed text-on-secondary-fixed text-xs font-semibold uppercase tracking-wider flex items-center gap-1.5">
                <span className="size-1.5 rounded-full bg-primary animate-pulse" />
                Offline-first storage
              </span>
              <span className="text-xs text-on-surface-variant font-mono">• TRIP MIRROR</span>
            </div>
            <h1 className="font-heading text-3xl sm:text-4xl font-bold text-primary tracking-tight">
              Offline Downloads & Storage Telemetry
            </h1>
            <p className="text-sm text-on-surface-variant leading-relaxed">
              See which trips are mirrored on this device, mark them offline-ready, and flush
              the pending sync queue before you leave coverage.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <Link
              href="/downloads/checklist"
              className="px-4 py-2.5 rounded-lg bg-white border border-border text-on-surface hover:bg-surface-container text-xs font-semibold shadow-sm transition-colors flex items-center gap-2"
            >
              <FileCheck className="size-4 text-primary" />
              <span>Pre-Flight Gate</span>
            </Link>

            <Link
              href="/downloads/sync"
              className="px-4 py-2.5 rounded-lg bg-surface-container hover:bg-surface-container-high text-primary text-xs font-semibold transition-colors flex items-center gap-2"
            >
              <RefreshCw className="size-4" />
              <span>Conflict Resolution</span>
            </Link>

            <button
              type="button"
              onClick={handleSyncAll}
              disabled={isSyncing}
              className="flex items-center gap-2 px-4 py-2.5 rounded-lg bg-primary hover:bg-primary-container text-white text-xs font-semibold shadow-md transition-all active:scale-95 cursor-pointer disabled:opacity-80"
            >
              <RefreshCw className={`size-4 ${isSyncing ? "animate-spin" : ""}`} />
              <span>{syncLabel}</span>
            </button>
          </div>
        </div>

        {/* Top Telemetry Bar (4 metrics cards) */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="bg-white p-5 rounded-2xl border border-border shadow-sm flex flex-col justify-between gap-3">
            <div className="flex items-start justify-between">
              <div>
                <span className="text-xs text-on-surface-variant uppercase font-mono font-semibold">
                  Device Storage Quota
                </span>
                <span className="font-heading text-xl font-bold text-primary block mt-1">
                  {storageMetrics.usedLabel}
                </span>
              </div>
              <div className="size-10 rounded-xl bg-surface-container flex items-center justify-center text-primary">
                <HardDrive className="size-5" />
              </div>
            </div>
            <div className="flex flex-col gap-1.5 pt-2 border-t border-border/50">
              <div className="h-2 w-full bg-surface-container-highest rounded-full overflow-hidden">
                <div
                  className="h-full bg-primary rounded-full transition-all duration-300"
                  style={{ width: `${storageMetrics.percent}%` }}
                />
              </div>
              <span className="text-[11px] font-mono text-on-surface-variant">
                {storageMetrics.detail}
              </span>
            </div>
          </div>

          <div className="bg-white p-5 rounded-2xl border border-border shadow-sm flex flex-col justify-between gap-3">
            <div className="flex items-start justify-between">
              <div>
                <span className="text-xs text-on-surface-variant uppercase font-mono font-semibold">
                  Offline-Ready Trips
                </span>
                <span className="font-heading text-xl font-bold text-primary block mt-1">
                  {packs.filter((p) => p.status === "ready").length} / {packs.length}
                </span>
              </div>
              <div className="size-10 rounded-xl bg-secondary-fixed flex items-center justify-center text-primary">
                <Mountain className="size-5" />
              </div>
            </div>
            <div className="text-xs text-on-surface-variant pt-2 border-t border-border/50 font-mono">
              <span>Mirrored in IndexedDB</span>
            </div>
          </div>

          <div className="bg-white p-5 rounded-2xl border border-border shadow-sm flex flex-col justify-between gap-3">
            <div className="flex items-start justify-between">
              <div>
                <span className="text-xs text-on-surface-variant uppercase font-mono font-semibold">
                  On-Device AI Model
                </span>
                <span className="font-heading text-xl font-bold text-primary block mt-1">
                  {deviceModel.status === "ready"
                    ? "Ready"
                    : deviceModel.status === "initializing"
                    ? `Loading ${Math.round(deviceModel.progress * 100)}%`
                    : deviceModel.status === "unsupported"
                    ? "Not supported"
                    : deviceModel.status === "error"
                    ? "Failed"
                    : "Not started"}
                </span>
              </div>
              <div className="size-10 rounded-xl bg-primary-fixed flex items-center justify-center text-primary">
                <Cpu className="size-5" />
              </div>
            </div>
            <div className="text-xs text-on-surface-variant pt-2 border-t border-border/50 font-mono">
              <span>
                {deviceModel.status === "ready"
                  ? "Available for on-device inference"
                  : "Used only when the browser exposes the Prompt API"}
              </span>
            </div>
          </div>

          <div className="bg-white p-5 rounded-2xl border border-border shadow-sm flex flex-col justify-between gap-3">
            <div className="flex items-start justify-between">
              <div>
                <span className="text-xs text-on-surface-variant uppercase font-mono font-semibold">
                  Pending Sync Queue
                </span>
                <span className="font-heading text-xl font-bold text-primary block mt-1">
                  {packs.filter((p) => p.status === "sync_required").length} trip(s)
                </span>
              </div>
              <div className="size-10 rounded-xl bg-tertiary-fixed flex items-center justify-center text-primary">
                <Database className="size-5" />
              </div>
            </div>
            <div className="text-xs text-on-surface-variant pt-2 border-t border-border/50 font-mono">
              <span>Trips flagged for re-sync after conflicts</span>
            </div>
          </div>
        </div>

        {/* Downloaded Expedition Packages List */}
        <div className="flex flex-col gap-4">
          <div className="flex items-center justify-between">
            <h2 className="font-heading text-xl font-bold text-primary">
              Expedition Data Packages ({packs.length})
            </h2>
            <span className="text-xs text-on-surface-variant font-mono">
              Trip records mirrored from Firestore
            </span>
          </div>

          <div className="flex flex-col gap-4">
            {packActionError && (
              <p className="text-xs text-error font-semibold">{packActionError}</p>
            )}
            {!packs.length && (
              <div className="bg-white rounded-2xl border border-border p-8 text-center">
                <p className="text-sm font-semibold text-primary">No trips yet</p>
                <p className="text-xs text-on-surface-variant mt-1">
                  Create a trip first — each trip becomes an offline package here.
                </p>
              </div>
            )}
            {packs.map((pack) => (
              <div
                key={pack.tripId}
                className="bg-white rounded-2xl border border-border p-6 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-5 hover:shadow-md transition-shadow"
              >
                <div className="flex flex-col gap-2 max-w-xl">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="px-2.5 py-0.5 rounded-full bg-surface-container text-primary font-bold text-xs">
                      {pack.sizeMb > 0 ? `${pack.sizeMb} MB` : "Size not set"}
                    </span>
                    <span className="text-xs font-mono text-on-surface-variant">
                      {pack.region}
                    </span>
                    {pack.status === "ready" && (
                      <span className="px-2 py-0.5 rounded-full bg-secondary-fixed text-primary text-[10px] font-bold flex items-center gap-1">
                        <CheckCircle2 className="size-3" /> Ready Offline
                      </span>
                    )}
                    {pack.status === "downloading" && (
                      <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[10px] font-bold animate-pulse">
                        Mirroring…
                      </span>
                    )}
                    {pack.status === "sync_required" && (
                      <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[10px] font-bold">
                        Sync required
                      </span>
                    )}
                  </div>

                  <h3 className="font-heading text-lg font-bold text-primary">
                    {pack.name}
                  </h3>

                  <div className="flex flex-wrap items-center gap-4 text-xs font-mono text-on-surface-variant">
                    <span>Version: {pack.version}</span>
                    <span>Updated: {pack.lastUpdated}</span>
                  </div>

                  {/* What's actually mirrored */}
                  <div className="flex flex-wrap items-center gap-3 text-xs text-on-surface-variant pt-1">
                    <span className="flex items-center gap-1 text-emerald-700 font-semibold">
                      <CheckCircle2 className="size-3" /> Trip record
                    </span>
                    <span
                      className={`flex items-center gap-1 ${
                        pack.offlineReady ? "text-emerald-700 font-semibold" : "opacity-40"
                      }`}
                    >
                      <CheckCircle2 className="size-3" /> Marked offline-ready
                    </span>
                  </div>
                </div>

                {/* Actions */}
                <div className="flex items-center gap-2.5 shrink-0">
                  {pack.status === "ready" ? (
                    <>
                      <Link
                        href="/downloads/progress"
                        className="px-3 py-2 rounded-lg bg-surface-container hover:bg-surface-container-high text-xs font-semibold text-primary transition-colors"
                      >
                        Monitor
                      </Link>
                      <button
                        type="button"
                        onClick={() => handleDelete(pack.tripId)}
                        disabled={busyTripId !== null}
                        className="p-2 rounded-lg text-on-surface-variant hover:text-error hover:bg-red-50 transition-colors disabled:opacity-50"
                        title="Remove offline copy"
                      >
                        <Trash2 className="size-4" />
                      </button>
                    </>
                  ) : pack.status === "downloading" ? (
                    <Link
                      href="/downloads/progress"
                      className="px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-600 text-white text-xs font-semibold transition-colors"
                    >
                      View Progress
                    </Link>
                  ) : (
                    <button
                      type="button"
                      onClick={() => handleDownload(pack.tripId)}
                      disabled={busyTripId !== null}
                      className="px-4 py-2 rounded-lg bg-primary hover:bg-primary-container text-white text-xs font-semibold transition-colors flex items-center gap-1.5 shadow-sm disabled:opacity-60"
                    >
                      <Download className="size-3.5" />
                      <span>Download Pack</span>
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
