// A workout turned into the program COROS Training Hub stores, and read back. Ported from HubWorkout.swift
// (itself a port of CorosLink for Mac's corosWorkoutBuilder.ts / corosWorkoutEditor.ts).
//
// The browser never holds COROS's own exercise rows. A step read from COROS carries its row's `id`; when an edit
// comes back, `attachSources` finds the rows again in the program COROS has now, so the fields this editor
// doesn't know survive a save exactly as they do in the phone app.
import type {
  HubClimbSystem, HubExercise, HubHeartBasis, HubIntensity, HubSport, HubStepKind, HubStepTarget, HubStroke, HubWorkout, HubWorkoutBlock, HubWorkoutStep,
} from "@/data/hub";
import COROS_EXERCISES from "@/lib/corosExercises.json";
import COROS_WORKOUTS from "@/lib/corosWorkouts.json";
import { HubProblem } from "./errors";
import { at, int, isObject, list, num, round, word, type Json, type JsonObject } from "./json";
import {
  CLIMB_SYSTEM_ID, HUB_CLIMB_GRADES, SPORT_CODE, STATION_CODES, bodyweightForNone, defaultGradeSystem, hubIntensitiesFor, hubWorkoutProblem, isClimb, isFunctional,
  restBetweenSets, sportOfCode, stationKindOf, usesExercises, writesNoTarget,
} from "./rules";

/** A step with the COROS exercise it was read from. */
export type SourcedStep = HubWorkoutStep & { source?: JsonObject };
export type SourcedBlock = Omit<HubWorkoutBlock, "steps"> & { steps: SourcedStep[]; source?: JsonObject };
export type SourcedWorkout = Omit<HubWorkout, "blocks"> & { blocks: SourcedBlock[] };

const GROUP_SPACING = 16_777_216;
const CHILD_SPACING = 65_536;

const PB_VERSION: Record<HubSport, number> = {
  run: 2, bike: 2, swim: 2, strength: 2, trailRun: 4, indoorClimb: 7, bouldering: 7, xcSki: 9, hyrox: 9,
};
/** Training Hub's exerciseType (3 is cool-down and 4 rest here, unlike MCP's sectionType). */
const EXERCISE_TYPE: Record<HubStepKind, number> = { warmup: 1, training: 2, cooldown: 3, rest: 4 };
/** COROS's targetType. */
const TARGET_CODE: Record<HubStepTarget, number> = { open: 1, time: 2, reps: 3, distance: 5, load: 6, hrRecovery: 7, elevationGain: 8, routes: 9 };
/** `SWIM_STROKE_IDS`. */
const STROKE_ID: Record<HubStroke, number> = { freestyle: 1, breaststroke: 2, backstroke: 3, butterfly: 4, drills: 6, individualMedley: 7, mix: 255 };

const systemOf = (workout: { sport: HubSport; gradeSystem?: HubClimbSystem }): HubClimbSystem => workout.gradeSystem ?? defaultGradeSystem(workout.sport);

/**
 * A program row's ID, exactly. COROS's row IDs can be 18-digit numbers, past what a JS number holds: there `+ 1`
 * gives the same number back, so they are counted as bigints (as the Swift client's Int64 counts them).
 */
function rowID(value: Json | undefined): bigint | undefined {
  if (typeof value === "number") return Number.isFinite(value) ? BigInt(Math.trunc(value)) : undefined;
  return typeof value === "string" && /^-?\d+$/.test(value) ? BigInt(value) : undefined;
}

/** A row ID as COROS gets it: a number while one holds it exactly (as before), else its digits. */
const wireID = (id: bigint): number | string =>
  id <= BigInt(Number.MAX_SAFE_INTEGER) && id >= BigInt(Number.MIN_SAFE_INTEGER) ? Number(id) : id.toString();

const climbSystem = (id: number | undefined): HubClimbSystem | undefined =>
  (Object.keys(CLIMB_SYSTEM_ID) as HubClimbSystem[]).find((system) => CLIMB_SYSTEM_ID[system] === id);

/** Training Hub's own steps (`dn` in its builder), by the step they come from: not catalog exercises. */
const WARM_ID = "425895398452936705", TRAINING_ID = "426109589008859136", COOL_ID = "425895456971866112";
const DEFINITION_IDS = new Set([WARM_ID, TRAINING_ID, COOL_ID]);

/** Training Hub's own step of a kind: the code it names the step with and the step it comes from. Strength
 * exercises and HYROX stations come from the exercise catalog instead. */
function definition(sport: HubSport, step: HubWorkoutStep): { name: string; originId: string } | undefined {
  if (sport === "strength" || isFunctional(step, sport)) return undefined;
  switch (step.kind) {
    case "warmup": return { name: "T1120", originId: WARM_ID };
    case "rest": return { name: "T1123", originId: WARM_ID };
    case "cooldown": return { name: "T1122", originId: COOL_ID };
    case "training":
      return {
        name: sport === "bike" ? "T4000" : sport === "swim" || isClimb(sport) ? "T5000" : sport === "hyrox" ? "T1398" : "T3001",
        originId: TRAINING_ID,
      };
  }
}

/** COROS's pools: 1 25 m, 2 50 m, 3 25 yd, 4 33⅓ m, 5 33⅓ yd, by their length in cm and unit (4 yd, 2 m). */
const POOLS: readonly { id: number; cm: number; unit: number }[] = [
  { id: 1, cm: 2500, unit: 2 }, { id: 2, cm: 5000, unit: 2 }, { id: 3, cm: 2286, unit: 4 }, { id: 4, cm: 3333, unit: 2 }, { id: 5, cm: 3048, unit: 4 },
];

/** A UTF-8 byte cut that never splits a character: Training Hub takes 90 bytes of a name. */
function prefixBytes(value: string, bytes: number): string {
  let used = 0, out = "";
  for (const character of Array.from(value)) {
    const size = new TextEncoder().encode(character).length;
    if (used + size > bytes) break;
    out += character;
    used += size;
  }
  return out;
}

