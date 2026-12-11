// Workouts are saved as COROS Training Hub's own builder saves them (its web code of 2026-12-09): grades counted from
// 0 with its own grade lists, no target where it keeps none, its pools, HYROX stations, rest fields, step codes.
import assert from "node:assert/strict";
import path from "node:path";
import { pathToFileURL } from "node:url";

const repoRoot = path.resolve(import.meta.dirname, "..");
const distUrl = (file) => pathToFileURL(path.join(repoRoot, "dist-electron", file)).href;
const { buildWorkoutPayload } = await import(`${distUrl("corosWorkoutBuilder.js")}?cacheBust=${Date.now()}`);
const { CLIMB_GRADES, decodeCorosIntensity, workoutIntensitiesForStep, workoutTargetsForStep } =
  await import(`${distUrl("workoutCapabilities.js")}?cacheBust=${Date.now()}`);

const steps = (program) => program.exercises.filter((row) => row.isGroup !== true);

// Grade lists as Training Hub has them; a fixed grade is its place counted from 0.
assert.deepEqual(CLIMB_GRADES.uiaa.slice(0, 6), ["IV", "IV+", "V", "V+", "VI-", "VI"]);
assert.equal(CLIMB_GRADES.uiaa.length, 24);
assert.deepEqual(CLIMB_GRADES.font.slice(0, 3), ["4", "5", "5+"]);
assert.equal(CLIMB_GRADES.font.length, 22);
const climb = buildWorkoutPayload("Volume pyramid", [
  { kind: "warmup", target_type: "time", target_duration_seconds: 900, intensity: { type: "climbGrade", system: "french", relativeToOnsight: -2 } },
  { repeat: 3, steps: [
    { kind: "training", target_type: "routes", target_routes: 2, intensity: { type: "climbGrade", system: "french", absoluteGrade: "6b" } },
    { kind: "rest", target_type: "time", target_duration_seconds: 180 }
  ] },
  { kind: "training", target_type: "routes", target_routes: 1, intensity: { type: "none" } }
], "indoorClimb", { gradingSystem: "french" });
const climbRows = steps(climb);
assert.equal(climbRows[1].intensityType, 10);
assert.equal(climbRows[1].intensityValue, 8, "6b is French's ninth grade, counted from 0");
assert.equal(climbRows[1].gradeSystem, 2);
// A timed climb keeps no grade; a climb counting routes with none is "Not set" (grade type, system 0).
assert.equal(climbRows[0].intensityType, 0);
assert.equal(climbRows[0].gradeSystem, 0);
assert.equal(climbRows[3].intensityType, 10);
assert.equal(climbRows[3].gradeSystem, 0);
assert.deepEqual(climbRows.map((row) => row.restType), [0, 0, 0, 0]);
assert.deepEqual(climbRows.map((row) => row.name), ["T1120", "T5000", "T1123", "T5000"]);
assert.equal(climb.referExercise.gradeSystem, 2);
assert.deepEqual(decodeCorosIntensity(climbRows[1]).intensity, { type: "climbGrade", system: "french", absoluteGrade: "6b" });
assert.deepEqual(decodeCorosIntensity(climbRows[3]).intensity, { type: "none" });

// A run: Training Hub's step codes, origins and description codes; a step waiting for the heart rate has no target.
const run = buildWorkoutPayload("5 × 2 km", [
  { kind: "warmup", target_type: "time", target_duration_seconds: 900 },
  { repeat: 5, steps: [
    { kind: "training", target_type: "distance", target_distance_meters: 2000, intensity: { type: "pace", lowSecondsPerKm: 270, highSecondsPerKm: 280 } },
    { kind: "rest", target_type: "hrRecovery", target_hr_recovery_bpm: 125, intensity: { type: "heartRate", lowBpm: 100, highBpm: 120 } }
  ] },
  { kind: "cooldown", target_type: "open" }
], "run");
const runRows = steps(run);
assert.deepEqual(runRows.map((row) => row.name), ["T1120", "T3001", "T1123", "T1122"]);
assert.deepEqual(runRows.map((row) => row.originId), ["425895398452936705", "426109589008859136", "425895398452936705", "425895456971866112"]);
assert.deepEqual(runRows.map((row) => row.overview), ["sid_run_warm_up_dist", "sid_run_training", "sid_run_cool_down_dist", "sid_run_cool_down_dist"]);
assert.equal(runRows[2].targetType, 7);
assert.equal(runRows[2].intensityType, 0);
assert.deepEqual(runRows.map((row) => row.restType), [3, 3, 3, 3]);

