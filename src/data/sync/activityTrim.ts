// Cutting a recorded activity down to part of its recording: the start and end kept independently, with one middle
// section optionally cut out. Pure, and the recorded items are never changed: a trim is an item of its own
// (`activity.trim`, only the range), laid over the recording wherever it's read (the screens' view in engine.ts, Coach,
// calendar sync, export). Removing that item gives the whole recording back.
import { sampleClock, sampleTimer, workoutClock } from "@/lib/recordingClock";
import type { ActivityDetailBody, ActivityTrimBody, NativeActivity } from "./native";

/** Portions to keep, as fractions (0–1) of the recording's own axis (distance or time), with an optional middle cut. */
export interface ActivityTrimRange {
  from: number;
  to: number;
  cut?: { from: number; to: number };
}

/** The axis trims are measured along: distance when the recording has one, time otherwise. */
export type ActivityTrimAxis = "distance" | "time";

export interface TrimmedActivity {
  activity: NativeActivity;
  detail: ActivityDetailBody;
  axis: ActivityTrimAxis;
}

type FractionList = [number, number][];

interface Fractions {
  from: number;
  to: number;
  cut?: { from: number; to: number };
  segments: FractionList;
}

interface StreamSet {
  axis: ActivityTrimAxis;
  x: number[];
  /** Each recorded stream, in the API's names, values kept as recorded (null where a sensor dropped out). */
  values: Record<string, (number | null)[]>;
}

interface RouteLine {
  points: [number, number][];
  at: number[];
  total: number;
}

const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const clamp01 = (v: number): number => Math.max(0, Math.min(1, v));
const roundTo = (v: number, digits: number): number => {
  const scale = 10 ** digits;
  return Math.round(v * scale) / scale;
};
const round2 = (v: number): number => roundTo(v, 2);
const round1 = (v: number): number => roundTo(v, 1);
const roundLike = (original: number | undefined, value: number): number => (finite(original) && !Number.isInteger(original) ? round2(value) : Math.round(value));
const positive = (v: unknown): number | null => (finite(v) && v > 0 ? v : null);
const EPS = 1e-9;

function metresBetween(a: [number, number], b: [number, number]): number {
  const R = 6_371_000, rad = Math.PI / 180;
  const dLat = (b[0] - a[0]) * rad, dLon = (b[1] - a[1]) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[0] * rad) * Math.cos(b[0] * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

function parseStreams(input: ActivityDetailBody["streams"] | undefined, durationS?: number): StreamSet | null {
  if (!input || !Array.isArray(input.x)) return null;
  const x = input.x;
  if (x.length < 2 || !x.every(finite) || !(x[x.length - 1] > x[0])) return null;
  for (let i = 1; i < x.length; i++) if (x[i] < x[i - 1]) return null;
  const axis: ActivityTrimAxis = input.axis === "time" ? "time" : "distance";
  const values: Record<string, (number | null)[]> = {};
  for (const [key, raw] of Object.entries(input as unknown as Record<string, unknown>)) {
    if (key === "axis" || key === "x" || key === "elapsedS" || key === "timerS" || !Array.isArray(raw) || raw.length < x.length) continue;
    values[key] = raw.slice(0, x.length).map((v) => (finite(v) ? v : null));
  }
  const elapsed = sampleClock(input.elapsedS, x.length);
  if (elapsed) values.elapsedS = elapsed;
  // Resolve any pause on the original timeline, before cutting out the evidence for it.
  const timer = axis === "distance" ? workoutClock(input, x.length, durationS) : null;
  if (timer) values.timerS = timer;
  return { axis, x: [...x], values };
}

function streamsBody(streams: StreamSet): NonNullable<ActivityDetailBody["streams"]> {
  const body: Record<string, unknown> = { axis: streams.axis, x: streams.x };
  for (const [key, values] of Object.entries(streams.values)) body[key] = values;
  return body as unknown as NonNullable<ActivityDetailBody["streams"]>;
}

function parseRoute(input: ActivityDetailBody["route"] | undefined): RouteLine | null {
  if (!Array.isArray(input) || input.length < 2) return null;
  const points: [number, number][] = [];
  for (const p of input) {
    if (!Array.isArray(p) || p.length < 2 || !finite(p[0]) || !finite(p[1])) return null;
    points.push([p[0], p[1]]);
  }
  const at = [0];
  for (let i = 1; i < points.length; i++) at.push(at[i - 1] + metresBetween(points[i - 1], points[i]));
  const total = at[at.length - 1];
  return total > 0 ? { points, at, total } : null;
}

/** Which axis an activity can be trimmed along, or null when there is no recording to trim. */
export function activityTrimAxis(activity: NativeActivity, detail: ActivityDetailBody | undefined): ActivityTrimAxis | null {
  if (!detail || activity.sport === "strength") return null;
  const streams = parseStreams(detail.streams);
  if (streams) return streams.axis;
  return parseRoute(detail.route) ? "distance" : null;
}

/** Checks and clamps a trim; null for an empty, reversed or no-op trim. */
export function normalizeActivityTrim(trim: ActivityTrimRange | null | undefined): Fractions | null {
  if (!trim || !finite(trim.from) || !finite(trim.to)) return null;
  const from = clamp01(trim.from), to = clamp01(trim.to);
  if (!(to - from > EPS)) return null;
  let cut: { from: number; to: number } | undefined;
  if (trim.cut && finite(trim.cut.from) && finite(trim.cut.to)) {
    const a = Math.max(from, Math.min(to, clamp01(trim.cut.from)));
    const b = Math.max(from, Math.min(to, clamp01(trim.cut.to)));
    if (b - a > EPS) cut = { from: a, to: b };
  }
  const segments: FractionList = [];
  if (cut) {
    if (cut.from - from > EPS) segments.push([from, cut.from]);
    if (to - cut.to > EPS) segments.push([cut.to, to]);
  } else segments.push([from, to]);
  if (!segments.length) return null;
  // Keeping the whole recording with no cut changes nothing.
  if (from <= EPS && to >= 1 - EPS && !cut) return null;
  return { from, to, ...(cut ? { cut } : {}), segments };
}

/** Trim in the screen's thousandths (0–1000) like the Route Studio's sliders. */
export function trimRangeFromThousandths(from: number, to: number, cut?: { from: number; to: number }): ActivityTrimRange {
  return {
    from: from / 1000, to: to / 1000,
    ...(cut ? { cut: { from: cut.from / 1000, to: cut.to / 1000 } } : {}),
  };
}

function lowerBound(x: readonly number[], value: number): number {
  let lo = 0, hi = x.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (x[mid] < value) lo = mid + 1; else hi = mid;
  }
  return lo;
}

