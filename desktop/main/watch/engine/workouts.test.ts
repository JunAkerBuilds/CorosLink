// The workout pieces against CorosKit: WatchWorkoutTests (sport-record file 14, FIT written from it, the list summary),
// ActivityRecordingTests (FIT read back), SyncBodiesTests' activity parts, and the items the CorosKit helper made for
// the fixtures (workout-items.golden.json, printed once by a Swift program against CorosKit with SyncJSON.canonical).
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe as group, expect, it } from "vitest";
import { canonical } from "@/data/sync/canonical";
import { crc16Ccitt } from "./bytes";
import { activityDetailBody, activityItems } from "./activityItems";
import { fitMessages, FIT_LAP, FIT_RECORD, FIT_SET, isFit, makeRecording, recordingFromFit, type RecordingLap, type RecordingSample } from "./activityRecording";
import { writeFit } from "./fitWriter";
import { refSeconds } from "./native";
import {
  decodeSportRecord, INFO_START, INFO_SUMMARY, jsRound, KIND_SPORT_INFO, SPORT_EPOCH, strengthSets, walk, workoutExercises, workoutName,
  type Session, type StrengthSet, type Training,
} from "./sportRecord";
import { activityBody, isWatchID, summaryActivity, workoutSummary, type ActivitySummary, type WatchWorkoutSummary } from "./workoutSummary";
import { workoutItems } from "./workouts";
import golden from "./fixtures/workout-items.golden.json";
import detailVector from "./fixtures/sync-activity-detail.json";

const fixture = (name: string): Buffer => readFileSync(path.join(import.meta.dirname, "fixtures", name));
const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");
const first = (file: Uint8Array): Session => {
  const session = decodeSportRecord(file).sessions[0];
  expect(session).toBeDefined();
  return session;
};

