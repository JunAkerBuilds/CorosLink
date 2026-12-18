import { describe, expect, it } from "vitest";
import { formatLapPace, metresAt } from "@/lib/activities";
import { swimNumbers, swimSets } from "@/lib/activityDetail";
import { seedItems } from "@/data/sampleSeed";
import { setLanguageWords } from "@/lib/i18n";
import {
  activitiesFromItems, activityFromNative, detailFromBody, distanceFromSpeed, gymWorkoutFromWatch, localStart, gymMatcher, matchGymWorkout, paceFromSpeed, recordsFor, ROUTE_BOX,
  SPORT_FAMILY, strengthFromGym, strengthFromWatch, swimFromBody, thresholdsFrom,
} from "./activities";
import { SPORT_TITLE } from "./geo";
import { dateToRef, type ActivityDetailBody, type NativeActivity, type NativeGymWorkout, type NativeSport } from "./native";

const NOW = new Date(2026, 10, 20, 14, 10);
const seed = seedItems(NOW);
const activityItems = seed.filter((i) => i.collection === "activity").map((i) => ({ id: i.id, body: i.body as NativeActivity }));
const details = new Map(seed.filter((i) => i.collection === "activity.detail").map((i) => [i.id, i.body as ActivityDetailBody]));
const list = activitiesFromItems(activityItems);
const native = (id: string) => activityItems.find((i) => i.id === id)!.body;

describe("activities table from synced items", () => {
  it("lists every seeded activity, newest first, at its local start", () => {
    expect(list).toHaveLength(activityItems.length);
    expect(list.every((a, k) => k === 0 || a.start <= list[k - 1].start)).toBe(true);
    expect(list.every((a) => /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(a.start))).toBe(true);
    // Wednesday 18 Nov 2026, 07:42 is the last Morning tempo before `NOW`.
    const tempo = list.find((a) => a.name === "Morning tempo")!;
    expect(tempo.start).toBe("2026-11-18T07:42");
    expect(localStart(dateToRef(new Date(2026, 0, 5, 6, 7, 59)))).toBe("2026-01-05T06:07");
  });

  it("copies the numbers the phone sent, untouched", () => {
    for (const a of list) {
      const n = native(a.id);
      expect(a.durationS).toBe(n.durationSeconds);
      expect(a.distanceM).toBe(n.distanceMeters ?? null);
      expect(a.avgHr).toBe(n.averageHR);
      expect(a.maxHr).toBe(n.maxHR);
      expect(a.load).toBe(n.trainingLoad);
      expect(a.elevationGainM).toBe(n.elevationGain ?? null);
      expect(a.cadence).toBe(n.averageCadence ?? null);
    }
    expect(list.find((a) => a.sport === "Strength")!.distanceM).toBeNull();
  });

  it("leaves what the phone did not send empty instead of zero", () => {
    const a = activityFromNative("1", { id: "1", name: "", sport: "trailRun", start: dateToRef(new Date(2026, 10, 1, 9, 5)), averageHR: 0 })!;
    expect(a).toEqual({
      id: "1", start: "2026-11-01T09:05", name: "Trail run", sport: "Run", sportName: "Trail run", supportsElevation: true,
      distanceM: null, durationS: 0, avgHr: null, maxHr: null, elevationGainM: null, cadence: null, load: null,
    });
  });

  it("leaves out an activity without a start time", () => {
    expect(activityFromNative("2", { id: "2", name: "No clock", sport: "run" })).toBeNull();
    expect(activitiesFromItems([{ id: "2", body: { id: "2", name: "No clock", sport: "run" } }, activityItems[0]])).toHaveLength(1);
  });

  it("puts every sport in a family and keeps its exact name", () => {
    const expected: Record<NativeSport, [family: string, shown: string]> = {
      run: ["Run", "Run"], indoorRun: ["Run", "Indoor run"], trailRun: ["Run", "Trail run"], track: ["Run", "Track run"],
      walk: ["Walk", "Walk"], hike: ["Hike", "Hike"], bike: ["Ride", "Ride"], indoorBike: ["Ride", "Indoor ride"],
      poolSwim: ["Swim", "Pool swim"], openWater: ["Swim", "Open water"], strength: ["Strength", "Strength"],
      cardio: ["Other", "Cardio"], ski: ["Other", "Ski"], row: ["Other", "Row"], multisport: ["Other", "Multisport"], other: ["Other", "Workout"],
    };
    expect(Object.keys(SPORT_FAMILY).sort()).toEqual(Object.keys(SPORT_TITLE).sort());
    for (const sport of Object.keys(expected) as NativeSport[]) {
      const a = activityFromNative("x", { id: "x", name: "N", sport, start: 0 })!;
      expect([a.sport, a.sportName ?? a.sport]).toEqual(expected[sport]);
    }
    // A sport this build has never heard of still gets a row.
    expect(activityFromNative("x", { id: "x", name: "N", sport: "kite" as NativeSport, start: 0 })!.sport).toBe("Other");
  });
});

