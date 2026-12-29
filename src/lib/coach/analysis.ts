// Coach's analysis tools: what a question across activities needs worked out before the model can answer it —
// activities side by side, one metric trended over the whole history, best efforts out of the streams, the work
// and rest inside one session, similar past activities, time in zones over a period, strength progress per exercise.
// Pure. Each answer is bounded: rows are capped and the answer says how to narrow it. The heavy ones walk at most
// one stored stream (≤ 600 samples) per activity once, so a call over thousands of activities stays cheap.
// Names the athlete typed go through `quoted`.
import { lapsMatchStep } from "@/lib/recordingClock";
import { climbOf } from "@/lib/activityElevation";
import type { ActivityDetailBody, NativeActivity } from "@/data/sync/native";
import { clock as clockText } from "@/lib/format";
import { metresBetween as metres, overlapWith, routeOverlap } from "@/lib/routeMatch";
import { activityRange, findActivity, metricSeries, speedWords, trackOf, type HealthMetric, type Track } from "./read";
import { dayLabel, dayOfRef, familyOf, finite, isDay, mondayOfDay, quoted, SPORT_WORDS, today, type AthleteItems, type Clock, type Family } from "./items";
import type { HrZone } from "./zones";

const FAMILIES: readonly string[] = ["run", "walk", "hike", "ride", "swim", "strength", "other"];
const FAMILY_PLURAL: Record<Family, string> = { run: "runs", walk: "walks", hike: "hikes", ride: "rides", swim: "swims", strength: "strength sessions", other: "other activities" };
const LETTERS = "ABCDEF";

const round = (v: number, places: number) => Math.round(v * 10 ** places) / 10 ** places;
const kmText = (m: number) => `${(m / 1000).toFixed(2)} km`;
/** "Thu 5 Nov 2026": history spans years, so the year is always there. */
const dated = (day: string) => `${dayLabel(day)} ${day.slice(0, 4)}`;
const signed = (v: number, places: number, unit = "") => `${v > 0 ? "+" : v < 0 ? "−" : "±"}${Math.abs(round(v, places))}${unit}`;
const pct = (v: number) => `${round(v, 2)}%`;
const dayOf = (a: NativeActivity, clock: Clock) => dayOfRef(a.start ?? 0, clock);
const dayNumber = (day: string) => Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10))) / 86_400_000;

/** The mean of a stream over the gap from sample i-1 to i, or NaN. */
const mid = (v: number[] | undefined, i: number): number => {
  if (!v) return NaN;
  const a = v[i - 1], b = v[i];
  return finite(a) && finite(b) ? (a + b) / 2 : finite(b) ? b : finite(a) ? a : NaN;
};

const speedOf = (a: NativeActivity): number | null =>
  finite(a.distanceMeters) && finite(a.durationSeconds) && a.distanceMeters > 0 && a.durationSeconds > 0 ? a.distanceMeters / a.durationSeconds : null;

/** Metres covered per heartbeat, from an activity's averages: aerobic efficiency that doesn't care how fast they went. */
const perBeat = (a: NativeActivity): number | null => {
  const v = speedOf(a);
  return v !== null && finite(a.averageHR) && a.averageHR > 0 ? (v * 60) / a.averageHR : null;
};

/** One activity in a line, with the year: date, name, distance, time, pace, heart rate, power, id. */
export function shortLine(a: NativeActivity, clock: Clock): string {
  const parts = [dated(dayOf(a, clock)), `"${quoted(a.name) || SPORT_WORDS[a.sport] || "Workout"}"`];
  if (finite(a.distanceMeters) && a.distanceMeters > 0) parts.push(kmText(a.distanceMeters));
  if (finite(a.durationSeconds)) parts.push(clockText(a.durationSeconds, 2));
  const v = speedOf(a);
  if (v !== null) parts.push(speedWords(familyOf(a.sport), v));
  if (finite(a.averageHR)) parts.push(`HR ${a.averageHR}`);
  if (finite(a.averagePower)) parts.push(`${a.averagePower} W`);
  return `${parts.join(" · ")} [id ${a.id}]`;
}

/** Slowest a gap may be and still count as moving, so stops don't drag drift and intervals down. */
const MOVING: Record<Family, number> = { run: 1, walk: 0.5, hike: 0.5, ride: 2, swim: 0.3, strength: 0, other: 0.5 };

/* ───────────── Ranges ───────────── */

export interface RangeInput { start_date?: string; end_date?: string; days?: number; sport?: string }

/**
 * The activities a range asks for, newest first. Without start_date or days it covers `fallbackDays` back from
 * end_date, or the whole history when that is null. `sport` "all" means every sport; left out, `defaultFamily`.
 */
function pickRange(items: AthleteItems, clock: Clock, input: RangeInput, fallbackDays: number | null, defaultFamily: Family | null) {
  const all = items.activities;
  const oldest = all.length ? dayOf(all[all.length - 1], clock) : today(clock);
  const hasDays = finite(input.days);
  const { from, to } = activityRange(clock, {
    start_date: isDay(input.start_date) ? input.start_date : !hasDays && fallbackDays === null ? oldest : undefined,
    end_date: input.end_date,
    days: hasDays ? input.days : fallbackDays ?? undefined,
  });
  const family = input.sport && FAMILIES.includes(input.sport) ? (input.sport as Family) : input.sport === "all" ? null : defaultFamily;
  const list = all.filter((a) => { const d = dayOf(a, clock); return d >= from && d <= to && (!family || familyOf(a.sport) === family); });
  return { list, from, to, family, span: `${dated(from)} to ${dated(to)}` };
}

export type Period = "week" | "month" | "year";
const PERIODS: readonly string[] = ["week", "month", "year"];
const periodOf = (day: string, group: Period) => (group === "week" ? mondayOfDay(day) : group === "month" ? day.slice(0, 7) : day.slice(0, 4));
const periodLabel = (key: string, group: Period) => (group === "week" ? `week of ${dated(key)}` : key);
/** Most period rows one answer gives. */
const MAX_PERIODS = 120;

function byPeriod<T>(list: readonly T[], dayOfItem: (x: T) => string, group: Period): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const x of list) {
    const key = periodOf(dayOfItem(x), group);
    const bucket = out.get(key);
    if (bucket) bucket.push(x); else out.set(key, [x]);
  }
  return out;
}

/* ───────────── Stream sums ───────────── */

/** Heart rate drift: how much less speed (or power) each heartbeat bought in the second half of moving time. */
export function decoupling(t: Track, usePower: boolean, minSpeed: number): { pct: number; minutes: number } | null {
  const ok: number[] = [];
  let total = 0;
  for (let i = 1; i < t.n; i++) {
    const dt = t.time[i] - t.time[i - 1], dd = t.dist[i] - t.dist[i - 1];
    if (!(dt > 0) || !(dd >= 0) || dd / dt < minSpeed) continue;
    const h = mid(t.hr, i);
    if (!(h > 0) || (usePower && !finite(mid(t.power, i)))) continue;
    ok.push(i);
    total += dt;
  }
  if (total < 600) return null;
  const halves = [{ dt: 0, dd: 0, hr: 0, pw: 0 }, { dt: 0, dd: 0, hr: 0, pw: 0 }];
  let run = 0;
  for (const i of ok) {
    const dt = t.time[i] - t.time[i - 1], h = halves[run < total / 2 ? 0 : 1];
    run += dt;
    h.dt += dt; h.dd += t.dist[i] - t.dist[i - 1]; h.hr += mid(t.hr, i) * dt;
    if (usePower) h.pw += mid(t.power, i) * dt;
  }
  const ef = (h: (typeof halves)[0]) => (usePower ? h.pw : h.dd) / h.hr;
  const e0 = ef(halves[0]), e1 = ef(halves[1]);
  if (!(e0 > 0) || !finite(e1)) return null;
  return { pct: ((e0 - e1) / e0) * 100, minutes: total / 60 };
}

interface Split { end: number; metres: number; seconds: number; hr: number }

/** Watch laps only stand in for splits when the lap length matches the requested unit. */
export function recordedSplits(laps: ActivityDetailBody["laps"], every: number): Split[] | null {
  if (!laps || !lapsMatchStep(laps, every)) return null;
  const out: Split[] = [];
  for (const [i, lap] of laps.entries()) {
    const m = lap.distanceM!;
    if (m >= every * 0.98) out.push({ end: (i + 1) * every, metres: every, seconds: lap.durationS, hr: lap.avgHr ?? NaN });
    else if (m >= every * 0.3) out.push({ end: i * every + m, metres: m, seconds: lap.durationS, hr: lap.avgHr ?? NaN });
  }
  return out;
}

/** Time and heart rate for every `every` metres along a track; a last part of at least 30% of `every` is kept. */
export function splitsOf(t: Track, every: number): Split[] {
  const out: Split[] = [];
  if (!(every > 0)) return out;
  let k = Math.floor(t.dist[0] / every) + 1, startT = t.time[0], startD = t.dist[0], hr = 0, hrT = 0, last = 0;
  for (let i = 1; i < t.n; i++) {
    if (!finite(t.time[i]) || !finite(t.dist[i])) break;
    last = i;
    let left = t.time[i - 1];
    const h = mid(t.hr, i);
    // Split a crossing interval across both rows. A rest at the finish belongs to the final row.
    while (t.dist[i] >= k * every && (k * every !== t.dist[t.n - 1] || i === t.n - 1)) {
      const d0 = t.dist[i - 1], d1 = t.dist[i], f = d1 > d0 ? (k * every - d0) / (d1 - d0) : 1;
      const tb = t.time[i - 1] + f * (t.time[i] - t.time[i - 1]);
      if (tb > left && h > 0) { hr += h * (tb - left); hrT += tb - left; }
      out.push({ end: k * every, metres: k * every - startD, seconds: tb - startT, hr: hrT ? hr / hrT : NaN });
      left = startT = tb; startD = k * every; hr = 0; hrT = 0; k++;
    }
    const dt = t.time[i] - left;
    if (dt > 0 && h > 0) { hr += h * dt; hrT += dt; }
  }
  const rest = t.dist[last] - startD;
  if (last > 0 && rest >= every * 0.3) out.push({ end: t.dist[last], metres: rest, seconds: t.time[last] - startT, hr: hrT ? hr / hrT : NaN });
  return out.filter((s) => s.seconds > 0 && s.metres > 0);
}

