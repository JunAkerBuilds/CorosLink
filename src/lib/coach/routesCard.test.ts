import { describe, expect, it } from "vitest";
import type { RoutesCard } from "@/data/coachRoutes";
import { seedItems } from "@/data/sampleSeed";
import { REF_EPOCH_UNIX } from "@/data/sync/native";
import { fitLine, timeShares } from "@/components/coach/RouteHistoryCard";
import { athleteItems, type Clock } from "./items";
import { blockNote, RULES } from "./prompt";
import { routesCard } from "./routesCard";
import { runTool, TOOLS, type ToolContext } from "./tools";

// Friday 20 November 2026, 14:10 on the athlete's clock.
const NOW = new Date(2026, 10, 20, 14, 10);
const clock: Clock = { nowMs: NOW.getTime(), offsetMin: NOW.getTimezoneOffset() };
const NOW_REF = NOW.getTime() / 1000 - REF_EPOCH_UNIX;

interface Synth { id: string; name?: string; sport?: string; daysAgo: number; dist?: number; dur?: number; hr?: number; r?: number }
const loop = (r: number) => ({ route: Array.from({ length: 60 }, (_, i) => [45.5 + r * Math.sin((i / 59) * Math.PI * 2), -73.5 + r * (1 - Math.cos((i / 59) * Math.PI * 2))]) });
const synth = (list: Synth[]) => athleteItems(list.flatMap((a) => [
  { collection: "activity", id: a.id, body: { id: a.id, name: a.name ?? "Run", sport: a.sport ?? "run", start: NOW_REF - a.daysAgo * 86400 - 3600, distanceMeters: a.dist, durationSeconds: a.dur, averageHR: a.hr } },
  ...(a.r ? [{ collection: "activity.detail", id: a.id, body: loop(a.r) }] : []),
]), NOW);

const river = synth([
  { id: "now", name: "River loop", daysAgo: 1, dist: 8000, dur: 2400, hr: 150, r: 0.01 },
  { id: "prev", name: "Evening", daysAgo: 30, dist: 8100, dur: 2500, hr: 152, r: 0.01 },
  { id: "fast", name: "Tempo", daysAgo: 60, dist: 8000, dur: 2300, hr: 165, r: 0.01 },
  { id: "old", name: "River loop", daysAgo: 120, dist: 8050, dur: 2600, hr: 155, r: 0.01 },
  { id: "track", name: "Track", daysAgo: 20, dist: 8020, dur: 2380, hr: 149, r: 0.03 },
  { id: "ride", sport: "bike", daysAgo: 3, dist: 8000, dur: 1200, hr: 130, r: 0.01 },
]);

const card = (items = river, input: Record<string, unknown> = {}): RoutesCard => {
  const made = routesCard(items, clock, "ID", { activity_id: "now", ...input });
  if ("error" in made) throw new Error(made.error);
  return made.card;
};

