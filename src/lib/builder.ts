/**
 * The Structured workout builder, without the screen: what a workout of each COROS sport is made of, the
 * checks before it is saved, its totals and shape, and the way to and from a COROS workout. What a sport may
 * hold comes from `@/server/hub/rules`, the rules the server checks with; this file only adds what the builder
 * shows that the server can't save yet (percentage targets, effort pace, swim send-offs), and marks it so.
 */
import type {
  HubClimbSystem, HubExercise, HubHeartBasis, HubIntensity, HubIntensityKind, HubSport, HubStepKind, HubStepTarget, HubStroke, HubWorkout, HubWorkoutBlock, HubWorkoutStep,
} from "@/data/hub";
import { thousands } from "@/lib/format";
import { distance, imperial, MILE_M, paceFromInput, paceIn, paceText, paceUnitLabel, swimDistance } from "@/lib/units";
import { msg, t, tx } from "@/lib/i18n";
import { intensityLabel } from "@/lib/hubWorkout";
import {
  formatClock, paceIntensity, parseClock, shapePaths, type Pacing, type ShapeBucket, type ShapeSegment, type Sport, type StepKind, type StepTarget,
  type WorkoutItem, type WorkoutStep,
} from "@/lib/workout";
import { HUB_CLIMB_GRADES, PACE_RANGE, defaultGradeSystem, exerciseStationKind, hubIntensitiesFor, hubTargetsFor, hubWorkoutProblem, isClimb } from "@/server/hub/rules";

/* ───────────── The workout being built ───────────── */

/** A step's kind. `sendOff` is the pool swim send-off, which COROS has and this app can't save yet. */
export type BuilderKind = HubStepKind | "sendOff";
export type BuilderIntensityKind = HubIntensityKind;
export type HeartBasis = HubHeartBasis;

export interface BuilderIntensity extends Omit<HubIntensity, "kind" | "zoneId" | "valueLow" | "valueHigh"> {
  kind: BuilderIntensityKind;
  /** Percentage targets: a zone's key, or "custom" with `low`/`high` as the percentages. */
  zone?: string;
}

export interface BuilderStep {
  type: "step";
  /** This page's own id for the row. */
  id: string;
  /** COROS's id for the step when it was read from COROS; sent back so COROS keeps what this page can't show. */
  coros?: string;
  kind: BuilderKind;
  target: HubStepTarget;
  seconds?: number;
  meters?: number;
  count?: number;
  load?: number;
  bpm?: number;
  intensity: BuilderIntensity;
  name?: string;
  exercise?: HubExercise;
  /** HYROX: a station (an exercise from COROS's list) instead of a run. */
  station?: boolean;
  sets?: number;
  restSeconds?: number;
  /** Send-off: leave every this many seconds. */
  sendOffSeconds?: number;
}

export interface BuilderRepeat {
  type: "repeat";
  id: string;
  coros?: string;
  count: number;
  steps: BuilderStep[];
}

export type BuilderItem = BuilderStep | BuilderRepeat;

export interface BuilderDoc {
  name: string;
  sport: HubSport;
  description: string;
  items: BuilderItem[];
  /** Pool swim: the pool's length in metres. */
  poolLength?: number;
  gradeSystem?: HubClimbSystem;
}

/** The athlete's own numbers, for the "Derived:" line under a percentage target. */
export interface AthleteNumbers {
  maxHr?: number;
  restingHr?: number;
  lthr?: number;
  /** Seconds per km. */
  thresholdPace?: number;
  ftp?: number;
}

export const DEFAULT_NAME = msg("Structured Workout");
export const DESCRIPTION_MAX = 300;
export const DEFAULT_POOL = 25;
/** A new swim's pool, in metres: 25 m, or 25 yd (22.86 m) for an athlete in imperial units. */
export const defaultPool = (): number => (imperial() ? 22.86 : DEFAULT_POOL);
export const REST_CHIPS: readonly number[] = [30, 45, 60, 90, 120];
export const QUICK_DISTANCES: readonly number[] = imperial() ? [3, 5, 6.2, 13.1] : [5, 8, 10, 21.1];

/* ───────────── Sports, kinds, targets, intensities ───────────── */

/** The sports in the order the builder lists them. */
export const SPORTS: readonly { sport: HubSport; label: string }[] = [
  { sport: "run", label: msg("Run") }, { sport: "bike", label: msg("Bike") }, { sport: "swim", label: msg("Pool Swim") },
  { sport: "strength", label: msg("Strength") }, { sport: "trailRun", label: msg("Trail Run") }, { sport: "indoorClimb", label: msg("Indoor Climb") },
  { sport: "bouldering", label: msg("Bouldering") }, { sport: "xcSki", label: msg("XC Ski") }, { sport: "hyrox", label: "HYROX" },
];

/** A sport's name in the app's language. */
export const sportLabel = (sport: HubSport): string => t(SPORTS.find((s) => s.sport === sport)?.label ?? sport);
export const isSport = (value: unknown): value is HubSport => SPORTS.some((s) => s.sport === value);

/** The calendar draws four sports; the rest take the nearest one's colour. */
export function calendarSport(sport: HubSport): Sport {
  if (sport === "bike") return "ride";
  if (sport === "swim") return "swim";
  if (sport === "run" || sport === "trailRun" || sport === "xcSki") return "run";
  return "strength";
}

export const KIND_LABEL: Record<BuilderKind, string> = { warmup: msg("Warm-up"), training: msg("Training"), rest: msg("Rest"), cooldown: msg("Cool-down"), sendOff: msg("Send-off") };

export function kindsFor(sport: HubSport): BuilderKind[] {
  return sport === "swim" ? ["warmup", "training", "rest", "cooldown", "sendOff"] : ["warmup", "training", "rest", "cooldown"];
}

/** Repeat blocks are not offered for strength. */
export const allowsRepeats = (sport: HubSport): boolean => sport !== "strength";

const hubKind = (kind: BuilderKind): HubStepKind => (kind === "sendOff" ? "training" : kind);

/** A step laid out as a card: an exercise with sets, per set and load (a strength exercise, a HYROX station). */
export function isCard(step: BuilderStep, sport: HubSport): boolean {
  return step.kind === "training" && (sport === "strength" || (sport === "hyrox" && step.station === true));
}

export const TARGET_LABEL: Record<HubStepTarget, string> = {
  distance: msg("Distance"), time: msg("Time"), load: msg("Training Load"), open: msg("Open"), hrRecovery: msg("HR Recovery"), elevationGain: msg("Elevation Gain"), reps: msg("Reps"), routes: msg("Routes"),
};
/** What a card's "Per set" is counted in. */
export const PER_SET_LABEL: Partial<Record<HubStepTarget, string>> = { reps: msg("reps"), time: msg("seconds"), distance: msg("metres"), open: msg("to lap button") };
export const OPEN_TEXT = msg("Ends when you press the lap button");

const TARGET_ORDER: readonly HubStepTarget[] = ["reps", "routes", "distance", "time", "load", "open", "hrRecovery", "elevationGain"];

// A station is known by its kind, else by its COROS code (T1397 is wall balls), as the COROS writer knows it.
const stationKind = (step: BuilderStep): number | undefined => (step.station ? exerciseStationKind(step.exercise) : undefined);

/** What a step may end on, in the order the builder lists it. */
export function targetsFor(sport: HubSport, step: Pick<BuilderStep, "kind" | "station" | "exercise">): HubStepTarget[] {
  const allowed = hubTargetsFor(sport, hubKind(step.kind), stationKind(step as BuilderStep));
  // A HYROX station is counted per set; training load is for its runs.
  const list = sport === "hyrox" && step.station ? allowed.filter((x) => x !== "load") : allowed;
  return TARGET_ORDER.filter((x) => list.includes(x));
}

