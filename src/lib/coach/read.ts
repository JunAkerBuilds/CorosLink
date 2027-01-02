// The text Coach's read tools hand to the model, built from the athlete's own items. Pure. Numbers keep the
// precision the phone sent. Names and notes the athlete typed go through `quoted`.
import { climbOf, supportsElevation } from "@/lib/activityElevation";
import type { HubCalendarDay, HubWorkout } from "@/data/hub";
import { activeKcalByDay, usableProfile } from "@/data/sync/fuel";
import { restingKcal } from "@/data/sync/fuelTargets";
import type { ActivityDetailBody, NativeActivity, NativeFoodEntry, NativeGymPlanned, NativeGymWorkout, NativeNutrition } from "@/data/sync/native";
import { calendarDayKey } from "@/data/sync/native";
import { swimFromBody } from "@/data/sync/activities";
import { SWIM_REST_S, swimNumbers, swimSets, type SwimSet } from "@/lib/activityDetail";
import type { SavedWorkout } from "@/data/workouts";
import { clockAlong } from "@/lib/bestEfforts";
import { clock as clockText } from "@/lib/format";
import { timesFromDistance } from "@/lib/bestEfforts";
import type { Sport } from "@/lib/workout";
import { raceLines, zoneLines, zonesFromPhone, type AthleteZones } from "./zones";
import {
  dayLabel, dayOfRef, daysApart, familyOf, finite, isDay, localParts, mondayOfDay, quoted, refMs, shiftDay, SPORT_WORDS, timeLabel, today,
  type AthleteItems, type Clock, type Family,
} from "./items";

/* ───────────── Activities ───────────── */

export const paceOf = (a: Pick<NativeActivity, "distanceMeters" | "durationSeconds">): number | null =>
  finite(a.distanceMeters) && finite(a.durationSeconds) && a.distanceMeters > 0 && a.durationSeconds > 0 ? a.durationSeconds / (a.distanceMeters / 1000) : null;

const kmText = (m: number) => `${(m / 1000).toFixed(2)} km`;

/** Average speed or pace in the sport's own words. */
export function speedText(a: NativeActivity): string | null {
  const p = paceOf(a);
  if (p === null) return null;
  const family = familyOf(a.sport);
  if (family === "ride") return `${(3600 / p).toFixed(1)} km/h`;
  if (family === "swim") return `${clockText(p / 10, 2)} /100 m`;
  return `${clockText(p, 2)} /km`;
}

export function activityLine(a: NativeActivity, clock: Clock): string {
  const ms = refMs(a.start ?? 0), p = localParts(ms, clock);
  const parts = [`${dayLabel(p.day)} ${timeLabel(ms, clock)}`, `"${quoted(a.name) || SPORT_WORDS[a.sport] || "Workout"}"`, SPORT_WORDS[a.sport] ?? a.sport];
  if (finite(a.distanceMeters) && a.distanceMeters > 0) parts.push(kmText(a.distanceMeters));
  if (finite(a.durationSeconds)) parts.push(clockText(a.durationSeconds, 2));
  const s = speedText(a);
  if (s) parts.push(s);
  if (finite(a.averageHR)) parts.push(`avg HR ${a.averageHR}`);
  if (finite(a.maxHR)) parts.push(`max HR ${a.maxHR}`);
  if (finite(a.trainingLoad)) parts.push(`load ${a.trainingLoad}`);
  const gain = climbOf(a);
  if (gain != null) parts.push(`+${Math.round(gain)} m`);
  if (finite(a.averagePower)) parts.push(`${a.averagePower} W`);
  return `${parts.join(" · ")} [id ${a.id}]`;
}

const FAMILIES: readonly string[] = ["run", "walk", "hike", "ride", "swim", "strength", "other"];

export type ActivityGroup = "week" | "month" | "year";

export interface ActivitiesInput {
  /** Days back from today; used when start_date is not given. */
  days?: number;
  start_date?: string;
  end_date?: string;
  sport?: string;
  limit?: number;
  /** Paging: only activities older than this one, from the last page's footer. */
  before_id?: string;
  /** Totals per period instead of one line per activity. */
  group_by?: string;
}

/** Most period lines one totals answer gives; past it the model is told to group coarser or narrow the range. */
const MAX_GROUPS = 120;
const GROUPS: readonly string[] = ["week", "month", "year"];

/** The days an activities call covers, oldest and newest, inclusive. Swapped when given the wrong way round. */
export function activityRange(clock: Clock, input: Pick<ActivitiesInput, "days" | "start_date" | "end_date">): { from: string; to: string } {
  const now = today(clock);
  const end = isDay(input.end_date) ? input.end_date : now;
  const start = isDay(input.start_date) ? input.start_date : shiftDay(end, -(Math.max(1, Math.round(input.days ?? 14)) - 1));
  return start <= end ? { from: start, to: end } : { from: end, to: start };
}

/**
 * Activities in a date range, newest first, a page at a time; or, with group_by, totals per week, month or year so a
 * long stretch of history fits in a few lines. Every activity on this computer is reachable: by range, then by paging.
 */
export function readActivities(items: AthleteItems, clock: Clock, input: ActivitiesInput): string {
  const { from, to } = activityRange(clock, input);
  const family = input.sport && FAMILIES.includes(input.sport) ? (input.sport as Family) : null;
  const span = `${dayLabel(from)} to ${dayLabel(to)}`;
  const inRange = items.activities.filter((a) => {
    const day = dayOfRef(a.start ?? 0, clock);
    return day >= from && day <= to && (!family || familyOf(a.sport) === family);
  });
  const history = historyLine(items, clock);
  if (!inRange.length) return [`No ${family ? `${family} ` : ""}activities from ${span}.`, history].filter(Boolean).join("\n");

  if (input.group_by && GROUPS.includes(input.group_by)) return [activityTotals(inRange, clock, input.group_by as ActivityGroup, span), history].filter(Boolean).join("\n");

  let page = inRange;
  if (typeof input.before_id === "string") {
    const at = inRange.findIndex((a) => a.id === input.before_id);
    if (at < 0) return `No activity ${quoted(input.before_id, 60)} in ${span}${family ? ` for ${family}` : ""}. Use before_id from the last page's footer, with the same range and sport.`;
    page = inRange.slice(at + 1);
    if (!page.length) return `No activities older than ${quoted(input.before_id, 60)} in ${span}.`;
  }
  const limit = Math.max(1, Math.min(60, Math.round(input.limit ?? 40)));
  const shown = page.slice(0, limit), skipped = inRange.length - page.length, left = page.length - shown.length;
  const head = `${inRange.length} ${inRange.length === 1 ? "activity" : "activities"} from ${span}${skipped || left ? `, showing ${skipped + 1}–${skipped + shown.length}` : ""}, newest first:`;
  const out = [head, ...shown.map((a) => activityLine(a, clock))];
  if (left) out.push(`${left} older in this range: call again with the same range and before_id "${shown[shown.length - 1].id}". For trends over many weeks, group_by week, month or year is shorter.`);
  if (history) out.push(history);
  return out.join("\n");
}

