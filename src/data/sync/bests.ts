// All-time personal bests worked out on this computer from stored activities and their recordings, and merged with
// any the phone sent (`view.training.bests`). Pure core (`activityEfforts`, `computeBests`, `mergeBests`) plus an
// incremental per-activity cache (`bestsFromView`, `bestsFromViewAsync`) so thousands of runs stay instant after
// the first pass and never stall the screen thread.
import { bestEfforts, clockAlong } from "@/lib/bestEfforts";
import { recordingOf } from "./activityTrim";
import type { SyncView } from "./engine";
import { refToMs, type ActivityDetailBody, type NativeActivity, type NativeSport, type RefDate, type ViewTrainingBody } from "./native";

export type BestRecord = NonNullable<ViewTrainingBody["bests"]>[number];
export type BestFamily = "run" | "ride" | "swim";

export interface ActivityEffort {
  name: string;
  meters: number;
  seconds: number;
}

/** Standard running personal-best distances, named as phones send them (`fixtures/phone.json` `bestNames`). */
export const RUN_BEST_TARGETS: readonly { name: string; metres: number }[] = [
  { name: "400 m", metres: 400 },
  { name: "1K", metres: 1000 },
  { name: "1 mile", metres: 1609.344 },
  { name: "5K", metres: 5000 },
  { name: "10K", metres: 10000 },
  { name: "Half marathon", metres: 21097.5 },
  { name: "Marathon", metres: 42195 },
];

/** Standard swimming personal-best distances (200 m and 400 m also drive Critical Swim Speed on the Swimming page). */
export const SWIM_BEST_TARGETS: readonly { name: string; metres: number }[] = [
  { name: "50 m", metres: 50 },
  { name: "100 m", metres: 100 },
  { name: "200 m", metres: 200 },
  { name: "400 m", metres: 400 },
  { name: "800 m", metres: 800 },
  { name: "1500 m", metres: 1500 },
];

/** As COROS counts them: Run, Track Run and Trail Run. A treadmill run (indoorRun) never sets a personal best. */
const RUN_SPORTS: ReadonlySet<NativeSport> = new Set(["run", "trailRun", "track"]);
const SWIM_SPORTS: ReadonlySet<NativeSport> = new Set(["poolSwim", "openWater"]);

/** Plausible upper speed bounds (m/s) that reject corrupt GPS/sensor teleports without touching real performances. */
const MAX_MPS: Record<"run" | "swim", number> = { run: 10, swim: 2.6 };
const MIN_MOVING_MPS: Record<"run" | "swim", number> = { run: 0.3, swim: 0.2 };
/** Whole-activity fallback only applies when an activity without streams or laps is essentially that distance. */
const WHOLE_ACTIVITY_SLACK = 1.03;

const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const round2 = (v: number): number => Math.round(v * 100) / 100;

/** The sport family a `view.training.bests` record belongs to (missing sport means running, as phones write it). */
export function bestFamily(sport: string | undefined): BestFamily | null {
  if (!sport) return "run";
  const s = sport.toLowerCase();
  if (s.includes("swim") || s === "openwater") return "swim";
  if (s.includes("bike") || s.includes("ride") || s.includes("cycl")) return "ride";
  if (s.includes("run") || s === "track") return "run";
  return null;
}

/** Whether a recorded activity contributes to running or swimming personal bests. Walks and hikes do not. */
export function activityBestFamily(sport: NativeSport): "run" | "swim" | null {
  if (RUN_SPORTS.has(sport)) return "run";
  if (SWIM_SPORTS.has(sport)) return "swim";
  return null;
}