describe("route history card", () => {
  it("charts every run on the same GPS route, oldest first, leaving out other routes and sports", () => {
    const c = card();
    expect(c.kind).toBe("routes");
    expect(c.route).toBe(true);
    expect(c.runs.map((r) => r.id)).toEqual(["old", "fast", "prev", "now"]);
    expect(c.eyebrow).toBe("Same route · 4 runs");
    expect(c.title).toBe("River loop over time");
    const now = c.runs.find((r) => r.id === "now")!;
    expect(now).toMatchObject({ given: true, paceText: "5:00.00 /km", hr: 150, mps: 8000 / 2400 });
    expect(now.perBeat).toBeCloseTo((8000 / 2400) * 60 / 150, 10);
  });
  it("lists this one, the one before it and the fastest, with the fastest marked best", () => {
    const c = card();
    expect(c.runs.filter((r) => r.listed).map((r) => r.id)).toEqual(["fast", "prev", "now"]);
    expect(c.runs.filter((r) => r.best).map((r) => r.id)).toEqual(["fast"]);
    // The first on the route lists the one after it instead.
    const first = card(river, { activity_id: "old" });
    expect(first.runs.filter((r) => r.listed).map((r) => r.id)).toEqual(["old", "fast"]);
  });
  it("keeps to the limit, newest first, always keeping the asked one", () => {
    expect(card(river, { limit: 2 }).runs.map((r) => r.id)).toEqual(["prev", "now"]);
    expect(card(river, { activity_id: "old", limit: 2 }).runs.map((r) => r.id)).toEqual(["old", "now"]);
  });
  it("falls back to distance and name without a route, and says so", () => {
    const c = card(river, { match: "distance" });
    expect(c.route).toBe(false);
    expect(c.eyebrow).toMatch(/^Similar distance · \d+ runs$/);
    expect(c.runs.some((r) => r.id === "track")).toBe(true);
  });
  it("writes pace in the athlete's units and speed for rides", () => {
    const rides = synth([
      { id: "now", sport: "bike", daysAgo: 1, dist: 30000, dur: 3600, hr: 140, r: 0.05 },
      { id: "b", sport: "bike", daysAgo: 8, dist: 30200, dur: 3700, hr: 142, r: 0.05 },
    ]);
    expect(card(rides).runs.at(-1)!.paceText).toBe("30.00 km/h");
    expect(card(rides).eyebrow).toBe("Same route · 2 rides");
  });
  it("hands back an error the model can act on", () => {
    expect(routesCard(river, clock, "ID", { activity_id: "nope" })).toEqual({ error: expect.stringMatching(/no activity/) });
    const alone = synth([{ id: "now", daysAgo: 1, dist: 5000, dur: 1500, hr: 150, r: 0.01 }]);
    expect(routesCard(alone, clock, "ID", { activity_id: "now" })).toEqual({ error: expect.stringMatching(/no other activity like this one/) });
  });
  it("is a Coach tool the model knows, returning the block and the ids it can compare", async () => {
    expect(TOOLS.some((t) => t.name === "show_route_history")).toBe(true);
    expect(RULES).toContain("show_route_history");
    const ctx: ToolContext = { items: river, clock, entries: [], hubNote: null, hub: null, browser: [], newId: () => "ID-1", asked: false };
    const result = await runTool("show_route_history", { activity_id: "now", read: "Faster than in summer." }, ctx);
    expect(result.isError).toBeFalsy();
    expect(result.block).toMatchObject({ kind: "routes", id: "ID-1", read: "Faster than in summer." });
    expect(result.text).toMatch(/now: 5:00\.00 \/km, 150 bpm, 1\.3333 m\/beat \(this one\)/);
    expect(result.text).toMatch(/fast: .* \(fastest\)/);
    expect(blockNote(result.block!)).toMatch(/^\[Showed a route history card: “River loop over time”, oldest first: .* old, .* now\]$/);
  });
  it("draws from the sample athlete, whose one GPS loop falls back to runs of about the same distance", () => {
    const items = athleteItems(seedItems(NOW));
    const drawn = items.activities.map((a) => routesCard(items, clock, "ID", { activity_id: a.id })).find((m) => "card" in m);
    expect(drawn && "card" in drawn ? drawn.card.runs.length : 0).toBeGreaterThanOrEqual(2);
  });
});

describe("route history chart", () => {
  it("places runs by date and fits a line through them", () => {
    timeShares([{ at: 0 }, { at: 50 }, { at: 100 }]).forEach((v, i) => expect(v).toBeCloseTo([0.03, 0.5, 0.97][i], 10));
    timeShares([{ at: 5 }, { at: 5 }]).forEach((v, i) => expect(v).toBeCloseTo([0.03, 0.97][i], 10));
    expect(fitLine([0, 1], [2, 4])).toEqual([2, 4]);
    expect(fitLine([0], [1])).toBeNull();
  });
});
