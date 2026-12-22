import { describe, expect, it } from "vitest";
import { addDays } from "@/lib/calendar";
import { buildDashboard } from "./dashboard";
import { calendarDayOf, dateToRef, type Collection, type NativeActivity, type NativeDayVitals, type NativeSleepNight } from "./native";
import { band, effortOf, estimatedMaxHR, FITNESS_DAYS, fitnessOf, loadOf, loadStatus, localTraining, nightPoints, readinessDetailOf, readinessFeel, readinessOf, trainingOf, zoneWeight } from "./trainingLocal";
import type { SyncItem, SyncView } from "./engine";

// Friday 20 November 2026, 14:10 local.
const NOW = new Date(2026, 10, 20, 14, 10);
const TODAY = "2026-11-20";

let n = 0;
const at = (day: string, hour = 7, minute = 30) => {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(y, m - 1, d, hour, minute);
};
const act = (day: string, minutes: number, more: Partial<NativeActivity> = {}): NativeActivity =>
  ({ id: `a${++n}`, name: "", sport: "run", start: dateToRef(at(day)), durationSeconds: minutes * 60, averageHR: 150, maxHR: 185, ...more });
const vitals = (day: string, more: Partial<NativeDayVitals>): NativeDayVitals => ({ day: calendarDayOf(day), ...more });
const night = (day: string, minutes: number, more: Partial<NativeSleepNight> = {}): NativeSleepNight => ({
  day: calendarDayOf(day), totalMinutes: minutes,
  bedtime: dateToRef(at(addDays(day, -1), 23, 0)), wakeTime: dateToRef(new Date(at(addDays(day, -1), 23, 0).getTime() + minutes * 60000)), ...more,
});
/** Every day from `days` back to today. */
const back = (days: number) => Array.from({ length: days }, (_, k) => addDays(TODAY, -(days - 1 - k)));

describe("fitness and freshness", () => {
  it("reads max heart rate from the workouts, past a lone spike", () => {
    expect(estimatedMaxHR([act(TODAY, 30, { maxHR: 186 }), act(TODAY, 30, { maxHR: 190 })])).toBe(190);
    expect(estimatedMaxHR([act(TODAY, 30, { maxHR: 186 }), act(TODAY, 30, { maxHR: 215 })])).toBe(186);
    expect(estimatedMaxHR([act(TODAY, 30, { maxHR: 90 })])).toBeNull();
  });

  it("scores a workout in Edwards' zones from its average", () => {
    expect(zoneWeight(90, 200)).toBe(0);
    expect(zoneWeight(150, 200)).toBe(3);
    expect(zoneWeight(185, 200)).toBe(5);
    expect(effortOf(act(TODAY, 60, { averageHR: 150 }), 200)).toBe(180);
    expect(effortOf(act(TODAY, 60, { averageHR: undefined }), 200)).toBeNull();
  });

  it("runs the 42- and 7-day averages from the first workout to today", () => {
    const f = fitnessOf([act(addDays(TODAY, -2), 60, { averageHR: 150, maxHR: 200 })], NOW)!;
    expect(f.start).toBe(addDays(TODAY, -2));
    expect(f.fitness).toEqual([4.3, 4.2, 4.1]);
    expect(f.fatigue).toEqual([25.7, 22, 18.9]);
  });

  it("keeps the last year and leaves future workouts out", () => {
    const f = fitnessOf([act(addDays(TODAY, -500), 60), act(addDays(TODAY, 2), 60)], NOW)!;
    expect(f.fitness).toHaveLength(FITNESS_DAYS);
    expect(f.start).toBe(addDays(TODAY, -(FITNESS_DAYS - 1)));
  });

  it("has nothing without heart rate", () => {
    expect(fitnessOf([act(TODAY, 60, { averageHR: undefined, maxHR: undefined })], NOW)).toBeUndefined();
  });
});