function valueAt(streams: StreamSet, key: string, at: number): number | null {
  const x = streams.x, values = streams.values[key];
  if (!values) return null;
  const lastIndex = x.length - 1;
  if (at <= x[0]) return values[0] ?? null;
  if (at >= x[lastIndex]) return values[lastIndex] ?? null;
  const i = lowerBound(x, at);
  if (i < x.length && Math.abs(x[i] - at) <= EPS) return values[i] ?? null;
  const left = i - 1, right = i;
  if (left < 0) return values[0] ?? null;
  if (right > lastIndex) return values[lastIndex] ?? null;
  const span = x[right] - x[left];
  const t = span > 0 ? (at - x[left]) / span : 0;
  const a = values[left], b = values[right];
  if (a != null && b != null) return a + (b - a) * t;
  return b ?? a ?? null;
}

/** Keeps the chosen slices of the streams; x starts at 0 and a cut-out gap is closed up. */
function trimStreams(streams: StreamSet, fractions: Fractions): StreamSet | null {
  const x = streams.x, x0 = x[0], span = x[x.length - 1] - x0;
  const keys = Object.keys(streams.values);
  const outX: number[] = [];
  const outValues: Record<string, (number | null)[]> = Object.fromEntries(keys.map((k) => [k, []]));
  let offset = 0;
  for (const [fa, fb] of fractions.segments) {
    const u = x0 + span * fa, v = x0 + span * fb;
    if (!(v - u > EPS)) continue;
    const interior = Math.max(EPS, span * 1e-10);
    const first = outX.length;
    outX.push(roundTo(offset, 6));
    for (const key of keys) outValues[key].push(valueAt(streams, key, u));
    for (let i = 1; i < x.length - 1; i++) {
      // Keep every reading after the first crossing of the start, including a stationary rest.
      // At the finish keep the whole recording, including any rest at the final distance.
      const afterStart = x[i] > u + interior || (Math.abs(x[i] - u) <= interior && x[i - 1] === x[i]);
      if (afterStart && (x[i] < v - interior || fb === 1)) {
        outX.push(roundTo(offset + (x[i] - u), 6));
        for (const key of keys) outValues[key].push(streams.values[key][i] ?? null);
      }
    }
    outX.push(roundTo(offset + (v - u), 6));
    for (const key of keys) outValues[key].push(valueAt(streams, key, v));
    // Close the cut on both clocks using exactly the samples kept above.
    for (const key of ["elapsedS", "timerS"]) {
      const clock = outValues[key];
      if (!clock) continue;
      const shift = (clock[first - 1] ?? 0) - clock[first]!;
      for (let i = first; i < clock.length; i++) clock[i] = roundTo(clock[i]! + shift, 6);
    }
    offset += v - u;
  }
  if (outX.length < 2 || !(outX[outX.length - 1] > outX[0])) return null;
  return { axis: streams.axis, x: outX, values: outValues };
}

