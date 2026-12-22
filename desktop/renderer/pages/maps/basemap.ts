// The map Maps draws on: MapLibre GL over OpenStreetMap data (OpenFreeMap's vector tiles, OpenTopoMap, Esri imagery),
// with no account or token, and CARTO's when the athlete adds their own key. One map per screen. Also the OpenStreetMap trail overlays (Waymarked Trails).
import { useEffect, useRef, useState, type RefObject } from "react";
import type * as maplibregl from "maplibre-gl";
import { t, tx } from "@/lib/i18n";
import { logMapProblems, mapStartLine } from "@/lib/mapProblems";

export type BaseMap = "street" | "outdoors" | "topo" | "satellite" | "light" | "dark" | "cartoLight" | "cartoDark";
export const BASE_MAPS: { value: BaseMap; swatch: string }[] = [
  { value: "street", swatch: "#e9e3d6" },
  { value: "outdoors", swatch: "#b9d3a5" },
  { value: "topo", swatch: "#e5dcbf" },
  { value: "satellite", swatch: "#3d4a33" },
  { value: "light", swatch: "#eceeee" },
  { value: "dark", swatch: "#262a2b" },
  { value: "cartoLight", swatch: "#f2f2ef" },
  { value: "cartoDark", swatch: "#1b1d20" },
];
/** The CARTO base maps, offered only while a CARTO key is saved (Connections → Maps). */
export const isCarto = (b: BaseMap) => b === "cartoLight" || b === "cartoDark";
/** A base map's name, in the app's language (read when shown). */
export const baseMapName = (b: BaseMap) => ({
  street: tx("base map", "Street"), outdoors: tx("base map", "Outdoors"), topo: tx("base map", "Topo"),
  satellite: tx("base map", "Satellite"), light: tx("base map", "Light"), dark: tx("base map", "Dark"),
  cartoLight: tx("base map", "CARTO Light"), cartoDark: tx("base map", "CARTO Dark"),
})[b];

type Style = NonNullable<maplibregl.MapOptions["style"]>;
const GLYPHS = "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf";
/** The font our own labels use; OpenFreeMap serves it for every style here. */
export const LABEL_FONT = ["Noto Sans Bold"];

const raster = (id: string, tiles: string[], attribution: string, maxzoom: number): Style => ({
  version: 8,
  glyphs: GLYPHS,
  sources: { [id]: { type: "raster", tiles, tileSize: 256, maxzoom, attribution } },
  layers: [{ id, type: "raster", source: id }],
});

export function baseStyle(base: BaseMap): Style {
  switch (base) {
    case "street": return "https://tiles.openfreemap.org/styles/bright";
    case "outdoors": return "https://tiles.openfreemap.org/styles/liberty";
    case "topo": return raster("topo", ["a", "b", "c"].map((s) => `https://${s}.tile.opentopomap.org/{z}/{x}/{y}.png`), "© OpenTopoMap (CC-BY-SA) © OpenStreetMap contributors", 17);
    case "satellite": return raster("imagery", ["https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"], "Imagery © Esri, Maxar, Earthstar Geographics", 19);
    case "light": return "https://tiles.openfreemap.org/styles/positron";
    case "dark": return "https://tiles.openfreemap.org/styles/dark";
    // Through the main process, which adds the athlete's CARTO key (desktop/main/maps/carto.ts).
    case "cartoLight": case "cartoDark":
      return raster("carto", [`${location.origin}/api/desktop/maps/tiles/carto/${base === "cartoLight" ? "light" : "dark"}/{z}/{x}/{y}`], "© OpenStreetMap contributors © CARTO", 20);
  }
}

export type Overlay = "hike" | "cycle" | "mtb";
const OVERLAY_TILES: Record<Overlay, string> = { hike: "hiking", cycle: "cycling", mtb: "mtb" };
export const overlayColor: Record<Overlay, string> = { hike: "#e8590c", cycle: "#1c7ed6", mtb: "#9c36b5" };

/** Puts the chosen trail overlays on the map (and takes the others off). Call again after every style change. */
export function setOverlays(map: maplibregl.Map, on: Record<Overlay, boolean>, before?: string) {
  for (const kind of Object.keys(OVERLAY_TILES) as Overlay[]) {
    const id = `trails-${kind}`;
    if (on[kind] && !map.getSource(id)) {
      map.addSource(id, { type: "raster", tiles: [`https://tile.waymarkedtrails.org/${OVERLAY_TILES[kind]}/{z}/{x}/{y}.png`], tileSize: 256, attribution: "© waymarkedtrails.org" });
      map.addLayer({ id, type: "raster", source: id, paint: { "raster-opacity": 0.85 } }, before && map.getLayer(before) ? before : undefined);
    } else if (!on[kind] && map.getSource(id)) {
      map.removeLayer(id);
      map.removeSource(id);
    }
  }
}

/**
 * 3D terrain: the open Terrain Tiles (Mapzen's elevation set on AWS Open Data, no key) raise the ground, a hill
 * shade under the labels models the relief, and a sky fills the horizon once the map tilts. Off takes all three away.
 * Call again after every style change, like the overlays.
 */
