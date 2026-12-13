import { msg, t } from "@/lib/i18n";
import { fromSample, fromSynced, NotWiredError, type Loaded } from "./core";
import { hevyForStrength } from "./hevy";
import { mergeGymLogs } from "@/lib/hevy";
import { sampleStrength } from "./sample/strength";
import { syncView } from "./sync";
import { exerciseNames, gymWorkoutFromWatch, gymMatcher } from "./sync/activities";
import type { NativeGymSetKind, NativeGymWorkout } from "./sync/native";
import { strengthFromItems, workoutDetail } from "./sync/strength";

export type MuscleState = "ready" | "recovering" | "overdue";

export interface Muscle {
  name: string;
  /** "Ready", "Ready in 1 day", "Not trained in 16 days". */
  note: string;
  /** Fatigue left in the muscle, 0 to 100. */
  fatigue: number;
  state: MuscleState;
}

export type RangeKey = "4w" | "12w" | "year";

export interface LiftedRange {
  key: RangeKey;
  label: string;
  /** What one bar covers. */
  per: "week" | "month";
  /** Weight lifted per bar, in thousands of kg, oldest first. */
  totals: number[];
  /** Change against the period before, as shown: "+12%". Empty when the period before has nothing. */
  change: string;
  workouts: number;
  sets: number;
  hours: number;
}

export interface Lift {
  name: string;
  bestKg: number;
  note: string;
  /** Best set per week in kg, oldest first. From the phone: only the weeks the lift was done. */
  history: number[];
}

/** One done set as the workout's detail shows it. */
export interface GymSetLine { kind: NativeGymSetKind; weightKg?: number; reps?: number; seconds?: number; rpe?: number }
/** One exercise of a workout with its done sets, in the order they were done. */
export interface GymExerciseLine { name: string; sets: GymSetLine[] }

/**
 * A set on the workout's page: its volume (0 for warm-ups and sets without weight and reps), whether it's the
 * exercise's best and, on an activity's page, the seconds from the activity's start to the set's end.
 */
export interface GymSetDetail extends GymSetLine { volumeKg: number; best?: true; endS?: number }

/** An exercise on the workout's page, with how it compares to the last time it was done. */
export interface GymExerciseDetail {
  name: string;
  /** Hevy's or the phone's superset number; exercises sharing one were done together. */
  superset?: number;
  sets: GymSetDetail[];
  /** Σ weight × reps over working sets. */
  volumeKg: number;
  /** The heaviest working set (then the most reps). */
  best?: { weightKg: number; reps?: number };
  /** The best set of the most recent earlier workout with this exercise. */
  previous?: { date: string; weightKg: number; reps?: number };
  /** Heavier than any earlier workout's best for this exercise (and there was one). */
  record?: true;
}

/** One workout on its own page. */
export interface GymWorkoutDetail extends Omit<GymWorkout, "exercises"> {
  /** "7:42 AM" (in the app's locale). */
  startTime: string;
  /** Working reps in all. */
  reps: number;
  exercises: GymExerciseDetail[];
  /** Exercises lifted heavier than ever before. */
  records: number;
  /** The watch's activity for the same session, when there is one: its page is the workout's page. */
  activityId?: string;
}

export interface GymWorkout {
  /** The workout's own id, when it came from the phone or from Hevy; the activity's, when only the watch logged it. */
  id?: string;
  /** Set when this browser read the workout from Hevy, or when it is a strength activity only the watch logged; the rest came from the phone. */
  source?: "hevy" | "watch";
  date: string;
  name: string;
  top: string;
  sets: number;
  liftedKg: number;
  seconds: number;
  /** What opening the row shows: every exercise with its done sets. Missing in the sample, whose rows don't open. */
  exercises?: GymExerciseLine[];
  /** The watch's activity for the same session, when there is one: opening the row opens it. */
  activityId?: string;
}

export interface Suggestion {
  title: string;
  text: string;
  figureAlt: string;
  /** The muscles its exercises work, in effective sets (muscleWork), keyed as the 3D figure's groups; empty when none is known. */
  muscles: { key: string; sets: number }[];
}