/* ───────────── Routes ───────────── */

type Point = [number, number];

function routeOf(items: AthleteItems, id: string): Point[] | null {
  const r = items.details[id]?.route;
  if (!Array.isArray(r)) return null;
  const pts = r.filter((p): p is Point => Array.isArray(p) && finite(p[0]) && finite(p[1]));
  return pts.length >= 10 ? pts : null;
}

/* ───────────── Comparison ───────────── */

/** Default split length per sport family, in km. */
const SPLIT_KM: Record<Family, number> = { run: 1, walk: 1, hike: 1, ride: 5, swim: 0.1, strength: 1, other: 1 };
const MAX_SPLIT_ROWS = 60;

/** Two to six activities side by side: averages, efficiency, pace at equal heart rate, drift, route, splits. */
export function readComparison(items: AthleteItems, clock: Clock, ids: unknown, input: { split_km?: number } = {}): string {
  const asked = [...new Set((Array.isArray(ids) ? ids : []).filter((x): x is string => typeof x === "string"))];
  const found = asked.map((id) => findActivity(items, id)).filter((a): a is NativeActivity => !!a);
  const missing = asked.filter((id) => !findActivity(items, id));
  const missingText = missing.length ? `Not found: ${missing.slice(0, 6).map((m) => quoted(m, 40)).join(", ")}.` : "";
  if (found.length < 2) return `Comparing needs two to six activity ids from read_activities or list_similar_activities. ${missingText}`.trim();
  const list = found.slice(0, 6).sort((a, b) => (a.start ?? 0) - (b.start ?? 0));
  const fam = familyOf(list[0].sport), two = list.length === 2;
  const out = [`${list.length} activities side by side, oldest first${found.length > 6 ? " (the first six asked)" : ""}:`];
  list.forEach((a, i) => out.push(`${LETTERS[i]}: ${shortLine(a, clock)}`));
  if (missingText) out.push(missingText);
  if (list.some((a) => familyOf(a.sport) !== fam)) out.push("They are different sports, so pace and efficiency don't compare like for like.");
  const row = (label: string, values: (string | null)[], delta?: string | null) => {
    if (values.some((v) => v !== null)) out.push(`${label}: ${values.map((v, i) => `${LETTERS[i]} ${v ?? "–"}`).join(" · ")}${delta ? ` (B − A: ${delta})` : ""}`);
  };
  const nums = (f: (a: NativeActivity) => number | null | undefined) => list.map((a) => { const v = f(a); return finite(v) ? v : null; });
  const diff = (v: (number | null)[], places: number, unit: string) => (two && v[0] !== null && v[1] !== null ? signed(v[1] - v[0], places, unit) : null);

  const speeds = nums(speedOf);
  const paceDelta = two && speeds[0] && speeds[1]
    ? fam === "ride" ? signed((speeds[1] - speeds[0]) * 3.6, 2, " km/h") : fam === "swim" ? signed(100 / speeds[1] - 100 / speeds[0], 2, " s/100 m") : signed(1000 / speeds[1] - 1000 / speeds[0], 2, " s/km")
    : null;
  row(fam === "ride" ? "speed" : "pace", speeds.map((v, i) => (v ? speedWords(familyOf(list[i].sport), v) : null)), paceDelta);
  const hr = nums((a) => a.averageHR);
  row("avg HR", hr.map((v) => (v === null ? null : `${v}`)), diff(hr, 1, " bpm"));
  const maxHr = nums((a) => a.maxHR);
  row("max HR", maxHr.map((v) => (v === null ? null : `${v}`)), diff(maxHr, 1, " bpm"));
  const cad = nums((a) => a.averageCadence);
  row("cadence", cad.map((v) => (v === null ? null : `${v}`)), diff(cad, 1, ""));
  const pow = nums((a) => a.averagePower);
  row("power", pow.map((v) => (v === null ? null : `${v} W`)), diff(pow, 1, " W"));
  const climb = nums(climbOf);
  row("climb", climb.map((v) => (v === null ? null : `+${v} m`)), diff(climb, 1, " m"));
  const load = nums((a) => a.trainingLoad);
  row("load", load.map((v) => (v === null ? null : `${v}`)), diff(load, 1, ""));
  const mpb = nums(perBeat);
  row("metres per heartbeat", mpb.map((v) => (v === null ? null : v.toFixed(4))), two && mpb[0] && mpb[1] ? signed(((mpb[1] - mpb[0]) / mpb[0]) * 100, 2, "%") : null);
  if (mpb.every((v) => v !== null) && hr.every((v) => v !== null)) {
    const common = Math.round(hr.reduce((s, v) => s + v!, 0) / hr.length);
    row(`pace at ${common} bpm (their mean heart rate, from metres per heartbeat)`, mpb.map((v) => speedWords(fam, (v! * common) / 60)));
  }
  const wpb = list.map((a) => (finite(a.averagePower) && finite(a.averageHR) && a.averageHR > 0 ? a.averagePower / a.averageHR : null));
  row("watts per heartbeat", wpb.map((v) => (v === null ? null : v.toFixed(4))), two && wpb[0] && wpb[1] ? signed(((wpb[1] - wpb[0]) / wpb[0]) * 100, 2, "%") : null);

  const tracks = list.map((a) => trackOf(items, a));
  const dec = tracks.map((t, i) => (t ? decoupling(t, familyOf(list[i].sport) === "ride" && !!t.power?.some(finite), MOVING[familyOf(list[i].sport)]) : null));
  row("decoupling (how much less each heartbeat bought in the second half of moving time; above 5% is real drift)", dec.map((d) => (d ? pct(d.pct) : null)));

  const routes = list.map((a) => routeOf(items, a.id));
  if (routes[0] && routes.slice(1).some(Boolean)) {
    const same = routes.map((r, i) => (i && r ? routeOverlap(routes[0]!, r) : null));
    out.push(`Route against A's: ${same.map((o, i) => (i === 0 ? null : `${LETTERS[i]} ${o === null ? "no route" : `${Math.round(o * 100)}% shared${o >= 0.8 ? " (same route)" : ""}`}`)).filter(Boolean).join(" · ")}`);
  }

  const every = Math.max(0.05, finite(input.split_km) ? input.split_km : SPLIT_KM[fam]) * 1000;
  const splits = tracks.map((t, i) => {
    const recorded = recordedSplits(items.details[list[i].id]?.laps, every);
    const estimated = t ? splitsOf(t, every) : null;
    return recorded?.map((row, j) => finite(row.hr) ? row : { ...row, hr: estimated?.[j]?.hr ?? NaN }) ?? estimated;
  });
  const rows = Math.max(0, ...splits.map((s) => s?.length ?? 0));
  const noStreams = list.map((_, i) => (splits[i]?.length ? "" : LETTERS[i])).filter(Boolean);
  if (!rows) out.push("None of them has stored streams, so there are no splits; read_training activity gives each one's laps.");
  else {
    out.push(`Splits every ${round(every / 1000, 3)} km (pace, heart rate):`);
    for (let k = 0; k < Math.min(rows, MAX_SPLIT_ROWS); k++) {
      const end = splits.find((s) => s && s[k])![k].end;
      out.push(`km ${(end / 1000).toFixed(2)}: ${splits.map((s, i) => {
        const p = s?.[k];
        return `${LETTERS[i]} ${p ? `${speedWords(familyOf(list[i].sport), p.metres / p.seconds)}${finite(p.hr) ? ` ${round(p.hr, 1)} bpm` : ""}` : "–"}`;
      }).join(" | ")}`);
    }
    if (rows > MAX_SPLIT_ROWS) out.push(`${rows - MAX_SPLIT_ROWS} more splits: ask with a longer split_km.`);
    if (noStreams.length) out.push(`${noStreams.join(", ")}: no stored streams, so no splits (read_training activity gives the laps).`);
  }
  return out.join("\n");
}

/* ───────────── Similar activities ───────────── */

export interface SimilarHit { b: NativeActivity; how: string; route: boolean }

/**
 * The activities like `a`, newest first as stored: the same route (from the GPS track), else about the same distance
 * or the same name. `hasRoute` says whether `a` has a stored GPS route at all.
 */
export function similarTo(items: AthleteItems, a: NativeActivity, matchAsked?: string): { hits: SimilarHit[]; hasRoute: boolean; match: "auto" | "route" | "distance" } {
  const match = matchAsked === "route" || matchAsked === "distance" ? matchAsked : "auto";
  const fam = familyOf(a.sport), d0 = a.distanceMeters ?? 0, t0 = a.durationSeconds ?? 0, name = quoted(a.name).toLowerCase();
  const mine = routeOf(items, a.id);
  const overlap = mine ? overlapWith(mine) : null;
  const hits: SimilarHit[] = [];
  if (match === "route" && !mine) return { hits, hasRoute: false, match };
  for (const b of items.activities) {
    if (b.id === a.id || familyOf(b.sport) !== fam) continue;
    const d = b.distanceMeters ?? 0, t = b.durationSeconds ?? 0;
    const off = d0 > 0 && d > 0 ? Math.abs(d - d0) / d0 : t0 > 0 && t > 0 ? Math.abs(t - t0) / t0 : Infinity;
    let how: string | null = null, route = false;
    if (match !== "distance" && mine && overlap && off <= 0.3) {
      const theirs = routeOf(items, b.id);
      if (theirs && metres(theirs[0], mine[0]) < 300) {
        const o = overlap(theirs);
        if (o >= 0.8) { how = `same route, ${Math.round(o * 100)}% shared`; route = true; }
      }
    }
    if (!how && match !== "route") {
      if (off <= 0.1) how = `${d0 > 0 && d > 0 ? "distance" : "time"} within ${round(off * 100, 2)}%`;
      else if (name && quoted(b.name).toLowerCase() === name && off <= 0.25) how = "same name";
    }
    if (how) hits.push({ b, how, route });
  }
  return { hits, hasRoute: !!mine, match };
}

