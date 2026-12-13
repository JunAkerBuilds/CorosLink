// Route Studio's sums: joining drawn legs, the elevation profile, estimated time and the makeup line. Pure.
import type { RouteGeometry, RouteMakeup, RouteSport, TrackPoint } from "../../../maps/types";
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
 * A point moved: its two legs (`before` ends at it, `after` starts at it) become this move's own placeholders at
 * once, so an answer still coming for the legs they replace (an earlier drag, the point's first leg) is dropped.
 */
export function withMovedLegs(legs: readonly RouteGeometry[], index: number, before: RouteGeometry | null, after: RouteGeometry | null): RouteGeometry[] {
  return legs.map((x, j) => (before && j === index - 1 ? before : after && j === index ? after : x));
}

/** The router's answers, each replacing only its own placeholder: one moved, undone or replaced meanwhile keeps the newer line. */
export function withAnswers(legs: readonly RouteGeometry[], answers: readonly (readonly [placeholder: RouteGeometry | null, routed: RouteGeometry | null])[]): RouteGeometry[] {
  return legs.map((x) => answers.find(([placeholder, routed]) => placeholder === x && routed)?.[1] ?? x);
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