/** How far back the activities on this computer reach, so the model knows what range it can ask for. */
function historyLine(items: AthleteItems, clock: Clock): string {
  const all = items.activities;
  if (!all.length) return "";
  return `All activities on this computer: ${all.length}, from ${dayLabel(dayOfRef(all[all.length - 1].start ?? 0, clock))} to ${dayLabel(dayOfRef(all[0].start ?? 0, clock))}.`;
}

interface Totals { count: number; meters: number; seconds: number; paceSeconds: number; paceMeters: number; hrSeconds: number; hrSum: number; load: number; climb: number }

const periodOf = (day: string, group: ActivityGroup): string => (group === "week" ? mondayOfDay(day) : group === "month" ? day.slice(0, 7) : day.slice(0, 4));

const periodLabel = (key: string, group: ActivityGroup): string => (group === "week" ? `week of ${dayLabel(key)}` : key);

/** Totals per period and sport family, newest period first. Pace and heart rate are time-weighted. */
export function activityTotals(list: readonly NativeActivity[], clock: Clock, group: ActivityGroup, span: string): string {
  const periods = new Map<string, Map<Family, Totals>>();
  for (const a of list) {
    const key = periodOf(dayOfRef(a.start ?? 0, clock), group), fam = familyOf(a.sport);
    const byFamily = periods.get(key) ?? new Map<Family, Totals>();
    periods.set(key, byFamily);
    const t = byFamily.get(fam) ?? { count: 0, meters: 0, seconds: 0, paceSeconds: 0, paceMeters: 0, hrSeconds: 0, hrSum: 0, load: 0, climb: 0 };
    byFamily.set(fam, t);
    const sec = finite(a.durationSeconds) && a.durationSeconds > 0 ? a.durationSeconds : 0;
    const m = finite(a.distanceMeters) && a.distanceMeters > 0 ? a.distanceMeters : 0;
    t.count += 1;
    t.seconds += sec;
    t.meters += m;
    if (sec && m) { t.paceSeconds += sec; t.paceMeters += m; }
    if (sec && finite(a.averageHR)) { t.hrSeconds += sec; t.hrSum += a.averageHR * sec; }
    if (finite(a.trainingLoad)) t.load += a.trainingLoad;
    t.climb += climbOf(a) ?? 0;
  }
  const keys = [...periods.keys()].sort().reverse();
  const out = [`${list.length} ${list.length === 1 ? "activity" : "activities"} from ${span}, totals by ${group}, newest first${keys.length > MAX_GROUPS ? `, newest ${MAX_GROUPS} of ${keys.length} ${group}s shown (group by a longer period or narrow the range for the rest)` : ""}:`];
  for (const key of keys.slice(0, MAX_GROUPS)) {
    const byFamily = periods.get(key)!;
    for (const fam of FAMILIES as Family[]) {
      const t = byFamily.get(fam);
      if (!t) continue;
      const parts = [`${periodLabel(key, group)} ${fam}`, `${t.count}×`];
      if (t.meters > 0) parts.push(kmText(t.meters));
      if (t.seconds > 0) parts.push(clockText(t.seconds));
      if (t.paceMeters > 0) {
        const p = t.paceSeconds / (t.paceMeters / 1000);
        parts.push(fam === "ride" ? `${(3600 / p).toFixed(1)} km/h` : fam === "swim" ? `${clockText(p / 10, 2)} /100 m` : `${clockText(p, 2)} /km`);
      }
      if (t.hrSeconds > 0) parts.push(`avg HR ${Math.round((t.hrSum / t.hrSeconds) * 10) / 10}`);
      if (t.load > 0) parts.push(`load ${Math.round(t.load * 10) / 10}`);
      if (t.climb > 0) parts.push(`+${Math.round(t.climb)} m`);
      out.push(parts.join(" · "));
    }
  }
  return out.join("\n");
}

export function findActivity(items: AthleteItems, id: unknown): NativeActivity | null {
  return typeof id === "string" ? items.activities.find((a) => a.id === id) ?? null : null;
}

export function readActivity(items: AthleteItems, clock: Clock, id: unknown): string {
  const a = findActivity(items, id);
  if (!a) return "No activity with that id. Use an id from read_activities.";
  const out = [activityLine(a, clock)];
  if (finite(a.calories)) out.push(`Calories ${a.calories}`);
  if (finite(a.averageCadence)) out.push(`Cadence ${a.averageCadence} spm`);
  const d = items.details[a.id];
  if (!d) return [...out, "The phone has not sent this activity's laps or streams."].join("\n");
  const laps = d.laps ?? [];
  if (laps.length) {
    out.push(`Laps (${laps.length}):`);
    for (const l of laps.slice(0, 60)) {
      const p = finite(l.distanceM) && l.distanceM > 0 && l.durationS > 0 ? ` · ${speedWords(familyOf(a.sport), l.distanceM / l.durationS)}` : "";
      out.push(`  ${l.n}${l.name ? ` "${quoted(l.name, 40)}"` : ""}: ${finite(l.distanceM) ? `${l.distanceM.toFixed(0)} m · ` : ""}${clockText(l.durationS, 2)}${p}${finite(l.avgHr) ? ` · HR ${l.avgHr}` : ""}${finite(l.maxHr) ? ` (max ${l.maxHr})` : ""}${finite(l.cadence) ? ` · ${l.cadence} spm` : ""}${supportsElevation(a) && finite(l.elevationM) ? ` · ${l.elevationM >= 0 ? "+" : ""}${l.elevationM} m` : ""}`);
    }
  }
  const zones = d.zones ?? [];
  if (zones.length) out.push(`Time in heart rate zones: ${zones.map((z) => `Z${z.zone} ${clockText(z.seconds)}`).join(", ")}`);
  const swim = familyOf(a.sport) === "swim" ? poolLines(d, a.distanceMeters ?? null) : [];
  out.push(...swim);
  if (!laps.length && !zones.length && !swim.length) out.push("No laps or zones in what the phone sent.");
  return out.join("\n");
}