/** Past activities like this one: the same route (from the GPS track), else about the same distance or the same name. */
export function listSimilar(items: AthleteItems, clock: Clock, id: unknown, input: { limit?: number; match?: string } = {}): string {
  const a = findActivity(items, id);
  if (!a) return "No activity with that id. Use an id from read_activities.";
  const { hits, hasRoute: mine, match } = similarTo(items, a, input.match);
  const fam = familyOf(a.sport);
  if (match === "route" && !mine) return `${shortLine(a, clock)}\nThis activity has no stored GPS route, so nothing can be matched by route; try match "distance".`;
  const limit = Math.max(1, Math.min(30, Math.round(input.limit ?? 12)));
  const v0 = speedOf(a), e0 = perBeat(a);
  const out = [`This one: ${shortLine(a, clock)}${e0 !== null ? ` · ${e0.toFixed(4)} m/beat` : ""}`];
  if (!hits.length) {
    out.push(`No similar ${FAMILY_PLURAL[fam]} on this computer${match === "route" ? " on the same route" : ""}.${mine ? "" : " It has no GPS route, so only distance and name were matched."}`);
    return out.join("\n");
  }
  const onRoute = hits.filter((h) => h.route).length;
  out.push(`${hits.length} similar ${FAMILY_PLURAL[fam]}${onRoute ? ` (${onRoute} on the same route)` : ""}, newest first${hits.length > limit ? `, showing ${limit}; ask with match "route" or a higher limit (up to 30) for others` : ""}. Deltas are against this one:`);
  for (const { b, how } of hits.slice(0, limit)) {
    const parts = [shortLine(b, clock), how];
    const e = perBeat(b), v = speedOf(b);
    if (e !== null) parts.push(`${e.toFixed(4)} m/beat${e0 ? ` (${signed(((e - e0) / e0) * 100, 2, "%")})` : ""}`);
    if (v && v0) parts.push(fam === "ride" ? `speed ${signed((v - v0) * 3.6, 2, " km/h")}` : fam === "swim" ? `pace ${signed(100 / v - 100 / v0, 2, " s/100 m")}` : `pace ${signed(1000 / v - 1000 / v0, 2, " s/km")}`);
    if (finite(b.averageHR) && finite(a.averageHR)) parts.push(`HR ${signed(b.averageHR - a.averageHR, 1)}`);
    out.push(parts.join(" · "));
  }
  out.push("read_activity_comparison puts any of these side by side with splits.");
  return out.join("\n");
}

/* ───────────── Trends ───────────── */

export const TREND_METRICS = ["efficiency", "decoupling", "cadence", "long_run", "load_vs_health"] as const;
export type TrendMetric = (typeof TREND_METRICS)[number];

export interface TrendInput extends RangeInput { metric?: string; group_by?: string; at_hr?: number; min_minutes?: number; with_health?: boolean }

interface HealthMeans { hrv?: number; rhr?: number; sleep?: number }

/** Mean overnight HRV, resting heart rate and hours of sleep per period, from the day the range starts. */
function healthByPeriod(items: AthleteItems, clock: Clock, from: string, to: string, group: Period): Map<string, HealthMeans> {
  const back = Math.max(1, dayNumber(today(clock)) - dayNumber(from) + 1);
  const sums = new Map<string, Record<keyof HealthMeans, { s: number; n: number }>>();
  const add = (metric: HealthMetric, key: keyof HealthMeans) => {
    for (const p of metricSeries(items, clock, metric, back)) {
      if (p.day < from || p.day > to) continue;
      const k = periodOf(p.day, group);
      const bag = sums.get(k) ?? { hrv: { s: 0, n: 0 }, rhr: { s: 0, n: 0 }, sleep: { s: 0, n: 0 } };
      sums.set(k, bag);
      bag[key].s += p.value; bag[key].n += 1;
    }
  };
  add("hrv", "hrv"); add("resting_hr", "rhr"); add("sleep", "sleep");
  const out = new Map<string, HealthMeans>();
  for (const [k, b] of sums) out.set(k, { hrv: b.hrv.n ? b.hrv.s / b.hrv.n : undefined, rhr: b.rhr.n ? b.rhr.s / b.rhr.n : undefined, sleep: b.sleep.n ? b.sleep.s / b.sleep.n : undefined });
  return out;
}

const healthText = (h: HealthMeans | undefined) => {
  if (!h) return "";
  const parts = [finite(h.hrv) ? `HRV ${round(h.hrv, 1)} ms` : "", finite(h.rhr) ? `resting HR ${round(h.rhr, 1)}` : "", finite(h.sleep) ? `sleep ${round(h.sleep, 2)} h` : ""].filter(Boolean);
  return parts.length ? ` · ${parts.join(" · ")}` : "";
};

/** Pearson's r of paired values, or null with fewer than four pairs or no spread. */
export function pearson(xs: readonly number[], ys: readonly number[]): number | null {
  const n = xs.length;
  if (n < 4 || ys.length !== n) return null;
  const mx = xs.reduce((s, v) => s + v, 0) / n, my = ys.reduce((s, v) => s + v, 0) / n;
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < n; i++) { sxy += (xs[i] - mx) * (ys[i] - my); sxx += (xs[i] - mx) ** 2; syy += (ys[i] - my) ** 2; }
  return sxx > 0 && syy > 0 ? sxy / Math.sqrt(sxx * syy) : null;
}

/**
 * One metric across the history, per week, month or year: aerobic efficiency (metres per heartbeat and pace at one
 * heart rate), heart rate drift, cadence, the long run, or training load against HRV, resting heart rate and sleep.
 */
