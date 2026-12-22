import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createCompiledPixelChecks } from "./compiledWatchfacePixels";

/** A one-row sprite, given as its alphas; the stub canvas hands them back as pixels. */
const row = (...alphas: number[]) => ({ alphas }) as unknown as CanvasImageSource;

beforeEach(() => {
  vi.stubGlobal("document", {
    createElement: () => {
      let alphas: number[] = [];
      return {
        width: 0, height: 0,
        getContext: () => ({
          drawImage: (image: { alphas: number[] }) => { alphas = image.alphas; },
          getImageData: () => ({ data: alphas.flatMap((a) => [255, 255, 255, a]) }),
        }),
      };
    },
  });
});
afterEach(() => vi.unstubAllGlobals());

/** Draws each sprite in the middle of a 40 px dial and returns the checks. */
function look(...sprites: Array<[layer: string, x: number, alphas: number[]]>) {
  const checks = createCompiledPixelChecks(40, 40);
  for (const [layer, x, alphas] of sprites) checks.sprite(layer, row(...alphas), x, 20, alphas.length, 1);
  return checks.list();
}

describe("compiled pixel checks", () => {
  it("lets the soft rims of one layer's digits meet", () => {
    expect(look(["seconds", 15, [255, 255, 60]], ["seconds", 17, [60, 255, 255]])).toEqual([]);
    expect(look(["seconds", 15, [255, 255]], ["seconds", 16, [60, 255]])).toEqual([]);
  });

  it("still flags one layer's digits when their bodies overlap", () => {
    expect(look(["seconds", 15, [255, 255]], ["seconds", 16, [255, 255]])).toEqual([{ kind: "overlap", layers: ["seconds"] }]);
  });

  it("remembers a body under a rim for the layer's next digit", () => {
    expect(look(["steps", 15, [255]], ["steps", 15, [60]], ["steps", 15, [255]])).toEqual([{ kind: "overlap", layers: ["steps"] }]);
  });

  it("flags any painted contact between two layers", () => {
    expect(look(["minutes", 15, [255, 60]], ["seconds", 16, [60, 255]])).toEqual([{ kind: "overlap", layers: ["minutes", "seconds"] }]);
  });
});
