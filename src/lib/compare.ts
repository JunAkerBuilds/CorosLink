// The maths of Compare: two to four activities side by side. Pure: activities, tracks and sets in, numbers out.
// The screen (components/activities/compare) only draws what comes from here.
import { timeAtDistance } from "@/lib/recordingClock";
import type { StrengthExercise, StrengthSet } from "@/data/activities";
import { parseStart } from "@/lib/activities";
import { exerciseOneRepMax, flatMetres, gradeFactor, setVolume, topSetIndex, valueAt, type SwimSet } from "@/lib/activityDetail";

/* ───────────── Who did better ───────────── */

/** Which way is better for a measure: more power is, a lower heart rate is, a different load is neither. */
export type Better = "higher" | "lower" | "none";
/** "this" is the activity the page was opened on, "other" the one it is compared with. */
export type Winner = "this" | "other" | "same";

export interface Change { diff: number; winner: Winner }

/** `now − was`, and who did better. Within `same` of each other (either way) is about the same. */
export function change(now: number, was: number, better: Better, same = 0): Change {
  const diff = now - was;
  if (better === "none" || Math.abs(diff) <= same) return { diff, winner: "same" };
  return { diff, winner: (better === "higher" ? diff > 0 : diff < 0) ? "this" : "other" };
}

/**
 * Who did better on heart rate. A lower heart rate is only a win for the same work or more: as fast or faster than the
 * other. A higher one is only a loss for the same work or less. Slower and lower (or faster and higher) is expected, not
 * better or worse. `pace` is seconds per metre (lower is faster); null when the sport has no pace to weigh it by.
 */
export function heartRateWinner(hrNow: number, hrWas: number, pace: { now: number; was: number } | null, same = 2): Winner {
  const d = hrNow - hrWas;
  if (Math.abs(d) <= same || !pace || !(pace.now > 0) || !(pace.was > 0)) return "same";
  const r = pace.now / pace.was; // below 1 is faster
  if (d < 0 && r <= 1.01) return "this";
  if (d > 0 && r >= 0.99) return "other";
  return "same";
}

/* ───────────── Moving time ───────────── */

/** Below this speed the athlete is standing still (at a light, tying a shoe): metres a second, about 55 min a km. */
export const STILL_MPS = 0.3;

/**
 * A recording's clock as moving time. A gap far longer than the watch's usual step (auto-pause) counts as one step, a
 * stretch stood still counts nothing, and the clock is stretched to end on the activity's own moving time. Splits, the
 * race and the gap then add up to the time the headline shows, as the watch's own laps do.
 */
export function movingClock(time: readonly number[], speed: readonly number[] | null, durationS: number): number[] {
  const n = time.length;
  if (n < 2) return time.slice();
  const gaps = time.slice(1).map((tm, i) => tm - time[i]);
  const positive = gaps.filter((g) => g > 0).sort((x, y) => x - y);
  const step = positive.length ? positive[Math.floor(positive.length / 2)] : 0;
  const out = [0];
  for (let i = 1; i < n; i++) {
    let g = Math.max(0, gaps[i - 1]);
    if (step > 0 && g > 3 * step) g = step;
    if (speed && Math.max(speed[i - 1] ?? 0, speed[i] ?? 0) < STILL_MPS) g = 0;
    out.push(out[i - 1] + g);
  }
  const end = out[n - 1];
  return end > 0 && durationS > 0 ? out.map((tm) => (tm * durationS) / end) : out;
}

/**
 * A pace or speed stream with the stops taken out: a sample far slower than the activity's middle pace (or with no
 * speed at all) takes the last moving one's value, so a light or a gate doesn't draw a spike to the floor.
 * `slowIsHigh` is true for pace (seconds) and false for speed.
 */
export function withoutStops(values: readonly number[], slowIsHigh: boolean): number[] {
  const ok = values.filter((v) => Number.isFinite(v) && v > 0).sort((x, y) => x - y);
  if (ok.length === 0) return values.slice();
  const mid = ok[Math.floor(ok.length / 2)];
  const stopped = (v: number) => !(Number.isFinite(v) && v > 0) || (slowIsHigh ? v > mid * 2.2 : v < mid / 2.2);
  const first = values.find((v) => !stopped(v)) ?? mid;
  let last = first;
  return values.map((v) => (stopped(v) ? last : (last = v)));
}