/** A numeric stream with gaps filled from the reading before (and the first reading before that), as the page does. */
function filledSeries(values: readonly (number | null)[] | undefined, positiveOnly = false): number[] | null {
  if (!values) return null;
  const ok = (v: number | null): v is number => finite(v) && (!positiveOnly || v > 0);
  const first = values.find(ok);
  if (first === undefined) return null;
  let last = first;
  return values.map((v) => { if (ok(v)) last = v; return last; });
}

/** Time weight of each interval (sample i-1 → i) along the recording, in arbitrary units scaled later. */
function timeWeights({ x, values, axis }: StreamSet): number[] {
  const { timerS, speedMps: speed } = values;
  if (timerS) return timerS.map((t, i) => i ? Math.max(0, t! - timerS[i - 1]!) : 0);
  const out = new Array<number>(x.length).fill(0);
  if (axis === "time") {
    for (let i = 1; i < x.length; i++) out[i] = Math.max(0, x[i] - x[i - 1]);
    return out;
  }
  const speeds = filledSeries(speed, true);
  for (let i = 1; i < x.length; i++) {
    const dx = Math.max(0, x[i] - x[i - 1]);
    if (dx <= 0) continue;
    if (!speeds) out[i] = dx;
    else out[i] = dx / Math.max(0.05, (speeds[i - 1] + speeds[i]) / 2);
  }
  return out;
}

function cumulativeOf(weights: readonly number[]): number[] {
  const out = new Array<number>(weights.length).fill(0);
  for (let i = 1; i < weights.length; i++) out[i] = out[i - 1] + Math.max(0, weights[i]);
  return out;
}

/** The cumulative weight at a point on the axis, interpolating between samples. */
function cumulativeAt(x: readonly number[], cumulative: readonly number[], at: number): number {
  const last = x.length - 1;
  if (at <= x[0]) return 0;
  if (at >= x[last]) return cumulative[last];
  const i = lowerBound(x, at);
  if (i < x.length && Math.abs(x[i] - at) <= EPS) return cumulative[i];
  const left = Math.max(0, i - 1), right = Math.min(last, i);
  const span = x[right] - x[left];
  const t = span > 0 ? (at - x[left]) / span : 0;
  return cumulative[left] + (cumulative[right] - cumulative[left]) * t;
}

function weightBetween(x: readonly number[], cumulative: readonly number[], from: number, to: number): number {
  return Math.max(0, cumulativeAt(x, cumulative, to) - cumulativeAt(x, cumulative, from));
}

function distanceWeights(x: readonly number[], speed: readonly (number | null)[] | undefined): number[] {
  const out = new Array<number>(x.length).fill(0);
  const speeds = filledSeries(speed, false);
  if (!speeds) return out;
  for (let i = 1; i < x.length; i++) {
    const dt = x[i] - x[i - 1];
    if (!(dt > 0)) continue;
    out[i] = dt * Math.max(0, (speeds[i - 1] + speeds[i]) / 2);
  }
  return out;
}

function sliceLine(line: RouteLine, from: number, to: number): [number, number][] {
  const a = line.total * clamp01(from), b = line.total * clamp01(to);
  if (!(b - a > EPS)) return [];
  const pointAt = (d: number): [number, number] => {
    if (d <= 0) return [line.points[0][0], line.points[0][1]];
    if (d >= line.total) { const p = line.points[line.points.length - 1]; return [p[0], p[1]]; }
    let lo = 0, hi = line.at.length - 1;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >>> 1;
      if (line.at[mid] <= d) lo = mid; else hi = mid;
    }
    const span = line.at[hi] - line.at[lo];
    const t = span > 0 ? (d - line.at[lo]) / span : 0;
    const p = line.points[lo], q = line.points[hi];
    return [roundTo(p[0] + (q[0] - p[0]) * t, 7), roundTo(p[1] + (q[1] - p[1]) * t, 7)];
  };
  const out: [number, number][] = [pointAt(a)];
  for (let i = 0; i < line.points.length; i++) {
    if (line.at[i] > a + EPS && line.at[i] < b - EPS) out.push([line.points[i][0], line.points[i][1]]);
  }
  out.push(pointAt(b));
  const unique: [number, number][] = [];
  for (const p of out) {
    const last = unique[unique.length - 1];
    if (!last || last[0] !== p[0] || last[1] !== p[1]) unique.push(p);
  }
  return unique;
}

