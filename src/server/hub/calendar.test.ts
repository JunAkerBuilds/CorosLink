// The calendar against a fake COROS in memory (ported from CorosKit's HubMoveTests.swift and the schedule
// tests in TrainingHubWorkoutTests.swift). No request leaves the test.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { HubWorkout } from "@/data/hub";
import { CATALOG_KEPT_MS, copyScheduled, exercises, forgetExerciseCatalogs, library, libraryProgram, moveDone, moveScheduled, moveStep, newMove, parseSchedule, resetForCreate, schedule, scheduled, scheduledOne, toPlanned, toSaved, update, updateInLibrary, remove, dayCode, dayOfCode } from "./calendar";
import { TrainingHub, type HubSession } from "./client";
import { HubExpired, HubMoveFailed } from "./errors";
import type { Json, JsonObject } from "./json";
import { buildProgram } from "./workout";

const session: HubSession = { accessToken: "t", userId: "u", regionId: "0", baseURL: "https://teamapi.coros.com" };
const monday = "2026-11-23", friday = "2026-11-27";

/** A COROS calendar in memory: schedule/query, schedule/update and program/calculate, as Training Hub answers them. */
class FakeCalendar {
  entries: { id: number; day: string; program: JsonObject }[] = [];
  maxId = 0;
  failRemovals = 0;
  loseAddAnswers = 0;
  expire = false;
  posts: { path: string; body: JsonObject }[] = [];
  gets: string[] = [];
  /** The `/training/exercise/query` answer; "fail" answers 500. */
  catalog: Json | "fail" = [];

  add(id: number, name: string, day: string, program: JsonObject = { exercises: [], sportType: 1 }) {
    this.entries.push({ id, day, program: { ...program, idInPlan: String(id), name } });
    this.maxId = Math.max(this.maxId, id);
  }
  names(day: string) { return this.entries.filter((entry) => entry.day === day).map((entry) => String(entry.program.name)).sort(); }

  hub(): TrainingHub {
    return new TrainingHub(async (input, init) => {
      const url = new URL(String(input));
      if (url.host !== "teamapi.coros.com") throw new Error("unexpected host " + url.host);
      let status = 200;
      let data: Json = null;
      const body = init?.body ? JSON.parse(String(init.body)) as JsonObject : {};
      if (init?.method === "POST") this.posts.push({ path: url.pathname, body });
      else this.gets.push(url.pathname);
      if (this.expire) return Response.json({ result: "1019", message: "Login expired" });
      if (url.pathname === "/training/schedule/query") {
        const first = url.searchParams.get("startDate")!, last = url.searchParams.get("endDate")!;
        const found = this.entries.filter((entry) => entry.day >= first && entry.day <= last);
        data = {
          maxIdInPlan: this.maxId,
          entities: found.map((entry) => ({ idInPlan: String(entry.id), happenDay: entry.day, planId: "p", planProgramId: String(entry.id) })),
          programs: found.map((entry) => entry.program),
        };
      } else if (url.pathname === "/training/schedule/update") {
        const version = (body.versionObjects as JsonObject[])[0];
        if (version.status === 3) {
          if (this.failRemovals > 0) { this.failRemovals -= 1; status = 500; }
          else this.entries = this.entries.filter((entry) => String(entry.id) !== String(version.id));
        } else if (version.status === 2) {
          const entry = this.entries.find((candidate) => String(candidate.id) === String(version.id))!;
          entry.program = (body.programs as JsonObject[])[0];
        } else {
          const entity = (body.entities as JsonObject[])[0], program = (body.programs as JsonObject[])[0];
          const id = Number(entity.idInPlan);
          this.entries.push({ id, day: String(entity.happenDay), program });
          this.maxId = Math.max(this.maxId, id);
          if (this.loseAddAnswers > 0) { this.loseAddAnswers -= 1; status = 500; }
        }
      } else if (url.pathname === "/training/exercise/query") {
        if (this.catalog === "fail") status = 500;
        else data = this.catalog;
      } else if (url.pathname === "/training/program/calculate") {
        data = { planDistance: 480000, planDuration: 1440, planTrainingLoad: 61, exerciseBarChart: [{ height: 1 }] };
      } else if (url.pathname === "/training/program/query") {
        data = [{ id: "501", name: "Tempo 5 km", sportType: 1, distance: 500000, duration: 1500 }, { name: "no id" }];
      } else if (url.pathname === "/training/program/detail") {
        const id = url.searchParams.get("id");
        data = id === "501" ? { ...buildProgram(tempo), id: "501" } : id === "503" ? zoned() : { id: "502", name: "Bare", sportType: 1, exercises: [] };
      }
      return new Response(JSON.stringify({ result: "0000", data }), { status });
    });
  }
}