/** Within `share` of each other: 0.1 is within a tenth of the longer. */
export function within(a: number | null | undefined, b: number | null | undefined, share: number): boolean {
  return a != null && b != null && a > 0 && b > 0 && Math.abs(a - b) / Math.max(a, b) <= share;
}

/* ───────────── Two routes: effort, not the clock ───────────── */

// Two activities on different routes don't compare by the clock: the ground differs. These read effort instead, all on
// the course's moving clock: pace as if flat, pace at one heart rate both held, and how each held up to the finish.

/**
 * Seconds a metre over a stretch as if it were flat: the time over the flat-ground metres the slopes were worth.
 * Without elevation it is the plain pace.
 */
export function flatPace(c: Course, elevation: readonly number[] | null | undefined, fromM: number, toM: number): number | null {
  if (!(toM > fromM)) return null;
  const time = timeAtDistance(c.dist, c.time, toM) - timeAtDistance(c.dist, c.time, fromM);
  const metres = elevation && elevation.length === c.dist.length ? flatMetres(c.dist, elevation, fromM, toM) : toM - fromM;
  return time > 0 && metres > 0 ? time / metres : null;
}

/** The course cut into `parts` equal stretches by distance: each one's flat pace, seconds a metre. */
export function paceByPart(c: Course, elevation: readonly number[] | null | undefined, parts: number): (number | null)[] {
  const end = lastOf(c.dist);
  return Array.from({ length: parts }, (_, k) => flatPace(c, elevation, (end * k) / parts, (end * (k + 1)) / parts));
}

/** A stream's mean over a stretch, each sample weighed by the moving time it stands for. */
export function meanOver(c: Course, values: readonly number[], fromM: number, toM: number): number | null {
  let sum = 0, weight = 0;
  for (let i = 1; i < c.dist.length; i++) {
    if (c.dist[i] < fromM || c.dist[i - 1] > toM) continue;
    const dt = c.time[i] - c.time[i - 1], v = (values[i - 1] + values[i]) / 2;
    if (dt > 0 && Number.isFinite(v)) { sum += v * dt; weight += dt; }
  }
  return weight > 0 ? sum / weight : null;
}

/** Each of `parts` equal stretches' mean of a stream: heart rate through the run. */
export function meanByPart(c: Course, values: readonly number[], parts: number): (number | null)[] {
  const end = lastOf(c.dist);
  return Array.from({ length: parts }, (_, k) => meanOver(c, values, (end * k) / parts, (end * (k + 1)) / parts));
}

/** How much slower the second half was than the first, on the moving clock: 0.108 is 10.8% slower. */
export function secondHalfFade(c: Course): number | null {
  const half = lastOf(c.dist) / 2;
  const first = timeAtDistance(c.dist, c.time, half), second = lastOf(c.time) - first;
  return half > 0 && first > 0 && second > 0 ? second / first - 1 : null;
}

/** The distances a best effort is read at: 1 km, 5 km, 10 km, a half and a marathon. */
export const EFFORT_DISTANCES: readonly number[] = [1000, 5000, 10000, 21097.5, 42195];

/** The fastest any stretch of each distance took, anywhere in the activity; null where it was shorter. One pass each. */
export function bestEfforts(c: Course, distances: readonly number[] = EFFORT_DISTANCES): (number | null)[] {
  const { dist, time } = c, n = dist.length, end = lastOf(dist);
  return distances.map((d) => {
    if (!(d > 0) || n < 2 || end < d) return null;
    let best = Infinity, j = 1;
    for (let i = 0; i < n && dist[i] + d <= end; i++) {
      const target = dist[i] + d;
      while (j < n - 1 && dist[j] < target) j++;
      const span = dist[j] - dist[j - 1];
      const at = span > 0 ? time[j - 1] + ((time[j] - time[j - 1]) * (target - dist[j - 1])) / span : time[j];
      if (at - time[i] > 0 && at - time[i] < best) best = at - time[i];
    }
    return Number.isFinite(best) ? best : null;
  });
}

/** Moving seconds at each whole heart rate. */
function secondsByBpm(c: Course, hr: readonly number[]): Map<number, number> {
  const out = new Map<number, number>();
  for (let i = 1; i < c.dist.length && i < hr.length; i++) {
    const dt = c.time[i] - c.time[i - 1], v = Math.round((hr[i - 1] + hr[i]) / 2);
    if (dt > 0 && Number.isFinite(v) && v > 0) out.set(v, (out.get(v) ?? 0) + dt);
  }
  return out;
}

