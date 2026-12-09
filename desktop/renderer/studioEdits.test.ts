import { describe, expect, it } from "vitest";
import { makeDefaultDesign } from "../watchface/engine/watchfaceBackground";
import { nativeDataBounds, nativeDataSize } from "../watchface/engine/nativeData";
import type { EditorLayer } from "../watchface/engine/watchfaceEditorModel";
import {
  addShadow, addStroke, align, assetKey, baseline, canMove, distribute, nudge, panelOf, replaceAsset, restoreAsset, setLocked, isLocked, setStrokes,
  setTypo, shadowsOf, strokesOf, typoOf, isPercentLayer, percentOf, setPercent, resizeBy, canResize, resizeAxis, canResizeAxis,
  rotationOf, setRotation, canRotate, chartPartBounds, moveChartPart, moveNativeIcon, moveNativeValue, nativeIconBox, nativeValueBox,
} from "./studioEdits";

const base = () => ({ ...makeDefaultDesign(), staticSeparators: { colon: { enabled: true, x: 400, y: 300, size: 80, color: "#ffffff" }, dateSlash: { enabled: false, x: 0, y: 0, size: 20, color: "#ffffff" } } });

function layer(partial: Partial<EditorLayer> & { id: string }): EditorLayer {
  return {
    kind: "time", label: partial.id, visible: true, canHide: true, present: true,
    bounds: { id: partial.id, label: partial.id, x0: 100, y0: 100, x1: 200, y1: 160 },
    capabilities: { position: true, color: true, scale: true, font: true, stroke: true, effects: true },
    ...partial,
  };
}