export function readTrend(items: AthleteItems, clock: Clock, input: TrendInput): string {
  const metric = (TREND_METRICS as readonly string[]).includes(input.metric ?? "") ? (input.metric as TrendMetric) : null;
  if (!metric) return `Unknown metric. Use ${TREND_METRICS.join(", ")}.`;
  const health = metric === "load_vs_health";
  const r = pickRange(items, clock, input, null, health ? null : "run");
  const fam: Family = r.family ?? "run";
  const what = r.family ? FAMILY_PLURAL[r.family] : "activities";
  if (!r.list.length) return `No ${what} from ${r.span}.`;
  const spanDays = dayNumber(r.to) - dayNumber(r.from) + 1;
  const group: Period = PERIODS.includes(input.group_by ?? "") ? (input.group_by as Period) : health ? (spanDays > 730 ? "month" : "week") : spanDays > 180 ? "month" : "week";
  const periods = byPeriod(r.list, (a) => dayOf(a, clock), group);
  const keys = [...periods.keys()].sort();
  const shown = new Set(keys.slice(-MAX_PERIODS)), periodRows: string[] = [];
  const cut = keys.length > MAX_PERIODS ? ` Newest ${MAX_PERIODS} of ${keys.length} ${group}s shown: group by a longer period or narrow the range for the rest.` : "";
  const hp = health || input.with_health ? healthByPeriod(items, clock, r.from, r.to, group) : null;
  const out: string[] = [];
  const minSec = (min: number) => Math.max(0, finite(input.min_minutes) ? input.min_minutes : min) * 60;

  if (metric === "efficiency") {
    const floor = minSec(15);
    const counts = (a: NativeActivity) => perBeat(a) !== null && (a.durationSeconds ?? 0) >= floor;
    let allT = 0, allH = 0;
    for (const a of r.list) if (counts(a)) { allT += a.durationSeconds!; allH += a.averageHR! * a.durationSeconds!; }
    if (!allT) return `None of the ${what} from ${r.span} has distance, time and heart rate${floor ? ` over ${floor / 60} minutes` : ""}, so there's no efficiency to trend.`;
    const atHr = finite(input.at_hr) && input.at_hr >= 60 && input.at_hr <= 230 ? input.at_hr : Math.round(allH / allT);
    out.push(`Aerobic efficiency of ${what} from ${r.span}, by ${group}, newest first: metres per heartbeat (distance ÷ time ÷ average heart rate, time-weighted; higher is fitter), the average pace and heart rate, and the pace that gives at ${atHr} bpm${finite(input.at_hr) ? "" : " (the range's mean heart rate)"}. Only ${what} of ${floor / 60} minutes or more with heart rate count.${cut}`);
    const series: { key: string; v: number }[] = [];
    for (const key of keys) {
      let T = 0, D = 0, H = 0, n = 0, P = 0, PH = 0;
      for (const a of periods.get(key)!) {
        if (!counts(a)) continue;
        const t = a.durationSeconds!;
        n++; T += t; D += a.distanceMeters!; H += a.averageHR! * t;
        if (finite(a.averagePower)) { P += a.averagePower * t; PH += a.averageHR! * t; }
      }
      if (!n) continue;
      const v = D / T, hr = H / T, e = (v * 60) / hr;
      series.push({ key, v: e });
      if (!shown.has(key)) continue;
      periodRows.push(`${periodLabel(key, group)} · ${n}× · ${e.toFixed(4)} m/beat · ${speedWords(fam, v)} at ${round(hr, 1)} bpm · at ${atHr} bpm ≈ ${speedWords(fam, (e * atHr) / 60)}${PH ? ` · ${(P / PH).toFixed(4)} W/beat` : ""}${healthText(hp?.get(key))}`);
    }
    out.push(...periodRows.reverse(), changeLine(series, group, (v) => `${v.toFixed(4)} m/beat`, true));
  } else if (metric === "decoupling") {
    const floor = minSec(30);
    const rows: { a: NativeActivity; pct: number; minutes: number }[] = [];
    let withStreams = 0;
    for (const a of r.list) {
      const t = trackOf(items, a);
      if (!t) continue;
      withStreams++;
      const d = decoupling(t, familyOf(a.sport) === "ride" && !!t.power?.some(finite), MOVING[familyOf(a.sport)]);
      if (d && d.minutes * 60 >= floor) rows.push({ a, ...d });
    }
    if (!rows.length) return `No ${what} from ${r.span} with heart rate and speed streams over ${floor / 60} minutes of moving time (${withStreams} of ${r.list.length} have streams), so there's no drift to trend.`;
    out.push(`Heart rate drift (decoupling) of ${what} from ${r.span}: how much less ${fam === "ride" ? "power (or speed)" : "speed"} each heartbeat bought in the second half of moving time than the first. Under 5% is steady aerobic work; more is drift from heat, fatigue, dehydration or a pace above the aerobic range. ${rows.length} of ${r.list.length} counted (${withStreams} have streams; ${floor / 60}+ moving minutes).${cut}`);
    const per = byPeriod(rows, (x) => dayOf(x.a, clock), group);
    const series: { key: string; v: number }[] = [];
    for (const key of [...per.keys()].sort()) {
      const list = per.get(key)!, m = list.reduce((s, x) => s + x.pct, 0) / list.length;
      series.push({ key, v: m });
      if (shown.has(key)) periodRows.push(`${periodLabel(key, group)} · ${list.length}× · mean ${pct(m)} · highest ${pct(Math.max(...list.map((x) => x.pct)))}${healthText(hp?.get(key))}`);
    }
    out.push(...periodRows.reverse(), changeLine(series, group, pct, false, true));
    out.push(`Newest ${Math.min(15, rows.length)}:`);
    for (const x of rows.slice(0, 15)) out.push(`  ${shortLine(x.a, clock)} · ${round(x.minutes, 1)} moving min · ${pct(x.pct)}`);
  } else if (metric === "cadence") {
    const floor = minSec(10), unit = fam === "ride" ? "rpm" : fam === "swim" ? "strokes/min" : "spm";
    out.push(`Cadence of ${what} from ${r.span}, by ${group}, newest first: time-weighted average ${unit}, with pace for context. ${floor / 60}+ minute ${what} with cadence only.${cut}`);
    const series: { key: string; v: number }[] = [];
    for (const key of keys) {
      let T = 0, C = 0, n = 0, pT = 0, pD = 0;
      for (const a of periods.get(key)!) {
        const t = a.durationSeconds ?? 0;
        if (!finite(a.averageCadence) || t < floor || t <= 0) continue;
        n++; T += t; C += a.averageCadence * t;
        if (finite(a.distanceMeters) && a.distanceMeters > 0) { pT += t; pD += a.distanceMeters; }
      }
      if (!n) continue;
      series.push({ key, v: C / T });
      if (shown.has(key)) periodRows.push(`${periodLabel(key, group)} · ${n}× · ${round(C / T, 1)} ${unit}${pD ? ` · ${speedWords(fam, pD / pT)}` : ""}${healthText(hp?.get(key))}`);
    }
    if (!series.length) return `None of the ${what} from ${r.span} has a cadence.`;
    out.push(...periodRows.reverse(), changeLine(series, group, (v) => `${round(v, 1)} ${unit}`, true));
  } else if (metric === "long_run") {
    out.push(`Longest ${fam === "run" ? "run" : FAMILY_PLURAL[fam].replace(/s$/, "")} per ${group} from ${r.span}, newest first, with its share of the ${group}'s distance.${cut}`);
    const series: { key: string; v: number }[] = [];
    for (const key of keys) {
      const list = periods.get(key)!, total = list.reduce((s, a) => s + (a.distanceMeters ?? 0), 0);
      const longest = [...list].sort((x, y) => (y.distanceMeters ?? 0) - (x.distanceMeters ?? 0) || (y.durationSeconds ?? 0) - (x.durationSeconds ?? 0))[0];
      series.push({ key, v: longest.distanceMeters ?? 0 });
      if (!shown.has(key)) continue;
      const over90 = list.filter((a) => (a.durationSeconds ?? 0) >= 5400).length;
      periodRows.push(`${periodLabel(key, group)} · ${shortLine(longest, clock)}${total > 0 ? ` · ${pct(((longest.distanceMeters ?? 0) / total) * 100)} of ${kmText(total)}` : ""} · ${list.length}×${over90 ? ` · ${over90} of 90+ min` : ""}`);
    }
    out.push(...periodRows.reverse(), changeLine(series, group, kmText, true));
  } else {
    out.push(`Training load against health, ${what} from ${r.span}, by ${group}, newest first: load and time, then the ${group}'s mean overnight HRV, resting heart rate and sleep.${cut}`);
    const rows: { key: string; load: number; h?: HealthMeans }[] = [];
    // Every period in the range, with or without training, so a rest week counts too.
    const all = new Set(keys);
    for (let n = dayNumber(r.from); n <= dayNumber(r.to); n++) all.add(periodOf(new Date(n * 86_400_000).toISOString().slice(0, 10), group));
    for (const key of [...all].sort()) {
      const list = periods.get(key) ?? [];
      rows.push({ key, load: list.reduce((s, a) => s + (finite(a.trainingLoad) ? a.trainingLoad : 0), 0), h: hp!.get(key) });
    }
    for (const x of rows.slice(-MAX_PERIODS).reverse()) {
      const list = periods.get(x.key) ?? [], time = list.reduce((s, a) => s + (a.durationSeconds ?? 0), 0);
      out.push(`${periodLabel(x.key, group)} · load ${round(x.load, 1)} · ${list.length}× · ${clockText(time)}${healthText(x.h)}`);
    }
    const pairs = (f: (h: HealthMeans) => number | undefined, lag: number) => {
      const xs: number[] = [], ys: number[] = [];
      for (let i = 0; i + lag < rows.length; i++) { const y = rows[i + lag].h && f(rows[i + lag].h!); if (finite(y)) { xs.push(rows[i].load); ys.push(y); } }
      const c = pearson(xs, ys);
      return c === null ? `too few ${group}s` : `r ${round(c, 3)} over ${xs.length} ${group}s`;
    };
    out.push(`Links (Pearson r, −1 to 1; under 0.3 either way is little or no link, and under 8 ${group}s says little):`);
    out.push(`  load and HRV the same ${group}: ${pairs((h) => h.hrv, 0)}; the ${group} after: ${pairs((h) => h.hrv, 1)}`);
    out.push(`  load and resting HR the same ${group}: ${pairs((h) => h.rhr, 0)}; the ${group} after: ${pairs((h) => h.rhr, 1)}`);
    out.push(`  load and sleep the same ${group}: ${pairs((h) => h.sleep, 0)}`);
    const mean = (f: (h: HealthMeans) => number | undefined) => { const v = rows.map((x) => x.h && f(x.h)).filter(finite); return v.length ? v.reduce((s, x) => s + x, 0) / v.length : NaN; };
    const mHrv = mean((h) => h.hrv), mRhr = mean((h) => h.rhr);
    const hardest = rows.map((x, i) => ({ ...x, i })).filter((x) => x.load > 0).sort((a, b) => b.load - a.load).slice(0, 3);
    if (hardest.length && (finite(mHrv) || finite(mRhr))) {
      out.push(`Hardest ${group}s and the ${group} after (means over the range: ${finite(mHrv) ? `HRV ${round(mHrv, 1)} ms` : ""}${finite(mHrv) && finite(mRhr) ? ", " : ""}${finite(mRhr) ? `resting HR ${round(mRhr, 1)}` : ""}):`);
      for (const x of hardest) out.push(`  ${periodLabel(x.key, group)} load ${round(x.load, 1)}${healthText(x.h) ? `: that ${group}${healthText(x.h).replace(/^ ·/, "")}` : ""}${rows[x.i + 1] ? `; after${healthText(rows[x.i + 1].h).replace(/^ ·/, "") || " no health numbers"}` : ""}`);
    }
  }
  return out.join("\n");
}

/** First, last and best period of a trend, and the change between first and last. */
function changeLine(series: readonly { key: string; v: number }[], group: Period, show: (v: number) => string, higherIsBetter: boolean, points = false): string {
  if (series.length < 2) return `Only one ${group} with numbers, so no change to read.`;
  const first = series[0], last = series[series.length - 1];
  const best = series.reduce((b, x) => ((higherIsBetter ? x.v > b.v : x.v < b.v) ? x : b));
  return `From the first ${group} (${periodLabel(first.key, group)}, ${show(first.v)}) to the last (${periodLabel(last.key, group)}, ${show(last.v)}): ${points ? signed(last.v - first.v, 2, " points") : first.v ? signed(((last.v - first.v) / Math.abs(first.v)) * 100, 2, "%") : "n/a"}. Best: ${periodLabel(best.key, group)}, ${show(best.v)}.`;
}

/* ───────────── Trend card series ───────────── */

