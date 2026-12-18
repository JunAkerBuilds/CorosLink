// Coach reads a pool swim's lengths as its page does: the swim's numbers, its strokes and the sets its rests make.
import { describe, expect, it } from "vitest";
import { REF_EPOCH_UNIX } from "@/data/sync/native";
import { athleteItems, type Row } from "./items";
import { readActivity } from "./read";

const NOW = Date.UTC(2026, 11, 16, 12);
const clock = { nowMs: NOW, offsetMin: 0 };
const START = Math.round((NOW - 86_400_000) / 1000) - REF_EPOCH_UNIX;

/** 4 × 100 m freestyle on 2:00 (four 25 s lengths, then 20 s at the wall), then 100 m breaststroke at 30 s a length. */
function lengths() {
  const out: { startS: number; durationS: number; strokes: number; stroke: string }[] = [];
  let at = 0;
  for (let rep = 0; rep < 4; rep++) {
    for (let k = 0; k < 4; k++) { out.push({ startS: at, durationS: 25, strokes: 15, stroke: "freestyle" }); at += 25; }
    at += 20;
  }
  for (let k = 0; k < 4; k++) { out.push({ startS: at, durationS: 30, strokes: 12, stroke: "breaststroke" }); at += 30; }
  return out;
}

const swim = (detail: Record<string, unknown>, sport = "poolSwim"): Row[] => [
  { collection: "activity", id: "S1", body: { name: "Pool", sport, start: START, durationSeconds: 640, distanceMeters: 500 } },
  { collection: "activity.detail", id: "S1", body: detail },
];

describe("Coach and a pool swim's lengths", () => {
  it("reads the swim's numbers, strokes and sets", () => {
    const text = readActivity(athleteItems(swim({ lengths: lengths(), poolM: 25 }), new Date(NOW)), clock, "S1");
    // 520 s swimming over 500 m, 80 s at the wall; SWOLF (16 × 40 + 4 × 42) / 20; 288 strokes over 20 lengths.
    expect(text.split("\n").slice(1)).toEqual([
      "Pool lengths from the watch: 25 m pool · 20 lengths · 500 m · 1:44 /100 m while swimming · SWOLF 40.4 · 14.4 strokes a length · 33 strokes a minute · 1.74 m a stroke · 1:20 resting, 8:40 swimming",
      "Strokes: freestyle 400 m (80%), breaststroke 100 m (20%)",
      "Sets (a rest of 10 s or more at the wall ends a repetition):",
      "  4 × 100 m freestyle on 2:00 · average 1:40, rest 0:20 · 1:40 /100 m",
      "  100 m breaststroke · 2:00 · 2:00 /100 m",
    ]);
  });

  it("works out the pool from the distance when the file doesn't say it", () => {
    const text = readActivity(athleteItems(swim({ lengths: lengths() }), new Date(NOW)), clock, "S1");
    expect(text).toContain("Pool lengths from the watch: 25 m pool · 20 lengths · 500 m");
  });

  it("says nothing of lengths for a swim without them, or for another sport", () => {
    const openWater = readActivity(athleteItems(swim({}, "openWater"), new Date(NOW)), clock, "S1");
    expect(openWater).not.toContain("Pool lengths");
    expect(openWater).toContain("No laps or zones in what the phone sent.");
    const ride = readActivity(athleteItems(swim({ lengths: lengths(), poolM: 25 }, "bike"), new Date(NOW)), clock, "S1");
    expect(ride).not.toContain("Pool lengths");
  });

  it("keeps a long swim's sets to forty", () => {
    // 50 single lengths, each a set of its own: alternating strokes, 15 s at the wall.
    const many = Array.from({ length: 50 }, (_, k) => ({ startS: k * 45, durationS: 30, strokes: 14, stroke: k % 2 ? "backstroke" : "freestyle" }));
    const text = readActivity(athleteItems(swim({ lengths: many, poolM: 25 }), new Date(NOW)), clock, "S1");
    expect(text.split("\n").filter((l) => l.startsWith("  25 m "))).toHaveLength(40);
    expect(text).toContain("  … 10 more sets.");
  });
});
