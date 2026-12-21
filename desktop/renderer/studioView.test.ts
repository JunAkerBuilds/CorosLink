import { describe, expect, it } from "vitest";
import { FIT, panBy, wheelZoom, ZOOM, zoomAt, zoomStep } from "./studioView";

describe("the Studio canvas's zoom", () => {
  it("keeps the point under the pointer where it is", () => {
    const at = { x: 120, y: -80 }, view = zoomAt(FIT, 3, at, 460);
    // A point of the face, before and after: (screen - pan) / zoom.
    expect((at.x - view.x) / view.zoom).toBeCloseTo(at.x);
    expect((at.y - view.y) / view.zoom).toBeCloseTo(at.y);
  });
  it("keeps it there through a pinch's many small steps", () => {
    const at = { x: 140, y: -105 };
    let view = FIT;
    for (let i = 0; i < 40; i++) view = zoomAt(view, wheelZoom(view.zoom, -4), at, 460);
    expect(view.zoom).toBeGreaterThan(4);
    expect((at.x - view.x) / view.zoom).toBeCloseTo(at.x);
    expect((at.y - view.y) / view.zoom).toBeCloseTo(at.y);
  });
  it("stays between 60% and 500%", () => {
    expect(zoomAt(FIT, 40, { x: 0, y: 0 }, 460).zoom).toBe(ZOOM.max);
    expect(zoomAt(FIT, 0.1, { x: 0, y: 0 }, 460).zoom).toBe(ZOOM.min);
  });
  it("never loses the face, and centres it again at 100%", () => {
    const far = panBy({ zoom: 5, x: 0, y: 0 }, 99999, -99999, 460);
    expect(far).toEqual({ zoom: 5, x: 1150, y: -1150 });
    expect(zoomAt(far, 1, { x: 200, y: 200 }, 460)).toEqual(FIT);
    expect(panBy(FIT, 50, 50, 460)).toEqual(FIT);
  });
  it("steps up to 500% and back down, from any zoom", () => {
    let z = 1; const seen: number[] = [];
    while (z < 5) seen.push(z = zoomStep(z, 1));
    expect(seen).toEqual([1.25, 1.5, 2, 2.5, 3, 4, 5]);
    expect(zoomStep(5, 1)).toBe(5);
    expect(zoomStep(2.2, -1)).toBe(2);
    expect(zoomStep(0.6, -1)).toBe(0.6);
  });
  it("caps a mouse wheel's notch", () => expect(wheelZoom(1, -120)).toBe(wheelZoom(1, -25)));
});