const per100 = (seconds: number) => `${clockText(seconds)} /100 m`;
const strokeName = (stroke: string) => (stroke === "mixed" ? "mixed strokes" : stroke.toLowerCase());

function swimSetLine(set: SwimSet): string {
  const what = `${set.reps.length > 1 ? `${set.reps.length} × ` : ""}${Math.round(set.distanceM)} m ${strokeName(set.stroke)}${set.intervalS ? ` on ${clockText(set.intervalS)}` : ""}`;
  const timing = set.reps.length > 1 ? `average ${clockText(set.avgRepS)}${set.avgRestS != null ? `, rest ${clockText(set.avgRestS)}` : ""}` : clockText(set.seconds);
  return `  ${what} · ${timing} · ${per100(set.paceS)}`;
}

/**
 * A pool swim's lengths, as its page reads them from the FIT file (`swimFromBody`): the swim's numbers, the strokes it
 * was swum in, and the sets its rests make. Nothing when the watch gave no lengths (open water, or no file read).
 */
function poolLines(d: ActivityDetailBody, distanceM: number | null): string[] {
  const data = swimFromBody(d, distanceM);
  if (!data) return [];
  const n = swimNumbers(data), parts = [`${data.poolM} m pool`, `${n.lengths} lengths`, `${Math.round(n.distanceM)} m`];
  if (n.paceS != null) parts.push(`${per100(n.paceS)} while swimming`);
  if (n.swolf != null) parts.push(`SWOLF ${n.swolf.toFixed(1)}`);
  if (n.strokesPerLength != null) parts.push(`${n.strokesPerLength.toFixed(1)} strokes a length`);
  if (n.strokeRate != null) parts.push(`${Math.round(n.strokeRate)} strokes a minute`);
  if (n.perStrokeM != null) parts.push(`${n.perStrokeM.toFixed(2)} m a stroke`);
  if (n.restS > 0) parts.push(`${clockText(n.restS)} resting, ${clockText(n.activeS)} swimming`);
  const out = [`Pool lengths from the watch: ${parts.join(" · ")}`];
  if (n.mix.length > 1) out.push(`Strokes: ${n.mix.map((m) => `${strokeName(m.stroke)} ${Math.round(m.distanceM)} m (${Math.round(m.share * 100)}%)`).join(", ")}`);
  const sets = swimSets(data);
  out.push(`Sets (a rest of ${SWIM_REST_S} s or more at the wall ends a repetition):`);
  for (const set of sets.slice(0, 40)) out.push(swimSetLine(set));
  if (sets.length > 40) out.push(`  … ${sets.length - 40} more sets.`);
  return out;
}

export interface StreamsInput { from_km?: number; to_km?: number; from_minute?: number; to_minute?: number; points?: number }

/** Most rows one streams answer gives; the default is fewer, enough to see the shape of a whole run. */
export const MAX_STREAM_ROWS = 300;
const STREAM_ROWS = 60;

const round = (v: number, places: number) => Math.round(v * 10 ** places) / 10 ** places;

/** A speed in the sport's own words, as `speedText` gives an activity's. */
export function speedWords(family: Family, mps: number): string {
  if (family === "ride") return `${(mps * 3.6).toFixed(1)} km/h`;
  const perKm = 1000 / mps;
  return family === "swim" ? `${clockText(perKm / 10, 2)} /100 m` : `${clockText(perKm, 2)} /km`;
}

/** One activity's streams with distance and elapsed time at every sample, whichever axis they run along. */
export interface Track {
  n: number;
  axis: "distance" | "time";
  /** Metres from the start; NaN where the speed couldn't give it. */
  dist: number[];
  /** Seconds from the start; NaN where the speed couldn't give it. */
  time: number[];
  speed?: number[]; hr?: number[]; cadence?: number[]; power?: number[]; elevation?: number[];
}

/**
 * The track an activity's stored streams give, or null with fewer than two samples. Time along a distance axis is the
 * moving time the speed gives; with `clock`, the watch's own clock where the recording carries it (`elapsedS`, stops
 * included), as best efforts are timed.
 */
export function trackOf(items: AthleteItems, activity: NativeActivity, clock = false): Track | null {
  const s = items.details[activity.id]?.streams;
  const n = s?.x?.length ?? 0;
  if (!s || n < 2) return null;
  const at = (v: number[] | undefined, i: number) => (v && finite(v[i]) ? v[i] : undefined);
  const dist: number[] = new Array(n), time: number[] = new Array(n);
  dist[0] = s.axis === "distance" ? s.x[0] : 0;
  time[0] = s.axis === "time" ? s.x[0] : 0;
  // Distance recordings derive time from speed; a stopped sample keeps the last moving speed instead of NaN forever.
  const movingTimes = s.axis === "distance" && s.speedMps ? timesFromDistance(s.x, s.speedMps, 0.2) : null;
  for (let i = 1; i < n; i++) {
    const dx = s.x[i] - s.x[i - 1];
    if (s.axis === "distance") {
      dist[i] = s.x[i];
      time[i] = movingTimes ? movingTimes[i] : NaN;
    } else {
      const v0 = at(s.speedMps, i - 1), v1 = at(s.speedMps, i);
      const v = v0 !== undefined && v1 !== undefined ? (v0 + v1) / 2 : v1 ?? v0;
      time[i] = s.x[i];
      dist[i] = dist[i - 1] + (v !== undefined ? v * dx : NaN);
    }
  }
  const watchClock = clock && s.axis === "distance" ? clockAlong(s.x, s.elapsedS, undefined) : null;
  if (watchClock) for (let i = 0; i < n; i++) time[i] = watchClock[i] - watchClock[0];
  return { n, axis: s.axis, dist, time, speed: s.speedMps, hr: s.hr, cadence: s.cadence, power: s.powerW, elevation: supportsElevation(activity) ? s.elevationM : undefined };
}