// MARK: Writing a COROS program

export interface Units {
  /** Miles, yards and feet for the units COROS shows distances and paces in. */
  imperial?: boolean;
  /** Pounds for weights; as `imperial` when left out. */
  pounds?: boolean;
}

/**
 * The program for `/training/program/calculate` and `/training/schedule/update`. With `source` (the program
 * COROS has), its own fields stay (IDs, plan links, anything this editor doesn't know), and so does each
 * step's own exercise where it came from one.
 */
export function buildProgram(workout: SourcedWorkout, source: JsonObject | null = null, units: Units = {}, catalog: Catalog = new Map()): JsonObject {
  const imperial = units.imperial ?? false;
  const pounds = units.pounds ?? imperial;
  const problem = hubWorkoutProblem(workout, (step) => (step as SourcedStep).source !== undefined);
  if (problem) throw new HubProblem(problem, "workout");
  const sport = workout.sport;

  const exercises: JsonObject[] = [];
  let nextID = 0n;
  const usedIDs = new Set<bigint>();
  for (const row of list(at(source ?? undefined, "exercises")) ?? []) {
    const id = rowID(at(row, "id"));
    if (id !== undefined && id > nextID) nextID = id;
  }
  const allocate = (reused: JsonObject | undefined): bigint => {
    const id = reused ? rowID(reused.id) : undefined;
    if (id !== undefined && !usedIDs.has(id)) { usedIDs.add(id); return id; }
    do nextID += 1n; while (usedIDs.has(nextID));
    usedIDs.add(nextID);
    return nextID;
  };

  let totalDistance = 0, totalTime = 0;
  workout.blocks.forEach((block, index) => {
    const sortBase = GROUP_SPACING * (index + 1);
    if (block.repeats !== null && block.repeats !== undefined) {
      const groupID = allocate(block.source);
      const children: JsonObject[] = [];
      let groupDistance = 0, groupTime = 0;
      block.steps.forEach((step, childIndex) => {
        const built = buildExercise(workout, step, wireID(allocate(step.source)), sortBase + CHILD_SPACING * (childIndex + 1), groupID.toString(), imperial, pounds, catalog);
        children.push(built.exercise);
        groupDistance += built.distance;
        groupTime += built.time;
      });
      const byDistance = groupDistance > 0;
      const group: JsonObject = { ...(block.source ?? {}) };
      Object.assign(group, {
        id: wireID(groupID), name: word(group.name) ?? "Interval Group",
        exerciseType: 0, sportType: SPORT_CODE[sport],
        intensityType: 0, intensityValue: 0,
        targetType: byDistance ? 5 : 2, targetValue: byDistance ? groupDistance : groupTime,
        targetDisplayUnit: byDistance ? distanceUnit(sport, groupDistance / 100, imperial) : 0,
        sets: block.repeats, sortNo: sortBase,
        restType: num(group.restType) ?? 3, restValue: num(group.restValue) ?? 0,
        groupId: "0", isGroup: true, originId: group.originId ?? "0",
        overview: word(group.overview) ?? overview(sport, { kind: "training" }),
      });
      exercises.push(group, ...children);
      totalDistance += groupDistance * block.repeats;
      totalTime += groupTime * block.repeats;
    } else if (block.steps.length > 0) {
      const step = block.steps[0];
      const built = buildExercise(workout, step, wireID(allocate(step.source)), sortBase, "0", imperial, pounds, catalog);
      exercises.push(built.exercise);
      totalDistance += built.distance;
      totalTime += built.time;
    }
  });

  const byDistance = totalDistance > 0;
  const steps = exercises.filter((row) => row.isGroup !== true);
  const sourcePB = (source ? int(source.pbVersion) : undefined) ?? 0;
  const pbVersion = Math.max(
    sourcePB, PB_VERSION[sport],
    exercises.some((row) => int(row.intensityType) === 8) ? 3 : 0,
    exercises.some((row) => [6, 7].includes(int(row.intensityCustom) ?? 0)) ? 5 : 0,
    exercises.some((row) => int(row.intensityType) === 9) ? 6 : 0,
    // A drill or a send-off needs Training Hub's pool-swim version 8.
    sport === "swim" && steps.some((row) => (int(row.intensityType) === 5 && int(row.intensityValue) === 6) || row.packageTime !== undefined) ? 8 : 0,
  );
  // The workout's own target type, as Training Hub works it out: the one every step shares (absolute 1, a percentage
  // 2), or none; strength is always weighed, a climb always graded.
  let referExercise: JsonObject;
  if (sport === "strength") referExercise = { intensityType: 1, hrType: 0, valueType: 1 };
  else if (isClimb(sport)) referExercise = { intensityType: 10, hrType: 0 };
  else {
    const kinds = new Set(steps.map((row) => `${int(row.intensityType) ?? 0}/${int(row.hrType) ?? 0}/${isPercent(row) ? 2 : 1}`));
    const [type, hr, value] = kinds.size === 1 ? [...kinds][0].split("/").map(Number) : [0, 0, 0];
    referExercise = type ? { intensityType: type, hrType: hr, valueType: value } : { intensityType: 0, hrType: 0, valueType: 0 };
  }
  let program: JsonObject;
  if (source) {
    program = { ...source };
  } else {
    program = {
      id: "0", idInPlan: "0", authorId: "0", userId: "0",
      createTimestamp: 0, deleted: 0, status: 1, version: 0,
      subType: 65535,
      simple: false, access: 1, essence: 0, originEssence: 0,
      type: 0, unit: 0,
    };
  }
  if (isClimb(sport)) {
    // One system for the whole workout; a step graded in another makes it Training Hub's "custom" (no system), where
    // each step keeps its own.
    const system = systemOf(workout);
    const mixed = workout.blocks.some((block) => block.steps.some((step) =>
      step.intensity.kind === "grade" && (step.intensity.gradeSystem ?? system) !== system && !writesNoTarget(sport, step)));
    if (!mixed) referExercise.gradeSystem = CLIMB_SYSTEM_ID[system];
    program.gradeSystemVersion = num(program.gradeSystemVersion) ?? 1;
  }
  program.referExercise = referExercise;
  if (sport === "swim" && workout.poolLength !== undefined) {
    // Centimetres of the length in metres, labelled in the athlete's units: yards (4) in imperial, so a 25 yd pool
    // reads 25 yd on the watch, not 22.86 m. One of COROS's own pools goes under its id, as Training Hub writes it.
    const cm = round(workout.poolLength * 100), unit = imperial ? 4 : 2;
    program.poolLengthId = POOLS.find((pool) => Math.abs(pool.cm - cm) <= 1 && pool.unit === unit)?.id ?? 0;
    program.poolLength = cm;
    program.poolLengthUnit = unit;
  } else if (sport === "swim" && (!source || program.poolLength === undefined)) {
    // COROS's own 25 m pool, or 25 yd on miles.
    program.poolLengthId = imperial ? 3 : 1;
    program.poolLength = imperial ? 2286 : 2500;
    program.poolLengthUnit = imperial ? 4 : 2;
  }
  // A name or description still as COROS's code reads keeps the code, so COROS's apps go on showing it in their language.
  const kept = (key: "name" | "overview", shown: string): string | undefined => {
    const own = word(source?.[key]), read = key === "name" ? corosWorkoutText(own) : corosWorkoutNotes(own);
    return own !== undefined && read !== own && read?.trim() === shown ? own : undefined;
  };
  program.name = kept("name", workout.name.trim()) ?? prefixBytes(workout.name.trim(), 90);
  program.unit = imperial ? 1 : 0;
  program.sportType = SPORT_CODE[sport];
  program.pbVersion = pbVersion;
  // A workout with no timed step (strength by reps) has no time of its own: a 0 here would hide the duration COROS works out.
  if (totalTime > 0) program.estimatedTime = totalTime; else delete program.estimatedTime;
  program.estimatedDistance = totalDistance;
  program.distanceDisplayUnit = sport === "swim" ? (imperial ? 4 : 2) : (imperial ? 3 : 1);
  program.estimatedType = byDistance ? 6 : 0;
  program.targetType = byDistance ? 5 : 2;
  program.targetValue = byDistance ? totalDistance : totalTime;
  program.overview = kept("overview", workout.description.trim()) ?? prefix(workout.description.trim(), NOTES_MAX);
  program.exerciseNum = exercises.length;
  program.totalSets = exercises.length;
  program.exercises = exercises;
  return program;
}