describe("studio inspector edits", () => {
  it("opens the panel each kind of layer needs", () => {
    const d = base();
    expect(panelOf(layer({ id: "hours", timePartId: "hours" }), d)).toBe("time");
    expect(panelOf(layer({ id: "heartRate", kind: "metric", metricId: "heartRate" }), d)).toBe("metric");
    expect(panelOf(layer({ id: "weekday", kind: "weekday" }), d)).toBe("date");
    expect(panelOf(layer({ id: "native:weather_temp", kind: "metric", nativeDataId: "weather_temp" }), d)).toBe("native");
    expect(panelOf(layer({ id: "native:chart", kind: "metric", nativeDataId: "chart" }), d)).toBe("chart");
    expect(panelOf(layer({ id: "configAsset:config:bt_icon", kind: "configAsset", configAssetId: "config:bt_icon" }), d)).toBe("image");
    expect(panelOf(layer({ id: "background", kind: "background" }), d)).toBe("background");
  });

  it("resizes from a canvas corner through whatever sizes the layer", () => {
    const d = base();
    const colon = layer({ id: "staticColon", kind: "separators", staticSeparatorId: "colon", capabilities: { position: true, color: true, scale: true, font: false } });
    expect(resizeBy(d, colon, 1.5, null)!.staticSeparators.colon.size).toBe(120);
    expect(canResize(d, colon, null)).toBe(true);
    expect(canResize(setLocked(d, colon, true), colon, null)).toBe(false);
    const shape = layer({ id: "el", kind: "configAsset", backgroundElementId: "r1" });
    const withRect = { ...d, backgroundElements: [{ id: "r1", kind: "rect" as const, x: 0, y: 0, rotation: 0, width: 100, height: 40, cornerRadius: 0, fill: "#fff" }] };
    expect(resizeBy(withRect, shape, 0.5, null)!.backgroundElements![0]).toMatchObject({ width: 50, height: 20 });
    expect(resizeBy(d, layer({ id: "x", kind: "configAsset" }), 2, null)).toBeNull();
  });

  it("resizes the template's own PNG weekday by its box", () => {
    const d = { ...base(), fontFamily: "", dateStyles: {} } as ReturnType<typeof base>;
    const files = Array.from({ length: 7 }, (_, i) => ({ path: `w/${i}.png`, width: 60, height: 24 }));
    const resolution = { config: { english_date_week_font: "w" }, spriteFolders: [{ folder: "w", kind: "week", files }] } as never;
    const weekday = layer({ id: "weekday", kind: "weekday" });
    const big = resizeBy(d, weekday, 1.5, resolution)!;
    expect(big.dateStyles?.weekday).toMatchObject({ width: 90, height: 36 });
    expect(canResize(d, weekday, resolution)).toBe(true);
  });

  it("moves a layer wherever the design keeps its place", () => {
    let d = base();
    const hours = layer({ id: "hours", timePartId: "hours", layoutGroupId: "hours" });
    d = nudge(nudge(d, hours, 4, -2), hours, 1, 1);
    expect(d.layoutOffsets.hours).toEqual({ dx: 5, dy: -1 });
    const colon = layer({ id: "staticColon", kind: "separators", staticSeparatorId: "colon", capabilities: { position: true, color: true, scale: true, font: false } });
    expect(canMove(colon)).toBe(true);
    expect(nudge(d, colon, 10, 0).staticSeparators.colon.x).toBe(410);
    const fixed = layer({ id: "x", kind: "configAsset", capabilities: { position: false, color: false, scale: false, font: false } });
    expect(canMove(fixed)).toBe(false);
    expect(nudge(d, fixed, 10, 10)).toBe(d);
  });

  it("aligns one layer to the face and several to each other", () => {
    const a = layer({ id: "a", layoutGroupId: "a", bounds: { id: "a", label: "a", x0: 100, y0: 100, x1: 200, y1: 160 } });
    const b = layer({ id: "b", layoutGroupId: "b", bounds: { id: "b", label: "b", x0: 300, y0: 400, x1: 340, y1: 420 } });
    expect(align(base(), [a], "centerX", 800).layoutOffsets.a).toEqual({ dx: 250, dy: 0 });
    const both = align(base(), [a, b], "left", 800);
    expect(both.layoutOffsets.a).toBeUndefined();
    expect(both.layoutOffsets.b).toEqual({ dx: -200, dy: 0 });
  });

  it("spaces three layers evenly", () => {
    const at = (id: string, x0: number) => layer({ id, layoutGroupId: id, bounds: { id, label: id, x0, y0: 0, x1: x0 + 20, y1: 20 } });
    const d = distribute(base(), [at("a", 0), at("b", 30), at("c", 100)], "x");
    expect(d.layoutOffsets.b).toEqual({ dx: 20, dy: 0 });
  });

  // Must not regress (CorosLink's applyInkLayout): Align and Distribute line up what the layers draw, not their slots.
  it("aligns and spaces the visible ink, and a layer without ink by its box", () => {
    const a = layer({ id: "a", layoutGroupId: "a", bounds: { id: "a", label: "a", x0: 100, y0: 100, x1: 200, y1: 160 } });
    const b = layer({ id: "b", layoutGroupId: "b", bounds: { id: "b", label: "b", x0: 300, y0: 400, x1: 340, y1: 420 } });
    const ink = new Map([["a", { x0: 120, y0: 110, x1: 180, y1: 150 }], ["b", { x0: 305, y0: 402, x1: 330, y1: 418 }]]);
    expect(align(base(), [a, b], "left", 800, ink).layoutOffsets.b).toEqual({ dx: -185, dy: 0 });
    expect(align(base(), [a], "centerX", 800, ink).layoutOffsets.a).toEqual({ dx: 250, dy: 0 });
    expect(align(base(), [a], "left", 800, ink).layoutOffsets.a).toEqual({ dx: -120, dy: 0 });
    expect(align(base(), [a], "left", 800, new Map()).layoutOffsets.a).toEqual({ dx: -100, dy: 0 });
    const at = (id: string, x0: number, w: number) => layer({ id, layoutGroupId: id, bounds: { id, label: id, x0, y0: 0, x1: x0 + w, y1: 20 } });
    // By centres: "b" starts before "c" but its centre is after, so "b" is last and "c" goes in the middle.
    const d = distribute(base(), [at("a", 0, 20), at("b", 10, 200), at("c", 40, 20)], "x");
    expect(d.layoutOffsets.a).toBeUndefined();
    expect(d.layoutOffsets.b).toBeUndefined();
    expect(d.layoutOffsets.c).toEqual({ dx: -35, dy: 0 });
  });

  // Must not regress (CorosLink's glyphBaselineMovements): digits sit on the tallest one's line, colons centre on it.
  it("sits glyphs on one baseline and centres a colon beside them", () => {
    const hours = layer({ id: "hours", layoutGroupId: "hours" });
    const minutes = layer({ id: "minutes", layoutGroupId: "minutes" });
    const colon = layer({ id: "colon", label: "Colon", staticSeparatorId: "colon", layoutGroupId: undefined });
    const ink = new Map([
      ["hours", { x0: 0, y0: 100, x1: 50, y1: 200 }],
      ["minutes", { x0: 60, y0: 120, x1: 110, y1: 190 }],
      ["colon", { x0: 52, y0: 100, x1: 58, y1: 140 }],
    ]);
    const d = baseline(base(), [hours, minutes, colon], ink);
    expect(d.layoutOffsets.hours).toBeUndefined();
    expect(d.layoutOffsets.minutes).toEqual({ dx: 0, dy: 10 });
    expect(d.staticSeparators.colon.y).toBe(300 + 30);
    expect(baseline(base(), [colon], ink)).toEqual(base());
  });

  it("writes typography where CorosLink keeps it", () => {
    const hours = layer({ id: "hours", timePartId: "hours" });
    const d = setTypo(base(), hours, { fontWeight: 700, letterSpacing: 0.1 });
    expect(d.timeStyles.hours).toMatchObject({ scale: 1, fontWeight: 700, letterSpacing: 0.1 });
    expect(typoOf(d, hours)?.fontWeight).toBe(700);
    const metric = layer({ id: "steps", kind: "metric", metricId: "steps" });
    const sized = setTypo(setTypo(base(), metric, { fontSize: 40 }), metric, { fontSize: undefined });
    expect("fontSize" in sized.metricStyles.steps).toBe(false);
  });

  it("keeps stroke and shadow stacks per layer", () => {
    const hours = layer({ id: "hours", timePartId: "hours" });
    let d = addShadow(addStroke(base(), hours), hours);
    expect(strokesOf(d, hours)).toHaveLength(1);
    expect(shadowsOf(d, hours)[0]).toMatchObject({ kind: "outer-shadow", blur: 12, distance: 8 });
    d = setStrokes(d, hours, []);
    expect(d.layerStrokes?.hours).toBeUndefined();
  });

  it("a colon picture turns the drawn colon off, and restoring keeps visibility", () => {
    const colonImage = layer({ id: "configAsset:config:colon_icon", kind: "configAsset", configAssetId: "config:colon_icon" });
    expect(assetKey(colonImage)).toBe("config:colon_icon");
    let d = replaceAsset(base(), colonImage, { dataUrl: "data:image/png;base64,", width: 8, height: 40 });
    expect(d.staticSeparators.colon.enabled).toBe(false);
    d = restoreAsset(d, colonImage);
    expect(d.configAssetOverrides?.["config:colon_icon"]).toEqual({ enabled: true });
    expect(assetKey(layer({ id: "batteryIcon", kind: "batteryIcon" }))).toBe("config:battery_icon");
  });

  it("locks and unlocks", () => {
    const l = layer({ id: "hours" });
    const d = setLocked(base(), l, true);
    expect(isLocked(d, l)).toBe(true);
    expect(isLocked(setLocked(d, l, false), l)).toBe(false);
  });

  it("keeps the battery %'s look on the battery style and drops what follows the digits", () => {
    const percent = layer({ id: "configAsset:config:battery_level_percent_icon", kind: "configAsset", configAssetId: "config:battery_level_percent_icon" });
    expect(isPercentLayer(percent)).toBe(true);
    expect(isPercentLayer(layer({ id: "configAsset:aod:battery_level_percent_icon", kind: "configAsset", configAssetId: "aod:battery_level_percent_icon" }))).toBe(true);
    expect(isPercentLayer(layer({ id: "configAsset:config:bt_icon", kind: "configAsset", configAssetId: "config:bt_icon" }))).toBe(false);
    let d = setTypo(base(), layer({ id: "battery", kind: "metric", metricId: "battery" }), { color: "#ff0000" });
    d = setPercent(d, { color: "#00ff00", size: 0.6, gap: 6, align: "top" });
    expect(percentOf(d)).toEqual({ color: "#00ff00", size: 0.6, gap: 6, align: "top" });
    expect(d.metricStyles.battery?.color).toBe("#ff0000");
    d = setPercent(d, { color: undefined, size: 1, gap: 0, align: "middle" });
    expect(percentOf(d)).toEqual({});
    expect(d.metricStyles.battery).toEqual({ scale: 1, color: "#ff0000" });
  });
});

