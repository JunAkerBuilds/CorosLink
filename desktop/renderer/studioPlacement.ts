// The placement check: every layer sits in the exported face where the preview shows it, still does after it moves,
// and the picture a drag carries starts where the layer is. One heuristic for all layers, run on a real face by
// `CLINK_SMOKE_STUDIO_PLACEMENT` (desktop/main/smokeStudioPlacement.ts), since it needs real drawing.
//
// Preview: each layer drawn alone at the master with everything it shows (strokes, shadows), its visible pixels
// (studioInk.ts). Export: the face built as Send builds it, drawn from the archive's own layout at the watch's size;
// each layer's sprites report where they paint (compiledWatchfacePixels.ts). Drag: the moving layer's sprite from
// the drag frames (studioDrag.ts).
import type { WatchfaceTarget } from "../watchface/watchfaceTargets";
import type { WatchfacePreviewScenario } from "../watchface/engine/watchfaceSimulation";
import { buildInput, renderFaceCanvas, layersOf, masterSize, rowsOf, spotsOf, allLayersOf, type Design, type EditorLayer, type FaceSource } from "./studioFace";
import { canMove, nudge, type Ink } from "./studioEdits";
import { measureInk } from "./studioInk";
import { composeDragFrames, type DragFrames } from "./studioDrag";
import { prepareSend } from "./studio";
import { compiledLook } from "./studioSend";
import { inkIn, type Box } from "./studioSnap";

/** How far apart counts as the same place, in the watch's pixels: scaling 800 px down rounds each edge. */
export const PLACEMENT_TOLERANCE = 1.5;
/** How far the check moves every layer, master px: odd amounts, so a halved or doubled move shows. */
export const PLACEMENT_MOVE = { dx: 13, dy: 7 } as const;
/** The time and readings both drawings use (the compiled preview's own sample time). */
export const PLACEMENT_SCENARIO: WatchfacePreviewScenario = { dateTime: "2026-09-13T10:08:36" };

export interface PlacementRow { stage: "as is" | "moved" | "drag" | "move" | "language"; id: string; label: string; ok: boolean; want: Box; got: Box | null; off: number }
export interface PlacementReport {
  watch: string; scale: number; rows: PlacementRow[];
  /** Layers only one side could measure (native data the compiled pass doesn't report, a layer drawing nothing). */
  onlyPreview: string[]; onlyExported: string[];
  /** The exported face as drawn from the archive (PNG data URL), to look at beside the preview. */
  exportImage?: string;
  /** The built face Send keeps for a while, to save its archive beside the report. */
  preparedId?: string;
  /** Studio's own drawing of the face at the master size, at the same time and readings (PNG data URL). */
  previewImage?: string;
}

const scaled = (b: Box, k: number): Box => ({ x0: b.x0 * k, y0: b.y0 * k, x1: b.x1 * k, y1: b.y1 * k });
const shifted = (b: Box, dx: number, dy: number): Box => ({ x0: b.x0 + dx, y0: b.y0 + dy, x1: b.x1 + dx, y1: b.y1 + dy });
/** The furthest any edge is from where it should be. */
export const edgeOff = (want: Box, got: Box) => Math.max(Math.abs(want.x0 - got.x0), Math.abs(want.y0 - got.y0), Math.abs(want.x1 - got.x1), Math.abs(want.y1 - got.y1));

/**
 * Each layer the preview measured against the export, in the watch's pixels (`scale` is watch / master). Layers one
 * side has and the other hasn't are listed apart, not failed: the compiled pass reports template sprites only.
 */
export function comparePlacement(stage: PlacementRow["stage"], preview: Ink, exported: Record<string, Box>, scale: number, labels: Map<string, string>, tolerance = PLACEMENT_TOLERANCE) {
  const rows: PlacementRow[] = [];
  for (const [id, box] of preview) {
    const got = exported[id];
    if (!got) continue;
    const want = scaled(box, scale), off = edgeOff(want, got);
    rows.push({ stage, id, label: labels.get(id) ?? id, ok: off <= tolerance, want, got, off });
  }
  return {
    rows,
    onlyPreview: [...preview.keys()].filter((id) => !exported[id]),
    onlyExported: Object.keys(exported).filter((id) => !preview.has(id)),
  };
}