/** Distance along a time-axis recording from its speed stream, scaled to `totalM` when known. */
function distanceFromTime(seconds: readonly number[], rawSpeed: readonly unknown[], totalM: number | null): number[] | null {
  const n = seconds.length;
  if (rawSpeed.length < n) return null;
  let first: number | undefined;
  let valid = 0;
  for (let i = 0; i < n; i++) {
    const v = rawSpeed[i];
    if (finite(v)) { if (first === undefined) first = v; valid++; }
  }
  if (first === undefined || valid * 2 < n) return null;
  let last = first;
  const speed = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    const v = rawSpeed[i];
    speed[i] = finite(v) ? (last = v) : last;
  }
  const out = new Array<number>(n);
  out[0] = 0;
  for (let i = 1; i < n; i++) {
    const dt = seconds[i] - seconds[i - 1];
    if (dt < 0) return null;
    out[i] = out[i - 1] + ((Math.max(0, speed[i - 1]) + Math.max(0, speed[i])) / 2) * dt;
  }
  const end = out[n - 1];
  if (!(end > 0)) return null;
  if (totalM != null && totalM > 0) {
    const factor = totalM / end;
    for (let i = 1; i < n; i++) out[i] *= factor;
  }
  return out;
}

function nonDecreasing(values: readonly number[]): boolean {
  if (values.length < 2 || !finite(values[0])) return false;
  for (let i = 1; i < values.length; i++) if (!finite(values[i]) || values[i] < values[i - 1]) return false;
  return true;
}

export type EffortActivityInput = Pick<NativeActivity, "sport" | "distanceMeters" | "durationSeconds">;
export interface EffortDetailInput {
  streams?: Pick<NonNullable<ActivityDetailBody["streams"]>, "axis" | "x" | "speedMps" | "elapsedS">;
  laps?: { distanceM?: number; durationS: number }[];
}

/** Fastest standard distances inside one activity: from its streams, else its laps, else a whole-activity match. */
export function activityEfforts(activity: EffortActivityInput, detail: EffortDetailInput | undefined): ActivityEffort[] {
  const family = activityBestFamily(activity.sport);
  if (!family) return [];
  const targets = family === "run" ? RUN_BEST_TARGETS : SWIM_BEST_TARGETS;
  const maxMps = MAX_MPS[family];
  const plausible = (metres: number, seconds: number) => seconds > 0 && seconds >= metres / maxMps;
  const shape = (efforts: ReturnType<typeof bestEfforts>): ActivityEffort[] =>
    efforts.filter((e) => plausible(e.metres, e.seconds)).map((e) => ({ name: e.name, meters: e.metres, seconds: round2(e.seconds) }));

  // 1. Recording streams.
  const raw = detail?.streams;
  if (raw && Array.isArray(raw.x) && nonDecreasing(raw.x) && (Array.isArray(raw.speedMps) || (raw.axis === "distance" && Array.isArray(raw.elapsedS)))) {
    const totalM = finite(activity.distanceMeters) && activity.distanceMeters > 0 ? activity.distanceMeters : null;
    let tm: number[] | null = null;
    let d: number[] | null = null;
    if (raw.axis === "time") {
      tm = raw.x;
      d = Array.isArray(raw.speedMps) ? distanceFromTime(raw.x, raw.speedMps, totalM) : null;
    } else {
      d = raw.x;
      tm = clockAlong(raw.x, raw.elapsedS, raw.speedMps, MIN_MOVING_MPS[family]);
    }
    if (tm && d) {
      const found = shape(bestEfforts(tm, d, targets));
      if (found.length) return found;
    }
  }

  // 2. Laps (rest laps with zero distance keep distance flat while advancing time, so active stretches still read cleanly).
  const laps = detail?.laps;
  if (Array.isArray(laps) && laps.length > 0) {
    const tm = [0], d = [0];
    let ok = true;
    for (const lap of laps) {
      if (!lap || !finite(lap.durationS) || lap.durationS < 0) { ok = false; break; }
      const dist = lap.distanceM == null ? 0 : lap.distanceM;
      if (!finite(dist) || dist < 0) { ok = false; break; }
      tm.push(tm[tm.length - 1] + lap.durationS);
      d.push(d[d.length - 1] + dist);
    }
    if (ok && d[d.length - 1] > 0 && tm[tm.length - 1] > 0) {
      const found = shape(bestEfforts(tm, d, targets));
      if (found.length) return found;
    }
  }

  // 3. Whole-activity fallback when there are no streams or laps and the activity itself is that distance.
  if (finite(activity.distanceMeters) && activity.distanceMeters > 0 && finite(activity.durationSeconds) && activity.durationSeconds > 0) {
    const out: ActivityEffort[] = [];
    for (const target of targets) {
      if (activity.distanceMeters >= target.metres && activity.distanceMeters <= target.metres * WHOLE_ACTIVITY_SLACK && plausible(target.metres, activity.durationSeconds)) {
        out.push({ name: target.name, meters: target.metres, seconds: round2(activity.durationSeconds) });
      }
    }
    return out;
  }

  return [];
}