const tempo: HubWorkout = { name: "Tempo 5 km", sport: "run", description: "", blocks: [
  { repeats: null, steps: [{ kind: "training", target: "distance", meters: 5000, intensity: { kind: "pace", low: 255, high: 265 } }] }] };

/** A saved workout as Training Hub makes one: its step asks for a running power zone, which this editor can't show. */
function zoned(): JsonObject {
  const program: JsonObject = { ...buildProgram({ ...tempo, name: "Zone 3 run", blocks: [
    { repeats: null, steps: [{ kind: "training", target: "time", seconds: 1800, intensity: { kind: "power", low: 230, high: 250 } }] },
    { repeats: null, steps: [{ kind: "cooldown", target: "time", seconds: 300, intensity: { kind: "none" } }] }] }), id: "503" };
  const rows = program.exercises as JsonObject[];
  Object.assign(rows[0], { id: "426109589008859136", programId: "503", intensityCustom: 3, intensityPercent: 91_000, intensityPercentExtend: 100_000 });
  return program;
}

function calendar(): FakeCalendar {
  const fake = new FakeCalendar();
  fake.add(7, "Tempo", "20261123", buildProgram(tempo));
  fake.add(8, "Long run", "20261127", buildProgram({ ...tempo, name: "Long run" }));
  return fake;
}

// The exercise catalog is kept between requests: each test starts without one.
beforeEach(() => forgetExerciseCatalogs());