/** Each layer after the move against where it was, moved by exactly that much (`tolerance` in the same pixels). */
export function compareMove(before: Ink | Record<string, Box>, after: Ink | Record<string, Box>, dx: number, dy: number, labels: Map<string, string>, tolerance: number, face = Infinity): PlacementRow[] {
  const get = (m: Ink | Record<string, Box>, id: string) => (m instanceof Map ? m.get(id) : (m as Record<string, Box>)[id]);
  const ids = before instanceof Map ? [...before.keys()] : Object.keys(before);
  return ids.flatMap((id) => {
    const was = get(before, id);
    if (!was) return [];
    // What moves past the face's edge is cut there, in both drawings.
    const to = shifted(was, dx, dy);
    const want = { x0: Math.max(0, to.x0), y0: Math.max(0, to.y0), x1: Math.min(face, to.x1), y1: Math.min(face, to.y1) };
    const got = get(after, id) ?? null;
    const off = got ? edgeOff(want, got) : Infinity;
    return [{ stage: "move" as const, id, label: labels.get(id) ?? id, ok: off <= tolerance, want, got, off }];
  });
}

/** The layers a person can pick and move, one per place on the watch (a spot's states move as one). */
function movable(source: FaceSource, design: Design): EditorLayer[] {
  const rows = rowsOf(layersOf(source, design, "current"), spotsOf(allLayersOf(source, design, "current")));
  const groups = new Set<string>();
  return rows.filter((l) => {
    if (!l.visible || !l.bounds || l.kind === "background" || !canMove(l)) return false;
    if (!l.layoutGroupId) return true;
    if (groups.has(l.layoutGroupId)) return false;
    groups.add(l.layoutGroupId);
    return true;
  });
}

/** The face built as Send builds it and drawn from the archive: each layer's ink in the watch's pixels. */
async function exportedInk(projectId: string, source: FaceSource, design: Design, watch: WatchfaceTarget) {
  const face = await prepareSend(projectId, await buildInput(source, design));
  const look = await compiledLook(face, watch);
  return { ink: look.ink, width: look.width, image: look.dataUrl, preparedId: face.id, details: face.details };
}