export const INTENSITY_LABEL: Record<BuilderIntensityKind, string> = {
  none: msg("Not set"), heartRate: msg("Heart Rate"), heartRatePercent: msg("% Heart Rate"), thresholdPacePercent: msg("% Threshold Pace"), ftpPercent: "% FTP", pace: msg("Pace"),
  effortPacePercent: msg("% Effort Pace"), effortPace: msg("Effort Pace"), speed: msg("Speed"), power: msg("Power"), cadence: msg("Cadence"), stroke: msg("Stroke"),
  bodyweight: msg("Bodyweight"), weight: msg("Weight"), rpe: "RPE", grade: msg("Grade"), kept: msg("From COROS"),
};

const INTENSITY_ORDER: readonly BuilderIntensityKind[] = [
  "none", "heartRate", "heartRatePercent", "thresholdPacePercent", "ftpPercent", "pace", "effortPacePercent", "effortPace", "speed", "power", "cadence",
  "stroke", "weight", "bodyweight", "rpe", "grade",
];
const PERCENT: readonly BuilderIntensityKind[] = ["heartRatePercent", "thresholdPacePercent", "effortPacePercent", "ftpPercent"];
/** A target given as a percentage of the athlete's own number (a zone, or a custom range). */
export const isPercent = (kind: BuilderIntensityKind): boolean => PERCENT.includes(kind);

/** The targets a step may carry: the server's list for the sport, in the order the editor shows them. */
export function intensitiesFor(sport: HubSport, step: Pick<BuilderStep, "kind" | "station" | "exercise">): BuilderIntensityKind[] {
  const allowed = hubIntensitiesFor(sport, hubKind(step.kind), stationKind(step as BuilderStep));
  return INTENSITY_ORDER.filter((k) => allowed.includes(k));
}

export const STROKES: readonly { stroke: HubStroke; label: string }[] = [
  { stroke: "freestyle", label: msg("Freestyle") }, { stroke: "breaststroke", label: msg("Breaststroke") }, { stroke: "backstroke", label: msg("Backstroke") },
  { stroke: "butterfly", label: msg("Butterfly") }, { stroke: "drills", label: msg("Drills") }, { stroke: "individualMedley", label: msg("Individual Medley") },
  { stroke: "mix", label: msg("Mix") },
];

export const GRADE_SYSTEMS: readonly { system: HubClimbSystem; label: string }[] = [
  { system: "yds", label: "YDS" }, { system: "french", label: msg("French") }, { system: "uiaa", label: "UIAA" },
  { system: "ewbank", label: "Ewbank" }, { system: "vScale", label: "V-Scale" }, { system: "font", label: "Font" },
];

export const gradeSystemOf = (doc: Pick<BuilderDoc, "sport" | "gradeSystem">): HubClimbSystem => doc.gradeSystem ?? defaultGradeSystem(doc.sport);
/** Grades relative to the athlete's onsight grade, easiest first as Training Hub lists them: COROS takes −8 to +4. */
export const GRADE_OFFSETS: readonly number[] = [-8, -7, -6, -5, -4, -3, -2, -1, 0, 1, 2, 3, 4];
/** A relative grade in Training Hub's words: "2 grades easier than onsight", "Onsight Grade", "1 grade harder than onsight". */
export function gradeOffsetText(offset: number): string {
  if (offset === 0) return t("Onsight Grade");
  const n = Math.abs(offset);
  if (offset < 0) return n === 1 ? t("1 grade easier than onsight") : t("{n} grades easier than onsight", { n });
  return n === 1 ? t("1 grade harder than onsight") : t("{n} grades harder than onsight", { n });
}
/** The system a step's grade is in: its own, else the workout's. */
export const stepGradeSystem = (doc: Pick<BuilderDoc, "sport" | "gradeSystem">, intensity: Pick<BuilderIntensity, "gradeSystem">): HubClimbSystem => intensity.gradeSystem ?? gradeSystemOf(doc);
export const gradesOf = (doc: Pick<BuilderDoc, "sport" | "gradeSystem">, intensity: Pick<BuilderIntensity, "gradeSystem"> = {}): readonly string[] => HUB_CLIMB_GRADES[stepGradeSystem(doc, intensity)];
/** The systems a step can be graded in: rock systems for ropes, boulder systems for bouldering, as Training Hub offers them. */
export const stepGradeSystems = (sport: HubSport): readonly HubClimbSystem[] => (sport === "bouldering" ? ["vScale", "font"] : ["yds", "french", "uiaa", "ewbank"]);
/** A step's grade moved to another system: a relative grade stays, a fixed one starts again in the new system. */
export function withStepGradeSystem(doc: Pick<BuilderDoc, "sport" | "gradeSystem">, intensity: BuilderIntensity, system: HubClimbSystem): BuilderIntensity {
  const next: BuilderIntensity = { ...intensity };
  if (system === gradeSystemOf(doc)) delete next.gradeSystem; else next.gradeSystem = system;
  if (next.gradeOffset === undefined) next.grade = midGrade(system);
  return next;
}

/* ───────────── Percentage zones (CorosLink's presets) ───────────── */

/** A zone: `id` is COROS's own number for it (its `intensityCustom`). */
export interface Zone { key: string; label: string; low: number; high: number; id: number }

const HEART_ID: Record<string, number> = { recovery: 6, warmUp: 1, fatBurn: 2, aerobicEndurance: 3, threshold: 4, anaerobic: 5 };
const PACE_ID: Record<string, number> = { recovery: 7, aerobicEndurance: 1, aerobicPower: 2, threshold: 3, anaerobicEndurance: 5, anaerobicPower: 6 };
const FTP_ID: Record<string, number> = { recovery: 1, aerobicEndurance: 2, aerobicPower: 3, threshold: 4, anaerobicEndurance: 5, anaerobicPower: 6, sprint: 7 };
const zones = (rows: [string, string, number, number][], ids: Record<string, number> = HEART_ID): Zone[] => rows.map(([key, label, low, high]) => ({ key, label, low, high, id: ids[key] }));

export const HEART_BASES: readonly { basis: HeartBasis; label: string }[] = [
  { basis: "maxHr", label: msg("% Max Heart Rate") }, { basis: "reserve", label: msg("% Heart Rate Reserve") }, { basis: "lthr", label: msg("% Lactate Threshold HR") },
];

export const HEART_ZONES: Record<HeartBasis, readonly Zone[]> = {
  maxHr: zones([["recovery", msg("Recovery"), 0, 50], ["warmUp", msg("Warm Up"), 51, 60], ["fatBurn", msg("Fat Burn"), 61, 70], ["aerobicEndurance", msg("Aerobic Endurance"), 71, 80], ["threshold", msg("Threshold"), 81, 90], ["anaerobic", msg("Anaerobic"), 91, 100]]),
  reserve: zones([["recovery", msg("Recovery"), 0, 59], ["warmUp", msg("Warm Up"), 60, 74], ["fatBurn", msg("Fat Burn"), 75, 84], ["aerobicEndurance", msg("Aerobic Endurance"), 85, 88], ["threshold", msg("Threshold"), 89, 95], ["anaerobic", msg("Anaerobic"), 96, 100]]),
  lthr: zones([["recovery", msg("Recovery"), 0, 80], ["warmUp", msg("Warm Up"), 81, 90], ["fatBurn", msg("Fat Burn"), 91, 95], ["aerobicEndurance", msg("Aerobic Endurance"), 96, 102], ["threshold", msg("Threshold"), 103, 106], ["anaerobic", msg("Anaerobic"), 107, 120]]),
};
export const PACE_ZONES: readonly Zone[] = zones([["recovery", msg("Recovery"), 0, 77], ["aerobicEndurance", msg("Aerobic Endurance"), 78, 87], ["aerobicPower", msg("Aerobic Power"), 88, 94], ["threshold", msg("Threshold"), 95, 108], ["anaerobicEndurance", msg("Anaerobic Endurance"), 109, 118], ["anaerobicPower", msg("Anaerobic Power"), 119, 200]], PACE_ID);
export const FTP_ZONES: readonly Zone[] = zones([["recovery", msg("Recovery"), 0, 55], ["aerobicEndurance", msg("Aerobic Endurance"), 56, 75], ["aerobicPower", msg("Aerobic Power"), 76, 90], ["threshold", msg("Threshold"), 91, 105], ["anaerobicEndurance", msg("Anaerobic Endurance"), 106, 120], ["anaerobicPower", msg("Anaerobic Power"), 121, 150], ["sprint", msg("Sprint"), 151, 300]], FTP_ID);