/** The first `count` characters, never cutting a character in two. */
function prefix(value: string, count: number): string {
  return Array.from(value).slice(0, count).join("");
}

function buildExercise(workout: SourcedWorkout, step: SourcedStep, id: number | string, sortNo: number, groupID: string, imperial: boolean, pounds: boolean, catalog: Catalog):
  { exercise: JsonObject; distance: number; time: number } {
  const sport = workout.sport;
  let targetValue: number, targetUnit: number;
  switch (step.target) {
    case "distance": {
      const meters = step.meters ?? 0;
      targetValue = round(meters * 100); targetUnit = distanceUnit(sport, meters, imperial);
      break;
    }
    case "elevationGain": targetValue = round((step.meters ?? 0) * 100); targetUnit = imperial ? 5 : 2; break;
    case "time": targetValue = round(step.seconds ?? 0); targetUnit = 0; break;
    case "open": targetValue = 0; targetUnit = 0; break;
    case "reps": case "routes": targetValue = step.count ?? 1; targetUnit = 0; break;
    case "load": targetValue = step.load ?? 0; targetUnit = 0; break;
    case "hrRecovery": targetValue = step.bpm ?? 0; targetUnit = 0; break;
  }
  const functional = isFunctional(step, sport);
  // Strength steps all rest COROS's way (rest type 1, seconds), as `buildRunExercise` writes them.
  const strengthLike = sport === "strength" || functional;
  const own = definition(sport, step);
  const plainEquipment = sport === "hyrox" && functional ? 16 : 1;
  const exercise: JsonObject = step.source ? { ...step.source } : {
    access: 0, createTimestamp: 0, deleted: 0, equipment: [plainEquipment],
    part: [0], sourceId: "0", sourceUrl: "", status: 1,
    userId: 0, videoUrl: "", originId: own?.originId ?? "0", sets: 1,
    restType: strengthLike ? 1 : 3, restValue: strengthLike ? 60 : 0,
  };
  // A step of Training Hub's own kinds is named with its code (T1120 warm-up, T3001 run…), as its builder names them.
  const defaultName = own?.name ?? { warmup: "Warm-up", cooldown: "Cool-down", rest: "Rest", training: "Training" }[step.kind];
  const sourceWord = step.source ? word(step.source.originId) : undefined;
  const sourceOrigin = sourceWord !== undefined && DEFINITION_IDS.has(sourceWord) ? undefined : sourceWord;
  const sameExercise = step.exercise !== undefined && step.exercise.id === sourceOrigin;
  // The step had a catalog exercise and no longer does (made a rest, or a HYROX station made a run): drop it.
  const droppedExercise = usesExercises(sport) && step.exercise === undefined && (sourceOrigin ?? "0") !== "0";
  if (droppedExercise) {
    exercise.originId = own?.originId ?? "0";
    exercise.overview = strengthLike ? "sid_strength_training" : overview(sport, step);
  }
  // A catalog exercise keeps COROS's own name (a code the watch translates) while it stays the same exercise.
  const name: string = (step.name?.trim() || undefined)
    ?? (sameExercise || (step.source !== undefined && step.exercise === undefined && !droppedExercise) ? word(exercise.name) : undefined)
    ?? (droppedExercise ? defaultName : undefined)
    ?? step.exercise?.code ?? step.exercise?.name
    ?? (step.source === undefined ? defaultName : word(exercise.name) ?? defaultName);
  Object.assign(exercise, {
    id, defaultOrder: sortNo,
    isDefaultAdd: step.kind === "training" ? 1 : 0, name: prefix(name, 60),
    exerciseType: EXERCISE_TYPE[step.kind], sportType: SPORT_CODE[sport],
    subType: sport === "hyrox" && functional ? 2 : 0,
    targetType: TARGET_CODE[step.target], targetValue,
    targetDisplayUnit: targetUnit, sortNo,
    groupId: groupID, isGroup: false,
  });
  if (step.exercise && !sameExercise) exercise.originId = step.exercise.id;
  // A catalog exercise new to this step carries the catalog's body parts, muscles and equipment, which COROS draws
  // its muscle map from, as Training Hub's own builder copies them; one that left the step takes its away. A row
  // saved without muscles (as C-LINK saved them before) takes the catalog's too, when the catalog knows it.
  const known = step.exercise ? catalog.get(step.exercise.id) : undefined;
  if ((step.exercise && !sameExercise) || droppedExercise || (sameExercise && known && exercise.muscle === undefined)) {
    for (const key of ANATOMY) delete exercise[key];
    Object.assign(exercise, { part: [0], equipment: [plainEquipment] }, known);
  }
  if (usesExercises(sport)) {
    if (sport === "hyrox") {
      if (functional) {
        // A station Training Hub can't place is functional fitness (11), as its own builder saves it.
        exercise.exerciseKind = stationKindOf(step) ?? 11;
        exercise.hyroxTrainingMode = "strength";
      } else {
        delete exercise.hyroxTrainingMode;
        exercise.exerciseKind = 0;
      }
    } else if (step.exercise?.kind !== undefined) exercise.exerciseKind = step.exercise.kind;
  }
  if (functional) {
    // Rest after each set: seconds (rest type 1), or none (3) when it is 0.
    const rest = round(restBetweenSets(step, sport));
    exercise.sets = step.sets ?? 1;
    exercise.restType = rest > 0 ? 1 : 3;
    exercise.restValue = Math.max(0, rest);
  } else {
    // Climbs carry no rest of their own (0); every other step none (3).
    exercise.sets = 1;
    exercise.restType = isClimb(sport) ? 0 : 3;
    exercise.restValue = 0;
  }
  if (strengthLike && step.exercise) {
    // The exercise's own description code. COROS reads `sid_strength_training` as its nameless "Training"
    // placeholder, whatever the name says, so a real exercise never carries it.
    if (!sameExercise || word(exercise.overview) === "sid_strength_training") exercise.overview = step.exercise.overview ?? "";
  } else if (step.source === undefined || word(exercise.overview) === undefined) {
    exercise.overview = strengthLike ? "sid_strength_training" : overview(sport, step);
  }
  if (writesNoTarget(sport, step)) {
    // Training Hub keeps no target here; a climb's grade fields go too (a "Not set" grade is system 0).
    Object.assign(exercise, encodeIntensity({ kind: "none" }, systemOf(workout), imperial, pounds));
    if (isClimb(sport)) { exercise.gradeSystem = 0; exercise.onsightGradeOffset = 0; }
  } else if (step.intensity.kind !== "kept" || step.source === undefined) {
    // An exercise Training Hub only weighs goes as bodyweight with no target: it has nothing else there.
    const intensity: HubIntensity = step.intensity.kind === "none" && bodyweightForNone(sport, step) ? { kind: "bodyweight" } : step.intensity;
    const fields = encodeIntensity(intensity, intensity.gradeSystem ?? systemOf(workout), imperial, pounds);
    if (!("intensityValue" in fields)) {
      // A percentage whose bpm, pace or watts this side doesn't know: COROS's own stay while the range is the same.
      const same = (isPercent(exercise) || int(exercise.intensityType) === 9) && (["intensityType", "hrType", "intensityPercent", "intensityPercentExtend"] as const).every((key) => (num(exercise[key]) ?? 0) === fields[key]);
      if (!same) for (const key of DERIVED_FIELDS) fields[key] = 0;
    }
    Object.assign(exercise, fields);
    // A climb with no grade: Training Hub's "Not set" is the grade type with system 0.
    if (isClimb(sport) && intensity.kind === "none") { exercise.intensityType = 10; exercise.gradeSystem = 0; exercise.onsightGradeOffset = 0; }
  }
  return { exercise, distance: step.target === "distance" ? targetValue : 0, time: step.target === "time" ? targetValue : 0 };
}

