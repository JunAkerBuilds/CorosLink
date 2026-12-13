// What a COROS workout may hold, ported from HubWorkout.swift (`Sport.targets`, `Sport.intensities`, `problem`,
// the totals). Pure and free of Node imports, so the browser's workout builder uses the same rules the server
// checks with (re-exported from `@/data/hub`).
import type {
  HubClimbSystem, HubIntensityKind, HubSport, HubStepKind, HubStepTarget, HubTotals, HubWorkout, HubWorkoutStep,
} from "@/data/hub";
import { t } from "@/lib/i18n";

export const HUB_SPORTS: readonly HubSport[] = ["run", "trailRun", "bike", "swim", "strength", "hyrox", "xcSki", "indoorClimb", "bouldering"];

/** COROS's training-course sport code. */
export const SPORT_CODE: Record<HubSport, number> = {
  run: 1, bike: 2, swim: 3, strength: 4, trailRun: 5, indoorClimb: 6, bouldering: 7, xcSki: 8, hyrox: 9,
};

export function sportOfCode(code: number | undefined): HubSport | null {
  return HUB_SPORTS.find((sport) => SPORT_CODE[sport] === code) ?? null;
}

/** Strength steps, and HYROX stations, are exercises from COROS's catalog. */
export const usesExercises = (sport: HubSport): boolean => sport === "strength" || sport === "hyrox";
export const isClimb = (sport: HubSport): boolean => sport === "indoorClimb" || sport === "bouldering";
export const defaultGradeSystem = (sport: HubSport): HubClimbSystem => (sport === "bouldering" ? "vScale" : "yds");

/** Climbing grade systems with COROS's IDs. */
export const CLIMB_SYSTEM_ID: Record<HubClimbSystem, number> = { yds: 1, french: 2, vScale: 7, font: 8, uiaa: 9, ewbank: 10 };

/** The grades of each climbing system, easiest first, as Training Hub lists them; COROS stores a grade's place counted from 0. */
export const HUB_CLIMB_GRADES: Record<HubClimbSystem, readonly string[]> = {
  yds: ["5.6", "5.7", "5.8", "5.9", "5.10a", "5.10b", "5.10c", "5.10d", "5.11a", "5.11b", "5.11c", "5.11d", "5.12a", "5.12b",
    "5.12c", "5.12d", "5.13a", "5.13b", "5.13c", "5.13d", "5.14a", "5.14b", "5.14c", "5.14d", "5.15a"],
  french: ["4a", "4b", "4c", "5a", "5b", "5c", "6a", "6a+", "6b", "6b+", "6c", "6c+", "7a", "7a+", "7b", "7b+", "7c", "7c+",
    "8a", "8a+", "8b", "8b+", "8c", "8c+", "9a", "9a+", "9b", "9b+"],
  uiaa: ["IV", "IV+", "V", "V+", "VI-", "VI", "VI+", "VII-", "VII", "VII+", "VIII-", "VIII", "VIII+", "IX-", "IX", "IX+", "X-",
    "X", "X+", "XI-", "XI", "XI+", "XII-", "XII"],
  ewbank: Array.from({ length: 28 }, (_, i) => String(12 + i)),
  vScale: Array.from({ length: 18 }, (_, i) => `V${i}`),
  font: ["4", "5", "5+", "6A", "6A+", "6B", "6B+", "6C", "6C+", "7A", "7A+", "7B", "7B+", "7C", "7C+", "8A", "8A+",
    "8B", "8B+", "8C", "8C+", "9A"],
};