/**
 * The heart rate both held longest, to read their paces at: the bpm whose band (±`band`) the one with less time in it
 * still has the most time in. Null when neither band reaches `least` seconds for both.
 */
export function sharedHeartRate(a: Course, hrA: readonly number[], b: Course, hrB: readonly number[], band = 5, least = 180): number | null {
  const sa = secondsByBpm(a, hrA), sb = secondsByBpm(b, hrB);
  const inBand = (m: Map<number, number>, bpm: number) => { let s = 0; for (let v = bpm - band; v <= bpm + band; v++) s += m.get(v) ?? 0; return s; };
  let best: number | null = null, most = least;
  for (let bpm = 80; bpm <= 210; bpm++) {
    const both = Math.min(inBand(sa, bpm), inBand(sb, bpm));
    if (both >= most) { most = both; best = bpm; }
  }
  return best;
}

/** Seconds a metre, as if flat, over the moving time a heart rate stayed in [from, to); null under `least` seconds. */
function paceWhile(c: Course, hr: readonly number[], elevation: readonly number[] | null | undefined, inside: (bpm: number) => boolean, least: number): number | null {
  let t = 0, m = 0;
  const flat = elevation && elevation.length === c.dist.length ? elevation : null;
  for (let i = 1; i < c.dist.length && i < hr.length; i++) {
    const dt = c.time[i] - c.time[i - 1], dd = c.dist[i] - c.dist[i - 1], v = (hr[i - 1] + hr[i]) / 2;
    if (!(dt > 0) || !(dd > 0) || !Number.isFinite(v) || !inside(v)) continue;
    t += dt;
    m += flat ? dd * gradeFactor((flat[i] - flat[i - 1]) / dd) : dd;
  }
  return t >= least && m > 0 ? t / m : null;
}

/** Seconds a metre, as if flat, while the heart rate was within `band` of `bpm`. */
export const paceAtHeartRate = (c: Course, hr: readonly number[], elevation: readonly number[] | null | undefined, bpm: number, band = 5, least = 180): number | null =>
  paceWhile(c, hr, elevation, (v) => Math.abs(v - bpm) <= band, least);

/** Seconds a metre, as if flat, in each heart-rate zone (open where null; `toBpm` is the zone's highest beat, inclusive). */
export function paceInZones(c: Course, hr: readonly number[], elevation: readonly number[] | null | undefined, zones: readonly { fromBpm: number | null; toBpm: number | null }[], least = 60): (number | null)[] {
  return zones.map((z) => paceWhile(c, hr, elevation, (v) => (z.fromBpm == null || v >= z.fromBpm) && (z.toBpm == null || v < z.toBpm + 1), least));
}

/* ───────────── Ahead or behind ───────────── */

/** Where an activity was when: metres from the start and seconds of moving time, both growing. */
export interface Course { dist: readonly number[]; time: readonly number[] }

const lastOf = (v: readonly number[]): number => v[v.length - 1] ?? 0;

/**
 * Seconds this one was ahead (+) or behind (−) the other at each of `points` places along the distance both
 * covered: the other's time to the place less this one's.
 */
export function aheadBehind(now: Course, was: Course, points = 121): { at: number[]; gap: number[] } | null {
  const end = Math.min(lastOf(now.dist), lastOf(was.dist));
  if (!(end > 0) || points < 2) return null;
  const at: number[] = [], gap: number[] = [];
  for (let k = 0; k < points; k++) {
    const d = (end * k) / (points - 1);
    at.push(d);
    gap.push(timeAtDistance(was.dist, was.time, d) - timeAtDistance(now.dist, now.time, d));
  }
  return { at, gap };
}

/** Both at the same moment of moving time: how far each had gone, and how many metres this one led by (− behind). */
export function raceAt(now: Course, was: Course, seconds: number): { now: number; was: number; lead: number } {
  const a = valueAt(now.time, now.dist, seconds), b = valueAt(was.time, was.dist, seconds);
  return { now: a, was: b, lead: a - b };
}

/** The seconds the stretch from `fromM` to `toM` took. */
export const spanSeconds = (c: Course, fromM: number, toM: number): number => timeAtDistance(c.dist, c.time, toM) - timeAtDistance(c.dist, c.time, fromM);

