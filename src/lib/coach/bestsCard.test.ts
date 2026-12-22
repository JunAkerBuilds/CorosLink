import { describe, expect, it } from "vitest";
import { seedItems } from "@/data/sampleSeed";
import { REF_EPOCH_UNIX } from "@/data/sync/native";
import { readBestEfforts } from "./analysis";
import { bestPair, bestsCard, type Best } from "./bestsCard";
import { athleteItems, type Clock } from "./items";
import { runTool, TOOLS, type ToolContext } from "./tools";

// Friday 20 November 2026, 14:10 on the athlete's clock.
const NOW = new Date(2026, 10, 20, 14, 10);
const clock: Clock = { nowMs: NOW.getTime(), offsetMin: NOW.getTimezoneOffset() };
const NOW_REF = NOW.getTime() / 1000 - REF_EPOCH_UNIX;

/** A time stream sampled every 5 s: each piece is [seconds, metres per second, heart rate, watts?]. */
function pieces(list: [number, number, number, number?][]) {
  const x: number[] = [], speedMps: number[] = [], hr: number[] = [], powerW: number[] = [];
  let t = 0;
  for (const [sec, v, h, w] of list) for (let s = 0; s <= sec; s += 5) { x.push(t); speedMps.push(v); hr.push(h); if (w !== undefined) powerW.push(w); t += 5; }
  return { streams: { axis: "time", x, speedMps, hr, ...(powerW.length ? { powerW } : {}) } };
}
const activity = (id: string, daysAgo: number, detail: ReturnType<typeof pieces>, sport = "run") => [
  { collection: "activity", id, body: { id, name: id, sport, start: NOW_REF - daysAgo * 86400 - 7200 } },
  { collection: "activity.detail", id, body: detail },
];

const runs = athleteItems([
  ...activity("long", 500, pieces([[3030, 10000 / 3000, 145]])),
  ...activity("old", 400, pieces([[1230, 5000 / 1200, 150]])),
  ...activity("new", 10, pieces([[1170, 5000 / 1140, 160]])),
  { collection: "view.training", id: "t", body: { bests: [{ name: "10K", meters: 10000, seconds: 2950, at: NOW_REF - 600 * 86400 }] } },
], NOW);

const b = (value: number, day: string): Best => ({ value, day });