/** COROS's targetDisplayUnit: 1 km, 2 m, 3 mi, 4 yd. */
function distanceUnit(sport: HubSport, meters: number, imperial: boolean): number {
  if (sport === "swim") return imperial ? 4 : 2;
  if (imperial) return 3;
  return meters < 1000 ? 2 : 1;
}

/** The description code Training Hub's own steps carry (`dn`): the distance codes for every step, a cool-down's for a
 * rest, and the pool's for climbs. */
function overview(sport: HubSport, step: Pick<HubWorkoutStep, "kind">): string {
  if (sport === "strength") return "sid_strength_training";
  const family = sport === "bike" ? "bike" : sport === "swim" || isClimb(sport) ? "poolswim" : "run";
  switch (step.kind) {
    case "warmup": return `sid_${family}_warm_up_dist`;
    case "cooldown": case "rest": return `sid_${family}_cool_down_dist`;
    case "training": return family === "bike" ? "sid_bike_dist_speed" : family === "poolswim" ? "sid_poolswim_dist_default" : "sid_run_training";
  }
}

/** COROS's hrType for a heart rate percentage. Plain heart rate is 2 as well: the percent flag tells them apart. */
const HEART_BASIS: Record<HubHeartBasis, number> = { maxHr: 1, reserve: 2, lthr: 3 };
/** What a percentage target comes to for the athlete, as COROS stores it beside the percentages. */
const DERIVED_FIELDS = ["intensityValue", "intensityValueExtend", "intensityMultiplier", "intensityDisplayUnit"] as const;
const isPercent = (exercise: JsonObject): boolean => exercise.isIntensityPercent === true || exercise.isIntensityPercent === 1;

