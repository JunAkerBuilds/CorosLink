import { beforeEach, describe, expect, it } from "vitest";
import { isMissing } from "@/data/sports";
import { PHONE_ONLY } from "@/data/training";
import { athleteItems } from "@/lib/coach/items";
import { readTraining } from "@/lib/coach/read";
import { activityFromNative, effortsFor } from "./activities";
import { trimmedRows } from "./activityTrim";
import { activityEfforts, bestFamily, bestsFromView, bestsFromViewAsync, clearBestsCache, computeBests, mergeBests, setBestsBatchRunner } from "./bests";
import { buildDashboard } from "./dashboard";
import type { SyncItem, SyncView } from "./engine";
import { dateToRef, type ActivityDetailBody, type Collection, type NativeActivity, type ViewTrainingBody } from "./native";
import { sportsFromItems } from "./sports";
import { localTraining, trainingOf, trainingOfAsync } from "./trainingLocal";

// Monday 7 December 2026, 15:00 local.
const NOW = new Date(2026, 11, 7, 15, 0);
const at = (y: number, m: number, d: number, h = 8) => dateToRef(new Date(y, m - 1, d, h, 0));

const runAct = (id: string, start: number, more: Partial<NativeActivity> = {}): NativeActivity => ({
  id, name: id, sport: "run", start, ...more,
});

const distStream = (meters: number, speedMps: number, steps = 50): ActivityDetailBody => ({
  streams: {
    axis: "distance",
    x: Array.from({ length: steps + 1 }, (_, i) => (meters * i) / steps),
    speedMps: Array.from({ length: steps + 1 }, () => speedMps),
  },
});

const timeStream = (seconds: number, speedMps: number, steps = 50): ActivityDetailBody => ({
  streams: {
    axis: "time",
    x: Array.from({ length: steps + 1 }, (_, i) => (seconds * i) / steps),
    speedMps: Array.from({ length: steps + 1 }, () => speedMps),
  },
});

function makeView(
  items: { [C in Collection]?: SyncItem<C>[] },
  viewerId = "local",
): SyncView {
  return {
    viewer: { id: viewerId, handle: viewerId, displayName: viewerId, avatarUrl: null },
    all: <C extends Collection>(c: C) => (items[c] ?? []) as SyncItem<C>[],
    get: <C extends Collection>(c: C, id: string) => (items[c] as SyncItem<C>[] | undefined)?.find((i) => i.id === id)?.body,
  };
}

