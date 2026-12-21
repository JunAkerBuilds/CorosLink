// How closely the Studio canvas looks at the watch: the zoom (60% to 500%) and how far the face is moved from the
// middle of the canvas, in screen pixels. Pinch and Cmd/Ctrl + scroll zoom at the pointer; the buttons at the middle.

export interface CanvasView { zoom: number; x: number; y: number }
export interface Point { x: number; y: number }

export const FIT: CanvasView = { zoom: 1, x: 0, y: 0 };
export const ZOOM = { min: 0.6, max: 5 };
const STEPS = [0.6, 0.7, 0.8, 0.9, 1, 1.25, 1.5, 2, 2.5, 3, 4, 5];

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** Keeps the face in reach: any point of it can come to the canvas's middle. At 100% and below it sits there itself. */
function kept(view: CanvasView, face: number): CanvasView {
  const zoom = clamp(view.zoom, ZOOM.min, ZOOM.max);
  if (zoom <= 1) return { zoom, x: 0, y: 0 };
  const reach = (face * zoom) / 2;
  return { zoom, x: clamp(view.x, -reach, reach), y: clamp(view.y, -reach, reach) };
}

/** Zooms so what is at `at` (from the canvas's middle) stays there. `face` is the face's size at 100%. */
export function zoomAt(view: CanvasView, zoom: number, at: Point, face: number): CanvasView {
  const next = clamp(zoom, ZOOM.min, ZOOM.max), k = next / view.zoom;
  return kept({ zoom: next, x: at.x - (at.x - view.x) * k, y: at.y - (at.y - view.y) * k }, face);
}

export const panBy = (view: CanvasView, dx: number, dy: number, face: number): CanvasView =>
  kept({ ...view, x: view.x + dx, y: view.y + dy }, face);

/** The next zoom the buttons go to. */
export function zoomStep(zoom: number, direction: 1 | -1): number {
  const past = direction > 0 ? STEPS.find((s) => s > zoom + 0.005) : [...STEPS].reverse().find((s) => s < zoom - 0.005);
  return past ?? (direction > 0 ? ZOOM.max : ZOOM.min);
}

/** One wheel or pinch event's zoom. A mouse wheel's notch is far larger than a trackpad's step, so it is capped. */
export const wheelZoom = (zoom: number, deltaY: number) => zoom * Math.exp(-clamp(deltaY, -25, 25) * 0.01);