describe("reading the schedule", () => {
  it("parses entries and skips removed ones", () => {
    const entries = parseSchedule({ maxIdInPlan: 7, entities: [
      { happenDay: "20261118", idInPlan: "7", planId: "300", planProgramId: "7", sortNoInSchedule: 1 },
      { happenDay: "20261118", idInPlan: "6", planId: "300", planProgramId: "6", status: 3 }],
    programs: [{ idInPlan: "6", name: "Gone", sportType: 1 }, { idInPlan: "7", name: "Tempo", sportType: 1 }] });
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ name: "Tempo", planId: "300", day: "2026-11-18", sportCode: 1 });
    expect(dayCode("2026-01-05")).toBe("20260105");
    expect(dayOfCode("2026115")).toBeNull();
  });

  it("orders by day, then by COROS's order within the day, and takes numeric IDs", () => {
    const entries = parseSchedule({ entities: [
      { happenDay: 20261119, idInPlan: 3, sortNoInSchedule: 1 },
      { happenDay: "20261118", idInPlan: 2, sortNoInSchedule: 2 },
      { happenDay: "20261118", idInPlan: 1, sortNoInSchedule: 1 }],
    programs: [{ idInPlan: 1, name: "A" }, { idInPlan: 2, name: "B" }, { idInPlan: 3, name: "C" }] });
    expect(entries.map((entry) => entry.name)).toEqual(["A", "B", "C"]);
    expect(entries.map((entry) => entry.idInPlan)).toEqual(["1", "2", "3"]);
  });

  it("gives the browser a plain planned workout, without COROS's rows", () => {
    const program = { ...buildProgram(tempo), idInPlan: "7" };
    const [entry] = parseSchedule({ entities: [{ happenDay: "20261118", idInPlan: "7", planId: "300", planProgramId: "9" }], programs: [program] });
    const planned = toPlanned(entry);
    expect(planned).toMatchObject({ day: "2026-11-18", idInPlan: "7", planId: "300", planProgramId: "9", name: "Tempo 5 km", sport: "run", sportCode: 1 });
    expect(planned.totals).toEqual({ seconds: 0, meters: 5000, sets: 0 });
    expect(planned.workout?.blocks[0].steps[0]).toMatchObject({ id: "1", target: "distance", meters: 5000, intensity: { kind: "pace", low: 255, high: 265 } });
    expect(JSON.stringify(planned)).not.toContain("intensityType");
    // A sport this app can't write still lists, to be moved or removed.
    const [other] = parseSchedule({ entities: [{ happenDay: "20261118", idInPlan: "8" }], programs: [{ idInPlan: "8", name: "Yoga", sportType: 77 }] });
    expect(toPlanned(other)).toMatchObject({ name: "Yoga", sport: null, sportCode: 77, workout: null, totals: null, load: null });
    // A program COROS listed without steps is not offered as an empty, editable workout.
    const [bare] = parseSchedule({ entities: [{ happenDay: "20261118", idInPlan: "9" }], programs: [{ idInPlan: "9", name: "Empty", sportType: 1, exercises: [] }] });
    expect(toPlanned(bare)).toMatchObject({ name: "Empty", sport: "run", workout: null });
  });

  it("takes COROS's own distance (centimetres), time and load for a scheduled program over the steps' sums", () => {
    // 2 km warm-up by distance, 20 min by time: the steps alone know 2 km and 20:00, COROS knows the whole thing.
    const program = { ...buildProgram(tempo), idInPlan: "7", distance: 650_000, duration: 2_460, trainingLoad: 71.6 };
    const [entry] = parseSchedule({ entities: [{ happenDay: "20261118", idInPlan: "7" }], programs: [program] });
    expect(toPlanned(entry)).toMatchObject({ totals: { seconds: 2460, meters: 6500, sets: 0 }, load: 72 });
    // A program this app can't read still brings COROS's numbers, for the week totals.
    const [yoga] = parseSchedule({ entities: [{ happenDay: "20261118", idInPlan: "8" }], programs: [{ idInPlan: "8", name: "Yoga", sportType: 77, duration: 3600, trainingLoad: 30, sets: 1 }] });
    expect(toPlanned(yoga)).toMatchObject({ workout: null, totals: { seconds: 3600, meters: 0, sets: 0 }, load: 30 });
    // Zero, negative and junk numbers are no numbers.
    const [blank] = parseSchedule({ entities: [{ happenDay: "20261118", idInPlan: "9" }], programs: [{ idInPlan: "9", name: "?", sportType: 77, distance: -5, duration: "x", trainingLoad: 0 }] });
    expect(toPlanned(blank)).toMatchObject({ totals: null, load: null });
  });

  it("names COROS's own workouts on the calendar and in the library as COROS's apps do, not by their codes", () => {
    const program = { ...buildProgram(tempo), idInPlan: "7", name: "W30041", overview: "W30181" };
    const [entry] = parseSchedule({ entities: [{ happenDay: "20261118", idInPlan: "7" }], programs: [program] });
    expect(entry.name).toBe("5K Pace Intervals (Intermediate)");
    expect(toPlanned(entry).workout?.description).toMatch(/^This workout will help focus on your VO2 Max/);
    expect(toSaved({ id: "9", name: "W30140", sportType: 4 })?.name).toBe("Upper Body (Dumbbells)");
  });

  it("asks COROS for the range as YYYYMMDD", async () => {
    const fake = calendar();
    const found = await scheduled(fake.hub(), session, monday, friday);
    expect(found.workouts.map((entry) => entry.name)).toEqual(["Tempo", "Long run"]);
    expect(found.maxIdInPlan).toBe(8);
    await expect(scheduledOne(fake.hub(), session, "2026-11-24", "7", "Tempo")).rejects.toThrow("COROS has no workout on that day any more");
  });
});

