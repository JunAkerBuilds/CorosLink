import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { Trend } from "@/components/coach/AnswerCards";
import type { TrendCard } from "@/data/coach";
import { seedItems } from "@/data/sampleSeed";
import { paceIn } from "@/lib/units";
import { readTrend, trendSeries } from "./analysis";
import { trendCard } from "./cards";
import { athleteItems, familyOf, today, type Clock } from "./items";
import { planEntries } from "./read";
import { runTool, TOOLS, type ToolContext } from "./tools";

// The cards link out with next/link; a plain anchor is enough to draw them here.
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children?: unknown }) => createElement("a", { href, ...rest }, children as never) }));

// Friday 20 November 2026, 14:10 on the athlete's clock.
const NOW = new Date(2026, 10, 20, 14, 10);
const clock: Clock = { nowMs: NOW.getTime(), offsetMin: NOW.getTimezoneOffset() };
const items = athleteItems(seedItems(NOW));
let n = 0;
const ctx = (): ToolContext => ({ items, clock, entries: planEntries(items, null, []), hubNote: null, hub: null, browser: [], newId: () => `ID-${++n}`, asked: false });
const html = (card: TrendCard) => renderToStaticMarkup(createElement(Trend, { card }));

/** A card saved by an earlier version, before training trends: it must keep drawing as it did. */
const SAVED_HEALTH: TrendCard = {
  kind: "trend", id: "trend-hrv", eyebrow: "HRV", title: "One low night, back in range since", metric: "HRV", unit: "ms",
  values: [58, 61, 57, 60, 63, 59, 56, 60, 62, 58, 55, 59, 61, 64, 60, 57, 59, 62, 58, 61, 63, 60, 56, 62, 61, 58, 60, 44, 57, 62],
  lastDay: "2026-11-19", usual: [54, 66], markBack: 2, href: "/health", hrefLabel: "Open Health", read: "Not a trend.",
};

describe("the trend card, health metrics", () => {
  it("still builds a health metric night by night against the usual range, with no training part", () => {
    const made = trendCard(items, clock, "t", { metric: "hrv", mark_date: today(clock) });
    if (!("card" in made)) throw new Error(made.error);
    expect(made.card.training).toBeUndefined();
    if (made.card.training) return;
    expect(made.card.usual[0]).toBeLessThan(made.card.usual[1]);
    expect(made.card.lastDay).toBe("2026-11-20");
    expect(trendCard(items, clock, "t", { metric: "steps" })).toHaveProperty("error");
  });
  it("draws a saved health card as before: usual range band, nights, the marked day", () => {
    const out = html(SAVED_HEALTH);
    expect(out).toContain("cc-band");
    expect(out).toContain("Your usual range");
    expect(out).toContain("last 30 nights");
    expect(out).toContain("var(--h-cyan)");
    expect(out).toContain("var(--h-coral)");
  });
});

describe("the trend card, training metrics", () => {
  it("gives pace at one heart rate per week, the values read_trend gives, with faster drawn up", () => {
    const made = trendCard(items, clock, "e", { metric: "efficiency", group_by: "week", read: "Faster at the same effort." });
    if (!("card" in made)) throw new Error(made.error);
    const c = made.card;
    if (!c.training) throw new Error("no training part");
    expect(c.training.group).toBe("week");
    expect(c.training.invert).toBe(true);
    expect(c.unit).toBe("/km");
    expect(c.values.length).toBe(c.training.periods.length);
    expect(c.values.length).toBe(c.training.shown.length);
    for (const s of c.training.shown) expect(s).toMatch(/^\d+:\d\d\.\d\d$/);
    expect(c.training.change).toMatch(/^[+−]?[\d.]+ s$/);
    expect(c.eyebrow).toMatch(/^Pace at \d+ bpm · Runs · by week$/);
    // The same weeks and the same pace as read_trend's rows (newest first there).
    const rows = readTrend(items, clock, { metric: "efficiency", group_by: "week" }).split("\n").filter((l) => l.startsWith("week of "));
    expect(rows.length).toBe(c.values.length);
    expect(rows[0]).toContain(`≈ ${c.training.shown[c.values.length - 1]} /km`);
    expect(rows[rows.length - 1]).toContain(`≈ ${c.training.shown[0]} /km`);
    // Values are seconds per km at full precision: the last one, from the series itself.
    const s = trendSeries(items, clock, { metric: "efficiency", group_by: "week" });
    if ("error" in s) throw new Error(s.error);
    expect(c.values[c.values.length - 1]).toBe(paceIn(1000 / s.points[s.points.length - 1].v));
    expect(c.training.better).toBe(c.values[c.values.length - 1] < c.values[0]);
  });
  it("takes at_hr, the range and the sport the way read_trend does", () => {
    const at = trendCard(items, clock, "e", { metric: "efficiency", at_hr: 140, days: 120, group_by: "month" });
    if (!("card" in at) || !at.card.training) throw new Error("no card");
    expect(at.card.metric).toBe("Pace at 140 bpm");
    expect(at.card.training.group).toBe("month");
    expect(at.card.training.periods.every((p) => /^\w{3} \d{4}$/.test(p))).toBe(true);
    const long = trendCard(items, clock, "l", { metric: "long_run", group_by: "week" });
    if (!("card" in long) || !long.card.training) throw new Error("no card");
    expect(long.card.unit).toBe("km");
    expect(long.card.training.invert).toBeUndefined();
    const longest = Math.max(...items.activities.filter((a) => familyOf(a.sport) === "run").map((a) => a.distanceMeters ?? 0)) / 1000;
    expect(Math.max(...long.card.values)).toBe(longest);
    const cad = trendCard(items, clock, "c", { metric: "cadence" });
    if (!("card" in cad) || !cad.card.training) throw new Error("no card");
    expect(cad.card.unit).toBe("spm");
    expect(cad.card.training.better).toBeUndefined();
    expect(trendCard(items, clock, "x", { metric: "efficiency", sport: "swim", days: 1 })).toHaveProperty("error");
  });
  it("draws periods, first and last value and the change, with no usual range", () => {
    const made = trendCard(items, clock, "e", { metric: "efficiency", group_by: "week" });
    if (!("card" in made) || !made.card.training) throw new Error("no card");
    const c = made.card, t = made.card.training;
    const out = html(c);
    expect(out).not.toContain("cc-band");
    expect(out).not.toContain("usual range");
    expect(out).toContain("var(--h-mint)");
    expect(out).toContain(`Week of ${t.periods[0]}`);
    expect(out).toContain(`Week of ${t.periods[t.periods.length - 1]}`);
    expect(out).toContain(t.shown[0]);
    expect(out).toContain(t.change);
    expect(out).toContain("Left and right arrows move the reading");
  });
  it("is what show_trend draws, with the training source, and the tool says it takes these metrics", async () => {
    const r = await runTool("show_trend", { metric: "efficiency", group_by: "week" }, ctx());
    expect(r.isError).toBeFalsy();
    expect(r.block).toMatchObject({ kind: "trend", training: { group: "week" } });
    expect(r.source).toMatchObject({ title: "Training", href: "/" });
    const health = await runTool("show_trend", { metric: "hrv" }, ctx());
    expect(health.source).toMatchObject({ title: "Health", href: "/health" });
    const def = TOOLS.find((x) => x.name === "show_trend")!;
    expect(JSON.stringify(def.input_schema)).toMatch(/"efficiency","decoupling","cadence","long_run"/);
    expect(JSON.stringify(def.input_schema)).toContain("at_hr");
  });
});