function trimRoute(line: RouteLine, fractions: Fractions, axis: ActivityTrimAxis, original: StreamSet | null): [number, number][] | null {
  const x = original?.x ?? null;
  const weightSource = original ? distanceWeights(original.x, original.values.speedMps) : null;
  const fullDistance = weightSource && weightSource.length ? cumulativeOf(weightSource) : null;
  const totalDistance = fullDistance ? fullDistance[fullDistance.length - 1] : 0;
  const routeFraction = (f: number): number => {
    if (axis !== "time" || !x || !weightSource || !fullDistance || !(totalDistance > 0)) return f;
    const u = x[0] + (x[x.length - 1] - x[0]) * f;
    return clamp01(cumulativeAt(x, fullDistance, u) / totalDistance);
  };
  const out: [number, number][] = [];
  for (const [fa, fb] of fractions.segments) {
    const ra = routeFraction(fa), rb = routeFraction(fb);
    if (!(rb - ra > EPS)) continue;
    for (const p of sliceLine(line, ra, rb)) {
      const last = out[out.length - 1];
      if (!last || last[0] !== p[0] || last[1] !== p[1]) out.push(p);
    }
  }
  return out.length >= 2 ? out : null;
}

type LapRow = NonNullable<ActivityDetailBody["laps"]>[number];

/** Clips a lap or step table to the kept parts of the recording and numbers the kept rows afresh. */
function trimLaps(rows: readonly LapRow[] | undefined, axis: ActivityTrimAxis, fractions: Fractions, timerAt?: (f: number) => number): LapRow[] | undefined {
  if (!Array.isArray(rows)) return undefined;
  const usable = rows.filter((r): r is LapRow => r != null && finite(r.durationS));
  const sumOf = (key: "distanceM" | "durationS") => usable.reduce((s, r) => s + (finite(r[key]) && (r[key] as number) > 0 ? (r[key] as number) : 0), 0);
  const distanceTotal = sumOf("distanceM"), durationTotal = sumOf("durationS");
  const byDistance = axis === "distance" ? distanceTotal > 0 : !(durationTotal > 0) && distanceTotal > 0;
  const total = byDistance ? distanceTotal : durationTotal;
  if (!(total > 0)) return [];
  const out: LapRow[] = [];
  let cursor = 0;
  for (const row of usable) {
    const raw = byDistance ? row.distanceM : row.durationS;
    const width = finite(raw) && raw > 0 ? raw : 0;
    if (!(width > 0)) continue;
    const lo = cursor / total, hi = (cursor + width) / total;
    cursor += width;
    for (const [fa, fb] of fractions.segments) {
      const a = Math.max(lo, fa), b = Math.min(hi, fb);
      if (!(b - a > EPS)) continue;
      const part = (b - a) / (hi - lo);
      if (!(part > 0)) continue;
      const next: LapRow = { ...row, n: out.length + 1 };
      if (finite(row.distanceM) && row.distanceM > 0) next.distanceM = round2(row.distanceM * part);
      if (finite(row.durationS) && row.durationS > 0) {
        const full = timerAt ? timerAt(hi) - timerAt(lo) : 0;
        const share = timerAt && full > 0 ? (timerAt(b) - timerAt(a)) / full : part;
        next.durationS = round2(row.durationS * share);
      }
      if (finite(row.elevationM)) next.elevationM = round2(row.elevationM * part);
      if (next.durationS > 0 || (next.distanceM != null && next.distanceM > 0)) out.push(next);
    }
  }
  return out;
}

/**
 * Clips pool lengths to the kept parts of the recording, shifting their start times past the removed start and cut.
 * Lengths are timed by the watch's clock, rests at the wall included. A distance axis cuts them by the pool's own
 * distance, each length one pool long; a time axis by `clockAt` (the watch's clock at a fraction of the recording),
 * or by `baseSeconds` for a recording without one.
 */
function trimLengths(rows: NonNullable<ActivityDetailBody["lengths"]>, axis: ActivityTrimAxis, fractions: Fractions, baseSeconds: number | null, clockAt: (fraction: number) => number | null) {
  const swum = rows.filter((l) => l && finite(l.durationS) && l.durationS > 0).map((l) => ({ ...l, startS: finite(l.startS) ? l.startS : 0 }));
  const end = swum.reduce((s, l) => Math.max(s, l.startS + l.durationS), 0);
  if (!swum.length || !(end > 0)) return [];
  const base = baseSeconds != null && baseSeconds > 0 ? baseSeconds : end;
  const secondsAt = (f: number): number => {
    if (f <= 0) return 0;
    if (f >= 1) return Math.max(base, end);
    if (axis === "distance") {
      const at = f * swum.length, k = Math.min(swum.length - 1, Math.floor(at + EPS));
      return swum[k].startS + swum[k].durationS * Math.max(0, at - k);
    }
    return clockAt(f) ?? base * f;
  };
  const out: NonNullable<ActivityDetailBody["lengths"]> = [];
  let offset = 0;
  for (const [fa, fb] of fractions.segments) {
    const a = secondsAt(fa), b = secondsAt(fb);
    if (!(b - a > EPS)) continue;
    for (const l of swum) {
      const from = Math.max(l.startS, a), to = Math.min(l.startS + l.durationS, b);
      if (!(to - from > EPS)) continue;
      const next = { ...l, startS: round2(offset + (from - a)), durationS: round2(to - from) };
      if (finite(l.strokes)) next.strokes = Math.max(0, Math.round(l.strokes * (to - from) / l.durationS));
      if (next.durationS > 0) out.push(next);
    }
    offset += b - a;
  }
  return out;
}