describe("a native field's icon on the face", () => {
  const chart = layer({ id: "native:chart", kind: "metric", nativeDataId: "chart" });
  const withChart = (scale = 1) => ({ ...base(), nativeData: { chart: { enabled: true, x: 300, y: 400, scale, color: "#ffffff", chartSource: "chart_heart" } } });

  it("has a box where the icon is drawn, and moves alone: the number and the field stay", () => {
    const d = withChart(2);
    expect(nativeIconBox(d, chart)).toEqual({ x0: 300, y0: 400, x1: 372, y1: 496 });
    const moved = moveNativeIcon(d, chart, 20, -10);
    // Master pixels on the face, written as the part's shift before the field's scale.
    expect(moved.nativeData!.chart.parts?.icon).toMatchObject({ x: 10, y: -5 });
    expect(nativeIconBox(moved, chart)).toEqual({ x0: 320, y0: 390, x1: 392, y1: 486 });
    expect(moved.nativeData!.chart).toMatchObject({ x: 300, y: 400 });
    // The number keeps its place beside where the icon was.
    expect(moved.nativeData!.chart.parts?.value).toBeUndefined();
  });

  it("offers no grip with the icon off, on a locked layer, or with nothing to move against", () => {
    const off = { ...withChart(), nativeData: { chart: { ...withChart().nativeData.chart, parts: { icon: { enabled: false } } } } };
    expect(nativeIconBox(off, chart)).toBeNull();
    const locked = setLocked(withChart(), chart, true);
    expect(nativeIconBox(locked, chart)).toBeNull();
    expect(moveNativeIcon(locked, chart, 5, 5)).toBe(locked);
    const alone = { ...withChart(), nativeData: { chart: { ...withChart().nativeData.chart, parts: { value: { enabled: false } } } } };
    expect(nativeIconBox(alone, chart)).toBeNull();
    expect(nativeValueBox(alone, chart)).toBeNull();
  });

  it("gives the digits their own grip beside the icon and moves only them", () => {
    const d = withChart(2);
    expect(nativeValueBox(d, chart)).toEqual({ x0: 380, y0: 400, x1: 572, y1: 496 });
    const moved = moveNativeValue(d, chart, -20, 30);
    expect(moved.nativeData!.chart.parts?.value).toMatchObject({ x: 30, y: 15 });
    expect(nativeValueBox(moved, chart)).toEqual({ x0: 360, y0: 430, x1: 552, y1: 526 });
    expect(moved.nativeData!.chart.parts?.icon).toBeUndefined();
    expect(moved.nativeData!.chart).toMatchObject({ x: 300, y: 400 });

    const iconOff = { ...withChart(), nativeData: { chart: { ...withChart().nativeData.chart, parts: { icon: { enabled: false } } } } };
    expect(nativeValueBox(iconOff, chart)).toBeNull();
    const locked = setLocked(withChart(), chart, true);
    expect(nativeValueBox(locked, chart)).toBeNull();
    expect(moveNativeValue(locked, chart, 5, 5)).toBe(locked);
  });

  it("keeps the field's bounds wrapped around its icon and digits after moving them separately", () => {
    const stress = layer({ id: "native:stress", kind: "metric", nativeDataId: "stress" });
    const start = { ...base(), nativeData: { stress: { enabled: true, x: 280, y: 500, scale: 1, color: "#ffffff" } } };
    // Moving both parts right and up (negative Shift Y) must move the selection box with them instead of collapsing it at the original origin.
    const bothMoved = moveNativeValue(moveNativeIcon(start, stress, 116, -43), stress, 116, -43);
    expect(nativeDataBounds("stress", bothMoved.nativeData!)).toEqual({ x0: 396, y0: 457, x1: 532, y1: 505 });
    expect(nativeDataSize("stress", bothMoved.nativeData!.stress)).toEqual({ width: 136, height: 48 });

    // Moving only the icon above/left expands the bounds to cover both icon and digits without leaving dead space at the origin.
    const iconOnly = moveNativeIcon(start, stress, -40, -60);
    expect(nativeDataBounds("stress", iconOnly.nativeData!)).toEqual({ x0: 240, y0: 440, x1: 416, y1: 548 });

    // Moving with a scale keeps bounds matching the union of the icon and digit boxes.
    const scaled = { ...base(), nativeData: { stress: { enabled: true, x: 280, y: 500, scale: 2, color: "#ffffff" } } };
    const scaledMoved = moveNativeValue(moveNativeIcon(scaled, stress, 40, -80), stress, 20, -100);
    const iconBox = nativeIconBox(scaledMoved, stress)!;
    const valueBox = nativeValueBox(scaledMoved, stress)!;
    expect(nativeDataBounds("stress", scaledMoved.nativeData!)).toEqual({
      x0: Math.min(iconBox.x0, valueBox.x0),
      y0: Math.min(iconBox.y0, valueBox.y0),
      x1: Math.max(iconBox.x1, valueBox.x1),
      y1: Math.max(iconBox.y1, valueBox.y1),
    });
  });
});