/* ───────────── Best power ───────────── */

/** The efforts the best-power curve is read at, in seconds. */
export const POWER_DURATIONS: readonly number[] = [5, 30, 60, 300, 600, 1200, 3600];

/**
 * The highest average power held for each of `durations` (seconds), null where the ride was shorter. Each second
 * takes the reading in force then; a gap far longer than the watch's usual step is a stop and counts as no power.
 */
export function bestPower(time: readonly number[], power: readonly number[], durations: readonly number[] = POWER_DURATIONS): (number | null)[] {
  const n = Math.min(time.length, power.length);
  if (n < 2) return durations.map(() => null);
  const gaps: number[] = [];
  for (let i = 1; i < n; i++) if (time[i] > time[i - 1]) gaps.push(time[i] - time[i - 1]);
  gaps.sort((a, b) => a - b);
  const stop = Math.max(30, 4 * (gaps[gaps.length >> 1] ?? 1));
  const end = Math.floor(time[n - 1] - time[0]);
  const sums = new Float64Array(end + 1);
  let k = 0;
  for (let s = 0; s < end; s++) {
    const at = time[0] + s + 0.5;
    while (k < n - 2 && time[k + 1] <= at) k++;
    const w = power[k];
    const stopped = time[k + 1] - time[k] > stop;
    sums[s + 1] = sums[s] + (!stopped && Number.isFinite(w) && w > 0 ? w : 0);
  }
  return durations.map((d) => {
    if (d > end || d <= 0) return null;
    let best = 0;
    for (let s = 0; s + d <= end; s++) { const v = sums[s + d] - sums[s]; if (v > best) best = v; }
    return best / d;
  });
}

/* ───────────── Splits ───────────── */

export interface SplitPair { label: string; now: number; was: number; /** Seconds, now − was: below 0 is faster. */ diff: number }

/**
 * The whole splits both have, paired by place along the way (the first kilometre with the first), and their sum.
 * A part split at the end is left out of both: the two may have stopped at different places.
 */
export function pairSplits(now: readonly { label: string; durationS: number; partial: boolean }[], was: readonly { durationS: number; partial: boolean }[]): { rows: SplitPair[]; total: SplitPair | null } {
  const rows: SplitPair[] = [];
  for (let i = 0; i < Math.min(now.length, was.length); i++) {
    if (now[i].partial || was[i].partial) break;
    rows.push({ label: now[i].label, now: now[i].durationS, was: was[i].durationS, diff: now[i].durationS - was[i].durationS });
  }
  if (rows.length === 0) return { rows, total: null };
  const a = rows.reduce((s, r) => s + r.now, 0), b = rows.reduce((s, r) => s + r.was, 0);
  return { rows, total: { label: rows[rows.length - 1].label, now: a, was: b, diff: a - b } };
}

/* ───────────── Strength ───────────── */

/** An exercise's name as two logs can share it: "Bench Press", "bench press " and "Bench-press" are one. */
export const liftKey = (name: string): string => name.toLowerCase().normalize("NFKD").replace(/[^\p{L}\p{N}]+/gu, " ").trim();

export interface LiftNumbers {
  /** The set to star (the working set with the most volume), or the heaviest when every set did the same. */
  top: StrengthSet | null;
  /** Estimated one-rep max, kg, to the half kilo. */
  oneRepMax: number | null;
  /** Σ weight × reps over the working sets, kg. */
  volumeKg: number;
  sets: number;
  reps: number;
}

export function liftNumbers(ex: StrengthExercise): LiftNumbers {
  const working = ex.sets.filter((s) => !s.warmUp);
  const at = topSetIndex(ex.sets);
  const heaviest = working.reduce<StrengthSet | null>((m, s) => (m == null || (s.weightKg ?? 0) > (m.weightKg ?? 0) || ((s.weightKg ?? 0) === (m.weightKg ?? 0) && (s.reps ?? 0) > (m.reps ?? 0)) ? s : m), null);
  return {
    top: at >= 0 ? ex.sets[at] : heaviest,
    oneRepMax: exerciseOneRepMax(ex),
    volumeKg: working.reduce((s, x) => s + setVolume(x), 0),
    sets: working.length,
    reps: working.reduce((s, x) => s + (x.reps ?? 0), 0),
  };
}

export interface LiftPair { name: string; now: LiftNumbers | null; was: LiftNumbers | null; bodyweight: boolean }