function trimmedAverage(values: readonly (number | null)[] | undefined, dt: readonly number[]): number | null {
  if (!values || !values.length) return null;
  // Trapezoid over each interval, so both ends of the kept recording count.
  let sum = 0, weight = 0;
  let plainSum = 0, plainCount = 0;
  for (const v of values) if (v != null) { plainSum += v; plainCount++; }
  for (let i = 1; i < values.length; i++) {
    const w = Math.max(0, dt[i]);
    if (!(w > 0)) continue;
    const a = values[i - 1], b = values[i];
    if (a != null) { sum += a * w / 2; weight += w / 2; }
    if (b != null) { sum += b * w / 2; weight += w / 2; }
  }
  if (weight > 0) return sum / weight;
  return plainCount ? plainSum / plainCount : null;
}

function maxOf(values: readonly (number | null)[] | undefined): number | null {
  if (!values) return null;
  let max: number | null = null;
  for (const v of values) if (v != null && (max == null || v > max)) max = v;
  return max;
}

function climbOf(x: readonly number[], elevation: readonly (number | null)[] | undefined): number {
  if (!elevation || elevation.length !== x.length) return 0;
  let up = 0;
  for (let i = 1; i < elevation.length; i++) {
    const a = elevation[i - 1], b = elevation[i];
    if (a == null || b == null || !(x[i] > x[i - 1] + EPS)) continue;
    if (b > a) up += b - a;
  }
  return up;
}

function zoneOfRow(zone: { fromBpm?: number | null; toBpm?: number | null }, hr: number): boolean {
  if (finite(zone.fromBpm) && hr < zone.fromBpm) return false;
  if (finite(zone.toBpm) && hr > zone.toBpm) return false;
  return true;
}

function trimZones(
  zones: ActivityDetailBody["zones"], hr: readonly (number | null)[] | undefined, dt: readonly number[], newDuration: number, origDuration: number | null,
): ActivityDetailBody["zones"] {
  if (!Array.isArray(zones)) return undefined;
  const rows = zones.filter((z) => z != null && finite(z.zone) && finite(z.seconds));
  if (!rows.length) return [];
  const usableHr = hr?.some((v) => v != null && v > 0) ? hr : null;
  if (usableHr) {
    const seconds = rows.map(() => 0);
    for (let i = 1; i < usableHr.length; i++) {
      const value = usableHr[i];
      if (value == null || value <= 0) continue;
      const index = rows.findIndex((z) => zoneOfRow(z, value));
      if (index < 0) continue;
      seconds[index] += Math.max(0, dt[i] ?? 0);
    }
    const total = seconds.reduce((s, v) => s + v, 0);
    if (total > 0) return rows.map((z, i) => ({ ...z, seconds: round1((seconds[i] / total) * newDuration) }));
  }
  const ratio = origDuration && origDuration > 0 ? newDuration / origDuration : 1;
  return rows.map((z) => ({ ...z, seconds: round1(z.seconds * ratio) }));
}

function setField(obj: Record<string, unknown>, key: string, value: number | null | undefined): void {
  if (value != null && finite(value)) obj[key] = value;
  else delete obj[key];
}

/**
 * Cuts an activity and its recording down to `trim`. Kept ends are interpolated, the optional middle cut closes the
 * gap (a straight join on the route), and summary figures are worked out again from the kept streams or shared out
 * when the recording has no such stream. Null when there is nothing to trim, the range is invalid or the result
 * would be empty.
 */