describe("resizing a chart layer from the canvas", () => {
  const chart = layer({ id: "native:chart", kind: "metric", nativeDataId: "chart" });
  const baro = () => ({
    ...base(),
    nativeData: { chart: { enabled: true, x: 280, y: 500, scale: 1, color: "#ffffff", chartSource: "chart_baro", chartWidth: 240, chartHeight: 120 } },
  });

  it("scales both the readout and the graph on a graph page without changing scale", () => {
    const d = baro();
    expect(canResize(d, chart, null)).toBe(true);
    expect(canResize(setLocked(d, chart, true), chart, null)).toBe(false);
    const big = resizeBy(d, chart, 1.5, null)!;
    const c = big.nativeData!.chart;
    expect(c.scale).toBe(1);
    expect(c.parts?.plot).toMatchObject({ x: 0, y: 87, width: 360, height: 180 });
    expect(c.parts?.icon).toMatchObject({ x: 0, y: 0, width: 54, height: 72 });
    expect(c.parts?.value).toMatchObject({ x: 60, y: 0, width: 144, height: 72, digitWidth: 36 });
    expect(c.parts?.background).toBeUndefined();
  });

  it("scales enabled graph backdrops and masks along with the plot", () => {
    const d = {
      ...baro(),
      nativeData: { chart: { ...baro().nativeData.chart, parts: { background: { enabled: true, x: 0, y: 58, width: 240, height: 120 } } } },
    };
    const big = resizeBy(d, chart, 1.5, null)!;
    expect(big.nativeData!.chart.parts?.background).toMatchObject({ x: 0, y: 87, width: 360, height: 180 });
  });

  it("scales only the readout on a daily page that draws no graph", () => {
    const d = {
      ...base(),
      nativeData: { chart: { enabled: true, x: 280, y: 500, scale: 1, color: "#ffffff", chartSource: "chart_stress", chartWidth: 240, chartHeight: 120 } },
    };
    const big = resizeBy(d, chart, 1.5, null)!;
    expect(big.nativeData!.chart.parts?.value).toMatchObject({ width: 144, height: 72 });
    expect(big.nativeData!.chart.parts?.plot).toBeUndefined();
  });

  it("moves and resizes the chart's graph and readout independently", () => {
    const d = baro();
    const graphBefore = chartPartBounds(d, "graph")!;
    const readoutBefore = chartPartBounds(d, "readout")!;

    const movedGraph = moveChartPart(d, "graph", -20, -100);
    expect(chartPartBounds(movedGraph, "graph")).toEqual({
      x0: graphBefore.x0 - 20, y0: graphBefore.y0 - 100, x1: graphBefore.x1 - 20, y1: graphBefore.y1 - 100,
    });
    expect(chartPartBounds(movedGraph, "readout")).toEqual(readoutBefore);

    const movedReadout = moveChartPart(d, "readout", 30, -15);
    expect(chartPartBounds(movedReadout, "readout")).toEqual({
      x0: readoutBefore.x0 + 30, y0: readoutBefore.y0 - 15, x1: readoutBefore.x1 + 30, y1: readoutBefore.y1 - 15,
    });
    expect(chartPartBounds(movedReadout, "graph")).toEqual(graphBefore);

    const widerGraph = resizeAxis(d, chart, "x", 1.5, null, "graph")!;
    expect(widerGraph.nativeData!.chart.parts?.plot).toMatchObject({ width: 360 });
    expect(widerGraph.nativeData!.chart.parts?.plot?.height).toBeUndefined();
    expect(widerGraph.nativeData!.chart.parts?.value).toBeUndefined();

    const tallerGraph = resizeAxis(d, chart, "y", 0.5, null, "graph")!;
    expect(tallerGraph.nativeData!.chart.parts?.plot).toMatchObject({ height: 60 });
    expect(tallerGraph.nativeData!.chart.parts?.plot?.width).toBeUndefined();

    expect(canResizeAxis(d, chart, null, "graph")).toBe(true);
    expect(canResizeAxis(d, chart, null, "readout")).toBe(false);
    expect(canResizeAxis(d, chart, null, null)).toBe(false);

    const biggerReadout = resizeBy(d, chart, 1.5, null, "readout")!;
    expect(biggerReadout.nativeData!.chart.parts?.value).toMatchObject({ width: 144, height: 72 });
    expect(biggerReadout.nativeData!.chart.parts?.plot).toBeUndefined();
  });
});