/** The read_trend metrics a trend card can draw. */
export const CARD_TRENDS = ["efficiency", "decoupling", "cadence", "long_run"] as const;
export type CardTrend = (typeof CARD_TRENDS)[number];

/**
 * One training metric per period, oldest first, as read_trend works it out: efficiency is the speed at `atHr` (m/s),
 * decoupling the mean drift (%), cadence the time-weighted mean, long_run the longest distance (m).
 */
export interface TrendSeries { metric: CardTrend; family: Family; group: Period; span: string; atHr?: number; points: { key: string; v: number; n: number }[] }

export function trendSeries(items: AthleteItems, clock: Clock, input: TrendInput): TrendSeries | { error: string } {
  const metric = CARD_TRENDS.find((m) => m === input.metric);
  if (!metric) return { error: `metric must be one of ${CARD_TRENDS.join(", ")}.` };
  const r = pickRange(items, clock, input, null, "run");
  const fam: Family = r.family ?? "run", what = r.family ? FAMILY_PLURAL[r.family] : "activities";
  if (!r.list.length) return { error: `there are no ${what} from ${r.span}.` };
  const spanDays = dayNumber(r.to) - dayNumber(r.from) + 1;
  const group: Period = PERIODS.includes(input.group_by ?? "") ? (input.group_by as Period) : spanDays > 180 ? "month" : "week";
  const minSec = (min: number) => Math.max(0, finite(input.min_minutes) ? input.min_minutes : min) * 60;
  const points: TrendSeries["points"] = [];
  let atHr: number | undefined;
  if (metric === "decoupling") {
    const floor = minSec(30), rows: { a: NativeActivity; pct: number }[] = [];
    for (const a of r.list) {
      const t = trackOf(items, a);
      const d = t && decoupling(t, familyOf(a.sport) === "ride" && !!t.power?.some(finite), MOVING[familyOf(a.sport)]);
      if (d && d.minutes * 60 >= floor) rows.push({ a, pct: d.pct });
    }
    const per = byPeriod(rows, (x) => dayOf(x.a, clock), group);
    for (const key of [...per.keys()].sort()) { const l = per.get(key)!; points.push({ key, v: l.reduce((s, x) => s + x.pct, 0) / l.length, n: l.length }); }
  } else {
    const periods = byPeriod(r.list, (a) => dayOf(a, clock), group), keys = [...periods.keys()].sort();
    if (metric === "efficiency") {
      const floor = minSec(15), counts = (a: NativeActivity) => perBeat(a) !== null && (a.durationSeconds ?? 0) >= floor;
      let allT = 0, allH = 0;
      for (const a of r.list) if (counts(a)) { allT += a.durationSeconds!; allH += a.averageHR! * a.durationSeconds!; }
      if (allT) {
        const hr = finite(input.at_hr) && input.at_hr >= 60 && input.at_hr <= 230 ? input.at_hr : Math.round(allH / allT);
        atHr = hr;
        for (const key of keys) {
          let T = 0, D = 0, H = 0, n = 0;
          for (const a of periods.get(key)!) if (counts(a)) { n++; T += a.durationSeconds!; D += a.distanceMeters!; H += a.averageHR! * a.durationSeconds!; }
          if (n) points.push({ key, v: ((D / T) * hr) / (H / T), n });
        }
      }
    } else if (metric === "cadence") {
      const floor = minSec(10);
      for (const key of keys) {
        let T = 0, C = 0, n = 0;
        for (const a of periods.get(key)!) { const t = a.durationSeconds ?? 0; if (finite(a.averageCadence) && t >= floor && t > 0) { n++; T += t; C += a.averageCadence * t; } }
        if (n) points.push({ key, v: C / T, n });
      }
    } else {
      for (const key of keys) { const l = periods.get(key)!; points.push({ key, v: Math.max(...l.map((a) => a.distanceMeters ?? 0)), n: l.length }); }
    }
  }
  if (!points.length) return { error: `none of the ${what} from ${r.span} has the numbers for ${metric}; read_trend says which are missing.` };
  return { metric, family: fam, group, span: r.span, atHr, points: points.slice(-MAX_PERIODS) };
}

/* ───────────── Best efforts ───────────── */

export interface BestInput extends RangeInput { distances_m?: unknown; durations_s?: unknown; top?: number; activity_id?: string }

const BEST_DISTANCES: Record<Family, number[]> = {
  run: [400, 1000, 1609.344, 5000, 10000, 21097.5, 42195], ride: [10000, 20000, 40000], swim: [100, 200, 400, 1000, 1500], strength: [],
  walk: [1000, 5000], hike: [1000, 5000], other: [1000, 5000],
};
const BEST_DURATIONS: Record<Family, number[]> = { run: [], walk: [], hike: [], ride: [60, 300, 1200, 3600], swim: [], strength: [], other: [] };

const distanceName = (m: number) => (Math.abs(m - 1609.344) < 1 ? "1 mile" : Math.abs(m - 21097.5) < 1 ? "half marathon" : Math.abs(m - 42195) < 1 ? "marathon" : m < 1000 ? `${round(m, 1)} m` : `${round(m / 1000, 3)} km`);
const durationName = (s: number) => (s % 60 === 0 && s < 3600 ? `${s / 60} min` : clockText(s));

export interface Effort { a: NativeActivity; seconds: number; metres: number; hr: number; watts: number }

/** Prefix sums over a track's finite start, for any window's mean heart rate and power. */
function prefixes(t: Track) {
  let m = t.n;
  for (let i = 0; i < t.n; i++) if (!finite(t.time[i]) || !finite(t.dist[i])) { m = i; break; }
  const hr = new Float64Array(m), hrT = new Float64Array(m), pw = new Float64Array(m), pwT = new Float64Array(m);
  for (let i = 1; i < m; i++) {
    const dt = Math.max(0, t.time[i] - t.time[i - 1]), h = mid(t.hr, i), p = mid(t.power, i);
    hr[i] = hr[i - 1] + (h > 0 ? h * dt : 0); hrT[i] = hrT[i - 1] + (h > 0 ? dt : 0);
    pw[i] = pw[i - 1] + (finite(p) ? p * dt : 0); pwT[i] = pwT[i - 1] + (finite(p) ? dt : 0);
  }
  const mean = (s: Float64Array, w: Float64Array, i: number, j: number) => (w[j] - w[i] > 0 ? (s[j] - s[i]) / (w[j] - w[i]) : NaN);
  return { m, hrOf: (i: number, j: number) => mean(hr, hrT, i, j), pwOf: (i: number, j: number) => mean(pw, pwT, i, j), hasPower: m > 1 && pwT[m - 1] > 0 };
}

/** The fastest `metres` in one track, or null when it's shorter or its samples are too far apart for that length. */
function bestOver(t: Track, a: NativeActivity, pre: ReturnType<typeof prefixes>, metresWanted: number): Effort | null {
  const { m } = pre;
  if (m < 2 || t.dist[m - 1] - t.dist[0] < metresWanted || metresWanted < 4 * ((t.dist[m - 1] - t.dist[0]) / (m - 1))) return null;
  let best: Effort | null = null, i = 0;
  for (let j = 1; j < m; j++) {
    const target = t.dist[j] - metresWanted;
    if (target < t.dist[0]) continue;
    while (i + 1 < j && t.dist[i + 1] <= target) i++;
    const d0 = t.dist[i], d1 = t.dist[i + 1], f = d1 > d0 ? Math.min(1, Math.max(0, (target - d0) / (d1 - d0))) : 0;
    const seconds = t.time[j] - (t.time[i] + f * (t.time[i + 1] - t.time[i]));
    if (seconds > 0 && (!best || seconds < best.seconds)) best = { a, seconds, metres: metresWanted, hr: pre.hrOf(i, j), watts: pre.pwOf(i, j) };
  }
  return best;
}

/** The best `seconds` in one track: highest power when it has power, else the most distance. */
function bestFor(t: Track, a: NativeActivity, pre: ReturnType<typeof prefixes>, seconds: number, byPower: boolean): Effort | null {
  const { m } = pre;
  if (m < 2 || t.time[m - 1] - t.time[0] < seconds || seconds < 4 * ((t.time[m - 1] - t.time[0]) / (m - 1))) return null;
  let best: Effort | null = null, i = 0;
  const score = (e: Effort) => (byPower ? e.watts : e.metres / e.seconds);
  for (let j = 1; j < m; j++) {
    if (t.time[j] - t.time[0] < seconds) continue;
    while (i + 1 < j && t.time[j] - t.time[i + 1] >= seconds) i++;
    const span = t.time[j] - t.time[i];
    const e: Effort = { a, seconds: span, metres: t.dist[j] - t.dist[i], hr: pre.hrOf(i, j), watts: pre.pwOf(i, j) };
    if (byPower && !finite(e.watts)) continue;
    if (!best || score(e) > score(best)) best = e;
  }
  return best;
}

/** Each activity's best over every distance and duration, from its stored streams. Power counts on rides with it. */
export function effortsIn(items: AthleteItems, list: readonly NativeActivity[], fam: Family, distances: readonly number[], durations: readonly number[]) {
  const byD = distances.map(() => [] as Effort[]), byT = durations.map(() => [] as Effort[]);
  let searched = 0, powered = false, spacing = 0;
  for (const a of list) {
    // Timed by the watch's clock, stops included, as COROS and Strava time a best effort.
    const t = trackOf(items, a, "elapsed");
    if (!t) continue;
    // Power is over moving time: across a stop the clock would stretch one reading over the whole wait.
    const riding = t.power ? trackOf(items, a, "moving") ?? t : t, power = prefixes(riding);
    const pre = { ...prefixes(t), pwOf: power.pwOf };
    if (pre.m < 2) continue;
    searched++;
    spacing = Math.max(spacing, (t.time[pre.m - 1] - t.time[0]) / (pre.m - 1));
    distances.forEach((d, k) => { const e = bestOver(t, a, pre, d); if (e) byD[k].push(e); });
    if (durations.length) {
      const byPower = power.hasPower && fam === "ride";
      powered ||= byPower;
      durations.forEach((s, k) => { const e = byPower ? bestFor(riding, a, power, s, true) : bestFor(t, a, pre, s, false); if (e) byT[k].push(e); });
    }
  }
  return { byD, byT, searched, powered, spacing };
}

