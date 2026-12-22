import { describe, expect, it } from "vitest";
import { activityTrimAxis, normalizeActivityTrim, readTrim, trimActivity, trimmedRows, trimRangeFromThousandths, withTrim } from "./activityTrim";
import { activityFromNative, detailFromBody } from "./activities";
import type { ActivityDetailBody, NativeActivity } from "./native";

const START = 800_000_000;

/** A 1 km run on a distance axis, with a route, elevation, heart rate, cadence, power, zones and two laps. */
function runBodies(): { activity: NativeActivity; detail: ActivityDetailBody } {
  const x = Array.from({ length: 11 }, (_, i) => i * 100);
  const activity: NativeActivity = {
    id: "R", name: "Evening run", sport: "run", sportCode: 100, start: START,
    distanceMeters: 1000, durationSeconds: 300, averageHR: 145, maxHR: 170, elevationGain: 20, calories: 300, trainingLoad: 60, averageCadence: 170, averagePower: 250,
  };
  const detail: ActivityDetailBody = {
    streams: {
      axis: "distance", x, speedMps: x.map(() => 1000 / 300),
      hr: x.map((_, i) => 120 + i * 5), elevationM: x.map((_, i) => 100 + i), cadence: x.map(() => 170), powerW: x.map(() => 250),
    },
    route: x.map((_, i) => [i * 0.001, 0] as [number, number]),
    zones: [
      { zone: 1, fromBpm: null, toBpm: 139, seconds: 60 },
      { zone: 2, fromBpm: 140, toBpm: 154, seconds: 90 },
      { zone: 3, fromBpm: 155, toBpm: null, seconds: 150 },
    ],
    laps: [
      { n: 1, distanceM: 500, durationS: 150, avgHr: 140, maxHr: 150, cadence: 170, elevationM: 10 },
      { n: 2, distanceM: 500, durationS: 150, avgHr: 150, maxHr: 150, cadence: 170, elevationM: 10 },
    ],
    steps: [
      { n: 1, distanceM: 250, durationS: 75, avgHr: 130, maxHr: 140, cadence: 170, elevationM: 5, name: "Warm up" },
      { n: 2, distanceM: 750, durationS: 225, avgHr: 150, maxHr: 160, cadence: 170, elevationM: 15, name: "Run" },
    ],
  };
  return { activity, detail };
}

/** A 4 km ride read over time, with speed, heart rate and a route. */
function rideBodies(): { activity: NativeActivity; detail: ActivityDetailBody } {
  const x = [0, 100, 200, 300, 400];
  const activity: NativeActivity = {
    id: "B", name: "Ride", sport: "bike", sportCode: 200, start: START, distanceMeters: 4000, durationSeconds: 400, averageHR: 150, maxHR: 170,
  };
  const detail: ActivityDetailBody = {
    streams: { axis: "time", x, speedMps: x.map(() => 10), hr: [130, 140, 150, 160, 170] },
    route: x.map((_, i) => [i * 0.009, 0] as [number, number]),
  };
  return { activity, detail };
}

