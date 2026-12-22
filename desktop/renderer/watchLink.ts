// Local mode's watch (desktop/main/watch/service.ts) as the Watch page reads and drives it.
import { useEffect, useState, useSyncExternalStore } from "react";
import { language, locale, t } from "@/lib/i18n";

export type Region = "us" | "eu" | "sg" | "cn";
export interface Found { name: string; display: string; rssi?: number; connected?: boolean }
export interface WatchInfo { name: string; display: string; model?: string; firmware?: string; battery?: number; features?: string[] }
export interface LastSync { at: string; workouts: number; healthDays: number; nights: number; newActivities: number; applied: number; refused: number; problems: string[] }
export interface WatchStatus {
  localMode: boolean;
  /** Whether the watch helper is here (a Mac with it built). */
  available: boolean;
  bluetooth: string;
  keySaved: boolean;
  /** False where this computer has no keychain: the key is kept in memory only, until the app quits. */
  keychain: boolean;
  account: string | null;
  /** The saved key's details (none of it secret): when it was saved, its key ID, the last watch that took it. */
  key: { savedAt: string; id: string | null; lastUsed: { at: string; watch: string } | null } | null;
  paired: { name: string; display: string; model?: string; pairedAt: string } | null;
  connected: WatchInfo | null;
  busy: null | "scanning" | "signingIn" | "connecting" | "syncing" | "installing";
  step: { step: string; percent?: number } | null;
  found: Found[];
  lastSync: LastSync | null;
  autoSyncMinutes: number;
  problem: string | null;
  onComputer: { activities: number; healthDays: number; nights: number } | null;
  weather: { latitude: number; longitude: number; city: string } | null;
  weatherSentAt: string | null;
}

/** One saved key or backup key, as a replace asks about it. */
export interface KeyFacts { id: string | null; account: string | null }
export class WatchLinkProblem extends Error {
  constructor(message: string, readonly code?: string, readonly replace?: { saved: KeyFacts; backup: KeyFacts }) { super(message); }
}

/** Auto-sync choices, in hours; 0 is off. */
/** Auto-sync choices in minutes; 0 is off (main: watch/service.ts AUTO_SYNC_MINUTES). */
export const AUTO_SYNC = [0, 5, 10, 15, 30, 45, 60] as const;
export const autoSyncLabel = (m: number) => (m === 0 ? t("Off") : m < 60 ? t("Every {n} min", { n: m }) : t("Every hour"));

/** The work a request starts, shown at once rather than at the next status read (up to 5 s away). */
const STARTS: Partial<Record<string, NonNullable<WatchStatus["busy"]>>> = { "/scan": "scanning", "/pair": "connecting" };

async function call(path: string, body?: object): Promise<WatchStatus> {
  const starts = STARTS[path];
  if (starts && current && !current.busy) publish({ ...current, busy: starts, step: null, ...(starts === "scanning" ? { found: [] } : {}) });
  const answer = await fetch(`/api/desktop/watch${path}`, body
    ? { method: "POST", headers: { "Content-Type": "application/json", "X-Clink-Hub": "1" }, body: JSON.stringify(body) }
    : { cache: "no-store" });
  const parsed = (await answer.json().catch(() => ({}))) as WatchStatus & { error?: { message: string; code?: string; saved?: KeyFacts; backup?: KeyFacts } };
  if (!answer.ok || parsed.error) {
    // A refusal doesn't carry the status: read it, so what was shown as started doesn't linger.
    pollOnce();
    const e = parsed.error;
    throw new WatchLinkProblem(e?.message ?? t("That didn't work."), e?.code, e?.saved && e.backup ? { saved: e.saved, backup: e.backup } : undefined);
  }
  publish(parsed);
  return parsed;
}

