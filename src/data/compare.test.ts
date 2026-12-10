import { describe, expect, it } from "vitest";
import { swimSets } from "@/lib/activityDetail";
import { swimFromBody } from "./compare";

describe("a swim's lengths from its FIT file", () => {
  it("reads strokes, times and the rests between lengths", () => {
    const swim = swimFromBody({
      poolM: 25,
      lengths: [
        { startS: 0, durationS: 27.5, strokes: 13, stroke: "freestyle" },
        { startS: 27.5, durationS: 27.9, strokes: 14, stroke: "freestyle" },
        { startS: 70.4, durationS: 31.2, strokes: 11, stroke: "breaststroke" },
        { startS: 101.6, durationS: 30.8, stroke: "breaststroke" },
      ],
    }, 100)!;
    expect(swim.poolM).toBe(25);
    expect(swim.lengths.map((l) => [l.stroke, l.restAfterS, l.strokes])).toEqual([["Freestyle", 0, 13], ["Freestyle", 15, 14], ["Breaststroke", 0, 11], ["Breaststroke", 0, null]]);
    expect(swimSets(swim).map((s) => s.reps.length)).toEqual([1, 1]);
  });
  it("works out the pool from the distance, and turns down one that can't be right", () => {
    expect(swimFromBody({ lengths: [{ startS: 0, durationS: 30 }, { startS: 30, durationS: 30 }] }, 50)?.poolM).toBe(25);
    expect(swimFromBody({ lengths: [{ startS: 0, durationS: 30 }] }, 400)).toBeNull();
    expect(swimFromBody({}, 400)).toBeNull();
  });
});
