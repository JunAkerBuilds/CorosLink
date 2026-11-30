import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { fixedMetricDigitCanvas } from "./watchfaceStudio";

// A stand-in canvas whose font draws each digit 0.45 em wide and 0.75 em tall, as a condensed face does.
beforeAll(() => {
  const context = {
    font: "", letterSpacing: "0px",
    measureText() {
      const size = Number(/(\d+(?:\.\d+)?)px/.exec(this.font)?.[1] ?? 10);
      // The fallback fonts measure differently, so the font counts as installed.
      const em = this.font.includes("Condensed") ? 0.45 : 0.5;
      return { width: size * em, actualBoundingBoxLeft: 0, actualBoundingBoxRight: size * em, actualBoundingBoxAscent: size * 0.75, actualBoundingBoxDescent: 0 };
    },
  };
  vi.stubGlobal("document", { createElement: () => ({ getContext: () => context }) });
  // The first measurement also checks the font is installed (at 72 px); measure once so the checks below see it ready.
  fixedMetricDigitCanvas({ width: 40, height: 60 }, undefined, 70, "Condensed", {}, 1);
});
afterAll(() => vi.unstubAllGlobals());

const cell = { width: 40, height: 60 };

describe("digit cells at the watch's size", () => {
  // The user's face: steps at 70 px on the 800 px master, drawn on APEX 4's 260 px tree.
  it("steps each digit by the master cell scaled, as the preview draws it", () => {
    const k = 260 / 800;
    const master = fixedMetricDigitCanvas(cell, undefined, 70, "Condensed", {}, 1);
    const watch = fixedMetricDigitCanvas(cell, undefined, 70, "Condensed", {}, k);
    // Four digits on the watch end within a pixel of where Studio shows them.
    expect(Math.abs(watch.width * 4 - master.width * k * 4)).toBeLessThanOrEqual(2);
    // Before, each 260 px cell kept a whole spare pixel a side and rounded up: about 2 px wider per digit.
    expect(watch.width).toBeLessThan(Math.ceil((70 * k * 0.45) / 0.96) + 2);
    expect(watch.fontSize).toBeCloseTo(70 * k);
  });

  it("never cuts the glyph", () => {
    const watch = fixedMetricDigitCanvas(cell, undefined, 12, "Condensed", {}, 0.3);
    expect(watch.width).toBeGreaterThanOrEqual(Math.ceil(12 * 0.3 * 0.45));
    expect(watch.height).toBeGreaterThanOrEqual(Math.ceil(12 * 0.3 * 0.75));
  });

  it("leaves the master's own cell as it was", () => {
    expect(fixedMetricDigitCanvas(cell, undefined, 70, "Condensed", {}, 1)).toEqual({ width: Math.ceil(31.5 / 0.96) + 2, height: Math.ceil(52.5 / 0.96) + 2, fontSize: 70 });
  });
});