/** `encodeCorosIntensity` for the kinds this editor writes. */
export function encodeIntensity(intensity: HubIntensity, system: HubClimbSystem, imperial: boolean, pounds: boolean): JsonObject {
  const fields: JsonObject = {
    intensityType: 0, hrType: 0, intensityCustom: 0, intensityValue: 0, intensityValueExtend: 0,
    intensityDisplayUnit: 0, intensityMultiplier: 0, intensityPercent: 0, intensityPercentExtend: 0,
    isIntensityPercent: false,
  };
  const a = intensity.low ?? 0, b = intensity.high ?? intensity.low ?? 0;
  const low = Math.min(a, b), high = Math.max(a, b);
  switch (intensity.kind) {
    case "none": case "kept": break;
    case "heartRate":
      // 2 is absolute heart rate as well as HR reserve; the percent flag tells them apart.
      fields.intensityType = 2; fields.hrType = 2;
      fields.intensityValue = round(low); fields.intensityValueExtend = round(high);
      break;
    case "pace": case "effortPace":
      fields.intensityType = intensity.kind === "pace" ? 3 : 8; fields.intensityMultiplier = 1000; fields.intensityDisplayUnit = imperial ? 2 : 1;
      fields.intensityValue = round(low * 1000); fields.intensityValueExtend = round(high * 1000);
      break;
    case "heartRatePercent": case "thresholdPacePercent": case "effortPacePercent": case "ftpPercent": {
      // A percentage of the athlete's own number, in thousandths of a percent, with COROS's zone when it is one.
      const pace = intensity.kind === "thresholdPacePercent" || intensity.kind === "effortPacePercent";
      fields.intensityType = intensity.kind === "heartRatePercent" ? 2 : intensity.kind === "thresholdPacePercent" ? 3 : intensity.kind === "effortPacePercent" ? 8 : 9;
      if (intensity.kind === "heartRatePercent") fields.hrType = HEART_BASIS[intensity.basis ?? "maxHr"];
      fields.isIntensityPercent = true;
      fields.intensityCustom = intensity.zoneId ?? 0;
      fields.intensityPercent = round(low * 1000); fields.intensityPercentExtend = round(high * 1000);
      const { valueLow, valueHigh } = intensity;
      if (valueLow !== undefined && valueHigh !== undefined && (pace ? valueLow > 0 : valueLow >= 0) && valueHigh > 0) {
        // What it comes to for this athlete: bpm, watts, or a pace (the faster end first).
        const scale = pace ? 1000 : 1;
        fields.intensityValue = round(Math.min(valueLow, valueHigh) * scale); fields.intensityValueExtend = round(Math.max(valueLow, valueHigh) * scale);
        if (pace) { fields.intensityMultiplier = 1000; fields.intensityDisplayUnit = imperial ? 2 : 1; }
      } else {
        // Not known here: left out, so `buildExercise` can keep what COROS worked out for the same range.
        for (const key of DERIVED_FIELDS) delete fields[key];
      }
      break;
    }
    case "power":
      fields.intensityType = 6; fields.intensityValue = round(low); fields.intensityValueExtend = round(high);
      break;
    case "speed":
      fields.intensityType = 4; fields.intensityDisplayUnit = imperial ? 5 : 4;
      fields.intensityValue = round(low * 100); fields.intensityValueExtend = round(high * 100);
      break;
    case "cadence":
      // Training Hub writes the range alone; its percentage fields stay 0.
      fields.intensityType = 7; fields.intensityValue = round(low); fields.intensityValueExtend = round(high);
      break;
    case "stroke":
      fields.intensityType = 5; fields.intensityValue = STROKE_ID[intensity.stroke ?? "freestyle"];
      break;
    case "bodyweight":
      fields.intensityType = 1; fields.intensityCustom = 1;
      break;
    case "weight": {
      // COROS keeps a weight in grams, whichever unit it shows.
      fields.intensityType = 1; fields.intensityValue = round((intensity.low ?? 0) * 1000);
      fields.intensityDisplayUnit = pounds ? 7 : 6;
      break;
    }
    case "rpe":
      fields.intensityType = 11; fields.intensityValue = round(intensity.low ?? 5);
      break;
    case "grade":
      fields.intensityType = 10;
      fields.gradeSystem = CLIMB_SYSTEM_ID[system];
      if (intensity.gradeOffset !== undefined) {
        fields.onsightGradeOffset = 32 + intensity.gradeOffset;
      } else {
        // The grade's place in its system, counted from 0, as Training Hub writes and reads it.
        fields.onsightGradeOffset = 0;
        fields.intensityValue = Math.max(0, HUB_CLIMB_GRADES[system].indexOf(intensity.grade ?? ""));
      }
      break;
  }
  return fields;
}

// MARK: Reading a COROS program

/**
 * The workout a COROS program holds, for editing; null when it has a sport or steps this editor can't write
 * (swim send-offs…). Steps keep their COROS exercise, so what the editor can't show survives a save.
 */