/** Each exercise of either workout once, matched by name: this one's in its order, then those only the other had. */
export function matchLifts(now: readonly StrengthExercise[], was: readonly StrengthExercise[]): LiftPair[] {
  const left = new Map<string, StrengthExercise>();
  for (const ex of was) if (!left.has(liftKey(ex.name))) left.set(liftKey(ex.name), ex);
  const out: LiftPair[] = [];
  const seen = new Set<string>();
  for (const ex of now) {
    const key = liftKey(ex.name);
    if (seen.has(key)) continue;
    seen.add(key);
    const other = left.get(key);
    left.delete(key);
    out.push({ name: ex.name, now: liftNumbers(ex), was: other ? liftNumbers(other) : null, bodyweight: !!ex.bodyweight });
  }
  for (const ex of left.values()) out.push({ name: ex.name, now: null, was: liftNumbers(ex), bodyweight: !!ex.bodyweight });
  return out;
}

/** The same exercises in the same order (warm-ups and repeats aside). */
export function sameLiftOrder(now: readonly StrengthExercise[], was: readonly StrengthExercise[]): boolean {
  const names = (list: readonly StrengthExercise[]) => [...new Set(list.map((x) => liftKey(x.name)))];
  const a = names(now), b = names(was);
  return a.length > 0 && a.length === b.length && a.every((k, i) => k === b[i]);
}

/* ───────────── Swim ───────────── */

export interface SwimSetPair { now: SwimSet | null; was: SwimSet | null; /** The same reps, distance and stroke: their times compare. */ alike: boolean }

const swimSig = (s: SwimSet) => `${s.reps.length}×${s.distanceM}:${s.stroke}`;

/**
 * The two swims' sets lined up: each of this swim's sets with the next of the other's that swam the same reps,
 * distance and stroke, in order. Sets that found no twin are paired by where they fall between those (not alike),
 * and any still left over stand alone.
 */
export function matchSwimSets(now: readonly SwimSet[], was: readonly SwimSet[]): SwimSetPair[] {
  const twin: number[] = now.map(() => -1);
  let from = 0;
  now.forEach((s, i) => {
    for (let j = from; j < was.length; j++) if (swimSig(was[j]) === swimSig(s)) { twin[i] = j; from = j + 1; break; }
  });
  const out: SwimSetPair[] = [];
  let j = 0;
  for (let i = 0; i < now.length; i++) {
    if (twin[i] >= 0) {
      while (j < twin[i]) out.push({ now: null, was: was[j++], alike: false });
      out.push({ now: now[i], was: was[j++], alike: true });
      continue;
    }
    // The next anchor on this side, and whether the other side has an unmatched set before its twin.
    const next = twin.slice(i + 1).find((k) => k >= 0) ?? was.length;
    if (j < next) out.push({ now: now[i], was: was[j++], alike: false });
    else out.push({ now: now[i], was: null, alike: false });
  }
  while (j < was.length) out.push({ now: null, was: was[j++], alike: false });
  return out;
}

/** The swim's main set: the one with the most reps (three or more), the longer reps on a tie. */
export function mainSwimSet(sets: readonly SwimSet[]): number {
  let best = -1;
  sets.forEach((s, i) => {
    if (s.reps.length < 3) return;
    const b = sets[best];
    if (!b || s.reps.length > b.reps.length || (s.reps.length === b.reps.length && s.distanceM > b.distanceM)) best = i;
  });
  return best;
}

/** Fastest to slowest rep, seconds. */
export const repSpread = (set: SwimSet): number => (set.reps.length ? Math.max(...set.reps.map((r) => r.seconds)) - Math.min(...set.reps.map((r) => r.seconds)) : 0);

/* ───────────── Picking what to compare with ───────────── */

/** One activity the picker offers, with how it matches the one compared. */
export interface Candidate {
  id: string;
  start: string;
  name: string;
  distanceM: number | null;
  durationS: number;
  /** The same route, by GPS (or, for the sample athlete, by the route it is drawn on). */
  sameRoute: boolean;
  /** About the same distance (within 10%). */
  similar: boolean;
  /** Its route is known (GPS), so "not the same route" means another route. */
  routed?: boolean;
}

export type SuggestionWhy = "lastRoute" | "yearAgo" | "sameDistance" | "before";
export interface Suggestion { id: string; why: SuggestionWhy }