/**
 * One activity's recorded streams (pace or speed, heart rate, cadence, power, elevation) along the way, from what its
 * FIT file gave: the whole activity in a few dozen rows, or a part of it (by kilometre or minute) in finer rows. Each
 * row averages the samples in it; pace over a row is its distance over its time.
 */
export function readStreams(items: AthleteItems, clock: Clock, id: unknown, input: StreamsInput = {}): string {
  const a = findActivity(items, id);
  if (!a) return "No activity with that id. Use an id from read_activities.";
  const track = trackOf(items, a);
  if (!track) return `${activityLine(a, clock)}\nNo streams stored for this activity: only its summary${items.details[a.id]?.laps?.length ? " and laps (read_training activity)" : ""}.`;
  const s = items.details[a.id]!.streams!, n = track.n, { dist, time } = track;
  const fam = familyOf(a.sport);
  const at = (v: number[] | undefined, i: number) => (v && finite(v[i]) ? v[i] : undefined);
  const byKm = finite(input.from_km) || finite(input.to_km);
  const along = byKm ? dist.map((m) => m / 1000) : time.map((t) => t / 60);
  const lo = byKm ? input.from_km : input.from_minute, hi = byKm ? input.to_km : input.to_minute;
  const picked: number[] = [];
  for (let i = 0; i < n; i++) if ((!finite(lo) || along[i] >= lo) && (!finite(hi) || along[i] <= hi)) picked.push(i);
  if (picked.length < 2) return `${activityLine(a, clock)}\nNothing recorded between ${finite(lo) ? lo : "the start"} and ${finite(hi) ? hi : "the end"} ${byKm ? "km" : "minutes"}.`;
  const rows = Math.max(1, Math.min(MAX_STREAM_ROWS, Math.round(input.points ?? STREAM_ROWS), picked.length - 1));
  const have = (["speedMps", "hr", "cadence", "powerW", "elevationM"] as const).filter((k) => (k === "elevationM" ? track.elevation : s[k])?.some(finite));
  if (!have.length) return `${activityLine(a, clock)}\nNo usable streams for this activity.`;
  const totalS = time[n - 1], spacing = finite(totalS) && totalS > 0 ? `about one every ${round(totalS / (n - 1), 1)} s` : `about one every ${round((dist[n - 1] - dist[0]) / (n - 1), 1)} m`;
  const out = [
    activityLine(a, clock),
    `${n} samples stored (${spacing}): ${have.map((k) => ({ speedMps: fam === "ride" ? "speed" : "pace", hr: "heart rate", cadence: "cadence", powerW: "power", elevationM: "elevation" })[k]).join(", ")}. ${rows < picked.length - 1 ? `Each row below averages ${round((picked.length - 1) / rows, 1)} of them; ask for a part (from_km/to_km or from_minute/to_minute) for finer rows.` : "One row per sample."}`,
  ];
  for (let r = 0; r < rows; r++) {
    const i0 = picked[Math.floor((r * (picked.length - 1)) / rows)], i1 = picked[Math.floor(((r + 1) * (picked.length - 1)) / rows)];
    const parts = finite(dist[i1]) ? [`km ${round(dist[i1] / 1000, 2).toFixed(2)}`] : [];
    if (finite(time[i1])) parts.push(clockText(time[i1]));
    const dd = dist[i1] - dist[i0], dt = time[i1] - time[i0];
    if (s.speedMps && finite(dd) && finite(dt) && dt > 0 && dd > 0) parts.push(speedWords(fam, dd / dt));
    const mean = (v: number[] | undefined, unit: string, places: number) => {
      let sum = 0, count = 0;
      for (let i = i0 + 1; i <= i1; i++) { const x = at(v, i); if (x !== undefined) { sum += x; count++; } }
      if (count) parts.push(`${round(sum / count, places)}${unit}`);
    };
    mean(s.hr, " bpm", 1);
    mean(s.cadence, " spm", 1);
    mean(s.powerW, " W", 1);
    const e = at(track.elevation, i1);
    if (e !== undefined) parts.push(`${round(e, 1)} m`);
    out.push(parts.join(" · "));
  }
  return out.join("\n");
}

/* ───────────── Health ───────────── */

export type HealthMetric = "hrv" | "resting_hr" | "sleep" | "sleep_score" | "stress" | "steps" | "load";

export const METRIC_WORDS: Record<HealthMetric, { name: string; unit: string }> = {
  hrv: { name: "Overnight HRV", unit: "ms" }, resting_hr: { name: "Resting heart rate", unit: "bpm" }, sleep: { name: "Sleep", unit: "h" },
  sleep_score: { name: "Sleep score", unit: "" }, stress: { name: "Stress", unit: "" }, steps: { name: "Steps", unit: "" }, load: { name: "Training load", unit: "" },
};

export const isMetric = (v: unknown): v is HealthMetric => typeof v === "string" && v in METRIC_WORDS;

/** One value per day for `metric`, oldest first, only days that have it, ending today or earlier. */
export function metricSeries(items: AthleteItems, clock: Clock, metric: HealthMetric, days: number): { day: string; value: number }[] {
  const end = today(clock), from = shiftDay(end, -(days - 1));
  const out = new Map<string, number>();
  for (const d of items.days) {
    const day = calendarDayKey(d.day);
    if (day < from || day > end) continue;
    const v = metric === "hrv" ? d.hrv : metric === "resting_hr" ? d.restingHR : metric === "stress" ? d.stress : metric === "steps" ? d.steps
      : metric === "load" ? d.trainingLoad : metric === "sleep" ? (finite(d.sleepMinutes) ? Math.round((d.sleepMinutes / 60) * 100) / 100 : undefined) : d.sleepScore;
    if (finite(v)) out.set(day, v);
  }
  if (metric === "sleep" || metric === "sleep_score") {
    for (const n of items.nights) {
      const day = calendarDayKey(n.day);
      if (day < from || day > end) continue;
      const v = metric === "sleep" ? (finite(n.totalMinutes) ? Math.round((n.totalMinutes / 60) * 100) / 100 : undefined) : n.score;
      if (finite(v)) out.set(day, v);
    }
  }
  return [...out].map(([day, value]) => ({ day, value })).sort((a, b) => (a.day < b.day ? -1 : 1));
}