const LANGUAGE_DATE_RECT = /^((?!control_)[a-z_]+)_date_(month|day)_rect$/;
const rectBox = (v: string | undefined): Box | null => {
  const m = /^\{\s*(-?\d+)\s*,\s*(-?\d+)\s*,\s*(-?\d+)\s*,\s*(-?\d+)/.exec(v ?? "");
  return m ? { x0: +m[1]!, y0: +m[2]!, x1: +m[3]!, y1: +m[4]! } : null;
};

/**
 * The watch draws the date from its own language's table, the preview from English's. Each language whose month or
 * day box was English's in the template must still be English's in the export (box and alignment), at every size.
 */
export function compareLanguages(template: Record<string, Record<string, string>>, built: Record<string, Record<string, string>>): PlacementRow[] {
  const rows: PlacementRow[] = [];
  for (const [directory, config] of Object.entries(built)) {
    const was = template[directory];
    if (!was) continue;
    for (const key of Object.keys(config)) {
      const m = LANGUAGE_DATE_RECT.exec(key);
      if (!m || m[1] === "english") continue;
      const english = `english_date_${m[2]}_rect`;
      if (!was[key] || was[key] !== was[english]) continue;
      const want = rectBox(config[english]), got = rectBox(config[key]);
      if (!want) continue;
      const off = got ? edgeOff(want, got) : Infinity;
      rows.push({ stage: "language", id: `${directory}/${key}`, label: `${m[1]} ${m[2]} (${directory.replace("watchface_", "")})`, ok: config[key] === config[english], want, got, off });
    }
  }
  return rows;
}

/** Where a drag sprite's visible pixels (alpha 8 or more) are, in the frame's pixels: its crop keeps faint edges. */
async function spriteInk(s: NonNullable<DragFrames["sprite"]>): Promise<Box | null> {
  const img = new Image();
  img.src = s.src;
  await img.decode();
  const c = Object.assign(document.createElement("canvas"), { width: s.w, height: s.h });
  const x = c.getContext("2d")!;
  x.drawImage(img, 0, 0);
  const ink = inkIn(x.getImageData(0, 0, s.w, s.h).data, s.w, s.h, { x0: 0, y0: 0, x1: s.w, y1: s.h });
  return ink ? { x0: ink.x0 + s.x, y0: ink.y0 + s.y, x1: ink.x1 + s.x, y1: ink.y1 + s.y } : null;
}

/** Runs the whole check on the face (Current display): as it is, with every layer moved, and each layer's drag. */
export async function checkPlacement(projectId: string, source: FaceSource, design: Design, watch: WatchfaceTarget, say: (line: string) => void = () => {}): Promise<PlacementReport> {
  const master = masterSize(source, "current");
  const layers = movable(source, design);
  const labels = new Map(layers.map((l) => [l.id, l.label]));
  // Each layer alone (not with the layers that share its place), as the export reports it.
  const measure = (d: Design) => measureInk(source, d, "current", layers, { strokes: true, effects: true, lift: false, scenario: PLACEMENT_SCENARIO }).then((m) => m ?? new Map());

  say(`${layers.length} layers`);
  const before = await exportedInk(projectId, source, design, watch);
  // The compiled pass names a status icon by its place on the watch (bluetoothStatus), the editor by its picture.
  const key = (l: EditorLayer) => (before.ink[l.id] || !l.layoutGroupId || !before.ink[l.layoutGroupId] ? l.id : l.layoutGroupId);
  const rekey = (ink: Ink): Ink => new Map(layers.flatMap((l) => (ink.has(l.id) ? [[key(l), ink.get(l.id)!] as const] : [])));
  for (const l of layers) labels.set(key(l), l.label);
  const previewBefore = rekey(await measure(design));
  const scale = before.width / master;
  const asIs = comparePlacement("as is", previewBefore, before.ink, scale, labels);
  say("as is measured");
  const configs = (d: { resolutions: Array<{ directory: string; config: Record<string, string> }> }) =>
    Object.fromEntries(d.resolutions.map((r) => [r.directory, r.config]));
  const languages = compareLanguages(configs(source.details), configs(before.details));

  const moved = layers.reduce((d, l) => nudge(d, l, PLACEMENT_MOVE.dx, PLACEMENT_MOVE.dy), design);
  const previewAfter = rekey(await measure(moved));
  const after = await exportedInk(projectId, source, moved, watch);
  const movedRows = comparePlacement("moved", previewAfter, after.ink, scale, labels).rows;
  // The preview moves by exactly the move; the export by the move at the watch's size.
  const previewMoves = compareMove(previewBefore, previewAfter, PLACEMENT_MOVE.dx, PLACEMENT_MOVE.dy, labels, 1, master).map((r) => ({ ...r, label: `${r.label} (preview)` }));
  const exportMoves = compareMove(before.ink, after.ink, PLACEMENT_MOVE.dx * scale, PLACEMENT_MOVE.dy * scale, labels, PLACEMENT_TOLERANCE, before.width).map((r) => ({ ...r, label: `${r.label} (export)` }));
  say("moved measured");

  // The drag carries the layer's own pixels from where it is: the sprite's visible pixels are where the layer is,
  // measured with the layers a drag lifts along with it.
  const lifted = await measureInk(source, design, "current", layers, { strokes: true, effects: true, scenario: PLACEMENT_SCENARIO }).then((m) => m ?? new Map());
  const drag: PlacementRow[] = [];
  for (const l of layers) {
    const want = lifted.get(l.id);
    if (!want) continue;
    // One layer that never finishes drawing mustn't stall the check: it's reported as missing.
    const frames = await Promise.race([
      composeDragFrames(source, design, "current", [l], master, PLACEMENT_SCENARIO).catch(() => null),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 20_000)),
    ]);
    const got = frames?.sprite ? await spriteInk(frames.sprite) : null;
    const off = got ? edgeOff(want, got) : Infinity;
    drag.push({ stage: "drag", id: key(l), label: l.label, ok: off <= 1, want, got, off });
  }
  say("drag measured");

  return { watch: watch.label, scale, rows: [...asIs.rows, ...languages, ...movedRows, ...previewMoves, ...exportMoves, ...drag], onlyPreview: asIs.onlyPreview, onlyExported: asIs.onlyExported, exportImage: before.image, preparedId: before.preparedId,
    previewImage: (await renderFaceCanvas(source, design, "current", master, PLACEMENT_SCENARIO).catch(() => null))?.toDataURL("image/png") };
}
