// An activity's route on a real map with no Mapbox token: MapLibre over the same open tiles Maps uses (pages/maps/basemap.ts).
// The line (bright up to the marker), km marks, start and finish, the marker the charts share and a chosen split.
import { useEffect, useMemo, useRef, useState } from "react";
import type * as maplibregl from "maplibre-gl";
import { Select } from "@/components/ui";
import { distanceMarkers, routeLngLatAt, routeLngLatSlice } from "@/lib/activities";
import { t } from "@/lib/i18n";
import type { ActivityMapProps } from "@/lib/platform";
import { useTheme } from "@/lib/theme";
import { baseMapName, baseStyle, useMap, type BaseMap } from "../pages/maps/basemap";

const TYPES: readonly BaseMap[] = ["street", "outdoors", "topo", "satellite", "light", "dark"];
const FIT = { padding: 56, duration: 600 } as const;
const css = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const line = (coordinates: [number, number][]): Parameters<maplibregl.GeoJSONSource["setData"]>[0] => ({ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates } });
const pin = (className: string, text = "") => {
  const el = document.createElement("div");
  el.className = className;
  el.textContent = text;
  el.setAttribute("aria-hidden", "true");
  return el;
};

export function ActivityOpenMap({ route, distanceM, at, span, hue, follow, fit, onFail }: ActivityMapProps) {
  const { theme } = useTheme();
  // Follows the app's light or dark look until the athlete picks a map of their own.
  const [picked, setBase] = useState<BaseMap | null>(null);
  const base: BaseMap = picked ?? (theme === "dark" ? "dark" : "street");
  const box = useRef<HTMLDivElement>(null);
  const bounds = useMemo((): [[number, number], [number, number]] => {
    let minLon = Infinity, minLat = Infinity, maxLon = -Infinity, maxLat = -Infinity;
    for (const p of route) {
      if (p.lon < minLon) minLon = p.lon;
      if (p.lon > maxLon) maxLon = p.lon;
      if (p.lat < minLat) minLat = p.lat;
      if (p.lat > maxLat) maxLat = p.lat;
    }
    return [[minLon, minLat], [maxLon, maxLat]];
  }, [route]);
  const { map, problem, ready } = useMap(box, { style: baseStyle(base), center: route[0] ? [route[0].lon, route[0].lat] : [0, 0], zoom: 13, bounds, cooperative: true, logAs: "Activity map" });
  const shown = useRef(base);
  const here = useRef<maplibregl.Marker | null>(null);
  const lib = useRef<typeof maplibregl | null>(null);
  const [libReady, setLibReady] = useState(false);

  useEffect(() => { if (problem) onFail(); }, [problem, onFail]);

  // Before the first style arrives an error means the network: fall back to the sketch.
  useEffect(() => {
    if (!map) return;
    const failed = () => { if (ready === 0) onFail(); };
    map.on("error", failed);
    return () => { map.off("error", failed); };
  }, [map, ready, onFail]);

  useEffect(() => {
    if (!map || shown.current === base) return;
    shown.current = base;
    map.setStyle(baseStyle(base));
  }, [map, base]);

  // Pins (markers sit over the map and survive a style change).
  useEffect(() => {
    if (!map) return;
    let live = true;
    const made: maplibregl.Marker[] = [];
    void import("maplibre-gl").then((m) => {
      if (!live) return;
      lib.current = m;
      setLibReady(true);
      const add = (el: HTMLElement, at: [number, number]) => made.push(new m.Marker({ element: el }).setLngLat(at).addTo(map));
      distanceMarkers(distanceM).forEach((d) => add(pin("act-pin", d.label), routeLngLatAt(route, d.metres)));
      const last = route[route.length - 1];
      add(pin("act-pin-finish"), [last.lon, last.lat]);
      add(pin("act-pin-start"), [route[0].lon, route[0].lat]);
    });
    return () => { live = false; made.forEach((mk) => mk.remove()); };
  }, [map, route, distanceM]);

  // The full route line and layers, rebuilt only when the route, style, or accent changes.
  useEffect(() => {
    if (!map || ready === 0) return;
    const whole = line(route.map((p): [number, number] => [p.lon, p.lat]));
    const source = map.getSource<maplibregl.GeoJSONSource>("route");
    if (source) {
      source.setData(whole);
      return;
    }
    const color = css(`--h-${hue}`) || css("--h-mint");
    const imagery = shown.current === "satellite";
    const layout = { "line-cap": "round", "line-join": "round" } as const;
    map.addSource("route", { type: "geojson", data: whole });
    map.addSource("route-done", { type: "geojson", data: line([]) });
    map.addSource("route-span", { type: "geojson", data: line([]) });
    map.addLayer({ id: "route-edge", type: "line", source: "route", layout, paint: { "line-color": "rgba(0, 0, 0, 0.3)", "line-width": 7 } });
    map.addLayer({ id: "route-line", type: "line", source: "route", layout, paint: { "line-color": color, "line-width": 4, "line-opacity": imagery ? 0.55 : 0.3 } });
    map.addLayer({ id: "route-done", type: "line", source: "route-done", layout, paint: { "line-color": color, "line-width": 4 } });
    map.addLayer({ id: "route-span", type: "line", source: "route-span", layout, paint: { "line-color": "#ffffff", "line-width": 2 } });
  }, [map, ready, route, hue]);

  useEffect(() => {
    if (!map || ready === 0) return;
    map.getSource<maplibregl.GeoJSONSource>("route-done")?.setData(line(at == null ? [] : routeLngLatSlice(route, 0, at)));
  }, [map, ready, route, at]);

  useEffect(() => {
    if (!map || ready === 0) return;
    map.getSource<maplibregl.GeoJSONSource>("route-span")?.setData(line(span ? routeLngLatSlice(route, span.from, span.to) : []));
  }, [map, ready, route, span]);

  useEffect(() => {
    const m = lib.current;
    if (!map || !m) return;
    if (at == null) { here.current?.remove(); here.current = null; return; }
    const where = routeLngLatAt(route, at);
    here.current ??= new m.Marker({ element: pin("act-pin-here") }).setLngLat(where).addTo(map);
    here.current.setLngLat(where);
    if (follow) map.easeTo({ center: where, duration: 250 });
  }, [map, libReady, at, route, follow]);
  useEffect(() => () => { here.current?.remove(); here.current = null; }, [map]);

  useEffect(() => {
    if (!map || fit === 0) return;
    map.fitBounds(bounds, FIT);
  }, [map, fit, bounds]);

  return (
    <>
      <div ref={box} className="act-map-gl" />
      <div className="ad-map-top">
        <Select aria-label={t("Map type")} value={base} onChange={(e) => setBase(e.target.value as BaseMap)}>
          {TYPES.map((b) => <option key={b} value={b}>{baseMapName(b)}</option>)}
        </Select>
      </div>
      <div className="ad-map-zoom">
        <button type="button" aria-label={t("Zoom in")} onClick={() => map?.zoomIn()}>+</button>
        <button type="button" aria-label={t("Zoom out")} onClick={() => map?.zoomOut()}>−</button>
      </div>
    </>
  );
}