/** The targets a step can end on. `exerciseKind` is a HYROX station's kind. */
export function hubTargetsFor(sport: HubSport, kind: HubStepKind, exerciseKind?: number): HubStepTarget[] {
  const endurance: HubStepTarget[] = ["time", "distance", "load", "open"];
  const enduranceRest: HubStepTarget[] = ["time", "distance", "load", "hrRecovery", "open"];
  switch (sport) {
    case "run": case "bike":
      return kind === "rest" ? enduranceRest : endurance;
    case "swim":
      // Training Hub offers training load on swim training steps only.
      if (kind === "training") return endurance;
      return kind === "rest" ? ["time", "distance", "hrRecovery", "open"] : ["time", "distance", "open"];
    case "trailRun": case "xcSki":
      return [...(kind === "rest" ? enduranceRest : endurance), "elevationGain"];
    case "strength":
      if (kind === "training") return ["reps", "time", "open"];
      if (kind === "rest") return ["time", "hrRecovery", "open"];
      return ["time", "open"];
    case "indoorClimb": case "bouldering":
      return kind === "rest" ? ["routes", "time", "hrRecovery", "open"] : ["routes", "time", "open"];
    case "hyrox":
      if (kind === "rest") return ["time", "hrRecovery", "open"];
      if (kind === "training" && exerciseKind !== undefined && exerciseKind > 0) {
        if (exerciseKind === 4 || exerciseKind === 7) return ["distance", "reps", "time", "open"];
        // Wall balls, and push-ups, lunges in place and functional fitness (as strength exercises).
        if (exerciseKind >= 8) return ["reps", "time", "open"];
        return ["distance", "time", "open"];
      }
      // A run, warm-up or cool-down: reps are a station's.
      return endurance;
  }
}

/** The intensities a step can carry. */
export function hubIntensitiesFor(sport: HubSport, kind: HubStepKind, exerciseKind?: number): HubIntensityKind[] {
  // As Training Hub lists them for each sport.
  const running: HubIntensityKind[] = ["none", "heartRate", "heartRatePercent", "pace", "thresholdPacePercent", "power", "cadence"];
  switch (sport) {
    case "run": case "trailRun": return [...running, "effortPace", "effortPacePercent"];
    case "bike": return ["none", "heartRate", "heartRatePercent", "power", "ftpPercent", "speed", "cadence"];
    case "swim": return ["none", "stroke"];
    // Training Hub's strength exercises take a weight or bodyweight, never nothing.
    case "strength": return kind === "training" ? ["bodyweight", "weight"] : ["none"];
    // A grade, or Training Hub's "Not set": its timed rests carry none, and any step can go without.
    case "indoorClimb": case "bouldering": return ["grade", "none"];
    case "xcSki": return ["none", "heartRate", "heartRatePercent", "speed"];
    case "hyrox":
      // Training Hub writes no target on a HYROX warm-up, rest or cool-down.
      if (kind !== "training") return ["none"];
      if (exerciseKind !== undefined && exerciseKind > 0) {
        return exerciseKind === 1 || exerciseKind === 5 ? ["cadence", "rpe", "none"] : ["weight", "bodyweight", "rpe"];
      }
      // A run between stations: the run's targets without power or effort pace, and RPE.
      return ["none", "heartRate", "heartRatePercent", "pace", "thresholdPacePercent", "cadence", "rpe"];
  }
}

/** Training Hub's codes for the HYROX stations (its keys table): SkiErg 1 … wall balls 8. */
export const STATION_CODES: Readonly<Record<string, number>> = {
  T1393: 1, T1394: 2, T1395: 3, T1396: 4, T1007: 4, T1207: 5, T1310: 6, T1064: 7, T1397: 8,
};

/** The HYROX station a catalog exercise is: its own kind, else the kind its code names. */
export function exerciseStationKind(exercise: { kind?: number; code?: string } | undefined): number | undefined {
  if (!exercise) return undefined;
  if (exercise.kind !== undefined && exercise.kind > 0) return exercise.kind;
  return exercise.code ? STATION_CODES[exercise.code.toUpperCase()] : undefined;
}

/** The kind COROS gets for a HYROX step's station: its exercise's, else functional fitness (11), as Training Hub
 * saves a station it doesn't recognise; undefined for a run. */
export function stationKindOf(step: Pick<HubWorkoutStep, "exercise">): number | undefined {
  return step.exercise ? exerciseStationKind(step.exercise) ?? 11 : undefined;
}

/** The rest between sets COROS gets when a step gives none: 30 s at a HYROX station, else a minute. */
export function restBetweenSets(step: Pick<HubWorkoutStep, "restSeconds">, sport: HubSport): number {
  return step.restSeconds ?? (sport === "hyrox" ? 30 : 60);
}

/** Whether a step names a catalog exercise (a strength exercise, or a HYROX station). */
export function isFunctional(step: HubWorkoutStep, sport: HubSport): boolean {
  return step.kind === "training" && (sport === "strength" || (sport === "hyrox" && step.exercise !== undefined));
}

/** Whether COROS saves `step` with no target: one ending when heart rate falls, a climb that doesn't count routes, a
 * HYROX warm-up, rest or cool-down. */