group("sport record and FIT (WatchWorkoutTests)", () => {
  it("decodes the synthetic run and writes CorosLink's FIT", () => {
    const file = decodeSportRecord(fixture("sport-record-synthetic.bin"));
    expect(file.sessions.length).toBe(1);
    expect([file.incomplete, file.rejected, file.skippedRecords]).toEqual([0, 0, 0]);
    const run = file.sessions[0];
    const t0 = 1_767_247_200;
    expect(run.watchActivityId).toBe(`coros-${t0}-0`);
    expect(run.sportType).toBe(100);
    expect([run.startTs, run.endTs]).toEqual([t0, t0 + 30]);
    expect(run.elapsedSec).toBe(30.5);
    expect(run.timerSec).toBe(20);
    expect(run.distanceM).toBe(60);
    expect(run.calories).toBe(16);
    expect([run.avgHr, run.maxHr, run.avgCadence, run.maxCadence, run.avgPower]).toEqual([140, 200, 85, 90, 188]);
    expect(run.activeWindows).toEqual([{ lower: t0, upper: t0 + 10 }, { lower: t0 + 21, upper: t0 + 30 }]);
    expect(run.laps.length).toBe(2);
    expect(run.training?.vo2max).toBe(43);
    expect(run.gear).toBeUndefined();
    expect(hex(writeFit(run))).toBe(hex(fixture("sport-record-synthetic.fit")));
  });

  it("brings the gear picked on the watch with the workout", () => {
    const walkSession = first(fixture("sport-record-gear.bin"));
    expect(walkSession.sportType).toBe(900);
    expect(walkSession.gear).toEqual({ id: 481_336_141_743_063_040n, name: "Novablast 5" });
    expect(hex(writeFit(walkSession))).toBe(hex(fixture("sport-record-gear.fit")));
  });

  it("reads the FIT back as a recording", () => {
    const run = first(fixture("sport-record-synthetic.bin"));
    const fit = writeFit(run);
    expect(isFit(fit)).toBe(true);
    expect(fitMessages(fit, new Set([FIT_RECORD])).length).toBe(run.samples.length);
    expect(fitMessages(fit, new Set([FIT_LAP])).length).toBe(2);
  });

  const summary = (fields: Partial<WatchWorkoutSummary> & { seconds: number }): WatchWorkoutSummary => {
    const start = fields.start ?? new Date(1_793_000_000_000);
    return {
      id: "coros-1", sportCode: 402, timerSeconds: fields.seconds, distanceMeters: 0, calories: 0, ascentMeters: 0, ...fields,
      start, end: new Date(start.getTime() + fields.seconds * 1000),
    };
  };

  it("leaves out impossible calories", () => {
    // 2026-10-30: a 17-second "Workout" read 1,414,595 kcal.
    expect(summaryActivity(summary({ calories: 1_414_595, seconds: 17 })).calories).toBeUndefined();
    expect(summaryActivity(summary({ calories: 4, seconds: 17 })).calories).toBe(4);
    expect(summaryActivity(summary({ calories: 450, seconds: 3600 })).calories).toBe(450);
    expect(summaryActivity(summary({ calories: 0, seconds: 3600 })).calories).toBeUndefined();
  });

  it("leaves out impossible distances", () => {
    // 2026-11-03: a 97-second strength workout listed 6,239 km in 1:05:32.
    const start = new Date(1_793_740_246_000);
    const distance = (meters: number, timer: number, seconds: number) =>
      summaryActivity(summary({ sportCode: 100, start, distanceMeters: meters, timerSeconds: timer, seconds })).distanceMeters;
    expect(distance(6_239_027.24, 3932.16, 97)).toBeUndefined();
    expect(distance(10_120, 3134, 3300)).toBe(10_120);
    expect(distance(16.05, 17.05, 38)).toBe(16.1);
    expect(distance(0, 600, 600)).toBeUndefined();
  });

  /** The synthetic run with its start record's device sport, or its summary's timer, changed in place. */
  const syntheticRun = (change: { deviceSport?: number; timerCs?: number } = {}): Session => {
    const bytes = Buffer.from(fixture("sport-record-synthetic.bin"));
    for (const record of walk(bytes)) {
      if (record.kind !== KIND_SPORT_INFO) continue;
      const at = record.start;
      if (change.deviceSport !== undefined && bytes[at] === INFO_START) bytes[at + 1 + 13] = change.deviceSport;
      if (change.timerCs !== undefined && bytes[at] === INFO_SUMMARY) bytes.writeUInt32LE(change.timerCs, at + 1 + 4);
    }
    return first(bytes);
  };

  it("doesn't read a strength summary as a run's", () => {
    // A 97-second gym session on a PACE Pro gave 6,239 km in 1:05:32 and 65535 W (2026-11-03). Its figures come from the recording.
    const run = syntheticRun();
    const gym = syntheticRun({ deviceSport: 16 });
    expect(gym.sportType).toBe(402);
    expect(gym.elapsedSec).toBe(run.elapsedSec);
    expect(gym.timerSec).toBe(21); // the timer-running windows, 11 s and 10 s
    expect(gym.distanceM).toBe(Math.max(...run.samples.flatMap((s) => (s.dist === undefined ? [] : [s.dist]))));
    expect(gym.calories).toBe(0);
    const rates = run.samples.flatMap((s) => (s.hr === undefined ? [] : [s.hr]));
    expect(gym.maxHr).toBe(Math.trunc(Math.max(...rates)));
    expect(gym.minHr).toBe(Math.trunc(Math.min(...rates)));
    expect(gym.avgHr).toBe(jsRound(rates.reduce((a, b) => a + b, 0) / rates.length));
    expect([gym.ascentM, gym.descentM]).toEqual([0, 0]);
    expect(gym.avgTemperature).toBeUndefined();
    expect(gym.maxSpeed).toBeUndefined();
    expect(gym.totalStrides).toBeUndefined();
    expect(gym.laps).toEqual([]);
    expect(gym.samples.map((s) => s.hr)).toEqual(run.samples.map((s) => s.hr));
    expect(() => writeFit(gym)).not.toThrow();
  });

  it("leaves out a summary longer than its workout", () => {
    const run = syntheticRun({ timerCs: 393_216 });
    expect(run.sportType).toBe(100);
    expect(run.timerSec).toBe(21);
    expect(run.calories).toBe(0);
    expect(run.avgCadence).toBeUndefined();
    expect(run.laps).toEqual([]);
    expect(syntheticRun({ timerCs: 3050 }).timerSec).toBe(30.5); // a timer as long as the workout is fine
  });

  it("rejects other files", () => {
    expect(() => decodeSportRecord(new Uint8Array(4096))).toThrow(); // no block marker
    // WatchDataFile.encode(body: [1, 2, 3], fileId: 84).
    const body = Buffer.from([1, 2, 3]);
    const head = Buffer.alloc(16);
    head[0] = 0x48; head[1] = 0x46; head[3] = 84;
    head.writeUInt32LE(body.length, 8);
    head.writeUInt16LE(crc16Ccitt(body), 12);
    head.writeUInt16LE(crc16Ccitt(head.subarray(0, 14)), 14);
    expect(() => decodeSportRecord(Buffer.concat([head, body]))).toThrow();
  });

  it("has no workouts in an empty file", () => {
    // A watch with nothing recorded sends an empty file; the Gear page showed a FormatError for it.
    expect(decodeSportRecord(new Uint8Array()).sessions.length).toBe(0);
  });

  it("carries the list figures and the watch's analysis in the summary", () => {
    const run = first(fixture("sport-record-synthetic.bin"));
    const s = workoutSummary(run);
    expect(s.id).toBe(run.watchActivityId);
    expect(s.timerSeconds).toBe(20);
    expect(s.averageCadence).toBe(run.avgStepCadence ?? 170); // steps per minute, as COROS lists runs
    expect(s.training?.vo2max).toBe(43);
    const activity = summaryActivity(s);
    expect([activity.sport, activity.name]).toEqual(["run", "Run"]);
    expect(activity.distanceMeters).toBe(60);
    expect(activity.durationSeconds).toBe(20);
    expect(activity.averagePower).toBe(188);
    expect(isWatchID(activity.id)).toBe(true);
  });

  it("takes the planned workout's name from its pieces", () => {
    // As a PACE Pro 3.2106.0 stores it: the workout file in numbered 57-byte pieces. Name and overflow join with a
    // space; a name the watch translates ("T3001") or a file with a piece missing gives none.
    const varint = (v: number) => { const out: number[] = []; do { out.push((v & 0x7f) | (v > 0x7f ? 0x80 : 0)); v >>>= 7; } while (v); return out; };
    const int = (field: number, v: number) => [...varint(field << 3), ...varint(v)];
    const bytes = (field: number, b: Uint8Array | number[]) => [...varint((field << 3) | 2), ...varint(b.length), ...b];
    const text = (field: number, s?: string) => (s ? bytes(field, Buffer.from(s, "utf8")) : []);
    const pieces = (name: string, extend?: string, drop?: number) => {
      const summaryBytes = [...int(1, 4_242), ...text(2, name), ...int(3, 1), ...text(20, extend)];
      const lite = [...bytes(1, summaryBytes), ...int(9, 7)];
      const size = Buffer.alloc(4);
      size.writeUInt32LE(lite.length);
      const file = Buffer.from([0x48, 0x46, 0x00, 41, 0, 0, 0, 0, ...size, 0, 0, 0, 0, ...lite]);
      const out = new Map<number, Uint8Array>();
      for (let index = 0, start = 0; start < file.length; index++, start += 57) {
        if (index !== drop) out.set(index, file.subarray(start, Math.min(start + 57, file.length)));
      }
      return out;
    };
    expect(workoutName(pieces("6km Long Run"))).toBe("6km Long Run");
    expect(workoutName(pieces("Week 3 Day 4: a very long workout name that", "goes on"))).toBe("Week 3 Day 4: a very long workout name that goes on");
    expect(workoutName(pieces("T3001"))).toBeUndefined();
    expect(workoutName(pieces("x".repeat(80), undefined, 1))).toBeUndefined(); // a missing piece
    expect(workoutName(new Map())).toBeUndefined();
    const named: WatchWorkoutSummary = {
      id: "coros-1-0", sportCode: 100, start: new Date(), end: new Date(), timerSeconds: 60, distanceMeters: 200, calories: 9,
      ascentMeters: 0, workoutName: "Tempo 2-1",
    };
    expect(summaryActivity(named).name).toBe("Tempo 2-1");
  });
});

