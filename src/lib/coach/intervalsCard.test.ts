import { afterEach, describe, expect, it } from "vitest";
import type { IntervalsCard } from "@/data/coach";
import { REF_EPOCH_UNIX } from "@/data/sync/native";
import { useUnitsNow } from "@/lib/units";
import { intervalsCard, repDistance } from "./intervalsCard";
import { athleteItems, type Clock } from "./items";
import { runTool, TOOLS, type ToolContext } from "./tools";

// Friday 20 November 2026, 14:10 on the athlete's clock.
const NOW = new Date(2026, 10, 20, 14, 10);
const clock: Clock = { nowMs: NOW.getTime(), offsetMin: NOW.getTimezoneOffset() };
const NOW_REF = NOW.getTime() / 1000 - REF_EPOCH_UNIX;

/** A time stream sampled every 5 s: each piece is [seconds, metres per second, heart rate]. */
function pieces(list: [number, number, number][]) {
  const x: number[] = [], speedMps: number[] = [], hr: number[] = [];
  let t = 0;
  for (const [sec, v, h] of list) for (let s = 0; s < sec; s += 5) { x.push(t); speedMps.push(v); hr.push(h); t += 5; }
  const [, v, h] = list[list.length - 1];
  x.push(t); speedMps.push(v); hr.push(h);
  return { streams: { axis: "time", x, speedMps, hr } };
}
const run = (id: string, name: string, list: [number, number, number][], sport = "run") => [
  { collection: "activity", id, body: { id, name, sport, start: NOW_REF - 2 * 86400, distanceMeters: 6000, durationSeconds: 1900, averageHR: 150 } },
  { collection: "activity.detail", id, body: pieces(list) },
];

// 5 × 400 m with 90 s jogs: the reps slow from 80 s to 90 s while the heart rate climbs a beat a rep.
const TRACK: [number, number, number][] = [[600, 2.8, 130]];
[80, 80, 85, 85, 90].forEach((s, k) => TRACK.push([s, 400 / s, 165 + k], [90, 1.8, 140]));
TRACK.push([300, 2.8, 135]);
// 4 × 3 min, each a little faster and so a little longer.
const TIMED: [number, number, number][] = [[600, 2.8, 130]];
[4, 4.4, 4.8, 5.2].forEach((v, k) => TIMED.push([180, v, 160 + 2 * k], [120, 2.5, 140]));
TIMED.push([300, 2.8, 135]);

const items = athleteItems([...run("i", "6 × 400 m", TRACK), ...run("p", "Minutes", TIMED), ...run("s", "Steady", [[1800, 10 / 3, 145]])], NOW);
const card = (id: string, extra: Record<string, unknown> = {}): IntervalsCard => {
  const made = intervalsCard(items, clock, "card", { activity_id: id, ...extra });
  if (!("card" in made)) throw new Error(made.error);
  return made.card;
};

afterEach(() => useUnitsNow("metric"));

describe("the intervals card", () => {
  it("gives each rep its time over the same distance, the fade and the heart rate creep", () => {
    const c = card("i", { read: "Faded a little.", title: "Track 400s" });
    expect(c).toMatchObject({ kind: "intervals", activityId: "i", title: "Track 400s", read: "Faded a little.", measure: "time", eyebrow: "Intervals · Wed 18 Nov" });
    expect(c.reps).toHaveLength(5);
    expect(c.reps.map((r) => r.peakHr)).toEqual([165, 166, 167, 168, 169]);
    for (const r of c.reps) expect(r.label).toMatch(/^1:\d\d\.\d\d$/);
    // Taller for harder: the first rep is the quickest, the last the slowest.
    expect(c.reps[0].effort).toBeGreaterThan(c.reps[4].effort);
    const [avg, fade, creep] = c.stats;
    expect(avg).toMatchObject({ label: "Avg rep", unit: "/400 m" });
    expect(avg.value).toMatch(/^1:2\d\.\d\d$/);
    expect(fade).toMatchObject({ label: "Fade", unit: "s", hue: "coral" });
    expect(fade.value).toMatch(/^\+\d+\.\d\d$/);
    expect(creep).toMatchObject({ label: "HR creep", unit: "bpm" });
    // Four beats between the reps' own heart rates, and a little more where the first rep's edge takes in the jog.
    expect(creep.value).toMatch(/^\+\d\.\d$/);
    expect(Number(creep.value.slice(1))).toBeGreaterThanOrEqual(4);
    expect(Number(creep.value.slice(1))).toBeLessThan(6);
    expect(c.chartLabel).toBe("5 reps as bars, taller for harder, with peak heart rate from 165 to 169 bpm");
  });
  it("gives reps of different lengths their pace, and a quicker last rep no fade", () => {
    const c = card("p");
    expect(c.measure).toBe("pace");
    expect(c.reps).toHaveLength(4);
    for (const r of c.reps) expect(r.label).toMatch(/^\d:\d\d\.\d\d$/);
    expect(c.stats[0].unit).toBe("/km");
    expect(c.stats[1]).toMatchObject({ unit: "s/km", hue: "mint" });
    expect(c.stats[1].value).toMatch(/^−\d+\.\d\d$/);
    expect(c.title).toBe("Minutes");
  });
  it("writes pace per mile in imperial units", () => {
    useUnitsNow("imperial");
    const c = card("p");
    expect(c.stats[0].unit).toBe("/mi");
    expect(c.stats[1].unit).toBe("s/mi");
  });
  it("names a rep's distance the way a session does", () => {
    expect(repDistance(803)).toBe("800 m");
    expect(repDistance(1590)).toBe("1600 m");
    expect(repDistance(3010)).toBe("3 km");
  });
  it("says why there is no card for a steady run or an unknown id", () => {
    expect(intervalsCard(items, clock, "x", { activity_id: "s" })).toMatchObject({ error: expect.stringMatching(/^No clear work and rest/) });
    expect(intervalsCard(items, clock, "x", { activity_id: "nope" })).toMatchObject({ error: expect.stringMatching(/no activity with that id/) });
  });
  it("is a Coach tool that hands back the card", async () => {
    expect(TOOLS.some((t) => t.name === "show_intervals")).toBe(true);
    const ctx: ToolContext = { items, clock, entries: [], hubNote: null, hub: null, browser: [], newId: () => "ID-1", asked: false };
    const done = await runTool("show_intervals", { activity_id: "i", read: "Faded a little." }, ctx);
    expect(done.block).toMatchObject({ kind: "intervals", id: "ID-1", activityId: "i" });
    expect(done.source).toMatchObject({ href: "/activities/i" });
    expect(await runTool("show_intervals", { activity_id: "s" }, ctx)).toMatchObject({ isError: true });
  });
});
