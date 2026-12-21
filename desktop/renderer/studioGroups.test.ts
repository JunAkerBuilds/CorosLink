import { describe, expect, it } from "vitest";
import { makeDefaultDesign } from "../watchface/engine/watchfaceBackground";
import type { EditorLayer } from "../watchface/engine/watchfaceEditorModel";
import { editMode, separateTime, type Design } from "./studioFace";
import { align, setLocked } from "./studioEdits";
import { groupLayers, groupName, groupSelected, groupsOf, leaveGroups, moversOf, nudgeAll, renameGroup, ungroup, unitOf, unitsOf } from "./studioGroups";

function layer(id: string, more: Partial<EditorLayer> = {}): EditorLayer {
  return {
    id, kind: "time", label: id, visible: true, canHide: true, present: true, layoutGroupId: id as EditorLayer["layoutGroupId"],
    bounds: { id, label: id, x0: 100, y0: 100, x1: 200, y1: 160 },
    capabilities: { position: true, color: true, scale: true, font: true, stroke: true, effects: true }, ...more,
  };
}
const hours = layer("hours"), minutes = layer("minutes"), battery = layer("batteryLevel", { kind: "battery" }), day = layer("day", { kind: "date" });
const rows = [hours, minutes, battery, day];
const base = makeDefaultDesign() as Design;
const grouped = groupLayers(base, [hours, minutes, battery], "Mine");

describe("Studio groups", () => {
  it("saves the group in the design and lists its rows", () => {
    expect(grouped.editorGroups).toEqual([{ id: "group-1", name: "Mine", layerIds: ["hours", "minutes", "batteryLevel"] }]);
    expect(groupsOf(grouped, rows)[0]!.layers).toEqual([hours, minutes, battery]);
    expect(groupLayers(base, [hours], "One")).toBe(base);
  });
  it("picks the group first, then a part once one is picked", () => {
    const g = groupsOf(grouped, rows);
    expect(unitOf(g, minutes, [])).toEqual([hours, minutes, battery]);
    expect(unitOf(g, minutes, [hours])).toEqual([minutes]);
    expect(unitOf(g, day, [])).toEqual([day]);
    expect(groupSelected(g, [battery, hours, minutes])?.id).toBe("group-1");
    expect(groupSelected(g, [hours, minutes])).toBeNull();
  });
  it("moves every part by the same step, and a shared place once", () => {
    const twin = layer("twin", { layoutGroupId: "hours" as EditorLayer["layoutGroupId"] });
    const d = nudgeAll(base, [hours, twin, minutes], 5, -3), at = (id: string) => (d.layoutOffsets as Record<string, { dx: number; dy: number }>)[id];
    const was = (id: string) => (base.layoutOffsets as Record<string, { dx: number; dy: number }> | undefined)?.[id] ?? { dx: 0, dy: 0 };
    for (const id of ["hours", "minutes"]) expect(at(id)).toEqual({ dx: was(id).dx + 5, dy: was(id).dy - 3 });
  });
  it("holds a group still while a part is locked, but not a part picked alone", () => {
    const d = setLocked(grouped, hours, true), g = groupsOf(d, rows);
    expect(moversOf(d, g, [hours, minutes, battery, day])).toEqual([day]);
    expect(moversOf(d, g, [minutes])).toEqual([minutes]);
  });
  it("lines a group up beside other layers without taking it apart", () => {
    const h = layer("hours", { bounds: { id: "h", label: "h", x0: 100, y0: 0, x1: 150, y1: 10 } }), m = layer("minutes", { bounds: { id: "m", label: "m", x0: 160, y0: 0, x1: 200, y1: 10 } });
    const d = layer("day", { bounds: { id: "d", label: "d", x0: 40, y0: 0, x1: 60, y1: 10 } });
    const g = groupsOf(groupLayers(base, [h, m], "T"), [h, m, d]);
    const out = align(base, [h, m, d], "left", 800, undefined, unitsOf(g, [h, m, d])).layoutOffsets as Record<string, { dx: number }>;
    const was = (base.layoutOffsets ?? {}) as Record<string, { dx: number } | undefined>;
    expect([out.hours.dx - (was.hours?.dx ?? 0), out.minutes.dx - (was.minutes?.dx ?? 0)]).toEqual([-60, -60]);
    expect(unitsOf(g, [h, m])).toEqual([[h], [m]]);
  });
  it("renames, ungroups, and lets a layer leave", () => {
    expect(renameGroup(grouped, "group-1", " Clock ").editorGroups![0]!.name).toBe("Clock");
    expect(renameGroup(grouped, "group-1", "  ")).toBe(grouped);
    expect(ungroup(grouped, "group-1").editorGroups).toEqual([]);
    expect(leaveGroups(grouped, battery).editorGroups![0]!.layerIds).toEqual(["hours", "minutes"]);
    expect(leaveGroups(leaveGroups(grouped, battery), hours).editorGroups).toEqual([]);
    expect(leaveGroups(grouped, day)).toBe(grouped);
  });
  it("a layer grouped again leaves its old group", () => {
    const d = groupLayers(grouped, [battery, day], "Two");
    expect(d.editorGroups!.map((g) => [g.name, g.layerIds])).toEqual([["Mine", ["hours", "minutes"]], ["Two", ["batteryLevel", "day"]]]);
    expect(new Set(d.editorGroups!.map((g) => g.id)).size).toBe(2);
  });
  it("keeps the always-on display's groups its own", () => {
    const d = editMode(grouped, "aod", (x) => groupLayers(x, [minutes, day], "AOD"));
    expect(d.editorGroups).toEqual(grouped.editorGroups);
  });
  it("keeps hours and minutes grouped when the time is split", () => {
    const d = separateTime(groupLayers(base, [layer("autoTime"), day], "T"));
    expect(d.editorGroups![0]!.layerIds).toEqual(["hours", "minutes", "day"]);
  });
  it("names itself after its parts", () => {
    expect(groupName([hours, minutes], [])).toBe("Time");
    expect(groupName([hours, battery], [])).toBe("Time and battery");
    expect(groupName([hours, battery, day], groupsOf(grouped, rows))).toBe("Group 2");
  });
});
