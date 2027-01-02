import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { LocalStore } from "../localStore";
import { decodeSportRecord } from "../watch/engine/sportRecord";
import { workoutItems } from "../watch/engine/workouts";
import { activityBody, summaryActivity, workoutSummary } from "../watch/engine/workoutSummary";
import { splitRunFit } from "./exportFixture";
import { ActivityRules, detailFromFit, duplicateGroups, keeper, remapCorrection, sameWorkout, widens } from "./duplicates";

const FIXTURES = path.join(__dirname, "..", "watch", "engine", "fixtures");

function setup() {
  const folder = mkdtempSync(path.join(tmpdir(), "clink-dupes-"));
  const fitFolder = path.join(folder, "watch", "fit");
  mkdirSync(fitFolder, { recursive: true });
  const store = new LocalStore(path.join(folder, "clink.db"));
  const rules = new ActivityRules(store, { fitFolder, ledger: path.join(folder, "activity-merges.json") });
  store.attachRules(rules);
  return { folder, fitFolder, store, rules };
}

// The same run, as the phone sends it (COROS's id and detail) and as the watch read it (its id, cadence, a FIT file).
const START = 815_000_000;
const phone = { id: "481944391810842725", name: "Morning Run", sport: "run", sportCode: 100, start: START, distanceMeters: 8012, durationSeconds: 2400, averageHR: 151, trainingLoad: 88 };
const watch = { id: "coros-1793307200-0", name: "Run", sport: "run", sportCode: 100, start: START + 41, distanceMeters: 8010, durationSeconds: 2398, averageHR: 151, averageCadence: 172, elevationGain: 23 };
const phoneDetail = { laps: [{ n: 1, durationS: 2400, distanceM: 8012 }], streams: { axis: "distance", x: [0, 8012], hr: [120, 160] } };
const watchDetail = { laps: [{ n: 1, durationS: 2398 }], route: [[45.1, -75.1], [45.2, -75.2]], zones: [{ zone: 1, fromBpm: null, toBpm: 120, seconds: 60 }] };