export interface Strength {
  suggestion: Suggestion;
  muscles: Muscle[];
  ranges: LiftedRange[];
  lifts: Lift[];
  workouts: GymWorkout[];
}

export const STRENGTH_COLLECTIONS = [
  "gym.workout", "gym.meta", "view.strength", "activity", "activity.detail", "strength.correction",
] as const;

export async function loadStrength(): Promise<Loaded<Strength>> {
  const view = await syncView();
  if (!view) return fromSample(sampleStrength());
  const phone = view.all("gym.workout").map((i) => i.body);
  const strengthView = view.get("view.strength", "me");
  // Hevy workouts this browser has read join the phone's gym log, minus the ones the phone already holds.
  const hevy = await hevyForStrength(view.viewer.id);
  const merged = hevy ? mergeGymLogs(phone, hevy.workouts) : { workouts: phone, fromHevy: new Set<string>() };
  // Strength workouts the gym log has none for (logged on the watch alone) are workouts too, with the sets the watch
  // logged as the athlete corrected them.
  const names: Record<string, string> = { ...exerciseNames(view) };
  const match = gymMatcher(phone);
  const matchMerged = phone === merged.workouts ? match : gymMatcher(merged.workouts);
  const watch = view.all("activity").flatMap((a): NativeGymWorkout[] => {
    if (a.body.sport !== "strength" || matchMerged(a.body)) return [];
    const workout = gymWorkoutFromWatch(a.id, a.body, view.get("activity.detail", a.id), names, view.get("strength.correction", a.id));
    return workout ? [workout] : [];
  });
  const strength = strengthFromItems(merged.workouts, strengthView, new Date(), hevy ? { ids: merged.fromHevy, names: hevy.names } : undefined, { workouts: watch, names });
  // A phone's workout the watch recorded too opens as its activity, which is its page.
  const recorded = new Map<string, string>();
  for (const a of view.all("activity")) {
    const w = match(a.body);
    if (w) recorded.set(w.id, a.id);
  }
  for (const row of strength.workouts) if (row.id && recorded.has(row.id)) row.activityId = recorded.get(row.id);
  return fromSynced(strength);
}

/** One workout of the gym log (the phone's or one read from Hevy) for its own page; null when there is none with that id. */
export async function loadGymWorkout(id: string): Promise<Loaded<GymWorkoutDetail | null>> {
  const view = await syncView();
  if (!view) return fromSample(null);
  const phone = view.all("gym.workout").map((i) => i.body);
  const names = { ...(view.get("view.strength", "me")?.exerciseNames ?? {}) };
  const hevy = await hevyForStrength(view.viewer.id);
  const merged = hevy ? mergeGymLogs(phone, hevy.workouts) : { workouts: phone, fromHevy: new Set<string>() };
  const workout = merged.workouts.find((w) => w.id === id);
  if (!workout) return fromSynced(null);
  const detail = workoutDetail(workout, merged.workouts, { ...(hevy?.names ?? {}), ...names }, merged.fromHevy);
  // The activity page shows a phone's workout the watch recorded too, as its page does.
  const match = gymMatcher(phone);
  const activity = view.all("activity").find((a) => match(a.body) === workout);
  if (activity) detail.activityId = activity.id;
  return fromSynced(detail);
}

export type StrengthAction = "calendar" | "edit" | "hevy" | "routines" | "log";

const NOT_WIRED: Record<StrengthAction, string> = {
  calendar: msg("Adding the suggested workout to the calendar isn't connected on the web yet."),
  edit: msg("Editing the suggested workout isn't connected on the web yet."),
  hevy: msg("Sending a workout to Hevy isn't connected on the web: Hevy is read only here. Nothing was sent."),
  routines: msg("Routines aren't connected on the web yet."),
  log: msg("Logging a past gym workout isn't connected on the web yet."),
};

/** The gym logger, routines and Hevy live in the phone app for now: nothing on this page can save them. */
export async function strengthAction(action: StrengthAction): Promise<never> {
  throw new NotWiredError(`strength.${action}`, t(NOT_WIRED[action]));
}