export function readProgram(program: Json | undefined): SourcedWorkout | null {
  const sport = sportOfCode(int(at(program, "sportType")));
  if (!sport) return null;
  const exercises = (list(at(program, "exercises")) ?? []).filter(isObject)
    .sort((x, y) => (num(x.sortNo) ?? 0) - (num(y.sortNo) ?? 0));
  // A program COROS listed without its steps is a summary, not an empty workout to edit or copy.
  if (exercises.length === 0) return null;
  const groups: SourcedBlock[] = [];
  const groupIndex = new Map<string, number>();
  for (const exercise of exercises) {
    if (exercise.isGroup !== true) continue;
    const id = word(exercise.id);
    if (id === undefined) continue;
    groupIndex.set(id, groups.length);
    groups.push({ id, repeats: Math.max(1, Math.min(99, int(exercise.sets) ?? 1)), steps: [], source: exercise });
  }
  let system: HubClimbSystem | undefined;
  if (isClimb(sport)) {
    system = climbSystem(int(at(at(program, "referExercise"), "gradeSystem")))
      ?? exercises.map((row) => climbSystem(int(row.gradeSystem))).find((found) => found !== undefined)
      ?? defaultGradeSystem(sport);
  }
  const ordered: { sort: number; block: SourcedBlock }[] = [];
  for (const exercise of exercises) {
    if (exercise.isGroup === true) continue;
    const step = readStep(exercise, sport, system ?? "yds");
    if (!step) return null;
    const group = word(exercise.groupId) ?? "0";
    const index = group !== "0" ? groupIndex.get(group) : undefined;
    if (index !== undefined) groups[index].steps.push(step);
    else ordered.push({ sort: num(exercise.sortNo) ?? 0, block: { repeats: null, steps: [step] } });
  }
  for (const [id, index] of groupIndex) {
    if (groups[index].steps.length === 0) continue;
    const row = exercises.find((exercise) => word(exercise.id) === id);
    ordered.push({ sort: (row ? num(row.sortNo) : undefined) ?? 0, block: groups[index] });
  }
  ordered.sort((x, y) => x.sort - y.sort);
  if (ordered.length === 0) return null;
  const pool = sport === "swim" ? num(at(program, "poolLength")) : undefined;
  return {
    name: corosWorkoutText(word(at(program, "name"))) ?? "", sport, description: corosWorkoutNotes(word(at(program, "overview"))) ?? "",
    blocks: ordered.map((entry) => entry.block), ...(system ? { gradeSystem: system } : {}),
    ...(pool !== undefined && pool > 0 ? { poolLength: pool / 100 } : {}),
  };
}

function readStep(exercise: JsonObject, sport: HubSport, system: HubClimbSystem): SourcedStep | null {
  const exerciseType = int(exercise.exerciseType) ?? 2;
  // Swim send-offs aren't editable here.
  if (sport === "swim" && (exerciseType === 5 || (exerciseType === 2 && int(exercise.subType) === 1))) return null;
  const kind = (Object.keys(EXERCISE_TYPE) as HubStepKind[]).find((candidate) => EXERCISE_TYPE[candidate] === exerciseType);
  if (!kind) return null;
  const value = num(exercise.targetValue) ?? 0;
  const base = { kind, intensity: { kind: "none" } as HubIntensity };
  let step: SourcedStep;
  switch (int(exercise.targetType) ?? 1) {
    case 1: step = { ...base, target: "open" }; break;
    case 2: step = { ...base, target: "time", seconds: value }; break;
    case 3: step = { ...base, target: "reps", count: round(value) }; break;
    case 5: step = { ...base, target: "distance", meters: value / 100 }; break;
    case 6: step = { ...base, target: "load", load: round(value) }; break;
    case 7:
      if (kind !== "rest") return null;
      step = { ...base, target: "hrRecovery", bpm: round(value) };
      break;
    case 8: step = { ...base, target: "elevationGain", meters: value / 100 }; break;
    case 9: step = { ...base, target: "routes", count: round(value) }; break;
    default: return null;
  }
  // COROS's catalog names are codes ("T1234") the watch translates; show the exercise's own name instead.
  const rawName = word(exercise.name);
  if (rawName !== undefined && !isCatalogCode(rawName)) step.name = rawName;
  const origin = word(exercise.originId);
  // Training Hub's own steps (warm-up, run, rest…) come from its step definitions, not the exercise catalog.
  if (usesExercises(sport) && kind === "training" && origin !== undefined && origin !== "0" && !DEFINITION_IDS.has(origin)) {
    const code = rawName !== undefined && isCatalogCode(rawName) ? rawName : undefined;
    const given = int(exercise.exerciseKind);
    const kindCode = given !== undefined && given > 0 ? given : sport === "hyrox" && code ? STATION_CODES[code.toUpperCase()] : undefined;
    step.exercise = { id: origin, name: exerciseName(exercise) ?? rawName ?? origin, ...(kindCode !== undefined ? { kind: kindCode } : {}), ...(code ? { code } : {}) };
    if (step.name === step.exercise.name) delete step.name;
  }
  if (isFunctional(step, sport)) {
    step.sets = Math.max(1, int(exercise.sets) ?? 1);
    // Seconds after each set (rest type 1), or no rest (3).
    const restType = int(exercise.restType);
    const rest = restType === 1 ? num(exercise.restValue) : restType === 3 ? 0 : undefined;
    if (rest !== undefined) step.restSeconds = rest;
  }
  // A target COROS holds that this editor doesn't offer on such a step stays as COROS has it: the rest of the
  // workout can still be edited and saved.
  const intensity = decodeIntensity(exercise, system);
  // Training Hub lets each climbing step pick its own grading system.
  const ownSystem = climbSystem(int(exercise.gradeSystem));
  if (intensity.kind === "grade" && ownSystem !== undefined && ownSystem !== system) intensity.gradeSystem = ownSystem;
  const offered = hubIntensitiesFor(sport, kind, stationKindOf(step)).includes(intensity.kind)
    || (intensity.kind === "none" && (bodyweightForNone(sport, step) || writesNoTarget(sport, step)));
  step.intensity = offered ? intensity : { kind: "kept" };
  step.source = exercise;
  const id = word(exercise.id);
  if (id !== undefined) step.id = id;
  return step;
}