// One status for every part of the page; whoever reads or changes it updates the rest.
let current: WatchStatus | null = null;
let currentJson = "";
const listeners = new Set<() => void>();
function publish(next: WatchStatus) {
  const json = JSON.stringify(next);
  if (json === currentJson) return;
  currentJson = json;
  current = next;
  for (const l of listeners) l();
}
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

let pollUsers = 0;
let pollTimer: ReturnType<typeof setInterval> | null = null;
let pollRate = 0;
let pollInFlight = false;

function pollOnce(): void {
  if (pollInFlight || (typeof document !== "undefined" && document.hidden)) return;
  pollInFlight = true;
  void readWatchLink().catch(() => undefined).finally(() => { pollInFlight = false; });
}

function syncPoll(): void {
  const hidden = typeof document !== "undefined" && document.hidden;
  const want = pollUsers > 0 && !hidden ? (current?.busy ? 1000 : 5000) : 0;
  if (want === pollRate) return;
  if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
  pollRate = want;
  if (want > 0) pollTimer = setInterval(pollOnce, want);
}

function onVisibility(): void {
  syncPoll();
  if (pollUsers > 0 && !document.hidden) pollOnce();
}

export const readWatchLink = () => call("");
export const watchSignIn = (email: string, password: string, region: Region, takeOver = false) => call("/signin", { email, password, region, takeOver });
export const scanWatches = () => call("/scan", {});
export const pairWatch = (name: string) => call("/pair", { name });
export const syncWatch = () => call("/sync", {});
export const cancelWatch = () => call("/cancel", {});
export const disconnectWatch = () => call("/disconnect", {});
export const unpairWatch = () => call("/unpair", {});
export const forgetWatchKey = () => call("/forget-key", {});
// Watch key backups (main: watch/keyBackup.ts). The file is picked in a native dialog; only the passphrase goes from here.
export type KeyBackupStep = "saved" | "chosen" | "restored" | "same" | "cancelled";
export const backUpWatchKey = (passphrase: string) => call("/key/backup", { passphrase }) as Promise<WatchStatus & { keyBackup: KeyBackupStep }>;
export const chooseWatchKeyBackup = () => call("/key/choose", {}) as Promise<WatchStatus & { keyBackup: KeyBackupStep }>;
export const restoreWatchKey = (passphrase: string, replace = false) => call("/key/restore", { passphrase, replace }) as Promise<WatchStatus & { keyBackup: KeyBackupStep }>;
export const cancelWatchKeyRestore = () => call("/key/cancel", {});
export const setAutoSync = (minutes: number) => call("/autosync", { minutes });

/** The status, read now and again every few seconds (every second while the watch is busy). */
export function useWatchLink(): WatchStatus | null {
  const status = useSyncExternalStore(subscribe, () => current);
  const busy = !!status?.busy;
  useEffect(() => {
    pollUsers += 1;
    if (pollUsers === 1) {
      document.addEventListener("visibilitychange", onVisibility);
      pollOnce();
    }
    syncPoll();
    return () => {
      pollUsers = Math.max(0, pollUsers - 1);
      if (pollUsers === 0) document.removeEventListener("visibilitychange", onVisibility);
      syncPoll();
    };
  }, []);
  useEffect(() => { syncPoll(); }, [busy]);
  return status;
}

/** "just now", "12 min ago", "today 10:42", "24 Nov". */
export function whenSynced(iso: string, now = Date.now()): string {
  const at = Date.parse(iso), minutes = Math.round((now - at) / 60_000);
  if (minutes < 1) return t("just now");
  if (minutes < 60) return t("{n} min ago", { n: minutes });
  const d = new Date(at), today = new Date(now);
  const tag = language() === "en" ? undefined : locale();
  const time = d.toLocaleTimeString(tag, { hour: "2-digit", minute: "2-digit", hour12: false });
  if (d.toDateString() === today.toDateString()) return t("today at {time}", { time });
  return t("{date} at {time}", { date: d.toLocaleDateString(tag, { day: "numeric", month: "short" }), time });
}

