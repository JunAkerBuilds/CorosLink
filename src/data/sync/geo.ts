// Shared by the screens that draw a route or name a sport from synced activities.
import type { NativeSport } from "./native";
import { msg } from "@/lib/i18n";

/** The phone's own English name for each sport family (TrainingInsights.Sport.title). */
export const SPORT_TITLE: Record<NativeSport, string> = {
  run: msg("Run"), indoorRun: msg("Indoor run"), trailRun: msg("Trail run"), track: msg("Track run"), walk: msg("Walk"), hike: msg("Hike"), bike: msg("Ride"), indoorBike: msg("Indoor ride"),
  poolSwim: msg("Pool swim"), openWater: msg("Open water"), strength: msg("Strength"), cardio: msg("Cardio"), ski: msg("Ski"), row: msg("Row"), multisport: msg("Multisport"), other: msg("Workout"),
};

export interface ProjectedPoint { x: number; y: number; /** Metres covered on reaching the point. */ d: number; /** Where the point is on Earth, for the real map. */ lat: number; lon: number }

const EARTH_M = 6_371_000;
const rad = (deg: number) => (deg * Math.PI) / 180;

export interface RouteBounds { minLat: number; maxLat: number; minLon: number; maxLon: number }

/** The latitude/longitude box a route covers, for projecting several lines into one frame. */
export function routeBounds(route: readonly (readonly [number, number] | readonly number[])[]): RouteBounds | null {
  let minLat = Infinity, maxLat = -Infinity, minLon = Infinity, maxLon = -Infinity, found = false;
  for (const p of route) {
    if (!Array.isArray(p) || !Number.isFinite(p[0]) || !Number.isFinite(p[1])) continue;
    found = true;
    if (p[0] < minLat) minLat = p[0];
    if (p[0] > maxLat) maxLat = p[0];
    if (p[1] < minLon) minLon = p[1];
    if (p[1] > maxLon) maxLon = p[1];
  }
  return found ? { minLat, maxLat, minLon, maxLon } : null;
}

/**
 * `[latitude, longitude]` pairs drawn into a `width` × `height` box with `pad` kept clear on every side:
 * an equirectangular projection around the route's middle latitude, scaled to fit with its shape kept,
 * centred, north up. `d` is the distance along the route (haversine), scaled to end at `totalM` when given.
 * `within` keeps several lines in one frame (a trimmed route over the original).
 */
export function projectRoute(route: readonly (readonly [number, number])[], width: number, height: number, pad = 24, totalM?: number, within?: RouteBounds): ProjectedPoint[] {
  const points = route.filter((p) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]));
  if (points.length === 0) return [];
  const lats = points.map((p) => p[0]), lons = points.map((p) => p[1]);
  const minLat = within?.minLat ?? Math.min(...lats), maxLat = within?.maxLat ?? Math.max(...lats);
  const minLon = within?.minLon ?? Math.min(...lons), maxLon = within?.maxLon ?? Math.max(...lons);
  const k = Math.cos(rad((minLat + maxLat) / 2));
  const spanX = Math.max((maxLon - minLon) * k, 1e-9), spanY = Math.max(maxLat - minLat, 1e-9);
  const scale = Math.min((width - 2 * pad) / spanX, (height - 2 * pad) / spanY);
  const offX = (width - spanX * scale) / 2, offY = (height - spanY * scale) / 2;
  const out: ProjectedPoint[] = [];
  let d = 0;
  points.forEach((p, i) => {
    if (i > 0) {
      const q = points[i - 1];
      const a = Math.sin(rad(p[0] - q[0]) / 2) ** 2 + Math.cos(rad(q[0])) * Math.cos(rad(p[0])) * Math.sin(rad(p[1] - q[1]) / 2) ** 2;
      d += 2 * EARTH_M * Math.asin(Math.min(1, Math.sqrt(a)));
    }
    out.push({ x: offX + (p[1] - minLon) * k * scale, y: offY + (maxLat - p[0]) * scale, d, lat: p[0], lon: p[1] });
  });
  const factor = totalM != null && d > 0 ? totalM / d : 1;
  return out.map((p) => ({ x: Math.round(p.x * 10) / 10, y: Math.round(p.y * 10) / 10, d: Math.round(p.d * factor * 10) / 10, lat: p.lat, lon: p.lon }));
}