describe("training load", () => {
  it("takes the watch's reading from the last two days", () => {
    const load = loadOf([act(TODAY, 30, { trainingLoad: 80 })], [vitals(addDays(TODAY, -1), { acuteLoad: 60, chronicLoad: 50, loadRatio: 1.2, loadComment: "Optimized" })], NOW);
    expect(load).toEqual({ acute: 60, chronic: 50, ratio: 1.2, status: "Optimized", weekTotal: 80 });
  });

  it("works it out from six weeks of workouts otherwise", () => {
    const steady = back(60).map((d) => act(d, 45, { trainingLoad: 50 }));
    // The watch's reading is five days old: too old to stand.
    const load = loadOf(steady, [vitals(addDays(TODAY, -5), { acuteLoad: 10, chronicLoad: 10 })], NOW)!;
    expect(load).toEqual({ acute: 50, chronic: 50, ratio: 1, status: "Optimized", weekTotal: 350 });
  });

  it("says nothing with under six weeks of history", () => {
    expect(loadOf(back(20).map((d) => act(d, 45, { trainingLoad: 50 })), [], NOW)).toBeUndefined();
  });

  it("names the ratio in COROS's words", () => {
    expect([0.5, 0.9, 1.1, 1.4, 1.8].map(loadStatus)).toEqual(["Decreasing", "Maintaining", "Optimized", "Performance", "Excessive"]);
  });
});

describe("readiness", () => {
  const days = back(30).map((d, k) => vitals(d, { hrv: 60 + (k % 3), restingHR: 50 }));
  const nights = back(10).map((d) => night(d, 480, { score: 80 }));

  it("scores a usual day from HRV, sleep and resting heart rate", () => {
    const r = readinessOf(days, nights, undefined, NOW)!;
    expect(r.score).toBeGreaterThanOrEqual(80);
    expect(r.status).toBe(band(r.score));
  });

  it("is held down by a short night", () => {
    const short = [...nights.slice(0, -1), night(TODAY, 240, { score: 40 })];
    expect(readinessOf(days, short, undefined, NOW)!.score).toBeLessThanOrEqual(64);
  });

  it("moves with today's feel check", () => {
    const usual = readinessOf(days, nights, undefined, NOW)!.score;
    const feel = { day: calendarDayOf(TODAY), feel: 1, tags: [] };
    expect(readinessOf(days, nights, feel, NOW)!.score).toBe(usual - 12);
    expect(readinessOf(days, nights, { ...feel, feel: 3, tags: ["unwell"] }, NOW)!.score).toBe(40);
  });

  it("needs HRV or last night among at least two parts", () => {
    expect(readinessOf([], [night(TODAY, 480)], undefined, NOW)).toBeUndefined();
    expect(readinessOf(days.slice(-3), [], undefined, NOW)).toBeUndefined();
  });
});