describe("pace from speed", () => {
  it("is seconds per km on foot, per 100 m in the water and km/h on a bike", () => {
    expect(paceFromSpeed("Run", [4, 2.5])).toEqual([250, 400]);
    expect(paceFromSpeed("Swim", [0.8, 1.25])).toEqual([125, 80]);
    expect(paceFromSpeed("Ride", [10, 0])).toEqual([36, 0]);
    expect(paceFromSpeed("Strength", [1, 2])).toBeNull();
    expect(paceFromSpeed("Other", [1, 2])).toBeNull();
  });

  it("shows a stop as the slowest moving pace, never infinity", () => {
    expect(paceFromSpeed("Run", [4, 0, 2, 0.1])).toEqual([250, 500, 500, 500]);
    expect(paceFromSpeed("Run", [0, 0])).toBeNull();
  });

  it("adds speed up into distance and ends at the activity's own distance", () => {
    // 2 m/s for 10 s, then speeding up to 4 m/s over 10 s: 20 m + 30 m.
    expect(distanceFromSpeed([0, 10, 20], [2, 2, 4], null)).toEqual([0, 20, 50]);
    expect(distanceFromSpeed([0, 10, 20], [2, 2, 4], 100)).toEqual([0, 40, 100]);
    expect(distanceFromSpeed([0, 10], [0, 0], 100)).toBeNull();
  });
});

describe("activity page from synced items", () => {
  const run = list.find((a) => a.name === "Morning tempo")!;
  const runBody = details.get(run.id)!;
  const runDetail = detailFromBody(run, runBody);
  const ride = list.find((a) => a.sport === "Ride" && details.has(a.id))!;
  const rideBody = details.get(ride.id)!;
  const rideDetail = detailFromBody(ride, rideBody);

  it("seeds a run and a ride with their recordings, and a swim and a gym session with heart rate only, and one with the watch's sets", () => {
    // Besides these four, the other rides and the long runs carry a plain recording for the Sports pages.
    expect(details.size).toBeGreaterThan(4);
    const heartOnly = [...details.values()].filter((d) => !d.laps && !d.route && !d.streams?.speedMps && !d.sets);
    expect(heartOnly).toHaveLength(2);
    // One gym session wasn't logged on the phone: it has the sets the watch logged, done from a plan with two supersets.
    const watched = [...details.values()].filter((d) => d.sets);
    expect(watched).toHaveLength(1);
    expect(watched[0].sets!.map((x) => x.reps ?? 0)).toEqual([16, 10, 16, 10, 14, 9, 14, 10, 15, 10, 15, 8, 15, 0]);
    expect(watched[0].sets!.map((x) => x.superset ?? 0)).toEqual([0, 1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 2, 2, 0]);
    for (const d of heartOnly) expect(Object.keys(d.streams!).sort()).toEqual(["axis", "hr", "x"]);
    expect(runBody.streams!.axis).toBe("distance");
    expect(rideBody.streams!.axis).toBe("time");
  });

  it("keeps lap times to the hundredth", () => {
    expect(runDetail.laps).toHaveLength(runBody.laps!.length);
    expect(runDetail.laps.map((l) => l.durationS)).toEqual(runBody.laps!.map((l) => l.durationS));
    expect(runDetail.laps.map((l) => l.distanceM)).toEqual(runBody.laps!.map((l) => l.distanceM));
    expect(runDetail.laps.some((l) => Math.round(l.durationS * 100) % 100 !== 0)).toBe(true);
    const first = runDetail.laps[0];
    expect(formatLapPace("Run", first)).toMatch(/^\d:\d\d\.\d\d$/);
    expect(runDetail.laps.map((l) => l.n)).toEqual(runDetail.laps.map((_, k) => k + 1));
  });

  it("carries the workout steps and their names", () => {
    expect(runDetail.steps!.map((s) => s.name)).toEqual(["Warm up", "Tempo", "Cool down"]);
    expect(runDetail.steps!.reduce((s, l) => s + (l.distanceM ?? 0), 0)).toBe(run.distanceM);
    expect(rideDetail.steps).toBeNull();
    expect(detailFromBody(run, { ...runBody, steps: [] }).steps).toBeNull();
  });

  it("turns the run's speed into seconds per km, sample for sample", () => {
    const s = runDetail.streams!, speed = runBody.streams!.speedMps!;
    expect(s.axis).toBe("distance");
    expect(s.x).toEqual(runBody.streams!.x);
    expect(s.pace).toHaveLength(s.x.length);
    expect(s.pace![0]).toBe(1000 / speed[0]);
    expect(s.pace![200]).toBe(1000 / speed[200]);
    expect(s.hr).toEqual(runBody.streams!.hr);
    expect(s.elevation).toEqual(runBody.streams!.elevationM);
    expect(s.cadence).toEqual(runBody.streams!.cadence);
    expect(s.distance).toBeUndefined();
  });

  it("draws every stream inside its scale", () => {
    for (const d of [runDetail, rideDetail]) {
      const s = d.streams!, sc = d.scales!;
      const inside = (values: number[] | null, scale: [number, number] | null) => values != null && scale != null && values.every((v) => v >= scale[0] && v <= scale[1]);
      expect(inside(s.pace, sc.pace)).toBe(true);
      expect(inside(s.hr, sc.hr)).toBe(true);
      expect(inside(s.elevation, sc.elevation)).toBe(true);
    }
    // The run's elevation runs from about 71 to 105 m: the chart starts just under it, not at sea level.
    expect(runDetail.scales!.elevation![0]).toBeGreaterThan(50);
  });

  it("projects the route into the drawing box and ends it at the activity's distance", () => {
    for (const d of [runDetail, rideDetail]) {
      const r = d.route!;
      expect(r.length).toBeGreaterThan(100);
      expect(r.every((p) => p.x >= ROUTE_BOX.pad - 0.1 && p.x <= ROUTE_BOX.width - ROUTE_BOX.pad + 0.1 && p.y >= ROUTE_BOX.pad - 0.1 && p.y <= ROUTE_BOX.height - ROUTE_BOX.pad + 0.1)).toBe(true);
      expect(r[0].d).toBe(0);
      expect(r[r.length - 1].d).toBeCloseTo(d.activity.distanceM!, 1);
      expect(r.every((p, k) => k === 0 || p.d >= r[k - 1].d)).toBe(true);
      // Each point keeps where it is on Earth, for the real map.
      expect(r.every((p) => Number.isFinite(p.lat) && Number.isFinite(p.lon))).toBe(true);
    }
  });

  it("reads the ride over time, with speed in km/h and metres worked out for the route", () => {
    const s = rideDetail.streams!, speed = rideBody.streams!.speedMps!;
    expect(s.axis).toBe("time");
    expect(s.pace![0]).toBeCloseTo(speed[0] * 3.6, 10);
    expect(s.pace![100]).toBeCloseTo(speed[100] * 3.6, 10);
    expect(s.distance).toHaveLength(s.x.length);
    expect(s.distance![0]).toBe(0);
    expect(s.distance![s.x.length - 1]).toBeCloseTo(ride.distanceM!, 6);
    expect(metresAt(s, s.x[s.x.length - 1])).toBeCloseTo(ride.distanceM!, 6);
    expect(metresAt(s, (s.x[10] + s.x[11]) / 2)).toBeCloseTo((s.distance![10] + s.distance![11]) / 2, 6);
    expect(metresAt(runDetail.streams!, 1234)).toBe(1234);
  });

  it("copies the heart rate zones", () => {
    expect(runDetail.zones).toEqual(runBody.zones);
    expect(runDetail.zones).toHaveLength(5);
  });

  it("shows only the summary when the recording has not been read", () => {
    const other = list.find((a) => !details.has(a.id))!;
    expect(detailFromBody(other, undefined)).toEqual({ activity: other, laps: [], steps: null, streams: null, scales: null, route: null, zones: [] });
  });

  it("copes with a recording that holds almost nothing", () => {
    expect(detailFromBody(run, {})).toEqual({ activity: run, laps: [], steps: null, streams: null, scales: null, route: null, zones: [] });
    // Heart rate only: no pace or elevation chart, and no scale for them.
    const hrOnly = detailFromBody(run, { streams: { axis: "time", x: [0, 10, 20], hr: [100, 110, 120] }, laps: [{ n: 1, durationS: 20.25 }] });
    expect(hrOnly.streams).toMatchObject({ axis: "time", pace: null, hr: [100, 110, 120], elevation: null, cadence: null });
    expect(hrOnly.scales).toEqual({ pace: null, hr: [90, 130], elevation: null });
    expect(hrOnly.laps).toEqual([{ n: 1, distanceM: null, durationS: 20.25, avgHr: null, maxHr: null, cadence: null, elevationM: null }]);
    // No heart rate: the pace chart still draws.
    const noHr = detailFromBody(run, { streams: { axis: "distance", x: [0, 100, 200], speedMps: [4, 4, 5] } });
    expect(noHr.streams!.hr).toBeNull();
    expect(noHr.scales!.hr).toBeNull();
    expect(noHr.streams!.pace).toEqual([250, 250, 200]);
    // A stream shorter than the axis is not drawn.
    expect(detailFromBody(run, { streams: { axis: "distance", x: [0, 100, 200], hr: [100, 110] } }).streams).toBeNull();
  });

  it("reads the running dynamics a FIT file gave, a gap taking the reading before it", () => {
    const streams = { axis: "distance" as const, x: [0, 100, 200], hr: [140, 150, 155] };
    const dyn = detailFromBody(run, { streams: { ...streams, groundContactMs: [null, 251, 248], verticalOscillationCm: [8.1, null, 8], strideM: [1.01, 1.02, 1.03] } }).streams!;
    expect([dyn.groundContact, dyn.verticalOsc, dyn.stride]).toEqual([[251, 251, 248], [8.1, 8.1, 8], [1.01, 1.02, 1.03]]);
    // Not recorded (a phone's detail, an older one): none.
    const plain = detailFromBody(run, { streams }).streams!;
    expect([plain.groundContact, plain.verticalOsc, plain.stride]).toEqual([undefined, undefined, undefined]);
  });
});