export function writesNoTarget(sport: HubSport, step: Pick<HubWorkoutStep, "kind" | "target">): boolean {
  if (step.target === "hrRecovery") return true;
  if (isClimb(sport) && step.target !== "routes") return true;
  return sport === "hyrox" && step.kind !== "training";
}

/** Whether a step with no target goes to COROS as bodyweight: an exercise Training Hub only weighs. */
export function bodyweightForNone(sport: HubSport, step: HubWorkoutStep): boolean {
  if (!isFunctional(step, sport)) return false;
  const offered = hubIntensitiesFor(sport, step.kind, stationKindOf(step));
  return !offered.includes("none") && offered.includes("bodyweight");
}

/** The most steps Training Hub lets a workout hold. */
export const STEP_LIMIT = 39;
/** Paces Training Hub takes, in seconds per km or mile: 2:00 to 24:00. */
export const PACE_RANGE = [120, 1440] as const;

/** Training Hub's limits for a typed target: heart rate 30–240, power 10–2000 W, speed 0–300 km/h (XC ski 1–100),
 * cadence 30–300 (a HYROX SkiErg or row 10–100), weight 0–999.5, RPE 1–10, a custom heart rate percentage 20–120, a
 * pace percentage 20–140, % FTP 40–500. */
export function intensityLimits(kind: HubIntensityKind, sport?: HubSport, station?: number): readonly [number, number] | null {
  switch (kind) {
    case "heartRate": return [30, 240];
    case "power": return [10, 2000];
    case "speed": return sport === "xcSki" ? [1, 100] : [0.1, 300];
    case "cadence": return sport === "hyrox" && station !== undefined ? [10, 100] : [30, 300];
    case "weight": return [0, 999.5];
    case "rpe": return [1, 10];
    case "heartRatePercent": return [20, 120];
    case "thresholdPacePercent": case "effortPacePercent": return [20, 140];
    case "ftpPercent": return [40, 500];
    default: return null;
  }
}

const within = (value: number | undefined, low: number, high: number, fallback: number): boolean => {
  const v = value ?? fallback;
  return v >= low && v <= high;
};

/**
 * What stops COROS taking this workout, in words for the athlete; null when it's fine.
 * `hasSource(step)` says a step was read from COROS (a strength step read from COROS may lack a catalog exercise).
 */
export function hubWorkoutProblem(workout: HubWorkout, hasSource: (step: HubWorkoutStep) => boolean = (step) => step.id !== undefined): string | null {
  if (workout.name.trim() === "") return t("Give the workout a name.");
  if (workout.blocks.length === 0) return t("Add at least one step.");
  // Training Hub stops adding steps at 40 (a repeat's steps count, the repeat itself doesn't).
  if (workout.blocks.reduce((sum, block) => sum + block.steps.length, 0) > STEP_LIMIT) return t("A workout holds at most 39 steps.");
  for (const block of workout.blocks) {
    const isRepeat = block.repeats !== null && block.repeats !== undefined;
    if (isRepeat && !(Number.isInteger(block.repeats) && block.repeats! >= 1 && block.repeats! <= 99)) return t("Repeats go from 1 to 99.");
    if (block.steps.length === 0) return t("A repeat needs at least one step.");
    if (!isRepeat && block.steps.length !== 1) return t("A step on its own holds one step.");
    for (const step of block.steps) {
      const problem = stepProblem(workout, step, hasSource(step));
      if (problem) return problem;
    }
  }
  return null;
}