const numbersIn = (v: unknown, lo: number, hi: number): number[] =>
  (Array.isArray(v) ? v : finite(v) ? [v] : []).filter((x): x is number => finite(x) && x >= lo && x <= hi).slice(0, 10);

/** Best efforts over distances or durations, found in the stored streams of every activity in a range (or one). */
export function readBestEfforts(items: AthleteItems, clock: Clock, input: BestInput): string {
  const one = input.activity_id !== undefined ? findActivity(items, input.activity_id) : null;
  if (input.activity_id !== undefined && !one) return "No activity with that id. Use an id from read_activities.";
  const r = one ? null : pickRange(items, clock, input, null, "run");
  // A treadmill run never sets a personal best (sync/bests.ts): it is searched only when asked for by its id.
  const list = one ? [one] : r!.list.filter((a) => a.sport !== "indoorRun"), treadmill = one ? 0 : r!.list.length - list.length;
  const fam: Family = one ? familyOf(one.sport) : r!.family ?? "run";
  const askedD = numbersIn(input.distances_m, 50, 400_000), askedT = numbersIn(input.durations_s, 5, 86_400);
  const distances = askedD.length || askedT.length ? askedD : BEST_DISTANCES[fam];
  const durations = askedD.length || askedT.length ? askedT : BEST_DURATIONS[fam];
  const what = r?.family ? FAMILY_PLURAL[r.family] : "activities";
  if (!distances.length && !durations.length) return `Give distances_m or durations_s: there are no default lengths for ${FAMILY_PLURAL[fam]}.`;
  const top = one ? 1 : Math.max(1, Math.min(10, Math.round(input.top ?? 3)));
  const { byD, byT, searched, powered, spacing } = effortsIn(items, list, fam, distances, durations);
  const head = one
    ? `Best efforts inside ${shortLine(one, clock)}:`
    : `Best efforts of ${what} from ${r!.span}: ${searched} of ${list.length} have stored streams to search${searched < list.length ? " (the others have only a summary)" : ""}. Top ${top} each, one per activity, best first.${treadmill ? ` ${treadmill} treadmill ${treadmill === 1 ? "run" : "runs"} left out: they don't count as personal bests. Give activity_id for one's own best efforts.` : ""}`;
  if (!searched) return `${head}\nNo stored streams to search${one ? " in this activity" : ""}, so no best efforts; read_training records has the watch's own personal bests.`;
  const out = [head];
  const hr = (e: Effort) => (finite(e.hr) ? `, ${round(e.hr, 1)} bpm` : "");
  distances.forEach((d, k) => {
    const best = byD[k].sort((x, y) => x.seconds - y.seconds).slice(0, top);
    out.push(`${distanceName(d)}: ${best.length ? best.map((e) => `${clockText(e.seconds, 2)} (${speedWords(fam, e.metres / e.seconds)}${hr(e)}${finite(e.watts) ? `, ${round(e.watts, 1)} W` : ""})${one ? "" : ` ${shortLine(e.a, clock)}`}`).join("; ") : "none went that far with streams (or their samples are too far apart for it)"}`);
  });
  durations.forEach((s, k) => {
    const score = (e: Effort) => (powered ? e.watts : e.metres / e.seconds);
    const best = byT[k].sort((x, y) => score(y) - score(x)).slice(0, top);
    out.push(`${durationName(s)}${powered ? " power" : ""}: ${best.length ? best.map((e) => `${powered ? `${round(e.watts, 1)} W, ` : ""}${kmText(e.metres)} (${speedWords(fam, e.metres / e.seconds)}${hr(e)})${one ? "" : ` ${shortLine(e.a, clock)}`}`).join("; ") : "none lasted that long with streams (or their samples are too far apart for it)"}`);
  });
  out.push(`Found in the stored samples (up to about one every ${round(spacing, 1)} s), so short efforts are approximate. read_training records has the watch's own personal bests.`);
  return out.join("\n");
}

/* ───────────── Intervals ───────────── */

interface Segment { hard: boolean; from: number; to: number; seconds: number }

export interface Piece { seconds: number; metres: number; hr: number; maxHr: number; minHr: number; watts: number; startS: number; startM: number }

function pieceOf(t: Track, from: number, to: number): Piece {
  let s = 0, m = 0, h = 0, hT = 0, p = 0, pT = 0, maxHr = NaN, minHr = NaN;
  for (let i = from; i <= to; i++) {
    const dt = t.time[i] - t.time[i - 1];
    if (!(dt > 0)) continue;
    s += dt; m += t.dist[i] - t.dist[i - 1];
    const hh = mid(t.hr, i), pp = mid(t.power, i);
    if (hh > 0) { h += hh * dt; hT += dt; }
    if (finite(pp)) { p += pp * dt; pT += dt; }
    const raw = t.hr?.[i];
    if (finite(raw) && !(raw <= maxHr)) maxHr = raw;
    if (finite(raw) && !(raw >= minHr)) minHr = raw;
  }
  return { seconds: s, metres: m, hr: hT ? h / hT : NaN, maxHr, minHr, watts: pT ? p / pT : NaN, startS: t.time[from - 1], startM: t.dist[from - 1] };
}

/** One hard stretch and the easy stretch after it (null after the last rep, or when the session ends on it). */
export interface Rep { work: Piece; after: Piece | null }

/** What the speed (or power) stream says about the work and rest in one session. */
export interface Intervals {
  usePower: boolean;
  /** The effort between hard and easy: metres per second, or watts on a ride with power. */
  cut: number;
  /** Shortest stretch that counts, in seconds. */
  minS: number;
  /** Every rep, in order. */
  reps: Rep[];
  warmUp: Piece | null;
  coolDown: Piece | null;
  /** Up to 60 reps are pieced out; this is how many there were. */
  found: number;
}

/**
 * The reps inside one session, found in the streams (speed, or power on a ride) by splitting the smoothed effort
 * into hard and easy at the gap between them. A string says why there are none.
 */
export function findIntervals(t: Track, fam: Family, input: { min_seconds?: number } = {}): Intervals | string {
  let m = t.n;
  for (let i = 0; i < t.n; i++) if (!finite(t.time[i]) || !finite(t.dist[i])) { m = i; break; }
  const usePower = fam === "ride" && !!t.power?.some(finite);
  // The effort over each gap, smoothed over about half a minute either side.
  const raw: number[] = [], dts: number[] = [];
  for (let i = 1; i < m; i++) {
    const dt = t.time[i] - t.time[i - 1];
    dts.push(dt > 0 ? dt : 0);
    raw.push(usePower ? mid(t.power, i) : dt > 0 ? (t.dist[i] - t.dist[i - 1]) / dt : NaN);
  }
  if (raw.length < 6) return "Too few samples to find reps in.";
  const spacing = (t.time[m - 1] - t.time[0]) / (m - 1), half = Math.max(10, 1.5 * spacing);
  const smooth: number[] = new Array(raw.length);
  let lo = 0, hi = 0, sum = 0, w = 0;
  const centre = (k: number) => t.time[k + 1] - dts[k] / 2;
  for (let k = 0; k < raw.length; k++) {
    while (hi < raw.length && centre(hi) <= centre(k) + half) { if (finite(raw[hi])) { sum += raw[hi] * dts[hi]; w += dts[hi]; } hi++; }
    while (centre(lo) < centre(k) - half) { if (finite(raw[lo])) { sum -= raw[lo] * dts[lo]; w -= dts[lo]; } lo++; }
    smooth[k] = w > 0 ? sum / w : NaN;
  }
  // Two levels: the threshold settles midway between the time-weighted means of what is above and below it.
  const vals = smooth.map((v, k) => ({ v, dt: dts[k] })).filter((x) => finite(x.v) && x.dt > 0);
  if (!vals.length) return "No usable speed or power stream to find reps in.";
  const sorted = [...vals].sort((x, y) => x.v - y.v);
  let low = sorted[Math.floor(sorted.length * 0.2)].v, high = sorted[Math.floor(sorted.length * 0.8)].v;
  for (let it = 0; it < 30; it++) {
    const cut = (low + high) / 2;
    let a0 = 0, w0 = 0, a1 = 0, w1 = 0;
    for (const x of vals) if (x.v > cut) { a1 += x.v * x.dt; w1 += x.dt; } else { a0 += x.v * x.dt; w0 += x.dt; }
    if (!w0 || !w1) break;
    low = a0 / w0; high = a1 / w1;
  }
  const gap = usePower ? 1.2 : 1.1;
  if (!(low > 0) || high / low < gap) {
    return `No clear work and rest in the ${usePower ? "power" : "speed"} stream: the effort stays within ${round((high / Math.max(low, 1e-9) - 1) * 100, 1)}% of itself, so it was steady. read_activity_streams shows it along the way.`;
  }
  const cut = (low + high) / 2, minS = Math.max(finite(input.min_seconds) ? input.min_seconds : 30, 2 * spacing);
  let segs: Segment[] = [];
  for (let k = 0; k < smooth.length; k++) {
    const hard = finite(smooth[k]) && smooth[k] > cut, last = segs[segs.length - 1];
    if (last && last.hard === hard) { last.to = k + 1; last.seconds += dts[k]; }
    else segs.push({ hard, from: k + 1, to: k + 1, seconds: dts[k] });
  }
  // Fold blips shorter than min_seconds into their neighbours, shortest first.
  while (segs.length > 1) {
    let k = -1;
    for (let j = 0; j < segs.length; j++) if (segs[j].seconds < minS && (k < 0 || segs[j].seconds < segs[k].seconds)) k = j;
    if (k < 0) break;
    segs[k].hard = !segs[k].hard;
    const merged: Segment[] = [];
    for (const s of segs) { const last = merged[merged.length - 1]; if (last && last.hard === s.hard) { last.to = s.to; last.seconds += s.seconds; } else merged.push({ ...s }); }
    segs = merged;
  }
  const hard = segs.map((s, k) => ({ s, k })).filter((x) => x.s.hard);
  if (!hard.length) return "No hard stretch long enough to count as a rep.";
  const reps = hard.slice(0, 60).map(({ s, k }) => {
    const next = segs[k + 1];
    return { work: pieceOf(t, s.from, s.to), after: next && k + 1 < segs.length - 1 ? pieceOf(t, next.from, next.to) : null };
  });
  const lastSeg = segs[segs.length - 1];
  return {
    usePower, cut, minS, reps, found: hard.length,
    warmUp: segs[0].hard ? null : pieceOf(t, segs[0].from, segs[0].to),
    coolDown: !lastSeg.hard && segs.length > 1 ? pieceOf(t, lastSeg.from, lastSeg.to) : null,
  };
}