/** Whole days from one local start to another (b − a), whatever the clock changes did in between. */
export function daysBetween(a: string, b: string): number {
  const x = parseStart(a), y = parseStart(b);
  return Math.round((Date.UTC(y.getFullYear(), y.getMonth(), y.getDate()) - Date.UTC(x.getFullYear(), x.getMonth(), x.getDate())) / 86_400_000);
}

/**
 * Up to three to suggest, earlier ones only: the last time on this route, about a year before on it (300 to 430
 * days), the last of the same distance elsewhere, and the last ones before it to make up three.
 */
export function suggestions(start: string, list: readonly Candidate[]): Suggestion[] {
  const before = list.filter((c) => c.start < start).sort((a, b) => (a.start < b.start ? 1 : -1));
  const out: Suggestion[] = [];
  const taken = new Set<string>();
  const add = (c: Candidate | undefined, why: SuggestionWhy) => { if (c && !taken.has(c.id)) { taken.add(c.id); out.push({ id: c.id, why }); } };
  add(before.find((c) => c.sameRoute), "lastRoute");
  const year = before.filter((c) => c.sameRoute && !taken.has(c.id)).map((c) => ({ c, off: Math.abs(daysBetween(c.start, start) - 365) })).filter((x) => x.off <= 65).sort((a, b) => a.off - b.off)[0];
  add(year?.c, "yearAgo");
  add(before.find((c) => c.similar && !c.sameRoute), "sameDistance");
  for (const c of before) { if (out.length >= 3) break; add(c, "before"); }
  return out.slice(0, 3);
}

export type PickFilter = "route" | "distance" | "all";

/** The candidates a filter and a search leave, newest first. The search looks in the name and the date. */
export function filterCandidates(list: readonly Candidate[], filter: PickFilter, query: string, dayText: (start: string) => string): Candidate[] {
  const q = query.trim().toLowerCase();
  return list
    .filter((c) => filter === "all" || (filter === "route" ? c.sameRoute : c.similar))
    .filter((c) => !q || `${c.name} ${dayText(c.start)}`.toLowerCase().includes(q))
    .sort((a, b) => (a.start < b.start ? 1 : a.start > b.start ? -1 : 0));
}

/** At most this many others are compared with the one opened. */
export const MAX_OTHERS = 3;

/** The ids of a compare page, as its address carries them: the one opened first, then the others. */
export function compareHref(ids: readonly string[]): string {
  return `/activities/compare?ids=${ids.map(encodeURIComponent).join(",")}`;
}

/** The ids an address asks for: two to four, each once, in order. */
export function idsFrom(query: string | null): string[] {
  const out: string[] = [];
  for (const part of (query ?? "").split(",")) {
    let id: string;
    try { id = decodeURIComponent(part).trim(); } catch { continue; }
    if (id && !out.includes(id)) out.push(id);
  }
  return out.slice(0, MAX_OTHERS + 1);
}

/* ───────────── Several on one route ───────────── */

/** Which of `values` is best (the index), when better has a direction and there are two or more to choose from. */
export function bestIndex(values: readonly (number | null)[], better: Better): number {
  if (better === "none") return -1;
  let at = -1;
  values.forEach((v, i) => {
    if (v == null || !Number.isFinite(v)) return;
    if (at < 0 || (better === "higher" ? v > (values[at] as number) : v < (values[at] as number))) at = i;
  });
  return values.filter((v) => v != null).length >= 2 ? at : -1;
}

/** Each in turn better than the one before it (`values` oldest first). */
export function betterEachTime(values: readonly (number | null)[], better: Better): boolean {
  if (better === "none" || values.length < 2 || values.some((v) => v == null)) return false;
  for (let i = 1; i < values.length; i++) {
    const a = values[i - 1] as number, b = values[i] as number;
    if (better === "higher" ? !(b > a) : !(b < a)) return false;
  }
  return true;
}

/** Metres covered per heartbeat: a run's distance over its beats. Higher is fitter at the same effort. */
export function metresPerBeat(distanceM: number | null | undefined, durationS: number, avgHr: number | null | undefined): number | null {
  if (!distanceM || !(durationS > 0) || !avgHr || !(avgHr > 0)) return null;
  return distanceM / ((durationS / 60) * avgHr);
}

/** Last of an array, for growing series. */
export const lastValue = lastOf;
