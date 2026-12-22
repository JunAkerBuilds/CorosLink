// Route Studio's sums: joining drawn legs, the elevation profile, estimated time and the makeup line. Pure.
import type { LatLon, RouteGeometry, RouteMakeup, RouteSport, TrackPoint } from "../../../maps/types";
import { msg, t, tx } from "@/lib/i18n";
import { paceIn, paceUnitLabel, speedIn, speedUnit } from "@/lib/units";
import { haversine } from "./sketchShapes";

/** Legs end where the next starts: joined without repeating that point. */
export function joinLegs(legs: readonly RouteGeometry[]): RouteGeometry | null {
  if (!legs.length) return null;
  const points: TrackPoint[] = [];
  let distanceM = 0, ascentM = 0, descentM = 0;
  const ways = new Map<string, number>(), surfaces = new Map<string, number>();
  let busy = 0, retraced = 0, haveMakeup = false;
  for (const leg of legs) {
    points.push(...(points.length ? leg.points.slice(1) : leg.points));
    distanceM += leg.distanceM; ascentM += leg.ascentM; descentM += leg.descentM;
    if (leg.makeup) {
      haveMakeup = true;
      for (const w of leg.makeup.ways) ways.set(w.kind, (ways.get(w.kind) ?? 0) + w.meters);
      for (const s of leg.makeup.surfaces) surfaces.set(s.kind, (surfaces.get(s.kind) ?? 0) + s.meters);
      busy += leg.makeup.busyMeters; retraced += leg.makeup.retracedMeters;
    }
  }
  const makeup: RouteMakeup | undefined = haveMakeup ? {
    ways: [...ways].map(([kind, meters]) => ({ kind: kind as RouteMakeup["ways"][number]["kind"], meters })),
    surfaces: [...surfaces].map(([kind, meters]) => ({ kind: kind as RouteMakeup["surfaces"][number]["kind"], meters })),
    busyMeters: busy, retracedMeters: retraced,
  } : undefined;
  return { points, distanceM, ascentM, descentM, makeup };
}

/** Portion of a route to keep, in fractions of its length (0–1), with an optional middle section to cut out. */
export interface RouteTrim {
  from: number;
  to: number;
  cut?: { from: number; to: number };
}

const clamp01 = (v: number) => (Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0);

/** Point at distance `d` along the line, interpolating an end between its two points (and height when both have one). */
function pointAlong(points: readonly TrackPoint[], at: readonly number[], d: number): TrackPoint {
  const total = at[at.length - 1];
  if (d <= 0) return [...points[0]] as TrackPoint;
  if (d >= total) return [...points[points.length - 1]] as TrackPoint;
  let lo = 0, hi = at.length - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >>> 1;
    if (at[mid] <= d) lo = mid; else hi = mid;
  }
  const span = at[hi] - at[lo], t = span > 0 ? (d - at[lo]) / span : 0;
  const a = points[lo], b = points[hi];
  const lat = a[0] + (b[0] - a[0]) * t, lon = a[1] + (b[1] - a[1]) * t;
  const ea = a[2], eb = b[2];
  return typeof ea === "number" && typeof eb === "number" && Number.isFinite(ea) && Number.isFinite(eb)
    ? [lat, lon, ea + (eb - ea) * t] : [lat, lon];
}

/** The line from distance `from` to `to`, keeping the original points inside and interpolating the two ends. */
function sliceLine(points: readonly TrackPoint[], at: readonly number[], from: number, to: number): TrackPoint[] {
  if (!(to > from)) return [pointAlong(points, at, from)];
  const out: TrackPoint[] = [pointAlong(points, at, from)];
  for (let i = 0; i < points.length; i++) {
    if (at[i] > from + 1e-6 && at[i] < to - 1e-6) out.push([...points[i]] as TrackPoint);
  }
  out.push(pointAlong(points, at, to));
  return out;
}

function lineLength(points: readonly TrackPoint[]): number {
  let sum = 0;
  for (let i = 1; i < points.length; i++) sum += haversine(points[i - 1] as [number, number], points[i] as [number, number]);
  return sum;
}

/**
 * Cuts a route down to the stretch from `trim.from` to `trim.to`, optionally cutting one middle section out and
 * joining its two sides with a straight bridge. New ends are interpolated, untouched points stay exact, distance and
 * climb are measured again, and makeup is dropped because way types belong to the original line.
 */
