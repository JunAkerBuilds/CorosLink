// Map areas, from the design's MapAreas board: COROS's zoom-7 map squares over a real map (click to pick, 16 at
// most), and on the right the watch, how the maps get there (the watch's own Wi-Fi, or the USB cable), the picked
// areas with their size, what the watch needs before it downloads, and the button. Below the map: what the watch is
// downloading and what's already on it. With no watch plugged in, USB downloads the areas to this computer (for the
// watch last seen, or one picked by name) and they're copied over whenever the watch is plugged in.
import { useEffect, useMemo, useRef, useState } from "react";
import type * as maplibregl from "maplibre-gl";
import { Select } from "@/components/ui";
import { language, locale, t } from "@/lib/i18n";
import { mapAreasTested, MAX_AREA_TILES, quadkey, tileAt, tileBounds, type AreaPreview, type AreasStatus, type MapsWatch, type Tile } from "../../../maps/types";
import { areas, bytes, cancelAreas, copySavedAreas, deleteSavedAreas, pickLastWatch, placeAt, previewAreas, removeAreas, said, searchPlaces, shortDate, startAreas } from "../../maps";
import { navigate } from "../../router";
import { MapsIcon } from "./MapsIcon";
import { baseStyle, LABEL_FONT, useMap } from "./basemap";
import { StorageBar } from "./StorageBar";
import { watchLine } from "./watchLine";

const key = (t: Tile) => `${t.x},${t.y}`;
const centre = (t: Tile) => { const b = tileBounds(t); return [(b.north + b.south) / 2, (b.west + b.east) / 2] as [number, number]; };
const extent = (tile: Tile) => { const b = tileBounds(tile); return t("{south}° to {north}°, {west}° to {east}°", { south: b.south.toFixed(1), north: b.north.toFixed(1), west: b.west.toFixed(1), east: b.east.toFixed(1) }); };
const poly = (t: Tile) => { const b = tileBounds(t); return [[[b.west, b.north], [b.east, b.north], [b.east, b.south], [b.west, b.south], [b.west, b.north]]]; };

function useAreas() {
  const [status, setStatus] = useState<AreasStatus | null>(null);
  const active = Boolean(status?.tasks.some((t) => t.state === "downloading" || t.state === "queued") || status?.copy?.state === "copying" || status?.download?.state === "copying");
  useEffect(() => {
    let live = true;
    const read = () => areas().then((s) => live && setStatus(s), () => {});
    void read();
    const timer = setInterval(read, active ? 3000 : 15_000);
    return () => { live = false; clearInterval(timer); };
  }, [active]);
  return [status, setStatus] as const;
}