describe("one workout, one activity", () => {
  it("is the same workout when the sport matches and the starts are within two minutes", () => {
    expect(sameWorkout(phone, watch)).toBe(true);
    expect(sameWorkout(phone, { ...watch, start: START + 121 })).toBe(false);
    expect(sameWorkout(phone, { ...watch, sportCode: 200, sport: "bike" })).toBe(false);
    expect(sameWorkout({ ...phone, sportCode: undefined }, { ...watch, sportCode: undefined })).toBe(true);
    expect(sameWorkout(phone, { ...watch, start: undefined })).toBe(false);
  });

  it("keeps COROS's id, else the copy with more detail", () => {
    expect(keeper([{ id: watch.id, body: watch, detail: watchDetail }, { id: phone.id, body: phone }]).id).toBe(phone.id);
    const a = { id: "coros-1793746506-16", body: watch }, b = { id: "coros-1793746551-16", body: watch, detail: watchDetail };
    expect(keeper([a, b]).id).toBe(b.id);
    expect(keeper([a, { ...b, detail: undefined }]).id).toBe(a.id);
  });

  it("groups a day's copies, leaving different workouts alone", () => {
    const later = { ...phone, id: "1", start: START + 3600 };
    expect(duplicateGroups([{ id: phone.id, body: phone }, { id: watch.id, body: watch }, { id: "1", body: later }]).map((g) => g.map((a) => a.id))).toEqual([[phone.id, watch.id]]);
  });

  it("merges a pair into COROS's id, and loses nothing only one copy had", async () => {
    const { store, fitFolder } = setup();
    writeFileSync(path.join(fitFolder, `${watch.id}.fit`), "FIT");
    store.write([
      { collection: "activity", id: watch.id, body: watch }, { collection: "activity.detail", id: watch.id, body: watchDetail },
      { collection: "ai.note", id: `workout.${watch.id}.en`, body: { kind: "workout", key: watch.id, language: "en", text: "Steady.", writer: "server" } },
      { collection: "ai.note", id: `workout.${watch.id}.fr`, body: { kind: "workout", key: watch.id, language: "fr", text: "Corrigé.", writtenAt: 5, factsVersion: 1 } },
      { collection: "ai.note", id: `workout.${phone.id}.fr`, body: { kind: "workout", key: phone.id, language: "fr", text: "Ancien.", writtenAt: 10 } },
      { collection: "strength.correction", id: watch.id, body: { sets: 3 } },
      { collection: "activity.journal", id: watch.id, body: { felt: 4, note: "Held back on the last rep." } },
    ]);
    // The phone pushes its copy as a phone does.
    await store.handle(new Request("http://x/api/v1/me/sync", { method: "POST", headers: { Authorization: `Bearer ${store.token}` }, body: JSON.stringify({ changes: [
      { collection: "activity", id: phone.id, body: phone }, { collection: "activity.detail", id: phone.id, body: phoneDetail }] }) }));
    expect(store.list("activity").map((a) => a.id)).toEqual([phone.id]);
    const kept = store.get("activity", phone.id)!;
    // COROS's figures stay; what only the watch had is added.
    expect(kept).toMatchObject({ name: "Morning Run", distanceMeters: 8012, trainingLoad: 88, averageCadence: 172, elevationGain: 23 });
    const detail = store.get("activity.detail", phone.id)!;
    expect(detail).toMatchObject({ laps: phoneDetail.laps, streams: phoneDetail.streams, route: watchDetail.route, zones: watchDetail.zones });
    expect(store.get("activity.detail", watch.id)).toBeUndefined();
    expect(store.get("ai.note", `workout.${phone.id}.en`)).toMatchObject({ key: phone.id, text: "Steady." });
    expect(store.get("ai.note", `workout.${watch.id}.en`)).toBeUndefined();
    expect(store.get("ai.note", `workout.${phone.id}.fr`)).toMatchObject({ key: phone.id, text: "Corrigé.", factsVersion: 1 });
    expect(store.get("strength.correction", phone.id)).toEqual({ sets: 3 });
    expect(store.get("activity.journal", phone.id)).toEqual({ felt: 4, note: "Held back on the last rep." });
    expect(store.get("activity.journal", watch.id)).toBeUndefined();
    expect(readFileSync(path.join(fitFolder, `${phone.id}.fit`), "utf8")).toBe("FIT");
    // Local mode keeps its own copy of the file under the watch's id.
    expect(existsSync(path.join(fitFolder, `${watch.id}.fit`))).toBe(true);
    // Every summary field either copy had is on the kept one.
    for (const k of Object.keys({ ...watch, ...phone })) expect(kept[k]).toBeDefined();
  });

  it("sends the watch's later syncs of a merged workout to the kept one, without writing anything new", () => {
    const { store } = setup();
    store.write([{ collection: "activity", id: phone.id, body: phone }]);
    store.write([{ collection: "activity", id: watch.id, body: watch }, { collection: "activity.detail", id: watch.id, body: watchDetail }]);
    expect(store.list("activity").map((a) => a.id)).toEqual([phone.id]);
    expect(store.get("activity.detail", phone.id)).toMatchObject({ route: watchDetail.route });
    const cursor = store.cursor;
    store.write([{ collection: "activity", id: watch.id, body: watch }, { collection: "activity.detail", id: watch.id, body: watchDetail }]);
    expect(store.cursor).toBe(cursor);
    expect(store.list("activity").map((a) => a.id)).toEqual([phone.id]);
  });

  it("keeps the watch copy with detail when both are the watch's", () => {
    const { store } = setup();
    const a = { ...watch, id: "coros-1793746506-16" }, b = { ...watch, id: "coros-1793746551-16", start: START + 45 };
    store.seed([{ collection: "activity", id: a.id, body: a }, { collection: "activity", id: b.id, body: b }, { collection: "activity.detail", id: b.id, body: watchDetail }]);
    const { rules } = { rules: new ActivityRules(store, { fitFolder: "/nowhere", ledger: path.join(mkdtempSync(path.join(tmpdir(), "l-")), "l.json") }) };
    expect(rules.cleanup()).toEqual({ merged: 1, details: 0 });
    expect(store.list("activity").map((x) => x.id)).toEqual([b.id]);
  });

  it("makes a watch workout's detail from its FIT file exactly as the watch sync does", () => {
    const { store, fitFolder } = setup();
    const kept = { readFit: () => null, writeFit: (id: string, bytes: Uint8Array) => writeFileSync(path.join(fitFolder, `${id}.fit`), bytes), details: new Set<string>() };
    const file = new Uint8Array(readFileSync(path.join(FIXTURES, "sport-record-synthetic.bin")));
    const synced = workoutItems(file, kept);
    const summary = summaryActivity(workoutSummary(decodeSportRecord(file).sessions[0]));
    const activity = { id: summary.id, body: { ...activityBody(summary)!, durationSeconds: 600 } };
    const fromSync = synced.items.find((i) => i.collection === "activity.detail" && i.id === activity.id)!.body;
    // CorosLink's archive brought the workout and its FIT file, and no detail.
    store.write([{ collection: "activity", id: activity.id, body: activity.body as object }]);
    expect(store.get("activity.detail", activity.id)).toEqual(JSON.parse(JSON.stringify(fromSync)));
    expect(detailFromFit(new Uint8Array([1, 2, 3]), "run")).toBeNull();
  });

  it("gives a strength workout the sets the watch logged in its FIT file, once", async () => {
    const { store, fitFolder, rules } = setup();
    const le = (value: number, n: number) => Array.from({ length: n }, (_, i) => (value >> (8 * i)) & 0xff);
    const at = 1_100_000_000;
    // One record and one active set (254 timestamp, 0 duration ms, 3 reps, 5 type, 6 start, 7 category).
    const body = [0x40, 0, 0, ...le(20, 2), 2, 253, 4, 0x86, 3, 1, 0x02, 0x00, ...le(at, 4), 90,
      0x41, 0, 0, ...le(225, 2), 6, 254, 4, 0x86, 0, 4, 0x86, 3, 2, 0x84, 5, 1, 0x00, 6, 4, 0x86, 7, 2, 0x84,
      0x01, ...le(at + 61, 4), ...le(60_000, 4), ...le(26, 2), 1, ...le(at + 1, 4), ...le(29, 2)];
    const gym = { id: "482000000000000001", name: "Strength", sport: "strength", sportCode: 402, start: START, durationSeconds: 1261 };
    // The phone sent the workout and a detail without sets; the FIT file is here.
    writeFileSync(path.join(fitFolder, `${gym.id}.fit`), Uint8Array.from([14, 0x20, 0, 0, ...le(body.length, 4), ...Buffer.from(".FIT"), 0, 0, ...body, 0, 0]));
    store.attachRules(null);
    store.seed([{ collection: "activity", id: gym.id, body: gym }, { collection: "activity.detail", id: gym.id, body: phoneDetail }]);
    store.attachRules(rules);
    // The launch's own pass leaves the FIT file alone: it is parsed off the main thread (fillSets).
    rules.cleanup();
    expect(store.get("activity.detail", gym.id)).toEqual(phoneDetail);
    const parse = vi.fn(async (request: { fit: Uint8Array; sport: string }) => detailFromFit(request.fit, request.sport));
    expect(await rules.fillSets(parse)).toBe(1);
    expect(store.get("activity.detail", gym.id)).toEqual({ ...phoneDetail, sets: [{ startS: 1, durationS: 60, reps: 26, category: 29 }] });
    const cursor = store.cursor;
    rules.cleanup();
    expect(await rules.fillSets(parse)).toBe(0);
    expect(store.cursor).toBe(cursor);
    expect(parse).toHaveBeenCalledTimes(1);
  });

  // Details made before the running dynamics were sent have none: each run's is read again from its FIT file once.
  it("adds the running dynamics to a run's older detail once, onto the same samples only", async () => {
    const { folder, fitFolder, store } = setup();
    const kept = { readFit: () => null, writeFit: (id: string, bytes: Uint8Array) => writeFileSync(path.join(fitFolder, `${id}.fit`), bytes), details: new Set<string>() };
    const file = new Uint8Array(readFileSync(path.join(FIXTURES, "sport-record-synthetic.bin")));
    const synced = workoutItems(file, kept);
    // The 30-second synthetic run is listed as a longer one, as a blip gets no activity.
    const summary = summaryActivity(workoutSummary(decodeSportRecord(file).sessions[0]));
    const run = { id: summary.id, body: { ...activityBody(summary)!, durationSeconds: 600 } };
    const made = synced.items.find((i) => i.collection === "activity.detail" && i.id === run.id)!.body as { streams: Record<string, unknown> };
    const { groundContactMs, verticalOscillationCm, strideM, elapsedS, ...without } = made.streams;
    expect([groundContactMs, verticalOscillationCm, strideM, elapsedS].every(Array.isArray)).toBe(true);
    const older = { ...made, streams: without };
    // A run read under the first rule, with its dynamics and without the watch's clock: it gets the clock alone.
    const clockless = { ...run.body, id: "481944391810842798", start: Number((run.body as Record<string, unknown>).start) + 3_600 };
    writeFileSync(path.join(fitFolder, `${clockless.id}.fit`), readFileSync(path.join(fitFolder, `${run.id}.fit`)));
    const { elapsedS: _clock, ...dynamicsOnly } = made.streams;
    // A day later, a run with the same FIT file whose detail a phone made from other samples: left as it is.
    const other = { ...run.body, id: "481944391810842799", start: Number((run.body as Record<string, unknown>).start) + 86_400 };
    writeFileSync(path.join(fitFolder, `${other.id}.fit`), readFileSync(path.join(fitFolder, `${run.id}.fit`)));
    store.attachRules(null);
    store.seed([
      { collection: "activity", id: run.id, body: run.body as object }, { collection: "activity.detail", id: run.id, body: older },
      { collection: "activity", id: other.id, body: other }, { collection: "activity.detail", id: other.id, body: phoneDetail },
      { collection: "activity", id: clockless.id, body: clockless }, { collection: "activity.detail", id: clockless.id, body: { ...made, streams: dynamicsOnly } },
    ]);
    const ledger = path.join(folder, "activity-merges.json");
    // The first rule's pass was made already.
    writeFileSync(path.join(folder, "activity-dynamics-rule.json"), "1");
    const rules = new ActivityRules(store, { fitFolder, ledger });
    store.attachRules(rules);
    const parse = vi.fn(async (request: { fit: Uint8Array; sport: string }) => detailFromFit(request.fit, request.sport));
    expect(await rules.fillDynamics(parse)).toBe(2);
    expect(store.get("activity.detail", run.id)).toEqual(JSON.parse(JSON.stringify(made)));
    expect(store.get("activity.detail", clockless.id)).toEqual(JSON.parse(JSON.stringify(made)));
    expect(store.get("activity.detail", other.id)).toEqual(phoneDetail);
    // Once: the next launch reads nothing again.
    expect(await new ActivityRules(store, { fitFolder, ledger }).fillDynamics(parse)).toBe(0);
    expect(parse).toHaveBeenCalledTimes(3);
  });

  // CorosLink 239: a file with three records a second gave three samples a second, each mostly empty.
  it("makes one sample of the records sharing a time", () => {
    const made = detailFromFit(splitRunFit(1_276), "run", 170) as { streams: Record<string, (number | null)[]>; route: unknown[]; zones: { seconds: number }[] };
    expect(made.streams.axis).toBe("distance");
    expect(made.streams.x).toHaveLength(600);
    expect(made.streams.x.at(-1)).toBe(3_825);
    for (const key of ["speedMps", "hr", "elevationM", "cadence", "elapsedS"]) expect(made.streams[key].every((v) => v !== null)).toBe(true);
    expect(made.streams.elapsedS.at(-1)).toBe(1_275);
    expect(made.route).toHaveLength(800);
    expect(made.zones.reduce((sum, z) => sum + z.seconds, 0)).toBe(1_275);
  });

  it("makes the charts of a recording stored with gaps again from its FIT file, once, and no other's", async () => {
    const { folder, fitFolder, store } = setup();
    const fit = splitRunFit(1_276);
    // As the old reading left it: every third sample has a heart rate, on the clock.
    const x = Array.from({ length: 600 }, (_, i) => (i * 1_275) / 599);
    const gaps = (value: number) => x.map((_, i) => (i % 3 ? null : value));
    const bad = { laps: phoneDetail.laps, sets: [], streams: { axis: "time", x, hr: gaps(140), speedMps: gaps(3) }, zones: [80, 89, 93, 99].map((p, i) => ({ zone: i + 1, fromBpm: null, toBpm: p === 99 ? 169 : p, seconds: 0 })).concat([{ zone: 5, fromBpm: null, toBpm: 0, seconds: 0 }]) };
    const run = { sport: "run", durationSeconds: 1_276 };
    const details: Record<string, object> = {
      "9101": bad,
      // Another recording's gaps, and a whole one: left as they are.
      "9102": { ...bad, streams: { ...bad.streams, x: x.map((v) => v / 2) } },
      "9103": { ...bad, streams: { axis: "time", x, hr: x.map(() => 140) } },
    };
    store.attachRules(null);
    store.seed(Object.entries(details).flatMap(([id, body], i) => [
      { collection: "activity", id, body: { ...run, id, start: START + i * 86_400 } }, { collection: "activity.detail", id, body }]));
    for (const id of Object.keys(details)) writeFileSync(path.join(fitFolder, `${id}.fit`), fit);
    const kept = JSON.stringify([store.get("activity.detail", "9102"), store.get("activity.detail", "9103")]);
    const ledger = path.join(folder, "activity-merges.json");
    const parse = vi.fn(async (r: { fit: Uint8Array; sport: string; thresholdHR?: number }) => detailFromFit(r.fit, r.sport, r.thresholdHR));
    // A worker that fails leaves the pass for the next launch.
    expect(await new ActivityRules(store, { fitFolder, ledger }).refillSplit(async () => { throw new Error("stopped"); })).toBe(0);
    expect(await new ActivityRules(store, { fitFolder, ledger }).refillSplit(parse)).toBe(1);
    const whole = detailFromFit(fit, "run", 170)!;
    expect(store.get("activity.detail", "9101")).toEqual(JSON.parse(JSON.stringify({ laps: phoneDetail.laps, sets: [], streams: whole.streams, zones: whole.zones })));
    expect(JSON.stringify([store.get("activity.detail", "9102"), store.get("activity.detail", "9103")])).toBe(kept);
    expect(parse).toHaveBeenCalledTimes(2);
    expect(await new ActivityRules(store, { fitFolder, ledger }).refillSplit(parse)).toBe(0);
    expect(parse).toHaveBeenCalledTimes(2);
  });

  it("makes the running-dynamics pass again at the next launch when the FIT worker fails, and skips runs with no FIT file", async () => {
    const { folder, fitFolder, store } = setup();
    const run = { sport: "run", start: 800_000_000, durationSeconds: 600 };
    store.attachRules(null);
    store.seed([
      { collection: "activity", id: "481944391810842700", body: run }, { collection: "activity.detail", id: "481944391810842700", body: phoneDetail },
      { collection: "activity", id: "481944391810842701", body: run }, { collection: "activity.detail", id: "481944391810842701", body: phoneDetail },
    ]);
    // Only the first run has its FIT file here.
    writeFileSync(path.join(fitFolder, "481944391810842700.fit"), new Uint8Array([1, 2, 3]));
    const ledger = path.join(folder, "activity-merges.json");
    const failing = vi.fn(async () => { throw new Error("The FIT worker stopped"); });
    expect(await new ActivityRules(store, { fitFolder, ledger }).fillDynamics(failing)).toBe(0);
    expect(failing).toHaveBeenCalledTimes(1);
    // Not marked done: the next launch tries the run again.
    const nothing = vi.fn(async () => null);
    expect(await new ActivityRules(store, { fitFolder, ledger }).fillDynamics(nothing)).toBe(0);
    expect(nothing).toHaveBeenCalledTimes(1);
    expect(await new ActivityRules(store, { fitFolder, ledger }).fillDynamics(nothing)).toBe(0);
    expect(nothing).toHaveBeenCalledTimes(1);
  });

  // Sets used to be read only when marked active; a set the watch left without a type was dropped, and a workout whose
  // sets all were was remembered as having none. Read under the phone's rule now, those are read again once, and a
  // correction made over the old reading follows each set to its new place.
  it("reads strength sets again once under the newer rule, moving a correction with them", async () => {
    const { folder, fitFolder, store } = setup();
    const le = (value: number, n: number) => Array.from({ length: n }, (_, i) => (value >> (8 * i)) & 0xff);
    const at = 1_100_000_000;
    const fitOf = (sets: { start: number; reps: number; type: number }[]) => {
      // One record, then sets: 254 timestamp, 0 duration ms, 3 reps, 5 type, 6 start, 7 category (28, squat).
      const body = [0x40, 0, 0, ...le(20, 2), 2, 253, 4, 0x86, 3, 1, 0x02, 0x00, ...le(at, 4), 90,
        0x41, 0, 0, ...le(225, 2), 6, 254, 4, 0x86, 0, 4, 0x86, 3, 2, 0x84, 5, 1, 0x00, 6, 4, 0x86, 7, 2, 0x84,
        ...sets.flatMap((s) => [0x01, ...le(at + s.start + 30, 4), ...le(30_000, 4), ...le(s.reps, 2), s.type, ...le(at + s.start, 4), ...le(28, 2)])];
      return Uint8Array.from([14, 0x20, 0, 0, ...le(body.length, 4), ...Buffer.from(".FIT"), 0, 0, ...body, 0, 0]);
    };
    const gym = (id: string, start: number) => ({ id, name: "Strength", sport: "strength", sportCode: 402, start, durationSeconds: 1200 });
    // `typed`: a set with no type (0xff), then an active one; `untyped`: only a set with no type.
    const typed = gym("482000000000000011", START), untyped = gym("482000000000000012", START + 86_400);
    writeFileSync(path.join(fitFolder, `${typed.id}.fit`), fitOf([{ start: 1, reps: 8, type: 0xff }, { start: 100, reps: 10, type: 1 }]));
    writeFileSync(path.join(fitFolder, `${untyped.id}.fit`), fitOf([{ start: 5, reps: 6, type: 0xff }]));
    // As the old rule left them: the typed workout with its active set alone (corrected on this computer: 12 reps, not
    // 10), the untyped one remembered as having no sets.
    const old = { startS: 100, durationS: 30, reps: 10, category: 28 };
    store.attachRules(null);
    store.seed([
      { collection: "activity", id: typed.id, body: typed }, { collection: "activity.detail", id: typed.id, body: { ...phoneDetail, sets: [old] } },
      { collection: "strength.correction", id: typed.id, body: { sets: [{ source: 0, repetitions: 12, exercise: 28 }], count: 1, editedAt: 0 } },
      { collection: "activity", id: untyped.id, body: untyped }, { collection: "activity.detail", id: untyped.id, body: phoneDetail },
    ]);
    writeFileSync(path.join(folder, "activity-no-sets.json"), JSON.stringify([untyped.id]));
    const rules = new ActivityRules(store, { fitFolder, ledger: path.join(folder, "activity-merges.json") });
    store.attachRules(rules);
    const parse = vi.fn(async (request: { fit: Uint8Array; sport: string }) => detailFromFit(request.fit, request.sport));
    expect(await rules.fillSets(parse)).toBe(2);
    expect(store.get("activity.detail", typed.id)?.sets).toEqual([{ startS: 1, durationS: 30, reps: 8, category: 28 }, old]);
    // The 12 reps stay on the set they were typed for, now the second; the set found again comes in as logged.
    expect(store.get("strength.correction", typed.id)).toEqual({ sets: [{ source: 0, repetitions: 8, exercise: 28 }, { source: 1, repetitions: 12, exercise: 28 }], count: 2, editedAt: 0 });
    expect(store.get("activity.detail", untyped.id)?.sets).toEqual([{ startS: 5, durationS: 30, reps: 6, category: 28 }]);
    // Once: the next launch reads nothing again.
    expect(await new ActivityRules(store, { fitFolder, ledger: path.join(folder, "activity-merges.json") }).fillSets(parse)).toBe(0);
    expect(parse).toHaveBeenCalledTimes(2);
  });

  it("moves a correction only when it was made over the old reading", () => {
    const set = (startS: number, reps: number) => ({ startS, durationS: 30, reps, category: 28 });
    const had = [set(100, 10), set(200, 10)], next = [set(1, 8), set(100, 10), set(150, 5), set(200, 10)];
    expect(widens(had, next)).toBe(true);
    expect(widens(next, next)).toBe(false);
    expect(widens([set(99, 10)], next)).toBe(false);
    // A set added by hand after the first stays after it; a fix for no set of the old reading is dropped.
    const mine = { sets: [{ source: 0, repetitions: 11 }, { repetitions: 3 }, { source: 1, repetitions: 9 }, { source: 7, repetitions: 1 }], count: 2, editedAt: 5 };
    expect(remapCorrection(mine, had, next)).toEqual({
      sets: [{ source: 0, repetitions: 8, exercise: 28 }, { source: 1, repetitions: 11 }, { repetitions: 3 }, { source: 2, repetitions: 5, exercise: 28 }, { source: 3, repetitions: 9 }],
      count: 4, editedAt: 5,
    });
    // A phone's, counted under the newer rule already, is left as it is.
    expect(remapCorrection({ ...mine, count: 4 }, had, next)).toBeNull();
  });

  it("cleans up what's already here once, and finds nothing the second time", () => {
    const { store, rules } = setup();
    store.attachRules(null);
    store.seed([{ collection: "activity", id: phone.id, body: phone }, { collection: "activity", id: watch.id, body: watch }, { collection: "activity.detail", id: watch.id, body: watchDetail }]);
    store.attachRules(rules);
    expect(rules.cleanup()).toEqual({ merged: 1, details: 0 });
    const cursor = store.cursor;
    expect(rules.cleanup()).toEqual({ merged: 0, details: 0 });
    expect(store.cursor).toBe(cursor);
    expect(store.get("activity.detail", phone.id)).toMatchObject({ route: watchDetail.route });
  });
});

