import { describe, expect, it } from "vitest";
import type { OutlookCard } from "@/data/coach";
import { seedItems } from "@/data/sampleSeed";
import { trackMarks } from "@/components/coach/RaceOutlook";
import { athleteItems, type Clock } from "./items";
import { goalSeconds, outlookCard, outlookText } from "./outlookCard";
import { blockNote } from "./prompt";
import { runTool, TOOLS, type ToolContext } from "./tools";

// Friday 20 November 2026, 14:10 on the athlete's clock.
const NOW = new Date(2026, 10, 20, 14, 10);
const clock: Clock = { nowMs: NOW.getTime(), offsetMin: NOW.getTimezoneOffset() };
const items = athleteItems(seedItems(NOW));
const withTraining = (training: NonNullable<typeof items.training>) => ({ ...items, training });
const card = (made: ReturnType<typeof outlookCard>): OutlookCard => {
  if ("error" in made) throw new Error(made.error);
  return made.card;
};

describe("the race outlook card", () => {
  it("draws the phone's prediction at full precision, with the model's race and goal, and the other distances as tiles", () => {
    const c = card(outlookCard(items, clock, "o", { distance: "half_marathon", race_name: "Lisbon Half", race_date: "2027-03-14", goal_time: "1:28:00", read: "Close." }));
    expect(c).toMatchObject({ kind: "outlook", distance: "Half marathon", seconds: 5712.9, goalSeconds: 5280, race: "Lisbon Half", day: "2027-03-14", daysToGo: 114, read: "Close." });
    expect(c.eyebrow).toBe("Race outlook · Lisbon Half, 14 Mar");
    expect(c.others).toEqual([{ name: "5K", seconds: 1238.6 }, { name: "10K", seconds: 2581.2 }, { name: "Marathon", seconds: 12004.3 }]);
  });

  it("invents nothing: no race, day or goal when neither the model nor the phone has one", () => {
    const c = card(outlookCard(items, clock, "o", { distance: "10k" }));
    expect(c.eyebrow).toBe("Race outlook");
    expect(c).not.toHaveProperty("goalSeconds");
    expect(c).not.toHaveProperty("race");
    expect(c).not.toHaveProperty("daysToGo");
    expect(outlookText(c)).toContain("No goal time");
  });

  it("takes a goal race the phone sent for the same distance when the model leaves it out", () => {
    const training = { ...items.training!, goalRaces: [
      { name: "Past 10K", day: "2026-10-01", distanceMeters: 10000, goalSeconds: 2400 },
      { name: "Valencia", day: "2026-12-06", distanceMeters: 42195, goalSeconds: 11400 },
      { name: "Turkey Trot", day: "2026-11-26", distanceMeters: 10000, goalSeconds: 2500 },
    ] };
    const c = card(outlookCard(withTraining(training), clock, "o", { distance: "10k" }));
    expect(c).toMatchObject({ race: "Turkey Trot", day: "2026-11-26", goalSeconds: 2500, daysToGo: 6 });
    // What the model sends wins.
    expect(card(outlookCard(withTraining(training), clock, "o", { distance: "10k", goal_time: "39:59" })).goalSeconds).toBe(2399);
  });

  it("refuses what it can't draw", () => {
    expect(outlookCard(items, clock, "o", { distance: "mile" })).toHaveProperty("error");
    expect(outlookCard(items, clock, "o", { distance: "10k", race_date: "14 March" })).toHaveProperty("error");
    expect(outlookCard(items, clock, "o", { distance: "10k", goal_time: "fast" })).toHaveProperty("error");
    expect(outlookCard(withTraining({ ...items.training!, predictions: [] }), clock, "o", { distance: "10k" })).toEqual({ error: "the phone hasn't sent any race predictions yet." });
    const only5k = withTraining({ ...items.training!, predictions: [{ name: "5K", meters: 5000, seconds: 1238.6 }] });
    expect(outlookCard(only5k, clock, "o", { distance: "marathon" })).toEqual({ error: "the phone has no marathon prediction; it has 5K." });
  });

  it("reads goal times written several ways", () => {
    expect(goalSeconds("1:28:00")).toBe(5280);
    expect(goalSeconds("39:59.5")).toBe(2399.5);
    expect(goalSeconds(5280)).toBe(5280);
    expect(goalSeconds("1:2:3:4")).toBeUndefined();
    expect(goalSeconds("0:00")).toBeUndefined();
  });

  it("puts slower to the left on the track, with room at both ends", () => {
    const m = trackMarks(5712.9, 5280);
    expect(m.today).toBeLessThan(m.goal);
    expect(m.today).toBeCloseTo(0.25);
    expect(m.goal).toBeCloseTo(0.75);
    const same = trackMarks(5280, 5280);
    expect(same.today).toBeCloseTo(0.5);
  });

  it("is a tool the model can call, and a card it can read back", async () => {
    expect(TOOLS.some((t) => t.name === "show_race_outlook")).toBe(true);
    const ctx: ToolContext = { items, clock, entries: [], hubNote: null, hub: null, browser: [], newId: () => "ID-1", asked: false };
    const r = await runTool("show_race_outlook", { distance: "marathon", goal_time: "3:15:00" }, ctx);
    expect(r.isError).toBeFalsy();
    expect(r.block).toMatchObject({ kind: "outlook", id: "ID-1", seconds: 12004.3, goalSeconds: 11700 });
    expect(r.text).toContain("Marathon predicted 3:20:04. Goal 3:15:00: the prediction is 5:04 slower.");
    expect(blockNote(r.block!)).toBe("[Showed a race outlook card: Marathon]");
    expect((await runTool("show_race_outlook", {}, ctx)).isError).toBe(true);
  });
});