// COROS's own pools go under their ids; any other length is custom.
const swim = (length, unit) => buildWorkoutPayload("Swim", [
  { kind: "training", target_type: "distance", target_distance_meters: 100, intensity: { type: "swimStroke", stroke: "freestyle" } }
], "swim", { poolLength: { value: length, unit } });
assert.equal(swim(25, "m").poolLengthId, 1);
assert.equal(swim(50, "m").poolLengthId, 2);
assert.equal(swim(25, "yd").poolLengthId, 3);
assert.equal(swim(20, "m").poolLengthId, 0);

// HYROX: sandbag lunges take reps; runs, warm-ups and cool-downs don't; a warm-up carries no target; stations by code.
assert.ok(workoutTargetsForStep("hyrox", "training", 7).includes("reps"));
assert.deepEqual(workoutTargetsForStep("hyrox", "training", 9), ["reps", "time", "open"]);
assert.ok(!workoutTargetsForStep("hyrox", "training").includes("reps"));
assert.deepEqual(workoutIntensitiesForStep("hyrox", "warmup"), ["none"]);
assert.ok(!workoutIntensitiesForStep("hyrox", "training").includes("power"));
const hyrox = buildWorkoutPayload("HYROX", [
  { kind: "warmup", target_type: "time", target_duration_seconds: 600, intensity: { type: "heartRate", lowBpm: 120, highBpm: 130 } },
  { kind: "training", target_type: "distance", target_distance_meters: 1000, intensity: { type: "pace", lowSecondsPerKm: 290, highSecondsPerKm: 300 } },
  { kind: "training", target_type: "reps", target_reps: 100, exercise_id: "77", exercise_name: "T1397", intensity: { type: "weight", mode: "weight", value: 6, unit: "kg" } },
  { kind: "training", target_type: "reps", target_reps: 20, exercise_id: "78", exercise_name: "Kettlebell swing", intensity: { type: "rpe", value: 6 } }
], "hyrox");
const hyroxRows = steps(hyrox);
assert.equal(hyroxRows[0].intensityType, 0);
assert.equal(hyroxRows[1].name, "T1398");
assert.equal(hyroxRows[1].originId, "426109589008859136");
assert.equal(hyroxRows[2].exerciseKind, 8);
assert.equal(hyroxRows[2].subType, 2);
assert.equal(hyroxRows[2].restValue, 30);
assert.equal(hyroxRows[3].exerciseKind, 11);

// Strength: no rest between sets is rest type 3; warm-ups rest 3/0; the workout is weighed.
const lift = buildWorkoutPayload("Legs", [
  { kind: "warmup", target_type: "time", target_duration_seconds: 480 },
  { kind: "training", target_type: "reps", target_reps: 6, sets: 4, rest_value: 0, exercise_id: "426109589008859999", exercise_name: "T1234",
    intensity: { type: "weight", mode: "bodyweight" } }
], "strength");
const liftRows = steps(lift);
assert.equal(liftRows[0].restType, 3);
assert.equal(liftRows[0].restValue, 0);
assert.equal(liftRows[1].restType, 3);
assert.equal(liftRows[1].restValue, 0);
assert.deepEqual(lift.referExercise, { intensityType: 1, hrType: 0, valueType: 1 });

// A name keeps to Training Hub's 90 bytes; the athlete's unit.
assert.equal(Buffer.byteLength(buildWorkoutPayload("é".repeat(60), [{ kind: "training", target_type: "time", target_duration_seconds: 600 }], "run").name), 90);
assert.equal(buildWorkoutPayload("x", [{ kind: "training", target_type: "time", target_duration_seconds: 600 }], "run", undefined,
  { distanceUnit: "imperial", paceUnit: "mi", zones: {}, lthrZones: [], defaultPoolLength: { value: 25, unit: "yd" }, climbSystems: {} }).unit, 1);

console.log("COROS workout format tests passed");