export const CUSTOM_ZONE = "custom";

/** The zones a percentage target picks from; empty for every other target. */
export function zonesFor(intensity: BuilderIntensity): readonly Zone[] {
  if (intensity.kind === "heartRatePercent") return HEART_ZONES[intensity.basis ?? "maxHr"];
  if (intensity.kind === "thresholdPacePercent" || intensity.kind === "effortPacePercent") return PACE_ZONES;
  if (intensity.kind === "ftpPercent") return FTP_ZONES;
  return [];
}

/** The percentages a percentage target stands for, or null while a custom range is incomplete. */
export function percentRange(intensity: BuilderIntensity): { low: number; high: number } | null {
  const list = zonesFor(intensity);
  if (list.length === 0) return null;
  if (intensity.zone !== CUSTOM_ZONE) {
    const zone = list.find((z) => z.key === intensity.zone);
    return zone ? { low: zone.low, high: zone.high } : null;
  }
  const { low, high } = intensity;
  return low !== undefined && high !== undefined && low >= 0 && high > low && high <= 300 ? { low, high } : null;
}

/** What a percentage target comes to for this athlete ("124 to 143 bpm"), or null when their number isn't known. */
export function derivedText(intensity: BuilderIntensity, numbers: AthleteNumbers | null): string | null {
  const range = percentRange(intensity);
  if (!range || !numbers) return null;
  const of = (reference: number, percent: number) => Math.round((reference * percent) / 100);
  if (intensity.kind === "heartRatePercent") {
    const basis = intensity.basis ?? "maxHr";
    if (basis === "reserve") {
      const { maxHr, restingHr } = numbers;
      if (!maxHr || !restingHr) return null;
      return t("{low} to {high} bpm", { low: Math.round(restingHr + ((maxHr - restingHr) * range.low) / 100), high: Math.round(restingHr + ((maxHr - restingHr) * range.high) / 100) });
    }
    const reference = basis === "lthr" ? numbers.lthr : numbers.maxHr;
    return reference ? t("{low} to {high} bpm", { low: of(reference, range.low), high: of(reference, range.high) }) : null;
  }
  if (intensity.kind === "ftpPercent") return numbers.ftp ? t("{low} to {high} W", { low: of(numbers.ftp, range.low), high: of(numbers.ftp, range.high) }) : null;
  // A higher percentage of threshold pace is a faster pace: fewer seconds per km.
  if (!numbers.thresholdPace || range.low <= 0) return null;
  return t("{low} to {high} {unit}", { low: formatClock(paceIn((numbers.thresholdPace * 100) / range.high)), high: formatClock(paceIn((numbers.thresholdPace * 100) / range.low)), unit: paceUnitLabel() });
}

/* ───────────── New steps ───────────── */

const midGrade = (system: HubClimbSystem): string => HUB_CLIMB_GRADES[system][Math.floor(HUB_CLIMB_GRADES[system].length / 3)];

/** The target a step gets when its kind of target changes: the values are left for the athlete to fill in. */
export function defaultIntensity(kind: BuilderIntensityKind, doc: Pick<BuilderDoc, "sport" | "gradeSystem">): BuilderIntensity {
  switch (kind) {
    case "heartRatePercent": return { kind, basis: "maxHr", zone: "aerobicEndurance" };
    case "thresholdPacePercent": case "effortPacePercent": case "ftpPercent": return { kind, zone: "aerobicEndurance" };
    case "stroke": return { kind, stroke: "freestyle" };
    case "grade": return { kind, grade: midGrade(gradeSystemOf(doc)) };
    case "rpe": return { kind, low: 5 };
    default: return { kind };
  }
}

/** The values a step gets when what it ends on changes. */
export function defaultTarget(target: HubStepTarget, sport: HubSport, kind: BuilderKind): Partial<BuilderStep> {
  const clear = { seconds: undefined, meters: undefined, count: undefined, load: undefined, bpm: undefined };
  switch (target) {
    case "time": return { ...clear, target, seconds: kind === "rest" ? 60 : sport === "strength" ? 30 : 600 };
    case "distance": return { ...clear, target, meters: sport === "swim" ? 100 : 1000 };
    case "reps": return { ...clear, target, count: 10 };
    case "routes": return { ...clear, target, count: 3 };
    case "load": return { ...clear, target, load: 50 };
    case "hrRecovery": return { ...clear, target, bpm: 120 };
    case "elevationGain": return { ...clear, target, meters: 100 };
    case "open": return { ...clear, target };
  }
}

/**
 * Where an Add button puts a new step or repeat: a warm-up at the top (after any already there), a cool-down at
 * the end, anything else before a cool-down that ends the workout. So a warm-up thought of late never has to be
 * dragged past the rest of the workout.
 */
export function addInPlace(items: readonly BuilderItem[], item: BuilderItem): BuilderItem[] {
  const is = (candidate: BuilderItem | undefined, kind: BuilderKind) => candidate?.type === "step" && candidate.kind === kind;
  let at = items.length;
  if (is(item, "warmup")) { at = 0; while (is(items[at], "warmup")) at += 1; }
  else if (!is(item, "cooldown")) { while (at > 0 && is(items[at - 1], "cooldown")) at -= 1; }
  return [...items.slice(0, at), item, ...items.slice(at)];
}

/** The grade a new climbing step starts with, as in Training Hub: the climb at onsight, every other step two grades easier. */
const climbGrade = (kind: BuilderKind): BuilderIntensity => ({ kind: "grade", gradeOffset: kind === "training" ? 0 : -2 });
/** The routes a new climbing step starts with, as in Training Hub. */
const CLIMB_ROUTES: Record<HubStepKind, number> = { warmup: 2, training: 4, rest: 1, cooldown: 2 };

/**
 * A step ending on something else. A climbing rest follows Training Hub: it carries a grade only while it counts
 * routes, so a timed rest has none and gets its grade back with its routes.
 */
export function withTarget(doc: Pick<BuilderDoc, "sport">, step: BuilderStep, target: HubStepTarget): Partial<BuilderStep> {
  const patch = defaultTarget(target, doc.sport, step.kind);
  if (!isClimb(doc.sport) || step.kind === "sendOff") return patch;
  if (target === "routes") patch.count = CLIMB_ROUTES[step.kind];
  if (step.kind !== "rest" || step.intensity.kind === "kept") return patch;
  if (target !== "routes") return { ...patch, intensity: { kind: "none" } };
  return step.intensity.kind === "none" ? { ...patch, intensity: climbGrade(step.kind) } : patch;
}

