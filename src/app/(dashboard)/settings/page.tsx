"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  ArrowRight,
  Battery,
  CheckCircle2,
  Cpu,
  Database,
  Eye,
  HardDrive,
  HeartPulse,
  Key,
  Lock,
  Moon,
  Radio,
  RefreshCw,
  Save,
  ShieldCheck,
  Sliders,
  Sun,
  User,
  Zap,
} from "lucide-react";

import {
  isStoragePersisted,
  requestStoragePersistence,
} from "@/lib/offline/storage-manager";
import { getIdToken } from "@/lib/firebase/auth";
import { isFirebaseConfigured } from "@/lib/firebase/config";

/**
 * Display/behavior preferences live in this browser only — there is no
 * account-level preference backend. That's stated honestly in the UI.
 */
const PREFS_KEY = "trailmind:prefs:v1";

type Prefs = {
  highContrast: boolean;
  coldBatterySaver: boolean;
  satelliteCadence: string;
};

const DEFAULT_PREFS: Prefs = {
  highContrast: true,
  coldBatterySaver: false,
  satelliteCadence: "hourly",
};

function readPrefs(): Prefs {
  if (typeof window === "undefined") return DEFAULT_PREFS;
  try {
    const raw = window.localStorage.getItem(PREFS_KEY);
    if (!raw) return DEFAULT_PREFS;
    return { ...DEFAULT_PREFS, ...(JSON.parse(raw) as Partial<Prefs>) };
  } catch {
    return DEFAULT_PREFS;
  }
}