/** The middle 80% of the values: what is "usual" for this athlete. Null with fewer than five. */
export function usualRange(values: readonly number[]): [number, number] | null {
  if (values.length < 5) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const at = (q: number) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.round(q * (sorted.length - 1))))];
  return [at(0.1), at(0.9)];
}

const mean = (v: readonly number[]) => v.reduce((t, x) => t + x, 0) / v.length;
const oneDp = (n: number) => String(Math.round(n * 10) / 10);

function seriesText(items: AthleteItems, clock: Clock, metric: HealthMetric, days: number): string {
  const s = metricSeries(items, clock, metric, days), w = METRIC_WORDS[metric];
  if (!s.length) return `${w.name}: nothing from the phone in the last ${days} days.`;
  const values = s.map((p) => p.value), usual = usualRange(values);
  const last = s.slice(-14).map((p) => `${dayLabel(p.day)} ${p.value}`).join(", ");
  return `${w.name}${w.unit ? ` (${w.unit})` : ""}, ${s.length} days: average ${oneDp(mean(values))}, lowest ${Math.min(...values)}, highest ${Math.max(...values)}${usual ? `, usual range ${usual[0]} to ${usual[1]}` : ""}. Latest: ${last}`;
}

export function readHealth(items: AthleteItems, clock: Clock, input: { topic?: string; days?: number }): string {
  const days = Math.max(1, Math.min(400, Math.round(input.days ?? 30)));
  const topic = input.topic ?? "all";
  const out: string[] = [];
  const want = (t: string) => topic === "all" || topic === t;
  if (want("sleep")) {
    out.push(seriesText(items, clock, "sleep", days), seriesText(items, clock, "sleep_score", days));
    const night = items.nights[items.nights.length - 1];
    if (night) {
      const stage = [["deep", night.deepMinutes], ["light", night.lightMinutes], ["REM", night.remMinutes], ["awake", night.awakeMinutes]]
        .filter((x): x is [string, number] => finite(x[1])).map(([n, m]) => `${n} ${m} min`).join(", ");
      const day = calendarDayKey(night.day), ago = daysApart(day, today(clock));
      // Only today's is last night: COROS can be days late, and Coach repeats the words it reads.
      out.push(`${ago === 0 ? `Last night (${dayLabel(day)})` : `Latest night (${dayLabel(day)}), ${ago === 1 ? "1 day" : `${ago} days`} ago, nothing newer yet`}: ${finite(night.totalMinutes) ? `${Math.floor(night.totalMinutes / 60)} h ${night.totalMinutes % 60} min` : "length unknown"}${finite(night.score) ? `, score ${night.score}` : ""}${stage ? `, ${stage}` : ""}${finite(night.bedtime) ? `, in bed ${timeLabel(refMs(night.bedtime), clock)}` : ""}${finite(night.wakeTime) ? `, up ${timeLabel(refMs(night.wakeTime), clock)}` : ""}${finite(night.napMinutes) && night.napMinutes > 0 ? `, naps ${night.napMinutes} min` : ""}`);
    }
  }
  if (want("hrv")) out.push(seriesText(items, clock, "hrv", days));
  if (want("resting_hr")) out.push(seriesText(items, clock, "resting_hr", days));
  if (want("stress")) out.push(seriesText(items, clock, "stress", days));
  if (want("steps")) out.push(seriesText(items, clock, "steps", days));
  if (want("energy")) {
    const e = items.energy[today(clock)];
    if (!e) out.push("Energy: nothing from the phone for today.");
    else out.push(`Energy today: ${e.now ? `now ${e.now.level}` : "no current level"}${e.woke ? `, woke at ${e.woke.level}` : ""}${e.bedtime ? `, went to bed at ${e.bedtime.level}` : ""}${e.trend ? `, trend ${e.trend}` : ""}${e.learning ? " (still learning this athlete)" : ""}. Events: ${(e.events ?? []).slice(0, 12).map((v) => `${v.kind}${v.workoutName ? ` "${quoted(v.workoutName, 40)}"` : ""}${finite(v.change) ? ` ${v.change > 0 ? "+" : ""}${v.change}` : ""}`).join(", ") || "none"}`);
  }
  return out.length ? out.join("\n") : "Unknown topic. Use sleep, hrv, resting_hr, stress, steps, energy or all.";
}

/* ───────────── Training ───────────── */

/** Fitness, fatigue and form on the last day the phone computed. */
export function formNow(items: AthleteItems): { fitness: number; fatigue: number; form: number; day: string } | null {
  const f = items.training?.fitness;
  if (!f || !isDay(f.start) || !f.fitness?.length || f.fatigue?.length !== f.fitness.length) return null;
  const i = f.fitness.length - 1;
  return { fitness: f.fitness[i], fatigue: f.fatigue[i], form: Math.round((f.fitness[i] - f.fatigue[i]) * 10) / 10, day: shiftDay(f.start, i) };
}

export function weekTotals(items: AthleteItems, clock: Clock, monday: string): { seconds: number; metres: number; load: number; count: number } {
  const end = shiftDay(monday, 6);
  let seconds = 0, metres = 0, load = 0, count = 0;
  for (const a of items.activities) {
    const day = dayOfRef(a.start ?? 0, clock);
    if (day < monday || day > end) continue;
    count += 1;
    seconds += a.durationSeconds ?? 0;
    metres += a.distanceMeters ?? 0;
    load += a.trainingLoad ?? 0;
  }
  return { seconds, metres, load, count };
}