export function trimActivity(activity: NativeActivity, detail: ActivityDetailBody | undefined, trim: ActivityTrimRange): TrimmedActivity | null {
  if (!detail) return null;
  const axis = activityTrimAxis(activity, detail);
  if (!axis) return null;
  const fractions = normalizeActivityTrim(trim);
  if (!fractions) return null;

  const originalStreams = parseStreams(detail.streams, activity.durationSeconds);
  const originalRoute = parseRoute(detail.route);
  if (Array.isArray(detail.route) && detail.route.length > 0 && !originalRoute) return null;
  if (!originalStreams && !originalRoute) return null;

  const origDuration = positive(originalStreams?.values.timerS?.at(-1)) ?? positive(activity.durationSeconds);
  const origDistance = positive(activity.distanceMeters);
  const durationRatio = (newDuration: number): number => (origDuration && origDuration > 0 ? newDuration / origDuration : 1);
  const distanceRatio = (newDistance: number | null): number => (origDistance && origDistance > 0 && newDistance != null ? newDistance / origDistance : 1);

  let newDuration: number;
  let newDistance: number | null;
  // How far into the recording the first kept moment is: the trimmed activity starts then.
  let headShare = fractions.segments[0][0];
  /** The same in seconds by the watch's clock, stops included, when the recording carries it. */
  let headClock: number | null = null;
  let trimmedStreams: StreamSet | null = null;
  let nextRoute: [number, number][] | undefined;
  let nextDetail: ActivityDetailBody = detail;
  let fullClimb = 0, keptClimb = 0;

  if (originalStreams) {
    const { x, axis: streamAxis } = originalStreams;
    const x0 = x[0], span = x[x.length - 1] - x0;
    const keptFraction = fractions.segments.reduce((s, [a, b]) => s + (b - a), 0);
    const keptSpan = span * keptFraction;
    if (!(keptSpan > EPS)) return null;

    const timeCurve = timeWeights(originalStreams);
    const timeCum = cumulativeOf(timeCurve);
    const fullTimeWeight = timeCum[timeCum.length - 1];
    if (fullTimeWeight > 0) headShare = cumulativeAt(x, timeCum, x0 + span * headShare) / fullTimeWeight;
    const clockStart = valueAt(originalStreams, "elapsedS", x0), clockHead = valueAt(originalStreams, "elapsedS", x0 + span * fractions.segments[0][0]);
    if (clockStart != null && clockHead != null && clockHead >= clockStart) headClock = clockHead - clockStart;
    let keptTimeWeight = 0;
    for (const [fa, fb] of fractions.segments) {
      keptTimeWeight += weightBetween(x, timeCum, x0 + span * fa, x0 + span * fb);
    }
    if (origDuration != null) {
      if (streamAxis === "time") newDuration = origDuration * keptSpan / span;
      else if (fullTimeWeight > 0) newDuration = origDuration * keptTimeWeight / fullTimeWeight;
      else newDuration = origDuration * keptFraction;
    } else {
      newDuration = streamAxis === "time" ? keptSpan : fullTimeWeight > 0 ? keptTimeWeight : keptSpan;
    }
    if (!(newDuration > 0)) return null;

    if (streamAxis === "distance") {
      newDistance = origDistance != null ? origDistance * keptSpan / span : keptSpan;
    } else {
      const distCurve = distanceWeights(x, originalStreams.values.speedMps);
      const distCum = cumulativeOf(distCurve);
      const fullDist = distCum[distCum.length - 1];
      let keptDist = 0;
      for (const [fa, fb] of fractions.segments) keptDist += weightBetween(x, distCum, x0 + span * fa, x0 + span * fb);
      if (fullDist > 0 && keptDist > 0) newDistance = origDistance != null ? origDistance * keptDist / fullDist : keptDist;
      else newDistance = origDistance != null ? origDistance * keptSpan / span : null;
    }
    if (newDistance != null && !(newDistance > 0)) return null;

    trimmedStreams = trimStreams(originalStreams, fractions);
    if (!trimmedStreams) return null;

    fullClimb = climbOf(x, originalStreams.values.elevationM);
    keptClimb = climbOf(trimmedStreams.x, trimmedStreams.values.elevationM);
    if (originalRoute) {
      const trimmed = trimRoute(originalRoute, fractions, streamAxis, originalStreams);
      if (!trimmed) return null;
      nextRoute = trimmed;
    }
  } else if (originalRoute) {
    const keptFraction = fractions.segments.reduce((s, [a, b]) => s + (b - a), 0);
    if (!(keptFraction > 0)) return null;
    newDuration = origDuration != null ? origDuration * keptFraction : 0;
    if (!(newDuration > 0)) return null;
    newDistance = origDistance != null ? origDistance * keptFraction : originalRoute.total * keptFraction;
    if (!(newDistance > 0)) return null;
    const trimmed = trimRoute(originalRoute, fractions, "distance", null);
    if (!trimmed) return null;
    nextRoute = trimmed;
  } else return null;

  const nextActivity: Record<string, unknown> = { ...activity };
  const set = (key: string, value: number | null | undefined) => setField(nextActivity, key, value);

  if (trimmedStreams && originalStreams) {
    const { x } = originalStreams;
    const clockAt = (fraction: number) => valueAt(originalStreams, "elapsedS", x[0] + (x[x.length - 1] - x[0]) * fraction);
    const timerAt = originalStreams.values.timerS
      ? (fraction: number) => valueAt(originalStreams, "timerS", x[0] + (x[x.length - 1] - x[0]) * fraction)!
      : undefined;
    const values = trimmedStreams.values;
    const rawWeights = timeWeights(trimmedStreams);
    const rawTotal = rawWeights.reduce((s, v) => s + v, 0);
    const intervals = Math.max(1, trimmedStreams.x.length - 1);
    const dt = rawWeights.map((w) => (rawTotal > 0 ? (w / rawTotal) * newDuration : newDuration / intervals));
    if (!(rawTotal > 0)) dt.fill(newDuration / intervals, 1);

    const avgHr = trimmedAverage(values.hr, dt);
    const maxHr = maxOf(values.hr);
    const avgCadence = trimmedAverage(values.cadence, dt);
    const avgPower = trimmedAverage(values.powerW, dt);
    set("averageHR", avgHr != null ? Math.round(avgHr) : activity.averageHR);
    set("maxHR", maxHr != null ? Math.round(maxHr) : activity.maxHR);
    if (avgCadence != null) set("averageCadence", roundLike(activity.averageCadence, avgCadence));
    else set("averageCadence", activity.averageCadence);
    if (avgPower != null) set("averagePower", roundLike(activity.averagePower, avgPower));
    else set("averagePower", activity.averagePower);

    if (finite(activity.elevationGain) && activity.elevationGain > 0 && fullClimb > 0) {
      const gain = activity.elevationGain * keptClimb / fullClimb;
      set("elevationGain", gain >= 1 ? roundLike(activity.elevationGain, gain) : undefined);
    } else if (finite(activity.elevationGain) && activity.elevationGain > 0) {
      const gain = activity.elevationGain * distanceRatio(newDistance);
      set("elevationGain", gain >= 1 ? roundLike(activity.elevationGain, gain) : undefined);
    } else if (keptClimb >= 1) {
      set("elevationGain", Math.round(keptClimb));
    } else set("elevationGain", undefined);

    if (finite(activity.calories) && activity.calories > 0) {
      const calories = activity.calories * durationRatio(newDuration);
      set("calories", roundLike(activity.calories, calories));
    } else set("calories", activity.calories);
    if (finite(activity.trainingLoad)) {
      set("trainingLoad", roundLike(activity.trainingLoad, activity.trainingLoad * durationRatio(newDuration)));
    } else set("trainingLoad", activity.trainingLoad);

    nextDetail = {
      ...detail,
      streams: streamsBody(trimmedStreams),
      ...(Array.isArray(detail.zones) ? { zones: trimZones(detail.zones, values.hr, dt, newDuration, origDuration) } : {}),
      ...(Array.isArray(detail.laps) ? { laps: trimLaps(detail.laps, axis, fractions, timerAt) } : {}),
      ...(Array.isArray(detail.steps) ? { steps: trimLaps(detail.steps, axis, fractions, timerAt) } : {}),
      ...(Array.isArray(detail.lengths) ? { lengths: trimLengths(detail.lengths, axis, fractions, origDuration, clockAt) } : {}),
      ...(nextRoute ? { route: nextRoute } : {}),
    };
  } else {
    // A route with no streams: summary figures follow the kept share of the route.
    if (finite(activity.elevationGain) && activity.elevationGain > 0) {
      const gain = activity.elevationGain * distanceRatio(newDistance);
      set("elevationGain", gain >= 1 ? roundLike(activity.elevationGain, gain) : undefined);
    } else set("elevationGain", activity.elevationGain);
    if (finite(activity.calories) && activity.calories > 0) {
      set("calories", roundLike(activity.calories, activity.calories * durationRatio(newDuration)));
    } else set("calories", activity.calories);
    if (finite(activity.trainingLoad)) {
      set("trainingLoad", roundLike(activity.trainingLoad, activity.trainingLoad * durationRatio(newDuration)));
    } else set("trainingLoad", activity.trainingLoad);
    set("averageCadence", activity.averageCadence);
    set("averagePower", activity.averagePower);
    nextDetail = {
      ...detail,
      ...(nextRoute ? { route: nextRoute } : {}),
      ...(Array.isArray(detail.zones) ? { zones: trimZones(detail.zones, undefined, [], newDuration, origDuration) } : {}),
      ...(Array.isArray(detail.laps) ? { laps: trimLaps(detail.laps, axis, fractions) } : {}),
      ...(Array.isArray(detail.steps) ? { steps: trimLaps(detail.steps, axis, fractions) } : {}),
      ...(Array.isArray(detail.lengths) ? { lengths: trimLengths(detail.lengths, axis, fractions, origDuration, () => null) } : {}),
    };
  }

  set("distanceMeters", newDistance != null ? roundLike(activity.distanceMeters, newDistance) : activity.distanceMeters);
  set("durationSeconds", round2(newDuration));
  const head = headClock ?? (origDuration != null ? origDuration * headShare : null);
  if (finite(activity.start) && head != null) set("start", activity.start + Math.round(head));

  return { activity: nextActivity as unknown as NativeActivity, detail: nextDetail, axis };
}

