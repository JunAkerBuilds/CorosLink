// Synced `activity` and `activity.detail` items → the Activities table and the activity page.
import { climbOf, supportsElevation } from "@/lib/activityElevation";
import type {
  Activity, ActivityDetail, ActivityExtras, ChartScales, Lap, RecordRow, RoutePoint, Sport, Streams, StrengthExercise, StrengthSession, Stroke, SwimData, Thresholds,
  ZoneTime,
} from "@/data/activities";
import { formatDistance, paceUnit, recordPace, scalesFor } from "@/lib/activities";
import { hrZonesFromWatch, maxHrFor, muscleWork, relativeEffort, weekShare } from "@/lib/activityDetail";
import { sampleClock, sampleTimer } from "@/lib/recordingClock";
import { bestEfforts, clockAlong } from "@/lib/bestEfforts";
import { clock } from "@/lib/format";
import { msg, t } from "@/lib/i18n";
import { bestFamily } from "./bests";
import { projectRoute, SPORT_TITLE } from "./geo";
import gymMuscles from "./gymMuscles.json";
import gymExercises from "./gymExercises.json";
import {
  refToDate, type ActivityDetailBody, type NativeActivity, type NativeGymWorkout, type NativeSport, type NativeStrengthCorrection, type RefDate, type SwimStrokeName,
  type SyncBodies, type ViewStrengthBody, type ViewTrainingBody,
} from "./native";
import { correctedSets, type CorrectedSet } from "./strengthCorrections";

/** The family each sport is filtered, coloured and paced under. Every sport on foot reads as pace per km. */
export const SPORT_FAMILY: Record<NativeSport, Sport> = {
  run: "Run", indoorRun: "Run", trailRun: "Run", track: "Run", walk: "Walk", hike: "Hike",
  bike: "Ride", indoorBike: "Ride",
  poolSwim: "Swim", openWater: "Swim",
  strength: "Strength",
  cardio: "Other", ski: "Other", row: "Other", multisport: "Other", other: "Other",
};

/** The route drawing's box (ActivityRouteMap) and the air kept around the route inside it. */
export const ROUTE_BOX = { width: 760, height: 420, pad: 40 } as const;

/** Below this speed (m/s) a sample counts as standing still, so a stop does not send the pace chart off to infinity. */
const STOPPED_MPS = { "min/km": 0.3, "min/100m": 0.2 } as const;

const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const positive = (v: unknown): number | null => (finite(v) && v > 0 ? v : null);
const pad2 = (v: number) => String(v).padStart(2, "0");