describe("best efforts card", () => {
  it("picks the period's best and the all-time best, and marks a new one only when it beat an earlier effort", () => {
    const all = [b(240, "2025-10-01"), b(228, "2026-11-10"), b(235, "2026-03-01")];
    expect(bestPair(all, "2026-01-01", "2026-11-20", false)).toEqual({ period: all[1], allTime: all[1], pb: true });
    expect(bestPair([b(220, "2025-10-01"), all[1]], "2026-01-01", "2026-11-20", false)).toMatchObject({ period: all[1], allTime: { value: 220 }, pb: false });
    // The first effort ever isn't a new personal best, and a tie goes to the earlier day.
    expect(bestPair([all[1]], "2026-01-01", "2026-11-20", false).pb).toBe(false);
    expect(bestPair([b(228, "2025-05-01"), all[1]], "2026-01-01", "2026-11-20", false)).toMatchObject({ allTime: { day: "2025-05-01" }, pb: false });
    // Power: higher is better; a best after the period isn't the period's.
    expect(bestPair([b(280, "2025-01-01"), b(300, "2026-02-01"), b(310, "2026-12-01")], "2026-01-01", "2026-11-20", true)).toMatchObject({ period: { value: 300 }, allTime: { value: 310 }, pb: false });
    expect(bestPair([], "2026-01-01", "2026-11-20", true)).toEqual({ period: undefined, allTime: undefined, pb: false });
  });

  it("shapes a row per distance with this year beside the all-time bests from the streams and the watch", () => {
    const made = bestsCard(runs, clock, "c1", { read: "Two new bests." });
    if ("error" in made) throw new Error(made.error);
    const c = made.card;
    expect(c).toMatchObject({ kind: "bests", id: "c1", periodLabel: "2026", title: "2 new personal bests", href: "/activities/new", read: "Two new bests." });
    expect(c.rows.map((r) => r.label)).toEqual(["1 km", "5 km", "10 km"]);
    expect(c.rows[0]).toMatchObject({ period: "3:48.00", allTime: "3:48.00", pb: true, when: "10 Nov" });
    expect(c.rows[1]).toMatchObject({ period: "19:00.00", pb: true });
    // Nothing went 10 km this year; the watch's record beats the stream's.
    expect(c.rows[2]).toEqual({ label: "10 km", allTime: "49:10.00", allTimeWhen: expect.stringMatching(/ 2025$/) });
  });

  it("takes a range, and without an earlier effort marks nothing new", () => {
    const made = bestsCard(runs, clock, "c2", { start_date: "2025-01-01", end_date: "2025-12-31", title: "Last year" });
    if ("error" in made) throw new Error(made.error);
    expect(made.card).toMatchObject({ periodLabel: "This period", title: "Last year", href: "/activities/old" });
    expect(made.card.rows[1]).toMatchObject({ label: "5 km", period: "20:00.00", allTime: "19:00.00" });
    expect(made.card.rows.some((r) => r.pb)).toBe(false);
  });

  it("uses 1, 5, 20 and 60 minute power on a bike", () => {
    const rides = athleteItems([
      ...activity("r1", 400, pieces([[1300, 9, 140, 280]]), "bike"),
      ...activity("r2", 30, pieces([[1300, 9, 150, 300]]), "bike"),
    ], NOW);
    const made = bestsCard(rides, clock, "c3", { sport: "ride" });
    if ("error" in made) throw new Error(made.error);
    expect(made.card.rows.map((r) => r.label)).toEqual(["1 min power", "5 min power", "20 min power"]);
    expect(made.card.rows[2]).toMatchObject({ period: "300 W", pb: true });
  });

  it("draws from the sample athlete's runs and rides", () => {
    const sample = athleteItems(seedItems(NOW));
    for (const sport of ["run", "ride"]) {
      const made = bestsCard(sample, clock, "s", { sport });
      if ("error" in made) throw new Error(made.error);
      expect(made.card.rows.length).toBeGreaterThan(0);
      expect(made.card.rows.every((r) => r.allTime)).toBe(true);
    }
  });

  it("is a tool that hands back an error the model can act on", async () => {
    expect(TOOLS.some((t) => t.name === "show_best_efforts")).toBe(true);
    const ctx: ToolContext = { items: runs, clock, entries: [], hubNote: null, hub: null, browser: [], newId: () => "ID", asked: false };
    expect(await runTool("show_best_efforts", {}, ctx)).toMatchObject({ block: { kind: "bests" } });
    expect(await runTool("show_best_efforts", { sport: "swim" }, ctx)).toMatchObject({ isError: true });
  });

  it("shows swim personal bests the phone sent under the sport name swim", () => {
    const swim = athleteItems([
      ...activity("swim-1", 10, pieces([[100, 2, 140]]), "poolSwim"),
      { collection: "view.training", id: "t", body: { bests: [{ name: "400 m", meters: 400, seconds: 400, at: NOW_REF - 20 * 86400, sport: "swim", activityId: "swim-1" }] } },
    ], NOW);
    const made = bestsCard(swim, clock, "s", { sport: "swim" });
    if ("error" in made) throw new Error(made.error);
    expect(made.card.rows.find((r) => r.label === "400 m")?.allTime).toBe("6:40.00");
  });

  it("never takes a personal best from a treadmill run, but reads one asked for by its id", async () => {
    const items = athleteItems([
      ...activity("road", 400, pieces([[1230, 5000 / 1200, 150]])),
      ...activity("mill", 10, pieces([[1000, 5000 / 900, 160]]), "indoorRun"),
    ], NOW);
    const made = bestsCard(items, clock, "c", { start_date: "2025-01-01", end_date: "2026-11-20" });
    if ("error" in made) throw new Error(made.error);
    expect(made.card.rows.find((r) => r.label === "5 km")).toMatchObject({ period: "20:00.00", allTime: "20:00.00" });
    const range = readBestEfforts(items, clock, { sport: "run", start_date: "2025-01-01", end_date: "2026-11-20", distances_m: [5000] });
    expect(range).toContain("20:00.00");
    expect(range).not.toContain("15:00.00");
    expect(range).toContain("1 treadmill run left out");
    expect(readBestEfforts(items, clock, { activity_id: "mill", distances_m: [5000] })).toContain("15:00.00");
  });
});