group("a strength workout's sets", () => {
  // A planned workout as a PACE Pro 3.2208.0 stores it: its exercises (ProgramLite field 2) by id, named by COROS's
  // library code when they come from it.
  const varint = (v: bigint) => { const out: number[] = []; do { out.push(Number(v & 0x7fn) | (v > 0x7fn ? 0x80 : 0)); v >>= 7n; } while (v); return out; };
  const int = (field: number, v: bigint) => [...varint(BigInt(field << 3)), ...varint(v)];
  const bytes = (field: number, b: number[]) => [...varint(BigInt((field << 3) | 2)), ...varint(BigInt(b.length)), ...b];
  const text = (field: number, s: string) => bytes(field, [...Buffer.from(s, "utf8")]);
  const ID = 482_093_501_801_218_247n; // past 2^53: ids are read whole
  const plan = (exercises: [bigint, string, bigint?][]) => {
    const lite = [...bytes(1, [...int(1, 42n), ...text(2, "Leg Day – Supersets")]), ...exercises.flatMap(([id, name, group]) => bytes(2, [...int(1, id), ...text(3, name), ...(group ? int(21, group) : [])]))];
    const size = Buffer.alloc(4);
    size.writeUInt32LE(lite.length);
    const file = Buffer.from([0x48, 0x46, 0x00, 41, 0, 0, 0, 0, ...size, 0, 0, 0, 0, ...lite]);
    const out = new Map<number, Uint8Array>();
    for (let index = 0, start = 0; start < file.length; index++, start += 57) out.set(index, file.subarray(start, Math.min(start + 57, file.length)));
    return out;
  };
  /** A set record as the watch writes it: kind, flags, end, number, length (1/100 s), exercise id, reps. */
  const record = (o: { kind?: number; flags: number; end: number; n: number; cs: number; id: bigint; reps?: number }) => {
    const b = Buffer.alloc(59);
    b[0] = 4; b[1] = o.kind ?? 0; b[2] = o.flags;
    b.writeUInt32LE(o.end - SPORT_EPOCH, 3); b.writeUInt16LE(o.n, 7); b.writeUInt32LE(o.cs, 9);
    b.writeBigUInt64LE(o.id, 25); b.writeUInt16LE(o.reps ?? 0, 33);
    return new Uint8Array(b);
  };
  const T0 = 1_796_286_948;

  it("names the planned exercises: library codes by their English name, the athlete's own as written", () => {
    const names = workoutExercises(plan([[ID, "Warm-up"], [ID + 6n, "T1226"], [ID + 7n, "T1217"], [ID + 8n, "Band pull-aparts"], [ID + 9n, "T9999"]]));
    expect([...names]).toEqual([[ID, { name: "Warm-up" }], [ID + 6n, { name: "Reverse Lunge" }], [ID + 7n, { name: "Lateral Squats Or Side Squats" }], [ID + 8n, { name: "Band pull-aparts" }]]);
    expect(workoutExercises(new Map()).size).toBe(0);
    expect(workoutName(plan([]))).toBe("Leg Day – Supersets");
  });

  it("numbers the plan's supersets: groups of two or more exercises, in the plan's order", () => {
    // Warm-up; group A (reverse lunge, lateral squat); group B with one exercise (plain sets); group C (two calf raises).
    const A = ID + 1n, B = ID + 2n, C = ID + 3n;
    const planned = workoutExercises(plan([
      [ID, "Warm-up"], [A, "Interval Group"], [ID + 6n, "T1226", A], [ID + 7n, "T1217", A],
      [B, "Interval Group"], [ID + 8n, "T1287", B], [C, "Interval Group"], [ID + 9n, "T1313", C], [ID + 10n, "T1070", C],
    ]));
    expect([ID + 6n, ID + 7n, ID + 8n, ID + 9n, ID + 10n, ID].map((id) => planned.get(id))).toEqual([
      { name: "Reverse Lunge", superset: 1 }, { name: "Lateral Squats Or Side Squats", superset: 1 }, { name: "Romanian Deadlift" },
      { name: "Seated Calf Raise", superset: 2 }, { name: "Standing Calf Raises", superset: 2 }, { name: "Warm-up" },
    ]);
  });

  it("reads the sets from the lap records, as COROS's own FIT has them", () => {
    // The member's leg day: a warm-up (16 reps in 153.91 s) and its rest, a timed reverse lunge, a lateral squat and
    // its rest, the cool-down. A record read twice, an exercise's running totals (kind bit 0) and a set ending after
    // the workout are left out.
    const exercises = workoutExercises(plan([[ID, "Warm-up"], [ID + 5n, "Cool-down"], [ID + 1n, "Interval Group"], [ID + 6n, "T1226", ID + 1n], [ID + 7n, "T1217", ID + 1n]]));
    const records = [
      record({ kind: 0x10, flags: 0x04, end: T0 + 154, n: 1, cs: 15391, id: ID, reps: 16 }),
      record({ flags: 0x44, end: T0 + 214, n: 2, cs: 6000, id: ID }),
      record({ kind: 0x01, flags: 0x04, end: T0 + 214, n: 1, cs: 15391, id: ID, reps: 16 }),
      record({ flags: 0x08, end: T0 + 274, n: 3, cs: 6000, id: ID + 6n, reps: 8 }),
      record({ kind: 0x10, flags: 0x08, end: T0 + 376, n: 4, cs: 10208, id: ID + 7n, reps: 16 }),
      record({ kind: 0x10, flags: 0x08, end: T0 + 376, n: 4, cs: 10208, id: ID + 7n, reps: 16 }),
      record({ flags: 0x48, end: T0 + 436, n: 5, cs: 6000, id: ID + 7n }),
      record({ flags: 0x0c, end: T0 + 736, n: 6, cs: 30000, id: ID + 5n }),
      record({ flags: 0x08, end: T0 + 9000, n: 7, cs: 6000, id: ID + 6n, reps: 8 }),
    ];
    const sets = strengthSets(records, T0, T0 + 740, exercises);
    expect(sets).toEqual<StrengthSet[]>([
      { startTs: T0 + 0.09, seconds: 153.91, rest: false, reps: 16, phase: "warmUp", exercise: "Warm-up" },
      { startTs: T0 + 154, seconds: 60, rest: true, phase: "warmUp", exercise: "Warm-up" },
      { startTs: T0 + 214, seconds: 60, rest: false, reps: 8, phase: "main", exercise: "Reverse Lunge", superset: 1 },
      { startTs: T0 + 273.92, seconds: 102.08, rest: false, reps: 16, phase: "main", exercise: "Lateral Squats Or Side Squats", superset: 1 },
      { startTs: T0 + 376, seconds: 60, rest: true, phase: "main", exercise: "Lateral Squats Or Side Squats", superset: 1 },
      { startTs: T0 + 436, seconds: 300, rest: false, phase: "coolDown", exercise: "Cool-down" },
    ]);
    // Without a plan the sets are still there, unnamed.
    expect(strengthSets(records, T0, T0 + 740, new Map()).map((s) => s.exercise)).toEqual([undefined, undefined, undefined, undefined, undefined, undefined]);
  });

  it("writes the sets into the FIT and reads them back with their exercise", () => {
    const base = first(fixture("sport-record-synthetic.bin"));
    const t0 = base.startTs;
    const session: Session = {
      ...base, sportType: 402, sets: [
        { startTs: t0, seconds: 10, rest: false, reps: 16, phase: "warmUp", exercise: "Warm-up" },
        { startTs: t0 + 10, seconds: 5, rest: true, phase: "warmUp", exercise: "Warm-up" },
        { startTs: t0 + 15, seconds: 4.5, rest: false, reps: 8, phase: "main", exercise: "Reverse Lunge", superset: 1 },
        { startTs: t0 + 19.5, seconds: 4, rest: false, reps: 16, phase: "main", exercise: "Lateral Squats Or Side Squats", superset: 1 },
        { startTs: t0 + 23.5, seconds: 3, rest: false, reps: 7, phase: "main", exercise: "Reverse Lunge", superset: 1 },
        { startTs: t0 + 26.5, seconds: 2, rest: false, phase: "coolDown", exercise: "Cool-down" },
        { startTs: t0 + 28.5, seconds: 1, rest: false, reps: 3, phase: "main" },
        { startTs: t0 + 29.5, seconds: 0.5, rest: false, reps: 20, phase: "main", exercise: "Seated Resistance Band Tibialis Raise" },
      ],
    };
    const fit = writeFit(session);
    expect(fitMessages(fit, new Set([FIT_SET]))).toHaveLength(8);
    const recording = recordingFromFit(fit)!;
    expect(recording.sets?.map(({ seconds, reps, category, name, phase, superset }) => ({ seconds, reps, category, name, phase, ...(superset ? { superset } : {}) }))).toEqual([
      { seconds: 10, reps: 16, category: 31, name: "Warm-up", phase: "warmUp" },
      { seconds: 4.5, reps: 8, category: undefined, name: "Reverse Lunge", phase: undefined, superset: 1 },
      { seconds: 4, reps: 16, category: undefined, name: "Lateral Squats Or Side Squats", phase: undefined, superset: 1 },
      { seconds: 3, reps: 7, category: undefined, name: "Reverse Lunge", phase: undefined, superset: 1 },
      { seconds: 2, reps: undefined, category: undefined, name: "Cool-down", phase: "coolDown" },
      { seconds: 1, reps: 3, category: undefined, name: undefined, phase: undefined },
      { seconds: 0.5, reps: 20, category: undefined, name: "Seated Resistance Band Tibialis Raise", phase: undefined }, // past FIT's usual 32 bytes
    ]);
    // The same workout gives the same bytes; one without sets writes none.
    expect(hex(writeFit(session))).toBe(hex(fit));
    expect(fitMessages(writeFit(base), new Set([FIT_SET]))).toHaveLength(0);
    // The superset as FIT writes a workout's repeats: its two steps, then one repeating them for 2 rounds.
    const steps = fitMessages(fit, new Set([27])).map((m) => [m.fields.get(254), m.texts?.get(0), m.fields.get(1), m.fields.get(2), m.fields.get(4)]);
    expect(steps.slice(1, 4)).toEqual([[1, "Reverse Lunge", undefined, undefined, undefined], [2, "Lateral Squats Or Side Squats", undefined, undefined, undefined], [3, undefined, 6, 1, 2]]);
    const body = activityDetailBody(recording, "strength") as { sets: { name?: string; phase?: string }[] };
    expect(body.sets.map((s) => [s.name, s.phase])).toEqual([
      ["Warm-up", "warmUp"], ["Reverse Lunge", undefined], ["Lateral Squats Or Side Squats", undefined], ["Reverse Lunge", undefined], ["Cool-down", "coolDown"], [undefined, undefined],
      ["Seated Resistance Band Tibialis Raise", undefined],
    ]);
  });
});

