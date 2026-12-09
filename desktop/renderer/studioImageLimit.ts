// Pictures a face keeps are at most PICTURE_MAX on their long side. Add → Image and Replace hold new ones to that;
// this brings a face saved with larger ones (an older build, CorosLink) down to it as the face opens.
import type { CorosWatchfaceDesignState } from "../watchface/types";
import { PICTURE_MAX } from "./studioEdits";

type Design = CorosWatchfaceDesignState;
type Size = { width: number; height: number };
/** Redraws a picture at a size, as a PNG data URL. */
export type ShrinkPicture = (dataUrl: string, size: Size) => Promise<string>;

/** A PNG data URL's own pixel size (its header), or null for anything else. */
export function pngSizeOf(dataUrl: string): Size | null {
  const at = dataUrl.indexOf(",") + 1;
  if (!/^data:image\/png;base64,/i.test(dataUrl.slice(0, at))) return null;
  try {
    const head = atob(dataUrl.slice(at, at + 32));
    if (head.length < 24 || head.slice(1, 4) !== "PNG") return null;
    const u32 = (i: number) => ((head.charCodeAt(i) << 24) | (head.charCodeAt(i + 1) << 16) | (head.charCodeAt(i + 2) << 8) | head.charCodeAt(i + 3)) >>> 0;
    return { width: u32(16), height: u32(20) };
  } catch { return null; }
}

/** The size a picture is kept at: its own, or scaled so its long side is `max`. Null when it already fits. */
export function sizeWithin(size: Size, max = PICTURE_MAX): Size | null {
  const k = max / Math.max(size.width, size.height);
  if (!(k < 1)) return null;
  return { width: Math.max(1, Math.round(size.width * k)), height: Math.max(1, Math.round(size.height * k)) };
}

/** Decoded and scaled by the browser off the screen thread (createImageBitmap), then written as a PNG. */
const shrinkInBrowser: ShrinkPicture = async (dataUrl, size) => {
  const text = atob(dataUrl.slice(dataUrl.indexOf(",") + 1));
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i);
  const bitmap = await createImageBitmap(new Blob([bytes], { type: "image/png" }), { resizeWidth: size.width, resizeHeight: size.height, resizeQuality: "high" });
  try {
    const canvas = new OffscreenCanvas(size.width, size.height);
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0);
    const blob = await canvas.convertToBlob({ type: "image/png" });
    return await new Promise<string>((done, fail) => { const r = new FileReader(); r.onload = () => done(String(r.result)); r.onerror = () => fail(r.error); r.readAsDataURL(blob); });
  } finally { bitmap.close(); }
};

/**
 * The design with every image layer and background picture over the limit scaled down to it, on the Current and
 * Always-on screens. A layer keeps its place, size and crop on the face. A picture that can't be redrawn is left as
 * it is. Returns the same design when nothing was over.
 */
export async function shrinkOversizedPictures(design: Design, shrink: ShrinkPicture = shrinkInBrowser): Promise<Design> {
  const done = new Map<string, Promise<{ dataUrl: string; size: Size } | null>>();
  const smaller = (dataUrl: unknown, kept: Size) => {
    if (typeof dataUrl !== "string") return Promise.resolve(null);
    const size = sizeWithin(pngSizeOf(dataUrl) ?? kept);
    if (!size) return Promise.resolve(null);
    let job = done.get(dataUrl);
    if (!job) done.set(dataUrl, job = shrink(dataUrl, size).then((next) => ({ dataUrl: next, size }), () => null));
    return job;
  };
  const screen = async <T extends Pick<Design, "artwork" | "designSprites">>(state: T): Promise<T> => {
    let next = state;
    const art = state.artwork ? await smaller(state.artwork.dataUrl, state.artwork) : null;
    if (art) next = { ...next, artwork: { ...state.artwork!, dataUrl: art.dataUrl, ...art.size } };
    const sprites = Array.isArray(state.designSprites) ? state.designSprites : [];
    const shrunk = await Promise.all(sprites.map((s) => smaller(s.dataUrl, { width: s.sourceWidth, height: s.sourceHeight })));
    if (shrunk.some(Boolean)) next = { ...next, designSprites: sprites.map((s, i) => (shrunk[i] ? { ...s, dataUrl: shrunk[i]!.dataUrl, sourceWidth: shrunk[i]!.size.width, sourceHeight: shrunk[i]!.size.height } : s)) };
    return next;
  };
  let next = await screen(design);
  const aod = design.modeDesigns?.aod;
  if (aod) {
    const state = await screen(aod as Pick<Design, "artwork" | "designSprites">);
    if (state !== aod) next = { ...next, modeDesigns: { ...design.modeDesigns, aod: state as typeof aod } };
  }
  return next;
}
