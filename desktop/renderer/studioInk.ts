// What a layer draws, for Align, Distribute and Baseline, rewritten from CorosLink's measureSelectionInk
// (WatchfaceEditor.tsx): each layer drawn alone on a clear face, its shadows left out (and its strokes, for
// Baseline), and the box of the pixels that show. A layer's box is the slot the watch reserves, so lining up boxes
// leaves the text off by the slot's padding; lining up ink is what CorosLink did.
import { makeWatchfaceDragForegroundDesign } from "../watchface/engine/watchfaceDragIsolation";
import type { WatchfacePreviewScenario } from "../watchface/engine/watchfaceSimulation";
import { editMode, layersOf, masterSize, renderFaceCanvas, type Design, type EditorLayer, type FaceSource, type Mode, type SpotChoice } from "./studioFace";
import { movingWith, withoutLayers } from "./studioDrag";
import type { Ink } from "./studioEdits";
import { inkIn, type Box } from "./studioSnap";

export interface InkOptions {
  scenario?: WatchfacePreviewScenario;
  choice?: SpotChoice;
  /** Keep the layers' strokes in what's measured (Align and Distribute do; Baseline measures the glyphs alone). */
  strokes: boolean;
  /** Keep shadows and other effects too: everything the face shows of the layer (the placement check). */
  effects?: boolean;
  /** Measure the layers that share its place on the watch with it, as a drag lifts them (default). Off: it alone. */
  lift?: boolean;
  /** Whether the result is still wanted: measuring stops between drawings once it's false. */
  live?: () => boolean;
}

/**
 * Each layer's ink in master px. One drawing per layer, at the master so nothing is lost to scaling, with the window
 * free between drawings. A layer that draws nothing alone (hidden, empty) is left out, so it keeps its box.
 */
export async function measureInk(source: FaceSource, root: Design, mode: Mode, layers: EditorLayer[], o: InkOptions): Promise<Ink | null> {
  const size = masterSize(source, mode);
  const all = layersOf(source, root, mode);
  const out = new Map<string, Box>();
  for (const layer of layers) {
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    if (o.live && !o.live()) return null;
    // With the layers that share its place on the watch (a status icon's states), as a drag lifts them.
    const keep = new Set((o.lift === false ? [layer] : movingWith(source, root, mode, [layer])).map((l) => l.id));
    const others = all.filter((l) => !keep.has(l.id) && l.kind !== "background");
    const alone = (d: Design): Design => ({
      ...makeWatchfaceDragForegroundDesign(withoutLayers(d, others)),
      ...(o.effects ? {} : { layerEffects: {} }), ...(o.strokes ? {} : { layerStrokes: {} }),
    });
    const canvas = await renderFaceCanvas(source, editMode(root, mode, alone), mode, size, o.scenario, false, o.choice).catch(() => null);
    if (!canvas) continue;
    const pixels = canvas.getContext("2d")!.getImageData(0, 0, size, size).data;
    const ink = inkIn(pixels, size, size, { x0: 0, y0: 0, x1: size, y1: size });
    if (ink) out.set(layer.id, ink);
  }
  return out;
}