/** A stored trim's body, checked; null when it isn't one. */
export function readTrim(body: unknown): ActivityTrimBody | null {
  const b = body as Partial<ActivityTrimBody> | null | undefined;
  if (!b || (b.axis !== "distance" && b.axis !== "time")) return null;
  const range = normalizeActivityTrim(b as ActivityTrimRange);
  return range ? { axis: b.axis, from: range.from, to: range.to, ...(range.cut ? { cut: range.cut } : {}) } : null;
}

/** Where a trim falls on this recording, which can be measured the other way after two copies of a workout merge. */
function rangeOn(streams: StreamSet | null, trim: ActivityTrimBody): ActivityTrimRange {
  if (!streams || streams.axis === trim.axis) return trim;
  const { x, values, axis } = streams;
  const covered = cumulativeOf(axis === "distance" ? timeWeights(streams) : distanceWeights(x, values.speedMps));
  const total = covered[covered.length - 1], span = x[x.length - 1] - x[0];
  if (!(total > 0)) return trim;
  const place = (f: number): number => {
    if (f <= 0 || f >= 1) return clamp01(f);
    const i = Math.max(1, lowerBound(covered, total * f));
    const gap = covered[i] - covered[i - 1];
    const at = x[i - 1] + (gap > 0 ? (total * f - covered[i - 1]) / gap : 0) * (x[i] - x[i - 1]);
    return clamp01((at - x[0]) / span);
  };
  return { from: place(trim.from), to: place(trim.to), ...(trim.cut ? { cut: { from: place(trim.cut.from), to: place(trim.cut.to) } } : {}) };
}