/** A fresh step of a kind for a sport. */
export function newStep(id: string, kind: BuilderKind, doc: Pick<BuilderDoc, "sport" | "gradeSystem">, station = false): BuilderStep {
  const sport = doc.sport;
  const intensity: BuilderIntensity = isClimb(sport) ? climbGrade(kind) : { kind: "none" };
  const base = { type: "step" as const, id, kind, intensity };
  const time = (seconds: number): BuilderStep => ({ ...base, target: "time", seconds });
  const distance = (meters: number): BuilderStep => ({ ...base, target: "distance", meters });
  if (kind === "sendOff") return { ...distance(100), sendOffSeconds: 120 };
  if (sport === "strength" || (sport === "hyrox" && station && kind === "training")) {
    if (kind === "training") return { ...base, target: sport === "hyrox" ? "time" : "reps", ...(sport === "hyrox" ? { seconds: 60, station: true } : { count: 10 }), sets: sport === "hyrox" ? 1 : 3, restSeconds: 60 };
    return time(kind === "rest" ? 60 : 300);
  }
  // Every climbing step counts routes to begin with, as Training Hub's do.
  if (isClimb(sport)) return { ...base, target: "routes", count: CLIMB_ROUTES[kind] };
  if (kind === "rest") return time(sport === "swim" ? 20 : 60);
  if (sport === "swim") return distance(kind === "warmup" ? 400 : kind === "cooldown" ? 200 : 100);
  if (sport === "run" || sport === "trailRun") return distance(kind === "training" ? 1000 : 2000);
  return time(600);
}

/** What a new workout of a sport opens with: warm-up, training and cool-down, or one exercise for strength. `ids` needs three. */
export function starterItems(doc: Pick<BuilderDoc, "sport" | "gradeSystem">, ids: readonly [string, string, string]): BuilderItem[] {
  if (doc.sport === "strength") return [newStep(ids[0], "training", doc)];
  return [newStep(ids[0], "warmup", doc), newStep(ids[1], "training", doc), newStep(ids[2], "cooldown", doc)];
}

export function newDoc(sport: HubSport, ids: readonly [string, string, string]): BuilderDoc {
  const doc: BuilderDoc = { name: "", sport, description: "", items: [], ...(sport === "swim" ? { poolLength: defaultPool() } : {}), ...(isClimb(sport) ? { gradeSystem: defaultGradeSystem(sport) } : {}) };
  return { ...doc, items: starterItems(doc, ids) };
}

/** A fresh repeat: four rounds of a training step and a rest. `ids` is [block, training, rest]. */
export function newRepeat(ids: readonly [string, string, string], doc: Pick<BuilderDoc, "sport" | "gradeSystem">): BuilderRepeat {
  return { type: "repeat", id: ids[0], count: 4, steps: [newStep(ids[1], "training", doc), newStep(ids[2], "rest", doc)] };
}

/** One run by distance, with a pace when one is given: what Quick training plans. */
export function quickRunDoc(name: string, km: number, paceSeconds: number | null, id: string): BuilderDoc {
  const intensity: BuilderIntensity = paceSeconds ? { kind: "pace", low: paceSeconds, high: paceSeconds } : { kind: "none" };
  return { name: name.trim() || t("Quick Run"), sport: "run", description: "", items: [{ type: "step", id, kind: "training", target: "distance", meters: Math.round(km * 1000), intensity }] };
}

/**
 * The same workout as another sport. A step keeps what the new sport allows and is made afresh where it
 * doesn't; a sport without repeats gets each block's steps once. `nextId` makes ids for remade steps.
 */
export function fitToSport(doc: BuilderDoc, sport: HubSport, nextId: () => string): BuilderDoc {
  if (sport === doc.sport) return doc;
  const next: BuilderDoc = { name: doc.name, sport, description: doc.description, items: [] };
  if (sport === "swim") next.poolLength = doc.poolLength ?? defaultPool();
  if (isClimb(sport)) next.gradeSystem = defaultGradeSystem(sport);
  const fit = (step: BuilderStep): BuilderStep => {
    const kind = kindsFor(sport).includes(step.kind) ? step.kind : "training";
    const fresh: BuilderStep = { ...newStep(step.id, kind, next), ...(step.name !== undefined ? { name: step.name } : {}) };
    const plain: BuilderStep = { type: "step", id: step.id, kind, target: step.target, seconds: step.seconds, meters: step.meters, count: step.count, load: step.load, bpm: step.bpm, ...(step.name !== undefined ? { name: step.name } : {}), intensity: step.intensity };
    if (isCard(fresh, sport) || isCard(step, doc.sport) || !targetsFor(sport, plain).includes(plain.target)) return fresh;
    // Distances are typed in metres for the pool and in kilometres elsewhere: keep the number sensible.
    if (plain.target === "distance" && (sport === "swim") !== (doc.sport === "swim")) return fresh;
    if (!intensitiesFor(sport, plain).includes(plain.intensity.kind)) return { ...plain, intensity: fresh.intensity };
    // Ropes and boulders are graded in different systems: a fixed grade starts again, a relative one loses its own system.
    if (plain.intensity.kind === "grade") {
      if (plain.intensity.gradeOffset === undefined) return { ...plain, intensity: fresh.intensity };
      const { gradeSystem: _own, ...rest } = plain.intensity;
      return { ...plain, intensity: rest };
    }
    return plain;
  };
  next.items = doc.items.flatMap((item): BuilderItem[] => {
    if (item.type === "step") return [fit(item)];
    return allowsRepeats(sport) ? [{ type: "repeat", id: item.id, count: item.count, steps: item.steps.map(fit) }] : item.steps.map(fit);
  });
  if (next.items.length === 0) next.items = starterItems(next, [nextId(), nextId(), nextId()]);
  return next;
}

/**
 * The same step as another kind (`station` for a HYROX station). It keeps what it ends on and its target where
 * the new kind allows them, and starts afresh when it turns into, or stops being, an exercise with sets.
 */
export function withKind(doc: Pick<BuilderDoc, "sport" | "gradeSystem">, step: BuilderStep, kind: BuilderKind, station = false): BuilderStep {
  const fresh: BuilderStep = { ...newStep(step.id, kind, doc, station), ...(step.coros ? { coros: step.coros } : {}) };
  if (isCard(step, doc.sport) !== isCard(fresh, doc.sport)) return fresh;
  const next: BuilderStep = { ...step, kind };
  delete next.station; delete next.sendOffSeconds;
  if (fresh.station) next.station = true;
  if (fresh.sendOffSeconds !== undefined) next.sendOffSeconds = step.sendOffSeconds ?? fresh.sendOffSeconds;
  if (kind !== "training") { delete next.exercise; delete next.sets; delete next.restSeconds; }
  if (!targetsFor(doc.sport, next).includes(next.target)) Object.assign(next, defaultTarget(fresh.target, doc.sport, kind), { seconds: fresh.seconds, meters: fresh.meters, count: fresh.count });
  if (next.intensity.kind !== "kept" && !intensitiesFor(doc.sport, next).includes(next.intensity.kind)) next.intensity = fresh.intensity;
  return next;
}

/** The workout graded in another climbing system: every grade starts again in the new one. */
export function withGradeSystem(doc: BuilderDoc, system: HubClimbSystem): BuilderDoc {
  // Every step follows: one graded in its own system comes back to the workout's.
  const regrade = (s: BuilderStep): BuilderStep => {
    if (s.intensity.kind !== "grade") return s;
    if (s.intensity.gradeOffset === undefined) return { ...s, intensity: defaultIntensity("grade", { sport: doc.sport, gradeSystem: system }) };
    const { gradeSystem: _own, ...rest } = s.intensity;
    return { ...s, intensity: rest };
  };
  return { ...doc, gradeSystem: system, items: doc.items.map((item) => (item.type === "step" ? regrade(item) : { ...item, steps: item.steps.map(regrade) })) };
}

