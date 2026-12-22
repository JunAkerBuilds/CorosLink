// What the Maps screens ask the main process for, at /api/desktop/maps (desktop/main/maps/service.ts).
import type {
  AreaPreview, AreasStatus, GenerateRequest, KnownWatch, LatLon, LegRequest, MapManifest, MapsWatch, PackagesStatus, Place, RouteCandidate,
  RouteGeometry, RouteList, RouteSave, RouteShare, RouteSync, RoutingConfig, SavedRoute, SavedRouteSummary, SketchAnswer, SketchRequest,
  Tile, TrailRoute, WatchRoute,
} from "../maps/types";
import { language, locale, t } from "@/lib/i18n";
import { distanceIn } from "@/lib/units";

const BASE = "/api/desktop/maps";

export class MapsProblem extends Error {
  constructor(message: string, readonly code: string) { super(message); }
}

async function call<T>(path: string, init?: RequestInit & { json?: unknown }): Promise<T> {
  const { json, ...rest } = init ?? {};
  const headers = new Headers(rest.headers);
  if (rest.method && rest.method.toUpperCase() !== "GET" && rest.method.toUpperCase() !== "HEAD") headers.set("X-Clink-Hub", "1");
  if (json !== undefined) headers.set("Content-Type", "application/json");
  const answer = await fetch(BASE + path, {
    cache: "no-store", ...rest, headers,
    ...(json !== undefined ? { body: JSON.stringify(json) } : {}),
  });
  const body = answer.headers.get("Content-Type")?.includes("json") ? await answer.json().catch(() => null) : null;
  if (!answer.ok) {
    const e = (body as { error?: { code?: string; message?: string } } | null)?.error;
    throw new MapsProblem(e?.message ?? t("Maps couldn't do that ({status}).", { status: answer.status }), e?.code ?? "problem");
  }
  return body as T;
}
const get = <T>(path: string) => call<T>(path);
const send = <T>(method: string, path: string, json?: unknown) => call<T>(path, { method, json });

export const said = (e: unknown) => (e instanceof Error ? e.message : t("Something went wrong."));

// Route Studio
export const routingConfig = () => get<RoutingConfig>("/routing");
/** `orsKey`: a new key (tried before it's kept), or null to remove the saved one. */
export const setRouting = (engine: RoutingConfig["engine"], orsKey?: string | null) => send<RoutingConfig>("PUT", "/routing", { engine, orsKey });
export const checkOrsKey = () => send<RoutingConfig>("POST", "/routing/check");
export const ORS_KEY_PAGE = "https://playground.heigit.org/";
// CARTO Basemaps: the key stays in the main process, which adds it to tile requests (desktop/main/maps/carto.ts).
export const CARTO_KEY_PAGE = "https://carto.com/basemaps/apikey/";
export const CARTO_KEYS_PAGE = "https://dashboard.basemaps.carto.com/signin";
export const CARTO_CHANGED = "clink:carto";
export interface CartoConfig { hasKey: boolean; checked?: "ok" | "unreachable" }
export const cartoConfig = () => get<CartoConfig>("/carto");
export const checkCartoKey = () => send<CartoConfig>("POST", "/carto/check");
export async function setCartoKey(key: string | null): Promise<CartoConfig> {
  const answer = await send<CartoConfig>("PUT", "/carto", { key });
  window.dispatchEvent(new Event(CARTO_CHANGED));
  return answer;
}
// Mapbox: the athlete's public token for activity maps (desktop/main/maps/mapbox.ts). The activity map caches the
// token it was given (src/data/activities.ts loadMapToken), so a change tells it to ask again.
export const MAPBOX_TOKEN_PAGE = "https://console.mapbox.com/account/access-tokens/";
export interface MapboxConfig { hasKey: boolean; checked?: "ok" | "unreachable" }
export const mapboxConfig = () => get<MapboxConfig>("/mapbox");
export const checkMapboxKey = () => send<MapboxConfig>("POST", "/mapbox/check");
export async function setMapboxKey(key: string | null): Promise<MapboxConfig> {
  const answer = await send<MapboxConfig>("PUT", "/mapbox", { key });
  window.dispatchEvent(new Event("clink:map-token"));
  return answer;
}
export const searchPlaces = (q: string) => get<Place[]>(`/places?q=${encodeURIComponent(q)}`);
/** `zoom` 8 names the region around the point rather than the street or path at it. */
export const placeAt = (lat: number, lon: number, zoom?: number) => get<Place>(`/places/reverse?lat=${lat}&lon=${lon}${zoom !== undefined ? `&zoom=${zoom}` : ""}`);
export const generate = (request: GenerateRequest) => send<{ candidates: RouteCandidate[] }>("POST", "/generate", request);
export const routeLeg = (request: LegRequest) => send<RouteGeometry>("POST", "/leg", request);
export const sketch = (request: SketchRequest) => send<SketchAnswer>("POST", "/sketch", request);
export const heights = (points: LatLon[]) => send<RouteGeometry>("POST", "/elevation", { points });
export const trailsIn = (b: { south: number; west: number; north: number; east: number }, kinds: string[]) =>
  get<{ trails: TrailRoute[] }>(`/trails?south=${b.south}&west=${b.west}&north=${b.north}&east=${b.east}&kinds=${kinds.join(",")}`);