function stepProblem(workout: HubWorkout, step: HubWorkoutStep, hasSource: boolean): string | null {
  const sport = workout.sport;
  if (sport === "strength" && step.kind === "training" && !step.exercise && !hasSource) return t("Pick an exercise for each strength step.");
  // Training Hub ends a drill on a distance.
  if (sport === "swim" && step.intensity.kind === "stroke" && step.intensity.stroke === "drills" && step.target !== "distance") return t("A drill ends on a distance.");
  if (!hubTargetsFor(sport, step.kind, stationKindOf(step)).includes(step.target)) return t("A step ends on something this sport doesn't support.");
  switch (step.target) {
    case "time": if (!within(step.seconds, 1, 86_399, 0)) return t("Each time step needs a duration."); break;
    case "distance": if (!((step.meters ?? 0) > 0)) return t("Each distance step needs a distance."); break;
    case "open": break;
    case "reps": if (!within(step.count, 1, 500, 0)) return t("Reps go from 1 to 500."); break;
    case "routes": if (!within(step.count, 1, 20, 0)) return t("Routes go from 1 to 20."); break;
    case "load": if (!within(step.load, 0, 999, -1)) return t("Training load goes from 0 to 999."); break;
    case "hrRecovery": if (!within(step.bpm, 30, 180, 0)) return t("HR recovery goes from 30 to 180 bpm."); break;
    case "elevationGain": if (!within(step.meters, 20, 10_000, 0)) return t("Elevation gain goes from 20 to 10,000 m."); break;
  }
  if (step.sets !== undefined && !within(step.sets, 1, 99, 0)) return t("Sets go from 1 to 99.");
  // A target COROS doesn't keep on such a step is left out when it's saved, so it stops nothing.
  if (writesNoTarget(sport, step)) return null;
  const intensity = step.intensity;
  // An exercise with no target goes as bodyweight, as Training Hub has no "none" there.
  const none = intensity.kind === "none" && bodyweightForNone(sport, step);
  if (intensity.kind !== "kept" && !none && !hubIntensitiesFor(sport, step.kind, stationKindOf(step)).includes(intensity.kind)) {
    return t("That target isn't available for this step.");
  }
  const [paceLow, paceHigh] = PACE_RANGE;
  switch (intensity.kind) {
    case "none": case "kept": case "bodyweight": break;
    case "stroke": if (!intensity.stroke) return t("Pick a stroke."); break;
    case "weight": if (!within(intensity.low, 0, 999.5, -1)) return t("Weight goes from 0 to 999.5."); break;
    case "rpe": if (!within(intensity.low, 1, 10, 0)) return t("RPE goes from 1 to 10."); break;
    case "heartRatePercent": case "thresholdPacePercent": case "effortPacePercent": case "ftpPercent": {
      const { low, high } = intensity;
      if (low === undefined || high === undefined || !(low >= 0) || !(high > low) || high > 500) return t("A custom range needs both ends, low then high.");
      // COROS's own zones are taken as they are; a range of the athlete's own keeps to Training Hub's limits.
      const limits = intensityLimits(intensity.kind);
      if (intensity.zoneId === undefined && limits && (low < limits[0] || high > limits[1])) return t("COROS doesn't take that target.");
      break;
    }
    case "effortPace": {
      const { low, high } = intensity;
      if (low === undefined || high === undefined || low < paceLow || low > paceHigh || high < paceLow || high > paceHigh) return t("Paces go from 2:00 to 24:00 per km.");
      break;
    }
    case "grade":
      if (intensity.gradeOffset !== undefined) {
        if (!within(intensity.gradeOffset, -8, 4, 0)) return t("Relative grades go from −8 to +4.");
      } else if (!HUB_CLIMB_GRADES[intensity.gradeSystem ?? workout.gradeSystem ?? defaultGradeSystem(sport)].includes(intensity.grade ?? "")) {
        return t("Pick a grade.");
      }
      break;
    case "heartRate": case "pace": case "power": case "speed": case "cadence": {
      const { low, high } = intensity;
      if (low === undefined || high === undefined || !(low > 0) || !(high > 0)) return t("Each target needs both ends of its range.");
      if (intensity.kind === "heartRate" && (low < 30 || low > 240 || high < 30 || high > 240)) return t("Heart rate targets go from 30 to 240 bpm.");
      if (intensity.kind === "pace" && (low < paceLow || low > paceHigh || high < paceLow || high > paceHigh)) return t("Paces go from 2:00 to 24:00 per km.");
      const limits = intensityLimits(intensity.kind, sport, stationKindOf(step));
      if (limits && (low < limits[0] || low > limits[1] || high < limits[0] || high > limits[1])) return t("COROS doesn't take that target.");
    }
  }
  return null;
}

/** Planned time, distance and strength sets, counting repeats. Open steps add nothing. */
export function hubTotals(workout: HubWorkout): HubTotals {
  let seconds = 0, meters = 0, sets = 0;
  for (const block of workout.blocks) {
    const times = block.repeats ?? 1;
    for (const step of block.steps) {
      if (step.target === "time") seconds += times * (step.seconds ?? 0);
      if (step.target === "distance") meters += times * (step.meters ?? 0);
      if (isFunctional(step, workout.sport)) sets += times * (step.sets ?? 1);
    }
  }
  return { seconds, meters, sets };
}