describe("personal bests on desktop", () => {
  beforeEach(() => clearBestsCache());

  it("extracts running and swimming bests from distance streams, time streams, laps and whole-activity fallback", () => {
    const a1 = runAct("r1", at(2025, 5, 10), { distanceMeters: 5200, durationSeconds: 1300 });
    const e1 = activityEfforts(a1, distStream(5200, 4));
    expect(e1.map((e) => [e.name, e.seconds])).toEqual([
      ["400 m", 100], ["1K", 250], ["1 mile", 402.34], ["5K", 1250],
    ]);

    const a2 = runAct("r2", at(2025, 6, 1), { sport: "track", distanceMeters: 10000, durationSeconds: 2500 });
    const e2 = activityEfforts(a2, timeStream(2500, 4));
    expect(e2.find((e) => e.name === "10K")?.seconds).toBe(2500);

    // Pool swim with laps and rest intervals (0 m laps advance time without advancing distance).
    const swim: NativeActivity = { id: "s1", name: "Pool", sport: "poolSwim", start: at(2026, 2, 14), distanceMeters: 400, durationSeconds: 440 };
    const swimDetail: ActivityDetailBody = {
      laps: [
        { n: 1, distanceM: 200, durationS: 190 },
        { n: 2, distanceM: 0, durationS: 30 },
        { n: 3, distanceM: 200, durationS: 220 },
      ],
    };
    const es = activityEfforts(swim, swimDetail);
    expect(es.find((e) => e.name === "200 m")?.seconds).toBe(190);
    expect(es.find((e) => e.name === "400 m")?.seconds).toBe(440);

    // Whole-activity fallback without streams or laps: matches 5K when distance is 5.05 km, never invents a 1K.
    const summaryOnly = runAct("r3", at(2024, 9, 1), { distanceMeters: 5050, durationSeconds: 1210 });
    expect(activityEfforts(summaryOnly, undefined)).toEqual([{ name: "5K", meters: 5000, seconds: 1210 }]);
    const midRun = runAct("r4", at(2024, 9, 2), { distanceMeters: 8000, durationSeconds: 2400 });
    expect(activityEfforts(midRun, undefined)).toEqual([]);
  });

  it("ignores walks, hikes, rides, future activities and corrupt GPS spikes", () => {
    const walk: NativeActivity = { id: "w", name: "Walk", sport: "walk", start: at(2026, 11, 1), distanceMeters: 5000, durationSeconds: 3000 };
    const hike: NativeActivity = { id: "h", name: "Hike", sport: "hike", start: at(2026, 11, 2), distanceMeters: 10000, durationSeconds: 7200 };
    const ride: NativeActivity = { id: "b", name: "Ride", sport: "bike", start: at(2026, 11, 3), distanceMeters: 20000, durationSeconds: 2400 };
    const future = runAct("f", at(2027, 1, 1), { distanceMeters: 5000, durationSeconds: 900 });
    const glitch = runAct("g", at(2026, 11, 4), { distanceMeters: 5000, durationSeconds: 100 });
    const details = new Map<string, ActivityDetailBody>([
      ["w", distStream(5000, 1.8)],
      ["h", distStream(10000, 1.5)],
      ["b", distStream(20000, 9)],
      ["f", distStream(5000, 5.5)],
      ["g", distStream(5000, 50)], // 50 m/s GPS teleport
    ]);
    expect(computeBests([walk, hike, ride, future, glitch], details, NOW)).toEqual([]);
  });

  it("times a best effort by the watch's clock, stops included, as COROS and Strava do, and leaves treadmill runs out", () => {
    // 5 km at 4 m/s (1250 s running) with a 60 s stop at 2.5 km: the speed alone would say 1250 s, the clock 1310 s.
    const steps = 50, x = Array.from({ length: steps + 1 }, (_, i) => (5000 * i) / steps);
    const elapsedS = x.map((m) => m / 4 + (m > 2500 ? 60 : 0));
    const stopped: ActivityDetailBody = { streams: { axis: "distance", x, speedMps: x.map(() => 4), elapsedS } };
    const run = runAct("clock", at(2026, 10, 16), { distanceMeters: 5000, durationSeconds: 1250 });
    expect(activityEfforts(run, stopped).find((e) => e.name === "5K")?.seconds).toBe(1310);
    // A recording without the clock (a phone's) is still timed from its speed.
    expect(activityEfforts(run, distStream(5000, 4)).find((e) => e.name === "5K")?.seconds).toBe(1250);
    // A clock that goes backwards isn't one: the speed is used instead.
    const broken = { streams: { ...stopped.streams!, elapsedS: elapsedS.map((t, i) => (i === 10 ? 0 : t)) } };
    expect(activityEfforts(run, broken).find((e) => e.name === "5K")?.seconds).toBe(1250);
    // As on COROS, only Run, Track Run and Trail Run set personal bests: not a treadmill run.
    const treadmill = runAct("tm", at(2026, 10, 17), { sport: "indoorRun", distanceMeters: 5000, durationSeconds: 1000 });
    expect(activityEfforts(treadmill, distStream(5000, 5))).toEqual([]);
    expect(computeBests([run, treadmill], new Map([["clock", stopped], ["tm", distStream(5000, 5)]]), NOW).find((b) => b.name === "5K")).toMatchObject({ seconds: 1310, activityId: "clock" });
    // The activity page's best efforts use the same clock, so it never says a run beat a best it didn't.
    const rows = effortsFor(activityFromNative("clock", run)!, stopped, null, undefined);
    expect(rows.find((r) => r.what === "5 km")?.value).toMatch(/^21:50/);
  });

  it("sends the watch's clock to the off-thread worker with the rest of a slim job", async () => {
    const x = Array.from({ length: 51 }, (_, i) => i * 100);
    const detail: ActivityDetailBody = { streams: { axis: "distance", x, speedMps: x.map(() => 4), elapsedS: x.map((m) => m / 4 + (m > 2500 ? 60 : 0)), hr: x.map(() => 150) } };
    const acts = Array.from({ length: 8 }, (_, i) => runAct(`c${i}`, at(2026, 10, i + 1), { distanceMeters: 5000, durationSeconds: 1250 }));
    const view = makeView({ activity: acts.map((a) => ({ id: a.id, version: 1, body: a })), "activity.detail": acts.map((a) => ({ id: a.id, version: 1, body: detail })) });
    const seen: unknown[] = [];
    setBestsBatchRunner(async (jobs) => {
      for (const j of jobs) seen.push(j.detail);
      return Object.fromEntries(jobs.map((j) => [j.id, activityEfforts(j.activity, j.detail)]));
    });
    try {
      expect((await bestsFromViewAsync(view, NOW)).find((b) => b.name === "5K")?.seconds).toBe(1310);
      expect(Object.keys((seen[0] as { streams: object }).streams).sort()).toEqual(["axis", "elapsedS", "speedMps", "x"]);
    } finally {
      setBestsBatchRunner(null);
    }
  });

  it("picks all-time bests across years rather than only this month, breaking ties to the earlier day", () => {
    const oldFast = runAct("old-2024", at(2024, 4, 14), { distanceMeters: 10000, durationSeconds: 2400 });
    const tieLater = runAct("tie-2025", at(2025, 3, 2), { distanceMeters: 5000, durationSeconds: 1200 });
    const thisMonthSlow = runAct("dec-2026", at(2026, 12, 2), { distanceMeters: 10000, durationSeconds: 3000 });
    const details = new Map<string, ActivityDetailBody>([
      ["old-2024", distStream(10000, 10000 / 2400)], // 4:00/km (5K = 20:00, 10K = 40:00)
      ["tie-2025", distStream(5000, 5000 / 1200)],   // 4:00/km (5K = 20:00 tie)
      ["dec-2026", distStream(10000, 10000 / 3000)], // 5:00/km (slower, this month)
    ]);
    const bests = computeBests([thisMonthSlow, tieLater, oldFast], details, NOW);
    const fiveK = bests.find((b) => b.name === "5K")!;
    const tenK = bests.find((b) => b.name === "10K")!;
    expect(fiveK).toMatchObject({ seconds: 1200, activityId: "old-2024", at: oldFast.start });
    expect(tenK).toMatchObject({ seconds: 2400, activityId: "old-2024", at: oldFast.start });
  });

  it("merges desktop-computed all-time bests over stale or this-month-only phone bests", () => {
    const phoneBests: NonNullable<ViewTrainingBody["bests"]> = [
      // Phone only had this month's 5K (24:00), an old Marathon, and a 400 m without an activityId.
      { name: "400 m", meters: 400, seconds: 74.5, at: at(2026, 11, 12), sport: "run" },
      { name: "5K", meters: 5000, seconds: 1440, at: at(2026, 12, 1), sport: "run", activityId: "dec-run" },
      { name: "1K", meters: 1000, seconds: 235.12, at: at(2026, 12, 1), sport: "run", activityId: "same-act" },
      { name: "Marathon", meters: 42195, seconds: 11800, at: at(2023, 10, 8), sport: "run", activityId: "remote-mara" },
    ];
    const computed: NonNullable<ViewTrainingBody["bests"]> = [
      // Same activity as phone's 400 m (no activityId on phone record, same `at`): keep the phone's unthinned time.
      { name: "400 m", meters: 400, seconds: 73.1, at: at(2026, 11, 12), sport: "run", activityId: "nov-400" },
      // Faster older 5K from COROS import history, plus a 10K the phone never had.
      { name: "5K", meters: 5000, seconds: 1180, at: at(2024, 5, 19), sport: "run", activityId: "old-5k" },
      // Same activity as phone's 1K, slightly different due to stream thinning: phone's unthinned time stays.
      { name: "1K", meters: 1000, seconds: 234.8, at: at(2026, 12, 1), sport: "run", activityId: "same-act" },
      { name: "10K", meters: 10000, seconds: 2490, at: at(2024, 11, 3), sport: "run", activityId: "old-10k" },
    ];
    const merged = mergeBests(phoneBests, computed);
    expect(merged.map((b) => [b.name, b.seconds, b.activityId])).toEqual([
      ["400 m", 74.5, undefined],
      ["1K", 235.12, "same-act"],
      ["5K", 1180, "old-5k"],
      ["10K", 2490, "old-10k"],
      ["Marathon", 11800, "remote-mara"],
    ]);
  });

  it("drops a phone's best set on a recording trimmed since, everywhere bests are read", () => {
    // 5 km at 4 m/s, then 1 km in a car at 9 m/s: the phone's 1K comes from the drive home.
    const x = Array.from({ length: 61 }, (_, i) => i * 100);
    const drive = runAct("drive", at(2026, 12, 1), { distanceMeters: 6000, durationSeconds: 1361 });
    const detail: ActivityDetailBody = { streams: { axis: "distance", x, speedMps: x.map((m) => (m > 5000 ? 9 : 4)) } };
    const bests: NonNullable<ViewTrainingBody["bests"]> = [
      { name: "1K", meters: 1000, seconds: 111, at: drive.start!, sport: "run", activityId: "drive" },
      // Known only by the start it had before the trim.
      { name: "400 m", meters: 400, seconds: 44, at: drive.start!, sport: "run" },
      { name: "5K", meters: 5000, seconds: 1190, at: at(2025, 5, 1), sport: "run", activityId: "elsewhere" },
    ];
    const rows = (trim: boolean) => trimmedRows([
      { collection: "activity", id: "drive", version: 1, body: drive as unknown },
      { collection: "activity.detail", id: "drive", version: 1, body: detail as unknown },
      ...(trim ? [{ collection: "activity.trim", id: "drive", version: 1, body: { axis: "distance", from: 0, to: 5000 / 6000 } as unknown }] : []),
      { collection: "view.training", id: "me", version: 1, body: { bests } as unknown },
    ]);
    const secondsOf = (list: ViewTrainingBody["bests"], name: string) => list?.find((b) => b.name === name)?.seconds;
    for (const trim of [false, true]) {
      const items = rows(trim);
      const view = makeView(Object.fromEntries(["activity", "activity.detail", "view.training"].map((c) => [c, items.filter((r) => r.collection === c)])) as Parameters<typeof makeView>[0]);
      for (const list of [trainingOf(view, NOW)?.bests, athleteItems(items, NOW, { viewerId: "coach" }).training?.bests, athleteItems(items, NOW).training?.bests]) {
        if (trim) {
          expect(secondsOf(list, "1K")).toBeCloseTo(250, 0);
          expect(secondsOf(list, "400 m")).toBeCloseTo(100, 0);
          expect(secondsOf(list, "5K")).toBe(1190);
        } else {
          expect(secondsOf(list, "1K")).toBe(111);
          expect(secondsOf(list, "400 m")).toBe(44);
        }
      }
    }
  });

  it("keeps a trimmed ride's best while the ride is still that long, and leaves no best behind when none is left", () => {
    const best = (meters: number) => ({ name: "ride", meters, seconds: 3000, at: 1, sport: "bike", activityId: "r" });
    const trimmed = [{ id: "r", start: 1, meters: 30_000 }];
    expect(mergeBests([best(20_000), best(40_000)], [], trimmed).map((b) => b.meters)).toEqual([20_000]);
  });

  it("updates incrementally as older history, details or deletions arrive in SyncView", async () => {
    const dec = runAct("dec", at(2026, 12, 2), { distanceMeters: 5000, durationSeconds: 1500 });
    const v1 = makeView({
      activity: [{ id: "dec", version: 1, body: dec }],
      "activity.detail": [{ id: "dec", version: 1, body: distStream(5000, 5000 / 1500) }],
    });
    expect(bestsFromView(v1, NOW).find((b) => b.name === "5K")).toMatchObject({ seconds: 1500, activityId: "dec" });

    // Older 2024 activity imported without detail first, then its detail arrives at version 2.
    const old = runAct("old", at(2024, 6, 15), { distanceMeters: 10000, durationSeconds: 2400 });
    const v2 = makeView({
      activity: [{ id: "dec", version: 1, body: dec }, { id: "old", version: 1, body: old }],
      "activity.detail": [{ id: "dec", version: 1, body: distStream(5000, 5000 / 1500) }],
    });
    expect(bestsFromView(v2, NOW).find((b) => b.name === "10K")).toMatchObject({ seconds: 2400, activityId: "old" });
    expect(bestsFromView(v2, NOW).find((b) => b.name === "5K")).toMatchObject({ seconds: 1500, activityId: "dec" });

    const v3 = makeView({
      activity: [{ id: "dec", version: 1, body: dec }, { id: "old", version: 1, body: old }],
      "activity.detail": [
        { id: "dec", version: 1, body: distStream(5000, 5000 / 1500) },
        { id: "old", version: 2, body: distStream(10000, 10000 / 2400) },
      ],
    });
    const afterDetail = await bestsFromViewAsync(v3, NOW);
    expect(afterDetail.find((b) => b.name === "5K")).toMatchObject({ seconds: 1200, activityId: "old" });

    // Deleting `old` immediately reverts to `dec`.
    expect(bestsFromView(v1, NOW).find((b) => b.name === "5K")).toMatchObject({ seconds: 1500, activityId: "dec" });
  });

  it("flows through trainingOf, Dashboard, Sports, Activity efforts and Coach without a phone", async () => {
    expect(PHONE_ONLY).not.toContain("bests");
    const oldRun = runAct("old-run", at(2024, 5, 12), { distanceMeters: 5000, durationSeconds: 1200 });
    const recentRun = runAct("dec-run", at(2026, 12, 4), { distanceMeters: 5000, durationSeconds: 1500 });
    const newSwim: NativeActivity = { id: "s1", name: "Pool", sport: "poolSwim", start: at(2026, 12, 3), distanceMeters: 400, durationSeconds: 400 };
    const view = makeView({
      activity: [
        { id: "old-run", version: 1, body: oldRun },
        { id: "dec-run", version: 1, body: recentRun },
        { id: "s1", version: 1, body: newSwim },
      ],
      "activity.detail": [
        { id: "old-run", version: 1, body: distStream(5000, 5000 / 1200) },
        { id: "dec-run", version: 1, body: distStream(5000, 5000 / 1500) },
        { id: "s1", version: 1, body: distStream(400, 1) },
      ],
    });

    const training = await trainingOfAsync(view, NOW);
    expect(training?.bests?.find((b) => b.name === "5K" && b.sport === "run")).toMatchObject({ seconds: 1200, activityId: "old-run" });
    expect(training?.bests?.find((b) => b.name === "400 m" && b.sport === "swim")).toMatchObject({ seconds: 400, activityId: "s1" });
    expect(trainingOf(view, NOW)?.bests).toEqual(training?.bests);

    // Dashboard receives all-time bests with dates, sport and activityId.
    const board = buildDashboard({ activities: [oldRun, recentRun, newSwim], days: [], nights: [], training, planned: [], routines: [] }, NOW);
    expect(board.bests.find((b) => b.name === "5K")).toMatchObject({ seconds: 1200, date: "2024-05-12", isNew: false, activityId: "old-run" });
    expect(board.bests.find((b) => b.name === "400 m" && b.sport === "swim")).toMatchObject({ seconds: 400, date: "2026-12-03", isNew: true });

    // Running page shows previous-year PB with its year; Swimming page derives records from computed swim bests.
    const sports = sportsFromItems({
      activities: [oldRun, recentRun, newSwim],
      details: [
        { id: "old-run", body: distStream(5000, 5000 / 1200) },
        { id: "dec-run", body: distStream(5000, 5000 / 1500) },
        { id: "s1", body: distStream(400, 1) },
      ],
      training, gym: [], planned: [],
    }, NOW);
    if (!("missing" in sports.run!.engine)) {
      expect(sports.run!.engine.bests.find((b) => b.name === "5K")).toMatchObject({ value: "20:00.00", date: "12 May 2024", fresh: false });
    } else throw new Error("expected running engine card with personal bests");
    expect(isMissing(sports.swim!.records)).toBe(false);

    // Activity page's effortsFor compares against running bests only (swim 400 m never collides with run 400 m).
    const slowRun = runAct("slow", at(2026, 12, 5), { distanceMeters: 1000, durationSeconds: 300 });
    const slowDetail = distStream(1000, 1000 / 300);
    const rows = effortsFor(activityFromNative("slow", slowRun)!, slowDetail, null, {
      bests: [
        { name: "400 m", meters: 400, seconds: 400, sport: "swim", activityId: "s1" },
        { name: "400 m", meters: 400, seconds: 96, sport: "run", activityId: "old-run" },
      ],
    });
    expect(rows.find((r) => r.what === "400 m")?.rank).toBe("0:24.00 off your best");

    // Coach reads merged personal bests from localTraining and athleteItems.
    const coachItems = athleteItems([
      { collection: "activity", id: "old-run", body: oldRun },
      { collection: "activity.detail", id: "old-run", body: distStream(5000, 5000 / 1200) },
      { collection: "view.training", id: "me", body: { bests: [{ name: "5K", meters: 5000, seconds: 1500, at: at(2026, 12, 1), sport: "run", activityId: "dec" }] } },
    ], NOW);
    expect(readTraining(coachItems, { nowMs: NOW.getTime(), offsetMin: NOW.getTimezoneOffset() }, { topic: "records" })).toContain("5K 20:00.00");
    expect(localTraining({ activities: [oldRun], details: { "old-run": distStream(5000, 5000 / 1200) }, days: [], nights: [] }, NOW)?.bests?.length).toBeGreaterThan(0);
    expect([bestFamily(undefined), bestFamily("trailRun"), bestFamily("openWater"), bestFamily("indoorBike"), bestFamily("walk")]).toEqual(["run", "run", "swim", "ride", null]);
  });

  it("skips bests when requested, chunks slim worker jobs, coalesces concurrent cold scans, and caches versioned Coach rows", async () => {
    const acts = Array.from({ length: 30 }, (_, i) => runAct(`r${i}`, at(2025, 1, (i % 28) + 1), { distanceMeters: 5000, durationSeconds: 1500 - i * 10, averageHR: 150, maxHR: 180 }));
    const heavyDetail = (s: number): ActivityDetailBody => ({
      streams: { ...distStream(5000, 5000 / s).streams!, hr: [140, 150], elevationM: [10, 12], cadence: [170, 172], powerW: [250, 260] },
      route: [[45.5, -73.5]],
      zones: [{ zone: 2, fromBpm: 130, toBpm: 150, seconds: s }],
    });
    const view = makeView({
      activity: acts.map((a) => ({ id: a.id, version: 1, body: a })),
      "activity.detail": acts.map((a) => ({ id: a.id, version: 1, body: heavyDetail(a.durationSeconds!) })),
    });

    // Callers that only need fitness/load skip bests completely without touching recordings.
    const noBests = trainingOf(view, NOW, { bests: false });
    expect(noBests?.fitness?.fitness.length).toBeGreaterThan(0);
    expect(noBests?.bests).toBeUndefined();

    // Two concurrent cold async scans coalesce onto one pass; jobs are chunked (<= 24) and stripped of non-speed fields.
    const chunkSizes: number[] = [];
    const seenDetails: unknown[] = [];
    setBestsBatchRunner(async (jobs) => {
      chunkSizes.push(jobs.length);
      for (const j of jobs) seenDetails.push(j.detail);
      await new Promise((r) => setTimeout(r, 0));
      return Object.fromEntries(jobs.map((j) => [j.id, activityEfforts(j.activity, j.detail)]));
    });
    try {
      const [first, concurrent] = await Promise.all([bestsFromViewAsync(view, NOW), bestsFromViewAsync(view, NOW)]);
      const warm = await bestsFromViewAsync(view, NOW);
      expect(chunkSizes).toEqual([24, 6]);
      expect(first.find((b) => b.name === "5K")).toMatchObject({ seconds: 1210, activityId: "r29" });
      expect(concurrent).toEqual(first);
      expect(warm).toEqual(first);
      const sampleDetail = seenDetails[0] as Record<string, Record<string, unknown>>;
      expect(Object.keys(sampleDetail.streams).sort()).toEqual(["axis", "speedMps", "x"]);
      expect("route" in sampleDetail).toBe(false);
      expect("zones" in sampleDetail).toBe(false);
    } finally {
      setBestsBatchRunner(null);
    }

    // Versioned Coach rows reuse the per-activity cache without recomputing unchanged activities.
    clearBestsCache();
    const rows = [
      ...acts.map((a) => ({ collection: "activity", id: a.id, version: 1, body: a })),
      ...acts.map((a) => ({ collection: "activity.detail", id: a.id, version: 1, body: distStream(5000, 5000 / a.durationSeconds!) })),
    ];
    const coachA = athleteItems(rows, NOW, { viewerId: "coach-u1" });
    expect(coachA.training?.bests?.find((b) => b.name === "5K")).toMatchObject({ seconds: 1210, activityId: "r29" });
    // Passing the same versions with stripped details proves the cached efforts are reused.
    const coachB = athleteItems(
      [...acts.map((a) => ({ collection: "activity", id: a.id, version: 1, body: a })), ...acts.map((a) => ({ collection: "activity.detail", id: a.id, version: 1, body: {} }))],
      NOW,
      { viewerId: "coach-u1" },
    );
    expect(coachB.training?.bests?.find((b) => b.name === "5K")).toMatchObject({ seconds: 1210, activityId: "r29" });
  });
});