export const trail = (id: string) => get<RouteGeometry>(`/trails/${encodeURIComponent(id)}`);

export const listRoutes = (offset = 0, limit = 6, q = "") => get<RouteList>(`/routes?offset=${offset}&limit=${limit}&q=${encodeURIComponent(q)}`);
export const loadRoute = (id: string) => get<SavedRoute>(`/routes/${encodeURIComponent(id)}`);
export const saveRoute = (route: RouteSave) => send<SavedRoute>("POST", "/routes", route);
export const renameRoute = (id: string, name: string) => send<SavedRoute>("PATCH", `/routes/${encodeURIComponent(id)}`, { name });
export const deleteRoute = (id: string) => send<unknown>("DELETE", `/routes/${encodeURIComponent(id)}`);
export const deleteAllRoutes = () => send<unknown>("DELETE", "/routes");
export const shareRoute = (id: string) => send<RouteShare>("POST", `/routes/${encodeURIComponent(id)}/share`);
export const stopShare = () => send<unknown>("DELETE", "/share");
export const gpxHref = (id: string) => `${BASE}/routes/${encodeURIComponent(id)}/gpx`;
export async function importGpx(file: File): Promise<SavedRouteSummary[]> {
  const text = await file.text();
  const answer = await call<{ routes: SavedRouteSummary[] }>(`/routes/import?name=${encodeURIComponent(file.name.replace(/\.gpx$/i, ""))}`, {
    method: "POST", body: text, headers: { "Content-Type": "application/gpx+xml" },
  });
  return answer.routes;
}

export const syncRoute = (id: string) => send<RouteSync>("POST", `/routes/${encodeURIComponent(id)}/sync`);
export const routeSync = () => get<RouteSync>("/sync");
export const cancelRouteSync = () => send<RouteSync>("POST", "/sync/cancel");
export const watchRoutes = () => get<{ routes: WatchRoute[] }>("/watch/routes");

// Watch, Map areas
export const mapsWatch = () => get<MapsWatch | null>("/watch");
export const areas = () => get<AreasStatus>("/areas");
/** The watch last connected or picked, for when none is connected. */
export const lastWatch = () => get<KnownWatch | null>("/watch/last");
export const pickLastWatch = (watch: string) => send<KnownWatch>("PUT", "/watch/last", { watch });
/** `watch`: the model picked by name ("PACE Pro"), used only while no watch is connected. */
export const previewAreas = (tiles: Tile[], watch?: string) => send<AreaPreview>("POST", "/areas/preview", { tiles, watch });
/** "computer" downloads the areas here, with no watch, for a USB copy later. */
export const startAreas = (previewId: string, label: string, via: "wifi" | "usb" | "computer", watch?: string) => send<AreasStatus>("POST", "/areas/start", { previewId, label, via, watch });
export const copySavedAreas = (id: string) => send<AreasStatus>("POST", `/areas/saved/${encodeURIComponent(id)}/copy`);
export const deleteSavedAreas = (id: string) => send<AreasStatus>("DELETE", `/areas/saved/${encodeURIComponent(id)}`);
export const cancelAreas = (taskId?: string) => send<AreasStatus>("POST", "/areas/cancel", { taskId });
export const removeAreas = (id: string) => send<AreasStatus>("DELETE", `/areas/history/${encodeURIComponent(id)}`);

// COROS Maps
export const manifest = (version: number) => get<MapManifest>(`/packages/manifest?version=${version}`);
export const packages = () => get<PackagesStatus>("/packages");
export const downloadPackage = (id: string) => send<PackagesStatus>("POST", `/packages/${encodeURIComponent(id)}/download`);
export const cancelPackage = (id: string) => send<PackagesStatus>("POST", `/packages/${encodeURIComponent(id)}/cancel`);
export const deleteCached = (id: string) => send<PackagesStatus>("DELETE", `/packages/cached/${encodeURIComponent(id)}`);
export const installPackages = (ids: string[]) => send<PackagesStatus>("POST", "/packages/install", { ids });
/** Reads the package's files on the watch back, compares them with the download, and replaces any that differ. */
export const checkPackages = (ids: string[]) => send<PackagesStatus>("POST", "/packages/install", { ids, check: true });
export const cancelInstall = () => send<PackagesStatus>("POST", "/packages/install/cancel");

// Formatting
export function bytes(n: number | undefined): string {
  if (n == null || !Number.isFinite(n)) return "–";
  if (n >= 1e9) return `${(n / 1e9).toFixed(2)} GB`;
  if (n >= 1e6) return `${Math.round(n / 1e6)} MB`;
  if (n >= 1e3) return `${Math.round(n / 1e3)} KB`;
  return `${n} B`;
}
/** Metres as kilometres or miles to the hundredth, without the unit (`distanceUnit()` names it). */
export const km = (m: number) => distanceIn(m).toFixed(2);
export const shortDate = (iso: string) => {
  const d = new Date(iso);
  const today = new Date();
  if (d.toDateString() === today.toDateString()) return t("Today");
  return d.toLocaleDateString(language() === "en" ? undefined : locale(), { day: "numeric", month: "short" });
};
