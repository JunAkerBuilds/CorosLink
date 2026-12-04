import { describe, expect, it } from "vitest";
import { seedItems } from "@/data/sampleSeed";
import { epley, readStrengthProgress, type StrengthSession } from "./analysis";
import { athleteItems, type Clock } from "./items";
import { isBodyweight, liftRow, liftsCard } from "./liftCard";
import { runTool, type ToolContext } from "./tools";

// Friday 20 November 2026, 14:10 on the athlete's clock.
const NOW = new Date(2026, 10, 20, 14, 10);
const clock: Clock = { nowMs: NOW.getTime(), offsetMin: NOW.getTimezoneOffset() };
const items = athleteItems(seedItems(NOW));

const session = (day: string, topKg: number, topReps: number, e1rm: number): StrengthSession =>
  ({ day, sets: 3, reps: topReps * 3, volume: topKg * topReps * 3, topKg, topReps, e1rm, hold: 0 });

describe("lift progress rows", () => {
  it("draws the estimated one-rep max per session, its latest and the change from first to last", () => {
    const row = liftRow("Back squat", [session("2026-09-01", 100, 5, epley(100, 5)), session("2026-10-01", 105, 5, epley(105, 5)), session("2026-11-01", 110, 3, epley(110, 3))], false)!;
    expect(row.values).toEqual([116.67, 122.5, 121]);
    expect(row.days).toEqual(["2026-09-01", "2026-10-01", "2026-11-01"]);
    expect(row.tops).toEqual(["100 kg × 5", "105 kg × 5", "110 kg × 3"]);
    expect(row.changePct).toBe(3.71);
    expect(row.added).toBeUndefined();
    expect(row.sessions).toBe(3);
  });
  it("leaves out sessions with no set of 1–12 reps with weight, but still counts them", () => {
    const row = liftRow("Bench press", [session("2026-09-01", 60, 15, 0), session("2026-10-01", 70, 5, epley(70, 5))], false)!;
    expect(row.values).toEqual([81.67]);
    expect(row.sessions).toBe(2);
    expect(row.changePct).toBeUndefined();
    expect(liftRow("Bench press", [session("2026-09-01", 60, 15, 0)], false)).toBeNull();
  });
  it("shows a bodyweight lift's added load, not an estimate from it", () => {
    expect(isBodyweight("pull-up")).toBe(true);
    expect(isBodyweight("back-squat")).toBe(false);
    const row = liftRow("Pull-up", [session("2026-09-01", 0, 10, 0), session("2026-10-01", 10, 6, epley(10, 6)), session("2026-11-01", 12.5, 5, epley(12.5, 5))], true)!;
    expect(row.added).toBe(true);
    expect(row.values).toEqual([10, 12.5]);
    expect(row.tops).toEqual(["+10 kg × 6", "+12.5 kg × 5"]);
    expect(row.changePct).toBe(25);
    expect(liftRow("Pull-up", [session("2026-09-01", 0, 10, 0)], true)).toBeNull();
  });
});

describe("lift progress card", () => {
  it("puts the most-logged lifts a row each, with the same numbers read_strength_progress reads", () => {
    const made = liftsCard(items, clock, "l1", { read: "Legs are climbing." });
    if (!("card" in made)) throw new Error(made.error);
    const c = made.card;
    expect(c.kind).toBe("lifts");
    expect(c.focus).toBeUndefined();
    expect(c.rows.length).toBeGreaterThan(0);
    expect(c.rows.length).toBeLessThanOrEqual(6);
    expect(c.read).toBe("Legs are climbing.");
    expect(c.href).toBe("/strength");
    const bench = c.rows.find((r) => r.name === "Bench press")!;
    const text = readStrengthProgress(items, clock, {});
    const [, first, last] = /^"Bench press": .*est\. 1RM first ([\d.]+) kg, last ([\d.]+) kg/m.exec(text)!;
    expect(bench.values[0]).toBe(Number(first));
    expect(bench.values[bench.values.length - 1]).toBe(Number(last));
  });
  it("draws one lift session by session when asked by name", () => {
    const made = liftsCard(items, clock, "l2", { exercise: "bench", title: "Bench" });
    if (!("card" in made)) throw new Error(made.error);
    expect(made.card.focus).toBe(true);
    expect(made.card.rows).toHaveLength(1);
    expect(made.card.rows[0].name).toBe("Bench press");
    expect(made.card.title).toBe("Bench");
    expect(liftsCard(items, clock, "l3", { exercise: "zercher" })).toEqual({ error: expect.stringMatching(/^no logged exercise matches "zercher"/) });
  });
  it("is a tool the model can call", async () => {
    const ctx: ToolContext = { items, clock, entries: [], hubNote: null, hub: null, browser: [], newId: () => "ID", asked: false };
    const result = await runTool("show_lift_progress", { limit: 3 }, ctx);
    expect(result.isError).toBeFalsy();
    expect(result.block).toMatchObject({ kind: "lifts", id: "ID" });
  });
});
