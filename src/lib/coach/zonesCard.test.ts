import { describe, expect, it } from "vitest";
import { secondsOf, shareOf, type ZonesCard } from "@/data/coachZones";
import { seedItems } from "@/data/sampleSeed";
import { athleteItems, type Clock } from "./items";
import { blockNote } from "./prompt";
import { runTool, TOOLS, type ToolContext } from "./tools";
import { MAX_WEEKS, splitOf, weeklySplit } from "./zonesCard";

// Friday 20 November 2026, 14:10 on the athlete's clock.
const NOW = new Date(2026, 10, 20, 14, 10);
const clock: Clock = { nowMs: NOW.getTime(), offsetMin: NOW.getTimezoneOffset() };
const items = athleteItems(seedItems(NOW));
let n = 0;
const ctx = (): ToolContext => ({ items, clock, entries: [], hubNote: null, hub: null, browser: [], newId: () => `ID-${++n}`, asked: false });

describe("the zones card's weekly split", () => {
  it("puts Z1–2 in easy, Z3 in middle and Z4 and up in hard", () => {
    expect(splitOf(new Map([[1, 600], [2, 1200.5], [3, 300], [4, 120], [5, 60.25]]))).toEqual({ easy: 1800.5, middle: 300, hard: 180.25 });
    expect(splitOf(undefined)).toEqual({ easy: 0, middle: 0, hard: 0 });
  });
  it("gives shares to two places, and nothing for an empty split", () => {
    const s = { easy: 2, middle: 1, hard: 0 };
    expect(secondsOf(s)).toBe(3);
    expect([shareOf(s, "easy"), shareOf(s, "middle"), shareOf(s, "hard")]).toEqual([66.67, 33.33, 0]);
    expect(shareOf({ easy: 0, middle: 0, hard: 0 }, "easy")).toBe(0);
  });
  it("has a row for every week of the range, oldest first, with empty weeks at zero", () => {
    const per = new Map([
      ["2026-11-02", new Map([[2, 3600], [3, 600]])],
      ["2026-11-16", new Map([[1, 1800], [5, 200]])],
    ]);
    const { weeks, inRange } = weeklySplit(per, "2026-10-24", "2026-11-20");
    expect(inRange).toBe(5);
    expect(weeks.map((w) => w.monday)).toEqual(["2026-10-19", "2026-10-26", "2026-11-02", "2026-11-09", "2026-11-16"]);
    expect(weeks[2]).toEqual({ monday: "2026-11-02", easy: 3600, middle: 600, hard: 0 });
    expect(weeks[3]).toEqual({ monday: "2026-11-09", easy: 0, middle: 0, hard: 0 });
    expect(weeks[4]).toEqual({ monday: "2026-11-16", easy: 1800, middle: 0, hard: 200 });
  });
  it("keeps the newest weeks when the range is long", () => {
    const { weeks, inRange } = weeklySplit(new Map(), "2026-01-01", "2026-11-20");
    expect(inRange).toBe(47);
    expect(weeks).toHaveLength(MAX_WEEKS);
    expect(weeks[weeks.length - 1].monday).toBe("2026-11-16");
  });
});

describe("show_zones", () => {
  it("is a tool the model can call, with read_zones' range and sport", () => {
    const def = TOOLS.find((t) => t.name === "show_zones")!;
    expect(Object.keys(def.input_schema.properties)).toEqual(["start_date", "end_date", "days", "sport", "title", "read"]);
  });
  it("draws the seeded runs' split week by week, the same time as read_zones counts", async () => {
    const r = await runTool("show_zones", { sport: "run", read: "Mostly easy." }, ctx());
    expect(r.isError).toBeFalsy();
    const card = r.block as ZonesCard;
    expect(card).toMatchObject({ kind: "zones", title: "Easy, middle and hard", read: "Mostly easy.", href: "/sports/running", hrefLabel: "Open Sports" });
    expect(card.eyebrow).toMatch(/^Heart rate zones · Runs · /);
    expect(card.weeks.length).toBeGreaterThanOrEqual(4);
    expect(card.weeks.at(-1)!.monday).toBe("2026-11-16");
    const summed = card.weeks.reduce((s, w) => s + secondsOf(w), 0);
    expect(summed).toBeCloseTo(secondsOf(card.total), 6);
    expect(secondsOf(card.total)).toBeGreaterThan(0);
    expect(r.text).toMatch(/^The athlete sees this card now\./);
    expect(r.text).toMatch(/Overall: easy [\d.]+% · middle [\d.]+% · hard [\d.]+% of /);
    expect(r.source).toMatchObject({ title: "Sports", href: "/sports/running" });
    expect(blockNote(card)).toMatch(/^\[Showed a zones card: /);
  });
  it("says so instead of drawing an empty card", async () => {
    expect(await runTool("show_zones", { start_date: "2001-01-01", end_date: "2001-01-31" }, ctx())).toMatchObject({ isError: true, text: expect.stringMatching(/^Error: no activities from /) });
  });
});