/** Every step in the order it is listed, a repeat's steps once. */
export function listSteps(items: readonly BuilderItem[]): BuilderStep[] {
  return items.flatMap((item) => (item.type === "step" ? [item] : item.steps));
}

/* ───────────── To and from COROS ───────────── */

const everyStep = listSteps;

/** What a percentage range comes to for this athlete (bpm, seconds per km fast end first, or watts), when their number is known. */
export function percentValues(intensity: BuilderIntensity, numbers: AthleteNumbers | null | undefined): { low: number; high: number } | null {
  const range = percentRange(intensity);
  if (!range || !numbers) return null;
  if (intensity.kind === "heartRatePercent") {
    const basis = intensity.basis ?? "maxHr";
    if (basis === "reserve") {
      const { maxHr, restingHr } = numbers;
      return maxHr && restingHr ? { low: Math.round(restingHr + ((maxHr - restingHr) * range.low) / 100), high: Math.round(restingHr + ((maxHr - restingHr) * range.high) / 100) } : null;
    }
    const reference = basis === "lthr" ? numbers.lthr : numbers.maxHr;
    return reference ? { low: Math.round((reference * range.low) / 100), high: Math.round((reference * range.high) / 100) } : null;
  }
  if (intensity.kind === "ftpPercent") return numbers.ftp ? { low: Math.round((numbers.ftp * range.low) / 100), high: Math.round((numbers.ftp * range.high) / 100) } : null;
  // A higher percentage of threshold pace is a faster pace: fewer seconds per km.
  if (!numbers.thresholdPace || range.low <= 0) return null;
  return { low: (numbers.thresholdPace * 100) / range.high, high: (numbers.thresholdPace * 100) / range.low };
}

function toHubIntensity(intensity: BuilderIntensity, numbers?: AthleteNumbers | null): HubIntensity {
  const kind = intensity.kind;
  const out: HubIntensity = { kind };
  if (isPercent(kind)) {
    const range = percentRange(intensity);
    if (range) { out.low = range.low; out.high = range.high; }
    if (kind === "heartRatePercent") out.basis = intensity.basis ?? "maxHr";
    // One of COROS's own zones goes with its number; a custom range has none.
    const zone = intensity.zone === CUSTOM_ZONE ? undefined : zonesFor(intensity).find((z) => z.key === intensity.zone);
    if (zone) out.zoneId = zone.id;
    const values = percentValues(intensity, numbers);
    if (values) { out.valueLow = values.low; out.valueHigh = values.high; }
    return out;
  }
  if (["heartRate", "pace", "effortPace", "power", "speed", "cadence"].includes(kind)) { out.low = intensity.low; out.high = intensity.high; }
  if (kind === "weight" || kind === "rpe") out.low = intensity.low;
  if (kind === "stroke") out.stroke = intensity.stroke;
  if (kind === "grade") {
    if (intensity.gradeOffset !== undefined) out.gradeOffset = intensity.gradeOffset;
    else out.grade = intensity.grade;
    if (intensity.gradeSystem) out.gradeSystem = intensity.gradeSystem;
  }
  for (const key of ["low", "high", "stroke", "grade"] as const) if (out[key] === undefined) delete out[key];
  return out;
}

function toHubStep(step: BuilderStep, sport: HubSport, numbers?: AthleteNumbers | null): HubWorkoutStep {
  const out: HubWorkoutStep = { ...(step.coros ? { id: step.coros } : {}), kind: hubKind(step.kind), target: step.target, intensity: toHubIntensity(step.intensity, numbers) };
  if (step.target === "time" && step.seconds !== undefined) out.seconds = step.seconds;
  if ((step.target === "distance" || step.target === "elevationGain") && step.meters !== undefined) out.meters = step.meters;
  if ((step.target === "reps" || step.target === "routes") && step.count !== undefined) out.count = step.count;
  if (step.target === "load" && step.load !== undefined) out.load = step.load;
  if (step.target === "hrRecovery" && step.bpm !== undefined) out.bpm = step.bpm;
  const card = isCard(step, sport);
  const exercise = step.kind === "training" ? step.exercise : undefined;
  if (exercise) out.exercise = exercise;
  const name = step.name?.trim();
  if (name && name !== exercise?.name) out.name = name;
  if (card) {
    out.sets = step.sets ?? 1;
    out.restSeconds = step.restSeconds ?? 60;
  }
  return out;
}

/** What in the workout the server can't write to COROS yet, in words; empty when all of it can go. */
export function docUnwired(doc: BuilderDoc): string[] {
  const found = new Set<string>();
  for (const step of everyStep(doc.items)) {
    if (step.kind === "sendOff") found.add(t("Send-off steps"));
    // A target only COROS can show survives an edit of the same workout, not a copy onto another day.
    if (step.intensity.kind === "kept" && !step.coros) found.add(t("Targets only the COROS app can show"));
  }
  return [...found];
}

/** The workout as COROS takes it. Only for a workout with nothing in `docUnwired`. */
export function docToHub(doc: BuilderDoc, numbers?: AthleteNumbers | null): HubWorkout {
  const blocks: HubWorkoutBlock[] = doc.items.map((item) =>
    item.type === "step"
      ? { repeats: null, steps: [toHubStep(item, doc.sport, numbers)] }
      : { ...(item.coros ? { id: item.coros } : {}), repeats: item.count, steps: item.steps.map((s) => toHubStep(s, doc.sport, numbers)) });
  return {
    name: doc.name.trim() || DEFAULT_NAME, sport: doc.sport, description: doc.description.trim().slice(0, DESCRIPTION_MAX), blocks,
    ...(isClimb(doc.sport) ? { gradeSystem: gradeSystemOf(doc) } : {}),
    ...(doc.sport === "swim" && doc.poolLength ? { poolLength: doc.poolLength } : {}),
  };
}

/** A COROS target as the builder holds it: a percentage that is one of COROS's zones by the zone's key, any other as a custom range. */
function fromHubIntensity(intensity: HubIntensity): BuilderIntensity {
  const { zoneId, valueLow: _low, valueHigh: _high, ...rest } = intensity;
  if (!isPercent(intensity.kind)) return rest;
  const zone = zonesFor(rest).find((z) => z.id === zoneId && z.low === intensity.low && z.high === intensity.high);
  if (!zone) return { ...rest, zone: CUSTOM_ZONE };
  const { low: _from, high: _to, ...named } = rest;
  return { ...named, zone: zone.key };
}

/** A COROS workout for the builder. `keepIds` false makes a new workout of it (a library workout planned afresh). */
/**
 * HYROX's stations in COROS's list, one a station in COROS's order (1 SkiErg … 8 wall balls): known by their kind, else
 * by their code, as the COROS writer knows them. Where two rows are the same station, the step's own pick stands, then
 * the row COROS gave a kind.
 */
export function hyroxStations(catalog: readonly HubExercise[], current?: string): HubExercise[] {
  const rank = (e: HubExercise) => (current !== undefined && e.id === current ? 2 : (e.kind ?? 0) > 0 ? 1 : 0);
  const byKind = new Map<number, HubExercise>();
  for (const e of catalog) {
    const kind = exerciseStationKind(e);
    if (!kind) continue;
    const had = byKind.get(kind);
    if (!had || rank(e) > rank(had)) byKind.set(kind, e);
  }
  return [...byKind].sort((a, b) => a[0] - b[0]).map(([, e]) => e);
}

