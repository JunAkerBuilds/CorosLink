import { describe, expect, it } from "vitest";
import type { LoadCard } from "@/data/coach";
import { seedItems } from "@/data/sampleSeed";
import { athleteItems, type AthleteItems, type Clock } from "./items";
import { loadCard, loadSeries, loadWeeks } from "./loadCard";
import { formOf, weekLabels } from "./loadShape";
import { blockNote } from "./prompt";
import { formNow } from "./read";
import { runTool, type ToolContext } from "./tools";

const NOW = new Date(2026, 10, 20, 14, 10);
const clock: Clock = { nowMs: NOW.getTime(), offsetMin: NOW.getTimezoneOffset() };

const series = (days: number, start = "2026-09-01") => ({
  start,
  fitness: Array.from({ length: days }, (_, k) => 40 + k * 0.25),
  fatigue: Array.from({ length: days }, (_, k) => 45 + (k % 7) * 1.5),
});

describe("the load card's series", () => {
  it("keeps the last weeks × 7 days, full precision, with form per day and the days they cover", () => {
    const s = loadSeries(series(80), 8)!;
    expect(s.fitness).toHaveLength(56);
    expect(s.fitness[0]).toBe(40 + 24 * 0.25);
    expect(s.fitness[55]).toBe(40 + 79 * 0.25);
    expect(s.fatigue[55]).toBe(45 + (79 % 7) * 1.5);
    expect(s.form[55]).toBe(formOf(s.fitness[55], s.fatigue[55]));
    expect(s.firstDay).toBe("2026-09-25");
    expect(s.lastDay).toBe("2026-11-19");
  });

  it("takes all of a shorter series", () => {
    const s = loadSeries(series(10), 8)!;
    expect(s.fitness).toHaveLength(10);
    expect(s.firstDay).toBe("2026-09-01");
    expect(s.lastDay).toBe("2026-09-10");
  });

  it("is null when the lines are missing, unequal, or not numbers", () => {
    expect(loadSeries(undefined, 8)).toBeNull();
    expect(loadSeries({ start: "2026-09-01", fitness: [1, 2], fatigue: [1] }, 8)).toBeNull();
    expect(loadSeries({ start: "nope", fitness: [1, 2], fatigue: [1, 2] }, 8)).toBeNull();
    expect(loadSeries({ start: "2026-09-01", fitness: [1, NaN], fatigue: [1, 2] }, 8)).toBeNull();
  });

  it("form is fitness − fatigue to one decimal, as read_training says it", () => {
    expect(formOf(58.26, 64.1)).toBe(-5.8);
    expect(formOf(50, 41.25)).toBe(8.8);
  });

  it("weeks default to 8 and stay within 2–26", () => {
    expect(loadWeeks(undefined)).toBe(8);
    expect(loadWeeks("12")).toBe(8);
    expect(loadWeeks(1)).toBe(2);
    expect(loadWeeks(52)).toBe(26);
    expect(loadWeeks(12.4)).toBe(12);
  });

  it("labels each week, with the month where it turns, and no more than eight", () => {
    const w = weekLabels("2026-10-12", 56);
    expect(w.map((x) => x.at)).toEqual([0, 7, 14, 21, 28, 35, 42, 49]);
    expect(w[1].label).toBe("19");
    expect(w[2].label).toBe("26");
    expect(w[3].label).not.toBe("2");
    expect(weekLabels("2026-01-05", 26 * 7).map((x) => x.at)).toEqual([0, 28, 56, 84, 112, 140, 168]);
  });
});

describe("the load card", () => {
  const with_ = (training: AthleteItems["training"]): AthleteItems => ({ ...athleteItems(seedItems(NOW)), training });

  it("draws the sample athlete's fitness and fatigue, ending on the same day read_training names", () => {
    const items = athleteItems(seedItems(NOW));
    const made = loadCard(items, "L1", { title: "Building", read: "Steady." });
    expect("card" in made).toBe(true);
    const c = (made as { card: LoadCard }).card;
    const now = formNow(items)!;
    expect(c.kind).toBe("load");
    expect(c.fitness).toHaveLength(56);
    expect(c.fatigue).toHaveLength(56);
    expect(c.fitness[55]).toBe(now.fitness);
    expect(c.fatigue[55]).toBe(now.fatigue);
    expect(c.lastDay).toBe(now.day);
    expect(c.title).toBe("Building");
    expect(c.read).toBe("Steady.");
    expect(c.eyebrow).toBe("Load · last 8 weeks");
    expect(blockNote(c)).toContain("Building");
  });

  it("carries the load ratio when the phone sent it, and says why when there is nothing to draw", () => {
    const made = loadCard(with_({ fitness: series(30), load: { acute: 70, chronic: 62.5, ratio: 1.12, status: "Optimal" } } as AthleteItems["training"]), "L2", {});
    const c = (made as { card: LoadCard }).card;
    expect(c.ratio).toBe(1.12);
    expect(c.ratioStatus).toBe("Optimal");
    expect(c.eyebrow).toBe("Load · last 5 weeks");
    expect(loadCard(with_(undefined), "L3", {})).toHaveProperty("error");
  });

  it("is a tool that returns a load block", async () => {
    const items = athleteItems(seedItems(NOW));
    const ctx: ToolContext = { items, clock, entries: [], hubNote: null, hub: null, browser: [], newId: () => "ID", asked: false };
    const r = await runTool("show_load", { weeks: 4 }, ctx);
    expect(r.block?.kind).toBe("load");
    expect((r.block as LoadCard).fitness).toHaveLength(28);
  });
});