describe("edge resize and canvas rotation", () => {
  it("stretches shapes, imported images and template PNG dates along one axis only", () => {
    const d = base();
    const shape = layer({ id: "el", kind: "configAsset", backgroundElementId: "r1" });
    const withRect = { ...d, backgroundElements: [{ id: "r1", kind: "rect" as const, x: 100, y: 100, rotation: 0, width: 100, height: 40, cornerRadius: 0, fill: "#fff" }] };
    expect(canResizeAxis(withRect, shape, null)).toBe(true);
    expect(resizeAxis(withRect, shape, "x", 2, null)!.backgroundElements![0]).toMatchObject({ width: 200, height: 40 });
    expect(resizeAxis(withRect, shape, "y", 0.5, null)!.backgroundElements![0]).toMatchObject({ width: 100, height: 20 });

    const spriteLayer = layer({ id: "sp", kind: "customSprite", spriteId: "s1" });
    const withSprite = {
      ...d,
      designSprites: [{ id: "s1", dataUrl: "data:image/png;base64,", sourceWidth: 100, sourceHeight: 80, width: 100, height: 80, x: 50, y: 50, scale: 1, rotation: 0 }],
    };
    expect(canResizeAxis(withSprite, spriteLayer, null)).toBe(true);
    expect(resizeAxis(withSprite, spriteLayer, "x", 1.5, null)!.designSprites[0]).toMatchObject({ width: 150, height: 80, scale: 1 });
    expect(resizeAxis(withSprite, spriteLayer, "y", 0.5, null)!.designSprites[0]).toMatchObject({ width: 100, height: 40, scale: 1 });

    // 90°/270° rotated shapes swap screen X/Y against local width/height; oblique angles disable edge stretching.
    const turned = setRotation(withRect, shape, 90);
    expect(canResizeAxis(turned, shape, null)).toBe(true);
    expect(resizeAxis(turned, shape, "x", 2, null)!.backgroundElements![0]).toMatchObject({ width: 100, height: 80 });
    expect(resizeAxis(turned, shape, "y", 0.5, null)!.backgroundElements![0]).toMatchObject({ width: 50, height: 40 });
    expect(canResizeAxis(setRotation(withRect, shape, 35), shape, null)).toBe(false);

    // Time digits only scale uniformly.
    expect(canResizeAxis(d, layer({ id: "hours", timePartId: "hours" }), null)).toBe(false);
  });

  it("reads and writes normalised rotation for rotatable layers and refuses locked or non-rotatable ones", () => {
    const d = base();
    const hours = layer({ id: "hours", timePartId: "hours" });
    expect(canRotate(d, hours)).toBe(true);
    expect(rotationOf(d, hours)).toBe(0);
    expect(rotationOf(setRotation(d, hours, -15), hours)).toBe(345);
    expect(rotationOf(setRotation(d, hours, 405), hours)).toBe(45);
    expect(canRotate(setLocked(d, hours, true), hours)).toBe(false);

    const shape = layer({ id: "el", kind: "configAsset", backgroundElementId: "r1" });
    const withRect = { ...d, backgroundElements: [{ id: "r1", kind: "rect" as const, x: 100, y: 100, rotation: 30, width: 100, height: 40, cornerRadius: 0, fill: "#fff" }] };
    expect(rotationOf(withRect, shape)).toBe(30);
    expect(setRotation(withRect, shape, 30)).toBe(withRect);
    expect(setRotation(withRect, shape, 90).backgroundElements![0]).toMatchObject({ rotation: 90 });

    const colon = layer({ id: "staticColon", kind: "separators", staticSeparatorId: "colon" });
    expect(canRotate(d, colon)).toBe(false);
    expect(rotationOf(d, colon)).toBeNull();
  });
});
