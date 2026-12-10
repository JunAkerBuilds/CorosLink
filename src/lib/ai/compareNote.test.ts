import { describe, expect, it } from "vitest";
import type { NativeActivity } from "@/data/sync/native";
import { compareFacts, compareInstructions, parseCompareNote } from "./compareNote";

const run = (id: string, start: number, metres: number, seconds: number, hr: number, power?: number): NativeActivity => ({
  id, name: "Tempo", sport: "run", start, distanceMeters: metres, durationSeconds: seconds, averageHR: hr, ...(power ? { averagePower: power } : {}), trainingLoad: 96,
});

describe("compare facts", () => {
  it("works out what changed from A to each other one", () => {
    const loop = Array.from({ length: 40 }, (_, i): [number, number] => [45.5 + 0.01 * Math.sin(i / 6), -73.56 + 0.01 * Math.cos(i / 6)]);
    const facts = compareFacts([
      { activity: run("a", 86_400 * 14, 8020, 2294.52, 158, 286), detail: { route: loop } },
      { activity: run("b", 0, 8000, 2320.31, 157, 281), detail: { route: loop } },
    ]);
    expect(facts).toContain("A, the workout the athlete opened:");
    expect(facts).toContain("Worked out, A against B:");
    expect(facts).toContain("- Days apart: 14");
    expect(facts).toContain("- Same route");
    expect(facts).toContain("- Time: 0:26 quicker");
    expect(facts).toContain("- Average pace: 4 s per km faster");
    expect(facts).toContain("- Average heart rate: 1 bpm higher");
    expect(facts).toContain("- Average power: 5 W more");
    expect(facts).toContain("- Metres per heartbeat (aerobic efficiency): 1.327 against 1.318, 0.7% more");
  });
  it("calls nothing better between two sports", () => {
    const ride: NativeActivity = { id: "r", name: "Hill ride", sport: "bike", start: 0, distanceMeters: 38200, durationSeconds: 5564, averageHR: 142 };
    const facts = compareFacts([{ activity: run("a", 86_400, 8020, 2294.52, 158) }, { activity: ride }], { imperial: true });
    expect(facts).toContain("Different sports (run and bike)");
    const worked = facts.slice(facts.indexOf("Worked out"));
    expect(worked).not.toMatch(/pace|Distance|heartbeat/);
    expect(worked).toContain("- Time: 54:29 shorter");
  });
  it("tells the model how many it is looking at and in which language", () => {
    expect(compareInstructions("de", 3)).toMatch(/three of an athlete's workouts/);
    expect(compareInstructions("de", 2)).toMatch(/Write in German/);
  });
});

describe("parsing the take", () => {
  it("keeps the headline and the sentences", () => {
    expect(parseCompareNote("**Same effort, quicker.**\n\nBy the 8 km mark you were 32 s ahead.")).toEqual({ headline: "Same effort, quicker.", text: "By the 8 km mark you were 32 s ahead." });
  });
  it("leads with the first sentence of a single paragraph", () => {
    expect(parseCompareNote("Stronger, for less. You rode the loop 4:14 quicker.")).toEqual({ headline: "Stronger, for less.", text: "You rode the loop 4:14 quicker." });
  });
  it("drops an empty answer", () => expect(parseCompareNote("  \n \"\" ")).toBeNull());
});