export function readTraining(items: AthleteItems, clock: Clock, input: { topic?: string }): string {
  const t = items.training, topic = input.topic ?? "all", out: string[] = [];
  const want = (x: string) => topic === "all" || topic === x;
  if (want("load")) {
    const l = t?.load;
    out.push(l ? `Load: acute (7 d) ${l.acute ?? "?"}, chronic (28 d) ${l.chronic ?? "?"}, ratio ${l.ratio ?? "?"}${l.status ? `, status "${quoted(l.status, 30)}"` : ""}${finite(l.weekTotal) ? `, this week ${l.weekTotal}` : ""}` : "Load: nothing from the phone.");
    if (t?.readiness) out.push(`Readiness ${t.readiness.score}${t.readiness.status ? ` ("${quoted(t.readiness.status, 30)}")` : ""}`);
  }
  if (want("fitness")) {
    const f = formNow(items);
    if (!f) out.push("Fitness and fatigue: nothing from the phone.");
    else {
      const series = t!.fitness!, n = series.fitness.length;
      const back = (d: number) => (n - 1 - d >= 0 ? `${series.fitness[n - 1 - d]}/${series.fatigue[n - 1 - d]}` : "n/a");
      out.push(`Fitness ${f.fitness}, fatigue ${f.fatigue}, form ${f.form > 0 ? "+" : ""}${f.form} on ${dayLabel(f.day)}. Fitness/fatigue 7 days ago ${back(7)}, 28 days ago ${back(28)}, 84 days ago ${back(84)}.`);
    }
  }
  if (want("week")) {
    const monday = shiftDay(today(clock), -((localParts(clock.nowMs, clock).weekday + 6) % 7));
    for (let w = 0; w < 6; w++) {
      const m = shiftDay(monday, -7 * w), tot = weekTotals(items, clock, m);
      out.push(`Week of ${dayLabel(m)}: ${tot.count} activities, ${clockText(tot.seconds)}, ${kmText(tot.metres)}, load ${Math.round(tot.load)}${w === 0 ? " (so far)" : ""}`);
    }
    if (finite(t?.weeklyGoalMinutes)) out.push(`Weekly goal: ${t.weeklyGoalMinutes} minutes`);
  }
  if (want("records")) {
    const bests = t?.bests ?? [];
    out.push(bests.length ? `Personal bests: ${bests.map((b) => `${quoted(b.name, 20)} ${clockText(b.seconds, 2)}${finite(b.at) ? ` (${dayLabel(dayOfRef(b.at, clock))} ${new Date(refMs(b.at)).getUTCFullYear()})` : ""}`).join("; ")}` : "Personal bests: nothing from the phone.");
  }
  if (want("predictions")) {
    const p = t?.predictions ?? [];
    out.push(p.length ? `Race predictions: ${p.map((x) => `${quoted(x.name, 20)} ${clockText(x.seconds, 2)}`).join("; ")}` : "Race predictions: nothing from the phone.");
  }
  return out.length ? out.join("\n") : "Unknown topic. Use load, fitness, week, records, predictions or all.";
}

/* ───────────── Calendar ───────────── */

/** One planned thing on the calendar, from any of its three sources, with what is needed to move or remove it. */
export interface PlanEntry {
  id: string;
  date: string;
  sport: Sport;
  name: string;
  detail: string;
  source: "coros" | "browser" | "synced";
  load?: number;
  coros?: { idInPlan: string; name: string; workout: HubWorkout | null };
  browser?: { workoutId: string };
  planned?: NativeGymPlanned;
}

const HUB_SPORT: Record<string, Sport> = { run: "run", trailRun: "run", bike: "ride", swim: "swim", strength: "strength", hyrox: "strength" };

/** Everything planned: the COROS calendar (when Training Hub is connected), workouts saved in the browser, gym routines put on a day. */
export function planEntries(items: AthleteItems, hubDays: readonly HubCalendarDay[] | null, browser: readonly SavedWorkout[]): PlanEntry[] {
  const out: PlanEntry[] = [];
  for (const d of hubDays ?? []) {
    for (const w of d.workouts) {
      const t = w.totals, parts: string[] = [];
      if (t && t.sets > 0) parts.push(`${t.sets} sets`);
      else { if (t && t.meters > 0) parts.push(kmText(t.meters)); if (t && t.seconds > 0) parts.push(clockText(t.seconds)); }
      out.push({
        id: `coros-${d.day}-${w.idInPlan}`, date: d.day, sport: (w.sport && HUB_SPORT[w.sport]) || "run", name: quoted(w.name) || "Workout",
        detail: parts.join(" · "), source: "coros", coros: { idInPlan: w.idInPlan, name: w.name, workout: w.workout },
      });
    }
  }
  for (const w of browser) {
    if (!w || typeof w.id !== "string" || !isDay(w.date)) continue;
    out.push({
      id: `browser-${w.id}`, date: w.date, sport: w.sport, name: quoted(w.name) || "Workout", detail: quoted(w.summary?.detail ?? "", 120),
      source: "browser", load: finite(w.summary?.load) ? w.summary.load : undefined, browser: { workoutId: w.id },
    });
  }
  const routines = new Map(items.routines.map((r) => [r.id, r]));
  for (const p of items.planned) {
    if (!p.day || !finite(p.day.year)) continue;
    const r = routines.get(p.routineID), count = r?.entries?.length ?? 0;
    out.push({
      id: `gym-${p.id}`, date: calendarDayKey(p.day), sport: "strength", name: quoted(r?.name) || "Gym workout",
      detail: count ? `${count} ${count === 1 ? "exercise" : "exercises"}` : "", source: "synced", planned: p,
    });
  }
  return out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id < b.id ? -1 : 1));
}

const SOURCE_WORDS = { coros: "COROS calendar", browser: "saved on this computer", synced: "gym routine from the phone" } as const;