/** A phone date as the screen's local `YYYY-MM-DDTHH:MM`. */
export function localStart(ref: RefDate): string {
  const d = refToDate(ref);
  return `${String(d.getFullYear()).padStart(4, "0")}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

/** One table row. Null for an activity without a start time: it has no place in a table ordered and grouped by date. */
export function activityFromNative(id: string, n: NativeActivity): Activity | null {
  if (!finite(n.start)) return null;
  const sport = SPORT_FAMILY[n.sport] ?? "Other";
  const title = SPORT_TITLE[n.sport] ?? SPORT_TITLE.other;
  const row: Activity = {
    id,
    start: localStart(n.start),
    name: typeof n.name === "string" && n.name.trim() ? n.name : t(title),
    sport,
    distanceM: positive(n.distanceMeters),
    durationS: positive(n.durationSeconds) ?? 0,
    avgHr: positive(n.averageHR),
    maxHr: positive(n.maxHR),
    supportsElevation: supportsElevation(n),
    elevationGainM: climbOf(n),
    cadence: positive(n.averageCadence),
    load: finite(n.trainingLoad) ? n.trainingLoad : null,
  };
  if (positive(n.calories) != null) row.calories = n.calories;
  if (positive(n.averagePower) != null) row.avgPowerW = n.averagePower;
  if (title !== sport) row.sportName = title;
  return row;
}

/** Every activity with a start time, newest first. */
export function activitiesFromItems(items: readonly { id: string; body: NativeActivity }[]): Activity[] {
  return items
    .map((item) => activityFromNative(item.id, item.body))
    .filter((a): a is Activity => a != null)
    .sort((a, b) => (a.start < b.start ? 1 : a.start > b.start ? -1 : a.id < b.id ? 1 : a.id > b.id ? -1 : 0));
}

/**
 * Speed in m/s as the chart's pace: seconds per km on foot, seconds per 100 m in the water, km/h on a bike.
 * A sample standing still shows the slowest moving pace of the recording (0 km/h on a bike).
 */
export function paceFromSpeed(sport: Sport, speedMps: readonly number[]): number[] | null {
  const unit = paceUnit(sport);
  if (!unit) return null;
  if (unit === "km/h") return speedMps.map((v) => (v > 0 ? v * 3.6 : 0));
  const per = unit === "min/km" ? 1000 : 100;
  const stopped = STOPPED_MPS[unit];
  let slowest = Infinity;
  for (const v of speedMps) if (v >= stopped && v < slowest) slowest = v;
  if (!Number.isFinite(slowest)) return null;
  return speedMps.map((v) => per / (v >= stopped ? v : slowest));
}

/** Metres covered at each sample of a recording over time, from its speed, ending at `totalM` when that is known. */
export function distanceFromSpeed(seconds: readonly number[], speedMps: readonly number[], totalM: number | null): number[] | null {
  const out: number[] = [0];
  for (let i = 1; i < seconds.length; i++) {
    out.push(out[i - 1] + ((Math.max(0, speedMps[i - 1]) + Math.max(0, speedMps[i])) / 2) * Math.max(0, seconds[i] - seconds[i - 1]));
  }
  const end = out[out.length - 1];
  if (!(end > 0)) return null;
  const factor = totalM != null ? totalM / end : 1;
  return out.map((d) => d * factor);
}

type LapBody = NonNullable<ActivityDetailBody["laps"]>[number];

function lapsFrom(rows: readonly LapBody[] | undefined, useElevation: boolean): Lap[] {
  if (!Array.isArray(rows)) return [];
  return rows
    .filter((l) => l != null && finite(l.durationS))
    .map((l, k) => {
      const lap: Lap = {
        n: Number.isInteger(l.n) ? l.n : k + 1,
        distanceM: positive(l.distanceM),
        durationS: l.durationS,
        avgHr: positive(l.avgHr),
        maxHr: positive(l.maxHr),
        cadence: positive(l.cadence),
        elevationM: useElevation && finite(l.elevationM) ? l.elevationM : null,
      };
      if (typeof l.name === "string" && l.name.trim()) lap.name = l.name;
      return lap;
    });
}

function streamsFrom(activity: Activity, body: ActivityDetailBody["streams"]): Streams | null {
  if (!body || !Array.isArray(body.x) || body.x.length < 2 || !body.x.every(finite)) return null;
  const n = body.x.length;
  // Phones write null where a sensor dropped out. A stream is drawn when at least half its samples are numbers;
  // each gap takes the nearest reading before it (or the first reading, at the start).
  const stream = (values: unknown): number[] | null => {
    if (!Array.isArray(values) || values.length < n) return null;
    const cut = values.slice(0, n);
    const first = cut.find(finite);
    if (first === undefined || cut.filter(finite).length * 2 < n) return null;
    let last = first as number;
    return cut.map((v) => (finite(v) ? (last = v) : last));
  };
  const axis = body.axis === "time" ? "time" : "distance";
  const speed = stream(body.speedMps);
  const streams: Streams = {
    axis,
    x: body.x,
    pace: speed ? paceFromSpeed(activity.sport, speed) : null,
    hr: stream(body.hr),
    elevation: activity.supportsElevation === false ? null : stream(body.elevationM),
    cadence: stream(body.cadence),
    power: stream(body.powerW),
  };
  if (axis === "distance") {
    const elapsed = sampleClock(body.elapsedS, n), timer = sampleTimer(body, n, elapsed);
    if (elapsed) streams.elapsedS = elapsed;
    if (timer) streams.timerS = timer;
  }
  // Running dynamics, in the units the page charts them in; left off when not recorded.
  const groundContact = stream(body.groundContactMs), verticalOsc = stream(body.verticalOscillationCm), stride = stream(body.strideM);
  if (groundContact) streams.groundContact = groundContact;
  if (verticalOsc) streams.verticalOsc = verticalOsc;
  if (stride) streams.stride = stride;
  if (!streams.elapsedS && !streams.timerS && !streams.pace && !streams.hr && !streams.elevation && !streams.power && !streams.cadence && !groundContact && !verticalOsc && !stride) return null;
  if (axis === "time" && speed) streams.distance = distanceFromSpeed(body.x, speed, activity.distanceM);
  return streams;
}

/** `scalesFor`, with the elevation chart starting just under the lowest point instead of at sea level. */
function scalesOf(streams: Streams): ChartScales {
  const scales = scalesFor(streams);
  if (!streams.elevation) return scales;
  let lo = Infinity, hi = -Infinity;
  for (const v of streams.elevation) { if (v < lo) lo = v; if (v > hi) hi = v; }
  return { ...scales, elevation: [Math.floor((lo - 5) / 5) * 5, Math.ceil((hi + 5) / 5) * 5] };
}

function zonesFrom(rows: ActivityDetailBody["zones"]): ZoneTime[] {
  if (!Array.isArray(rows)) return [];
  return rows
    .filter((z) => z != null && finite(z.zone) && finite(z.seconds))
    .map((z) => ({ zone: z.zone, fromBpm: finite(z.fromBpm) ? z.fromBpm : null, toBpm: finite(z.toBpm) ? z.toBpm : null, seconds: z.seconds }));
}

/** What else the person's synced items say about one activity. */
export interface DetailContext {
  /** Every activity, for the week's shares. */
  all?: readonly Activity[];
  training?: ViewTrainingBody;
  /** The gym log matched to a strength activity, with when the activity started. */
  gym?: { workout: NativeGymWorkout; start: RefDate; names: Record<string, string> };
  /** The athlete's correction to the sets the watch logged, and the gym log's exercise names. */
  correction?: NativeStrengthCorrection;
  names?: Record<string, string>;
  /** Every strength workout's effort from its sets, by activity id, for this one's to rank among. */
  setScores?: ReadonlyMap<string, number>;
}

export function thresholdsFrom(view: ViewTrainingBody | undefined): Thresholds {
  const th: Thresholds = {};
  if (!view) return th;
  if (positive(view.thresholdHr) != null) th.hr = view.thresholdHr;
  if (positive(view.maxHr) != null) th.maxHr = view.maxHr;
  if (positive(view.thresholdPaceSecPerKm) != null) th.paceSPerKm = view.thresholdPaceSecPerKm;
  if (positive(view.ftp) != null) th.ftp = view.ftp;
  return th;
}

/** The phone's personal bests that were set in this activity. */
export function recordsFor(id: string, view: ViewTrainingBody | undefined): RecordRow[] {
  return (view?.bests ?? [])
    .filter((b) => b != null && b.activityId === id && finite(b.seconds) && finite(b.meters) && b.meters > 0)
    .map((b) => ({ what: b.name, rank: t("Personal best"), value: clock(b.seconds, 2), pace: recordPace(b.seconds, b.meters), best: true }));
}

/**
 * The quickest 400 m, 1 km, mile, 5 km and longer inside a run, worked out from its recording, each set against
 * the phone's personal best for that distance: "Personal best" when this run holds it, else how far off it is.
 */
export function effortsFor(activity: Activity, body: ActivityDetailBody | undefined, streams: Streams | null, view: ViewTrainingBody | undefined): RecordRow[] {
  const raw = body?.streams;
  if (activity.sport !== "Run" || !raw || !Array.isArray(raw.x) || raw.x.length < 2) return [];
  let tm: number[] | null, d: number[] | null;
  if (raw.axis === "time") { tm = raw.x; d = streams?.distance ?? null; }
  else { d = raw.x; tm = clockAlong(raw.x, raw.elapsedS, raw.speedMps); }
  if (!tm || !d) return [];
  const bests = (view?.bests ?? []).filter((b) => b != null && bestFamily(b.sport) === "run" && finite(b.seconds) && finite(b.meters) && b.meters > 0);
  return bestEfforts(tm, d).map((e) => {
    const pb = bests.find((b) => Math.abs(b.meters - e.metres) <= e.metres * 0.01);
    const mine = pb?.activityId === activity.id;
    const seconds = mine && pb ? pb.seconds : e.seconds;
    const rank = mine ? t("Personal best") : pb ? (seconds <= pb.seconds ? t("Faster than your best") : t("{time} off your best", { time: clock(seconds - pb.seconds, 2) })) : "";
    return { what: t(e.name), rank, value: clock(seconds, 2), pace: recordPace(seconds, e.metres), ...(mine ? { best: true } : {}) };
  });
}

/** How far a logged workout may start or end outside the watch's recording and still be the same session. */
const GYM_SLACK_S = 300;

/** The logged gym workout that overlaps a strength activity the most, as the phone pairs them. */
export function gymMatcher(workouts: readonly NativeGymWorkout[]): (activity: NativeActivity) => NativeGymWorkout | null {
  // Preserve the phone's first-match tie break even with overlapping or out-of-order entries.
  const sorted = workouts.map((workout, index) => ({ workout, index })).filter((r) => finite(r.workout.start))
    .sort((a, b) => a.workout.start - b.workout.start);
  let last = -Infinity;
  const latestEnd = sorted.map(({ workout: w }) => last = Math.max(last, finite(w.end) ? w.end : w.start + 1));
  return (activity) => {
    if (!finite(activity.start) || activity.sport !== "strength") return null;
    const from = activity.start - GYM_SLACK_S, to = activity.start + (positive(activity.durationSeconds) ?? 0) + GYM_SLACK_S;
    let lo = 0, hi = sorted.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (latestEnd[mid] <= from) lo = mid + 1;
      else hi = mid;
    }
    let best: NativeGymWorkout | null = null, most = 0, rank = Infinity;
    for (let i = lo; i < sorted.length && sorted[i].workout.start < to; i++) {
      const { workout: w, index } = sorted[i];
      const overlap = Math.min(to, finite(w.end) ? w.end : w.start + 1) - Math.max(from, w.start);
      if (overlap > most || (overlap > 0 && overlap === most && index < rank)) {
        most = overlap; rank = index; best = w;
      }
    }
    return best;
  };
}

export function matchGymWorkout(activity: NativeActivity, workouts: readonly NativeGymWorkout[]): NativeGymWorkout | null {
  if (!finite(activity.start) || activity.sport !== "strength") return null;
  const from = activity.start - GYM_SLACK_S, to = activity.start + (positive(activity.durationSeconds) ?? 0) + GYM_SLACK_S;
  let best: NativeGymWorkout | null = null, most = 0;
  for (const w of workouts) {
    if (!finite(w.start)) continue;
    const overlap = Math.min(to, finite(w.end) ? w.end : w.start + 1) - Math.max(from, w.start);
    if (overlap > most) { most = overlap; best = w; }
  }
  return best;
}

const MUSCLE_TITLE: Record<string, string> = {
  abs: msg("Abs"), abductors: msg("Abductors"), adductors: msg("Adductors"), biceps: msg("Biceps"), calves: msg("Calves"), chest: msg("Chest"),
  forearms: msg("Forearms"), glutes: msg("Glutes"), hamstrings: msg("Hamstrings"), lats: msg("Lats"), lowerBack: msg("Lower back"),
  obliques: msg("Obliques"), quads: msg("Quads"), shoulders: msg("Shoulders"), traps: msg("Traps"), triceps: msg("Triceps"), upperBack: msg("Upper back"),
};
/** A muscle group's title on screen ("upperBack" → "Upper back"). */
export const muscleTitle = (key: string) => (MUSCLE_TITLE[key] ? t(MUSCLE_TITLE[key]) : key.charAt(0).toUpperCase() + key.slice(1));
type MuscleEntry = { m: [string, number][]; k?: string };
const EXERCISE_MUSCLES = gymMuscles.exercises as unknown as Record<string, MuscleEntry | undefined>;

/** A logged gym workout as the strength page's exercises, with set times counted from the activity's start. */
export function strengthFromGym(workout: NativeGymWorkout, start: RefDate, names: Record<string, string>): StrengthSession | null {
  const worked: { workingSets: number; muscles: [string, number][] }[] = [];
  let known = true;
  const exercises: StrengthExercise[] = [];
  for (const entry of workout.entries ?? []) {
    const done = (entry.sets ?? []).filter((set) => set != null && set.doneAt != null);
    if (done.length === 0) continue;
    const info = EXERCISE_MUSCLES[entry.exerciseID];
    const ex: StrengthExercise = {
      name: names[entry.exerciseID] ?? entry.exerciseID.replace(/-/g, " ").replace(/^./, (c) => c.toUpperCase()),
      sets: done.map((set) => ({
        weightKg: positive(set.weightKg), reps: positive(set.reps), seconds: positive(set.seconds),
        endS: finite(set.doneAt) ? set.doneAt - start : null, ...(set.kind === "warmUp" ? { warmUp: true } : {}),
      })),
    };
    if (info?.k === "b") ex.bodyweight = true;
    exercises.push(ex);
    const working = ex.sets.filter((x) => !x.warmUp).length;
    if (!info) known = known && working === 0;
    else worked.push({ workingSets: working, muscles: info.m });
  }
  if (exercises.length === 0) return null;
  const session: StrengthSession = { exercises };
  // Muscles are only listed when every exercise is one the app's own table knows; a partial list would mislead.
  if (known && worked.length > 0) session.muscles = muscleWork(worked).map((m) => ({ ...m, key: m.name, name: muscleTitle(m.name) }));
  return session;
}

/** FIT's exercise_category names, as a watch's strength sets carry them. */
const EXERCISE_CATEGORY: Record<number, string> = {
  0: msg("Bench press"), 1: msg("Calf raise"), 2: msg("Cardio"), 3: msg("Carry"), 4: msg("Chop"), 5: msg("Core"), 6: msg("Crunch"),
  7: msg("Curl"), 8: msg("Deadlift"), 9: msg("Flye"), 10: msg("Hip raise"), 11: msg("Hip stability"), 12: msg("Hip swing"),
  13: msg("Hyperextension"), 14: msg("Lateral raise"), 15: msg("Leg curl"), 16: msg("Leg raise"), 17: msg("Lunge"), 18: msg("Olympic lift"),
  19: msg("Plank"), 20: msg("Plyo"), 21: msg("Pull-up"), 22: msg("Push-up"), 23: msg("Row"), 24: msg("Shoulder press"),
  25: msg("Shoulder stability"), 26: msg("Shrug"), 27: msg("Sit-up"), 28: msg("Squat"), 29: msg("Whole body"), 30: msg("Triceps extension"),
  31: msg("Warm-up"), 32: msg("Run"),
};
const FIT_WARM_UP = 31, FIT_WHOLE_BODY = 29;
/**
 * The app's muscle family of each FIT exercise_category, in FIT's order. Whole body (29) has none: a COROS watch
 * logs every set of a strength workout as whole body when it wasn't told the exercise, leg days included, so its
 * muscles can't be told from it.
 */
const FIT_FAMILY = [
  "benchPress", "calfRaise", "cardio", "carry", "chop", "core", "crunch", "curl", "deadlift", "flye", "hipRaise", "hipStability",
  "hipSwing", "hyperextension", "lateralRaise", "legCurl", "legRaise", "lunge", "olympicLift", "plank", "plyo", "pullUp", "pushUp",
  "row", "shoulderPress", "shoulderStability", "shrug", "sitUp", "squat", null, "tricepsExtension", "warmUp",
] as const;
const FAMILY_MUSCLES = gymMuscles.families as unknown as Record<string, [string, number][] | undefined>;

/**
 * What a set of the watch's (corrected by the athlete or not) is: its family, the planned exercise's name the watch
 * logged (`name`) and, when the athlete picked one, its exercise.
 */
interface WatchExercise { category?: number; name?: string; exerciseID?: string; exerciseName?: string }
interface WatchRun extends WatchExercise { superset?: number; sets: CorrectedSet[] }

/**
 * The working sets in the order they were done, each run of one exercise together; in one of the plan's supersets,
 * where exercises take turns, every set of each exercise together, in the order each was first done.
 */
function watchRuns(sets: readonly CorrectedSet[]): WatchRun[] {
  const runs: WatchRun[] = [];
  const same = (run: WatchRun, set: CorrectedSet) =>
    run.category === set.category && run.name === set.name && run.exerciseID === set.exerciseID && run.exerciseName === set.exerciseName && run.superset === set.superset;
  for (const set of sets) {
    let run: WatchRun | undefined;
    if (set.superset != null) for (let k = runs.length - 1; k >= 0 && runs[k].superset === set.superset && !run; k--) { if (same(runs[k], set)) run = runs[k]; }
    else if (runs.length && same(runs[runs.length - 1], set)) run = runs[runs.length - 1];
    if (run) run.sets.push(set);
    else {
      runs.push({
        ...(set.category != null ? { category: set.category } : {}), ...(set.name ? { name: set.name } : {}), ...(set.exerciseID ? { exerciseID: set.exerciseID } : {}),
        ...(set.exerciseName ? { exerciseName: set.exerciseName } : {}), ...(set.superset != null ? { superset: set.superset } : {}), sets: [set],
      });
    }
  }
  return runs;
}

/** A FIT exercise category's name, in the app's language: "Squat"; "Exercise" for one FIT doesn't name. */
export const categoryName = (category: number | undefined) => (category != null && EXERCISE_CATEGORY[category] ? t(EXERCISE_CATEGORY[category]) : t("Exercise"));

/**
 * An exercise's name: the one the athlete picked, else the gym log's for its id, else the planned one the watch logged,
 * else its family's. A picked or planned name is an English one, so it reads in the app's language where the app has it.
 */
const watchExerciseName = (x: WatchExercise, names: Readonly<Record<string, string>>) =>
  (x.exerciseName ? t(x.exerciseName) : undefined) ?? (x.exerciseID ? names[x.exerciseID] : undefined) ?? (x.name ? t(x.name) : undefined) ?? categoryName(x.category);

/** Not a working set: one the watch logged as a warm-up, or done in the plan's warm-up or cool-down. */
const easy = (set: CorrectedSet) => set.category === FIT_WARM_UP || set.phase != null;

/**
 * The muscles an exercise works: the gym log's exercise's, else its family's. Whole body names none unless the athlete
 * picked an exercise filed under it, as a phone does.
 */
function watchMuscles(x: WatchExercise): [string, number][] | undefined {
  const own = x.exerciseID ? EXERCISE_MUSCLES[x.exerciseID]?.m : undefined;
  if (own) return own;
  const family = x.category != null ? FIT_FAMILY[x.category] : undefined;
  if (family) return FAMILY_MUSCLES[family];
  return x.category === FIT_WHOLE_BODY && x.exerciseID ? FAMILY_MUSCLES.totalBody : undefined;
}

/**
 * The sets the watch logged for a strength workout (`sets` of its detail, read from the FIT file) with the athlete's
 * correction on them, as the strength page's exercises: a run of sets of one exercise is one exercise. Null when there
 * are none. Muscles are listed when every exercise with working sets names its muscles, as with the gym log.
 */
export function strengthFromWatch(
  sets: ActivityDetailBody["sets"], correction?: NativeStrengthCorrection, names: Readonly<Record<string, string>> = {},
): StrengthSession | null {
  const worked: { workingSets: number; muscles: [string, number][] }[] = [];
  let known = true;
  const exercises = watchRuns(correctedSets(sets, correction)).map((run): StrengthExercise => {
    const ex: StrengthExercise = {
      name: watchExerciseName(run, names),
      ...(run.superset != null ? { superset: run.superset } : {}),
      sets: run.sets.map((set) => ({
        weightKg: positive(set.weightKg), reps: positive(set.reps), seconds: set.untimed ? null : set.durationS, endS: set.untimed ? null : set.startS + set.durationS,
        ...(easy(set) ? { warmUp: true } : {}),
      })),
    };
    if (run.exerciseID && EXERCISE_MUSCLES[run.exerciseID]?.k === "b") ex.bodyweight = true;
    const working = ex.sets.filter((x) => !x.warmUp).length;
    const muscles = watchMuscles(run);
    if (muscles) worked.push({ workingSets: working, muscles });
    else known = known && working === 0;
    return ex;
  });
  if (!exercises.length) return null;
  const session: StrengthSession = { exercises };
  const muscles = known ? muscleWork(worked) : [];
  if (muscles.length) session.muscles = muscles.map((m) => ({ ...m, key: m.name, name: muscleTitle(m.name) }));
  return session;
}

/** The gym log's exercise names: the phone's, with the athlete's own exercises (`gym.meta`). */
export function exerciseNames(view: { get(collection: "view.strength", id: string): ViewStrengthBody | undefined; get(collection: "gym.meta", id: string): SyncBodies["gym.meta"] | undefined }): Record<string, string> {
  const names: Record<string, string> = {};
  for (const x of view.get("gym.meta", "me")?.customExercises ?? []) if (x && typeof x.id === "string" && typeof x.name === "string" && x.name) names[x.id] = x.name;
  return { ...names, ...(view.get("view.strength", "me")?.exerciseNames ?? {}) };
}

const LIBRARY = gymExercises as unknown as { i: string; n: string; f: number }[];
/** Each family's name as words ("pullUp" → "pull up"), longest first: what to look for in an exercise's name. */
const FAMILY_WORDS = (FIT_FAMILY.filter((f): f is NonNullable<typeof f> => f != null && f !== "warmUp" && f !== "cardio"))
  .map((f) => [f, f.replace(/[A-Z]/g, (c) => ` ${c.toLowerCase()}`)] as const)
  .sort((a, b) => b[1].length - a[1].length);
const plain = (name: string) => name.trim().toLowerCase().replace(/[-_]+/g, " ").replace(/\s+/g, " ");

/**
 * The muscles an exercise known only by its name works, as gymMuscles.json gives them: the athlete's own exercise of
 * that name (`names`, id → name), else the library's exercise of that name, else the family its name names ("Barbell
 * row" → row). Undefined when none fits.
 */
export function namedExerciseMuscles(name: string, names: Record<string, string> = {}): [string, number][] | undefined {
  const wanted = plain(name);
  if (!wanted) return undefined;
  for (const [id, n] of Object.entries(names)) if (plain(n) === wanted && EXERCISE_MUSCLES[id]?.m) return EXERCISE_MUSCLES[id]!.m;
  const known = LIBRARY.find((x) => plain(x.n) === wanted);
  if (known) return EXERCISE_MUSCLES[known.i]?.m ?? FAMILY_MUSCLES[FIT_FAMILY[known.f] ?? ""];
  const words = ` ${wanted.replace(/[^a-z ]/g, " ")} `;
  const family = FAMILY_WORDS.find(([, w]) => words.includes(` ${w} `) || words.includes(` ${w}s `));
  return family ? FAMILY_MUSCLES[family[0]] : undefined;
}

/** The id a planned exercise or a FIT exercise category goes by when the watch's sets stand in for a gym log entry. */
const watchExerciseId = (x: WatchExercise) => (x.name ? `watch:${x.name}` : `watch-${x.category ?? "exercise"}`);

/**
 * A strength activity as a gym log workout, from the sets the watch logged with the athlete's correction on them (no
 * entries when it logged none), for the Strength screen's table and totals when the gym log has no workout for it.
 * `names` gets its exercises' names.
 */
export function gymWorkoutFromWatch(
  id: string, activity: NativeActivity, body: ActivityDetailBody | undefined, names: Record<string, string>, correction?: NativeStrengthCorrection,
): NativeGymWorkout | null {
  if (activity.sport !== "strength" || !finite(activity.start)) return null;
  const start = activity.start;
  const entries = watchRuns(correctedSets(body?.sets, correction)).map((run, k) => {
    const exerciseID = run.exerciseID ?? watchExerciseId(run);
    names[exerciseID] ??= watchExerciseName(run, names);
    return {
      id: `${id}-${k}`, exerciseID, ...(run.superset != null ? { superset: run.superset } : {}),
      sets: run.sets.map((set, n) => ({
        id: `${id}-${k}-${n}`, kind: easy(set) ? "warmUp" as const : "normal" as const,
        ...(positive(set.weightKg) != null ? { weightKg: set.weightKg } : {}),
        ...(positive(set.reps) != null ? { reps: set.reps } : {}),
        ...(set.untimed ? { untimed: true as const } : { seconds: set.durationS }), doneAt: start + set.startS + set.durationS,
      })),
    };
  });
  return {
    id, start, end: start + (positive(activity.durationSeconds) ?? 0), entries,
    ...(typeof activity.name === "string" && activity.name.trim() ? { name: activity.name } : {}),
  };
}

/** Where a recording's sets and the athlete's correction of them are read from. */
export interface WatchSetsReader { detail(id: string): ActivityDetailBody | undefined; correction(id: string): NativeStrengthCorrection | undefined }

/** A store's recordings and corrections, as `watchGymWorkouts` reads them. */
export const watchSetsOf = (view: {
  get(collection: "activity.detail", id: string): ActivityDetailBody | undefined; get(collection: "strength.correction", id: string): NativeStrengthCorrection | undefined;
}): WatchSetsReader => ({ detail: (id) => view.get("activity.detail", id), correction: (id) => view.get("strength.correction", id) });

/**
 * The strength activities the gym log has no workout for (`logged` finds the one it has), as workouts of the sets the
 * watch logged (`gymWorkoutFromWatch`): one for each, with no entries when the watch logged none. The Strength screen,
 * the activity page, the workout editor and Coach all count them so. `names` gets their exercises' names.
 */
export function watchGymWorkouts(
  activities: Iterable<{ id: string; body: NativeActivity }>, logged: (activity: NativeActivity) => NativeGymWorkout | null,
  read: WatchSetsReader, names: Record<string, string>,
): NativeGymWorkout[] {
  const out: NativeGymWorkout[] = [];
  for (const a of activities) {
    if (a.body.sport !== "strength" || logged(a.body)) continue;
    const workout = gymWorkoutFromWatch(a.id, a.body, read.detail(a.id), names, read.correction(a.id));
    if (workout) out.push(workout);
  }
  return out;
}

/**
 * The activity page for a row and its `activity.detail` body. Without a body (the phone has not read the
 * recording yet) there are no laps, charts, route or zones: only the row and what the other items say about it.
 */
export function detailFromBody(activity: Activity, body: ActivityDetailBody | undefined, context: DetailContext = {}): ActivityDetail {
  const detail = recordingFromBody(activity, body);
  // A phone summary can hold wall time. Use the FIT timer for the page's totals as well as its rows.
  const timer = detail.streams?.timerS?.at(-1);
  if (timer != null && timer !== activity.durationS) {
    activity = { ...activity, durationS: timer };
    detail.activity = activity;
  }
  const thresholds = thresholdsFrom(context.training);
  if (Object.keys(thresholds).length > 0) detail.thresholds = thresholds;
  const watchZones = hrZonesFromWatch(context.training?.hrZones?.zones);
  if (watchZones) detail.watchZones = watchZones;
  const week = context.all ? weekShare(activity, context.all) : null;
  if (week) detail.week = week;
  const extras: ActivityExtras = {};
  const elapsed = detail.streams?.elapsedS?.at(-1);
  if (elapsed != null && elapsed > activity.durationS) extras.elapsedS = elapsed;
  const efforts = effortsFor(activity, body, detail.streams, context.training);
  const records = efforts.length > 0 ? efforts : recordsFor(activity.id, context.training);
  if (records.length > 0) extras.records = records;
  // The phone's gym log names the exercises; without one, the sets the watch logged.
  const strength = (context.gym ? strengthFromGym(context.gym.workout, context.gym.start, context.gym.names) : null) ?? strengthFromWatch(body?.sets, context.correction, context.names);
  if (strength) extras.strength = strength;
  if (context.all) {
    const maxHr = maxHrFor(thresholds.maxHr, thresholds.hr, context.all);
    const effort = relativeEffort({ activity, streams: detail.streams, all: context.all, maxHr, exercises: strength?.exercises, setScores: context.setScores });
    if (effort) extras.relativeEffort = effort;
  }
  const swim = activity.sport === "Swim" ? swimFromBody(body, activity.distanceM) : null;
  if (swim) extras.swim = swim;
  if (Object.keys(extras).length > 0) detail.extras = extras;
  return detail;
}

const STROKES: Record<SwimStrokeName, Stroke> = {
  freestyle: "Freestyle", backstroke: "Backstroke", breaststroke: "Breaststroke", butterfly: "Butterfly", drill: "Drill", medley: "Medley", mixed: "Medley",
};

/**
 * A pool swim's lengths as its swim cards read them, from the lengths its FIT file gave: each length's rest is the gap
 * from its end to the next one's start (none after the last). The pool is the file's, else the distance over the
 * lengths; null without lengths or with a pool shorter than 10 m or longer than 100 m.
 */
export function swimFromBody(body: ActivityDetailBody | undefined, distanceM: number | null): SwimData | null {
  const given = body?.lengths;
  const raw = (Array.isArray(given) ? given : []).filter((l) => l != null && finite(l.durationS) && l.durationS > 0);
  if (raw.length === 0) return null;
  const metres = positive(distanceM);
  const poolM = positive(body?.poolM) ?? (metres != null ? metres / raw.length : null);
  if (poolM == null || poolM < 10 || poolM > 100) return null;
  return {
    poolM,
    lengths: raw.map((l, k) => {
      const next = raw[k + 1];
      // FIT keeps times to the millisecond; rounding there only drops the sum's float noise.
      const rest = next && finite(next.startS) && finite(l.startS) ? Math.round((next.startS - l.startS - l.durationS) * 1000) / 1000 : 0;
      return { stroke: STROKES[l.stroke as SwimStrokeName] ?? "Freestyle", seconds: l.durationS, strokes: positive(l.strokes), restAfterS: Math.max(0, rest) };
    }),
  };
}

function recordingFromBody(activity: Activity, body: ActivityDetailBody | undefined): ActivityDetail {
  if (!body) return { activity, laps: [], steps: null, streams: null, scales: null, route: null, zones: [] };
  const steps = lapsFrom(body.steps, activity.supportsElevation !== false);
  const streams = streamsFrom(activity, body.streams);
  const projected: RoutePoint[] = Array.isArray(body.route)
    ? projectRoute(body.route, ROUTE_BOX.width, ROUTE_BOX.height, ROUTE_BOX.pad, activity.distanceM ?? undefined)
    : [];
  const route = projected.length >= 2 ? projected : null;
  const detail: ActivityDetail = {
    activity,
    laps: lapsFrom(body.laps, activity.supportsElevation !== false),
    steps: steps.length ? steps : null,
    streams,
    scales: streams ? scalesOf(streams) : null,
    route,
    zones: zonesFrom(body.zones),
  };
  if (route && activity.distanceM != null) detail.labels = { route: t("Route, {distance}", { distance: formatDistance(activity) }) };
  return detail;
}