export function trimRoute(route: RouteGeometry, trim: RouteTrim): RouteGeometry | null {
  const line = route.points;
  if (line.length < 2) return null;
  const from = clamp01(trim.from), to = clamp01(trim.to);
  if (!(to > from)) return null;
  const at = [0];
  for (let i = 1; i < line.length; i++) at.push(at[i - 1] + haversine(line[i - 1] as [number, number], line[i] as [number, number]));
  const total = at[at.length - 1];
  if (!(total > 0)) return null;
  const a = total * from, b = total * to;
  let points = sliceLine(line, at, a, b);
  if (trim.cut) {
    const c1 = total * clamp01(trim.cut.from), c2 = total * clamp01(trim.cut.to);
    if (c2 > c1 && c1 >= a && c2 <= b) {
      // A cut that starts or ends where the route does leaves nothing on that side to join.
      points = [...(c1 > a ? sliceLine(line, at, a, c1) : []), ...(b > c2 ? sliceLine(line, at, c2, b) : [])];
    }
  }
  // An exact point on a cut can appear twice at the join: keep each point once.
  const unique: TrackPoint[] = [];
  for (const p of points) {
    const last = unique[unique.length - 1];
    if (!last || last[0] !== p[0] || last[1] !== p[1] || last[2] !== p[2]) unique.push(p);
  }
  points = unique;
  const distanceM = lineLength(points);
  if (points.length < 2 || !(distanceM > 0)) return null;
  const elevated = points.filter((p) => typeof p[2] === "number" && Number.isFinite(p[2])).length >= 2;
  // Without heights on the kept line, a trimmed end keeps its share of the original climb; a cut doesn't know what it removed.
  const share = Math.min(1, distanceM / total);
  return {
    points,
    distanceM: Math.round(distanceM),
    ascentM: elevated ? climbs(points, 1) : route.ascentM * share,
    descentM: elevated ? climbs(points, -1) : route.descentM * share,
  };
}

/**
 * A drawn route's legs trimmed as `trimRoute` trims its line, keeping the points still on it, so the trimmed route can
 * be edited on: each kept stretch stays a leg between its own two points, and a cut's straight bridge is one too.
 */
export function trimLegs(legs: readonly RouteGeometry[], trim: RouteTrim): { points: [number, number][]; legs: RouteGeometry[] } | null {
  const lengths = legs.map((l) => lineLength(l.points)), total = lengths.reduce((a, b) => a + b, 0);
  const from = clamp01(trim.from), to = clamp01(trim.to);
  if (!(total > 0) || !(to > from)) return null;
  const cut = trim.cut && trim.cut.to > trim.cut.from && trim.cut.from >= from && trim.cut.to <= to ? trim.cut : null;
  const out: RouteGeometry[] = [];
  const spot = (p: TrackPoint): [number, number] => [p[0], p[1]];
  for (const [a, b] of cut ? [[from, cut.from], [cut.to, to]] : [[from, to]]) {
    let begun = false, run = 0;
    for (let i = 0; i < legs.length; i++) {
      const start = run, length = lengths[i];
      run += length;
      const lo = Math.max(a * total, start), hi = Math.min(b * total, run);
      // A sliver under a decimetre is a point the trim ends on, not a leg.
      const kept = hi - lo > 0.1 ? trimRoute(legs[i], { from: (lo - start) / length, to: (hi - start) / length }) : null;
      if (!kept) continue;
      const end = out.at(-1)?.points.at(-1);
      if (end && !begun) out.push(straightLeg(spot(end), spot(kept.points[0])));
      begun = true;
      out.push(kept);
    }
  }
  return out.length ? { points: [spot(out[0].points[0]), ...out.map((l) => spot(l.points.at(-1)!))], legs: out } : null;
}

/**
 * A saved line cut back into its legs, one between each pair of waypoints, so a point can be moved without asking the
 * router for the whole route again. Each waypoint takes the nearest point of the line, in order along it. The saved
 * climb and descent are shared out by where the line's own heights climb and fall (by length when it has none), so a
 * leg that is moved or replaced takes away its own climb, not a slice of the whole route's; distance and makeup are
 * shared by length. The legs still add up to the route as it was saved.
 */