// The parts the phone's CorosKit Readiness.compute reads that the computer only has with COROS MCP or Illness mode
// (community report: the computer's readiness and the phone's differed).
describe("readiness as the phone works it out", () => {
  const days = back(30).map((d, k) => vitals(d, { hrv: 60 + (k % 3), restingHR: 50 }));
  const nights = back(10).map((d) => night(d, 480, { score: 80 }));
  const recovery = (percent: number, hoursAgo = 1) => ({ recovery: { percent, at: dateToRef(new Date(NOW.getTime() - hoursAgo * 3_600_000)) } });

  it("counts COROS's recovery as training fatigue, 15 of 100, while it was read in the last 12 hours", () => {
    const none = readinessDetailOf(days, nights, undefined, NOW)!;
    const full = readinessDetailOf(days, nights, undefined, NOW, { status: recovery(100) })!;
    expect(full.parts.find((p) => p.kind === "fatigue")).toEqual({ kind: "fatigue", score: 100, value: 100 });
    // The parts' weights are scaled to what's there: the fatigue part's 15 joins the others' 85.
    const others = none.parts.reduce((s, p) => s + p.score * ({ hrv: 30, lastNight: 20, sleepDebt: 15, restingHR: 15, timing: 5 } as Record<string, number>)[p.kind], 0);
    expect(full.score).toBe(Math.round((others + 15 * 100) / 100));
    expect(readinessDetailOf(days, nights, undefined, NOW, { status: recovery(100, 13) })!.parts.some((p) => p.kind === "fatigue")).toBe(false);
  });

  it("takes 10 from training fatigue when the load ratio is over 1.5", () => {
    const part = (loadRatio: number) => readinessDetailOf(days, nights, undefined, NOW, { status: recovery(90), loadRatio })!.parts.find((p) => p.kind === "fatigue")!.score;
    expect([part(1.5), part(1.6)]).toEqual([90, 80]);
  });

  it("is capped at 64 while COROS's recovery is under 50%", () => {
    const r = readinessDetailOf(days, nights, undefined, NOW, { status: recovery(45) })!;
    expect(r.score).toBeLessThanOrEqual(64);
    expect(r.cap).toEqual({ limit: 64, why: "fatigue" });
  });

  it("scores last night's HRV against COROS's range while it learns the athlete's normal", () => {
    const learning = back(5).map((d) => vitals(d, { hrv: 50, restingHR: 50 }));
    const hrv = (rangeLow: number, rangeHigh: number, day = TODAY) => ({ hrv: { day: calendarDayOf(day), average: 50, baseline: 62, rangeLow, rangeHigh } });
    const part = (status?: object) => readinessDetailOf(learning, nights, undefined, NOW, { status })!.parts.find((p) => p.kind === "hrv");
    expect(part()).toBeUndefined();
    expect(part(hrv(45, 70))).toEqual({ kind: "hrv", score: 80, value: 50, normal: 62 });
    expect(part(hrv(55, 70))!.score).toBe(55);
    expect(part(hrv(30, 45))!.score).toBe(88);
    // A status from over a week ago doesn't count.
    expect(part(hrv(45, 70, addDays(TODAY, -7)))).toBeUndefined();
  });

  it("reads Illness mode as feeling unwell: capped at 40 while it's on, as it was on the days it covered", () => {
    const spell = (startDay: string, end?: Date) => ({ spells: [{ start: dateToRef(at(startDay, 9, 0)), ...(end ? { end: dateToRef(end) } : {}) }] });
    expect(readinessOf(days, nights, undefined, NOW, { illness: spell(addDays(TODAY, -2)) })!.score).toBe(40);
    // Turned off yesterday: today reads as the athlete says, yesterday stays unwell.
    const off = spell(addDays(TODAY, -3), at(addDays(TODAY, -1), 20, 0));
    expect(readinessOf(days, nights, undefined, NOW, { illness: off })!.score).toBeGreaterThan(40);
    expect(readinessFeel(undefined, off, addDays(TODAY, -1), NOW)?.tags).toEqual(["unwell"]);
    // It runs out a week after it was turned on.
    expect(readinessOf(days, nights, undefined, NOW, { illness: spell(addDays(TODAY, -8)) })!.score).toBeGreaterThan(40);
    // The athlete's own check-in keeps its feel and gains the tag.
    const feel = { day: calendarDayOf(TODAY), feel: 2, tags: ["sore"] };
    expect(readinessFeel(feel, spell(TODAY), TODAY, NOW)).toEqual({ ...feel, tags: ["sore", "unwell"] });
  });

  it("scores last night on the night's own points, not what the day's naps added", () => {
    const napped = night(TODAY, 420, { score: 90, nightScore: 70, napMinutes: 40, naps: [{ start: 0, end: 2400, asleepMinutes: 40, points: 20 }] });
    expect(nightPoints(napped)).toBe(70);
    // Naps whose points don't add up leave the night's score as the watch summed it before them.
    expect(nightPoints({ ...napped, naps: [{ start: 0, end: 2400, asleepMinutes: 40 }] })).toBe(70);
    expect(nightPoints(night(TODAY, 420, { score: 77 }))).toBe(77);
    const withNap = readinessDetailOf(days, [...nights.slice(0, -1), napped], undefined, NOW)!;
    const plain = readinessDetailOf(days, [...nights.slice(0, -1), night(TODAY, 420, { score: 70, napMinutes: 40 })], undefined, NOW)!;
    expect(withNap.parts.find((p) => p.kind === "lastNight")).toEqual(plain.parts.find((p) => p.kind === "lastNight"));
  });

  it("reads COROS's recovery and Illness mode from the store when no phone sent its training view", () => {
    const store = new Map<string, unknown>([
      ...days.map((d) => [`health.day/${d.day.year}-${d.day.month}-${d.day.day}`, d] as const),
      ...nights.map((d) => [`health.night/${d.day.year}-${d.day.month}-${d.day.day}`, d] as const),
      ["health.status/me", recovery(30)],
    ]);
    const view = {
      get: (c: Collection, id: string) => store.get(`${c}/${id}`),
      all: (c: Collection) => [...store].filter(([k]) => k.startsWith(`${c}/`)).map(([k, body]) => ({ id: k.slice(c.length + 1), body })),
    } as unknown as SyncView;
    expect(trainingOf(view, NOW, { bests: false })?.readiness?.score).toBeLessThanOrEqual(64);
  });
});

