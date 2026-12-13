// Whether two GPS routes are the same way round the same ground. Pure: `[latitude, longitude]` pairs in, a share or a
// yes/no out. Coach's list_similar_activities and Compare's picker both go by it.

export type LatLon = readonly [number, number];

/** Metres between two points; flat-earth is plenty at route scale. */
export function metresBetween(a: LatLon, b: LatLon): number {
  const lat = ((b[0] - a[0]) * Math.PI) / 180, lon = (((b[1] - a[1]) * Math.PI) / 180) * Math.cos((((a[0] + b[0]) / 2) * Math.PI) / 180);
  return 6_371_000 * Math.hypot(lat, lon);
}

const sample = (pts: readonly LatLon[], k: number): readonly LatLon[] => (pts.length <= k ? pts : Array.from({ length: k }, (_, i) => pts[Math.round((i * (pts.length - 1)) / (k - 1))]));

/** Within this of the other route, a point is on it. */
const NEAR_M = 150;

/** Points laid flat in metres around `origin`: x east, y north, side by side in one array. */
function flat(pts: readonly LatLon[], origin: LatLon): Float64Array {
  const ky = (Math.PI / 180) * 6_371_000, kx = ky * Math.cos((origin[0] * Math.PI) / 180);
  const out = new Float64Array(pts.length * 2);
  pts.forEach(([lat, lon], i) => { out[2 * i] = (lon - origin[1]) * kx; out[2 * i + 1] = (lat - origin[0]) * ky; });
  return out;
}

/** The share of `from`'s points within 150 m of `to`; stops early, at 0, once `need` can no longer be reached. */
function shareNear(from: Float64Array, to: Float64Array, need = 0): number {
  const n = from.length / 2, m = to.length / 2, r2 = NEAR_M * NEAR_M;
  let hit = 0;
  for (let i = 0; i < n; i++) {
    const x = from[2 * i], y = from[2 * i + 1];
    for (let j = 0; j < m; j++) {
      const dx = x - to[2 * j], dy = y - to[2 * j + 1];
      if (dx * dx + dy * dy < r2) { hit++; break; }
    }
    if ((hit + n - 1 - i) / n < need) return 0;
  }
  return hit / n;
}

/** A route made ready to be matched against many: sampled and laid flat once. */
interface Prepared { origin: LatLon; few: Float64Array; many: Float64Array }
const prepare = (pts: readonly LatLon[], origin: LatLon): Prepared => ({ origin, few: flat(sample(pts, 24), origin), many: flat(sample(pts, 300), origin) });

/** How much two routes share: the smaller of each one's share of points within 150 m of the other. 0 to 1. */
export function routeOverlap(a: readonly LatLon[], b: readonly LatLon[]): number {
  return overlapWith(a)(b);
}

export function overlapWith(a: readonly LatLon[]): (b: readonly LatLon[]) => number {
  const pa = a.length ? prepare(a, a[0]) : null;
  return (b) => {
    if (!pa || !b.length) return 0;
    const pb = prepare(b, pa.origin);
    return Math.min(shareNear(pa.few, pb.many), shareNear(pb.few, pa.many));
  };
}

/** A route as far as matching needs it. */
export interface RouteSig { distanceM: number; points: readonly LatLon[] }

/** How close the starts and the ends must be, and how near the distances. */
export const SAME_START_M = 250;
export const SAME_DISTANCE = 0.05;
export const SAME_SHARED = 0.8;

/**
 * A test for the same route as `mine`: starts and ends within 250 m of each other, distances within 5%, and at least
 * 80% of each route within 150 m of the other. The cheap checks go first, and `mine` is laid out once, so a long
 * history sorts quickly.
 */
export function routeMatcher(mine: RouteSig): (theirs: RouteSig) => boolean {
  const ok = mine.points.length >= 2 && mine.distanceM > 0;
  const me = ok ? prepare(mine.points, mine.points[0]) : null;
  return (theirs) => {
    if (!me || theirs.points.length < 2 || !(theirs.distanceM > 0)) return false;
    if (Math.abs(mine.distanceM - theirs.distanceM) / Math.max(mine.distanceM, theirs.distanceM) > SAME_DISTANCE) return false;
    if (metresBetween(mine.points[0], theirs.points[0]) > SAME_START_M) return false;
    if (metresBetween(mine.points[mine.points.length - 1], theirs.points[theirs.points.length - 1]) > SAME_START_M) return false;
    const them = prepare(theirs.points, me.origin);
    return shareNear(me.few, them.many, SAME_SHARED) >= SAME_SHARED && shareNear(them.few, me.many, SAME_SHARED) >= SAME_SHARED;
  };
}

/** The same route, for one pair (see `routeMatcher`). */
export const sameRoute = (a: RouteSig, b: RouteSig): boolean => routeMatcher(a)(b);

/** Distances within `share` of the larger one: a 10 km run and a 9.2 km run are similar at 10%. */
export const similarDistance = (a: number | null | undefined, b: number | null | undefined, share = 0.1): boolean =>
  a != null && b != null && a > 0 && b > 0 && Math.abs(a - b) / Math.max(a, b) <= share;