/**
 * The work and rest inside one session: the steps the watch recorded for a structured workout, then the reps
 * findIntervals finds in the streams.
 */
export function readIntervals(items: AthleteItems, clock: Clock, id: unknown, input: { min_seconds?: number } = {}): string {
  const a = findActivity(items, id);
  if (!a) return "No activity with that id. Use an id from read_activities.";
  const fam = familyOf(a.sport), d = items.details[a.id], out = [shortLine(a, clock)];
  const pace = (m: number, s: number) => (m > 0 && s > 0 ? ` · ${speedWords(fam, m / s)}` : "");
  const steps = d?.steps ?? [];
  if (steps.length >= 2) {
    out.push(`Workout steps the watch recorded (${steps.length}):`);
    for (const s of steps.slice(0, 40)) out.push(`  ${s.n}${s.name ? ` "${quoted(s.name, 40)}"` : ""}: ${finite(s.distanceM) ? `${kmText(s.distanceM)} · ` : ""}${clockText(s.durationS, 2)}${pace(s.distanceM ?? 0, s.durationS)}${finite(s.avgHr) ? ` · HR ${s.avgHr}` : ""}${finite(s.maxHr) ? ` (max ${s.maxHr})` : ""}`);
  }
  const t = trackOf(items, a);
  if (!t) {
    const laps = d?.laps ?? [];
    out.push(laps.length ? "No stored streams to find reps in; read_training activity gives the laps." : "No stored streams or laps, so there are no reps to find.");
    return out.join("\n");
  }
  const found = findIntervals(t, fam, input);
  if (typeof found === "string") { out.push(found); return out.join("\n"); }
  const { usePower, cut, minS, reps } = found;
  const describe = (p: Piece) => `${clockText(p.seconds, 2)} · ${kmText(p.metres)}${pace(p.metres, p.seconds)}${finite(p.watts) && usePower ? ` · ${round(p.watts, 1)} W` : ""}${finite(p.hr) ? ` · HR ${round(p.hr, 1)}` : ""}`;
  const at = (p: Piece) => `at ${clockText(p.startS)} (km ${(p.startM / 1000).toFixed(2)})`;
  out.push(`Found in the ${usePower ? "power" : "speed"} stream: ${found.found} hard ${found.found === 1 ? "stretch" : "stretches"} (above ${usePower ? `${round(cut, 1)} W` : speedWords(fam, cut)}), easy below; stretches under ${round(minS, 1)} s are folded into their neighbours.`);
  if (found.warmUp) out.push(`Warm-up: ${describe(found.warmUp)}`);
  for (const [n, { work: p, after }] of reps.entries()) {
    out.push(`rep ${n + 1} ${at(p)}: ${describe(p)}${finite(p.maxHr) ? ` (max ${p.maxHr})` : ""}${after ? `; then easy ${describe(after)}${finite(after.minHr) ? `, lowest HR ${after.minHr}` : ""}` : ""}`);
  }
  if (found.found > 60) out.push(`${found.found - 60} more reps not shown: raise min_seconds to join short ones.`);
  if (steps.length < 2) out.push("Hills, traffic and stops make hard and easy stretches too; check these against what the session was meant to be.");
  if (found.coolDown) out.push(`Cool-down: ${describe(found.coolDown)}`);
  const work = reps.map((r) => r.work), rest = reps.flatMap((r) => (r.after ? [r.after] : []));
  if (work.length >= 2) {
    const T = work.reduce((s, p) => s + p.seconds, 0), M = work.reduce((s, p) => s + p.metres, 0);
    const H = work.filter((p) => finite(p.hr)), hrMean = H.length ? H.reduce((s, p) => s + p.hr * p.seconds, 0) / H.reduce((s, p) => s + p.seconds, 0) : NaN;
    const f = work[0], l = work[work.length - 1];
    out.push(`Work in all: ${clockText(T, 2)}, ${kmText(M)}${pace(M, T)}${finite(hrMean) ? ` at ${round(hrMean, 1)} bpm` : ""}. First rep ${describe(f)}; last ${describe(l)}.${rest.length ? ` Mean easy stretch ${clockText(rest.reduce((s, p) => s + p.seconds, 0) / rest.length, 2)}.` : ""}`);
  }
  return out.join("\n");
}

/* ───────────── Zones ───────────── */

/** Which zone a heart rate is in, by the zones' own bounds; null outside them all. */
function zoneOf(bpm: number, zones: readonly HrZone[]): number | null {
  for (const z of zones) if ((z.fromBpm === null || bpm >= z.fromBpm) && (z.toBpm === null || bpm < z.toBpm + 1)) return z.zone;
  return null;
}

/**
 * Time in heart rate zones over a period: the watch's own zone times per activity, or, for one that has none, its
 * heart rate stream sorted into the athlete's zones. Totals, the easy / middle / hard split, and per period on request.
 */
/** Seconds in each heart rate zone, by zone number. */
export type ZoneSeconds = Map<number, number>;

/**
 * Time in zones over a range, summed per activity from the watch's zone times or, without them, a heart rate
 * stream sorted into `bounds` (or the newest watch zones). With `group`, also per week, month or year (keyed by
 * the period's first day, month or year); without, `per` holds one bucket under "".
 */
export function tallyZones(items: AthleteItems, clock: Clock, input: RangeInput & { group_by?: string }, bounds: readonly HrZone[] | null) {
  const r = pickRange(items, clock, input, 28, null);
  const per = new Map<string, ZoneSeconds>(), total: ZoneSeconds = new Map();
  let fromWatch = 0, fromStream = 0, none = 0;
  // The newest zone bounds a watch recorded in this range: shown, and used to sort a stream when the athlete's aren't known.
  const withBounds = r.list.map((a) => items.details[a.id]?.zones).find((z) => z?.some((x) => x.fromBpm !== null || x.toBpm !== null));
  const latest: HrZone[] | null = withBounds ? withBounds.map((z) => ({ zone: z.zone, fromBpm: z.fromBpm, toBpm: z.toBpm })) : null;
  const sortInto = bounds?.length ? bounds : latest;
  const group = PERIODS.includes(input.group_by ?? "") ? (input.group_by as Period) : null;
  for (const a of r.list) {
    const d = items.details[a.id], got: ZoneSeconds = new Map();
    const zones = (d?.zones ?? []).filter((z) => finite(z.zone) && finite(z.seconds) && z.seconds > 0);
    if (zones.length) {
      fromWatch++;
      for (const z of zones) got.set(z.zone, (got.get(z.zone) ?? 0) + z.seconds);
    } else {
      const t = sortInto?.length ? trackOf(items, a) : null;
      if (t?.hr?.some(finite)) {
        for (let i = 1; i < t.n; i++) {
          const dt = t.time[i] - t.time[i - 1], h = mid(t.hr, i), z = h > 0 && dt > 0 ? zoneOf(h, sortInto!) : null;
          if (z !== null) got.set(z, (got.get(z) ?? 0) + dt);
        }
      }
      if (got.size) fromStream++; else { none++; continue; }
    }
    const key = group ? periodOf(dayOf(a, clock), group) : "";
    const bucket = per.get(key) ?? new Map<number, number>();
    per.set(key, bucket);
    for (const [z, s] of got) { bucket.set(z, (bucket.get(z) ?? 0) + s); total.set(z, (total.get(z) ?? 0) + s); }
  }
  return { range: r, per, total, fromWatch, fromStream, none, latest, sortInto, group };
}

