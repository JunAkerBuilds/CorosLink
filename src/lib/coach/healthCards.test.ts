import { describe, expect, it, vi } from "vitest";
import type { MetricCard, ReadinessCard } from "@/data/coach";
import { healthCard, HEALTH_KINDS } from "./healthCards";
import { FIXTURE_CLOCK, healthFixture } from "./healthFixture";
import { athleteItems, type Clock } from "./items";
import { calendarDayKey, msToRef } from "@/data/sync/native";
import { runTool, TOOLS } from "./tools";

const card = <T,>(kind: (typeof HEALTH_KINDS)[number], items = healthFixture(), clock: Clock = FIXTURE_CLOCK) => {
  const made = healthCard(kind, items, clock, "id", {});
  if ("error" in made) throw new Error(made.error);
  return made.card as T;
};

describe("the health cards (CKD13, CKD14)", () => {
  it("draws readiness as the Dashboard works it out, the three parts moving it most first", () => {
    const c = card<ReadinessCard>("readiness");
    expect(c.kind).toBe("readiness");
    expect(c.score).toBeGreaterThan(0);
    expect(c.week).toHaveLength(7);
    expect(c.week[6].score).toBe(c.score);
    expect(c.parts).toHaveLength(3);
    expect(c.parts.map((p) => p.score)).toEqual([...c.parts.map((p) => p.score)].sort((a, b) => a - b));
    expect(c.cap).toBeUndefined();
  });
  it("uses each day's own check-in for readiness and agrees with Today and the synced score", () => {
    const fixture = healthFixture();
    const rows = [
      ...fixture.days.map((body) => ({ collection: "health.day", id: calendarDayKey(body.day), body })),
      ...fixture.nights.map((body) => ({ collection: "health.night", id: calendarDayKey(body.day), body })),
      { collection: "feel.check", id: "2026-12-10", body: { feel: 1, tags: ["unwell"] } },
      { collection: "feel.check", id: "2026-12-09", body: { feel: 5, tags: [] } },
    ];
    const items = athleteItems(rows, new Date(2026, 11, 10, 12));
    const c = card<ReadinessCard>("readiness", items);
    expect(c.score).toBe(items.training?.readiness?.score);
    expect(c.score).toBe(28);
    expect(c.cap).toMatchObject({ limit: 40 });
    expect(c.week[5].score).toBe(athleteItems(rows, new Date(2026, 11, 9, 12)).training?.readiness?.score);
    const phone = athleteItems([...rows, { collection: "view.training", id: "me", body: { readiness: { score: 33, status: "low" } } }]);
    expect(card<ReadinessCard>("readiness", phone)).toMatchObject({ score: 33, band: "low" });
    expect(card<ReadinessCard>("readiness", phone).week[6].score).toBe(33);
  });
  it("opens the requested night and carries rounded minutes to the next hour", () => {
    const items = healthFixture();
    items.nights.at(-3)!.totalMinutes = 419.9;
    const made = healthCard("sleep_night", items, FIXTURE_CLOCK, "id", { date: "2026-12-08" });
    expect(made).toMatchObject({ card: { href: "/health/sleep?night=2026-12-08", value: "7", more: { value: "0" } } });
    expect(card<MetricCard>("sleep_night").href).toBe("/health/sleep?night=2026-12-10");
  });
  it("uses each end of a DST night and honours a remote quarter-hour offset", () => {
    const items = healthFixture();
    const bed = Date.parse("2026-03-08T04:00Z"), wake = Date.parse("2026-03-08T11:00Z");
    items.nights = [{ ...items.nights[0], day: { year: 2026, month: 3, day: 8 },
      bedtime: msToRef(bed), wakeTime: msToRef(wake), totalMinutes: 420 }];
    const nowMs = Date.parse("2026-03-09T12:00Z");
    const offset = vi.spyOn(Date.prototype, "getTimezoneOffset").mockImplementation(function (this: Date) {
      return this.getTime() < Date.parse("2026-03-08T07:00Z") ? 300 : 240;
    });
    try {
      expect(card<MetricCard>("sleep_night", items, { nowMs, offsetMin: 240 }).status).toContain("23:00 → 07:00");
      expect(card<MetricCard>("sleep_night", items, { nowMs, offsetMin: -345 }).status).toContain("09:45 → 16:45");
    } finally { offset.mockRestore(); }
  });
  it("says when a short night caps readiness, and at what", () => {
    const c = card<ReadinessCard>("readiness", healthFixture({ shortNight: true }));
    expect(c.cap).toMatchObject({ limit: 64, why: "under five hours asleep" });
    expect(c.score).toBeLessThanOrEqual(64);
    expect(c.why).toBe("Capped by a short night");
  });
  it("draws resting heart rate against the usual band of the 30 nights before", () => {
    const c = card<MetricCard>("resting_hr");
    expect(c).toMatchObject({ metric: "resting_hr", unit: "bpm", when: "Last night" });
    expect(c.line?.band?.[0]).toBeLessThan(c.line!.band![1]);
    expect(c.line?.values.length).toBe(30);
    expect(c.tiles.map((x) => x.label)).toEqual(["7-night avg", expect.stringMatching(/^Lowest · /), "Your usual"]);
  });
  it("draws stress by day in COROS's levels, since no hourly readings reach this computer", () => {
    const c = card<MetricCard>("stress");
    expect(c.bars).toHaveLength(7);
    expect(c.bars!.at(-1)?.now).toBe(true);
    expect(c.status).toMatch(/· today’s average$/);
  });
  it("draws daily activity against the watch's own goals, with seven days of steps", () => {
    const c = card<MetricCard>("daily_activity");
    expect(c.when).toBe("Today so far");
    expect(c.rings?.map((r) => r.hue)).toEqual(["orange", "mint", "coral"]);
    expect(c.rings?.map((r) => r.target)).toEqual([10_000, 30, 600]);
    expect(c.bars).toHaveLength(7);
    expect(c.goal).toBe(10_000);
    expect(c.status).toMatch(/steps to go$/);
  });
  it("falls back to the athlete's 30-day usual where the watch sent no goal", () => {
    const c = card<MetricCard>("daily_activity", { ...healthFixture(), watch: { goals: { steps: 12_000 } } });
    expect(c.rings![0].target).toBe(12_000);
    expect(c.rings![1].target % 5).toBe(0);
    expect(c.rings![2].target % 50).toBe(0);
  });
  it("draws body weight over 90 days with its trend, body fat, lean mass and body age", () => {
    const c = card<MetricCard>("body");
    expect(c).toMatchObject({ unit: "kg", line: { dots: true } });
    expect(c.tiles.map((x) => x.label)).toEqual(["Body fat", "Lean mass", "Body age"]);
    // Body age 31 against an age of 34 in the Fuel profile: three years younger, in mint.
    expect(c.tiles[2]).toMatchObject({ value: "31", unit: "−3 yrs", hue: "mint" });
    expect(c.status).toMatch(/^−\d+(\.\d)? kg in 87 days, slow and steady$/);
    expect(c.line?.ticks[1]).toBe("Last 87 days");
  });
  it("says how many days a short series of weigh-ins spans", () => {
    const items = { ...healthFixture(), measurements: [{ day: "2026-12-08", weightKg: 70 }, { day: "2026-12-10", weightKg: 69.5 }] };
    const c = card<MetricCard>("body", items);
    expect(c.status).toBe("−0.5 kg in 2 days");
    expect(c.line?.ticks[1]).toBe("Last 2 days");
  });
  it("draws the watch's weight when nothing was typed on the web, as the Body page does", () => {
    const items = { ...healthFixture(), measurements: [], body: { weightKg: 71, weightAt: 818_312_400, bodyAge: { value: 23.5, at: 818_312_400 } }, fuelProfile: { ...healthFixture().fuelProfile!, age: 24 } };
    const c = card<MetricCard>("body", items);
    expect(c).toMatchObject({ value: "71", when: "Mon 7 Dec" });
    // One weigh-in: no change to tell and no line to draw.
    expect(c.status).toBeUndefined();
    expect(c.line).toBeUndefined();
    expect(c.tiles).toEqual([{ value: "23.5", unit: "−0.5 yrs", label: "Body age", hue: "mint" }]);
  });
  it("draws one night with its stages, score and word", () => {
    const c = card<MetricCard>("sleep_night");
    expect(c.when).toBe("Wednesday night");
    expect(c.night?.spans.length).toBeGreaterThan(4);
    expect(c.night?.word).toBeTruthy();
    expect(c.tiles.map((x) => x.label)).toEqual(["Deep · 16%", "REM · 21%", "Awake · 2×"]);
  });
  it("draws the latest day under its date when the phone is a few days behind", () => {
    const later: Clock = { ...FIXTURE_CLOCK, nowMs: FIXTURE_CLOCK.nowMs + 3 * 86_400_000 };
    const ready = card<ReadinessCard>("readiness", healthFixture(), later);
    expect(ready.score).toBe(73);
    expect(ready.week.at(-1)?.day).toBe("2026-12-10");
    const rhr = card<MetricCard>("resting_hr", healthFixture(), later);
    expect(rhr.when).toBe("Thu 10 Dec");
    expect(rhr.line?.ticks[2]).toBe("10 Dec");
    expect(card<MetricCard>("stress", healthFixture(), later)).toMatchObject({ when: "Thu 10 Dec", status: expect.stringMatching(/· the day’s average$/) });
    const steps = card<MetricCard>("daily_activity", healthFixture(), later);
    expect(steps.when).toBe("Thu 10 Dec");
    expect(steps.bars!.at(-1)).toMatchObject({ label: "Thu", now: true });
    expect(steps.status ?? "").not.toMatch(/to go/);
    expect(card<MetricCard>("body", healthFixture(), later).line?.ticks[2]).toBe("8 Dec");
    // Two weeks behind is too old to stand in for today.
    const stale: Clock = { ...FIXTURE_CLOCK, nowMs: FIXTURE_CLOCK.nowMs + 15 * 86_400_000 };
    for (const kind of ["resting_hr", "stress", "daily_activity"] as const) expect(healthCard(kind, healthFixture(), stale, "id", {})).toHaveProperty("error");
  });
  it("says what's missing instead of drawing an empty card", () => {
    const empty = { ...healthFixture(), days: [], nights: [], measurements: [], body: undefined };
    for (const kind of HEALTH_KINDS) expect(healthCard(kind, empty, FIXTURE_CLOCK, "id", {})).toHaveProperty("error");
  });
  it("is offered to the model as one tool with a kind", async () => {
    expect(TOOLS.find((x) => x.name === "show_health_card")).toBeTruthy();
    const r = await runTool("show_health_card", { kind: "resting_hr" }, { items: healthFixture(), clock: FIXTURE_CLOCK, newId: () => "ID", entries: [] } as never);
    expect(r).toMatchObject({ block: { kind: "metric", metric: "resting_hr", id: "ID" } });
    expect(r.text).toMatch(/On the card: Resting heart rate \(Last night\): \d+ bpm/);
    expect((await runTool("show_health_card", { kind: "steps" }, { items: healthFixture(), clock: FIXTURE_CLOCK, newId: () => "ID", entries: [] } as never)).isError).toBe(true);
  });
});