export default function MapAreas({ watch, readWatch }: { watch: MapsWatch | null | undefined; readWatch: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const { map, problem: mapProblem, ready } = useMap(box, { style: baseStyle("outdoors"), center: [-122.3, 47.6], zoom: 5 });
  const [status, setStatus] = useAreas();
  const [chosen, setChosen] = useState<string | null>(null);
  const [picked, setPicked] = useState<Tile[]>([]);
  const [names, setNames] = useState<Record<string, string>>({});
  const [via, setVia] = useState<"wifi" | "usb">("wifi");
  const [previewed, setPreviewed] = useState<{ sig: string; preview: AreaPreview | null } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState("");
  const [showAll, setShowAll] = useState(false);
  const [doneNote, setDoneNote] = useState<{ title: string; line: string } | null>(null);
  const [dismissedFail, setDismissedFail] = useState<string | null>(null);

  const onWatch = useMemo(() => new Set(status?.history.flatMap((h) => h.tiles.map(key)) ?? []), [status]);
  const pickedKeys = useMemo(() => new Set(picked.map(key)), [picked]);
  // With no watch connected, the model the areas are sized for: the one picked here, else the watch last seen.
  const remembered = status?.lastWatch && status.pickable.includes(status.lastWatch.name) ? status.lastWatch.name : null;
  // The same goes for a paired watch whose model isn't known.
  const pickModel = status !== null && watch !== undefined && !watch?.model;
  const model = pickModel ? chosen ?? remembered : null;
  const needsModel = pickModel && !model;
  const supports = watch ? watch.areas : true;
  const untested = watch ? !watch.areasTested : model ? !mapAreasTested(model) : false;

  const toggle = (tile: Tile) => {
    setProblem(null); setDoneNote(null);
    setPicked((p) => {
      if (p.some((q) => key(q) === key(tile))) return p.filter((q) => key(q) !== key(tile));
      if (p.length >= MAX_AREA_TILES) { setProblem(t("Up to {n} areas at a time.", { n: MAX_AREA_TILES })); return p; }
      return [...p, tile];
    });
  };

  const toggleRef = useRef(toggle);
  useEffect(() => { toggleRef.current = toggle; });

  // Names for the picked squares: the region around their middle (a square is some 200 km wide, so the street or
  // track at the exact middle says nothing). A square found by searching keeps the name searched for.
  const asked = useRef(new Set<string>());
  const searched = useRef(new Set<string>());
  useEffect(() => {
    for (const tile of picked) {
      const k = key(tile);
      if (asked.current.has(k) || searched.current.has(k)) continue;
      asked.current.add(k);
      const [lat, lon] = centre(tile);
      const name = (found?: string) => setNames((n) => (searched.current.has(k) && n[k] ? n : { ...n, [k]: found || t("Area {code}", { code: quadkey(tile) }) }));
      placeAt(lat, lon, 8).then((p) => name(p.name.split(",").slice(0, 2).join(",").trim()), () => name());
    }
  }, [picked]);

  // The size COROS gives for the picked squares, checked again a moment after each change.
  const who = watch === undefined ? null : watch ? watch.model ?? watch.name : model;
  const sig = `${who ?? ""}|${picked.map(key).join(";")}`;
  const preview = previewed?.sig === sig ? previewed.preview : null;
  const checking = picked.length > 0 && who !== null && previewed?.sig !== sig;
  useEffect(() => {
    if (!picked.length || who === null) return;
    let live = true;
    const timer = setTimeout(() => previewAreas(picked, model ?? undefined).then((p) => live && setPreviewed({ sig, preview: p }),
      (e) => { if (live) { setProblem(said(e)); setPreviewed({ sig, preview: null }); } }), 600);
    return () => { live = false; clearTimeout(timer); };
  }, [picked, sig, who, model]);

  // The grid over the map.
  useEffect(() => {
    if (!map || !ready) return;
    const empty = { type: "FeatureCollection" as const, features: [] };
    if (!map.getSource("ma-grid")) map.addSource("ma-grid", { type: "geojson", data: empty });
    if (!map.getSource("ma-nums")) map.addSource("ma-nums", { type: "geojson", data: empty });
    if (!map.getLayer("ma-fill")) map.addLayer({ id: "ma-fill", type: "fill", source: "ma-grid", paint: {
      "fill-color": "#53cba1",
      "fill-opacity": ["case", ["get", "on"], 0.3, ["get", "have"], 0.14, 0],
    } });
    if (!map.getLayer("ma-line")) map.addLayer({ id: "ma-line", type: "line", source: "ma-grid", paint: {
      "line-color": ["case", ["get", "on"], "#53cba1", "#1f2d28"],
      "line-width": ["case", ["get", "on"], 2.5, 1],
      "line-opacity": ["case", ["get", "on"], 1, 0.35],
    } });
    if (!map.getLayer("ma-num")) map.addLayer({ id: "ma-num", type: "symbol", source: "ma-nums", layout: {
      "text-field": ["get", "label"], "text-size": 12, "text-font": LABEL_FONT, "text-allow-overlap": true,
    }, paint: { "text-color": "#04261b", "text-halo-color": "#53cba1", "text-halo-width": 6 } });
  }, [map, ready]);

  const drawGrid = useRef<() => void>(() => {});
  useEffect(() => { drawGrid.current = () => {
    if (!map || !map.getSource("ma-grid")) return;
    const b = map.getBounds()!;
    const nw = tileAt(Math.min(85, b.getNorth()), Math.max(-180, b.getWest())), se = tileAt(Math.max(-85, b.getSouth()), Math.min(179.999, b.getEast()));
    const features = [];
    if ((se.x - nw.x + 1) * (se.y - nw.y + 1) <= 1600) {
      for (let x = nw.x; x <= se.x; x++) for (let y = nw.y; y <= se.y; y++) {
        const t = { x, y }, k = key(t);
        features.push({ type: "Feature" as const, properties: { on: pickedKeys.has(k), have: onWatch.has(k) }, geometry: { type: "Polygon" as const, coordinates: poly(t) } });
      }
    }
    for (const t of picked) if (!features.some((f) => f.properties.on && f.geometry.coordinates[0][0][0] === poly(t)[0][0][0] && f.geometry.coordinates[0][0][1] === poly(t)[0][0][1])) {
      features.push({ type: "Feature" as const, properties: { on: true, have: onWatch.has(key(t)) }, geometry: { type: "Polygon" as const, coordinates: poly(t) } });
    }
    map.getSource<maplibregl.GeoJSONSource>("ma-grid")!.setData({ type: "FeatureCollection", features });
    map.getSource<maplibregl.GeoJSONSource>("ma-nums")!.setData({ type: "FeatureCollection", features: [
      ...picked.map((t, i) => ({ type: "Feature" as const, properties: { label: String(i + 1) }, geometry: { type: "Point" as const, coordinates: [centre(t)[1], centre(t)[0]] } })),
      ...[...onWatch].filter((k) => !pickedKeys.has(k)).map((k) => { const [x, y] = k.split(",").map(Number); const c = centre({ x, y }); return { type: "Feature" as const, properties: { label: t("On watch") }, geometry: { type: "Point" as const, coordinates: [c[1], c[0]] } }; }),
    ] });
  }; drawGrid.current(); }, [map, ready, picked, onWatch, pickedKeys]);
  useEffect(() => {
    if (!map) return;
    const moved = () => drawGrid.current();
    const click = (e: maplibregl.MapMouseEvent) => toggleRef.current(tileAt(e.lngLat.lat, e.lngLat.lng));
    map.on("moveend", moved); map.on("click", click);
    return () => { map.off("moveend", moved); map.off("click", click); };
  }, [map]);

  const find = async () => {
    if (!query.trim()) return;
    setProblem(null);
    try {
      const [p] = await searchPlaces(query.trim());
      if (!p) { setProblem(t("No place found by that name.")); return; }
      map?.flyTo({ center: [p.lon, p.lat], zoom: 6.5 });
      const tile = tileAt(p.lat, p.lon);
      searched.current.add(key(tile));
      if (!pickedKeys.has(key(tile))) toggle(tile);
      setNames((n) => ({ ...n, [key(tile)]: p.name.split(",").slice(0, 2).join(",").trim() }));
    } catch (e) { setProblem(said(e)); }
  };

  const label = picked.length ? (picked.length === 1 ? names[key(picked[0])] : t("{name} & {n} more", { name: (names[key(picked[0])] ?? "").split(",")[0], n: picked.length - 1 })) ?? t("Map areas") : "";
  const copying = status?.copy?.state === "copying";
  const downloading = status?.download?.state === "copying";
  // USB with no watch plugged in: the areas are downloaded to this computer and copied over later.
  const toComputer = via === "usb" && !watch?.usb;
  const task = status?.tasks.find((k) => k.state === "downloading" || k.state === "queued") ?? status?.tasks[0];
  const linkReady = via === "wifi" ? Boolean(watch?.linked) : Boolean(watch?.usb);
  const needed = via === "usb" && preview?.neededBytes != null ? preview.neededBytes : preview?.sizeBytes;
  const free = watch?.storage?.freeBytes;
  const tooBig = needed != null && free != null && needed > free;
  const blocked = via === "wifi" && status?.readiness && !status.readiness.ready;
  const ctaOff = !picked.length || !preview || busy || (!linkReady && !toComputer) || !supports || tooBig || Boolean(blocked) || copying || downloading;

  const start = async () => {
    if (!preview) return;
    setBusy(true); setProblem(null);
    try {
      const next = await startAreas(preview.id, label || t("Map areas"), toComputer ? "computer" : via, model ?? undefined);
      setStatus(next);
      if (via === "wifi") setDoneNote({ title: t("Sent to your watch"), line: t("It downloads over its saved Wi-Fi network. Keep it charging; progress shows below.") });
      setPicked([]);
      setPreviewed(null);
    } catch (e) { setProblem(said(e)); } finally { setBusy(false); }
  };

  const runSaved = async (work: () => Promise<AreasStatus>) => {
    setBusy(true); setProblem(null);
    try { setStatus(await work()); } catch (e) { setProblem(said(e)); } finally { setBusy(false); }
  };

  const shown = showAll ? picked : picked.slice(0, 6);

  return (
    <div className="mp-areas">
      <div className="mp-areas-main">
        <section className="card card-clip mp-areas-map" aria-label={t("Map areas")}>
          <div ref={box} className="mp-areas-canvas" />
          {mapProblem && <div className="mp-map-problem"><MapsIcon name="map" size={22} /><span>{mapProblem}</span></div>}
          <form role="search" className="mp-glass mp-find" onSubmit={(e) => { e.preventDefault(); void find(); }}>
            <MapsIcon name="search" size={16} />
            <input type="search" aria-label={t("Find a city or place")} placeholder={t("Find a city or place")} value={query} onChange={(e) => setQuery(e.target.value)} />
            <button type="submit" className="btn btn-glass">{t("Find")}</button>
          </form>
          <div className="mp-glass mp-ctl-col mp-areas-zoom">
            <button type="button" className="mp-ib" aria-label={t("Zoom in")} onClick={() => map?.zoomIn()}><MapsIcon name="plus" size={17} /></button>
            <span aria-hidden="true" />
            <button type="button" className="mp-ib" aria-label={t("Zoom out")} onClick={() => map?.zoomOut()}><MapsIcon name="minus" size={17} /></button>
          </div>
          <div className="mp-glass mp-areas-hint"><MapsIcon name="info" size={15} /><span>{problem ?? (!supports ? (watch?.areasWhyNot === "corosMaps" ? t("{watch} takes whole map regions, not map areas. Use COROS Maps instead.", { watch: watch.name }) : t("{watch} doesn't show offline maps, so map areas can't go on it.", { watch: watch?.name ?? "This watch" })) : untested ? t("Map areas haven't been tried on {watch} yet. If it refuses them or doesn't show them, use COROS Maps.", { watch: watch?.name ?? model ?? "this watch" }) : t("Click squares to add or remove them. Each square is one COROS map tile."))}</span></div>
          <div className="mp-glass mp-legend" aria-hidden="true">
            <span><i className="mp-legend-on" />{t("Chosen")}</span>
            <span><i className="mp-legend-have" />{t("On watch")}</span>
            <span>{t("1 square = 1 COROS map tile")}</span>
          </div>
        </section>

        <section className="card card-pad mp-on-watch-card" aria-label={t("On your watch")}>
          <div className="mp-card-head"><h2>{t("On your watch")}</h2><span className="mp-grow" />{status && <small>{t("Checked {time}", { time: new Date(status.checkedAt).toLocaleTimeString(language() === "en" ? [] : locale(), { hour: "numeric", minute: "2-digit" }) })}</small>}</div>
          {status?.copy?.state === "failed" && <p className="mp-problem" role="alert">{status.copy.message ?? t("The copy stopped.")}</p>}
          {task && task.state !== "complete" && (
            <div className="mp-task">
              <div className="mp-task-row">
                <span className="mp-task-icon"><MapsIcon name="wifi" size={17} /></span>
                <span><b>{task.label ?? t("Map download")}</b><small>{t("{done} of {size}", { done: bytes(task.downloadedBytes), size: bytes(task.totalBytes) })} · {t("Watch Wi-Fi")}</small></span>
                <span className="mp-tag" data-state={task.state}>{task.state === "queued" ? t("Waiting for Wi-Fi") : task.state === "downloading" ? t("Downloading") : task.state === "failed" ? t("Failed ({code})", { code: String(task.errorCode) }) : t("Unknown")}</span>
                <button type="button" className="btn btn-glass" onClick={() => void cancelAreas(task.id).then(setStatus, (e) => setProblem(said(e)))}>{t("Cancel")}</button>
              </div>
              <div className="mp-bar" role="progressbar" aria-label={t("Map download progress")} aria-valuemin={0} aria-valuemax={100} aria-valuenow={task.totalBytes ? Math.round((task.downloadedBytes / task.totalBytes) * 100) : 0}>
                <span style={{ width: `${task.totalBytes ? (task.downloadedBytes / task.totalBytes) * 100 : 0}%` }} />
              </div>
              <small className="mp-note">{t("The watch downloads on its own Wi-Fi, even with C-LINK closed. Keep it charging.")}</small>
            </div>
          )}
          {doneNote && !task && (
            <div className="mp-done">
              <span className="mp-done-icon"><MapsIcon name="check" size={17} /></span>
              <span><b>{doneNote.title}</b><small>{doneNote.line}</small></span>
              <button type="button" className="btn btn-glass" onClick={() => setDoneNote(null)}>{t("Plan more")}</button>
            </div>
          )}
          {status?.history.length ? (
            <ul className="mp-history">
              {status.history.map((h) => (
                <li key={h.id}>
                  <span className="mp-task-icon"><MapsIcon name={h.via === "wifi" ? "wifi" : "usb"} size={16} /></span>
                  <span><b>{t("{name} is on your watch", { name: h.label })}</b><small>{h.fileCount === 1 ? t("1 map file") : t("{n} map files", { n: h.fileCount })} · {bytes(h.sizeBytes)} · {h.via === "wifi" ? t("Watch Wi-Fi") : t("USB cable")} · {shortDate(h.at)}</small></span>
                  <button type="button" className="mp-ib" aria-label={t("Remove from watch")} title={watch?.usb ? t("Remove from watch") : t("Plug the watch in to remove maps")} disabled={!watch?.usb}
                    onClick={() => { if (confirm(t("Remove {name} from the watch?", { name: h.label }))) void removeAreas(h.id).then((next) => { setStatus(next); readWatch(); }, (e) => setProblem(said(e))); }}><MapsIcon name="trash" size={16} /></button>
                </li>
              ))}
            </ul>
          ) : !task && <p className="mp-note">{t("Map areas you send from here show up here.")}</p>}
        </section>

        {(() => {
          const failKey = status?.download?.state === "failed" ? `${status.download.label}:${status.download.message ?? ""}` : null;
          const showFail = Boolean(failKey && failKey !== dismissedFail);
          return status && (status.saved.length > 0 || showFail) ? (
            <section className="card card-pad mp-on-watch-card" aria-label={t("On this computer")}>
              <div className="mp-card-head">
                <h2>{t("On this computer")}</h2><span className="mp-grow" />
                {showFail && <button type="button" className="mp-ib" aria-label={t("Close")} onClick={() => setDismissedFail(failKey)}><MapsIcon name="close" size={15} /></button>}
              </div>
              {showFail && <p className="mp-problem" role="alert">{status.download?.message ?? t("The download stopped. Try again.")}</p>}
              {status.saved.length > 0 && (
                <ul className="mp-history">
                  {status.saved.map((s) => (
                    <li key={s.id}>
                      <span className="mp-task-icon"><MapsIcon name="download" size={16} /></span>
                      <span><b>{s.label}</b><small>{s.fileCount === 1 ? t("1 map file") : t("{n} map files", { n: s.fileCount })} · {bytes(s.sizeBytes)} · {shortDate(s.at)}</small></span>
                      <button type="button" className="btn btn-glass mp-sm" title={watch?.usb ? undefined : t("Plug the watch in to copy maps")} disabled={!watch?.usb || busy || copying || downloading}
                        onClick={() => void runSaved(() => copySavedAreas(s.id))}><MapsIcon name="usb" size={14} />{t("Copy to watch")}</button>
                      <button type="button" className="mp-ib" aria-label={t("Delete {name} from this computer", { name: s.label })} title={t("Delete from this computer")} disabled={busy || copying || downloading}
                        onClick={() => void runSaved(() => deleteSavedAreas(s.id))}><MapsIcon name="trash" size={16} /></button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          ) : null;
        })()}
      </div>

      <aside className="mp-areas-side" aria-label={t("Map plan")}>
        <section className="card card-pad mp-watch-card" aria-label={t("Watch")}>
          <div className="mp-watch-row">
            <span className="mp-watch-icon"><MapsIcon name="watch" size={22} /></span>
            <span><b>{watch?.name ?? t("No watch")}<i data-on={watch && (watch.linked || watch.usb) ? "" : undefined} aria-hidden="true" /></b><small>{!watch ? t("Turn on Local mode or plug the watch in") : [watchLine(watch), watch.battery != null && `${watch.battery}%${watch.charging ? ` · ${t("charging")}` : ""}`].filter(Boolean).join(" · ")}</small></span>
          </div>
          {watch?.storage && <StorageBar storage={watch.storage} />}
          {pickModel && status && (
            <Select field className="mp-select" aria-label={t("Watch model")} value={model ?? ""} onChange={(e) => {
              const next = e.target.value || null;
              setProblem(null); setChosen(next);
              if (next) void pickLastWatch(next).catch(() => undefined);
            }}>
              <option value="" disabled>{t("Pick your watch")}</option>
              {status.pickable.map((name) => <option key={name} value={name}>{name}</option>)}
            </Select>
          )}
        </section>

        <section className="card card-pad mp-plan" aria-label={t("Plan")}>
          <div className="mp-plan-block">
            <span className="mp-label">{t("How the maps get to the watch")}</span>
            <div className="seg mp-seg" role="group" aria-label={t("How the maps get to the watch")}>
              <button type="button" aria-pressed={via === "wifi"} onClick={() => setVia("wifi")}><MapsIcon name="wifi" size={15} />{t("Watch Wi-Fi")}</button>
              <button type="button" aria-pressed={via === "usb"} onClick={() => setVia("usb")}><MapsIcon name="usb" size={15} />{t("USB cable")}</button>
            </div>
            <small className="mp-note">{via === "wifi" ? t("The watch downloads the maps itself from COROS on its saved Wi-Fi. Nothing big goes through this computer.") : toComputer ? t("This computer downloads the maps now. Copy them to the watch whenever it's plugged in.") : t("This computer downloads the maps, then copies them onto the plugged-in watch.")}</small>
          </div>
          <div className="mp-plan-block">
            <div className="mp-card-head"><h2>{t("Selected areas")}</h2><small>{picked.length} / {MAX_AREA_TILES}</small><span className="mp-grow" />
              {picked.length > 6 && <button type="button" className="mp-link" onClick={() => setShowAll((s) => !s)}>{showAll ? t("Show fewer") : t("Show all")}</button>}
              <button type="button" className="mp-link" onClick={() => setPicked([])} disabled={!picked.length}>{t("Clear")}</button></div>
            <div className="mp-cap" aria-hidden="true">{Array.from({ length: MAX_AREA_TILES }, (_, i) => <span key={i} data-on={i < picked.length ? "" : undefined} />)}</div>
            {picked.length ? (
              <ol className="mp-sel">
                {shown.map((tile, i) => (
                  <li key={key(tile)}>
                    <span className="mp-sel-n" aria-hidden="true">{i + 1}</span>
                    <span><b>{names[key(tile)] ?? "…"}</b><small>{extent(tile)}</small></span>
                    <button type="button" className="mp-ib" aria-label={t("Remove area")} onClick={() => toggle(tile)}><MapsIcon name="close" size={15} /></button>
                  </li>
                ))}
              </ol>
            ) : (
              <div className="mp-empty-sel"><MapsIcon name="map" size={22} /><b>{t("No areas yet")}</b><small>{t("Search for a place or click squares on the map. Each square is one COROS map tile.")}</small></div>
            )}
          </div>
          <div className="mp-size">
            <span><b>{via === "usb" && preview?.neededBytes != null ? t("To copy") : t("Download size")}</b><small>{needsModel && picked.length ? t("Pick your watch to see the size") : checking ? t("Asking COROS…") : preview ? `${preview.fileCount === 1 ? t("1 map file") : t("{n} map files", { n: preview.fileCount })}${free != null ? ` · ${t("{size} free on the watch", { size: bytes(free) })}` : ""}` : picked.length ? " " : t("Pick areas to see the size")}</small></span>
            <b className="mp-size-big">{preview ? bytes(needed) : "–"}</b>
          </div>
          {tooBig && <p className="mp-problem">{t("More than the watch's free space. Remove some areas or make room first.")}</p>}
          {via === "wifi" && (
            <div className="mp-checks">
              <span className="mp-label">{t("Before the watch downloads")}</span>
              <ul>
                <Check ok={Boolean(watch?.linked)} label={t("Watch linked over Bluetooth")} />
                <Check ok={null} label={t("Saved Wi-Fi network on the watch")} />
                <Check ok={status?.readiness ? status.readiness.ready : null} label={status?.readiness && !status.readiness.ready ? status.readiness.reasons[0] : t("No USB cable, no activity running")} />
                <Check ok={watch?.charging ?? null} label={t("Charging")} note={t("Recommended")} />
              </ul>
            </div>
          )}
          {copying && status?.copy ? (
            <div className="mp-copy">
              <div className="mp-copy-head"><span>{t("Copying {name}", { name: status.copy.label })}</span><b>{status.copy.totalBytes ? Math.round((status.copy.copiedBytes / status.copy.totalBytes) * 100) : 0}%</b></div>
              <div className="mp-bar" role="progressbar" aria-label={t("Copy progress")} aria-valuemin={0} aria-valuemax={100} aria-valuenow={status.copy.totalBytes ? Math.round((status.copy.copiedBytes / status.copy.totalBytes) * 100) : 0}>
                <span style={{ width: `${status.copy.totalBytes ? (status.copy.copiedBytes / status.copy.totalBytes) * 100 : 0}%` }} />
              </div>
              <small>{t("{n} of {total} files · {copied} of {size}", { n: status.copy.filesDone, total: status.copy.files, copied: bytes(status.copy.copiedBytes), size: bytes(status.copy.totalBytes) })}</small>
              <div className="mp-copy-foot"><small>{t("Keep the watch connected until the copy finishes.")}</small><button type="button" className="btn btn-glass" onClick={() => void cancelAreas().then(setStatus, (e) => setProblem(said(e)))}>{t("Cancel")}</button></div>
            </div>
          ) : downloading && status?.download ? (
            <div className="mp-copy">
              <div className="mp-copy-head"><span>{t("Downloading {name}", { name: status.download.label })}</span><b>{status.download.totalBytes ? Math.round((status.download.copiedBytes / status.download.totalBytes) * 100) : 0}%</b></div>
              <div className="mp-bar" role="progressbar" aria-label={t("Map download progress")} aria-valuemin={0} aria-valuemax={100} aria-valuenow={status.download.totalBytes ? Math.round((status.download.copiedBytes / status.download.totalBytes) * 100) : 0}>
                <span style={{ width: `${status.download.totalBytes ? (status.download.copiedBytes / status.download.totalBytes) * 100 : 0}%` }} />
              </div>
              <small>{t("{n} of {total} files · {copied} of {size}", { n: status.download.filesDone, total: status.download.files, copied: bytes(status.download.copiedBytes), size: bytes(status.download.totalBytes) })}</small>
              <div className="mp-copy-foot"><span /><button type="button" className="btn btn-glass" onClick={() => void cancelAreas().then(setStatus, (e) => setProblem(said(e)))}>{t("Cancel")}</button></div>
            </div>
          ) : toComputer ? (
            <>
              <button type="button" className="btn btn-primary mp-wide" onClick={() => void start()} disabled={ctaOff}>
                <MapsIcon name="download" size={16} />{busy ? t("Starting…") : t("Download to this computer")}
              </button>
              <small className="mp-note mp-center">{t("No watch needed. Plug it in later to copy them over.")}</small>
            </>
          ) : !linkReady ? (
            <div className="mp-connect">
              <div><MapsIcon name="watch" size={17} /><b>{t("Link the watch first")}</b></div>
              <small>{watch?.linkNote ?? t("Map areas go to the watch over Bluetooth. Turn on Local mode on the Watch page to link it to this computer.")}</small>
              <button type="button" className="btn btn-glass" onClick={() => navigate("/watch")}>{t("Open Watch")}</button>
            </div>
          ) : (
            <>
              <button type="button" className="btn btn-primary mp-wide" onClick={() => void start()} disabled={ctaOff}>
                <MapsIcon name={via === "wifi" ? "wifi" : "usb"} size={16} />{busy ? t("Starting…") : via === "wifi" ? t("Send to watch") : t("Copy to watch")}
              </button>
              <small className="mp-note mp-center">{via === "wifi" ? t("The watch starts when it's on Wi-Fi and idle.") : t("Only files the watch doesn't have yet are copied.")}</small>
            </>
          )}
          {problem && <p className="mp-problem" role="alert">{problem}</p>}
        </section>
      </aside>
    </div>
  );
}

function Check({ ok, label, note }: { ok: boolean | null; label: string; note?: string }) {
  return (
    <li data-ok={ok === true ? "" : undefined} data-bad={ok === false ? "" : undefined}>
      <span aria-hidden="true"><MapsIcon name={ok === false ? "warn" : ok ? "check" : "info"} size={14} /></span>
      <span>{label}</span>{note && <small>{note}</small>}
    </li>
  );
}
