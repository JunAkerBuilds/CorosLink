/**
 * Weather now for the dashboard, from Open-Meteo. The place is where the latest recorded route started
 * (nothing leaves the computer but rounded coordinates), kept so later visits skip looking it up.
 */
import { listActivities } from "@/data/activities";
import { createStore } from "@/data/local/store";
import { syncView } from "@/data/sync";
import { currentWeatherUrl, weatherNowFrom, type WeatherNow } from "@/lib/openMeteo";

const placeStore = createStore<{ lat: number | null; lon: number | null; from: string } | null>("weather.place.v1", null);
const nowStore = createStore<{ at: number; lat: number; lon: number; weather: WeatherNow } | null>("weather.now.v1", null);

/** How long an answer is shown before asking again. */
const FRESH_MS = 20 * 60_000;
/** Recent activities looked at for a route start. */
const LOOK_BACK = 8;

async function place(): Promise<{ lat: number; lon: number } | null> {
  const list = await listActivities();
  const recent = [...list.data].sort((a, b) => b.start.localeCompare(a.start)).slice(0, LOOK_BACK);
  const kept = placeStore.get();
  if (kept && recent[0] && kept.from === recent[0].id) {
    return kept.lat != null && kept.lon != null ? { lat: kept.lat, lon: kept.lon } : null;
  }
  const view = await syncView();
  if (view && recent[0]) {
    for (const a of recent) {
      const detail = view.get("activity.detail", a.id);
      const pts = detail?.route;
      if (!Array.isArray(pts)) continue;
      const at = pts.find((p) => Array.isArray(p) && typeof p[0] === "number" && typeof p[1] === "number" && Number.isFinite(p[0]) && Number.isFinite(p[1]));
      if (at) {
        const found = { lat: at[0], lon: at[1], from: recent[0].id };
        placeStore.set(found);
        return { lat: found.lat, lon: found.lon };
      }
    }
    // Remember when the latest workout's detail has already synced with no route so we don't re-scan every visit.
    if (view.get("activity.detail", recent[0].id) !== undefined) {
      placeStore.set({ lat: kept?.lat ?? null, lon: kept?.lon ?? null, from: recent[0].id });
    }
  }
  return kept && kept.lat != null && kept.lon != null ? { lat: kept.lat, lon: kept.lon } : null;
}

/** The cached weather still stands on a failed refresh only for the place it was fetched for. */
export function cachedWeatherFor(cached: { lat: number; lon: number; weather: WeatherNow } | null, where: { lat: number; lon: number }): WeatherNow | null {
  return cached && cached.lat === where.lat && cached.lon === where.lon ? cached.weather : null;
}

/** Weather now, or null when there is no known place or Open-Meteo can't be reached. */
export async function loadWeatherNow(): Promise<WeatherNow | null> {
  if (typeof fetch === "undefined") return null;
  const where = await place();
  if (!where) return null;
  const cached = nowStore.get();
  if (cached && cached.lat === where.lat && cached.lon === where.lon && Date.now() - cached.at < FRESH_MS) return cached.weather;
  const fallback = cachedWeatherFor(cached, where);
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), 8000);
  try {
    const response = await fetch(currentWeatherUrl(where.lat, where.lon), { signal: stop.signal });
    if (!response.ok) return fallback;
    const weather = weatherNowFrom(await response.json());
    if (weather) nowStore.set({ at: Date.now(), lat: where.lat, lon: where.lon, weather });
    return weather ?? fallback;
  } catch {
    return fallback;
  } finally {
    clearTimeout(timer);
  }
}