describe("what the other items add to an activity", () => {
  const REF = 800_000_000;
  const lift: NativeActivity = { id: "L", name: "Strength", sport: "strength", start: REF, durationSeconds: 2700, averageHR: 112, maxHR: 140 };
  const workout = (id: string, start: number, end: number, entries: NativeGymWorkout["entries"] = []): NativeGymWorkout => ({ id, start, end, entries });
  const done = (weightKg: number, reps: number, at: number, kind: "normal" | "warmUp" = "normal") => ({ id: `s${at}`, kind, weightKg, reps, doneAt: REF + at });

  it("pairs a strength activity with the gym log that overlaps it most", () => {
    const logs = [workout("yesterday", REF - 86_400, REF - 84_000), workout("late", REF + 2500, REF + 5000), workout("this", REF + 120, REF + 2600)];
    expect(matchGymWorkout(lift, logs)?.id).toBe("this");
    expect(matchGymWorkout(lift, [logs[0]])).toBeNull();
    // Started four minutes after the watch stopped: still the same session.
    expect(matchGymWorkout(lift, [workout("after", REF + 2700 + 240, REF + 2700 + 900)])?.id).toBe("after");
    expect(matchGymWorkout({ ...lift, sport: "run" }, logs)).toBeNull();
  });

  it("turns the log into exercises, with muscles from the app's own table", () => {
    const log = workout("this", REF, REF + 2600, [
      { id: "e1", exerciseID: "bench-press-barbell", sets: [done(40, 8, 200, "warmUp"), done(72.5, 5, 400), done(72.5, 5, 600), { id: "x", kind: "normal", weightKg: 72.5, reps: 5 }] },
      { id: "e2", exerciseID: "pull-up", sets: [done(7.5, 6, 900)] },
      { id: "e3", exerciseID: "plank", sets: [{ id: "p", kind: "normal", seconds: 60, doneAt: REF + 1200 }] },
    ]);
    const session = strengthFromGym(log, REF, { "bench-press-barbell": "Bench press", "pull-up": "Pull-up" })!;
    expect(session.exercises.map((e) => [e.name, e.sets.length, e.bodyweight ?? false])).toEqual([["Bench press", 3, false], ["Pull-up", 1, true], ["Plank", 1, false]]);
    expect(session.exercises[0].sets[0]).toEqual({ weightKg: 40, reps: 8, seconds: null, endS: 200, warmUp: true });
    expect(session.exercises[2].sets[0]).toEqual({ weightKg: null, reps: null, seconds: 60, endS: 1200 });
    // Two working bench sets, one pull-up set, one plank: chest 2, lats 1, abs 1, triceps 2 × 0.5, …
    const by = Object.fromEntries(session.muscles!.map((m) => [m.name, m.sets]));
    expect(by).toMatchObject({ Chest: 2, Lats: 1, Abs: 1, Triceps: 1, "Upper back": 0.5 });
    expect(session.figure).toBeUndefined();
  });

  it("lists no muscles when an exercise is not in the table, and no session for a log with nothing done", () => {
    const own = workout("this", REF, REF + 2600, [{ id: "e1", exerciseID: "my-own-lift", sets: [done(50, 5, 300)] }, { id: "e2", exerciseID: "pull-up", sets: [done(0, 8, 600)] }]);
    const session = strengthFromGym(own, REF, {})!;
    expect(session.exercises[0].name).toBe("My own lift");
    expect(session.muscles).toBeUndefined();
    expect(strengthFromGym(workout("empty", REF, REF + 10, [{ id: "e", exerciseID: "plank", sets: [{ id: "p", kind: "normal", seconds: 60 }] }]), REF, {})).toBeNull();
  });

  it("shows the sets the watch logged when the phone logged none", () => {
    // Five whole-body sets with the rests between them, as a COROS watch logs a strength workout.
    const sets = [[0, 211, 26], [275, 135, 58], [455, 206, 60], [723, 142, 73], [988, 218, 82]].map(([startS, durationS, reps]) => ({ startS, durationS, reps, category: 29 }));
    const session = strengthFromWatch(sets)!;
    expect(session.exercises).toHaveLength(1);
    expect(session.exercises[0].name).toBe("Whole body");
    expect(session.exercises[0].sets.map((x) => x.reps)).toEqual([26, 58, 60, 73, 82]);
    expect(session.exercises[0].sets[0]).toEqual({ weightKg: null, reps: 26, seconds: 211, endS: 211 });
    expect(session.muscles).toBeUndefined();
    // A change of exercise starts a new one; an unknown category is still shown.
    const mixed = strengthFromWatch([{ startS: 300, durationS: 40, reps: 8, weightKg: 60, category: 28 }, { startS: 0, durationS: 30, category: 31 }, { startS: 400, durationS: 40, reps: 8, category: 999 }])!;
    expect(mixed.exercises.map((e) => e.name)).toEqual(["Warm-up", "Squat", "Exercise"]);
    expect(mixed.exercises[0].sets[0].warmUp).toBe(true);
    expect(mixed.exercises[1].sets[0].weightKg).toBe(60);
    expect(strengthFromWatch(undefined)).toBeNull();
    // A phone's recording comes without the watch's sets: the sets the athlete corrected there still show, untimed.
    const alone = strengthFromWatch(undefined, { count: 2, editedAt: 0, sets: [{ exercise: 0, repetitions: 10, source: 0, weightKg: 25 }, { exercise: 0, source: 1, weightKg: 25 }] })!;
    expect(alone.exercises).toEqual([{ name: "Bench press", sets: [{ weightKg: 25, reps: 10, seconds: null, endS: null }, { weightKg: 25, reps: null, seconds: null, endS: null }] }]);
    expect(alone.muscles?.length).toBeGreaterThan(0);
    expect(strengthFromWatch([])).toBeNull();

    const row = activityFromNative("S", { id: "S", name: "Strength", sport: "strength", start: REF, durationSeconds: 1261, averageHR: 132 })!;
    expect(detailFromBody(row, { sets }).extras?.strength?.exercises[0].sets).toHaveLength(5);
    // The phone's gym log, when there is one, is what the page shows.
    const log = workout("gym", REF, REF + 1261, [{ id: "e", exerciseID: "pull-up", sets: [done(0, 8, 300)] }]);
    expect(detailFromBody(row, { sets }, { gym: { workout: log, start: REF, names: {} } }).extras?.strength?.exercises[0].name).toBe("Pull up");
  });

  it("names the watch's sets by the planned exercises, its warm-up and cool-down not counted as working sets", () => {
    // A superset leg day the watch followed: a warm-up, reverse lunges and lateral squats in turn, the cool-down.
    const sets: NonNullable<ActivityDetailBody["sets"]> = [
      { startS: 0, durationS: 154, reps: 16, category: 31, name: "Warm-up", phase: "warmUp" },
      { startS: 214, durationS: 60, reps: 8, name: "Reverse Lunge" },
      { startS: 274, durationS: 102, reps: 16, name: "Lateral Squats Or Side Squats" },
      { startS: 436, durationS: 60, reps: 3, name: "Reverse Lunge" },
      { startS: 496, durationS: 89, reps: 5, name: "Lateral Squats Or Side Squats" },
      { startS: 5201, durationS: 300, name: "Cool-down", phase: "coolDown" },
    ];
    const session = strengthFromWatch(sets)!;
    expect(session.exercises.map((e) => e.name)).toEqual(["Warm-up", "Reverse Lunge", "Lateral Squats Or Side Squats", "Reverse Lunge", "Lateral Squats Or Side Squats", "Cool-down"]);
    expect(session.exercises.map((e) => e.sets.every((s) => s.warmUp === true))).toEqual([true, false, false, false, false, true]);
    // An exercise the athlete picked over a planned one wins; a set only re-counted keeps the planned name.
    const correction = { sets: [{ source: 0, repetitions: 16, exercise: 31 }, { source: 1, repetitions: 9 }, { source: 2, repetitions: 16, exercise: 17, exerciseID: "side-lunge", exerciseName: "Side lunge" }, { source: 3, repetitions: 3 }, { source: 4, repetitions: 5 }, { source: 5 }], count: 6, editedAt: REF };
    expect(strengthFromWatch(sets, correction)!.exercises.map((e) => e.name)).toEqual(["Warm-up", "Reverse Lunge", "Side lunge", "Reverse Lunge", "Lateral Squats Or Side Squats", "Cool-down"]);
    // On the Strength tab each planned exercise is its own, the warm-up and cool-down not working sets.
    const row: NativeActivity = { id: "L", name: "Leg Day – Supersets", sport: "strength", start: REF, durationSeconds: 5505 };
    const names: Record<string, string> = {};
    const gym = gymWorkoutFromWatch("L", row, { sets }, names)!;
    expect(gym.entries!.map((e) => names[e.exerciseID])).toEqual(["Warm-up", "Reverse Lunge", "Lateral Squats Or Side Squats", "Reverse Lunge", "Lateral Squats Or Side Squats", "Cool-down"]);
    expect(gym.entries!.flatMap((e) => e.sets!.map((s) => s.kind))).toEqual(["warmUp", "normal", "normal", "normal", "normal", "warmUp"]);
  });

  it("gathers each exercise's sets within one of the plan's supersets, in the order each was first done", () => {
    const sets: NonNullable<ActivityDetailBody["sets"]> = [
      { startS: 0, durationS: 154, reps: 16, category: 31, name: "Warm-up", phase: "warmUp" },
      ...[[214, 8, "Reverse Lunge"], [274, 16, "Lateral Squats"], [436, 3, "Reverse Lunge"], [496, 5, "Lateral Squats"], [585, 0, "Reverse Lunge"], [645, 16, "Lateral Squats"]]
        .map(([startS, reps, name]) => ({ startS: startS as number, durationS: 60, ...(reps ? { reps: reps as number } : {}), name: name as string, superset: 1 })),
      ...[[781, 10, "Romanian Deadlift"], [1010, 16, "One Leg Deadlift"], [1389, 14, "Romanian Deadlift"], [1606, 16, "One Leg Deadlift"]]
        .map(([startS, reps, name]) => ({ startS: startS as number, durationS: 200, reps: reps as number, name: name as string, superset: 2 })),
      { startS: 2000, durationS: 60, reps: 12, name: "Romanian Deadlift" }, // the same exercise after the superset is its own
      { startS: 5201, durationS: 300, name: "Cool-down", phase: "coolDown" },
    ];
    const session = strengthFromWatch(sets)!;
    expect(session.exercises.map((e) => [e.name, e.superset, e.sets.map((s) => s.reps)])).toEqual([
      ["Warm-up", undefined, [16]],
      ["Reverse Lunge", 1, [8, 3, null]], ["Lateral Squats", 1, [16, 5, 16]],
      ["Romanian Deadlift", 2, [10, 14]], ["One Leg Deadlift", 2, [16, 16]],
      ["Romanian Deadlift", undefined, [12]], ["Cool-down", undefined, [null]],
    ]);
    // Each set keeps its own time.
    expect(session.exercises[1].sets.map((s) => s.endS)).toEqual([274, 496, 645]);
    // So does the Strength tab, its entries gathered the same way.
    const names: Record<string, string> = {};
    const gym = gymWorkoutFromWatch("L", { id: "L", name: "Leg day", sport: "strength", start: REF, durationSeconds: 5505 }, { sets }, names)!;
    expect(gym.entries!.map((e) => [names[e.exerciseID], e.sets!.length, e.superset])).toEqual([
      ["Warm-up", 1, undefined], ["Reverse Lunge", 3, 1], ["Lateral Squats", 3, 1], ["Romanian Deadlift", 2, 2], ["One Leg Deadlift", 2, 2],
      ["Romanian Deadlift", 1, undefined], ["Cool-down", 1, undefined],
    ]);
  });

  it("lists the muscles the watch's sets worked when every exercise says which", () => {
    // A warm-up, three squats with weight and two lunges: the warm-up works nothing, a set counts 1 for the muscles that move it.
    const legs = strengthFromWatch([
      { startS: 0, durationS: 300, category: 31 },
      ...[400, 600, 800].map((startS) => ({ startS, durationS: 45, reps: 8, weightKg: 80, category: 28 })),
      ...[1000, 1200].map((startS) => ({ startS, durationS: 50, reps: 10, category: 17 })),
    ])!;
    expect(legs.exercises.map((e) => e.name)).toEqual(["Warm-up", "Squat", "Lunge"]);
    // Squat 3 × (quads 1, glutes 1, adductors 0.5, hamstrings 0.3, lower back 0.3) + lunge 2 × (quads 1, glutes 1, hamstrings 0.5, adductors 0.3).
    expect(legs.muscles).toEqual([
      { name: "Glutes", sets: 5, key: "glutes" }, { name: "Quads", sets: 5, key: "quads" }, { name: "Adductors", sets: 2.1, key: "adductors" }, { name: "Hamstrings", sets: 1.9, key: "hamstrings" }, { name: "Lower back", sets: 0.9, key: "lowerBack" },
    ]);
    // Whole body says nothing of which muscles (a COROS watch logs a leg day as whole body), so no list rather than a guessed one.
    expect(strengthFromWatch([{ startS: 0, durationS: 40, reps: 8, category: 28 }, { startS: 100, durationS: 40, reps: 8, category: 29 }])!.muscles).toBeUndefined();
    expect(strengthFromWatch([{ startS: 0, durationS: 40, reps: 8, category: 28 }, { startS: 100, durationS: 40, reps: 8 }])!.muscles).toBeUndefined();
  });

  it("shows the watch's sets as the athlete corrected them, with the muscles of the exercises picked", () => {
    // Four sets the watch logged as whole body: the athlete named the first two squats (the family's standard
    // exercise) and the last two leg presses.
    const sets = [0, 100, 200, 300].map((startS) => ({ startS, durationS: 40, reps: 8, weightKg: 100, category: 29 }));
    const correction = {
      sets: [{ source: 0, repetitions: 8, weightKg: 100, exercise: 28 }, { source: 1, repetitions: 6, weightKg: 100, exercise: 28 },
        { source: 2, repetitions: 10, weightKg: 140, exercise: 28, exerciseID: "leg-press", exerciseName: "Leg press" },
        { source: 3, repetitions: 10, weightKg: 140, exercise: 28, exerciseID: "leg-press", exerciseName: "Leg press" }],
      count: 4, editedAt: REF,
    };
    expect(strengthFromWatch(sets)!.muscles).toBeUndefined();
    const session = strengthFromWatch(sets, correction)!;
    expect(session.exercises.map((e) => [e.name, e.sets.map((x) => x.reps)])).toEqual([["Squat", [8, 6]], ["Leg press", [10, 10]]]);
    // Squat 2 × (quads 1, glutes 1, adductors 0.5, hamstrings 0.3, lower back 0.3) + leg press 2 × (quads 1, glutes 0.7, adductors 0.3, hamstrings 0.3).
    expect(session.muscles).toEqual([
      { name: "Quads", sets: 4, key: "quads" }, { name: "Glutes", sets: 3.4, key: "glutes" }, { name: "Adductors", sets: 1.6, key: "adductors" }, { name: "Hamstrings", sets: 1.2, key: "hamstrings" }, { name: "Lower back", sets: 0.6, key: "lowerBack" },
    ]);
    // A recording with another count of sets isn't the one corrected.
    expect(strengthFromWatch(sets.slice(0, 3), correction)!.exercises.map((e) => e.name)).toEqual(["Whole body"]);
    // An exercise of the athlete's own filed under whole body works the family's muscles, named from the gym log.
    const own = strengthFromWatch(sets, { sets: [0, 1, 2, 3].map((source) => ({ source, exercise: 29, exerciseID: "custom-1" })), count: 4, editedAt: REF }, { "custom-1": "Iso-lateral row" })!;
    expect(own.exercises[0].name).toBe("Iso-lateral row");
    expect(own.muscles?.map((m) => m.name)).toEqual(["Abs", "Chest", "Glutes", "Lats", "Quads", "Shoulders"]);
    // The page takes the correction from its context.
    const row = activityFromNative("S", { id: "S", name: "Leg day", sport: "strength", start: REF, durationSeconds: 1200 })!;
    expect(detailFromBody(row, { sets }, { correction }).extras?.strength?.exercises.map((e) => e.name)).toEqual(["Squat", "Leg press"]);
    // So does the Strength screen's workout.
    const names: Record<string, string> = {};
    const w = gymWorkoutFromWatch("S", { id: "S", name: "Leg day", sport: "strength", start: REF, durationSeconds: 1200 }, { sets }, names, correction)!;
    expect(w.entries!.map((e) => [e.exerciseID, names[e.exerciseID], e.sets!.map((x) => x.weightKg)])).toEqual([["watch-28", "Squat", [100, 100]], ["leg-press", "Leg press", [140, 140]]]);
  });

  it("names an exercise picked for the watch's sets in the app's language, as the picker showed it", () => {
    const sets = [0, 100].map((startS) => ({ startS, durationS: 40, reps: 8, weightKg: 30, category: 0 }));
    const correction = { sets: [0, 1].map((source) => ({ source, exercise: 0, exerciseID: "bench-press-dumbbell", exerciseName: "Bench press" })), count: 2, editedAt: REF };
    setLanguageWords("de", { "Bench press": "Bankdrücken" });
    try {
      expect(strengthFromWatch(sets, correction)!.exercises.map((e) => e.name)).toEqual(["Bankdrücken"]);
      const names: Record<string, string> = {};
      gymWorkoutFromWatch("S", { id: "S", name: "Push", sport: "strength", start: REF, durationSeconds: 600 }, { sets }, names, correction);
      expect(names["bench-press-dumbbell"]).toBe("Bankdrücken");
    } finally {
      setLanguageWords("en", {});
    }
  });

  it("makes a gym log workout of a strength activity from the sets the watch logged", () => {
    const activity: NativeActivity = { id: "S", name: "Leg Day – Supersets", sport: "strength", start: REF, durationSeconds: 4679 };
    const names: Record<string, string> = {};
    const w = gymWorkoutFromWatch("S", activity, { sets: [{ startS: 0, durationS: 300, category: 31 }, { startS: 400, durationS: 45, reps: 8, weightKg: 80, category: 28 }] }, names)!;
    expect(w).toMatchObject({ id: "S", name: "Leg Day – Supersets", start: REF, end: REF + 4679 });
    expect(w.entries!.map((e) => [names[e.exerciseID], e.sets!.map((x) => [x.kind, x.weightKg, x.reps, x.doneAt])])).toEqual([
      ["Warm-up", [["warmUp", undefined, undefined, REF + 300]]],
      ["Squat", [["normal", 80, 8, REF + 445]]],
    ]);
    // Without the watch's sets it is still the workout, with no exercises; other sports are not.
    expect(gymWorkoutFromWatch("S", activity, undefined, names)).toMatchObject({ id: "S", entries: [] });
    expect(gymWorkoutFromWatch("R", { ...activity, sport: "run" }, undefined, names)).toBeNull();
  });

  it("omits set timing and peak HR for phone-only corrected strength sets without watch timing", async () => {
    const { workoutDetail } = await import("./strength");
    const { setTimings } = await import("@/lib/activityDetail");
    const activity: NativeActivity = { id: "S-phone", name: "Upper", sport: "strength", start: REF, durationSeconds: 1800 };
    const correction = {
      sets: [
        { source: 0, repetitions: 10, weightKg: 60, exercise: 0, exerciseID: "bench", exerciseName: "Bench press" },
        { source: 1, repetitions: 8, weightKg: 65, exercise: 0, exerciseID: "bench", exerciseName: "Bench press" },
      ],
      count: 2,
      editedAt: REF + 60,
    };
    const names: Record<string, string> = {};
    const workout = gymWorkoutFromWatch("S-phone", activity, undefined, names, correction)!;
    expect(workout.entries?.[0].sets?.every((s) => s.untimed === true && s.seconds === undefined)).toBe(true);

    const detail = workoutDetail(workout, [workout], names, undefined, REF);
    expect(detail.exercises[0].sets.every((s) => s.endS === undefined)).toBe(true);

    // Even with a live HR track starting at t=0, untimed sets must not get bogus t=0 Peak HR values.
    const timings = setTimings(detail.exercises, [0, 1, 2, 3, 60], [118, 120, 122, 121, 130]);
    expect(timings.every((ex) => ex.hr.every((v) => v == null) && ex.rest.every((v) => v == null))).toBe(true);
  });

  it("adds thresholds, the week, records and effort without inventing the rest", () => {
    const row = activityFromNative("R", { id: "R", name: "Tempo", sport: "run", start: REF, distanceMeters: 8000, durationSeconds: 2300, averageHR: 158, maxHR: 172, calories: 512, averagePower: 286, trainingLoad: 96 })!;
    expect(row).toMatchObject({ calories: 512, avgPowerW: 286 });
    const training = { thresholdHr: 168, maxHr: 186, thresholdPaceSecPerKm: 275, ftp: 0, bests: [{ name: "5K", meters: 5000, seconds: 1251.37, activityId: "R" }, { name: "10K", meters: 10000, seconds: 2634.05, activityId: "other" }] };
    expect(thresholdsFrom(training)).toEqual({ hr: 168, maxHr: 186, paceSPerKm: 275 });
    expect(recordsFor("R", training)).toEqual([{ what: "5K", rank: "Personal best", value: "20:51.37", pace: "4:10 /km", best: true }]);
    const detail = detailFromBody(row, undefined, { all: [row], training });
    expect(detail.thresholds).toEqual({ hr: 168, maxHr: 186, paceSPerKm: 275 });
    expect(detail.week).toEqual({ index: 1, count: 1, time: 1, load: 1 });
    // The zones set on the watch come with the page when the phone sent them, and are left out when it didn't.
    expect(detail.watchZones).toBeUndefined();
    const zones = [[null, 132], [133, 145], [146, 157], [158, 168], [169, 176], [177, null]].map(([fromBpm, toBpm], i) => ({ zone: i + 1, fromBpm, toBpm }));
    expect(detailFromBody(row, undefined, { training: { ...training, hrZones: { basis: "reserve", zones } } }).watchZones).toEqual(zones.map((z) => ({ ...z, seconds: 0 })));
    expect(detail.extras?.records).toHaveLength(1);
    expect(detail.extras?.relativeEffort).toMatchObject({ basis: "From average heart rate", harderThanPct: null });
    for (const key of ["summary", "weather", "journal", "gear", "swim", "strength", "elapsedS", "watchTempC"] as const) expect(detail.extras?.[key]).toBeUndefined();
    expect(detailFromBody(row, undefined)).toEqual({ activity: row, laps: [], steps: null, streams: null, scales: null, route: null, zones: [] });
  });

  it("keeps the power stream", () => {
    const row = activityFromNative("B", { id: "B", name: "Ride", sport: "bike", start: REF, distanceMeters: 20000, durationSeconds: 3000 })!;
    const detail = detailFromBody(row, { streams: { axis: "time", x: [0, 10, 20, 30], speedMps: [6, 7, 7, 6], powerW: [150, 180, 175, 160] } });
    expect(detail.streams?.power).toEqual([150, 180, 175, 160]);
  });
});