const DEM = "terrain-dem";
export const TERRAIN_PITCH = 60;
export function setTerrain3d(map: maplibregl.Map, on: boolean, dark: boolean) {
  if (!on) {
    map.setTerrain(null);
    if (map.getLayer("terrain-shade")) map.removeLayer("terrain-shade");
    for (const id of [DEM, `${DEM}-shade`]) if (map.getSource(id)) map.removeSource(id);
    map.setSky(undefined as unknown as maplibregl.SkySpecification); // MapLibre types it as required; undefined clears it.
    return;
  }
  const source = (): maplibregl.SourceSpecification => ({
    type: "raster-dem", encoding: "terrarium", tileSize: 256, maxzoom: 15,
    tiles: ["https://elevation-tiles-prod.s3.amazonaws.com/terrarium/{z}/{x}/{y}.png"],
    attribution: "Terrain © Mapzen, AWS Open Data",
  });
  // Terrain and hill shade read their own copies of the tiles: MapLibre draws them better that way.
  if (!map.getSource(DEM)) map.addSource(DEM, source());
  if (!map.getSource(`${DEM}-shade`)) map.addSource(`${DEM}-shade`, source());
  if (!map.getLayer("terrain-shade")) {
    const firstLabel = map.getStyle().layers.find((l) => l.type === "symbol")?.id;
    map.addLayer({
      id: "terrain-shade", type: "hillshade", source: `${DEM}-shade`,
      paint: { "hillshade-exaggeration": 0.45, "hillshade-shadow-color": dark ? "#000000" : "#3d4a45", "hillshade-highlight-color": "#ffffff" },
    }, firstLabel ?? (map.getLayer("rs-alt") ? "rs-alt" : undefined));
  }
  map.setTerrain({ source: DEM, exaggeration: 1.4 });
  map.setSky(dark
    ? { "sky-color": "#0e1a24", "horizon-color": "#22313b", "fog-color": "#1b2228", "sky-horizon-blend": 0.6, "horizon-fog-blend": 0.6, "fog-ground-blend": 0.4, "atmosphere-blend": 0.5 }
    : { "sky-color": "#7fb8e6", "horizon-color": "#dcecf5", "fog-color": "#eef3f2", "sky-horizon-blend": 0.6, "horizon-fog-blend": 0.7, "fog-ground-blend": 0.35, "atmosphere-blend": 0.6 });
}

export type MapState = { map: maplibregl.Map | null; problem: string | null; ready: number };

/**
 * A map in `box`, made once. `ready` goes up each time a style has finished loading (the screen's own layers must
 * then be added again).
 */
export function useMap(box: RefObject<HTMLDivElement | null>, options: { style: Style; center: [number, number]; zoom: number; bounds?: [[number, number], [number, number]]; cooperative?: boolean; logAs?: string }): MapState {
  const [state, setState] = useState<MapState>({ map: null, problem: null, ready: 0 });
  const first = useRef(options);
  useEffect(() => {
    let live = true;
    let map: maplibregl.Map | null = null;
    void (async () => {
      const [lib, worker] = await Promise.all([import("maplibre-gl"), import("maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url"), import("maplibre-gl/dist/maplibre-gl.css")]);
      if (!live || !box.current) return;
      // MapLibre finds its worker next to its own file, which isn't where the build puts it: hand it the bundled one.
      if (lib.getWorkerUrl() !== worker.default) lib.setWorkerUrl(worker.default);
      try {
        map = new lib.Map({
          container: box.current, style: first.current.style, center: first.current.center, zoom: first.current.zoom,
          ...(first.current.bounds ? { bounds: first.current.bounds, fitBoundsOptions: { padding: 56 } } : {}),
          // Scrolling a page past the map never zooms it (Ctrl or ⌘ with the wheel does).
          cooperativeGestures: first.current.cooperative ?? false,
          dragRotate: false, pitchWithRotate: true, maxPitch: 75, attributionControl: { compact: true },
          trackResize: false,
        });
      } catch (error) {
        console.error(mapStartLine(first.current.logAs ?? "Maps", error));
        setState((s) => ({ ...s, problem: t("This computer can't draw the map (WebGL is off).") }));
        return;
      }
      const made = map, el = box.current;
      // Failed styles and tiles, by server, and a lost WebGL context go to Error logs: none of them shows on screen.
      made.once("remove", logMapProblems(made, first.current.logAs ?? "Maps"));
      made.on("style.load", () => live && setState((s) => ({ ...s, ready: s.ready + 1 })));
      // The box gets its size after the map is made (and changes with the window): keep the canvas filling it.
      // Sizing a WebGL canvas empties it, and MapLibre draws again only on the next frame (its own tracking, off
      // above, also waits up to 50 ms), so a window being dragged wider showed the map blank between steps. Drawn
      // here at once, before the browser paints, there is no empty frame.
      const fit = new ResizeObserver(() => { made.resize(); made.redraw(); });
      fit.observe(el);
      made.once("remove", () => fit.disconnect());
      // Says when every tile on screen has drawn (screenshots and checks wait for it).
      made.on("idle", () => { el.dataset.map = "idle"; });
      made.on("movestart", () => { el.dataset.map = "busy"; });
      setState((s) => ({ ...s, map: made }));
    })();
    return () => { live = false; map?.remove(); };
  }, [box]);
  return state;
}

export const lngLat = (p: [number, number] | [number, number, number]): [number, number] => [p[1], p[0]];