export function docFromHub(workout: HubWorkout, nextId: () => string, keepIds = true): BuilderDoc {
  const step = (s: HubWorkoutStep): BuilderStep => {
    const out: BuilderStep = { type: "step", id: nextId(), kind: s.kind, target: s.target, intensity: fromHubIntensity(s.intensity) };
    if (keepIds && s.id) out.coros = s.id;
    for (const key of ["seconds", "meters", "count", "load", "bpm", "sets", "restSeconds"] as const) if (s[key] !== undefined) out[key] = s[key];
    if (s.name) out.name = s.name;
    if (s.exercise) out.exercise = s.exercise;
    // A station has sets even while an inline draft is still waiting for an exercise.
    if (workout.sport === "hyrox" && s.kind === "training" && ((exerciseStationKind(s.exercise) ?? 0) > 0 || (!s.exercise && s.sets !== undefined && s.restSeconds !== undefined))) out.station = true;
    return out;
  };
  const items: BuilderItem[] = workout.blocks.flatMap((block): BuilderItem[] => {
    if (block.repeats === null || block.repeats === undefined) return block.steps.map(step);
    return [{ type: "repeat", id: nextId(), ...(keepIds && block.id ? { coros: block.id } : {}), count: block.repeats, steps: block.steps.map(step) }];
  });
  return {
    name: workout.name, sport: workout.sport, description: workout.description ?? "", items,
    ...(workout.sport === "swim" ? { poolLength: workout.poolLength ?? defaultPool() } : {}),
    ...(isClimb(workout.sport) ? { gradeSystem: workout.gradeSystem ?? defaultGradeSystem(workout.sport) } : {}),
  };
}

/* ───────────── Workouts saved by the first builder ───────────── */

const LEGACY_SPORT: Record<Sport, HubSport> = { run: "run", ride: "bike", swim: "swim", strength: "strength" };
const LEGACY_KIND: Record<StepKind, HubStepKind> = { warmup: "warmup", work: "training", recovery: "rest", rest: "rest", cooldown: "cooldown" };

/**
 * A workout saved by the first builder (time or distance steps, a pace or a heart rate zone) as a builder
 * workout. A zone becomes its heart rate range from `zones`, the zones it was planned with.
 */
export function legacyDoc(workout: { name: string; sport: Sport; items: readonly WorkoutItem[] }, zoneList: readonly { zone: number; low: number; high: number }[], nextId: () => string): BuilderDoc {
  const sport = LEGACY_SPORT[workout.sport] ?? "run";
  const doc: BuilderDoc = { name: workout.name, sport, description: "", items: [], ...(sport === "swim" ? { poolLength: defaultPool() } : {}) };
  const intensity = (target: StepTarget, step: BuilderStep): BuilderIntensity => {
    let made: BuilderIntensity = { kind: "none" };
    if (target.type === "pace") made = { kind: "pace", low: target.fast, high: target.slow };
    if (target.type === "hr") {
      const zone = zoneList.find((z) => z.zone === target.zone);
      if (zone) made = { kind: "heartRate", low: zone.low, high: zone.high };
    }
    return intensitiesFor(sport, step).includes(made.kind) ? made : { kind: "none" };
  };
  const convert = (s: WorkoutStep): BuilderStep => {
    const step: BuilderStep = { type: "step", id: nextId(), kind: LEGACY_KIND[s.kind] ?? "training", target: s.length.type, intensity: { kind: "none" } };
    if (s.length.type === "time") step.seconds = s.length.seconds;
    else step.meters = s.length.metres;
    if (s.label) step.name = s.label;
    if (isCard(step, sport)) { step.sets = 1; step.restSeconds = 60; }
    if (!targetsFor(sport, step).includes(step.target)) return { ...newStep(step.id, step.kind, doc), ...(step.name ? { name: step.name } : {}) };
    step.intensity = intensity(s.target, step);
    return step;
  };
  doc.items = workout.items.flatMap((item): BuilderItem[] => {
    if (item.type === "step") return [convert(item)];
    return allowsRepeats(sport) ? [{ type: "repeat", id: nextId(), count: item.count, steps: item.steps.map(convert) }] : item.steps.map(convert);
  });
  return doc;
}

/** One target in words, for a calendar line or Coach: "Heart Rate 124–143 bpm", "% Heart Rate · Fat Burn". */
export function intensityText(intensity: BuilderIntensity): string {
  if (!isPercent(intensity.kind) && intensity.kind !== "effortPace") return intensity.kind === "kept" ? t(INTENSITY_LABEL.kept) : intensityLabel(toHubIntensity(intensity));
  if (intensity.kind === "effortPace") return intensity.low && intensity.high ? t("Effort Pace {range}", { range: formatPaceRange(intensity.low, intensity.high) }) : t(INTENSITY_LABEL.effortPace);
  const range = percentRange(intensity);
  const zone = zonesFor(intensity).find((z) => z.key === intensity.zone);
  const label = t(INTENSITY_LABEL[intensity.kind]);
  return zone ? `${label} · ${t(zone.label)}` : range ? `${label} · ${range.low}-${range.high}%` : label;
}

/**
 * The workout as the first builder's steps, for the parts of the app that still read those (Coach, the
 * calendar's week totals); null when it has anything they can't hold (another sport, sets, an open step).
 */
export function docToLegacy(doc: BuilderDoc): WorkoutItem[] | null {
  if (!(doc.sport === "run" || doc.sport === "trailRun" || doc.sport === "bike" || doc.sport === "swim")) return null;
  let ok = true;
  const convert = (s: BuilderStep): WorkoutStep => {
    if (s.kind === "sendOff" || !(s.target === "time" || s.target === "distance")) ok = false;
    const kind: StepKind = s.kind === "warmup" ? "warmup" : s.kind === "cooldown" ? "cooldown" : s.kind === "rest" ? (s.target === "distance" ? "recovery" : "rest") : "work";
    const i = s.intensity;
    const target: StepTarget = i.kind === "none" ? { type: "none" } : i.kind === "pace" && i.low && i.high ? { type: "pace", fast: i.low, slow: i.high } : { type: "kept", label: intensityText(i) };
    const metres = s.meters ?? 0;
    return {
      type: "step", id: s.id, kind, target,
      length: s.target === "time" ? { type: "time", seconds: s.seconds ?? 0 } : { type: "distance", metres, unit: doc.sport === "swim" || metres < 1000 ? "m" : "km" },
      ...(s.name ? { label: s.name } : {}),
    };
  };
  const items = doc.items.map((item): WorkoutItem => (item.type === "step" ? convert(item) : { type: "repeat", id: item.id, count: item.count, steps: item.steps.map(convert) }));
  return ok ? items : null;
}

/* ───────────── Checks ───────────── */

/**
 * Why a step isn't ready, or null. The limits are the server's own (`hubWorkoutProblem`). `browser` is a
 * workout that stays in this browser: there a typed exercise name stands in for one from COROS's list.
 */