const FAMILY_ORDER: Record<BestFamily, number> = { run: 0, ride: 1, swim: 2 };

function sortBests(list: BestRecord[]): BestRecord[] {
  return list.sort((a, b) => {
    const fa = bestFamily(a.sport), fb = bestFamily(b.sport);
    const oa = fa ? FAMILY_ORDER[fa] : 3, ob = fb ? FAMILY_ORDER[fb] : 3;
    return oa !== ob ? oa - ob : a.meters - b.meters;
  });
}

function pickFaster(map: Map<string, BestRecord>, sport: "run" | "swim", effort: ActivityEffort, at: RefDate, activityId: string): void {
  const key = `${sport}:${effort.meters}`;
  const prev = map.get(key);
  if (!prev || effort.seconds < prev.seconds || (effort.seconds === prev.seconds && at < (prev.at ?? Infinity))) {
    map.set(key, { name: effort.name, meters: effort.meters, seconds: effort.seconds, at, sport, activityId });
  }
}

/** All-time personal bests across every activity on this computer up to `now`. */
export function computeBests(
  activities: readonly NativeActivity[],
  details: ReadonlyMap<string, ActivityDetailBody> | Readonly<Record<string, ActivityDetailBody>> | undefined,
  now: Date,
): BestRecord[] {
  const cutoff = now.getTime();
  const detailOf = (id: string) => (details instanceof Map ? details.get(id) : details ? (details as Readonly<Record<string, ActivityDetailBody>>)[id] : undefined);
  const winners = new Map<string, BestRecord>();
  for (const a of activities) {
    if (!finite(a.start) || refToMs(a.start) > cutoff) continue;
    const sport = activityBestFamily(a.sport);
    if (!sport) continue;
    for (const e of activityEfforts(a, detailOf(a.id))) pickFaster(winners, sport, e, a.start, a.id);
  }
  return sortBests([...winners.values()]);
}

/** An activity whose recording is trimmed here: its id, the start the phone knows it by, and the distance left. */
export interface TrimmedBest { id: string; start?: RefDate; meters: number }

/** The trimmed ones among `activities` (as a view or `trimmedRows` gives them), for `mergeBests`. */
export function trimmedBests(activities: readonly { id: string; body: NativeActivity }[]): TrimmedBest[] {
  return activities.flatMap(({ id, body }) => {
    const recorded = recordingOf(body);
    return recorded ? [{ id, start: recorded.start, meters: body.distanceMeters ?? 0 }] : [];
  });
}

/**
 * Whether a phone's best was set on a recording that's trimmed here: the phone timed the whole recording, so the time
 * may come from the part cut off. This computer times runs and swims itself; a ride's best has no such stand-in, so it
 * goes only when what's left is shorter than its distance.
 */
function outdatedByTrim(best: BestRecord, trimmed: readonly TrimmedBest[]): boolean {
  const from = trimmed.find((a) => (best.activityId ? a.id === best.activityId : finite(best.at) && a.start === best.at));
  return from !== undefined && (bestFamily(best.sport) !== "ride" || from.meters < best.meters);
}

/**
 * Combines the phone's personal bests with those found across this computer's activities. For the same distance and
 * sport, a faster activity wins; when both point to the same activity, the phone's unthinned time stays, unless that
 * activity is among `trimmed`.
 */