export function splitLegs(route: RouteGeometry, waypoints: readonly (readonly [number, number])[]): RouteGeometry[] {
  const line = route.points, last = line.length - 1, count = waypoints.length - 1;
  if (count < 2 || last < 1) return [route];
  const cuts = [0];
  for (let k = 1; k < count; k++) {
    const lo = Math.min(cuts[k - 1] + 1, last), hi = Math.max(lo, last - (count - k));
    const far = line.slice(lo, hi + 1).map((p) => haversine(waypoints[k] as [number, number], p as [number, number]));
    // A route that passes the same place twice: the first pass is this waypoint's, the later one a later waypoint's.
    const nearest = far.reduce((a, d) => Math.min(a, d), Infinity);
    cuts.push(lo + far.findIndex((d) => d <= nearest + 5));
  }
  cuts.push(last);
  const cut = cuts.slice(1).map((end, k) => line.slice(cuts[k], Math.max(end, cuts[k]) + 1));
  const lengths = cut.map((points) => points.reduce((a, p, i) => a + (i ? haversine(points[i - 1] as [number, number], p as [number, number]) : 0), 0));
  const total = lengths.reduce((a, b) => a + b, 0);
  const byLength = lengths.map((l) => (total > 0 ? l / total : 1 / cut.length));
  const ups = cut.map((points) => climbs(points, 1)), downs = cut.map((points) => climbs(points, -1));
  const up = sharesOf(ups, byLength), down = sharesOf(downs, byLength);
  return cut.map((points, k) => {
    const share = byLength[k];
    return {
      points: points.length > 1 ? points : [points[0], points[0]],
      distanceM: route.distanceM * share, ascentM: route.ascentM * up[k], descentM: route.descentM * down[k],
      makeup: route.makeup && {
        ways: route.makeup.ways.map((w) => ({ ...w, meters: w.meters * share })),
        surfaces: route.makeup.surfaces.map((x) => ({ ...x, meters: x.meters * share })),
        busyMeters: route.makeup.busyMeters * share, retracedMeters: route.makeup.retracedMeters * share,
      },
    };
  });
}

/** Metres climbed (`sign` 1) or descended (-1) along points from their heights; 0 where they have none. */
function climbs(points: readonly TrackPoint[], sign: 1 | -1): number {
  let sum = 0, last: number | undefined;
  for (const p of points) {
    const h = p[2];
    if (h == null || !Number.isFinite(h)) continue;
    if (last !== undefined) sum += Math.max(0, sign * (h - last));
    last = h;
  }
  return sum;
}

/** Each part's share of `amounts`' total; `fallback`'s shares when there is nothing to share by. */
function sharesOf(amounts: readonly number[], fallback: readonly number[]): number[] {
  const total = amounts.reduce((a, b) => a + b, 0);
  return total > 0 ? amounts.map((a) => a / total) : [...fallback];
}

/**
 * The legs a changed list of points keeps: each pair of points that already had a leg keeps that very leg (so its line
 * doesn't change and nothing is asked again), and null marks a pair that needs one. Each leg is used once.
 */
export function keptLegs(points: readonly LatLon[], legs: readonly RouteGeometry[], next: readonly LatLon[]): (RouteGeometry | null)[] {
  const same = (a: LatLon | undefined, b: LatLon) => a !== undefined && a[0] === b[0] && a[1] === b[1];
  const used = new Set<number>();
  return next.slice(1).map((to, k) => {
    const j = legs.findIndex((_, i) => !used.has(i) && same(points[i], next[k]) && same(points[i + 1], to));
    if (j < 0) return null;
    used.add(j);
    return legs[j];
  });
}

/** The same leg the other way: its line reversed, climb and descent swapped. */
export function flippedLeg(leg: RouteGeometry): RouteGeometry {
  return { ...leg, points: leg.points.slice().reverse(), ascentM: leg.descentM, descentM: leg.ascentM };
}

/** Most points OpenRouteService takes in one request. */
export const MAX_ROUTED_POINTS = 50;

/**
 * Which legs to ask the router for, as [first, end) runs of missing legs. One or two are asked for on their own; a
 * longer run goes as one request through its points, since the routing services allow only 30 to 40 requests a minute.
 */
export function missingRuns(kept: readonly (RouteGeometry | null)[]): [number, number][] {
  const runs: [number, number][] = [];
  for (let i = 0; i < kept.length; i++) {
    if (kept[i]) continue;
    let end = i;
    while (end < kept.length && !kept[end]) end++;
    if (end - i <= 2) for (let k = i; k < end; k++) runs.push([k, k + 1]);
    else for (let k = i; k < end; k += MAX_ROUTED_POINTS - 1) runs.push([k, Math.min(end, k + MAX_ROUTED_POINTS - 1)]);
    i = end;
  }
  return runs;
}

/** The router's answers, each replacing only its own placeholder: one moved, undone or replaced meanwhile keeps the newer line. */
export function withAnswers(legs: readonly RouteGeometry[], answers: readonly (readonly [placeholder: RouteGeometry | null, routed: RouteGeometry | null])[]): RouteGeometry[] {
  const next = legs.map((x) => answers.find(([placeholder, routed]) => placeholder === x && routed)?.[1] ?? x);
  // The same legs when no answer was theirs: Route Studio knows a saved drawing by them (`routeOnShow`).
  return next.some((leg, i) => leg !== legs[i]) ? next : legs as RouteGeometry[];
}