export function stepProblem(doc: BuilderDoc, step: BuilderStep, browser = false): string | null {
  const sport = doc.sport;
  const i = step.intensity;
  if (i.kind === "effortPace") {
    if (!(i.low && i.high && i.low >= PACE_RANGE[0] && i.high <= PACE_RANGE[1] && i.low <= i.high)) return t("Paces go from {fast} to {slow}, fast to slow.", { fast: paceText(PACE_RANGE[0]), slow: paceText(PACE_RANGE[1]) });
  } else if (isPercent(i.kind) && !percentRange(i)) return t("A custom range needs both ends, low then high.");
  // An exercise with no target goes to COROS as bodyweight, so "none" is fine on a card.
  if (!intensitiesFor(sport, step).includes(i.kind) && i.kind !== "kept" && !(i.kind === "none" && isCard(step, sport))) return t("That target isn't available for this step.");
  if (step.kind === "sendOff" && !(step.sendOffSeconds && step.sendOffSeconds >= 1 && step.sendOffSeconds <= 3600)) return t("A send-off needs its time.");
  const named = Boolean(step.name?.trim());
  if (isCard(step, sport)) {
    if (!step.exercise && !(browser && named) && !step.coros) return sport === "hyrox" ? t("Pick a station.") : t("Pick an exercise for each strength step.");
    if (!(step.restSeconds === undefined || (step.restSeconds >= 0 && step.restSeconds <= 3600))) return t("Rest between sets goes from 0 to 3600 seconds.");
  }
  const alone: HubWorkout = { name: "x", sport, description: "", blocks: [{ repeats: null, steps: [toHubStep(step, sport)] }], ...(isClimb(sport) ? { gradeSystem: gradeSystemOf(doc) } : {}) };
  return hubWorkoutProblem(alone, () => step.coros !== undefined || (browser && named));
}

export interface Check { ok: boolean; text: string }

/** The Checks list: what is missing, or that every step is ready. */
export function docChecks(doc: BuilderDoc, browser = false): Check[] {
  const checks: Check[] = [];
  const first = doc.items[0], last = doc.items[doc.items.length - 1];
  if (doc.sport !== "strength") {
    if (!(first?.type === "step" && first.kind === "warmup")) checks.push({ ok: false, text: t("Add a warm-up before the hard work") });
    if (!(last?.type === "step" && last.kind === "cooldown")) checks.push({ ok: false, text: t("Add a cool-down at the end") });
  }
  if (doc.description.trim().length > DESCRIPTION_MAX) checks.push({ ok: false, text: t("Shorten the description to {n} characters", { n: DESCRIPTION_MAX }) });
  const pending = pendingCount(doc, browser);
  checks.push(pending > 0
    ? { ok: false, text: pending === 1 ? t("1 block needs a value") : t("{n} blocks need a value", { n: pending }) }
    : { ok: true, text: t("Every step is ready for the watch") });
  return checks;
}

/** How many blocks (steps, and repeats with a bad count or no steps) still need a value. */
export function pendingCount(doc: BuilderDoc, browser = false): number {
  let pending = everyStep(doc.items).filter((s) => stepProblem(doc, s, browser) !== null).length;
  for (const item of doc.items) {
    if (item.type === "repeat" && (item.steps.length === 0 || !(Number.isInteger(item.count) && item.count >= 1 && item.count <= 99))) pending += 1;
  }
  if (doc.items.length === 0) pending += 1;
  return pending;
}

/** Whether the workout can be scheduled: something in it, and nothing waiting for a value. */
export const docReady = (doc: BuilderDoc, browser = false): boolean => pendingCount(doc, browser) === 0 && doc.description.trim().length <= DESCRIPTION_MAX;

/* ───────────── Totals and shape ───────────── */

const LEGACY_PACING: Partial<Record<HubSport, Sport>> = { run: "run", trailRun: "run", bike: "ride", swim: "swim" };

/** The usual paces to estimate with for a sport, when the athlete's are known. */
export function pacingFor(sport: HubSport, all: Record<Sport, Pacing> | null): Pacing | null {
  const key = LEGACY_PACING[sport];
  return all && key ? all[key] : null;
}

const middle = (i: BuilderIntensity): number | null => (i.low !== undefined && i.high !== undefined && i.low > 0 && i.high > 0 ? (i.low + i.high) / 2 : null);

/** The pace a step is expected at (seconds per km): its own pace or speed, else the athlete's usual for that kind. */
function expectedPace(step: BuilderStep, pacing: Pacing | null): number | null {
  const i = step.intensity, mid = middle(i);
  if ((i.kind === "pace" || i.kind === "effortPace") && mid) return mid;
  if (i.kind === "speed" && mid) return 3600 / mid;
  if (!pacing) return null;
  if (step.kind === "rest") return pacing.easyPace;
  return pacing.zonePace[Math.min(step.kind === "training" ? 2 : 1, pacing.zonePace.length - 1)] ?? null;
}

const setsOf = (step: BuilderStep, sport: HubSport): number => (isCard(step, sport) ? Math.max(1, step.sets ?? 1) : 1);

/** Seconds a step takes, null when it can't be known (an open step, a distance with no pace to go by). */
export function stepSeconds(step: BuilderStep, sport: HubSport, pacing: Pacing | null): { seconds: number; estimated: boolean } | null {
  const sets = setsOf(step, sport);
  const rests = isCard(step, sport) ? (sets - 1) * (step.restSeconds ?? 0) : 0;
  if (step.target === "time" && step.seconds !== undefined) return { seconds: sets * step.seconds + rests, estimated: false };
  if (step.target === "distance" && step.meters !== undefined) {
    const pace = expectedPace(step, pacing);
    return pace ? { seconds: sets * (step.meters / 1000) * pace + rests, estimated: true } : null;
  }
  return null;
}

/** Metres a step covers: its distance, or its time at its own pace or speed target (nothing for a rest spent standing). */
export function stepMeters(step: BuilderStep, sport: HubSport): { meters: number; estimated: boolean } {
  if (step.target === "distance") return { meters: setsOf(step, sport) * (step.meters ?? 0), estimated: false };
  if (step.target !== "time" || step.kind === "rest" || isCard(step, sport) || isClimb(sport) || sport === "strength") return { meters: 0, estimated: false };
  const pace = expectedPace(step, null);
  return pace && step.seconds ? { meters: (step.seconds / pace) * 1000, estimated: true } : { meters: 0, estimated: false };
}

export interface DocTotals {
  /** Null when a step's time can't be known. */
  seconds: number | null;
  /** The time leans on a pace, not only on timed steps. */
  secondsEstimated: boolean;
  meters: number;
  metersEstimated: boolean;
  /** Timed rests, for the pool. */
  restSeconds: number;
  /** Rows, a repeat's steps counted once. */
  steps: number;
  repeats: number;
  exercises: number;
  sets: number;
  /** Reps of every set; open and timed sets add nothing. */
  reps: number;
  routes: number;
}

export function docTotals(doc: BuilderDoc, pacing: Pacing | null): DocTotals {
  const tot: DocTotals = { seconds: 0, secondsEstimated: false, meters: 0, metersEstimated: false, restSeconds: 0, steps: 0, repeats: 0, exercises: 0, sets: 0, reps: 0, routes: 0 };
  for (const item of doc.items) {
    const times = item.type === "repeat" ? Math.max(0, Math.min(99, Math.floor(item.count) || 0)) : 1;
    if (item.type === "repeat") tot.repeats += 1;
    for (const step of item.type === "repeat" ? item.steps : [item]) {
      tot.steps += 1;
      const s = stepSeconds(step, doc.sport, pacing);
      if (!s) tot.seconds = null;
      else if (tot.seconds !== null) { tot.seconds += times * s.seconds; tot.secondsEstimated ||= s.estimated; }
      const m = stepMeters(step, doc.sport);
      tot.meters += times * m.meters;
      tot.metersEstimated ||= m.estimated && m.meters > 0;
      if (step.kind === "rest" && step.target === "time") tot.restSeconds += times * (step.seconds ?? 0);
      if (isCard(step, doc.sport)) {
        const sets = setsOf(step, doc.sport);
        tot.exercises += 1;
        tot.sets += times * sets;
        if (step.target === "reps") tot.reps += times * sets * (step.count ?? 0);
      }
      if (step.target === "routes") tot.routes += times * (step.count ?? 0);
    }
  }
  return tot;
}