export function mergeBests(phoneBests: readonly BestRecord[] | undefined, computedBests: readonly BestRecord[], trimmed: readonly TrimmedBest[] = []): BestRecord[] {
  const out: BestRecord[] = (phoneBests ?? [])
    .filter((b) => b != null && finite(b.seconds) && b.seconds > 0 && finite(b.meters) && b.meters > 0 && !outdatedByTrim(b, trimmed))
    .map((b) => ({ ...b }));
  for (const c of computedBests) {
    const family = bestFamily(c.sport);
    if (!family) continue;
    const index = out.findIndex((b) => bestFamily(b.sport) === family && Math.abs(b.meters - c.meters) <= Math.max(1, c.meters * 0.01));
    if (index < 0) {
      out.push({ ...c });
    } else {
      const existing = out[index];
      const sameActivity = (existing.activityId && c.activityId && existing.activityId === c.activityId)
        || (!existing.activityId && finite(existing.at) && finite(c.at) && existing.at === c.at);
      if (sameActivity) continue;
      if (c.seconds < existing.seconds) out[index] = { ...c, name: existing.name || c.name };
    }
  }
  return sortBests(out);
}

/* ───────────── Incremental cache over SyncView ───────────── */

interface CachedEntry {
  v: number;
  dv: number;
  sport: "run" | "swim";
  start: RefDate | undefined;
  efforts: ActivityEffort[];
}

let cache: { viewer: string; entries: Map<string, CachedEntry> } = { viewer: "", entries: new Map() };
const inflight = new Map<string, Promise<void>>();

/** Clears the in-memory per-activity cache (for tests). */
export function clearBestsCache(): void {
  cache = { viewer: "", entries: new Map() };
  inflight.clear();
}

function cacheFor(viewerId: string): Map<string, CachedEntry> {
  if (cache.viewer !== viewerId) cache = { viewer: viewerId, entries: new Map() };
  return cache.entries;
}

function collectFromCache(entries: Map<string, CachedEntry>, liveIds: ReadonlySet<string>, now: Date): BestRecord[] {
  const cutoff = now.getTime();
  const winners = new Map<string, BestRecord>();
  for (const [id, entry] of entries) {
    if (!liveIds.has(id)) { entries.delete(id); continue; }
    if (!finite(entry.start) || refToMs(entry.start) > cutoff) continue;
    for (const e of entry.efforts) pickFaster(winners, entry.sport, e, entry.start, id);
  }
  return sortBests([...winners.values()]);
}

export interface EffortJob {
  id: string;
  activity: EffortActivityInput;
  detail?: EffortDetailInput;
}

export type EffortsBatchRunner = (jobs: readonly EffortJob[]) => Promise<Record<string, ActivityEffort[]>>;

let batchRunner: EffortsBatchRunner | null = null;
const WORKER_THRESHOLD = 8;
/** Max activities structured-cloned to the worker in a single message so cold starts never stall the screen thread. */
const WORKER_CHUNK_SIZE = 24;

/** Registers an off-thread worker runner for cold `bestsFromViewAsync` scans on the desktop renderer. */
export function setBestsBatchRunner(runner: EffortsBatchRunner | null): void {
  batchRunner = runner;
}

function slimJob(id: string, activity: NativeActivity, detail: ActivityDetailBody | undefined): EffortJob {
  const s = detail?.streams;
  const streams = s && Array.isArray(s.x) && (Array.isArray(s.speedMps) || Array.isArray(s.elapsedS))
    ? { axis: s.axis, x: s.x, ...(Array.isArray(s.speedMps) ? { speedMps: s.speedMps } : {}), ...(Array.isArray(s.elapsedS) ? { elapsedS: s.elapsedS } : {}) }
    : undefined;
  const laps = Array.isArray(detail?.laps) && detail.laps.length
    ? detail.laps.map((l) => ({ durationS: l.durationS, ...(l.distanceM != null ? { distanceM: l.distanceM } : {}) }))
    : undefined;
  const slimDetail = streams || laps ? { ...(streams ? { streams } : {}), ...(laps ? { laps } : {}) } : undefined;
  return {
    id,
    activity: {
      sport: activity.sport,
      ...(activity.distanceMeters != null ? { distanceMeters: activity.distanceMeters } : {}),
      ...(activity.durationSeconds != null ? { durationSeconds: activity.durationSeconds } : {}),
    },
    ...(slimDetail ? { detail: slimDetail } : {}),
  };
}

