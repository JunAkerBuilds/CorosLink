import { describe, expect, it } from "vitest";
import { compareMove, comparePlacement, edgeOff, PLACEMENT_TOLERANCE } from "./studioPlacement";

const labels = new Map([["hours", "Hours"], ["day", "Day"]]);

describe("the placement check", () => {
  it("measures how far the furthest edge is", () => {
    expect(edgeOff({ x0: 0, y0: 0, x1: 10, y1: 10 }, { x0: 1, y0: -2, x1: 10, y1: 10.5 })).toBe(2);
  });

  it("passes a layer the export draws where the preview does, at the watch's size", () => {
    const preview = new Map([["hours", { x0: 100, y0: 200, x1: 300, y1: 400 }]]);
    const r = comparePlacement("as is", preview, { hours: { x0: 57, y0: 113, x1: 170, y1: 227 } }, 454 / 800, labels);
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]).toMatchObject({ id: "hours", label: "Hours", ok: true });
    expect(r.rows[0]!.off).toBeLessThanOrEqual(PLACEMENT_TOLERANCE);
  });

  // The user's report: the day's 日 drawn over its digits on the watch, beside them in the preview.
  it("fails a layer the export draws elsewhere, and lists what only one side measured", () => {
    const preview = new Map([["day", { x0: 400, y0: 400, x1: 500, y1: 480 }], ["steps", { x0: 0, y0: 0, x1: 5, y1: 5 }]]);
    const r = comparePlacement("as is", preview, { day: { x0: 200, y0: 200, x1: 270, y1: 240 }, weather: { x0: 0, y0: 0, x1: 1, y1: 1 } }, 0.5, labels);
    expect(r.rows[0]).toMatchObject({ id: "day", ok: false, off: 20 });
    expect(r.onlyPreview).toEqual(["steps"]);
    expect(r.onlyExported).toEqual(["weather"]);
  });

  it("checks a move lands exactly that far, and flags a layer that stayed or vanished", () => {
    const before = new Map([["hours", { x0: 0, y0: 0, x1: 10, y1: 10 }], ["day", { x0: 50, y0: 50, x1: 60, y1: 60 }]]);
    const after = new Map([["hours", { x0: 13, y0: 7, x1: 23, y1: 17 }]]);
    const rows = compareMove(before, after, 13, 7, labels, 1);
    expect(rows.find((r) => r.id === "hours")!.ok).toBe(true);
    expect(rows.find((r) => r.id === "day")).toMatchObject({ ok: false, got: null });
    expect(compareMove({ hours: { x0: 0, y0: 0, x1: 10, y1: 10 } }, { hours: { x0: 0, y0: 0, x1: 10, y1: 10 } }, 13, 7, labels, 1)[0]!.ok).toBe(false);
  });
});

describe("the language check", () => {
  it("flags a language that drew the date from its own box when the template shared English's", async () => {
    const { compareLanguages } = await import("./studioPlacement");
    const template = { watchface_260x260: { english_date_day_rect: "{189,194,210,216,left|vcenter}", chinese_date_day_rect: "{189,194,210,216,left|vcenter}", germany_date_day_rect: "{1,1,2,2}" } };
    const built = { watchface_260x260: { english_date_day_rect: "{54,131,116,180,right|vcenter}", chinese_date_day_rect: "{74,130,136,179,left|vcenter}", germany_date_day_rect: "{5,5,6,6}" } };
    const rows = compareLanguages(template, built);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ stage: "language", ok: false, off: 20 });
    built.watchface_260x260.chinese_date_day_rect = built.watchface_260x260.english_date_day_rect;
    expect(compareLanguages(template, built)[0]!.ok).toBe(true);
  });
});