group("FIT read back (ActivityRecordingTests)", () => {
  const semicircles = 2_147_483_648 / 180;
  const le = (value: number, n: number) => Array.from({ length: n }, (_, i) => Number((BigInt(value) >> BigInt(8 * i)) & 0xffn));
  const be = (value: number, n: number) => le(value, n).reverse();
  /** A FIT file around the given messages (header with no CRC check, then a zero CRC). */
  const fit = (body: number[]) => Uint8Array.from([14, 0x20, 0, 0, ...le(body.length, 4), ...Buffer.from(".FIT"), 0, 0, ...body, 0, 0]);

  it("reads records, laps and invalid values", () => {
    // Local 0: record with timestamp, lat, long, distance, heart rate, cadence, fractional cadence, power, enhanced speed.
    let body = [0x40, 0, 0, ...le(20, 2), 9, 253, 4, 0x86, 0, 4, 0x85, 1, 4, 0x85, 5, 4, 0x86, 3, 1, 0x02, 4, 1, 0x02, 53, 1, 0x02, 7, 2, 0x84, 73, 4, 0x86];
    const fixes = [[40.78, -73.96], [40.781, -73.961], [40.782, -73.962]];
    fixes.forEach(([lat, lon], index) => {
      body.push(0x00, ...le(1_100_000_000 + index * 5, 4), ...le(Math.trunc(lat * semicircles), 4), ...le(Math.trunc(lon * semicircles), 4));
      body.push(...le(index * 1500, 4), 130 + index, 86, 64, ...le(index === 1 ? 0xffff : 250, 2), ...le(3200, 4));
    });
    // Local 1: a big-endian lap: start time, timer time, distance, average heart rate.
    body = [...body, 0x41, 0, 1, ...be(19, 2), 4, 2, 4, 0x86, 8, 4, 0x86, 9, 4, 0x86, 15, 1, 0x02];
    body = [...body, 0x01, ...be(1_100_000_000, 4), ...be(10_000, 4), ...be(3000, 4), 131];
    // Local 2: a record without a timestamp field, sent with a compressed-time header 3 s on.
    body = [...body, 0x42, 0, 0, ...le(20, 2), 1, 3, 1, 0x02, 0x80 | (2 << 5) | 0x0d, 150];

    const recording = recordingFromFit(fit(body))!;
    expect(recording.samples.length).toBe(4);
    const second = recording.samples[1];
    expect(second.elapsed).toBe(5);
    expect(second.latitude).toBeCloseTo(40.781, 6);
    expect(second.distance).toBe(15);
    expect(second.heartRate).toBe(131);
    expect(second.cadence).toBeCloseTo(86.5, 9);
    expect(second.power).toBeUndefined(); // 0xFFFF is FIT's no-value marker
    expect(recording.samples[0].power).toBe(250);
    expect(second.speed).toBeCloseTo(3.2, 9);
    expect(recording.samples[3].elapsed).toBe(13);
    expect(recording.samples[3].heartRate).toBe(150);
    expect(recording.samples[3].latitude).toBeUndefined();
    expect(recording.laps.length).toBe(1);
    expect(recording.laps[0].seconds).toBe(10);
    expect(recording.laps[0].meters).toBe(30);
    expect(recording.laps[0].averageHR).toBe(131);
    // The route keeps only the samples with a GPS fix.
    expect(recording.route?.points.length).toBe(3);
  });

  it("keeps every number the watch wrote on a lap", () => {
    let body = [0x40, 0, 0, ...le(20, 2), 1, 253, 4, 0x86, 0x00, ...le(1_100_000_000, 4)];
    // A lap as a COROS watch writes one: times to the millisecond, climb both ways, running dynamics.
    body = [...body, 0x41, 0, 0, ...le(19, 2), 15,
      2, 4, 0x86, 7, 4, 0x86, 8, 4, 0x86, 9, 4, 0x86, 15, 1, 0x02, 16, 1, 0x02, 17, 1, 0x02, 80, 1, 0x02,
      19, 2, 0x84, 20, 2, 0x84, 21, 2, 0x84, 22, 2, 0x84, 77, 2, 0x84, 79, 2, 0x84, 120, 2, 0x84];
    body = [...body, 0x01, ...le(1_100_000_000, 4), ...le(1_882_670, 4), ...le(1_831_450, 4), ...le(500_000, 4), 175, 197, 73, 64];
    body = [...body, ...le(201, 2), ...le(323, 2), ...le(26, 2), ...le(32, 2), ...le(1030, 2), ...le(2950, 2), ...le(11_200, 2)];
    const lap = recordingFromFit(fit(body))!.laps[0];
    expect(lap.seconds).toBeCloseTo(1831.45, 9);
    expect(lap.elapsed).toBeCloseTo(1882.67, 9);
    expect(lap.meters).toBe(5000);
    expect([lap.averageHR, lap.maxHR]).toEqual([175, 197]);
    expect(lap.averageCadence).toBeCloseTo(73.5, 9);
    expect([lap.averagePower, lap.maxPower, lap.ascent, lap.descent]).toEqual([201, 323, 26, 32]);
    expect(lap.verticalOscillation).toBeCloseTo(103, 9);
    expect(lap.groundContact).toBeCloseTo(295, 9);
    expect(lap.stepLength).toBeCloseTo(1120, 9);
  });

  it("keeps the strength sets the watch logged, not its rests", () => {
    const start = 1_100_000_000;
    let body = [0x40, 0, 0, ...le(20, 2), 2, 253, 4, 0x86, 3, 1, 0x02, 0x00, ...le(start, 4), 90];
    // A set as a COROS watch writes one: timestamp 254, duration in ms, reps, weight in 1/16 kg, type, start, category.
    body = [...body, 0x41, 0, 0, ...le(225, 2), 7, 254, 4, 0x86, 0, 4, 0x86, 3, 2, 0x84, 4, 2, 0x84, 5, 1, 0x00, 6, 4, 0x86, 7, 2, 0x84];
    const set = (at: number, ms: number, reps: number, weight: number, type: number, category: number) =>
      [0x01, ...le(at + ms / 1000, 4), ...le(ms, 4), ...le(reps, 2), ...le(weight, 2), type, ...le(at, 4), ...le(category, 2)];
    body = [...body, ...set(start + 10, 211_000, 26, 0, 1, 29), ...set(start + 221, 64_000, 0xffff, 0xffff, 0, 0xffff), ...set(start + 285, 135_000, 58, 80, 1, 28)];
    const recording = recordingFromFit(fit(body))!;
    expect(recording.sets).toEqual([
      { start: 10, seconds: 211, reps: 26, category: 29 },
      { start: 285, seconds: 135, reps: 58, weightKg: 5, category: 28 },
    ]);
    expect(activityDetailBody(recording, "strength").sets).toEqual([
      { startS: 10, durationS: 211, reps: 26, category: 29 },
      { startS: 285, durationS: 135, reps: 58, weightKg: 5, category: 28 },
    ]);
  });

  it("counts a set without a set type as working, as a phone does", () => {
    const start = 1_100_000_000;
    let body = [0x40, 0, 0, ...le(20, 2), 2, 253, 4, 0x86, 3, 1, 0x02, 0x00, ...le(start, 4), 90];
    body = [...body, 0x41, 0, 0, ...le(225, 2), 5, 254, 4, 0x86, 0, 4, 0x86, 3, 2, 0x84, 5, 1, 0x00, 6, 4, 0x86];
    const set = (at: number, ms: number, reps: number, type: number) => [0x01, ...le(at + ms / 1000, 4), ...le(ms, 4), ...le(reps, 2), type, ...le(at, 4)];
    // 0xff is FIT's "no value" for set_type: the watch didn't say it was a rest.
    body = [...body, ...set(start + 10, 30_000, 8, 0xff), ...set(start + 40, 60_000, 0xffff, 0), ...set(start + 100, 30_000, 8, 1)];
    expect(recordingFromFit(fit(body))!.sets?.map((s) => s.start)).toEqual([10, 100]);
  });

  it("keeps a pool swim's lengths, not its rests at the wall", () => {
    const start = 1_100_000_000;
    // The session's pool length, in centimetres.
    let body = [0x40, 0, 0, ...le(18, 2), 1, 44, 2, 0x84, 0x00, ...le(2500, 2)];
    // A length: timestamp, start time, timer time in ms, strokes, stroke, length type.
    body = [...body, 0x41, 0, 0, ...le(101, 2), 6, 253, 4, 0x86, 2, 4, 0x86, 4, 4, 0x86, 5, 2, 0x84, 7, 1, 0x00, 12, 1, 0x00];
    const length = (at: number, ms: number, strokes: number, stroke: number, type: number) => [0x01, ...le(Math.ceil(at + ms / 1000), 4), ...le(at, 4), ...le(ms, 4), ...le(strokes, 2), stroke, type];
    body = [...body, ...length(start, 23_500, 18, 0, 1), ...length(start + 24, 30_000, 0xffff, 0xff, 0), ...length(start + 54, 31_250, 11, 2, 1)];
    const recording = recordingFromFit(fit(body))!;
    expect(recording.lengths).toEqual([{ start: 0, seconds: 23.5, strokes: 18, stroke: "freestyle" }, { start: 54, seconds: 31.25, strokes: 11, stroke: "breaststroke" }]);
    expect(recording.poolMeters).toBe(25);
    expect(activityDetailBody(recording, "poolSwim")).toMatchObject({
      lengths: [{ startS: 0, durationS: 23.5, strokes: 18, stroke: "freestyle" }, { startS: 54, durationS: 31.25, strokes: 11, stroke: "breaststroke" }], poolM: 25,
    });
    // A pool swim whose file has no lengths says so; another sport says nothing.
    expect(activityDetailBody(makeRecording([]), "poolSwim").lengths).toEqual([]);
    expect(activityDetailBody(makeRecording([]), "run").lengths).toBeUndefined();
  });

  it("reads nothing from what isn't FIT", () => {
    expect(recordingFromFit(Buffer.from("PK\u0003\u0004 not a fit file"))).toBeNull();
    expect(recordingFromFit(fit([]))).toBeNull();
  });
});