/** What a sync step is called while it runs. */
export function stepLabel(step: { step: string; percent?: number } | null): string {
  const names: Record<string, string> = {
    searching: t("Looking for the watch"), reaching: t("Reaching the watch"), discovering: t("Connecting"), readingInfo: t("Connecting"),
    subscribing: t("Connecting"), signingIn: t("Signing in to the watch"), changes: t("Sending your changes"), steps: t("Reading today"),
    health: t("Reading health and sleep"), settings: t("Reading settings"), profile: t("Reading settings"), goals: t("Reading goals"),
    alarms: t("Reading alarms"), storage: t("Reading storage"), workouts: t("Reading workouts"), weather: t("Sending the weather"), face: t("Sending the face"),
  };
  if (!step) return t("Syncing");
  return names[step.step] ?? t("Syncing");
}

/** A tiny shared clock so "12 min ago" moves on. */
export function useMinute(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(timer); }, []);
  return now;
}

/* ── The watch's own settings (Local mode): read from and written to the watch, each answer what it kept. ── */

export interface WatchSwitch { key: string; value: number; values: Record<string, string>; edit?: number[] }
export type ZoneType = "maxHR" | "reserve" | "threshold";
export interface WatchProfile {
  maxHR: number; restingHR: number; thresholdHR: number; zoneType: ZoneType;
  /** ms per km. */
  thresholdPace: number; ftp: number; criticalPower: number;
  /** The five bounds between the six heart-rate zones the watch uses, bpm. */
  zones: number[];
}
/** Minutes after midnight. */
export interface SleepTimes { bedtime: number; wake: number }
export interface WatchOwnSettings { switches?: WatchSwitch[]; profile?: WatchProfile; sleep?: SleepTimes | null; problems?: string[] }

async function watchCall<T>(path: string, body?: object): Promise<T> {
  const answer = await fetch(`/api/desktop/watch${path}`, body
    ? { method: "POST", headers: { "Content-Type": "application/json", "X-Clink-Hub": "1" }, body: JSON.stringify(body) }
    : { cache: "no-store" });
  const parsed = (await answer.json().catch(() => ({}))) as T & { error?: { message: string } };
  if (!answer.ok || parsed.error) throw new WatchLinkProblem(parsed.error?.message ?? t("That didn't work."));
  return parsed;
}

export const readWatchSettings = () => watchCall<WatchOwnSettings>("/settings");
export const setWatchSwitch = (key: string, value: number) => watchCall<{ switches: WatchSwitch[] }>("/setting", { key, value });
export const setWatchProfile = (edits: Partial<Pick<WatchProfile, "maxHR" | "restingHR" | "thresholdHR" | "thresholdPace" | "zoneType">>) =>
  watchCall<{ profile: WatchProfile }>("/profile", edits);
export const setSleepTimes = (times: SleepTimes) => watchCall<{ sleep: SleepTimes | null }>("/sleep", times);
export const ringWatch = () => watchCall<{ status: number }>("/ring", {});

/** The watch's face slots (Local mode), and putting one on screen. */
export interface WatchFaces { slots: { slot: number; faceId?: number }[]; shown: number | null; installed?: number }
export const readWatchFaces = () => watchCall<WatchFaces>("/faces");
export const showWatchFace = (slot: number, faceId: number) => watchCall<WatchFaces>("/faces/show", { slot, faceId });

/** Where the watch's weather is for, as Local mode keeps it. */
export interface WeatherPlace { latitude: number; longitude: number; city: string }
export const setWeatherPlace = (place: WeatherPlace | null) => call("/weather", { place });
export const sendWeatherNow = () => call("/weather/send", {});
export interface FoundPlace extends WeatherPlace { region: string }
export const findPlaces = (q: string) => watchCall<{ places: FoundPlace[] }>(`/places?q=${encodeURIComponent(q)}`).then((b) => b.places);