/** The intensity this editor can show, or `kept`. */
export function decodeIntensity(exercise: JsonObject, system: HubClimbSystem = "yds"): HubIntensity {
  const type = int(exercise.intensityType) ?? 0;
  const percent = isPercent(exercise);
  const custom = int(exercise.intensityCustom) ?? 0;
  const low = num(exercise.intensityValue) ?? 0, high = num(exercise.intensityValueExtend) ?? low;
  /** A percentage target, with COROS's zone and what it comes to for the athlete; kept when the range makes no sense. */
  const percentage = (kind: HubIntensity["kind"], more: Partial<HubIntensity> = {}, values: { low: number; high: number } | null = low >= 0 && high > 0 ? { low: Math.min(low, high), high: Math.max(low, high) } : null): HubIntensity => {
    const a = (num(exercise.intensityPercent) ?? 0) / 1000, b = (num(exercise.intensityPercentExtend) ?? num(exercise.intensityPercent) ?? 0) / 1000;
    const from = Math.min(a, b), to = Math.max(a, b);
    if (!(from >= 0 && to > from && to <= 300)) return { kind: "kept" };
    return { kind, low: from, high: to, ...more, ...(custom > 0 ? { zoneId: custom } : {}), ...(values ? { valueLow: values.low, valueHigh: values.high } : {}) };
  };
  switch (type) {
    case 0: return { kind: "none" };
    case 1: {
      if (custom === 1) return { kind: "bodyweight" };
      // Grams. C-LINK's saves from before this was known hold plain kilograms, in both value fields; a weight in grams
      // leaves the second at 0, so a light one (under 0.5 kg) isn't taken for hundreds of kilograms.
      const kilograms = low > 0 && low < 500 && num(exercise.intensityValueExtend) === low;
      return { kind: "weight", low: kilograms ? low : round(low / 10) / 100 };
    }
    case 2:
      if (percent) return percentage("heartRatePercent", { basis: int(exercise.hrType) === 1 ? "maxHr" : int(exercise.hrType) === 3 ? "lthr" : "reserve" });
      if (low > 0) return { kind: "heartRate", low, high };
      break;
    case 3: case 8: {
      const given = num(exercise.intensityMultiplier);
      const multiplier = given !== undefined && given > 0 ? given : 1000;
      const divisor = low > 0 ? [multiplier, 1].find((d) => [low, high].every((v) => v / d >= 60 && v / d <= 3600)) : undefined;
      const paces = divisor === undefined ? null : { low: Math.min(low, high) / divisor, high: Math.max(low, high) / divisor };
      if (percent) return percentage(type === 3 ? "thresholdPacePercent" : "effortPacePercent", {}, paces);
      return paces ? { kind: type === 3 ? "pace" : "effortPace", ...paces } : { kind: "kept" };
    }
    case 9: return percentage("ftpPercent");
    case 4: if (low > 0) return { kind: "speed", low: low / 100, high: high / 100 }; break;
    case 5: {
      const stroke = (Object.keys(STROKE_ID) as HubStroke[]).find((candidate) => STROKE_ID[candidate] === Math.trunc(low));
      return stroke ? { kind: "stroke", stroke } : { kind: "kept" };
    }
    case 6: if (custom === 0 && low > 0) return { kind: "power", low, high }; break;
    case 7: if (low > 0) return { kind: "cadence", low, high }; break;
    case 10: {
      const offset = int(exercise.onsightGradeOffset) ?? 0;
      if (offset !== 0) return offset >= 24 && offset <= 36 ? { kind: "grade", gradeOffset: offset - 32 } : { kind: "kept" };
      // Training Hub's "Not set": the grade type with system 0.
      if (int(exercise.gradeSystem) === 0) return { kind: "none" };
      const grades = HUB_CLIMB_GRADES[climbSystem(int(exercise.gradeSystem)) ?? system];
      // The grade's place in its system, counted from 0.
      const grade = grades[round(low)];
      return grade !== undefined ? { kind: "grade", grade } : { kind: "kept" };
    }
    case 11: return { kind: "rpe", low: round(low > 0 ? low : custom > 0 ? custom : 5) };
  }
  return { kind: "kept" };
}

export function isCatalogCode(name: string): boolean {
  return /^[TS]\d+$/i.test(name);
}

/**
 * A workout name or description as COROS's apps show it. COROS's own workouts are named and described by codes
 * ("W30074", "W30212") its apps look up in their language table, and copies in an athlete's library or calendar keep
 * them; a known code gives its English text, anything else is the value as it is.
 */
export function corosWorkoutText(value: string | undefined): string | undefined {
  const code = value?.trim();
  return code !== undefined && /^W\d+$/.test(code) ? (COROS_WORKOUTS as Record<string, string | undefined>)[code] ?? value : value;
}

/** The longest description COROS takes from Training Hub. */
const NOTES_MAX = 300;

/**
 * A workout's description as `corosWorkoutText` reads it, cut to what COROS takes. Some of COROS's own run past that,
 * and the editors refuse to save a longer one, so opening such a workout would block saving it.
 */
function corosWorkoutNotes(value: string | undefined): string | undefined {
  const full = corosWorkoutText(value);
  return full === undefined || full === value || full.length <= NOTES_MAX ? full : prefix(full, NOTES_MAX - 1).trimEnd() + "…";
}

/** The English name of a COROS library code ("T1016" → "Seated Dumbbell Shoulder Press"), as COROS's apps show it. */
export function catalogCodeName(code: string | undefined): string | undefined {
  return code !== undefined && isCatalogCode(code) ? (COROS_EXERCISES as Record<string, string | undefined>)[code.toUpperCase()] : undefined;
}

/**
 * A catalog row's readable name: a display name, else its `sid_strength_…` overview made into words, else its code's
 * English name (an overview COROS wrote in Chinese, as T1016's is).
 */