/** A distance as the sport writes it: metres (or yards) in the pool, kilometres (or miles) elsewhere. */
export function distanceText(meters: number, sport: HubSport): string {
  return sport === "swim" ? swimDistance(meters) : distance(meters);
}

/** What a repeat block comes to, all its rounds together: its distance, else its time. */
export function repeatText(block: BuilderRepeat, doc: BuilderDoc, pacing: Pacing | null): string {
  const tot = docTotals({ ...doc, items: [block] }, pacing);
  if (tot.meters > 0) return distanceText(tot.meters, doc.sport);
  return tot.seconds ? formatClock(tot.seconds) : "";
}

/** One line for a table or the calendar: "49:56 · 9.60 km", "2,400 m", "5 exercises · 17 sets". */
export function docSummary(doc: BuilderDoc, pacing: Pacing | null): string {
  const tot = docTotals(doc, pacing);
  if (doc.sport === "strength") {
    return `${tot.exercises === 1 ? t("1 exercise") : t("{n} exercises", { n: tot.exercises })} · ${tot.sets === 1 ? t("1 set") : t("{n} sets", { n: tot.sets })}`;
  }
  if (doc.sport === "swim" && tot.meters > 0) return distanceText(tot.meters, "swim");
  const parts: string[] = [];
  if (tot.seconds) parts.push(formatClock(tot.seconds));
  if (tot.meters >= 1) parts.push(distanceText(tot.meters, doc.sport));
  if (tot.routes > 0) parts.push(tot.routes === 1 ? tx("climbing", "1 route") : tx("climbing", "{n} routes", { n: tot.routes }));
  return parts.join(" · ") || (tot.steps === 1 ? t("1 step") : t("{n} steps", { n: tot.steps }));
}

/** The line under a card's sets: "24 reps in total". */
export function setsText(step: BuilderStep): string {
  const sets = Math.max(1, step.sets ?? 1);
  if (step.target === "open") return t("Each set ends when you press the lap button");
  if (step.target === "reps" && step.count) return t("{n} reps in total", { n: sets * step.count });
  if (step.target === "time" && step.seconds) return t("About {time} in total", { time: formatClock(sets * step.seconds + (sets - 1) * (step.restSeconds ?? 0)) });
  if (step.target === "distance" && step.meters) return t("{n} m in total", { n: thousands(sets * step.meters) });
  return "";
}

const BUCKET: Record<BuilderKind, ShapeBucket> = { warmup: "easy", cooldown: "easy", training: "hard", rest: "rest", sendOff: "rest" };

/** How tall a step stands in the shape, 0 to 1. */
function stepHeight(step: BuilderStep, pacing: Pacing | null): number {
  const i = step.intensity, mid = middle(i);
  if ((i.kind === "pace" || i.kind === "effortPace") && mid && pacing) return paceIntensity(mid, pacing);
  const list = zonesFor(i);
  const at = list.findIndex((z) => z.key === i.zone);
  if (at >= 0) return 0.3 + (0.65 * at) / Math.max(1, list.length - 1);
  if (step.kind === "training") return 0.78;
  if (step.kind === "rest" || step.kind === "sendOff") return step.target === "distance" ? 0.28 : 0.15;
  return 0.42;
}

export interface DocShape {
  paths: Record<ShapeBucket, string>;
  /** Labels under the drawing, left to right; empty when the steps have no common measure. */
  ticks: string[];
  /** What the widths are: each step's time, its distance, or one width per step. */
  basis: "time" | "distance" | "steps";
}

/** The drawing: a bar per step, as wide as its share of the time (or the distance) and as tall as its effort. */
export function docShape(doc: BuilderDoc, pacing: Pacing | null): DocShape {
  const rounds = doc.items.map((item) => (item.type === "repeat" ? Array.from({ length: Math.max(0, Math.min(99, Math.floor(item.count) || 0)) }, () => item.steps).flat() : [item]));
  const all = rounds.flat();
  const timed = all.map((s) => stepSeconds(s, doc.sport, pacing)?.seconds ?? null);
  const far = all.map((s) => stepMeters(s, doc.sport).meters);
  const basis: DocShape["basis"] = all.length > 0 && doc.sport !== "swim" && timed.every((v) => v !== null && v > 0) ? "time" : far.some((m) => m > 0) ? "distance" : "steps";
  const width = (k: number) => (basis === "time" ? timed[k] ?? 0 : basis === "distance" ? far[k] : 1);
  const segs: ShapeSegment[] = all.map((s, k) => ({ bucket: BUCKET[s.kind], seconds: width(k), intensity: stepHeight(s, pacing) })).filter((s) => s.seconds > 0);
  let k = 0;
  const spans = rounds.map((steps) => steps.reduce((sum) => sum + width(k++), 0));
  const total = spans.reduce((a, b) => a + b, 0);
  const marks = basis === "steps" || !(total > 0) ? [] : spans.length >= 3 ? [0, spans[0], total - spans[spans.length - 1], total] : [0, total];
  const text = (v: number) => (basis === "time" ? formatClock(v) : distanceText(v, doc.sport));
  return { paths: shapePaths(segs), ticks: marks.filter((v, n) => n === 0 || Math.round(v) > Math.round(marks[n - 1])).map(text), basis };
}

/** The drawing in words, for people who can't see it. */
export function shapeLabel(doc: BuilderDoc): string {
  if (doc.items.length === 0) return t("Effort through the workout: no steps yet");
  const one = (s: BuilderStep) => t(KIND_LABEL[s.kind]).toLowerCase();
  const then = (steps: string[]) => steps.reduce((a, b) => t("{a} then {b}", { a, b }));
  const rows = doc.items.map((item) => (item.type === "step" ? one(item) : t("{n} times {steps}", { n: item.count, steps: item.steps.length ? then(item.steps.map(one)) : "" })));
  return t("Effort through the workout: {steps}", { steps: rows.join(", ") });
}

/* ───────────── Text boxes ───────────── */

/** "4:30-4:40/km" (or "/mi" in imperial) from seconds per km, fast to slow. */
export function formatPaceRange(low: number, high: number): string {
  return `${formatClock(paceIn(low))}-${formatClock(paceIn(high))}${paceUnitLabel()}`;
}

/**
 * Reads "4:30-4:40/km", "4:30 – 4:40" or one pace ("5:30"), typed per km or per mile as the units say, as seconds
 * per km; null when it isn't a pace range, fast to slow.
 */
export function parsePaceRange(text: string): { low: number; high: number } | null {
  // A typed "/km" or "/mi" says the unit; without one it's the page's.
  const suffix = /\/\s*(km|mi)\s*$/i.exec(text.trim())?.[1]?.toLowerCase();
  const perKm = (v: number) => (suffix === "km" ? v : suffix === "mi" ? v / (MILE_M / 1000) : paceFromInput(v));
  const parts = text.trim().replace(/\s*\/\s*(km|mi)\s*$/i, "").split(/\s*(?:-|–|—|to)\s*/i).filter((p) => p !== "");
  if (parts.length < 1 || parts.length > 2 || parts.some((p) => !p.includes(":"))) return null;
  const [low, high] = parts.map((p) => { const v = parseClock(p); return v == null ? v : perKm(v); });
  const slow = high ?? low;
  if (low == null || slow == null || low < 60 || slow > 3600 || low > slow) return null;
  return { low, high: slow };
}

/** Reads a whole or decimal number inside `low`…`high`; null otherwise. `step` snaps to a grid (0.5 kg). */
export function parseNumber(text: string, low: number, high: number, step = 0): number | null {
  const s = text.trim().replace(",", ".");
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  const value = step > 0 ? Math.round(parseFloat(s) / step) * step : parseFloat(s);
  return value >= low && value <= high ? value : null;
}
