// Every sport saves as COROS Training Hub's own builder saves it (its web code of 2026-12-09), the same cases as
// CorosKit's TrainingHubWorkoutSportsTests.swift: a workout with the edits a card makes → buildProgram → read back.
import { describe, expect, it } from "vitest";
import type { HubWorkout } from "@/data/hub";
import type { JsonObject } from "./json";
import { HUB_CLIMB_GRADES, hubIntensitiesFor, hubTargetsFor, hubWorkoutProblem } from "./rules";
import { buildProgram, readProgram, toWeb } from "./workout";

const steps = (program: JsonObject) => (program.exercises as JsonObject[]).filter((row) => row.isGroup !== true);
const read = (program: JsonObject): HubWorkout => JSON.parse(JSON.stringify(toWeb(readProgram(program)!))) as HubWorkout;

describe("COROS Training Hub's own format", () => {
  it("writes a run with Training Hub's step codes, origins and description codes", () => {
    const run: HubWorkout = { name: "5 × 2 km", sport: "run", description: "", blocks: [
      { repeats: null, steps: [{ kind: "warmup", target: "time", seconds: 900, intensity: { kind: "none" } }] },
      { repeats: 5, steps: [
        { kind: "training", target: "distance", meters: 2000, intensity: { kind: "pace", low: 270, high: 280 } },
        { kind: "rest", target: "hrRecovery", bpm: 125, intensity: { kind: "heartRate", low: 100, high: 120 } },
      ] },
      { repeats: null, steps: [{ kind: "cooldown", target: "open", intensity: { kind: "none" } }] },
    ] };
    expect(hubWorkoutProblem(run)).toBeNull();
    const program = buildProgram(run, null, { imperial: true });
    const rows = steps(program);
    expect(rows.map((row) => row.name)).toEqual(["T1120", "T3001", "T1123", "T1122"]);
    expect(rows.map((row) => row.originId)).toEqual(["425895398452936705", "426109589008859136", "425895398452936705", "425895456971866112"]);
    expect(rows.map((row) => row.overview)).toEqual(["sid_run_warm_up_dist", "sid_run_training", "sid_run_cool_down_dist", "sid_run_cool_down_dist"]);
    // A step that waits for the heart rate keeps no target; every step rests COROS's way (3/0); the athlete's unit.
    expect(rows[2]).toMatchObject({ targetType: 7, targetValue: 125, intensityType: 0, restType: 3, restValue: 0 });
    expect(program.unit).toBe(1);
    // Training Hub's own steps read back as steps, with their codes as no name.
    expect(read(program).blocks[0].steps[0].name).toBeUndefined();
    // Training Hub's limits.
    run.blocks[1].steps[0].intensity = { kind: "pace", low: 90, high: 100 };
    expect(hubWorkoutProblem(run)).toBe("Paces go from 2:00 to 24:00 per km.");
    run.blocks[1].steps[0].intensity = { kind: "heartRate", low: 200, high: 250 };
    expect(hubWorkoutProblem(run)).toBe("Heart rate targets go from 30 to 240 bpm.");
    run.blocks[1].steps[0].intensity = { kind: "power", low: 5, high: 300 };
    expect(hubWorkoutProblem(run)).toBe("COROS doesn't take that target.");
  });

  it("counts climbing grades from 0, with Training Hub's own grade lists", () => {
    expect(HUB_CLIMB_GRADES.uiaa.slice(0, 6)).toEqual(["IV", "IV+", "V", "V+", "VI-", "VI"]);
    expect(HUB_CLIMB_GRADES.uiaa).toHaveLength(24);
    expect(HUB_CLIMB_GRADES.font.slice(0, 3)).toEqual(["4", "5", "5+"]);
    expect(HUB_CLIMB_GRADES.font).toHaveLength(22);
    const climb: HubWorkout = { name: "Volume pyramid", sport: "indoorClimb", gradeSystem: "french", description: "", blocks: [
      { repeats: null, steps: [{ kind: "warmup", target: "time", seconds: 900, intensity: { kind: "grade", gradeOffset: -2 } }] },
      { repeats: 3, steps: [
        { kind: "training", target: "routes", count: 2, intensity: { kind: "grade", grade: "6b" } },
        { kind: "rest", target: "time", seconds: 180, intensity: { kind: "none" } },
      ] },
      { repeats: null, steps: [{ kind: "training", target: "routes", count: 1, intensity: { kind: "none" } }] },
    ] };
    const program = buildProgram(climb);
    const rows = steps(program);
    // 6b is French's ninth grade: 8, counted from 0.
    expect(rows[1]).toMatchObject({ targetType: 9, intensityType: 10, intensityValue: 8, gradeSystem: 2, onsightGradeOffset: 0 });
    // A timed climb keeps no grade; a climb counting routes with none is "Not set" (the grade type, system 0).
    expect(rows[0]).toMatchObject({ intensityType: 0, gradeSystem: 0, onsightGradeOffset: 0 });
    expect(rows[3]).toMatchObject({ intensityType: 10, gradeSystem: 0 });
    // Climbs carry no rest of their own, and are named and described as Training Hub's climbing steps are.
    expect(rows.map((row) => row.restType)).toEqual([0, 0, 0, 0]);
    expect(rows.map((row) => row.name)).toEqual(["T1120", "T5000", "T1123", "T5000"]);
    const back = read(program);
    expect(back.blocks[1].steps[0].intensity).toEqual({ kind: "grade", grade: "6b" });
    expect(back.blocks[2].steps[0].intensity).toEqual({ kind: "none" });
    // A step graded in another system makes the workout Training Hub's "custom": no workout-wide system.
    climb.blocks[1].steps[0].intensity = { kind: "grade", grade: "VII+", gradeSystem: "uiaa" };
    const mixed = buildProgram(climb);
    expect(steps(mixed)[1]).toMatchObject({ gradeSystem: 9, intensityValue: 9 });
    expect((mixed.referExercise as JsonObject).gradeSystem).toBeUndefined();
  });

  it("writes COROS's own pools and drills", () => {
    const swim: HubWorkout = { name: "Threshold 100s", sport: "swim", description: "", poolLength: 25, blocks: [
      { repeats: 8, steps: [{ kind: "training", target: "distance", meters: 100, intensity: { kind: "stroke", stroke: "freestyle" } }, { kind: "rest", target: "time", seconds: 20, intensity: { kind: "none" } }] },
      { repeats: null, steps: [{ kind: "cooldown", target: "distance", meters: 200, intensity: { kind: "stroke", stroke: "drills" } }] },
    ] };
    const program = buildProgram(swim);
    expect(program).toMatchObject({ poolLengthId: 1, poolLength: 2500, poolLengthUnit: 2, pbVersion: 8 });
    expect(buildProgram({ ...swim, poolLength: 22.86 }, null, { imperial: true })).toMatchObject({ poolLengthId: 3, poolLengthUnit: 4 });
    expect(buildProgram({ ...swim, poolLength: 20 })).toMatchObject({ poolLengthId: 0, poolLength: 2000 });
    // A drill ends on a distance; training load is for swim training steps only.
    swim.blocks[1].steps[0] = { kind: "cooldown", target: "time", seconds: 300, intensity: { kind: "stroke", stroke: "drills" } };
    expect(hubWorkoutProblem(swim)).toBe("A drill ends on a distance.");
    expect(hubTargetsFor("swim", "warmup")).not.toContain("load");
    expect(hubTargetsFor("swim", "training")).toContain("load");
  });

  it("writes strength sets with no rest and an exercise with no weight as bodyweight", () => {
    const squat = { id: "426109589008859999", name: "Back Squat", code: "T1234", overview: "sid_strength_back_squat" };
    const lift: HubWorkout = { name: "Legs", sport: "strength", description: "", blocks: [
      { repeats: null, steps: [{ kind: "warmup", target: "time", seconds: 480, intensity: { kind: "none" } }] },
      { repeats: null, steps: [{ kind: "training", target: "reps", count: 6, intensity: { kind: "none" }, exercise: squat, sets: 4, restSeconds: 0 }] },
    ] };
    expect(hubWorkoutProblem(lift)).toBeNull();
    const program = buildProgram(lift);
    const rows = steps(program);
    expect(rows[0]).toMatchObject({ restType: 3, restValue: 0, overview: "sid_strength_training" });
    expect(rows[1]).toMatchObject({ restType: 3, restValue: 0, intensityType: 1, intensityCustom: 1, name: "T1234" });
    expect(program.referExercise).toMatchObject({ intensityType: 1, hrType: 0, valueType: 1 });
    expect(read(program).blocks[1].steps[0]).toMatchObject({ restSeconds: 0, intensity: { kind: "bodyweight" } });
    lift.blocks[1].steps[0].intensity = { kind: "weight", low: 1000 };
    expect(hubWorkoutProblem(lift)).toBe("Weight goes from 0 to 999.5.");
  });

  it("writes HYROX stations as Training Hub knows them", () => {
    expect(hubTargetsFor("hyrox", "training", 7)).toContain("reps");
    expect(hubTargetsFor("hyrox", "training", 9)).toEqual(["reps", "time", "open"]);
    expect(hubTargetsFor("hyrox", "training")).not.toContain("reps");
    expect(hubIntensitiesFor("hyrox", "warmup")).toEqual(["none"]);
    expect(hubIntensitiesFor("hyrox", "training")).not.toContain("power");
    expect(hubIntensitiesFor("hyrox", "training")).toContain("rpe");
    const race: HubWorkout = { name: "HYROX", sport: "hyrox", description: "", blocks: [
      { repeats: null, steps: [{ kind: "warmup", target: "time", seconds: 600, intensity: { kind: "heartRate", low: 120, high: 130 } }] },
      { repeats: null, steps: [{ kind: "training", target: "distance", meters: 1000, intensity: { kind: "pace", low: 290, high: 300 } }] },
      // Found from its code (wall balls), and one COROS can't place (functional fitness, 11).
      { repeats: null, steps: [{ kind: "training", target: "reps", count: 100, intensity: { kind: "weight", low: 6 }, exercise: { id: "77", name: "Wall Balls", code: "T1397" } }] },
      { repeats: null, steps: [{ kind: "training", target: "reps", count: 20, intensity: { kind: "none" }, exercise: { id: "78", name: "Kettlebell swing", code: "T1999" } }] },
    ] };
    expect(hubWorkoutProblem(race)).toBeNull();
    const program = buildProgram(race);
    const rows = steps(program);
    expect(rows[0]).toMatchObject({ intensityType: 0 });
    expect(rows[1]).toMatchObject({ name: "T1398", exerciseKind: 0, subType: 0, originId: "426109589008859136" });
    expect(rows[2]).toMatchObject({ exerciseKind: 8, subType: 2, hyroxTrainingMode: "strength", restType: 1, restValue: 30 });
    expect(rows[3]).toMatchObject({ exerciseKind: 11, intensityType: 1, intensityCustom: 1 });
    // Training Hub's own run reads back as a run, not as an exercise.
    expect(read(program).blocks[1].steps[0].exercise).toBeUndefined();
    expect(read(program).blocks[2].steps[0].exercise?.kind).toBe(8);
  });

  it("names a workout within Training Hub's 90 bytes", () => {
    const run: HubWorkout = { name: "é".repeat(60), sport: "run", description: "", blocks: [
      { repeats: null, steps: [{ kind: "training", target: "time", seconds: 600, intensity: { kind: "none" } }] },
    ] };
    expect(new TextEncoder().encode(buildProgram(run).name as string).length).toBe(90);
  });
});