describe("the dashboard with no phone", () => {
  it("fills fitness, load and readiness from the computer's own items", () => {
    const activities = back(60).map((d) => act(d, 45, { trainingLoad: 50 }));
    const items = { activities, days: back(30).map((d) => vitals(d, { hrv: 60, restingHR: 50 })), nights: back(10).map((d) => night(d, 480, { score: 80 })) };
    const training = localTraining(items, NOW);
    const board = buildDashboard({ ...items, training, planned: [], routines: [] }, NOW);
    expect(board.fitness?.value).toBeGreaterThan(0);
    expect(board.load?.ratio).toBe(training!.load!.ratio!.toFixed(2));
    expect(board.morning?.rings.map((r) => r.value).every((v) => v !== "—")).toBe(true);
    // The band's word, not its key.
    expect(board.morning?.status).toBe({ primed: "Primed", ready: "Ready", steady: "Steady", low: "Low" }[training!.readiness!.status!]);
  });

  it("is nothing when the computer has nothing", () => {
    expect(localTraining({ activities: [], days: [], nights: [] }, NOW)).toBeUndefined();
  });
});

describe("the watch's thresholds with no phone", () => {
  const hrZones = { basis: "threshold" as const, zones: [{ zone: 1, fromBpm: null, toBpm: 139 }, { zone: 2, fromBpm: 140, toBpm: null }] };
  // An FTP of 0 isn't one.
  const watch = { thresholdHr: 171, maxHr: 196, thresholdPaceSecPerKm: 270, ftp: 0, hrZones };
  const own = { thresholdHr: 171, maxHr: 196, thresholdPaceSecPerKm: 270, hrZones };
  const viewOf = (items: { [C in Collection]?: { id: string; body: unknown }[] }): SyncView => ({
    viewer: { id: "local", handle: "local", displayName: "local", avatarUrl: null },
    all: <C extends Collection>(c: C) => (items[c] ?? []).map((i) => ({ ...i, version: 1 })) as unknown as SyncItem<C>[],
    get: <C extends Collection>(c: C, id: string) => items[c]?.find((i) => i.id === id)?.body as SyncItem<C>["body"] | undefined,
  });

  it("come from the watch.state Local mode writes, with or without anything else", () => {
    expect(localTraining({ activities: [], days: [], nights: [], watch }, NOW)).toEqual(own);
    const training = localTraining({ activities: back(60).map((d) => act(d, 45)), days: [], nights: [], watch }, NOW);
    expect(training).toMatchObject(own);
    expect(training?.fitness).toBeDefined();
    const state = { name: "PACE 4 Pro", via: "computer", training: watch };
    expect(trainingOf(viewOf({ "watch.state": [{ id: "me", body: state }] }), NOW, { bests: false })).toEqual(own);
  });

  it("give way to the phone's training view, and reach Coach", async () => {
    const phone = { thresholdHr: 165 };
    expect(trainingOf(viewOf({ "watch.state": [{ id: "me", body: { training: watch } }], "view.training": [{ id: "me", body: phone }] }), NOW, { bests: false })).toEqual(phone);
    const { athleteItems } = await import("@/lib/coach/items");
    expect(athleteItems([{ collection: "watch.state", id: "me", body: { training: watch } }], NOW).training).toMatchObject(own);
  });
});

describe("Coach with no phone", () => {
  it("reads the computer's training view, and the phone's once one has synced", async () => {
    const { athleteItems } = await import("@/lib/coach/items");
    const rows = [
      ...back(60).map((d, k) => ({ collection: "activity", id: `c${k}`, body: act(d, 45, { trainingLoad: 50 }) })),
      ...back(30).map((d) => ({ collection: "health.day", id: d, body: vitals(d, { hrv: 60, restingHR: 50 }) })),
      ...back(10).map((d) => ({ collection: "health.night", id: d, body: night(d, 480, { score: 80 }) })),
    ];
    const local = athleteItems(rows, NOW).training;
    expect(local?.load?.ratio).toBe(1);
    expect(local?.readiness?.score).toBeGreaterThan(0);
    expect(local?.fitness?.fitness.length).toBe(60);
    const phone = { vo2max: 52 };
    expect(athleteItems([...rows, { collection: "view.training", id: "me", body: phone }], NOW).training).toEqual(phone);
  });
});