/**
 * The route the actions (Save, Sync, Export, Share, Trim) work on. In Draw the drawn line is the route: one picked in
 * another mode, or the drawing as it was saved before an Undo, isn't it.
 */
export function routeOnShow<R extends { legs?: readonly RouteGeometry[] }>(drawing: boolean, picked: R | null, legs: readonly RouteGeometry[]): R | null {
  return drawing && picked?.legs !== legs ? null : picked;
}

/** A straight leg (Freehand), without heights. */
export function straightLeg(from: [number, number], to: [number, number]): RouteGeometry {
  return { points: [from, to], distanceM: haversine(from, to), ascentM: 0, descentM: 0 };
}

export interface Profile { indices: number[]; d: number[]; e: number[]; min: number; max: number; total: number }
/** Distance (m) and height (m) along the route, for the points that have a height. Null without heights. */
export function profile(points: readonly TrackPoint[]): Profile | null {
  const indices: number[] = [], d: number[] = [], e: number[] = [];
  let run = 0;
  for (let i = 0; i < points.length; i++) {
    if (i) run += haversine(points[i - 1] as [number, number], points[i] as [number, number]);
    const h = points[i][2];
    if (h != null && Number.isFinite(h)) { indices.push(i); d.push(run); e.push(h); }
  }
  if (e.length < 2 || run <= 0) return null;
  return { indices, d, e, min: Math.min(...e), max: Math.max(...e), total: run };
}

/** Nearest elevation sample in the profile's cumulative distance array. */
export function pointAt(distances: readonly number[], meters: number): number {
  let lo = 0, hi = distances.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (distances[mid] < meters) lo = mid + 1;
    else hi = mid;
  }
  return lo > 0 && meters - distances[lo - 1] < distances[lo] - meters ? lo - 1 : lo;
}

/** Flat pace (s/km) and extra seconds per metre climbed, per sport. */
const PACE: Record<RouteSport, { flat: number; climb: number; speed: boolean }> = {
  run: { flat: 360, climb: 3, speed: false },
  walk: { flat: 660, climb: 6, speed: false },
  hike: { flat: 780, climb: 6, speed: false },
  road: { flat: 144, climb: 1.2, speed: true },
  mtb: { flat: 240, climb: 2, speed: true },
};
export function estimate(sport: RouteSport, distanceM: number, ascentM: number) {
  const p = PACE[sport];
  const seconds = (distanceM / 1000) * p.flat + ascentM * p.climb;
  const perKm = distanceM > 0 ? seconds / (distanceM / 1000) : 0, per = Math.round(paceIn(perKm));
  return {
    seconds,
    time: clock(seconds),
    speed: p.speed,
    pace: p.speed ? `${speedIn(3600 / Math.max(perKm, 1)).toFixed(1)}` : `${Math.floor(per / 60)}:${String(per % 60).padStart(2, "0")}`,
    paceUnit: p.speed ? ` ${speedUnit()}` : ` ${paceUnitLabel()}`,
  };
}
export const clock = (s: number) => {
  const minutes = Math.round(s / 60), h = Math.floor(minutes / 60), m = minutes % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}` : `${m} min`;
};

export function shares(makeup: RouteMakeup | undefined) {
  if (!makeup) return null;
  const total = makeup.ways.reduce((a, w) => a + w.meters, 0) || 1;
  const surfTotal = makeup.surfaces.reduce((a, s) => a + s.meters, 0) || 1;
  const busy = makeup.ways.find((w) => w.kind === "busy")?.meters ?? 0;
  const paved = makeup.surfaces.find((s) => s.kind === "paved")?.meters ?? 0;
  const unpaved = makeup.surfaces.filter((s) => s.kind === "gravel" || s.kind === "dirt").reduce((a, s) => a + s.meters, 0);
  return { carFree: 1 - busy / total, paved: paved / surfTotal, unpaved: unpaved / surfTotal, total, surfTotal };
}

export function terrain(makeup: RouteMakeup | undefined): string {
  const s = shares(makeup);
  if (!s) return "–";
  if (s.paved >= 0.8) return t("Paved");
  if (s.unpaved >= 0.6) return t("Trail");
  return tx("surface", "Mixed");
}

export const WAY_LABEL: Record<RouteMakeup["ways"][number]["kind"], string> = {
  path: msg("Path & trail"), cycleway: msg("Cycleway"), sidewalk: msg("Sidewalk"), quiet: msg("Quiet street"), busy: msg("Busy road"), other: msg("Steps & other"),
};
export const SURFACE_LABEL: Record<RouteMakeup["surfaces"][number]["kind"], string> = {
  paved: msg("Paved"), gravel: msg("Gravel"), dirt: msg("Dirt & grass"), unknown: msg("Unknown"),
};