describe("trimming a recorded activity", () => {
  it("keeps the start and trims the end, with route, streams, laps, zones and stats recomputed", () => {
    const { activity, detail } = runBodies();
    const before = JSON.stringify({ activity, detail });
    const out = trimActivity(activity, detail, { from: 0, to: 0.5 })!;
    expect(out.axis).toBe("distance");
    expect(out.activity).toMatchObject({
      id: "R", name: "Evening run", start: START, sport: "run", distanceMeters: 500, durationSeconds: 150, averageHR: 133, maxHR: 145,
      elevationGain: 10, calories: 150, trainingLoad: 30, averageCadence: 170, averagePower: 250,
    });
    const s = out.detail.streams!;
    expect(s.axis).toBe("distance");
    expect(s.x[0]).toBe(0);
    expect(s.x[s.x.length - 1]).toBeCloseTo(500, 3);
    expect(s.hr).toEqual([120, 125, 130, 135, 140, 145]);
    expect(s.elevationM).toEqual([100, 101, 102, 103, 104, 105]);
    expect(s.speedMps).toHaveLength(6);
    // Route keeps the kept points and its new end is on the line between the 4th and 5th km marks.
    expect(out.detail.route).toHaveLength(6);
    expect(out.detail.route![0]).toEqual([0, 0]);
    expect(out.detail.route!.at(-1)![0]).toBeCloseTo(0.005, 5);
    // The first lap is kept, the second is outside the kept range, and step 1 is cut at halfway.
    expect(out.detail.laps).toHaveLength(1);
    expect(out.detail.laps![0]).toMatchObject({ n: 1, distanceM: 500, durationS: 150, avgHr: 140, elevationM: 10 });
    expect(out.detail.steps).toHaveLength(2);
    expect(out.detail.steps![0]).toMatchObject({ n: 1, distanceM: 250, durationS: 75, name: "Warm up" });
    expect(out.detail.steps![1]).toMatchObject({ n: 2, distanceM: 250, durationS: 75, name: "Run" });
    // Zones follow the kept heart-rate samples and add up to the kept time.
    const zones = out.detail.zones!;
    expect(zones.reduce((sum, z) => sum + z.seconds, 0)).toBeCloseTo(150, 0);
    expect(zones[0].seconds).toBeGreaterThan(0);
    expect(zones[2].seconds).toBe(0);
    // The input is left exactly as it was.
    expect(JSON.stringify({ activity, detail })).toBe(before);
  });

  it("trims the start as well, interpolating the first kept point", () => {
    const { activity, detail } = runBodies();
    const out = trimActivity(activity, detail, { from: 0.5, to: 1 })!;
    expect(out.activity.distanceMeters).toBe(500);
    expect(out.activity.durationSeconds).toBe(150);
    expect(out.detail.streams!.x[0]).toBe(0);
    expect(out.detail.streams!.hr).toEqual([145, 150, 155, 160, 165, 170]);
    expect(out.detail.route![0][0]).toBeCloseTo(0.005, 5);
    expect(out.detail.route!.at(-1)![0]).toBeCloseTo(0.01, 6);
    expect(out.detail.laps).toHaveLength(1);
    expect(out.detail.laps![0]).toMatchObject({ n: 1, distanceM: 500, durationS: 150 });
  });

  it("cuts a middle section out and joins the two kept parts", () => {
    const { activity, detail } = runBodies();
    const out = trimActivity(activity, detail, { from: 0, to: 1, cut: { from: 0.25, to: 0.75 } })!;
    expect(out.activity.distanceMeters).toBe(500);
    expect(out.activity.durationSeconds).toBe(150);
    const s = out.detail.streams!;
    // 0–250 m plus 750–1000 m: the gap is closed in x, with a repeated axis position at the join.
    expect(s.x[s.x.length - 1]).toBeCloseTo(500, 3);
    expect(s.x.filter((v, i) => i > 0 && v === s.x[i - 1]).length).toBeGreaterThanOrEqual(1);
    expect(Math.max(...s.x)).toBeLessThanOrEqual(500.001);
    // Route skips the removed 250–750 m stretch; no original point inside it remains.
    const route = out.detail.route!;
    expect(route[0][0]).toBeCloseTo(0, 6);
    expect(route.some((p) => p[0] > 0.003 && p[0] < 0.007)).toBe(false);
    expect(route.some((p) => Math.abs(p[0] - 0.0025) < 1e-5)).toBe(true);
    expect(route.some((p) => Math.abs(p[0] - 0.0075) < 1e-5)).toBe(true);
    expect(route.at(-1)![0]).toBeCloseTo(0.01, 6);
    // Laps: half the first and half the second, renumbered.
    expect(out.detail.laps).toHaveLength(2);
    expect(out.detail.laps!.map((l) => [l.n, l.distanceM, l.durationS])).toEqual([[1, 250, 75], [2, 250, 75]]);
    expect(out.detail.zones!.reduce((sum, z) => sum + z.seconds, 0)).toBeCloseTo(150, 0);
  });

  it("trims a time-axis recording and maps the trim onto its route by distance covered", () => {
    const { activity, detail } = rideBodies();
    const out = trimActivity(activity, detail, { from: 0.25, to: 0.75 })!;
    expect(out.axis).toBe("time");
    expect(out.activity.durationSeconds).toBe(200);
    expect(out.activity.distanceMeters).toBe(2000);
    const s = out.detail.streams!;
    expect(s.axis).toBe("time");
    expect(s.x).toEqual([0, 100, 200]);
    expect(s.hr).toEqual([140, 150, 160]);
    expect(out.detail.route!).toHaveLength(3);
    expect(out.detail.route![0][0]).toBeCloseTo(0.009, 5);
    expect(out.detail.route!.at(-1)![0]).toBeCloseTo(0.027, 5);
    expect(out.activity.averageHR).toBe(150);
    expect(out.activity.maxHR).toBe(160);
  });

  it("cuts a middle section from a time-axis recording", () => {
    const { activity, detail } = rideBodies();
    const out = trimActivity(activity, detail, { from: 0, to: 1, cut: { from: 0.25, to: 0.75 } })!;
    expect(out.activity.durationSeconds).toBe(200);
    expect(out.activity.distanceMeters).toBe(2000);
    expect(out.detail.streams!.x[out.detail.streams!.x.length - 1]).toBeCloseTo(200, 5);
    // The route keeps 0–1 km and 3–4 km: a straight jump bridges the removed 2 km.
    const route = out.detail.route!;
    expect(route[0][0]).toBeCloseTo(0, 6);
    expect(route.at(-1)![0]).toBeCloseTo(0.036, 5);
    expect(route.some((p) => p[0] > 0.012 && p[0] < 0.024)).toBe(false);
  });

  it("can trim a second time and keeps the first trim's statistics consistent", () => {
    const { activity, detail } = runBodies();
    const half = trimActivity(activity, detail, { from: 0, to: 0.5 })!;
    const quarter = trimActivity(half.activity, half.detail, { from: 0, to: 0.5 })!;
    expect(quarter.activity.distanceMeters).toBe(250);
    expect(quarter.activity.durationSeconds).toBe(75);
    expect(quarter.detail.route![0]).toEqual([0, 0]);
    expect(quarter.detail.route!.at(-1)![0]).toBeCloseTo(0.0025, 5);
    expect(quarter.activity.averageHR).toBeLessThan(half.activity.averageHR!);
  });

  it("trims a route-only activity, sharing its summary figures by kept route length", () => {
    const activity: NativeActivity = { id: "W", name: "Walk", sport: "walk", start: START, distanceMeters: 1000, durationSeconds: 400, elevationGain: 40, calories: 120 };
    const detail: ActivityDetailBody = {
      route: [[0, 0], [0.001, 0], [0.002, 0], [0.003, 0], [0.004, 0]],
      laps: [{ n: 1, distanceM: 1000, durationS: 400 }],
    };
    expect(activityTrimAxis(activity, detail)).toBe("distance");
    const out = trimActivity(activity, detail, { from: 0.5, to: 1 })!;
    expect(out.activity.distanceMeters).toBe(500);
    expect(out.activity.durationSeconds).toBe(200);
    expect(out.activity.elevationGain).toBe(20);
    expect(out.activity.calories).toBe(60);
    expect(out.detail.route![0][0]).toBeCloseTo(0.002, 5);
    expect(out.detail.route).toHaveLength(3);
    expect(out.detail.laps).toEqual([{ n: 1, distanceM: 500, durationS: 200 }]);
  });

  it("trims pool lengths and shifts their start times after a cut", () => {
    const activity: NativeActivity = { id: "S", name: "Pool swim", sport: "poolSwim", start: START, distanceMeters: 100, durationSeconds: 200 };
    const detail: ActivityDetailBody = {
      streams: { axis: "time", x: [0, 50, 100, 150, 200], hr: [120, 130, 140, 150, 160] },
      lengths: [
        { startS: 0, durationS: 40, strokes: 20, stroke: "freestyle" },
        { startS: 60, durationS: 40, strokes: 20, stroke: "freestyle" },
        { startS: 120, durationS: 40, strokes: 20, stroke: "freestyle" },
        { startS: 160, durationS: 40, strokes: 20, stroke: "freestyle" },
      ],
      poolM: 25,
    };
    const out = trimActivity(activity, detail, { from: 0, to: 1, cut: { from: 0.25, to: 0.75 } })!;
    expect(out.activity.durationSeconds).toBe(100);
    expect(out.activity.distanceMeters).toBe(50);
    expect(out.detail.lengths).toEqual([
      { startS: 0, durationS: 40, strokes: 20, stroke: "freestyle" },
      { startS: 50, durationS: 10, strokes: 5, stroke: "freestyle" },
      { startS: 60, durationS: 40, strokes: 20, stroke: "freestyle" },
    ]);
    expect(out.detail.poolM).toBe(25);
  });

  it("feeds the same conversion the activity page uses", () => {
    const { activity, detail } = runBodies();
    const out = trimActivity(activity, detail, { from: 0.25, to: 0.75 })!;
    const row = activityFromNative("R", out.activity)!;
    const converted = detailFromBody(row, out.detail);
    expect(row.distanceM).toBe(500);
    expect(row.durationS).toBe(150);
    expect(converted.streams?.x).toHaveLength(out.detail.streams!.x.length);
    expect(converted.route?.[0].lat).toBeCloseTo(0.0025, 6);
    expect(converted.route?.at(-1)?.lat).toBeCloseTo(0.0075, 6);
    expect(converted.laps.reduce((s, l) => s + l.durationS, 0)).toBeCloseTo(150, 1);
  });

  it("refuses no-op, empty, reversed and unsupported trims", () => {
    const { activity, detail } = runBodies();
    expect(trimActivity(activity, detail, { from: 0, to: 1 })).toBeNull();
    expect(trimActivity(activity, detail, { from: 0.5, to: 0.5 })).toBeNull();
    expect(trimActivity(activity, detail, { from: 0.7, to: 0.2 })).toBeNull();
    expect(trimActivity(activity, detail, { from: 0, to: 1, cut: { from: 0, to: 1 } })).toBeNull();
    expect(trimActivity(activity, detail, { from: Number.NaN, to: 0.5 })).toBeNull();
    expect(trimActivity({ ...activity, sport: "strength" }, detail, { from: 0, to: 0.5 })).toBeNull();
    expect(trimActivity(activity, undefined, { from: 0, to: 0.5 })).toBeNull();
    expect(trimActivity(activity, {}, { from: 0, to: 0.5 })).toBeNull();
    expect(activityTrimAxis({ ...activity, sport: "strength" }, detail)).toBeNull();
    expect(activityTrimAxis(activity, detail)).toBe("distance");
  });

  it("normalises trims and reads slider thousandths", () => {
    expect(normalizeActivityTrim({ from: -1, to: 2 })).toBeNull();
    const n = normalizeActivityTrim({ from: 0.2, to: 0.8, cut: { from: 0.3, to: 0.6 } })!;
    expect(n.cut).toEqual({ from: 0.3, to: 0.6 });
    expect(n.segments).toEqual([[0.2, 0.3], [0.6, 0.8]]);
    // A cut touching the whole kept span leaves nothing.
    expect(normalizeActivityTrim({ from: 0.2, to: 0.8, cut: { from: 0.1, to: 0.9 } })).toBeNull();
    expect(normalizeActivityTrim({ from: 0.2, to: 0.8, cut: { from: 0.2, to: 0.8 } })).toBeNull();
    expect(trimRangeFromThousandths(100, 900, { from: 300, to: 600 })).toEqual({ from: 0.1, to: 0.9, cut: { from: 0.3, to: 0.6 } });
    expect(trimRangeFromThousandths(0, 500)).toEqual({ from: 0, to: 0.5 });
  });
});