export interface ShownActivity {
  activity: NativeActivity;
  detail: ActivityDetailBody;
  /** Its own number for this recording and trim together, so caches keyed by an item's version see a trim change. */
  version: number;
}

/** The recording behind each trimmed activity handed out. */
const recordings = new WeakMap<object, NativeActivity>();

/** The activity as it was recorded, when `activity` is one a trim was laid over; null when it's untrimmed. */
export const recordingOf = (activity: object): NativeActivity | null => recordings.get(activity) ?? null;

const shown = new WeakMap<object, { activity: NativeActivity; detail: ActivityDetailBody; out: ShownActivity | null }>();
let stamp = 0;

// A phone summary can contain elapsed time. Apply the FIT timer to all readers without changing
// either synced item. Keep the same version while the same immutable pair of items is visible.
type TimedSummary = { body: NativeActivity; version: number };
const timed = new WeakMap<NativeActivity, { detail: ActivityDetailBody; out: TimedSummary | null }>();

export function timerSummary(activity: NativeActivity, detail: ActivityDetailBody | undefined): TimedSummary | null {
  const streams = detail?.streams;
  if (!detail || streams?.axis !== "distance" || !Array.isArray(streams.timerS) || !Array.isArray(streams.x)) return null;
  const cached = timed.get(activity);
  if (cached?.detail === detail) return cached.out;
  const seconds = sampleTimer(streams, streams.x.length)?.at(-1);
  const out = seconds != null && seconds !== activity.durationSeconds
    ? { body: { ...activity, durationSeconds: seconds }, version: -(++stamp) } : null;
  timed.set(activity, { detail, out });
  return out;
}

/** The recording with a stored trim laid over it; null when there's nothing to lay over (it then shows whole). */
export function withTrim(activity: NativeActivity, detail: ActivityDetailBody | undefined, body: unknown): ShownActivity | null {
  if (!detail || typeof body !== "object" || body === null) return null;
  const had = shown.get(body);
  if (had && had.activity === activity && had.detail === detail) return had.out;
  const trim = readTrim(body);
  const made = trim ? trimActivity(activity, detail, rangeOn(parseStreams(detail.streams, activity.durationSeconds), trim)) : null;
  // Below every version the store gives out.
  const out = made ? { activity: made.activity, detail: made.detail, version: -(++stamp) } : null;
  if (out) recordings.set(out.activity, activity);
  shown.set(body, { activity, detail, out });
  return out;
}

/** Store rows as the athlete sees them, with workout time and any trim applied. */
export function trimmedRows<R extends { collection: string; id: string; version?: number; body?: unknown }>(rows: readonly R[]): R[] {
  const trims = new Map(rows.filter((r) => r.collection === "activity.trim").map((r) => [r.id, r.body]));
  const activities = new Map<string, NativeActivity>(), details = new Map<string, ActivityDetailBody>();
  for (const r of rows) {
    if (!r.body || typeof r.body !== "object") continue;
    if (r.collection === "activity") activities.set(r.id, r.body as NativeActivity);
    if (r.collection === "activity.detail") details.set(r.id, r.body as ActivityDetailBody);
  }
  return rows.filter((r) => r.collection !== "activity.trim").map((r) => {
    if (r.collection !== "activity" && r.collection !== "activity.detail") return r;
    const activity = activities.get(r.id), detail = details.get(r.id);
    if (!activity || !detail) return r;
    const trim = withTrim(activity, detail, trims.get(r.id));
    const view = trim ? { body: r.collection === "activity" ? trim.activity : trim.detail, version: trim.version }
      : r.collection === "activity" ? timerSummary(activity, detail) : null;
    return view ? { ...r, body: view.body, ...(r.version === undefined ? {} : { version: view.version }) } : r;
  });
}