export function readZones(items: AthleteItems, clock: Clock, input: RangeInput & { group_by?: string }, bounds: readonly HrZone[] | null): string {
  const { range: r, per, total, fromWatch, fromStream, none, latest, sortInto, group } = tallyZones(items, clock, input, bounds);
  const what = r.family ? FAMILY_PLURAL[r.family] : "activities";
  if (!r.list.length) return `No ${what} from ${r.span}.`;
  const counted = fromWatch + fromStream;
  if (!counted) return `None of the ${r.list.length} ${what} from ${r.span} has heart rate zone times${sortInto?.length ? " or a heart rate stream" : ", and no zone bounds are known to sort a heart rate stream into"}.`;
  const all = [...total.values()].reduce((s, v) => s + v, 0);
  const zonesSeen = [...total.keys()].sort((x, y) => x - y);
  const split = (m: Map<number, number>) => {
    const sum = [...m.values()].reduce((s, v) => s + v, 0) || 1;
    const share = (f: (z: number) => boolean) => pct(([...m].filter(([z]) => f(z)).reduce((s, [, v]) => s + v, 0) / sum) * 100);
    return `easy (Z1–Z2) ${share((z) => z <= 2)} · middle (Z3) ${share((z) => z === 3)} · hard (Z4 and up) ${share((z) => z >= 4)}`;
  };
  const out = [
    `Time in heart rate zones, ${what} from ${r.span}: ${counted} of ${r.list.length} counted (${fromWatch} with the watch's zone times${fromStream ? `, ${fromStream} sorted from the heart rate stream into ${bounds?.length ? "the athlete's zones" : "the newest watch zones"}` : ""})${none ? `; ${none} have neither zone times nor a heart rate stream${sortInto?.length ? "" : " (and no zone bounds are known to sort one into)"}` : ""}. ${clockText(all)} in all.`,
  ];
  const zb = latest ?? bounds;
  if (zb?.length) out.push(`Zones${latest ? " (the newest activity's)" : ""}: ${zb.map((z) => `Z${z.zone} ${z.fromBpm === null ? `up to ${z.toBpm}` : z.toBpm === null ? `${z.fromBpm} and up` : `${z.fromBpm}–${z.toBpm}`}`).join(", ")}`);
  out.push(zonesSeen.map((z) => `Z${z} ${clockText(total.get(z)!)} (${pct((total.get(z)! / all) * 100)})`).join(" · "));
  out.push(`So: ${split(total)}.`);
  if (group) {
    const keys = [...per.keys()].sort().reverse();
    out.push(`By ${group}, newest first${keys.length > MAX_PERIODS ? `, newest ${MAX_PERIODS} of ${keys.length}` : ""}:`);
    for (const key of keys.slice(0, MAX_PERIODS)) {
      const m = per.get(key)!, sum = [...m.values()].reduce((s, v) => s + v, 0);
      out.push(`${periodLabel(key, group)} · ${clockText(sum)} · ${[...m].sort((x, y) => x[0] - y[0]).map(([z, s]) => `Z${z} ${pct((s / sum) * 100)}`).join(" · ")} · ${split(m)}`);
    }
  }
  return out.join("\n");
}

/* ───────────── Strength progress ───────────── */

export interface StrengthSession { day: string; sets: number; reps: number; volume: number; topKg: number; topReps: number; e1rm: number; hold: number }
type Session = StrengthSession;

const plain = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** Estimated one-rep max (Epley) from a set of up to 12 reps; the weight itself for a single. */
export const epley = (kg: number, reps: number): number => (reps === 1 ? kg : kg * (1 + reps / 30));

/**
 * The gym log's done working sets per exercise and session in a range (default the whole log), oldest first: what
 * read_strength_progress and the lift progress card both count from.
 */
export function strengthSessions(items: AthleteItems, clock: Clock, input: RangeInput): { from: string; to: string; byExercise: Map<string, StrengthSession[]> } {
  const oldest = items.gymWorkouts.length ? dayOfRef(items.gymWorkouts[items.gymWorkouts.length - 1].start, clock) : today(clock);
  const { from, to } = activityRange(clock, { start_date: isDay(input.start_date) ? input.start_date : finite(input.days) ? undefined : oldest, end_date: input.end_date, days: input.days });
  const byExercise = new Map<string, Session[]>();
  for (const w of [...items.gymWorkouts].reverse()) {
    const day = dayOfRef(w.start, clock);
    if (day < from || day > to) continue;
    for (const e of w.entries ?? []) {
      const sets = (e.sets ?? []).filter((s) => s && s.doneAt != null && s.kind !== "warmUp" && (finite(s.reps) || finite(s.seconds)));
      if (!sets.length) continue;
      const s: Session = { day, sets: sets.length, reps: 0, volume: 0, topKg: 0, topReps: 0, e1rm: 0, hold: 0 };
      for (const x of sets) {
        const kg = finite(x.weightKg) ? x.weightKg : 0, reps = finite(x.reps) ? x.reps : 0;
        s.reps += reps; s.volume += kg * reps;
        if (kg > s.topKg || (kg === s.topKg && reps > s.topReps)) { s.topKg = kg; s.topReps = reps; }
        if (kg > 0 && reps >= 1 && reps <= 12) s.e1rm = Math.max(s.e1rm, epley(kg, reps));
        // A hold is a set of time alone: the watch times every set, reps or not.
        if (finite(x.seconds) && !finite(x.reps)) s.hold = Math.max(s.hold, x.seconds);
      }
      const list = byExercise.get(e.exerciseID) ?? [];
      list.push(s);
      byExercise.set(e.exerciseID, list);
    }
  }
  return { from, to, byExercise };
}

/** The logged exercises whose name (or id) holds every word of `query`. */
export function matchExercises(ids: Iterable<string>, names: Record<string, string>, query: string): string[] {
  const words = plain(query).split(" ").filter(Boolean);
  return [...ids].filter((id) => { const n = `${plain(names[id] ?? "")} ${plain(id)}`; return words.every((w) => n.includes(w)); });
}

/**
 * Strength progress per exercise from the gym log: sessions, estimated one-rep max, top set, volume and reps over
 * time. Without exercise, the most-logged exercises in a line each; with it, the matching ones session by session.
 */
export function readStrengthProgress(items: AthleteItems, clock: Clock, input: RangeInput & { exercise?: string; limit?: number }): string {
  const names = items.exerciseNames;
  const { from, to, byExercise } = strengthSessions(items, clock, input);
  const span = `${dated(from)} to ${dated(to)}`;
  const nameOf = (id: string) => quoted(names[id]) || quoted(id.replace(/[-_]+/g, " "), 80);
  if (!byExercise.size) return `No logged gym sets from ${span}.`;
  const kg = (v: number) => `${round(v, 2)} kg`;
  const topSet = (s: Session) => (s.topKg > 0 ? `${kg(s.topKg)} × ${s.topReps}` : s.topReps ? `${s.topReps} reps` : `${s.hold} s hold`);
  const summary = (id: string, list: Session[]) => {
    const f = list[0], l = list[list.length - 1], parts = [`"${nameOf(id)}": ${list.length} ${list.length === 1 ? "session" : "sessions"}, ${dated(f.day)} to ${dated(l.day)}`];
    const rm = list.filter((s) => s.e1rm > 0);
    if (rm.length) {
      const best = rm.reduce((b, s) => (s.e1rm > b.e1rm ? s : b));
      parts.push(`est. 1RM first ${kg(rm[0].e1rm)}, last ${kg(rm[rm.length - 1].e1rm)}${rm.length > 1 ? ` (${signed(((rm[rm.length - 1].e1rm - rm[0].e1rm) / rm[0].e1rm) * 100, 2, "%")})` : ""}, best ${kg(best.e1rm)} ${dated(best.day)}`);
    }
    parts.push(`top set last ${topSet(l)}`);
    if (f.volume > 0 || l.volume > 0) parts.push(`volume per session first ${kg(f.volume)}, last ${kg(l.volume)}`);
    else if (f.reps > 0 || l.reps > 0) parts.push(`reps per session first ${f.reps}, last ${l.reps}`);
    else parts.push(`longest hold first ${f.hold} s, last ${l.hold} s, best ${Math.max(...list.map((s) => s.hold))} s`);
    return parts.join(" · ");
  };
  const query = plain(quoted(input.exercise, 80));
  const categories = "Exercises logged on the watch by category alone (Squat, Crunch) can each cover several lifts, such as goblet and back squats, so their 1RM and volume can jump between sessions.";
  if (query) {
    const hits = matchExercises(byExercise.keys(), names, query);
    if (!hits.length) return `No logged exercise matches "${quoted(input.exercise, 40)}" from ${span}. Logged: ${[...byExercise.keys()].slice(0, 30).map(nameOf).join("; ")}.`;
    const out = [`Strength progress from ${span}, estimated 1RM by Epley from sets of 1–12 reps, warm-up sets left out:`];
    for (const id of hits.slice(0, 3)) {
      const list = byExercise.get(id)!;
      out.push(summary(id, list));
      const shown = list.slice(-30).reverse();
      out.push(`  Sessions, newest first${list.length > 30 ? ` (newest 30 of ${list.length}; narrow the range for older ones)` : ""}:`);
      for (const s of shown) out.push(`  ${dated(s.day)} · ${s.sets} sets · ${s.reps} reps · top ${topSet(s)}${s.e1rm ? ` · est. 1RM ${kg(s.e1rm)}` : ""}${s.volume ? ` · volume ${kg(s.volume)}` : ""}${s.hold ? ` · longest hold ${s.hold} s` : ""}`);
    }
    if (hits.length > 3) out.push(`${hits.length - 3} more match: ${hits.slice(3, 13).map(nameOf).join("; ")}. Ask with a fuller name.`);
    if (hits.slice(0, 3).some((id) => id.startsWith("watch-"))) out.push(categories);
    return out.join("\n");
  }
  const limit = Math.max(1, Math.min(40, Math.round(input.limit ?? 15)));
  const ranked = [...byExercise].sort((x, y) => y[1].length - x[1].length);
  const out = [`Strength progress from ${span}: ${byExercise.size} exercises logged${ranked.length > limit ? `, the ${limit} most logged shown` : ""}. Estimated 1RM by Epley from sets of 1–12 reps; warm-up sets left out. Ask with exercise for one session by session.`];
  for (const [id, list] of ranked.slice(0, limit)) out.push(summary(id, list));
  if (ranked.slice(0, limit).some(([id]) => id.startsWith("watch-"))) out.push(categories);
  return out.join("\n");
}
