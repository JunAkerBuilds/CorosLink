// Ported from CorosKit's TrainingHubWorkoutTests.swift: the same workouts, the same expected COROS programs.
import { describe, expect, it } from "vitest";
import type { HubWorkout } from "@/data/hub";
import { HubProblem } from "./errors";
import type { Json, JsonObject } from "./json";
import { hubTotals, hubWorkoutProblem } from "./rules";
import { attachSources, buildProgram, corosWorkoutText, readCatalog, readCatalogAnatomy, readProgram, toWeb } from "./workout";

const intervals: HubWorkout = {
  name: "6 × 800 m", sport: "run", description: "Track session", blocks: [
    { repeats: null, steps: [{ kind: "warmup", target: "time", seconds: 900, intensity: { kind: "heartRate", low: 120, high: 140 } }] },
    { repeats: 6, steps: [
      { kind: "training", target: "distance", meters: 800, intensity: { kind: "pace", low: 225, high: 235 } },
      { kind: "rest", target: "time", seconds: 90, intensity: { kind: "none" } },
    ] },
    { repeats: null, steps: [{ kind: "cooldown", target: "open", intensity: { kind: "none" } }] },
  ],
};
const rows = (program: JsonObject) => program.exercises as JsonObject[];
/** What the browser would hold and send back after reading `program`. */
const roundTrip = (program: JsonObject): HubWorkout => JSON.parse(JSON.stringify(toWeb(readProgram(program)!))) as HubWorkout;

