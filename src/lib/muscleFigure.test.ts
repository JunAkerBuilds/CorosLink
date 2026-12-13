import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { FIGURE_GROUPS, LOAD_COLOURS, fatiguePaint, figureExtent, figureFraming, figureLevels, figureRest, groupOfTitle, readFigureGlb, readinessPaint, suggestionPaint, workoutPaint } from "./muscleFigure";

const glb = () => {
  const file = readFileSync(path.resolve(import.meta.dirname, "../../public/models/MuscleFigure.glb"));
  return file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength);
};

describe("the 3D muscle figure", () => {
  it("reads every group's mesh, the idle muscles and the bones out of the GLB", () => {
    const meshes = readFigureGlb(glb());
    expect(meshes.map((m) => m.name).sort()).toEqual([...FIGURE_GROUPS, "bones", "idle"].sort());
    for (const m of meshes) {
      expect(m.positions.length).toBe(m.normals.length);
      expect(m.indices.length % 3).toBe(0);
      const points = m.positions.length / 3;
      let highest = 0;
      for (const i of m.indices) highest = Math.max(highest, i);
      expect(highest).toBeLessThan(points);
    }
    // Hands' bones are in: out at the sides the skeleton reaches the fingertips, below 0.8 m (without them it
    // stopped at the forearm, about 0.95 m).
    const bones = meshes.find((m) => m.name === "bones")!;
    let lowestHand = Infinity;
    for (let i = 0; i < bones.positions.length; i += 3) if (Math.abs(bones.positions[i] - 0.045) > 0.25) lowestHand = Math.min(lowestHand, bones.positions[i + 1]);
    expect(lowestHand).toBeLessThan(0.8);
  });

  it("turns about the muscles' middle and knows how far a hand reaches", () => {
    const e = figureExtent(readFigureGlb(glb()));
    expect(e.top).toBeCloseTo(1.85, 2);
    expect(e.x).toBeGreaterThan(0.03);
    expect(e.x).toBeLessThan(0.06);
    expect(e.reach).toBeGreaterThan(0.33);
    expect(e.reach).toBeLessThan(0.4);
  });

  it("refuses what isn't a GLB", () => {
    expect(() => readFigureGlb(new ArrayBuffer(40))).toThrow("Not a glTF 2 binary");
  });

  it("lights each worked group on the muscles' own scale, and nothing else", () => {
    expect(figureLevels([
      { key: "glutes", sets: 9 }, { key: "quads", sets: 6 }, { key: "hamstrings", sets: 4 }, { key: "abs", sets: 2 },
      { key: "lowerBack", sets: 0.5 }, { key: "neck", sets: 3 }, { sets: 5 }, { key: "calves", sets: 0 },
    ])).toEqual({ glutes: 5, quads: 4, hamstrings: 3, abs: 2, lowerBack: 1 });
  });

  it("shows the whole figure for a leg day and the torso close up otherwise", () => {
    expect(figureFraming({ glutes: 5, quads: 4, hamstrings: 3, abs: 2 })).toBe("whole");
    expect(figureFraming({ lats: 4, upperBack: 4, hamstrings: 3, glutes: 3 })).toBe("whole");
    expect(figureFraming({ chest: 5, triceps: 4, shoulders: 4 })).toBe("upper");
    // A little leg work under a heavy upper-body day stays close up.
    expect(figureFraming({ chest: 5, shoulders: 4, quads: 1 })).toBe("upper");
    expect(figureFraming({ lats: 5, upperBack: 4, glutes: 2 })).toBe("upper");
    expect(figureFraming({})).toBe("upper");
  });

  it("rests showing the side that did the work", () => {
    // Glutes and hamstrings over quads: from behind.
    expect(figureRest({ glutes: 5, quads: 4, hamstrings: 3, abs: 2 })).toBeGreaterThan(Math.PI / 2);
    expect(figureRest({ lats: 4, upperBack: 4, biceps: 3 })).toBeGreaterThan(Math.PI / 2);
    expect(figureRest({ chest: 5, shoulders: 4, triceps: 4 })).toBeLessThan(Math.PI / 2);
    expect(figureRest({})).toBeLessThan(Math.PI / 2);
  });

  it("paints a workout in its load's copper, framed to the work", () => {
    const legs = workoutPaint([{ key: "glutes", sets: 9 }, { key: "quads", sets: 6 }, { key: "hamstrings", sets: 4 }, { key: "abs", sets: 2 }]);
    expect(legs.colours).toEqual({ glutes: LOAD_COLOURS[4], quads: LOAD_COLOURS[3], hamstrings: LOAD_COLOURS[2], abs: LOAD_COLOURS[1] });
    expect(legs.glow?.glutes).toBeGreaterThan(legs.glow?.quads ?? 1);
    expect(legs.framing).toBe("legs");
    expect(workoutPaint([{ key: "quads", sets: 8 }, { key: "calves", sets: 6 }]).framing).toBe("whole");
    expect(workoutPaint([{ key: "chest", sets: 8 }]).framing).toBe("upper");
  });

  it("finds each muscle the phone names on the figure", () => {
    expect(groupOfTitle("Upper back")).toBe("upperBack");
    expect(groupOfTitle("Lower back")).toBe("lowerBack");
    expect(groupOfTitle("Chest")).toBe("chest");
    expect(groupOfTitle("Neck")).toBeNull();
  });

  it("paints readiness so the muscles that aren't ready stand out", () => {
    const p = readinessPaint([
      { name: "Chest", state: "ready" }, { name: "Lats", state: "recovering" }, { name: "Calves", state: "overdue" }, { name: "Neck", state: "overdue" },
    ], true);
    expect(Object.keys(p.colours).sort()).toEqual(["calves", "chest", "lats"]);
    expect(new Set(Object.values(p.colours)).size).toBe(3);
    expect(p.glow?.chest).toBe(0);
    expect(p.glow?.lats).toBeGreaterThan(0);
    expect(p.framing).toBe("whole");
    expect(readinessPaint([{ name: "Chest", state: "ready" }], false).colours.chest).not.toBe(p.colours.chest);
  });

  it("shows a suggestion square on, close up for the upper body", () => {
    const push = suggestionPaint([{ key: "chest", sets: 3 }, { key: "shoulders", sets: 4.5 }, { key: "triceps", sets: 4.5 }]);
    expect(push).toMatchObject({ framing: "torso", rest: 0 });
    expect(suggestionPaint([{ key: "lats", sets: 7 }, { key: "upperBack", sets: 5 }, { key: "biceps", sets: 3 }])).toMatchObject({ framing: "torso", rest: Math.PI });
    expect(suggestionPaint([{ key: "quads", sets: 9 }, { key: "glutes", sets: 6 }]).framing).toBe("legs");
  });

  it("shows Coach's strength card close up where the fatigue is, in the readiness colours", () => {
    const legs = fatiguePaint([{ name: "Quads", state: "recovering", fatigue: 43 }, { name: "Hamstrings", state: "recovering", fatigue: 35 }, { name: "Glutes", state: "recovering", fatigue: 34 }, { name: "Chest", state: "ready", fatigue: 0 }], true);
    expect(legs).toMatchObject({ framing: "hips", rest: Math.PI - 0.45 });
    expect(legs.colours).toEqual(readinessPaint([{ name: "Quads", state: "recovering" }, { name: "Hamstrings", state: "recovering" }, { name: "Glutes", state: "recovering" }, { name: "Chest", state: "ready" }], true).colours);
    const chest = fatiguePaint([{ name: "Chest", state: "recovering", fatigue: 60 }, { name: "Shoulders", state: "recovering", fatigue: 40 }, { name: "Quads", state: "ready", fatigue: 10 }], false);
    expect(chest).toMatchObject({ framing: "shoulders", rest: 0.3 });
    expect(fatiguePaint([{ name: "Lats", state: "recovering", fatigue: 44 }, { name: "Upper back", state: "recovering", fatigue: 38 }], true)).toMatchObject({ framing: "shoulders", rest: Math.PI - 0.45 });
  });
});