group("activity bodies (SyncBodiesTests)", () => {
  it("builds the shared activityDetail vector", () => {
    const input = detailVector.input;
    const samples = input.samples.map((row): RecordingSample => ({ ...row }));
    const laps = input.laps.map((row): RecordingLap => ({ ...row }));
    const body = activityDetailBody(makeRecording(samples, laps), "run", input.thresholdHr);
    // The watch's clock along the distance axis is this computer's own (CorosKit doesn't send it yet): its samples' times.
    const { elapsedS, ...shared } = body.streams as Record<string, unknown>;
    expect(elapsedS).toEqual(samples.map((s) => s.elapsed));
    expect(canonical({ ...body, streams: shared })).toBe(canonical(detailVector.body));
    // No threshold heart rate: no zones. No steps either way.
    const plain = activityDetailBody(makeRecording(samples, laps), "run");
    expect(plain.zones).toBeUndefined();
    expect(plain.steps).toBeUndefined();
  });

  it("thins a long recording", () => {
    const samples = Array.from({ length: 5000 }, (_, index): RecordingSample => ({
      elapsed: index, latitude: 45 + index * 0.00001, longitude: -73, heartRate: 120 + (index % 40), power: index % 2 === 0 ? 200 : undefined,
    }));
    const body = activityDetailBody(makeRecording(samples), "indoorBike");
    const streams = body.streams as Record<string, unknown[] | string | undefined>;
    // No distance recorded: by time. Streams that weren't recorded are left out; a gap inside one is null.
    expect(streams.axis).toBe("time");
    expect([streams.x?.length, streams.hr?.length, streams.powerW?.length]).toEqual([600, 600, 600]);
    expect([(streams.x as number[])[0], (streams.x as number[])[599]]).toEqual([0, 4999]);
    expect([streams.speedMps, streams.elevationM, streams.cadence]).toEqual([undefined, undefined, undefined]);
    expect((streams.powerW as unknown[]).includes(null)).toBe(true);
    const route = body.route as unknown[];
    expect(route.length).toBeLessThanOrEqual(800);
    expect(route.length).toBeGreaterThan(2);
    expect(Buffer.byteLength(canonical(body))).toBeLessThan(256 * 1024);
  });

  it("leaves blips out of the activities", () => {
    const run: ActivitySummary = { id: "478812345678901201", name: "Tempo Run", sport: "run", start: new Date((816_800_000 + 978_307_200) * 1000), distanceMeters: 8000, durationSeconds: 2400 };
    const blip: ActivitySummary = { id: "2", name: "Run", sport: "run", durationSeconds: 4 };
    const items = activityItems([run, blip]);
    expect(items.map((i) => i.id)).toEqual(["478812345678901201"]);
    expect(items[0].body).toEqual({ id: "478812345678901201", name: "Tempo Run", sport: "run", start: 816_800_000, distanceMeters: 8000, durationSeconds: 2400 });
    expect(refSeconds(run.start!)).toBe(816_800_000);
  });
});