it("carries watch-only dynamics only when both sample grids match", () => {
  for (const [axis, x, expected] of [["distance", [0, 8012], true], ["time", [0, 8012], false], ["distance", [0, 8000], false]] as const) {
    const { store } = setup();
    try {
      store.write([{ collection: "activity", id: phone.id, body: phone }, { collection: "activity.detail", id: phone.id, body: phoneDetail }]);
      store.write([{ collection: "activity", id: watch.id, body: watch },
        { collection: "activity.detail", id: watch.id, body: { streams: { axis, x, hr: [1, 2], groundContactMs: [204, 211], strideM: [1] } } }]);
      const streams = store.get("activity.detail", phone.id)?.streams;
      expect(streams).toEqual({ ...phoneDetail.streams, ...(expected ? { groundContactMs: [204, 211] } : {}) });
    } finally { store.close(); }
  }
});

it("does not let a delayed FIT repair overwrite the phone's newer recording", async () => {
  const { store, folder, fitFolder } = setup();
  try {
    writeFileSync(path.join(fitFolder, phone.id + ".fit"), "fixture");
    const rules = new ActivityRules(store, { fitFolder, ledger: path.join(folder, "writes.json"),
      parseFit: async () => {
        store.write([{ collection: "activity.detail", id: phone.id, body: phoneDetail }]);
        return watchDetail;
      } });
    store.attachRules(rules);
    store.write([{ collection: "activity", id: phone.id, body: phone }]);
    await rules.whenRepaired();
    expect(store.get("activity.detail", phone.id)).toEqual(phoneDetail);
    expect(readFileSync(path.join(fitFolder, phone.id + ".fit"), "utf8")).toBe("fixture");
  } finally { store.close(); }
});

it("carries a trim to COROS's id, leaving the whole recording under it", () => {
  const { store } = setup();
  const detail = { streams: { axis: "distance", x: [0, 4000, 8000], speedMps: [3, 3, 3] } };
  const trim = { axis: "distance", from: 0.25, to: 1 };
  store.write([{ collection: "activity", id: watch.id, body: watch }, { collection: "activity.detail", id: watch.id, body: detail }]);
  store.write([{ collection: "activity.trim", id: watch.id, body: trim }]);
  store.write([{ collection: "activity", id: phone.id, body: phone }, { collection: "activity.detail", id: phone.id, body: phoneDetail }]);
  expect(store.get("activity", watch.id)).toBeUndefined();
  expect(store.get("activity.trim", watch.id)).toBeUndefined();
  expect(store.get("activity.trim", phone.id)).toEqual(trim);
  expect(store.get("activity", phone.id)).toMatchObject({ distanceMeters: 8012, durationSeconds: 2400 });
  expect(store.get("activity.detail", phone.id)!.streams).toEqual(phoneDetail.streams);
  // In a backup like every other item, so a restore elsewhere has the recording and its trim.
  expect(store.items().map((i) => i.collection)).toEqual(["activity", "activity.detail", "activity.trim"]);
  store.close();
});