describe("changing the schedule", () => {
  it("renumbers a program for a new entry", () => {
    const reset = resetForCreate(buildProgram({ ...tempo, blocks: [
      { repeats: null, steps: [{ kind: "warmup", target: "time", seconds: 900, intensity: { kind: "none" } }] },
      { repeats: 6, steps: [{ kind: "training", target: "distance", meters: 800, intensity: { kind: "none" } }, { kind: "rest", target: "time", seconds: 90, intensity: { kind: "none" } }] },
      { repeats: null, steps: [{ kind: "cooldown", target: "open", intensity: { kind: "none" } }] }] }));
    const exercises = reset.exercises as JsonObject[];
    expect(exercises.map((row) => row.id)).toEqual(["1", "2", "3", "4", "5"]);
    expect(exercises[2].groupId).toBe("2");
    expect(reset.id).toBe("0");
  });

  it("sends a strength workout's exercises with the catalog's muscles, read once and only for one", async () => {
    const fake = calendar();
    fake.catalog = [{ id: "426109589008859999", name: "T1301", nameText: "Back Squat", part: [3], muscle: [7, 9], muscleRelevance: [1, 2], equipment: [2] }];
    const squat = { kind: "training", target: "reps", count: 8, intensity: { kind: "weight", low: 60 }, exercise: { id: "426109589008859999", name: "Back Squat" }, sets: 3 } as const;
    const legs: HubWorkout = { name: "Legs", sport: "strength", description: "", blocks: [{ repeats: null, steps: [squat] }, { repeats: null, steps: [squat] }] };
    await schedule(fake.hub(), session, legs, friday, {});
    const sent = (fake.posts[fake.posts.length - 1].body.programs as JsonObject[])[0];
    expect((sent.exercises as JsonObject[]).map((row) => row.muscle)).toEqual([[7, 9], [7, 9]]);
    expect(fake.gets.filter((path) => path === "/training/exercise/query")).toHaveLength(1);
    await schedule(fake.hub(), session, tempo, friday, {});
    expect(fake.gets.filter((path) => path === "/training/exercise/query")).toHaveLength(1);
  });

  it("still saves when the catalog can't be read, without the muscles", async () => {
    const fake = calendar();
    fake.catalog = "fail";
    const legs: HubWorkout = { name: "Legs", sport: "strength", description: "", blocks: [{ repeats: null, steps: [
      { kind: "training", target: "reps", count: 8, intensity: { kind: "none" }, exercise: { id: "426109589008859999", name: "Back Squat" }, sets: 3 }] }] };
    await schedule(fake.hub(), session, legs, friday, {});
    const sent = ((fake.posts[fake.posts.length - 1].body.programs as JsonObject[])[0].exercises as JsonObject[])[0];
    expect(sent).toMatchObject({ originId: "426109589008859999", part: [0], equipment: [1] });
    expect(sent).not.toHaveProperty("muscle");
  });

  it("adds a new workout with COROS's totals and the next idInPlan", async () => {
    const fake = calendar();
    const id = await schedule(fake.hub(), session, tempo, friday, {});
    expect(id).toBe("9");
    expect(fake.names("20261127")).toEqual(["Long run", "Tempo 5 km"]);
    const sent = fake.posts[fake.posts.length - 1];
    expect(sent.path).toBe("/training/schedule/update");
    expect(sent.body.versionObjects).toEqual([{ id: 9, status: 1 }]);
    expect(sent.body.pbVersion).toBe(2);
    expect((sent.body.entities as JsonObject[])[0]).toMatchObject({ happenDay: "20261127", idInPlan: 9, sortNoInSchedule: 2, exerciseBarChart: [{ height: 1 }] });
    expect((sent.body.programs as JsonObject[])[0]).toMatchObject({ idInPlan: 9, id: "0", distance: 480000, duration: 1440, trainingLoad: 61 });
  });

  it("plans a copy of a saved workout with what the editor can't show, as COROS has it", async () => {
    const fake = calendar();
    const hub = fake.hub();
    const saved = (await libraryProgram(hub, session, "503")).workout!;
    expect(saved.blocks[0].steps[0]).toMatchObject({ id: "426109589008859136", intensity: { kind: "kept" } });
    // The athlete may have changed the copy first.
    saved.blocks[0].steps[0].seconds = 2400;
    saved.blocks.push({ repeats: null, steps: [{ kind: "rest", target: "time", seconds: 60, intensity: { kind: "none" } }] });
    const id = await schedule(hub, session, saved, friday, {}, "503");
    const sent = fake.posts[fake.posts.length - 1].body;
    expect(sent.versionObjects).toEqual([{ id: Number(id), status: 1 }]);
    const program = (sent.programs as JsonObject[])[0];
    expect(program).toMatchObject({ id: "0", name: "Zone 3 run" });
    const rows = program.exercises as JsonObject[];
    expect(rows.map((row) => row.id)).toEqual(["1", "2", "3"]);
    expect(rows[0]).toMatchObject({ programId: "0", targetValue: 2400, intensityType: 6, intensityCustom: 3, intensityPercent: 91_000 });
    // Sent without saying what it copies, the zone has nothing to come from and falls back to a valid "none" intensity.
    await schedule(hub, session, saved, friday, {});
    const bare = ((fake.posts[fake.posts.length - 1].body.programs as JsonObject[])[0].exercises as JsonObject[])[0];
    expect(bare).toMatchObject({ intensityType: 0, intensityCustom: 0 });
  });

  it("copies a planned workout to another day as COROS has it", async () => {
    const fake = new FakeCalendar();
    fake.add(7, "Zone 3 run", "20261123", { ...zoned(), id: "880", planId: "p" });
    const hub = fake.hub();
    const id = await copyScheduled(hub, session, { day: monday, idInPlan: "7", name: "Zone 3 run" }, friday);
    expect(id).toBe("8");
    expect(fake.names("20261123")).toEqual(["Zone 3 run"]);
    expect(fake.names("20261127")).toEqual(["Zone 3 run"]);
    const sent = fake.posts[fake.posts.length - 1].body;
    expect(sent.versionObjects).toEqual([{ id: 8, status: 1 }]);
    const program = (sent.programs as JsonObject[])[0];
    expect(program).toMatchObject({ id: "0", idInPlan: 8, distance: 480000 });
    expect(program).not.toHaveProperty("planId");
    expect(program).not.toHaveProperty("planProgramId");
    const rows = program.exercises as JsonObject[];
    expect(rows.map((row) => row.id)).toEqual(["1", "2"]);
    expect(rows[0]).toMatchObject({ programId: "0", intensityType: 6, intensityCustom: 3, intensityPercent: 91_000 });
    // A workout COROS lists without steps can't be copied from here, whether the list is missing or empty.
    fake.add(9, "Bare", "20261123", { sportType: 1 });
    fake.add(11, "Empty", "20261123", { sportType: 1, exercises: [] });
    await expect(copyScheduled(hub, session, { day: monday, idInPlan: "9", name: "Bare" }, friday)).rejects.toThrow("COROS gave no steps for Bare");
    await expect(copyScheduled(hub, session, { day: monday, idInPlan: "11", name: "Empty" }, friday)).rejects.toThrow("COROS gave no steps for Empty");
  });

  it("edits a planned workout in place, on the program COROS has now", async () => {
    const fake = new FakeCalendar();
    fake.add(7, "Tempo 5 km", "20261123", { ...buildProgram(tempo), id: "880", planId: "p" });
    const hub = fake.hub();
    const planned = toPlanned((await scheduled(hub, session, monday, monday)).workouts[0]);
    const edited = JSON.parse(JSON.stringify(planned.workout)) as HubWorkout;
    edited.name = "Tempo 6 km";
    edited.blocks[0].steps[0].meters = 6000;
    await update(hub, session, planned, edited, {});
    const sent = fake.posts[fake.posts.length - 1].body;
    expect(sent.versionObjects).toEqual([{ id: "7", status: 2, planProgramId: "7", planId: "p" }]);
    expect((sent.entities as JsonObject[])[0]).toMatchObject({ idInPlan: "7", happenDay: "20261123" });
    const program = (sent.programs as JsonObject[])[0];
    expect(program).toMatchObject({ id: "880", name: "Tempo 6 km", idInPlan: "7" });
    expect((program.exercises as JsonObject[])[0]).toMatchObject({ id: 1, targetValue: 600_000 });
    expect(fake.names("20261123")).toEqual(["Tempo 6 km"]);
  });

  it("removes a planned workout", async () => {
    const fake = calendar();
    const hub = fake.hub();
    await remove(hub, session, await scheduledOne(hub, session, monday, "7", "Tempo"));
    expect(fake.names("20261123")).toEqual([]);
    expect(fake.posts[0].body.versionObjects).toEqual([{ id: "7", planProgramId: "7", planId: "p", status: 3 }]);
  });
});