describe("a pool swim's lengths from its FIT file", () => {
  const START = 800_000_000;
  const swim = activityFromNative("P", { id: "P", name: "Pool swim", sport: "poolSwim", start: START, distanceMeters: 150, durationSeconds: 260 })!;
  const lengths: NonNullable<ActivityDetailBody["lengths"]> = [
    { startS: 0, durationS: 27.5, strokes: 13, stroke: "freestyle" },
    { startS: 27.5, durationS: 27.9, strokes: 14, stroke: "freestyle" },
    { startS: 70.4, durationS: 31.2, strokes: 11, stroke: "breaststroke" },
    { startS: 113.946, durationS: 30.8, strokes: 0, stroke: "mixed" },
    { startS: 144.746, durationS: 33.1, stroke: "medley" },
    { startS: 177.846, durationS: 29.4 },
  ];

  it("fills the swim cards with each length's stroke, time, strokes and the rest after it", () => {
    const detail = detailFromBody(swim, { poolM: 25, lengths });
    const data = detail.extras?.swim;
    expect(data?.poolM).toBe(25);
    expect(data?.lengths).toEqual([
      { stroke: "Freestyle", seconds: 27.5, strokes: 13, restAfterS: 0 },
      // 70.4 − (27.5 + 27.9): fifteen seconds at the wall, without the sum's float noise.
      { stroke: "Freestyle", seconds: 27.9, strokes: 14, restAfterS: 15 },
      // To the millisecond, as FIT keeps it.
      { stroke: "Breaststroke", seconds: 31.2, strokes: 11, restAfterS: 12.346 },
      { stroke: "Medley", seconds: 30.8, strokes: null, restAfterS: 0 },
      { stroke: "Medley", seconds: 33.1, strokes: null, restAfterS: 0 },
      // No stroke in the file reads as freestyle; nothing comes after the last length.
      { stroke: "Freestyle", seconds: 29.4, strokes: null, restAfterS: 0 },
    ]);
    const numbers = swimNumbers(data!);
    expect(numbers).toMatchObject({ lengths: 6, distanceM: 150, restS: 27.346 });
    expect(numbers.activeS).toBeCloseTo(179.9, 9);
    expect(numbers.strokesPerLength).toBeCloseTo(38 / 3, 9);
    // The two rests of ten seconds or more end three repetitions: two lengths, one length, three lengths.
    expect(swimSets(data!).flatMap((s) => s.reps.map((r) => r.lengths))).toEqual([2, 1, 3]);
  });

  it("keeps the rest of the page as it was", () => {
    const detail = detailFromBody(swim, { poolM: 25, lengths, streams: { axis: "time", x: [0, 10, 20], hr: [120, 130, 140] } });
    expect(detail.streams?.hr).toEqual([120, 130, 140]);
    expect(Object.keys(detail.extras!)).toEqual(["swim"]);
  });

  it("works out the pool from the distance when the file doesn't say it", () => {
    const two = [{ startS: 0, durationS: 30 }, { startS: 30, durationS: 30 }];
    const row = { ...swim, distanceM: 50 };
    expect(detailFromBody(row, { lengths: two }).extras?.swim?.poolM).toBe(25);
    expect(detailFromBody(row, { lengths: two, poolM: 0 }).extras?.swim?.poolM).toBe(25);
    expect(swimFromBody({ lengths: two }, 66.6)?.poolM).toBe(33.3);
  });

  it("turns down a pool that can't be right, and has nothing to show without lengths", () => {
    const one = [{ startS: 0, durationS: 30 }];
    // 400 m in one length, a 5 m pool, a 150 m pool: no swim cards rather than wrong ones.
    expect(swimFromBody({ lengths: one }, 400)).toBeNull();
    expect(swimFromBody({ lengths: one, poolM: 5 }, 25)).toBeNull();
    expect(swimFromBody({ lengths: one, poolM: 150 }, 25)).toBeNull();
    expect(swimFromBody({ lengths: one }, null)).toBeNull();
    expect(swimFromBody({ lengths: [] }, 25)).toBeNull();
    expect(swimFromBody({ lengths: [{ startS: 0, durationS: 0 }, { startS: 0, durationS: Number.NaN }] }, 25)).toBeNull();
    expect(swimFromBody(undefined, 25)).toBeNull();
    expect(detailFromBody(swim, { poolM: 150, lengths }).extras).toBeUndefined();
    expect(detailFromBody(swim, undefined).extras).toBeUndefined();
  });

  it("never reads a rest below nothing, and leaves lengths off every other sport", () => {
    const overlap = [{ startS: 0, durationS: 31 }, { startS: 30, durationS: 30 }];
    expect(swimFromBody({ lengths: overlap, poolM: 25 }, 50)?.lengths.map((l) => l.restAfterS)).toEqual([0, 0]);
    const run = activityFromNative("R", { id: "R", name: "Run", sport: "run", start: START, distanceMeters: 150, durationSeconds: 260 })!;
    expect(detailFromBody(run, { poolM: 25, lengths }).extras).toBeUndefined();
  });
});

it("matches the same gym log as a full scan, including ties and long overlapping sessions", () => {
  const rows: NativeGymWorkout[] = [
    { id: "first", start: 700, end: 1600 }, { id: "later", start: 500, end: 1600 },
    { id: "open", start: 2650 }, { id: "long", start: 2000, end: 6000 },
    { id: "short", start: 3100, end: 3110 }, { id: "last", start: 7000 },
  ];
  const match = gymMatcher(rows);
  for (let start = 0; start <= 8000; start += 5) {
    const activity: NativeActivity = { id: "a", name: "Gym", sport: "strength", start, durationSeconds: 180 };
    expect(match(activity)).toBe(matchGymWorkout(activity, rows));
  }
});