/** Synchronous cached scan over versioned activity and detail rows: O(1) per unchanged activity. */
export function bestsFromVersioned(
  viewerId: string,
  activities: readonly { id: string; version: number; body: NativeActivity }[],
  details: ReadonlyMap<string, { version: number; body: ActivityDetailBody }>,
  now = new Date(),
): BestRecord[] {
  const entries = cacheFor(viewerId);
  const liveIds = new Set<string>();
  for (const act of activities) {
    const sport = activityBestFamily(act.body.sport);
    if (!sport) continue;
    liveIds.add(act.id);
    const detail = details.get(act.id);
    const dv = detail?.version ?? 0;
    const cached = entries.get(act.id);
    if (cached && cached.v === act.version && cached.dv === dv) continue;
    entries.set(act.id, { v: act.version, dv, sport, start: act.body.start, efforts: activityEfforts(act.body, detail?.body) });
  }
  return collectFromCache(entries, liveIds, now);
}

/** Synchronous cached scan over a `SyncView`: O(1) per unchanged activity. */
export function bestsFromView(view: SyncView, now = new Date()): BestRecord[] {
  const details = new Map(view.all("activity.detail").map((d) => [d.id, d]));
  return bestsFromVersioned(view.viewer.id, view.all("activity"), details, now);
}

const FRAME_BUDGET_MS = 8;
const clockMs = () => (typeof performance !== "undefined" ? performance.now() : Date.now());
const yieldTurn = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/**
 * Cached scan over a `SyncView`. Concurrent cold scans for the same viewer coalesce onto one pass. Cold batches
 * stream slimmed recordings to the worker in small chunks so neither copying nor scanning stalls the screen thread,
 * falling back to yielding chunks when no worker is registered. Warm calls resolve at once.
 */
export async function bestsFromViewAsync(view: SyncView, now = new Date()): Promise<BestRecord[]> {
  const viewerId = view.viewer.id;
  while (inflight.has(viewerId)) await inflight.get(viewerId);
  const entries = cacheFor(viewerId);
  const details = new Map(view.all("activity.detail").map((d) => [d.id, d]));
  const liveIds = new Set<string>();
  const pending: { id: string; v: number; dv: number; sport: "run" | "swim"; start: RefDate | undefined; activity: NativeActivity; detail?: ActivityDetailBody }[] = [];
  for (const act of view.all("activity")) {
    const sport = activityBestFamily(act.body.sport);
    if (!sport) continue;
    liveIds.add(act.id);
    const detail = details.get(act.id);
    const dv = detail?.version ?? 0;
    const cached = entries.get(act.id);
    if (cached && cached.v === act.version && cached.dv === dv) continue;
    pending.push({ id: act.id, v: act.version, dv, sport, start: act.body.start, activity: act.body, detail: detail?.body });
  }
  if (!pending.length) return collectFromCache(entries, liveIds, now);

  const run = (async () => {
    let offset = 0;
    if (batchRunner && pending.length >= WORKER_THRESHOLD) {
      try {
        while (offset < pending.length) {
          const chunk = pending.slice(offset, offset + WORKER_CHUNK_SIZE);
          const jobs = chunk.map((p) => slimJob(p.id, p.activity, p.detail));
          const computed = await batchRunner(jobs);
          for (const p of chunk) {
            entries.set(p.id, { v: p.v, dv: p.dv, sport: p.sport, start: p.start, efforts: computed[p.id] ?? [] });
          }
          offset += chunk.length;
        }
        return;
      } catch {
        // Fall back to chunked in-process scan for any remaining uncached activities.
      }
    }
    let sliceStart = clockMs();
    for (let i = offset; i < pending.length; i++) {
      const p = pending[i];
      entries.set(p.id, { v: p.v, dv: p.dv, sport: p.sport, start: p.start, efforts: activityEfforts(p.activity, p.detail) });
      if (clockMs() - sliceStart >= FRAME_BUDGET_MS) {
        await yieldTurn();
        sliceStart = clockMs();
      }
    }
  })();

  inflight.set(viewerId, run);
  try {
    await run;
  } finally {
    if (inflight.get(viewerId) === run) inflight.delete(viewerId);
  }
  return collectFromCache(entries, liveIds, now);
}