describe("moving a planned workout", () => {
  it("copies, then removes", async () => {
    const fake = calendar();
    const move = await moveScheduled(fake.hub(), session, newMove(monday, friday, "Tempo", null));
    expect(fake.names("20261123")).toEqual([]);
    expect(fake.names("20261127")).toEqual(["Long run", "Tempo"]);
    expect(move.newIdInPlan).toBe("9");
    expect(moveDone(move)).toBe(true);
  });

  it("only removes on a retry after a failed removal", async () => {
    const fake = calendar();
    fake.failRemovals = 1;
    const failure = await moveScheduled(fake.hub(), session, newMove(monday, friday, "Tempo", "7")).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(HubMoveFailed);
    const progress = (failure as HubMoveFailed).move;
    expect(progress).toMatchObject({ newIdInPlan: "9", removed: false });
    expect(fake.names("20261127")).toEqual(["Long run", "Tempo"]);
    await moveScheduled(fake.hub(), session, progress);
    expect(fake.names("20261123")).toEqual([]);
    expect(fake.names("20261127")).toEqual(["Long run", "Tempo"]);
  });

  it("copies again when the copy was taken off before the retry, instead of leaving it on neither day", async () => {
    const fake = calendar();
    fake.failRemovals = 1;
    const failure = await moveScheduled(fake.hub(), session, newMove(monday, friday, "Tempo", "7")).catch((error: unknown) => error);
    fake.entries = fake.entries.filter((entry) => String(entry.id) !== "9");
    await moveScheduled(fake.hub(), session, (failure as HubMoveFailed).move);
    expect(fake.names("20261123")).toEqual([]);
    expect(fake.names("20261127")).toEqual(["Long run", "Tempo"]);
  });

  it("recognises a copy whose answer was lost", async () => {
    const fake = calendar();
    fake.loseAddAnswers = 1;
    const failure = await moveScheduled(fake.hub(), session, newMove(monday, friday, "Tempo", null)).catch((error: unknown) => error);
    const progress = (failure as HubMoveFailed).move;
    expect(progress.newIdInPlan).toBeNull();
    expect(progress.targetBefore).toEqual(["8"]);
    const move = await moveScheduled(fake.hub(), session, progress);
    expect(fake.names("20261127")).toEqual(["Long run", "Tempo"]);
    expect(fake.names("20261123")).toEqual([]);
    expect(move.newIdInPlan).toBe("9");
  });

  it("writes to COROS at most once a step", async () => {
    const fake = calendar();
    const hub = fake.hub();
    let move = newMove(monday, friday, "Tempo", "7");
    const writes: number[] = [];
    while (!moveDone(move)) {
      const before = fake.posts.length;
      move = await moveStep(hub, session, move);
      writes.push(fake.posts.length - before);
    }
    expect(writes).toEqual([0, 1, 1]);
  });

  it("does nothing for the same day, and can't move a workout COROS gave no steps for", async () => {
    const fake = calendar();
    expect(await moveScheduled(fake.hub(), session, newMove(monday, monday, "Tempo", "7"))).toMatchObject({ newIdInPlan: "7", removed: true });
    expect(fake.posts).toHaveLength(0);
    fake.add(10, "Bare", "20261123", { sportType: 1 });
    delete fake.entries[2].program.exercises;
    await expect(moveScheduled(fake.hub(), session, newMove(monday, friday, "Bare", "10"))).rejects.toThrow("COROS gave no steps for Bare");
    fake.add(11, "Empty", "20261123", { sportType: 1, exercises: [] });
    await expect(moveScheduled(fake.hub(), session, newMove(monday, friday, "Empty", "11"))).rejects.toThrow("COROS gave no steps for Empty");
  });

  it("carries an ended session out of a move", async () => {
    const fake = calendar();
    fake.expire = true;
    const failure = await moveScheduled(fake.hub(), session, newMove(monday, friday, "Tempo", "7")).catch((error: unknown) => error);
    expect((failure as HubMoveFailed).cause).toBeInstanceOf(HubExpired);
  });
});