export function readCalendar(items: AthleteItems, clock: Clock, entries: readonly PlanEntry[], input: { from?: string; to?: string }, hubNote: string | null): string {
  const now = today(clock);
  const from = isDay(input.from) ? input.from : shiftDay(now, -7);
  let to = isDay(input.to) ? input.to : shiftDay(now, 14);
  if (to < from) to = from;
  if (shiftDay(from, 62) < to) to = shiftDay(from, 62);
  const out: string[] = [`Calendar ${dayLabel(from)} to ${dayLabel(to)} (today is ${dayLabel(now)}):`];
  for (let day = from; day <= to; day = shiftDay(day, 1)) {
    const done = items.activities.filter((a) => dayOfRef(a.start ?? 0, clock) === day).reverse();
    const planned = entries.filter((e) => e.date === day);
    if (!done.length && !planned.length) continue;
    out.push(`${dayLabel(day)}${day === now ? " (today)" : ""}:`);
    for (const e of planned) out.push(`  planned: "${e.name}" ${e.sport}${e.detail ? ` · ${e.detail}` : ""} (${SOURCE_WORDS[e.source]}) [entry ${e.id}]`);
    for (const a of done) out.push(`  done: ${activityLine(a, clock)}`);
  }
  if (out.length === 1) out.push("Nothing planned or recorded in this range.");
  if (hubNote) out.push(hubNote);
  return out.join("\n");
}

/* ───────────── Fuel ───────────── */

export interface Eaten { kcal: number; protein: number; carbs: number; fat: number; fiber: number }

const scaled = (n: NativeNutrition | undefined, grams: number): Eaten => {
  const f = (finite(grams) ? grams : 0) / 100;
  return { kcal: (n?.kcal ?? 0) * f, protein: (n?.proteinG ?? 0) * f, carbs: (n?.carbsG ?? 0) * f, fat: (n?.fatG ?? 0) * f, fiber: (n?.fiberG ?? 0) * f };
};

export const entriesOn = (items: AthleteItems, clock: Clock, day: string): NativeFoodEntry[] =>
  items.fuelEntries.filter((e) => finite(e.time) && dayOfRef(e.time, clock) === day).sort((a, b) => a.time - b.time);

export function eatenOn(items: AthleteItems, clock: Clock, day: string): Eaten {
  const total: Eaten = { kcal: 0, protein: 0, carbs: 0, fat: 0, fiber: 0 };
  for (const e of entriesOn(items, clock, day)) {
    const s = scaled(e.item?.per100g, e.grams);
    total.kcal += s.kcal; total.protein += s.protein; total.carbs += s.carbs; total.fat += s.fat; total.fiber += s.fiber;
  }
  return total;
}

/** Active kilocalories burned on `day` (watch/MCP daily active kcal, watch today reading, or activity fallback), or null. */
export const burnedOn = (items: AthleteItems, day: string, clock?: Clock): number | null => {
  const byDay = activeKcalByDay(items.days, {
    watch: items.watch,
    activities: items.activities,
    dayOfRef: clock ? (ref) => dayOfRef(ref, clock) : undefined,
  });
  return byDay[day] ?? null;
};

export function readFuel(items: AthleteItems, clock: Clock, input: { day?: string }, targets: Eaten | null): string {
  const day = isDay(input.day) ? input.day : today(clock);
  const entries = entriesOn(items, clock, day), eaten = eatenOn(items, clock, day), active = burnedOn(items, day, clock);
  const r = Math.round;
  const out = [`Fuel on ${dayLabel(day)}: eaten ${r(eaten.kcal)} kcal, protein ${r(eaten.protein)} g, carbs ${r(eaten.carbs)} g, fat ${r(eaten.fat)} g, fibre ${r(eaten.fiber)} g.`];
  if (targets) out.push(`Targets: ${r(targets.kcal)} kcal, protein ${r(targets.protein)} g, carbs ${r(targets.carbs)} g, fat ${r(targets.fat)} g. Left: ${r(targets.kcal - eaten.kcal)} kcal, protein ${r(targets.protein - eaten.protein)} g, carbs ${r(targets.carbs - eaten.carbs)} g, fat ${r(targets.fat - eaten.fat)} g.`);
  else out.push("No Fuel profile from the phone, so there are no targets.");
  const p = items.fuelProfile;
  if (active !== null) {
    if (usableProfile(p)) {
      const resting = restingKcal(p);
      out.push(`Burned ${r(resting + active)} kcal (${r(resting)} resting + ${r(active)} active).`);
    } else {
      out.push(`Active burned ${r(active)} kcal.`);
    }
  }
  if (!entries.length) out.push("Nothing logged.");
  for (const e of entries.slice(0, 40)) out.push(`  ${e.meal}: "${quoted(e.item?.name, 60)}" ${e.grams} ${e.item?.liquid ? "ml" : "g"} · ${r(scaled(e.item?.per100g, e.grams).kcal)} kcal`);
  if (p) out.push(`Fuel profile: goal ${p.goal}, ${p.weightKg} kg, ${p.heightCm} cm, age ${p.age}, sex ${p.sex}.`);
  return out.join("\n");
}

/* ───────────── Strength ───────────── */

const setText = (s: { weightKg?: number; reps?: number; seconds?: number; rpe?: number; kind?: string }) =>
  `${finite(s.weightKg) ? `${s.weightKg} kg × ` : ""}${finite(s.reps) ? s.reps : finite(s.seconds) ? `${s.seconds} s` : "?"}${finite(s.rpe) ? ` @${s.rpe}` : ""}${s.kind && s.kind !== "normal" ? ` (${s.kind})` : ""}`;

function gymLines(w: NativeGymWorkout, names: Record<string, string>, clock: Clock, watch: boolean): string[] {
  const out = [`${dayLabel(dayOfRef(w.start, clock))} "${quoted(w.name) || "Gym workout"}"${finite(w.end) ? ` · ${clockText(w.end - w.start)}` : ""}${watch ? ` · logged on the watch [activity ${w.id}]` : ""}:`];
  for (const e of w.entries ?? []) {
    const sets = (e.sets ?? []).filter((s) => s.doneAt != null);
    if (sets.length) out.push(`  ${quoted(names[e.exerciseID]) || e.exerciseID}: ${sets.map(setText).join(", ")}`);
  }
  return out;
}