describe("writing a COROS program", () => {
  it("matches CorosLink's builder", () => {
    const program = buildProgram(intervals);
    expect(program).toMatchObject({ name: "6 × 800 m", sportType: 1, pbVersion: 2, targetType: 5, targetValue: 480_000, estimatedTime: 900 + 6 * 90 });
    const exercises = rows(program);
    expect(exercises).toHaveLength(5);
    // Warm-up, group, its two steps, cool-down; sort numbers as buildWorkoutPayload spaces them.
    expect(exercises.map((row) => row.sortNo)).toEqual([16_777_216, 33_554_432, 33_554_432 + 65_536, 33_554_432 + 131_072, 50_331_648]);
    expect(exercises[1]).toMatchObject({ isGroup: true, sets: 6 });
    expect(exercises[2]).toMatchObject({ groupId: "2", intensityType: 3, intensityValue: 225_000, intensityMultiplier: 1000, targetDisplayUnit: 2 });
    expect(exercises[3].exerciseType).toBe(4);   // Training Hub's rest
    expect(exercises[4]).toMatchObject({ exerciseType: 3, targetType: 1 });
    expect(exercises[0].hrType).toBe(2);
  });

  it("reads back what it writes", () => {
    const read = toWeb(readProgram(buildProgram(intervals))!);
    expect(read.name).toBe("6 × 800 m");
    expect(read.description).toBe("Track session");
    expect(read.blocks.map((block) => block.repeats)).toEqual([null, 6, null]);
    expect(read.blocks[1].steps.map((step) => step.kind)).toEqual(["training", "rest"]);
    expect(read.blocks[1].steps[0].meters).toBe(800);
    expect(read.blocks[1].steps[0].intensity).toEqual({ kind: "pace", low: 225, high: 235 });
    expect(read.blocks[0].steps[0].intensity).toEqual({ kind: "heartRate", low: 120, high: 140 });
    expect(read.blocks[2].steps[0].target).toBe("open");
    expect(hubTotals(read)).toEqual({ seconds: 900 + 6 * 90, meters: 4800, sets: 0 });
    // COROS's rows never reach the browser; each step and repeat keeps its row's ID instead.
    expect(JSON.stringify(read)).not.toContain("sortNo");
    expect(read.blocks.map((block) => block.id)).toEqual([undefined, "2", undefined]);
    expect(read.blocks.flatMap((block) => block.steps.map((step) => step.id))).toEqual(["1", "3", "4", "5"]);
  });

  it("keeps COROS's fields and unknown targets through an edit made in the browser", () => {
    const source = buildProgram(intervals);
    source.id = "4711";
    source.planId = "99";
    // A zone target (heart rate as % of max) the editor can't show.
    Object.assign(rows(source)[0], { isIntensityPercent: true, intensityCustom: 3, originId: "426109589008859136" });

    const workout = roundTrip(source);
    expect(workout.blocks[0].steps[0].intensity.kind).toBe("kept");
    workout.name = "5 × 800 m";
    workout.blocks[1].repeats = 5;
    workout.blocks.push({ repeats: null, steps: [{ kind: "training", target: "distance", meters: 2000, intensity: { kind: "none" } }] });
    const edited = buildProgram(attachSources(workout, source), source);
    expect(edited).toMatchObject({ id: "4711", planId: "99", name: "5 × 800 m" });
    const out = rows(edited);
    expect(out[0]).toMatchObject({ intensityCustom: 3, isIntensityPercent: true, originId: "426109589008859136" });
    expect(out[1].sets).toBe(5);
    expect(new Set(out.map((row) => row.id)).size).toBe(out.length);
    expect(out[out.length - 1].targetValue).toBe(200_000);
    // The source program itself is left as COROS sent it.
    expect(source.name).toBe("6 × 800 m");
    expect(rows(source)).toHaveLength(5);
  });

  it("says what stops COROS taking a workout", () => {
    expect(hubWorkoutProblem({ ...intervals, name: "", blocks: [] })).toBe("Give the workout a name.");
    expect(hubWorkoutProblem({ ...intervals, name: "x", blocks: [] })).toBe("Add at least one step.");
    const swimPace: HubWorkout = { name: "x", sport: "swim", description: "", blocks: [
      { repeats: null, steps: [{ kind: "training", target: "distance", meters: 100, intensity: { kind: "pace", low: 100, high: 110 } }] }] };
    expect(hubWorkoutProblem(swimPace)).toBe("That target isn't available for this step.");
    expect(hubWorkoutProblem(intervals)).toBeNull();
    expect(() => buildProgram(swimPace)).toThrow(HubProblem);
    expect(hubWorkoutProblem({ ...intervals, blocks: [{ repeats: 100, steps: intervals.blocks[1].steps }] })).toBe("Repeats go from 1 to 99.");
    expect(hubWorkoutProblem({ ...intervals, blocks: [{ repeats: null, steps: intervals.blocks[1].steps }] })).toBe("A step on its own holds one step.");
  });

  it("writes strength catalog exercises and reads them back", () => {
    const squat = { id: "426109589008859999", name: "Back Squat", code: "T1234", overview: "sid_strength_back_squat" };
    const workout: HubWorkout = { name: "Legs", sport: "strength", description: "", blocks: [
      { repeats: null, steps: [{ kind: "warmup", target: "time", seconds: 300, intensity: { kind: "none" } }] },
      { repeats: null, steps: [{ kind: "training", target: "reps", count: 8, intensity: { kind: "weight", low: 80 }, exercise: squat, sets: 4, restSeconds: 120 }] },
      { repeats: null, steps: [{ kind: "rest", target: "hrRecovery", bpm: 100, intensity: { kind: "none" } }] },
    ] };
    expect(hubWorkoutProblem(workout)).toBeNull();
    const program = buildProgram(workout);
    expect(program.sportType).toBe(4);
    // A strength workout is always weighed, as Training Hub writes it.
    expect(program.referExercise).toMatchObject({ intensityType: 1, hrType: 0, valueType: 1 });
    const exercises = rows(program);
    expect(exercises[1]).toMatchObject({
      // COROS's own code as the name, its description code, and the weight in grams: a readable name with
      // `sid_strength_training` shows as "Training" and plain kilograms as 0.0 kg on COROS's own site.
      originId: "426109589008859999", name: "T1234", targetType: 3, targetValue: 8, sets: 4, restType: 1, restValue: 120,
      intensityType: 1, intensityValue: 80_000, intensityDisplayUnit: 6, overview: "sid_strength_back_squat",
    });
    expect(roundTrip(program).blocks[1].steps[0].intensity).toEqual({ kind: "weight", low: 80 });
    // A save from before grams were known holds plain kilograms.
    expect(roundTrip({ ...program, exercises: exercises.map((row, index) => (index === 1 ? { ...row, intensityValue: 80, intensityValueExtend: 80 } : row)) }).blocks[1].steps[0].intensity).toEqual({ kind: "weight", low: 80 });
    expect(exercises[2]).toMatchObject({ targetType: 7, targetValue: 100 });
    expect(hubTotals(workout).sets).toBe(4);

    // COROS names catalog exercises with codes; the editor shows the exercise and keeps the code on save.
    const stored = { ...program, exercises: exercises.map((row, index) => (index === 1 ? { ...row, name: "T1234", overview: "sid_strength_back_squat" } : row)) };
    const read = roundTrip(stored);
    const step = read.blocks[1].steps[0];
    expect(step.name).toBeUndefined();
    expect(step.exercise).toEqual({ id: "426109589008859999", name: "Back Squat", code: "T1234" });
    expect(step.sets).toBe(4);
    expect(step.restSeconds).toBe(120);
    expect(step.intensity).toEqual({ kind: "weight", low: 80 });
    step.count = 6;
    const saved = rows(buildProgram(attachSources(read, stored), stored));
    expect(saved[1]).toMatchObject({ name: "T1234", overview: "sid_strength_back_squat", targetValue: 6 });
    // A different exercise takes its own name and description code, never the generic placeholder's.
    step.exercise = { id: "77", name: "Deadlift" };
    const swapped = rows(buildProgram(attachSources(read, stored), stored));
    expect(swapped[1]).toMatchObject({ originId: "77", name: "Deadlift", overview: "" });
    step.exercise = { id: "78", name: "Goblet Squat", code: "T1301", overview: "sid_strength_goblet_squat" };
    expect(rows(buildProgram(attachSources(read, stored), stored))[1]).toMatchObject({ originId: "78", name: "T1301", overview: "sid_strength_goblet_squat" });
  });

  it("counts on from COROS's 18-digit row IDs exactly, instead of hanging the app", () => {
    // Past 2^53 a JS number's `+ 1` is itself, so a new row's ID was looked for forever (C-LINK froze on a Coach
    // card replacing a COROS strength workout). Each row's ID goes back exactly as COROS sent it.
    const big = (row: Json | undefined) => String(476283920376283136n + BigInt(row as number));
    const reID = (program: JsonObject): JsonObject => ({
      ...program, exercises: rows(program).map((row) => ({ ...row, id: big(row.id), groupId: row.groupId === "0" ? "0" : big(Number(row.groupId)) })),
    });
    const lift = (id: string, name: string): HubWorkout["blocks"][number] =>
      ({ repeats: null, steps: [{ kind: "training", target: "reps", count: 10, sets: 3, intensity: { kind: "bodyweight" }, exercise: { id, name } }] });
    const planned = reID(buildProgram({ name: "Styrka 2", sport: "strength", description: "", blocks: [lift("426109589008859999", "Push Up"), lift("426109589008859998", "Dip")] }));
    expect(rows(planned).map((row) => row.id)).toEqual(["476283920376283137", "476283920376283138"]);

    // Coach's card: a whole new workout in its place, none of its steps a row COROS has.
    const card: HubWorkout = { name: "Styrka 2 – Pull", sport: "strength", description: "", blocks: [
      lift("426109589008859997", "Pull Up"), lift("426109589008859996", "Face Pull"), lift("426109589008859995", "Copenhagen Plank")] };
    const replaced = rows(buildProgram(attachSources(card, planned), planned));
    expect(replaced.map((row) => row.id)).toEqual(["476283920376283139", "476283920376283140", "476283920376283141"]);

    // An edit that keeps COROS's rows (a repeat and its steps among them) and adds one.
    const source = reID(buildProgram(intervals));
    const edited = roundTrip(source);
    expect(edited.blocks[1].id).toBe("476283920376283138");
    edited.blocks.push({ repeats: null, steps: [{ kind: "training", target: "distance", meters: 2000, intensity: { kind: "none" } }] });
    const out = rows(buildProgram(attachSources(edited, source), source));
    expect(out.map((row) => row.id)).toEqual(["476283920376283137", "476283920376283138", "476283920376283139", "476283920376283140", "476283920376283141", "476283920376283142"]);
    expect(out.filter((row) => row.groupId !== "0").map((row) => row.groupId)).toEqual(["476283920376283138", "476283920376283138"]);
    // IDs a number holds exactly still go out as numbers, as COROS has always had them.
    const small = buildProgram(intervals);
    const kept = roundTrip(small);
    kept.blocks.push(edited.blocks[3]);
    expect(rows(buildProgram(attachSources(kept, small), small)).map((row) => row.id)).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it("needs an exercise for a new strength step", () => {
    const workout: HubWorkout = { name: "Gym", sport: "strength", description: "", blocks: [
      { repeats: null, steps: [{ kind: "training", target: "reps", count: 10, intensity: { kind: "none" } }] }] };
    expect(hubWorkoutProblem(workout)).toBe("Pick an exercise for each strength step.");
    // An `id` the browser made up is not a COROS row, so the server still asks for one.
    workout.blocks[0].steps[0].id = "5";
    expect(() => buildProgram(attachSources(workout, { exercises: [] }))).toThrow("Pick an exercise for each strength step.");
  });

  it("writes HYROX stations and runs", () => {
    const sled = { id: "900", name: "Sled Push", kind: 2 };
    const workout: HubWorkout = { name: "HYROX sim", sport: "hyrox", description: "", blocks: [
      { repeats: 2, steps: [
        { kind: "training", target: "distance", meters: 1000, intensity: { kind: "pace", low: 280, high: 290 } },
        { kind: "training", target: "distance", meters: 50, intensity: { kind: "weight", low: 152 }, exercise: sled },
      ] },
    ] };
    expect(hubWorkoutProblem(workout)).toBeNull();
    const program = buildProgram(workout);
    expect(program.pbVersion).toBe(9);
    const exercises = rows(program);
    expect(exercises[1].exerciseKind).toBe(0);
    expect(exercises[1].hyroxTrainingMode).toBeUndefined();
    expect(exercises[2]).toMatchObject({ subType: 2, exerciseKind: 2, hyroxTrainingMode: "strength" });
    // A station can't carry a pace.
    workout.blocks[0].steps[1].intensity = { kind: "pace", low: 200, high: 210 };
    expect(hubWorkoutProblem(workout)).toBe("That target isn't available for this step.");
  });

  it("writes climbing grades", () => {
    const workout: HubWorkout = { name: "Project night", sport: "bouldering", description: "", blocks: [
      { repeats: null, steps: [{ kind: "training", target: "routes", count: 5, intensity: { kind: "grade", grade: "V4" } }] },
      { repeats: null, steps: [{ kind: "training", target: "routes", count: 3, intensity: { kind: "grade", gradeOffset: 2 } }] },
    ] };
    expect(hubWorkoutProblem(workout)).toBeNull();
    const program = buildProgram(workout);
    expect(program.pbVersion).toBe(7);
    expect(program.referExercise).toMatchObject({ intensityType: 10, gradeSystem: 7 });
    const exercises = rows(program);
    expect(exercises[0]).toMatchObject({ targetType: 9, intensityValue: 4, onsightGradeOffset: 0 });   // V4 is the fifth V grade, counted from 0 as Training Hub does
    expect(exercises[1].onsightGradeOffset).toBe(34);
    const read = toWeb(readProgram(program)!);
    expect(read.gradeSystem).toBe("vScale");
    expect(read.blocks[0].steps[0].intensity.grade).toBe("V4");
    expect(read.blocks[1].steps[0].intensity.gradeOffset).toBe(2);
  });

  it("opens and saves a climb COROS made, whose warm-up and rest carry no grade", () => {
    const made: HubWorkout = { name: "Ropes", sport: "indoorClimb", description: "", blocks: [
      { repeats: null, steps: [{ kind: "warmup", target: "time", seconds: 600, intensity: { kind: "grade", grade: "5.8" } }] },
      { repeats: 3, steps: [
        { kind: "training", target: "routes", count: 2, intensity: { kind: "grade", grade: "5.10a" } },
        { kind: "rest", target: "time", seconds: 180, intensity: { kind: "grade", grade: "5.8" } }] },
      { repeats: null, steps: [{ kind: "training", target: "routes", count: 1, intensity: { kind: "grade", grade: "5.9" } }] },
    ] };
    const source = buildProgram(made);
    const steps = rows(source).filter((row) => row.isGroup !== true);
    // As COROS stores them: no target on the warm-up and the rest, and on one climb.
    for (const row of [steps[0], steps[2], steps[3]]) Object.assign(row, { intensityType: 0, intensityValue: 0, gradeSystem: 0 });
    const read = roundTrip(source);
    expect(read.blocks[0].steps[0].intensity.kind).toBe("none");
    expect(read.blocks[1].steps[1].intensity.kind).toBe("none");
    expect(read.blocks[2].steps[0].intensity.kind).toBe("none");
    expect(hubWorkoutProblem(read)).toBeNull();
    read.blocks[1].steps[0].count = 4;
    const saved = rows(buildProgram(attachSources(read, source), source)).filter((row) => row.isGroup !== true);
    expect(saved[1]).toMatchObject({ targetType: 9, targetValue: 4, intensityType: 10 });
    // Timed steps keep no grade; a climb counting routes with none is Training Hub's "Not set" (the grade type, system 0).
    expect(saved.map((row) => row.intensityType)).toEqual([0, 10, 0, 10]);
    expect(saved[3].gradeSystem).toBe(0);
    // A rest can wait for the heart rate to come down, as in Training Hub; a climb can't.
    read.blocks[1].steps[1] = { kind: "rest", target: "hrRecovery", bpm: 110, intensity: { kind: "none" } };
    expect(hubWorkoutProblem(read)).toBeNull();
    expect(rows(buildProgram(attachSources(read, source), source)).filter((row) => row.isGroup !== true)[2]).toMatchObject({ targetType: 7, targetValue: 110, intensityType: 0 });
    expect(hubWorkoutProblem({ ...read, blocks: [{ repeats: null, steps: [{ kind: "training", target: "hrRecovery", bpm: 110, intensity: { kind: "grade", grade: "5.9" } }] }] })).toBe("A step ends on something this sport doesn't support.");
    // A new climb can go without a grade too (Training Hub's "Not set").
    read.blocks[2].steps[0] = { kind: "training", target: "routes", count: 1, intensity: { kind: "none" } };
    expect(hubWorkoutProblem(read)).toBeNull();
    // A step graded in another system than the workout's keeps its own system, read and written.
    const mixed = buildProgram(made);
    const french = rows(mixed).filter((row) => row.isGroup !== true)[3];
    Object.assign(french, { gradeSystem: 2, intensityValue: 6, onsightGradeOffset: 0 });   // 6a, counted from 0
    const other = roundTrip(mixed);
    expect(other.gradeSystem).toBe("yds");
    expect(other.blocks[2].steps[0].intensity).toEqual({ kind: "grade", grade: "6a", gradeSystem: "french" });
    expect(other.blocks[1].steps[0].intensity).toEqual({ kind: "grade", grade: "5.10a" });
    expect(hubWorkoutProblem(other)).toBeNull();
    other.blocks[2].steps[0].intensity = { kind: "grade", grade: "VII+", gradeSystem: "uiaa" };
    // Only a climb counting routes carries a grade.
    other.blocks[0].steps[0] = { ...other.blocks[0].steps[0], target: "routes", count: 2, seconds: undefined, intensity: { kind: "grade", gradeOffset: -2, gradeSystem: "ewbank" } };
    const regraded = rows(buildProgram(attachSources(other, mixed), mixed)).filter((row) => row.isGroup !== true);
    expect(regraded[3]).toMatchObject({ gradeSystem: 9, intensityValue: 9, intensityType: 10, onsightGradeOffset: 0 });   // VII+ is UIAA's tenth
    expect(regraded[0]).toMatchObject({ gradeSystem: 10, onsightGradeOffset: 30 });
    expect(regraded[1]).toMatchObject({ gradeSystem: 1 });
    // A grade has to be one of its own system's.
    other.blocks[2].steps[0].intensity = { kind: "grade", grade: "5.9", gradeSystem: "french" };
    expect(hubWorkoutProblem(other)).toBe("Pick a grade.");
    // Out-of-range onsightGradeOffset degrades to "kept" instead of blocking save.
    const outOfRange = buildProgram(made);
    Object.assign(rows(outOfRange).filter((row) => row.isGroup !== true)[0], { intensityType: 10, onsightGradeOffset: 50 });
    expect(roundTrip(outOfRange).blocks[0].steps[0].intensity).toEqual({ kind: "kept" });
  });

  it("writes and reads percentage, effort-pace and FTP targets as Training Hub stores them", () => {
    const step = (intensity: HubWorkout["blocks"][0]["steps"][0]["intensity"]): HubWorkout["blocks"][0] =>
      ({ repeats: null, steps: [{ kind: "training", target: "time", seconds: 600, intensity }] });
    const run: HubWorkout = { name: "Zones", sport: "run", description: "", blocks: [
      step({ kind: "heartRatePercent", basis: "maxHr", zoneId: 3, low: 71, high: 80, valueLow: 135, valueHigh: 152 }),
      step({ kind: "heartRatePercent", basis: "lthr", low: 100, high: 104 }),
      step({ kind: "thresholdPacePercent", zoneId: 3, low: 95, high: 108, valueLow: 250, valueHigh: 284.2 }),
      step({ kind: "effortPacePercent", low: 90, high: 100, valueLow: 270, valueHigh: 300 }),
      step({ kind: "effortPace", low: 280, high: 300 }),
    ] };
    expect(hubWorkoutProblem(run)).toBeNull();
    const program = buildProgram(run);
    const made = rows(program);
    expect(made[0]).toMatchObject({ intensityType: 2, hrType: 1, isIntensityPercent: true, intensityCustom: 3, intensityPercent: 71_000, intensityPercentExtend: 80_000, intensityValue: 135, intensityValueExtend: 152 });
    expect(made[1]).toMatchObject({ intensityType: 2, hrType: 3, isIntensityPercent: true, intensityCustom: 0, intensityPercent: 100_000, intensityPercentExtend: 104_000, intensityValue: 0 });
    expect(made[2]).toMatchObject({ intensityType: 3, isIntensityPercent: true, intensityCustom: 3, intensityPercent: 95_000, intensityValue: 250_000, intensityValueExtend: 284_200, intensityMultiplier: 1000, intensityDisplayUnit: 1 });
    expect(made[3]).toMatchObject({ intensityType: 8, isIntensityPercent: true, intensityPercent: 90_000, intensityPercentExtend: 100_000, intensityValue: 270_000 });
    expect(made[4]).toMatchObject({ intensityType: 8, isIntensityPercent: false, intensityValue: 280_000, intensityValueExtend: 300_000, intensityMultiplier: 1000 });
    // Effort pace needs COROS's newer program version.
    expect(program.pbVersion).toBe(3);
    const read = roundTrip(program);
    expect(read.blocks.map((block) => block.steps[0].intensity)).toEqual([
      { kind: "heartRatePercent", basis: "maxHr", zoneId: 3, low: 71, high: 80, valueLow: 135, valueHigh: 152 },
      { kind: "heartRatePercent", basis: "lthr", low: 100, high: 104 },
      { kind: "thresholdPacePercent", zoneId: 3, low: 95, high: 108, valueLow: 250, valueHigh: 284.2 },
      { kind: "effortPacePercent", low: 90, high: 100, valueLow: 270, valueHigh: 300 },
      { kind: "effortPace", low: 280, high: 300 },
    ]);
    // COROS may send the percent flag as 1; it is still a percentage, never a plain heart rate.
    rows(program)[0].isIntensityPercent = 1;
    expect(roundTrip(program).blocks[0].steps[0].intensity.kind).toBe("heartRatePercent");
    // Saved without the athlete's numbers: COROS's own bpm stay while the range is the same, and go when it changes.
    const edited = roundTrip(program);
    delete edited.blocks[0].steps[0].intensity.valueLow; delete edited.blocks[0].steps[0].intensity.valueHigh;
    expect(rows(buildProgram(attachSources(edited, program), program))[0]).toMatchObject({ intensityValue: 135, intensityValueExtend: 152, intensityPercent: 71_000 });
    edited.blocks[0].steps[0].intensity = { kind: "heartRatePercent", basis: "maxHr", zoneId: 4, low: 81, high: 90 };
    expect(rows(buildProgram(attachSources(edited, program), program))[0]).toMatchObject({ intensityCustom: 4, intensityValue: 0, intensityValueExtend: 0, intensityPercent: 81_000 });
    // %FTP is a ride's; a run can't carry it, and a range needs both ends in order.
    const ride: HubWorkout = { name: "Sweet spot", sport: "bike", description: "", blocks: [step({ kind: "ftpPercent", zoneId: 3, low: 76, high: 90, valueLow: 190, valueHigh: 225 })] };
    expect(rows(buildProgram(ride))[0]).toMatchObject({ intensityType: 9, isIntensityPercent: true, intensityCustom: 3, intensityPercent: 76_000, intensityPercentExtend: 90_000, intensityValue: 190, intensityValueExtend: 225 });
    expect(buildProgram(ride).pbVersion).toBe(6);
    expect(roundTrip(buildProgram(ride)).blocks[0].steps[0].intensity).toEqual({ kind: "ftpPercent", zoneId: 3, low: 76, high: 90, valueLow: 190, valueHigh: 225 });
    expect(hubWorkoutProblem({ ...ride, sport: "run" })).toBe("That target isn't available for this step.");
    expect(hubWorkoutProblem({ ...ride, blocks: [step({ kind: "ftpPercent", low: 90, high: 76 })] })).toBe("A custom range needs both ends, low then high.");
    // Recovery 0% zones keep derived high values (valueLow = 0, valueHigh > 0) on both encode and decode.
    const recovery: HubWorkout = { name: "Easy", sport: "run", description: "", blocks: [
      step({ kind: "heartRatePercent", basis: "maxHr", zoneId: 6, low: 0, high: 50, valueLow: 0, valueHigh: 95 }),
    ] };
    const recProgram = buildProgram(recovery);
    expect(rows(recProgram)[0]).toMatchObject({ intensityType: 2, intensityCustom: 6, intensityValue: 0, intensityValueExtend: 95 });
    expect(roundTrip(recProgram).blocks[0].steps[0].intensity).toEqual({ kind: "heartRatePercent", basis: "maxHr", zoneId: 6, low: 0, high: 50, valueLow: 0, valueHigh: 95 });
  });

  it("writes trail elevation and cross-country skiing", () => {
    const trail: HubWorkout = { name: "Hills", sport: "trailRun", description: "", blocks: [
      { repeats: null, steps: [{ kind: "training", target: "elevationGain", meters: 300, intensity: { kind: "none" } }] }] };
    const program = buildProgram(trail);
    expect(rows(program)[0]).toMatchObject({ targetType: 8, targetValue: 30_000 });
    expect(program.pbVersion).toBe(4);
    expect(hubWorkoutProblem({ ...trail, sport: "run" })).toBe("A step ends on something this sport doesn't support.");
    const ski: HubWorkout = { name: "Ski", sport: "xcSki", description: "", blocks: [
      { repeats: null, steps: [{ kind: "training", target: "time", seconds: 3600, intensity: { kind: "speed", low: 12, high: 15 } }] }] };
    expect(buildProgram(ski).pbVersion).toBe(9);
  });

  it("uses COROS's swim stroke IDs", () => {
    const workout: HubWorkout = { name: "Swim", sport: "swim", description: "", blocks: (["mix", "drills", "individualMedley"] as const).map((stroke) => (
      { repeats: null, steps: [{ kind: "training" as const, target: "distance" as const, meters: 100, intensity: { kind: "stroke" as const, stroke } }] })) };
    const program = buildProgram(workout);
    expect(rows(program).map((row) => row.intensityValue)).toEqual([255, 6, 7]);
    expect(program).toMatchObject({ poolLength: 2500, poolLengthUnit: 2, distanceDisplayUnit: 2 });
  });

  it("writes and reads the pool's own length", () => {
    const workout: HubWorkout = { name: "Long course", sport: "swim", description: "", poolLength: 50, blocks: [
      { repeats: null, steps: [{ kind: "training", target: "distance", meters: 400, intensity: { kind: "none" } }] }] };
    const program = buildProgram(workout);
    // COROS's own 50 m pool goes under its id (2), as Training Hub writes it.
    expect(program).toMatchObject({ poolLengthId: 2, poolLength: 5000, poolLengthUnit: 2 });
    expect(readProgram(program)?.poolLength).toBe(50);
    // An edit that doesn't name a length leaves COROS's own alone; one that does replaces it.
    const { poolLength: _left, ...unnamed } = workout;
    void _left;
    expect(buildProgram(unnamed, program).poolLength).toBe(5000);
    expect(buildProgram({ ...workout, poolLength: 33.33 }, program).poolLength).toBe(3333);
    expect(readProgram(buildProgram({ name: "Run", sport: "run", description: "", blocks: workout.blocks }))).not.toHaveProperty("poolLength");
  });

  it("labels a typed pool in yards for an athlete in imperial", () => {
    const workout: HubWorkout = { name: "Yards", sport: "swim", description: "", poolLength: 22.86, blocks: [
      { repeats: null, steps: [{ kind: "training", target: "distance", meters: 400, intensity: { kind: "none" } }] }] };
    expect(buildProgram(workout, null, { imperial: true })).toMatchObject({ poolLength: 2286, poolLengthUnit: 4 });
    expect(buildProgram(workout)).toMatchObject({ poolLength: 2286, poolLengthUnit: 2 });
  });

  it("shows weights in pounds when asked, keeping kilograms", () => {
    const workout: HubWorkout = { name: "Gym", sport: "strength", description: "", blocks: [{ repeats: null, steps: [
      { kind: "training", target: "reps", count: 5, intensity: { kind: "weight", low: 61.23 }, exercise: { id: "2", name: "Squat" } }] }] };
    expect(rows(buildProgram(workout, null, { imperial: false, pounds: true }))[0]).toMatchObject({ intensityDisplayUnit: 7, intensityValue: 61_230, overview: "" });
  });

  it("leaves the step when its exercise is dropped", () => {
    const original: HubWorkout = { name: "Legs", sport: "strength", description: "", blocks: [{ repeats: null, steps: [
      { kind: "training", target: "reps", count: 8, intensity: { kind: "none" }, exercise: { id: "426109589008859999", name: "Back Squat" }, sets: 3 }] }] };
    const source = buildProgram(original);
    const read = roundTrip(source);
    read.blocks[0].steps[0] = { id: read.blocks[0].steps[0].id, kind: "rest", target: "time", seconds: 60, intensity: { kind: "none" } };
    expect(rows(buildProgram(attachSources(read, source), source))[0]).toMatchObject({ originId: "0", name: "Rest", exerciseType: 4 });
  });

  it("can't edit swim send-offs or sports it doesn't write", () => {
    const program = buildProgram({ name: "Swim", sport: "swim", description: "", blocks: [
      { repeats: null, steps: [{ kind: "training", target: "distance", meters: 100, intensity: { kind: "none" } }] }] });
    rows(program)[0].exerciseType = 5;
    expect(readProgram(program)).toBeNull();
    expect(readProgram({ sportType: 77, exercises: [] })).toBeNull();
    expect(readProgram({ sportType: 1, exercises: [] })).toBeNull();
    expect(readProgram({ sportType: 1 })).toBeNull();
    expect(readProgram({ sportType: 1, exercises: [{ id: "1", isGroup: true, sets: 3 }] })).toBeNull();
  });

  it("reads a heavy lift from an old kilogram save as kilograms, not grams", () => {
    const heavy: HubWorkout = { name: "Pull", sport: "strength", description: "", blocks: [
      { repeats: null, steps: [{ kind: "training", target: "reps", count: 5, intensity: { kind: "weight", low: 120 }, exercise: { id: "2", name: "Deadlift" } }] }] };
    const program = buildProgram(heavy);
    Object.assign(rows(program)[0], { intensityValue: 120, intensityValueExtend: 120 });
    expect(readProgram(program)?.blocks[0].steps[0].intensity).toEqual({ kind: "weight", low: 120 });
  });
});

describe("COROS's own workouts", () => {
  // A copy of COROS's "Cadence Drills" in an athlete's library, as Training Hub lists it: its name and description are codes.
  const official: JsonObject = { ...buildProgram(intervals), name: "W30074", overview: "W30212" };

  it("read as the English text COROS's apps show, not as codes", () => {
    const read = readProgram(official)!;
    expect(read.name).toBe("Cadence Drills");
    expect(read.description).toMatch(/^These drills can be performed before starting your run/);
    // A code COROS has no text for, and a name that only has a code in it, stay as they are.
    expect(corosWorkoutText("W99999")).toBe("W99999");
    expect(corosWorkoutText("My W30074 run")).toBe("My W30074 run");
  });

  it("keep their codes when saved unchanged, and take the athlete's own words when changed", () => {
    // Kept, COROS's apps go on showing the workout in the athlete's language.
    expect(buildProgram(attachSources(roundTrip(official), official), official)).toMatchObject({ name: "W30074", overview: "W30212" });
    const renamed = buildProgram(attachSources({ ...roundTrip(official), name: "My cadence drills" }, official), official);
    expect(renamed).toMatchObject({ name: "My cadence drills", overview: "W30212" });
  });

  it("read a description longer than COROS takes cut to fit, so the workout can still be saved, and keep its code", () => {
    const long = { ...official, overview: "W30282" };
    expect(corosWorkoutText("W30282")!.length).toBeGreaterThan(300);
    const read = readProgram(long)!;
    expect(read.description.length).toBeLessThanOrEqual(300);
    expect(read.description).toMatch(/^A proper warm-up .*…$/s);
    expect(buildProgram(attachSources(roundTrip(long), long), long)).toMatchObject({ overview: "W30282" });
  });
});

describe("the exercise catalog", () => {
  it("reads rows by readable name, one per ID", () => {
    const catalog = readCatalog({ list: [
      { id: "1", originId: "0", name: "T1001", overview: "sid_strength_bench_press" },
      { id: "2", name: "Barbell Back Squat", exerciseKind: 0 },
      { id: "3", name: "S2001", overview: "sid_strength_wall_balls", exerciseKind: 8 },
      { id: "2", name: "Barbell Back Squat" },
    ] });
    expect(catalog.map((exercise) => exercise.name)).toEqual(["Barbell Back Squat", "Bench Press", "Wall Balls"]);
    expect(catalog[2]).toEqual({ id: "3", name: "Wall Balls", kind: 8, code: "S2001", overview: "sid_strength_wall_balls" });
    expect(catalog[0]).toEqual({ id: "2", name: "Barbell Back Squat" });
    expect(catalog[1].id).toBe("1");
  });

  it("names a code COROS gave no English for as COROS's apps do, in the catalog and in a workout", () => {
    // T1016's overview is Chinese ("seated dumbbell shoulder press"), not a sid_ key, and it has no display name.
    const t1016 = { id: "425828813574946816", name: "T1016", overview: "坐姿肩上哑铃推举", exerciseType: 2, sportType: 4 };
    expect(readCatalog({ list: [t1016] })).toEqual([{ id: t1016.id, name: "Seated Dumbbell Shoulder Press", code: "T1016" }]);
    // The same exercise on the calendar, as Training Hub sends it in a program.
    const program = { name: "Upper B", sportType: 4, exercises: [{ ...t1016, id: "482419026249826307", originId: t1016.id, exerciseKind: 0, groupId: "0", sortNo: 1, sets: 3, targetType: 3, targetValue: 8, intensityType: 1, intensityValue: 14000, restType: 1, restValue: 30 }] };
    const step = readProgram(program)!.blocks[0].steps[0];
    expect(step.exercise).toMatchObject({ id: t1016.id, name: "Seated Dumbbell Shoulder Press", code: "T1016" });
    // A code with no English name stays as it is.
    expect(readCatalog({ list: [{ id: "9", name: "T9999", overview: "某个动作" }] })[0].name).toBe("T9999");
  });

  describe("an exercise's muscles from the catalog", () => {
    const SQUAT = "426109589008859999", CURL = "426109589008850001";
    const answer: Json = { data: [
      { id: SQUAT, name: "T1301", overview: "sid_strength_squat", part: [3], muscle: [7, 9], muscleRelevance: [1, 2], equipment: [2], animationId: 1301, nameText: "Back Squat" },
      { id: CURL, name: "T1205", overview: "sid_strength_curl", part: [1], muscle: [4], muscleRelevance: [1], equipment: [3], nameText: "Biceps Curl" },
    ] };
    const catalog = readCatalogAnatomy(answer);
    const legs = (exercise: { id: string; name: string }): HubWorkout => ({ name: "Legs", sport: "strength", description: "", blocks: [{ repeats: null, steps: [
      { kind: "training", target: "reps", count: 8, intensity: { kind: "weight", low: 60 }, exercise, sets: 3 }] }] });

    it("gives Coach and the picker each exercise's muscles and equipment, whole numbers only", () => {
      const squat = readCatalog(answer).find((e) => e.id === SQUAT);
      expect(squat).toMatchObject({ name: "Back Squat", muscle: [7, 9], muscleRelevance: [1, 2], equipment: [2] });
      const odd = readCatalog({ data: [{ id: "7", name: "T7", nameText: "Odd", muscle: ["x", -1], equipment: "2" }] })[0];
      expect(odd).not.toHaveProperty("muscle");
      expect(odd).not.toHaveProperty("equipment");
    });

    it("reads each exercise's body parts, muscles and equipment", () => {
      expect(catalog.get(SQUAT)).toEqual({ part: [3], muscle: [7, 9], muscleRelevance: [1, 2], equipment: [2], animationId: 1301 });
      expect(readCatalogAnatomy({ data: [{ id: "1", name: "T1" }] }).size).toBe(0);
    });

    it("gives a new catalog exercise the catalog's, as Training Hub's builder does", () => {
      expect(rows(buildProgram(legs({ id: SQUAT, name: "Back Squat" }), null, {}, catalog))[0]).toMatchObject({
        originId: SQUAT, part: [3], muscle: [7, 9], muscleRelevance: [1, 2], equipment: [2], animationId: 1301 });
    });

    it("leaves an exercise the catalog doesn't know as before: whole body, bodyweight", () => {
      const row = rows(buildProgram(legs({ id: "999", name: "Own" }), null, {}, catalog))[0];
      expect(row).toMatchObject({ part: [0], equipment: [1] });
      expect(row).not.toHaveProperty("muscle");
      expect(rows(buildProgram(legs({ id: SQUAT, name: "Back Squat" })))[0]).toMatchObject({ part: [0], equipment: [1] });
    });

    it("keeps COROS's own row for the same exercise, and swaps the muscles for another", () => {
      const source = { ...buildProgram(legs({ id: SQUAT, name: "Back Squat" }), null, {}, catalog), id: "7" };
      rows(source)[0].muscle = [7];
      const same = roundTrip(source);
      expect(rows(buildProgram(attachSources(same, source), source, {}, new Map()))[0]).toMatchObject({ muscle: [7], part: [3] });
      const other = roundTrip(source);
      other.blocks[0].steps[0].exercise = { id: CURL, name: "Biceps Curl" };
      const row = rows(buildProgram(attachSources(other, source), source, {}, catalog))[0];
      expect(row).toMatchObject({ originId: CURL, part: [1], muscle: [4], muscleRelevance: [1], equipment: [3] });
      expect(row).not.toHaveProperty("animationId");
    });

    it("repairs a row saved without muscles, and leaves an exercise the catalog doesn't know as COROS has it", () => {
      const before = { ...buildProgram(legs({ id: SQUAT, name: "Back Squat" })), id: "8" };
      expect(rows(before)[0]).not.toHaveProperty("muscle");
      expect(rows(buildProgram(attachSources(roundTrip(before), before), before, {}, catalog))[0]).toMatchObject({ part: [3], muscle: [7, 9], equipment: [2] });
      const own = { ...buildProgram(legs({ id: "999", name: "Own" })), id: "9" };
      rows(own)[0].equipment = [5];
      expect(rows(buildProgram(attachSources(roundTrip(own), own), own, {}, catalog))[0]).toMatchObject({ part: [0], equipment: [5] });
    });

    it("takes the muscles away with a dropped exercise", () => {
      const source = buildProgram(legs({ id: SQUAT, name: "Back Squat" }), null, {}, catalog);
      const read = roundTrip(source);
      read.blocks[0].steps[0] = { id: read.blocks[0].steps[0].id, kind: "rest", target: "time", seconds: 60, intensity: { kind: "none" } };
      const row = rows(buildProgram(attachSources(read, source), source, {}, catalog))[0];
      expect(row).toMatchObject({ originId: "0", part: [0], equipment: [1] });
      expect(row).not.toHaveProperty("muscle");
      expect(row).not.toHaveProperty("muscleRelevance");
    });
  });

  it("reads a weight under half a kilogram back as it was set", () => {
    for (const low of [0.1, 0.23, 0.45]) {
      const light: HubWorkout = { name: "Cuffs", sport: "strength", description: "", blocks: [
        { repeats: null, steps: [{ kind: "training", target: "reps", count: 15, intensity: { kind: "weight", low }, exercise: { id: "2", name: "Wrist Curl" } }] }] };
      for (const pounds of [false, true]) expect(readProgram(buildProgram(light, null, { imperial: pounds, pounds }))?.blocks[0].steps[0].intensity).toEqual({ kind: "weight", low });
    }
  });
});