describe("the saved-workout library", () => {
  it("lists summaries, with COROS's totals when the steps aren't listed", async () => {
    const saved = await library(new FakeCalendar().hub(), session);
    expect(saved).toEqual([{ id: "501", name: "Tempo 5 km", sportCode: 1, sport: "run", hasSteps: false, workout: null, totals: { seconds: 1500, meters: 5000, sets: 0 } }]);
  });

  it("reads one with its steps", async () => {
    const hub = new FakeCalendar().hub();
    const saved = await libraryProgram(hub, session, "501");
    expect(saved).toMatchObject({ id: "501", hasSteps: true, totals: { seconds: 0, meters: 5000, sets: 0 } });
    expect(saved.workout?.blocks[0].steps[0].meters).toBe(5000);
    await expect(libraryProgram(hub, session, "502")).rejects.toThrow("COROS gave no steps for that saved workout.");
    expect(toSaved({ name: "x" })).toBeNull();
  });

  it("edits a saved workout in place, on the program COROS has now", async () => {
    const fake = new FakeCalendar();
    const hub = fake.hub();
    const edited = JSON.parse(JSON.stringify((await libraryProgram(hub, session, "501")).workout)) as HubWorkout;
    edited.name = "Tempo 6 km";
    edited.blocks[0].steps[0].meters = 6000;
    await updateInLibrary(hub, session, "501", edited, {});
    // The totals are worked out by COROS, then the whole program goes back under its own id.
    expect(fake.posts.map((post) => post.path)).toEqual(["/training/program/calculate", "/training/program/update"]);
    const program = fake.posts[1].body;
    expect(program).toMatchObject({ id: "501", name: "Tempo 6 km", sportType: 1, distance: 480000, duration: 1440, trainingLoad: 61 });
    expect((program.exercises as JsonObject[])[0]).toMatchObject({ id: 1, targetValue: 600_000 });
  });

  it("gives a saved workout's new steps ids after the ones COROS has", async () => {
    const fake = new FakeCalendar();
    const hub = fake.hub();
    const edited = JSON.parse(JSON.stringify((await libraryProgram(hub, session, "501")).workout)) as HubWorkout;
    edited.blocks.push({ repeats: null, steps: [{ kind: "cooldown", target: "distance", meters: 1000, intensity: { kind: "none" } }] });
    await updateInLibrary(hub, session, "501", edited, {});
    const rows = fake.posts[1].body.exercises as JsonObject[];
    expect(rows.map((row) => row.id)).toEqual([1, 2]);
    expect(rows[1]).toMatchObject({ targetValue: 100_000 });
  });

  it("writes nothing when the saved workout has no steps to read, or the sport changed", async () => {
    const fake = new FakeCalendar();
    const hub = fake.hub();
    await expect(updateInLibrary(hub, session, "502", tempo, {})).rejects.toThrow("COROS gave no steps for that saved workout.");
    await expect(updateInLibrary(hub, session, "501", { ...tempo, sport: "bike" }, {})).rejects.toThrow("A saved workout keeps its sport.");
    expect(fake.posts).toEqual([]);
  });
});