export function readStrength(items: AthleteItems, clock: Clock, input: { topic?: string; limit?: number }): string {
  const names = items.exerciseNames, topic = input.topic ?? "workouts", out: string[] = [];
  if (topic === "workouts" || topic === "all") {
    const list = items.gymWorkouts.slice(0, Math.max(1, Math.min(12, Math.round(input.limit ?? 5))));
    out.push(list.length ? `Last ${list.length} gym workouts (of ${items.gymWorkouts.length}), newest first:` : "No gym workouts: none logged on the phone, and no strength activity with sets from the watch.");
    if (list.some((w) => items.watchWorkouts.has(w.id))) out.push("Workouts logged on the watch name each exercise by the watch's category (Squat, Crunch), so one name can cover several lifts.");
    for (const w of list) out.push(...gymLines(w, names, clock, items.watchWorkouts.has(w.id)));
  }
  if (topic === "routines" || topic === "all") {
    out.push(items.routines.length ? "Saved routines:" : "No saved routines from the phone.");
    for (const r of items.routines.slice(0, 40)) {
      out.push(`  "${quoted(r.name) || "Routine"}"${r.folder ? ` (folder "${quoted(r.folder, 40)}")` : ""}: ${(r.entries ?? []).map((e) => `${quoted(names[e.exerciseID]) || e.exerciseID} ${(e.sets ?? []).length} sets`).join(", ")} [saved_workout routine-${r.id}]`);
    }
  }
  if (topic === "muscles" || topic === "all") {
    const m = items.strength?.muscles ?? [];
    out.push(m.length ? `Muscle fatigue (0 to 100): ${m.map((x) => `${quoted(x.name, 30)} ${x.fatigue}${x.state ? ` ${x.state}` : ""}`).join(", ")}` : "Muscle fatigue: nothing from the phone.");
    const s = items.strength?.suggestion;
    if (s) out.push(`The phone's suggested workout: "${quoted(s.title)}": ${(s.exercises ?? []).map((e) => `${quoted(e.name, 40)} ${e.sets ?? "?"}×${e.reps ?? "?"}${finite(e.weightKg) ? ` at ${e.weightKg} kg` : ""}`).join(", ")}`);
  }
  return out.length ? out.join("\n") : "Unknown topic. Use workouts, routines, muscles or all.";
}

/* ───────────── Profile ───────────── */

/** How often each sport was done in the last 90 days, most frequent first. */
export function sportMix(items: AthleteItems, clock: Clock): { sport: string; count: number }[] {
  const from = shiftDay(today(clock), -89), counts = new Map<string, number>();
  for (const a of items.activities) if (dayOfRef(a.start ?? 0, clock) >= from) counts.set(SPORT_WORDS[a.sport] ?? a.sport, (counts.get(SPORT_WORDS[a.sport] ?? a.sport) ?? 0) + 1);
  return [...counts].map(([sport, count]) => ({ sport, count })).sort((a, b) => b.count - a.count);
}

/** The athletic profile: who this athlete is, in the numbers the phone sent. Missing things are named as missing. */
export function profileText(items: AthleteItems, clock: Clock, hubZones: AthleteZones | null = null): string {
  const t = items.training, p = items.fuelProfile, out: string[] = [];
  const mix = sportMix(items, clock);
  out.push(mix.length ? `Sports, last 90 days: ${mix.map((m) => `${m.sport} ×${m.count}`).join(", ")}` : "No recorded activities from the phone yet.");
  const th: string[] = [];
  if (finite(t?.thresholdPaceSecPerKm)) th.push(`threshold pace ${clockText(t.thresholdPaceSecPerKm, 2)} /km`);
  if (finite(t?.thresholdHr)) th.push(`threshold heart rate ${t.thresholdHr} bpm`);
  if (finite(t?.maxHr)) th.push(`max heart rate ${t.maxHr} bpm`);
  if (finite(t?.ftp)) th.push(`FTP ${t.ftp} W`);
  if (finite(t?.vo2max)) th.push(`VO2max ${t.vo2max}`);
  out.push(th.length ? `Thresholds: ${th.join(", ")}` : "Thresholds: not sent by the phone.");
  const zones = zonesFromPhone(t) ?? hubZones;
  const zoneText = zoneLines(zones);
  out.push(...zoneText);
  if (!zones?.hr.length) out.push("Heart rate zone boundaries: not available (the phone hasn't sent them and COROS Training Hub isn't connected or has none). Ask the athlete before using zones, and remember the answer.");
  const races = raceLines(t, today(clock));
  if (races.length) out.push(`Races they're training for: ${races.join("; ")}`);
  else out.push("Goal race: the phone hasn't sent one. If it matters, ask the athlete and remember the answer.");
  if (p) out.push(`Body: ${p.weightKg} kg, ${p.heightCm} cm, age ${p.age}, sex ${p.sex}; Fuel goal ${p.goal}.`);
  else if (finite(items.body?.weightKg)) out.push(`Body: ${items.body.weightKg} kg.`);
  const f = formNow(items);
  if (f) out.push(`Fitness ${f.fitness}, fatigue ${f.fatigue}, form ${f.form > 0 ? "+" : ""}${f.form}.`);
  if (t?.load && finite(t.load.ratio)) out.push(`Load ratio ${t.load.ratio}${t.load.status ? ` ("${quoted(t.load.status, 30)}")` : ""}.`);
  if (t?.predictions?.length) out.push(`Predictions: ${t.predictions.map((x) => `${quoted(x.name, 20)} ${clockText(x.seconds, 2)}`).join("; ")}`);
  if (t?.bests?.length) out.push(`Bests: ${t.bests.slice(0, 8).map((x) => `${quoted(x.name, 20)} ${clockText(x.seconds, 2)}`).join("; ")}`);
  if (items.watch?.model) out.push(`Watch: ${quoted(items.watch.model, 40)}.`);
  if (items.routines.length || items.gymWorkouts.length) out.push(`Gym: ${items.gymWorkouts.length} logged workouts, ${items.routines.length} saved routines.`);
  if (items.memory.length) out.push(`Told to remember: ${items.memory.slice(-20).map((m) => `"${quoted(m.text, 200)}"`).join("; ")}`);
  return out.join("\n");
}
