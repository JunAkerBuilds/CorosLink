import { describe, expect, it, vi } from "vitest";
import { makeDefaultDesign } from "../watchface/engine/watchfaceBackground";
import type { CorosWatchfaceDesignSprite } from "../watchface/types";
import { pngSizeOf, shrinkOversizedPictures, sizeWithin } from "./studioImageLimit";

/** A PNG data URL that is only its header: enough to say its size. */
function png(width: number, height: number): string {
  const head = new Uint8Array(24);
  head.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  new DataView(head.buffer).setUint32(16, width);
  new DataView(head.buffer).setUint32(20, height);
  return `data:image/png;base64,${btoa(String.fromCharCode(...head))}`;
}
const sprite = (id: string, dataUrl: string, sourceWidth: number, sourceHeight: number): CorosWatchfaceDesignSprite => ({
  id, dataUrl, sourceWidth, sourceHeight, width: 3415.48, height: 1138.51, x: 399, y: 641, scale: 0.2, rotation: 0,
  crop: { x: 0.1, y: 0, width: 0.5, height: 1 },
} as CorosWatchfaceDesignSprite);
const redraw = () => vi.fn(async (_: string, size: { width: number; height: number }) => png(size.width, size.height));

describe("picture size limit", () => {
  it("reads a PNG's size from its header", () => {
    expect(pngSizeOf(png(9984, 3664))).toEqual({ width: 9984, height: 3664 });
    expect(pngSizeOf("data:image/jpeg;base64,AAAA")).toBeNull();
  });

  it("scales the long side to 1600 and leaves what fits", () => {
    expect(sizeWithin({ width: 9984, height: 3664 })).toEqual({ width: 1600, height: 587 });
    expect(sizeWithin({ width: 1600, height: 1600 })).toBeNull();
    expect(sizeWithin({ width: 600, height: 597 })).toBeNull();
  });

  it("shrinks an oversized image layer and keeps its place, size and crop", async () => {
    const big = sprite("logo", png(9984, 3664), 9984, 3664), small = sprite("pattern", png(600, 597), 600, 597);
    const design = { ...makeDefaultDesign(), designSprites: [big, small] };
    const shrink = redraw();
    const next = await shrinkOversizedPictures(design, shrink);
    expect(shrink).toHaveBeenCalledTimes(1);
    expect(next.designSprites[0]).toEqual({ ...big, dataUrl: png(1600, 587), sourceWidth: 1600, sourceHeight: 587 });
    expect(next.designSprites[1]).toBe(small);
  });

  it("goes by the picture's own size, not the size the layer says", async () => {
    const design = { ...makeDefaultDesign(), designSprites: [sprite("a", png(4000, 2000), 400, 200)] };
    expect((await shrinkOversizedPictures(design, redraw())).designSprites[0]).toMatchObject({ sourceWidth: 1600, sourceHeight: 800 });
  });

  it("shrinks the background picture and the Always-on screen's layers, each picture once", async () => {
    const logo = png(9984, 3664);
    const design = {
      ...makeDefaultDesign(), artwork: { dataUrl: png(3200, 1600), width: 3200, height: 1600 }, designSprites: [sprite("logo", logo, 9984, 3664)],
      modeDesigns: { aod: { designSprites: [sprite("logo-aod", logo, 9984, 3664)] } },
    } as ReturnType<typeof makeDefaultDesign>;
    const shrink = redraw();
    const next = await shrinkOversizedPictures(design, shrink);
    expect(shrink).toHaveBeenCalledTimes(2);
    expect(next.artwork).toEqual({ dataUrl: png(1600, 800), width: 1600, height: 800 });
    expect(next.modeDesigns?.aod?.designSprites?.[0]).toMatchObject({ dataUrl: png(1600, 587), sourceWidth: 1600 });
  });

  it("returns the same design when nothing is over, and leaves a picture that can't be redrawn", async () => {
    const fits = { ...makeDefaultDesign(), designSprites: [sprite("a", png(800, 800), 800, 800)] };
    expect(await shrinkOversizedPictures(fits, redraw())).toBe(fits);
    const big = { ...makeDefaultDesign(), designSprites: [sprite("a", png(5000, 5000), 5000, 5000)] };
    expect(await shrinkOversizedPictures(big, async () => { throw new Error("no"); })).toBe(big);
  });
});