// Must not regress (CorosLink replacement checklist): "exercise catalog cached 5 min".
describe("the exercise catalog, kept five minutes", () => {
  const SQUAT = "426109589008859999";
  const legs: HubWorkout = { name: "Legs", sport: "strength", description: "", blocks: [{ repeats: null, steps: [
    { kind: "training", target: "reps", count: 8, intensity: { kind: "weight", low: 60 }, exercise: { id: SQUAT, name: "Back Squat" }, sets: 3 }] }] };
  const reads = (fake: FakeCalendar) => fake.gets.filter((path) => path === "/training/exercise/query").length;
  const lastMuscles = (fake: FakeCalendar) => (((fake.posts[fake.posts.length - 1].body.programs as JsonObject[])[0].exercises as JsonObject[])[0]).muscle;
  const withSquat = () => {
    const fake = calendar();
    fake.catalog = [{ id: SQUAT, name: "T1301", nameText: "Back Squat", part: [3], muscle: [7, 9], muscleRelevance: [1, 2], equipment: [2] }];
    return fake;
  };

  beforeEach(() => vi.useFakeTimers({ toFake: ["Date"], now: Date.UTC(2026, 11, 17, 9) }));
  afterEach(() => vi.useRealTimers());

  it("is read once for a plan's saves and the exercise picker, and again after five minutes", async () => {
    const fake = withSquat(), hub = fake.hub();
    await schedule(hub, session, legs, friday, {});
    await schedule(hub, session, legs, monday, {});
    expect((await exercises(hub, session, "strength")).map((exercise) => exercise.id)).toEqual([SQUAT]);
    expect(reads(fake)).toBe(1);
    // Coach makes a hub of its own for each request: the catalog is kept for the account, not the hub.
    const coach = withSquat();
    await schedule(coach.hub(), session, legs, friday, {});
    expect(reads(coach)).toBe(0);
    expect(lastMuscles(coach)).toEqual([7, 9]);
    vi.setSystemTime(Date.now() + CATALOG_KEPT_MS - 1);
    await schedule(hub, session, legs, friday, {});
    expect(reads(fake)).toBe(1);
    vi.setSystemTime(Date.now() + 1);
    await schedule(hub, session, legs, friday, {});
    expect(reads(fake)).toBe(2);
    expect(lastMuscles(fake)).toEqual([7, 9]);
  });

  it("doesn't keep a read that failed", async () => {
    const fake = withSquat(), hub = fake.hub();
    fake.catalog = "fail";
    await schedule(hub, session, legs, friday, {});
    expect(lastMuscles(fake)).toBeUndefined();
    fake.catalog = [{ id: SQUAT, name: "T1301", nameText: "Back Squat", muscle: [7, 9] }];
    await schedule(hub, session, legs, friday, {});
    expect(lastMuscles(fake)).toEqual([7, 9]);
    expect(reads(fake)).toBe(2);
  });

  it("keeps each account's apart, and forgets them at sign-out", async () => {
    const fake = withSquat(), hub = fake.hub();
    await exercises(hub, session, "strength");
    await exercises(hub, { ...session, userId: "other" }, "strength");
    await exercises(hub, session, "strength");
    expect(reads(fake)).toBe(2);
    forgetExerciseCatalogs();
    await exercises(hub, session, "strength");
    expect(reads(fake)).toBe(3);
  });
});