group("workout items (Syncer.workouts)", () => {
  type GoldenItem = { collection: string; id: string; body: string };
  const asGolden = (items: { collection: string; id: string; body: unknown }[]): GoldenItem[] =>
    items.map((i) => ({ collection: i.collection, id: i.id, body: canonical(i.body) }));
  const store = () => {
    const fits = new Map<string, Uint8Array>();
    let writes = 0;
    return {
      fits, writes: () => writes,
      kept: (details: string[] = []) => ({
        readFit: (id: string) => fits.get(id) ?? null,
        writeFit: (id: string, bytes: Uint8Array) => { writes += 1; fits.set(id, bytes); },
        details: new Set(details),
      }),
    };
  };

  // The running dynamics and the watch's clock this computer adds (CorosKit doesn't send them yet), taken out to compare with CorosKit's items.
  const DYNAMICS = ["groundContactMs", "verticalOscillationCm", "strideM", "elapsedS", "timerS"];
  const withoutDynamics = (items: { collection: string; id: string; body: unknown }[]) => items.map((i) => {
    const streams = (i.body as { streams?: Record<string, unknown> }).streams;
    if (i.collection !== "activity.detail" || !streams) return i;
    return { ...i, body: { ...(i.body as object), streams: Object.fromEntries(Object.entries(streams).filter(([k]) => !DYNAMICS.includes(k))) } };
  });

  for (const name of ["sport-record-synthetic", "sport-record-gear"] as const) {
    it(`matches CorosKit's items for ${name}`, () => {
      const file = fixture(`${name}.bin`);
      const expected = golden[name];
      expect(asGolden(withoutDynamics(workoutItems(file, store().kept()).items))).toEqual(expected.none);
      expect(asGolden(withoutDynamics(workoutItems(file, store().kept(), 160).items))).toEqual(expected["160"]);
    });
  }

  it("adds the run's running dynamics to its detail, in the page's units, a 0 left out", () => {
    const detail = workoutItems(fixture("sport-record-synthetic.bin"), store().kept()).items.find((i) => i.collection === "activity.detail");
    const streams = (detail?.body as { streams: Record<string, (number | null)[]> }).streams;
    const n = streams.x.length;
    expect([streams.groundContactMs.length, streams.verticalOscillationCm.length, streams.strideM.length, streams.elapsedS.length]).toEqual([n, n, n, n]);
    // Timer stops at 10 s and resumes at 21 s. The session reports 20 s of work over 30 s of samples.
    expect(streams.elapsedS.slice(10, 12)).toEqual([10, 21]);
    expect(streams.timerS).toEqual(Array.from({ length: 21 }, (_, i) => i));
    // The first sample has no reading: null, a gap.
    expect([streams.groundContactMs[0], streams.verticalOscillationCm[0], streams.strideM[0]]).toEqual([null, null, null]);
    // Milliseconds, centimetres (the FIT's millimetres over 10) and metres (over 1000).
    expect([streams.groundContactMs[2], streams.verticalOscillationCm[2], streams.strideM[2]]).toEqual([251, 8.1, 1.01]);
    // A walk's file records none of them: none are sent.
    const walk = workoutItems(fixture("sport-record-gear.bin"), store().kept()).items.find((i) => i.collection === "activity.detail");
    expect(Object.keys((walk?.body as { streams: object }).streams).filter((k) => DYNAMICS.includes(k))).toEqual([]);
  });

  it("writes each summary as JSONEncoder does", () => {
    const sessions = ["sport-record-synthetic", "sport-record-gear"].flatMap((n) => decodeSportRecord(fixture(`${n}.bin`)).sessions);
    const native = sessions.map((s) => { const a = summaryActivity(workoutSummary(s)); return { id: a.id, body: canonical(activityBody(a)) }; });
    expect(native).toEqual(golden.summaries.native);
    // Workouts long enough to be listed.
    const start = new Date(1_793_470_599_000);
    const at = (seconds: number) => new Date(start.getTime() + seconds * 1000);
    const training = { trainingLoad: 103 } as Training;
    const listed: WatchWorkoutSummary[] = [
      { id: "coros-1793470599-0", sportCode: 100, start, end: at(2100), timerSeconds: 2035.4, distanceMeters: 5865.25, calories: 516,
        averageHR: 151, maxHR: 172, ascentMeters: 31, averageCadence: 174, averagePower: 251, training, workoutName: "6km Long Run" },
      { id: "coros-1793740246-16", sportCode: 402, start, end: at(97), timerSeconds: 3932.16, distanceMeters: 6_239_027.24, calories: 1_414_595,
        averageHR: 0, ascentMeters: 0 },
      { id: "coros-1793000000-26", sportCode: 900, start, end: at(38), timerSeconds: 17.05, distanceMeters: 16.05, calories: 4, ascentMeters: 0 },
      { id: "coros-1793000001-99", sportCode: 1234, start, end: at(600), timerSeconds: 600, distanceMeters: 0, calories: 40, ascentMeters: 0 },
    ];
    expect(asGolden(activityItems(listed.map(summaryActivity)))).toEqual(golden.summaries.activities);
  });

  it("makes the FIT once and sends each detail once", () => {
    const file = fixture("sport-record-synthetic.bin");
    const kept = store();
    const firstRun = workoutItems(file, kept.kept());
    expect(firstRun.count).toBe(1);
    expect(firstRun.details).toEqual(["coros-1767247200-0"]);
    expect(kept.writes()).toBe(1);
    expect(hex(kept.fits.get("coros-1767247200-0")!)).toBe(hex(fixture("sport-record-synthetic.fit")));
    const again = workoutItems(file, kept.kept(firstRun.details));
    expect(again.items.filter((i) => i.collection === "activity.detail")).toEqual([]);
    expect(again.details).toEqual(firstRun.details);
    expect(kept.writes()).toBe(1);
    // A file that isn't one gives nothing, and keeps what was sent.
    expect(workoutItems(new Uint8Array(4096), kept.kept(["a"]))).toEqual({ items: [], count: 0, details: ["a"] });
  });

  it("goes on past a workout that can't be read, without counting its detail as sent", () => {
    const file = Buffer.concat([fixture("sport-record-synthetic.bin"), fixture("sport-record-gear.bin")]);
    const all = workoutItems(file, store().kept());
    expect(all.details.length).toBeGreaterThan(1);
    const [bad, ...rest] = all.details;
    const kept = store().kept();
    let told = 0;
    const made = workoutItems(file, { ...kept, readFit: (id) => { if (id === bad) throw new Error("damaged"); return kept.readFit(id); } }, undefined, () => { told += 1; });
    expect(made.count).toBe(all.count);
    expect(told).toBe(all.count);
    expect(made.details).toEqual(rest);
    expect(made.items).toEqual(all.items.filter((i) => !(i.collection === "activity.detail" && i.id === bad)));
  });
});