describe("a stored trim", () => {
  it("works average power out again from the kept part", () => {
    const { activity, detail } = runBodies();
    detail.streams!.powerW = detail.streams!.x.map((_, i) => 100 + i * 30);
    expect(trimActivity(activity, detail, { from: 0, to: 0.5 })!.activity.averagePower).toBe(175);
  });

  it("starts the activity when its first kept moment was", () => {
    const { activity, detail } = runBodies();
    expect(trimActivity(activity, detail, { from: 0.5, to: 1 })!.activity.start).toBe(START + 150);
    // Half the distance at twice the pace is a third of the time.
    detail.streams!.speedMps = detail.streams!.x.map((x) => (x < 500 ? 4 : 2));
    expect(trimActivity(activity, detail, { from: 0.5, to: 1 })!.activity.start! - START).toBeLessThan(120);
  });

  it("starts the watch's clock again at the first kept moment and closes it up over a cut, keeping stops", () => {
    const { activity, detail } = runBodies();
    // 30 s a sample, and a 60 s stop before the 300 m one.
    detail.streams!.elapsedS = detail.streams!.x.map((_, i) => i * 30 + (i >= 3 ? 60 : 0));
    const end = trimActivity(activity, detail, { from: 0.5, to: 1 })!;
    expect(end.detail.streams!.elapsedS).toEqual([0, 30, 60, 90, 120, 150]);
    expect(end.activity.start).toBe(START + 210);
    const cut = trimActivity(activity, detail, { from: 0, to: 1, cut: { from: 0.4, to: 0.8 } })!;
    const clock = cut.detail.streams!.elapsedS!;
    expect(clock).toHaveLength(cut.detail.streams!.x.length);
    expect(clock).toEqual([0, 30, 60, 150, 180, 180, 210, 240]);
  });

  it("is laid over the recording without changing it, once per trim", () => {
    const { activity, detail } = runBodies();
    const before = JSON.stringify({ activity, detail });
    const trim = { axis: "distance", from: 0, to: 0.5 };
    const out = withTrim(activity, detail, trim)!;
    expect(out.activity.distanceMeters).toBe(500);
    expect(withTrim(activity, detail, trim)).toBe(out);
    // Another trim is another version, and neither is one the store gives out.
    expect(withTrim(activity, detail, { ...trim })!.version).not.toBe(out.version);
    expect(out.version).toBeLessThan(0);
    expect(JSON.stringify({ activity, detail })).toBe(before);
  });

  it("keeps the same stretch on a copy measured the other way", () => {
    const { activity, detail } = runBodies();
    // 5 m/s for the first 500 m, then 2.5: half the distance is a third of the time.
    const x = Array.from({ length: 31 }, (_, i) => i * 10);
    const timed: ActivityDetailBody = { streams: { axis: "time", x, speedMps: x.map((s) => (s < 100 ? 5 : 2.5)) } };
    const out = withTrim(activity, timed, { axis: "distance", from: 0, to: 0.5 })!;
    expect(out.activity.durationSeconds).toBeGreaterThan(95);
    expect(out.activity.durationSeconds).toBeLessThan(105);
    expect(out.activity.distanceMeters).toBeCloseTo(500, -1);
    expect(withTrim(activity, detail, { axis: "distance", from: 0, to: 0.5 })!.activity.durationSeconds).toBe(150);
  });

  it("shows the whole recording for a body that isn't a trim, or with nothing to trim", () => {
    const { activity, detail } = runBodies();
    for (const body of [null, {}, { axis: "distance", from: 1, to: 0 }, { axis: "up", from: 0, to: 0.5 }]) {
      expect(readTrim(body)).toBeNull();
      expect(withTrim(activity, detail, body)).toBeNull();
    }
    expect(withTrim(activity, undefined, { axis: "distance", from: 0, to: 0.5 })).toBeNull();
  });

  it("applies to raw store rows, whatever their order, and leaves the others alone", () => {
    const { activity, detail } = runBodies();
    const other = { collection: "activity", id: "O", version: 4, body: { ...activity, id: "O" } };
    const rows = trimmedRows([
      { collection: "activity.trim", id: "R", version: 9, body: { axis: "distance", from: 0, to: 0.5 } },
      { collection: "activity.detail", id: "R", version: 2, body: detail }, other,
      { collection: "activity", id: "R", version: 1, body: activity },
    ]);
    expect(rows.map((r) => r.id)).toEqual(["R", "O", "R"]);
    expect(rows[1]).toBe(other);
    expect(rows[2].body).toMatchObject({ distanceMeters: 500 });
    expect((rows[0].body as ActivityDetailBody).streams!.x.at(-1)).toBeCloseTo(500, 3);
  });

  describe("a pool swim with rests, 40 × 25 m with 60 s after every 8", () => {
    const lengths = Array.from({ length: 40 }, (_, i) => ({ startS: i * 30 + Math.floor(i / 8) * 60, durationS: 30, strokes: 12 }));
    const swim: NativeActivity = { id: "R", name: "Pool swim", sport: "poolSwim", start: START, distanceMeters: 1000, durationSeconds: 1200 };
    const x = Array.from({ length: 41 }, (_, i) => i * 25);
    const elapsedS = x.map((_, i) => (i === 0 ? 0 : lengths[i - 1].startS + 30));
    const swum = (rows: { durationS: number }[] | undefined) => (rows ?? []).reduce((s, l) => s + (l.durationS / 30) * 25, 0);

    for (const [name, clock] of [["with the watch's clock", { elapsedS }], ["without it", {}]] as const) {
      it(`keeps the lengths of the distance shown, on a distance axis ${name}`, () => {
        const detail: ActivityDetailBody = { streams: { axis: "distance", x, speedMps: x.map(() => 25 / 30), ...clock }, lengths, poolM: 25 };
        for (const range of [{ from: 0, to: 0.99 }, { from: 0, to: 0.5 }, { from: 0.25, to: 1 }, { from: 0, to: 1, cut: { from: 0.2, to: 0.6 } }]) {
          const out = trimActivity(swim, detail, range)!;
          expect(swum(out.detail.lengths), JSON.stringify(range)).toBeCloseTo(out.activity.distanceMeters!, 0);
        }
        const half = trimActivity(swim, detail, { from: 0, to: 0.5 })!.detail.lengths!;
        expect(half).toHaveLength(20);
        // Rests stay where they were.
        expect(half[8].startS).toBe(300);
        expect(trimActivity(swim, detail, { from: 0.5, to: 1 })!.detail.lengths![0]).toMatchObject({ startS: 0, durationS: 30, strokes: 12 });
      });
    }

    it("goes by the watch's clock on a time axis", () => {
      const t = Array.from({ length: 41 }, (_, i) => i * 30);
      const out = trimActivity(swim, { streams: { axis: "time", x: t, speedMps: t.map(() => 25 / 30), elapsedS }, lengths, poolM: 25 }, { from: 0, to: 0.5 })!;
      expect(out.detail.lengths).toHaveLength(20);
    });
  });
});