export function exerciseName(row: Json): string | undefined {
  const humanized = (value: string | undefined): string | undefined => {
    const found = value === undefined ? null : /^sid_[a-z]+_/i.exec(value);
    if (!found || value === undefined) return undefined;
    const words = value.slice(found[0].length).replace(/_/g, " ").trim();
    return words === "" ? undefined : words.replace(/\S+/g, (part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase());
  };
  for (const key of ["displayName", "exerciseName", "nameText", "name"]) {
    const value = word(at(row, key))?.trim();
    if (!value) continue;
    const words = humanized(value);
    if (words) return words;
    if (!isCatalogCode(value)) return value;
  }
  return humanized(word(at(row, "overview"))) ?? catalogCodeName(word(at(row, "name"))?.trim()) ?? word(at(row, "name"));
}

/** What a catalog exercise says of the body (`part`, `muscle`, `muscleRelevance`), its equipment and its animation. */
const ANATOMY = ["part", "muscle", "muscleRelevance", "equipment", "animationId"] as const;

/** The catalog's `ANATOMY` fields for each exercise ID. */
export type Catalog = ReadonlyMap<string, JsonObject>;

/** Each exercise in a `/training/exercise/query` answer by its ID, with the `ANATOMY` fields it has. */
export function readCatalogAnatomy(raw: Json | undefined): Catalog {
  const out = new Map<string, JsonObject>();
  for (const { id, row } of catalogRows(raw)) {
    const fields: JsonObject = {};
    for (const key of ANATOMY) if (row[key] !== undefined && row[key] !== null) fields[key] = row[key];
    if (Object.keys(fields).length > 0 && !out.has(id)) out.set(id, fields);
  }
  return out;
}

/** The exercises in a `/training/exercise/query` answer, by readable name, one per ID. */
export function readCatalog(raw: Json | undefined): HubExercise[] {
  const seen = new Set<string>();
  const result: HubExercise[] = [];
  for (const { id, row } of catalogRows(raw)) {
    const name = exerciseName(row);
    if (name === undefined || seen.has(id)) continue;
    seen.add(id);
    const kind = int(row.exerciseKind);
    const code = word(row.name), described = word(row.overview);
    const muscle = numbers(row.muscle), muscleRelevance = numbers(row.muscleRelevance), equipment = numbers(row.equipment);
    result.push({
      id, name, ...(kind !== undefined && kind > 0 ? { kind } : {}),
      ...(code !== undefined && isCatalogCode(code) ? { code } : {}),
      ...(described !== undefined && described.startsWith("sid_") && described !== "sid_strength_training" ? { overview: described } : {}),
      ...(muscle ? { muscle } : {}), ...(muscleRelevance ? { muscleRelevance } : {}), ...(equipment ? { equipment } : {}),
    });
  }
  return result.sort((x, y) => x.name.localeCompare(y.name, "en", { sensitivity: "accent" }));
}

/** A catalog row's list of COROS numbers (muscles, equipment), when it has one: whole numbers only, at most 20. */
function numbers(value: Json | undefined): number[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const out = value.map((v) => int(v)).filter((v): v is number => v !== undefined && v >= 0).slice(0, 20);
  return out.length ? out : undefined;
}

/** The exercise rows of a `/training/exercise/query` answer, wherever it nests them, with each one's ID. */
function catalogRows(raw: Json | undefined): { id: string; row: JsonObject }[] {
  const rows: JsonObject[] = [];
  const walk = (value: Json | undefined, depth: number): void => {
    if (depth >= 6 || value === undefined) return;
    if (Array.isArray(value)) { value.forEach((item) => walk(item, depth + 1)); return; }
    if (!isObject(value)) return;
    const hasID = ["id", "originId", "exerciseId"].some((key) => at(value, key) !== undefined);
    const hasName = ["name", "nameText", "displayName", "exerciseName"].some((key) => at(value, key) !== undefined);
    if (hasID && hasName) rows.push(value);
    for (const key of ["list", "rows", "data", "exercises", "records"]) walk(at(value, key), depth + 1);
  };
  walk(raw, 0);
  return rows.flatMap((row) => {
    const id = [row.originId, row.exerciseId, row.id].map((value) => word(value)).find((value) => value !== undefined && value !== "0");
    return id === undefined ? [] : [{ id, row }];
  });
}

// MARK: Between the browser's workout and COROS's rows

/** The workout as the browser gets it: COROS's rows left behind, each step and repeat keeping its row's `id`. */
export function toWeb(workout: SourcedWorkout): HubWorkout {
  return {
    ...workout,
    blocks: workout.blocks.map((block) => {
      const { source: _group, steps, ...rest } = block;
      void _group;
      return {
        ...rest,
        steps: steps.map((step) => {
          const { source: _row, ...plain } = step;
          void _row;
          return plain;
        }),
      };
    }),
  };
}

/**
 * An edited workout from the browser with COROS's rows put back: a step or repeat whose `id` is a row of
 * `program` (the program COROS has now) takes that row as its source; the rest are new.
 */
export function attachSources(workout: HubWorkout, program: Json | undefined): SourcedWorkout {
  const rows = new Map<string, JsonObject>();
  for (const row of list(at(program, "exercises")) ?? []) {
    const id = isObject(row) ? word(row.id) : undefined;
    if (isObject(row) && id !== undefined && !rows.has(id)) rows.set(id, row);
  }
  const find = (id: string | undefined, group: boolean): JsonObject | undefined => {
    const row = id === undefined ? undefined : rows.get(id);
    return row && (row.isGroup === true) === group ? row : undefined;
  };
  return {
    ...workout,
    blocks: workout.blocks.map((block): SourcedBlock => {
      const source = block.repeats !== null && block.repeats !== undefined ? find(block.id, true) : undefined;
      return {
        ...block,
        ...(source ? { source } : {}),
        steps: block.steps.map((step): SourcedStep => {
          const row = find(step.id, false);
          return row ? { ...step, source: row } : { ...step };
        }),
      };
    }),
  };
}