export default function SettingsPage() {
  const [highContrast, setHighContrast] = useState(DEFAULT_PREFS.highContrast);
  const [coldBatterySaver, setColdBatterySaver] = useState(
    DEFAULT_PREFS.coldBatterySaver
  );
  const [satelliteCadence, setSatelliteCadence] = useState(
    DEFAULT_PREFS.satelliteCadence
  );
  const [showToast, setShowToast] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [persistState, setPersistState] = useState<
    "checking" | "granted" | "denied" | "unsupported"
  >("checking");

  // Real Storage Persistence API status (async — no setState in effect body).
  useEffect(() => {
    let cancelled = false;
    isStoragePersisted()
      .then((persisted) => {
        if (cancelled) return;
        setPersistState(
          persisted === null ? "unsupported" : persisted ? "granted" : "denied"
        );
      })
      .catch(() => {
        if (!cancelled) setPersistState("unsupported");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleRequestPersist = async () => {
    const result = await requestStoragePersistence();
    setPersistState(result === "granted" ? "granted" : result === "denied" ? "denied" : "unsupported");
  };

  // Dev-only sample data seed (the route itself 404s in production builds).
  const [seedState, setSeedState] = useState<"idle" | "running" | "done" | "error">(
    "idle"
  );
  const [seedMessage, setSeedMessage] = useState<string | null>(null);

  const handleSeed = async () => {
    if (seedState === "running") return;
    setSeedState("running");
    setSeedMessage(null);
    try {
      const token = await getIdToken();
      if (!token) {
        throw new Error("Sign in first — sample data goes into your own account.");
      }
      const res = await fetch("/api/dev/seed", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
      });
      const body = (await res.json()) as {
        tripsCreated?: number;
        tripsSkipped?: number;
        activitiesCreated?: number;
        error?: string;
      };
      if (!res.ok) throw new Error(body.error || `Seed failed (${res.status}).`);
      setSeedState("done");
      setSeedMessage(
        `Seeded ${body.tripsCreated ?? 0} trip(s) (${body.tripsSkipped ?? 0} skipped as already present) and ${
          body.activitiesCreated ?? 0
        } activities into your account.`
      );
    } catch (err) {
      setSeedState("error");
      setSeedMessage(
        err instanceof Error ? err.message : "Seed request failed."
      );
    }
  };

  // Load stored prefs after mount (async so no setState runs in the effect
  // body itself — see react-hooks/set-state-in-effect).
  useEffect(() => {
    let cancelled = false;
    Promise.resolve().then(() => {
      if (cancelled) return;
      const prefs = readPrefs();
      setHighContrast(prefs.highContrast);
      setColdBatterySaver(prefs.coldBatterySaver);
      setSatelliteCadence(prefs.satelliteCadence);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleSave = () => {
    setSaveError(null);
    try {
      window.localStorage.setItem(
        PREFS_KEY,
        JSON.stringify({ highContrast, coldBatterySaver, satelliteCadence })
      );
      setShowToast(true);
      setTimeout(() => setShowToast(false), 3000);
    } catch {
      setSaveError("Browser storage is unavailable — preferences were not saved.");
    }
  };

  return (
    <div className="w-full min-h-screen bg-surface">
      {/* Toast Notification */}
      {showToast && (
        <div className="fixed top-20 right-6 z-50 flex items-center gap-2 px-4 py-2.5 rounded-xl bg-primary text-white shadow-xl animate-in fade-in slide-in-from-top-2 duration-200 text-xs font-semibold">
          <CheckCircle2 className="size-4 text-emerald-300" />
          <span>Preferences saved in this browser</span>
        </div>
      )}

      <div className="max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 py-6 flex flex-col gap-8">
        {/* Header Block & Actions */}
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pt-2">
          <div className="flex flex-col gap-1.5 max-w-2xl">
            <div className="flex items-center gap-2 text-xs font-mono uppercase tracking-wider text-on-surface-variant">
              <span>Settings & Governance</span>
              <span>/</span>
              <span className="text-primary font-bold">General System Preferences</span>
            </div>
            <h1 className="font-heading text-3xl sm:text-4xl font-bold text-primary tracking-tight">
              System Preferences
            </h1>
            <p className="text-sm text-on-surface-variant leading-relaxed">
              Display ergonomics and sync cadence preferences for this browser, plus links to
              profile, AI, and hardware pages.
            </p>
          </div>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={handleSave}
              className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-primary hover:bg-primary-container text-white text-xs font-bold shadow-md transition-all active:scale-95 cursor-pointer"
            >
              <Save className="size-4" />
              <span>Save All Changes</span>
            </button>
          </div>
        </div>

        {saveError && (
          <p className="text-xs text-error font-semibold">{saveError}</p>
        )}

        {/* Sub-System Module Navigation Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <Link
            href="/settings/profile"
            className="p-5 rounded-2xl bg-white border border-border shadow-sm hover:shadow-md transition-all flex flex-col justify-between gap-3 group"
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-mono uppercase font-bold text-secondary">USER DIRECTIVES</span>
              <User className="size-5 text-primary group-hover:scale-110 transition-transform" />
            </div>
            <div>
              <h3 className="font-heading font-bold text-base text-primary">Profile & Emergency ICE</h3>
              <p className="text-xs text-on-surface-variant mt-0.5">Medical kanji, next of kin, and bio passkeys.</p>
            </div>
            <span className="text-xs text-primary font-bold flex items-center gap-1">Open Profile →</span>
          </Link>

          <Link
            href="/settings/ai"
            className="p-5 rounded-2xl bg-white border border-border shadow-sm hover:shadow-md transition-all flex flex-col justify-between gap-3 group"
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-mono uppercase font-bold text-secondary">NEURAL CORE</span>
              <Cpu className="size-5 text-primary group-hover:scale-110 transition-transform" />
            </div>
            <div>
              <h3 className="font-heading font-bold text-base text-primary">Edge AI Performance</h3>
              <p className="text-xs text-on-surface-variant mt-0.5">WebGPU shaders, INT4 quantization, and quotas.</p>
            </div>
            <span className="text-xs text-primary font-bold flex items-center gap-1">Configure AI →</span>
          </Link>

          <Link
            href="/settings/model-setup"
            className="p-5 rounded-2xl bg-white border border-border shadow-sm hover:shadow-md transition-all flex flex-col justify-between gap-3 group"
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-mono uppercase font-bold text-secondary">BENCHMARKING</span>
              <HardDrive className="size-5 text-primary group-hover:scale-110 transition-transform" />
            </div>
            <div>
              <h3 className="font-heading font-bold text-base text-primary">On-Device Model Setup</h3>
              <p className="text-xs text-on-surface-variant mt-0.5">Apple Neural Engine calibration and thermal checks.</p>
            </div>
            <span className="text-xs text-primary font-bold flex items-center gap-1">Run Benchmark →</span>
          </Link>

          <Link
            href="/settings/hardware"
            className="p-5 rounded-2xl bg-white border border-border shadow-sm hover:shadow-md transition-all flex flex-col justify-between gap-3 group"
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-mono uppercase font-bold text-secondary">HARDWARE LINK</span>
              <Radio className="size-5 text-primary group-hover:scale-110 transition-transform" />
            </div>
            <div>
              <h3 className="font-heading font-bold text-base text-primary">Field Hardware Hub</h3>
              <p className="text-xs text-on-surface-variant mt-0.5">Garmin inReach, LoRa 915 MHz, and SOS interlock.</p>
            </div>
            <span className="text-xs text-primary font-bold flex items-center gap-1">Manage Mesh →</span>
          </Link>
        </div>

        {/* General Settings Form Sections */}
        <div className="flex flex-col gap-6">
          {/* Display & Field Ergonomics */}
          <div className="p-6 rounded-2xl bg-white border border-border shadow-sm flex flex-col gap-4">
            <h2 className="font-heading font-bold text-lg text-primary">Display & Field Ergonomics</h2>

            <div className="flex flex-col gap-3">
              <div className="flex items-center justify-between p-3.5 rounded-xl bg-surface-container-low">
                <div>
                  <h4 className="font-semibold text-xs text-primary">High-Contrast Sunlight & Night Mode</h4>
                  <p className="text-[11px] text-on-surface-variant">Boosts UI luminance for direct alpine solar glare and deep forest shade.</p>
                </div>
                <input
                  type="checkbox"
                  checked={highContrast}
                  onChange={(e) => setHighContrast(e.target.checked)}
                  className="size-5 rounded text-primary accent-primary cursor-pointer"
                />
              </div>

              <div className="flex items-center justify-between p-3.5 rounded-xl bg-surface-container-low">
                <div>
                  <h4 className="font-semibold text-xs text-primary">Sub-Zero Battery Preservation Throttle</h4>
                  <p className="text-[11px] text-on-surface-variant">Throttles background display frame rate under 0°C to preserve lithium voltage.</p>
                </div>
                <input
                  type="checkbox"
                  checked={coldBatterySaver}
                  onChange={(e) => setColdBatterySaver(e.target.checked)}
                  className="size-5 rounded text-primary accent-primary cursor-pointer"
                />
              </div>
            </div>
          </div>

          {/* Storage & Satellite Cadence */}
          <div className="p-6 rounded-2xl bg-white border border-border shadow-sm flex flex-col gap-4">
            <h2 className="font-heading font-bold text-lg text-primary">Satellite Mesh & Storage Directives</h2>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="flex flex-col gap-2">
                <label className="text-xs font-semibold text-on-surface">Satellite Telemetry Heartbeat Cadence</label>
                <select
                  value={satelliteCadence}
                  onChange={(e) => setSatelliteCadence(e.target.value)}
                  className="w-full bg-surface-container-low px-3.5 py-2.5 rounded-xl border border-border text-xs"
                >
                  <option value="10min">Every 10 Minutes (High Precision Expedition)</option>
                  <option value="hourly">Hourly Pulse (Recommended Balance)</option>
                  <option value="manual">Manual SOS & Burst Broadcast Only</option>
                </select>
                <p className="text-[11px] text-on-surface-variant">
                  Not connected to any satellite hardware — this preference is stored but no
                  telemetry is ever sent.
                </p>
              </div>

              <div className="flex flex-col gap-2">
                <label className="text-xs font-semibold text-on-surface">Cache Preservation Protocol</label>
                <div className="flex items-center justify-between p-2.5 rounded-xl bg-surface-container-low border border-border gap-2">
                  <span className="text-xs text-on-surface-variant">Prevent browser evictions (Persistent Storage API)</span>
                  <div className="flex items-center gap-2 shrink-0">
                    <span
                      className={`font-mono text-xs font-bold ${
                        persistState === "granted"
                          ? "text-emerald-700"
                          : persistState === "denied"
                          ? "text-error"
                          : "text-on-surface-variant"
                      }`}
                    >
                      {persistState === "granted"
                        ? "PERSISTED"
                        : persistState === "denied"
                        ? "DENIED"
                        : "CHECKING…"}
                    </span>
                    <button
                      type="button"
                      onClick={handleRequestPersist}
                      className="px-2.5 py-1 rounded-lg bg-white border border-border text-[11px] font-semibold text-primary hover:bg-surface-container"
                    >
                      Request
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Dev-only: sample data seed (route returns 404 in production) */}
        {process.env.NODE_ENV !== "production" && isFirebaseConfigured && (
          <div className="p-6 rounded-2xl bg-white border border-dashed border-primary/40 shadow-sm flex flex-col gap-3">
            <div className="flex items-center gap-2">
              <Database className="size-5 text-primary" />
              <h2 className="font-heading font-bold text-lg text-primary">
                Development: Load Sample Data
              </h2>
            </div>
            <p className="text-xs text-on-surface-variant leading-relaxed">
              Seeds the Stitch preview trips, activities, saved places, documents, contacts,
              phrases, and notifications into <strong>your own account</strong> (idempotent —
              re-running skips existing trips). Dev builds only; this endpoint returns 404 in
              production.
            </p>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={handleSeed}
                disabled={seedState === "running"}
                className="px-4 py-2.5 rounded-xl bg-primary hover:bg-primary-container text-white text-xs font-bold shadow-md transition-all cursor-pointer disabled:opacity-60"
              >
                {seedState === "running" ? "Seeding…" : "Load Sample Data"}
              </button>
              {seedMessage && (
                <span
                  className={`text-xs font-semibold ${
                    seedState === "error" ? "text-error" : "text-emerald-700"
                  }`}
                >
                  {seedMessage}
                </span>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
