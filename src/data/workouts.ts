import { fromBrowser, fromCoros, fromSample, NotWiredError, SAMPLE_TODAY, type Loaded } from "@/data/core";
import { calendarDayKey, type NativeDayVitals, type ViewTrainingBody } from "@/data/sync/native";
import {
  HubError, hubCalendar, hubDeleteWorkout, hubExercises, hubRemoveScheduled, hubSaveWorkout, hubScheduleWorkout, hubSession, hubUpdateScheduled, hubUpdateWorkout, hubWorkout,
  hubWorkoutProblem, hubWorkouts,
  type HubExercise, type HubSport, type HubWorkout,
} from "@/data/hub";
import { deleteWorkout, libraryWorkouts, removeFromLibrary, savedWorkouts, saveToLibrary, saveWorkout, updateInLibrary } from "@/data/local/workouts";
import { sampleLibrary } from "@/data/sample/workoutLibrary";
import { sampleNumbers, sampleProfile, sampleWorkouts } from "@/data/sample/workouts";
import { syncView } from "@/data/sync";
import { hubDetail, type CalendarEntry } from "@/data/training";
import {
  calendarSport, DEFAULT_NAME, docFromHub, docReady, docSummary, docToHub, docToLegacy, docUnwired, isSport, legacyDoc, listSteps, newDoc, pacingFor, sportLabel,
  type AthleteNumbers, type BuilderDoc,
} from "@/lib/builder";
import { isDayKey, occurrences } from "@/lib/calendar";
import { savedFromDoc } from "@/lib/savedWorkout";
import { dayKey } from "@/lib/format";
import { t } from "@/lib/i18n";
import { parseCorosWorkoutId, type CorosLink } from "@/lib/hubWorkout";
import { describe, totals, type Pacing, type Sport, type WorkoutItem } from "@/lib/workout";

export type { LengthUnit, Pacing, RepeatBlock, Sport, StepKind, StepLength, StepTarget, WorkoutItem, WorkoutStep } from "@/lib/workout";

export interface Workout {
  id: string;
  name: string;
  /** The sport as the calendar draws it. The builder's own sport is in `doc`. */
  sport: Sport;
  /** The day it is planned for (YYYY-MM-DD). */
  date: string;
  /** 1 for a single day; more repeats it on the same weekday for that many weeks in all (the first builder's weekly repeat). */
  repeatWeeks: number;
  /** The first builder's steps. Still what Coach reads and writes; empty when `doc` holds something they can't. */
  items: WorkoutItem[];
  /** The workout as the Structured builder holds it: every COROS sport, target and intensity. */
  doc?: BuilderDoc;
  /** Set when the workout is an entry on the person's COROS calendar: saving writes back to it. */
  coros?: CorosLink;
}

/** A workout saved to the calendar, with the totals it had when saved. */
export interface SavedWorkout extends Workout {
  summary: { detail: string; metres: number; load: number };
  savedAt: string;
}

export interface HeartZone {
  zone: number;
  low: number;
  high: number;
}

export interface AthleteProfile {
  zones: HeartZone[];
  pacing: Record<Sport, Pacing>;
}

/** Stamps a workout with its totals, ready for the calendar store. */
export function toSaved(workout: Workout, profile: AthleteProfile, now: Date = new Date()): SavedWorkout {
  const pacing = profile.pacing[workout.sport];
  const tot = totals(workout.items, pacing);
  return { ...workout, summary: { detail: describe(workout.items, pacing), metres: Math.round(tot.metres), load: tot.load }, savedAt: now.toISOString() };
}

export { savedFromDoc };

/** The calendar entries a saved workout makes: one per week it repeats. */
export function workoutEntries(workout: SavedWorkout): CalendarEntry[] {
  return occurrences(workout.date, workout.repeatWeeks).map((date) => ({
    id: `${workout.id}@${date}`,
    date,
    sport: workout.sport,
    name: workout.name,
    detail: workout.summary?.detail ?? "",
    status: "planned",
    source: "browser",
    workoutId: workout.id,
    browser: { workoutId: workout.id },
    metres: workout.summary?.metres,
    load: workout.summary?.load,
  }));
}

export function newWorkoutId(): string {
  return `w-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

let stepCounter = 0;
/** A fresh id for a step or a repeat on this page. */
export const newStepId = (): string => `s-${Date.now().toString(36)}-${(stepCounter++).toString(36)}`;

/* ───────────── Where this browser stands ───────────── */

export interface Standing {
  /** Signed in to COROS Training Hub: new workouts go to the COROS calendar. */
  toCoros: boolean;
  /** The day that counts as today: the sample athlete's when nobody is signed in anywhere. */
  today: string;
  /** The sample athlete's paces while the sample athlete is who the app shows; `numbers` are theirs, or the athlete's own from the phone. */
  pacing: Record<Sport, Pacing> | null;
  numbers: AthleteNumbers | null;
  /** Nobody is signed in anywhere: the sample athlete is who the app shows. */
  sample: boolean;
}

/** Answers that mean the check itself failed, not that nobody is signed in to COROS. */
const SESSION_CHECK_FAILED = new Set<string>(["unreachable", "server", "coros"]);

/** Where a save from this browser goes right now. Training plans ask it too. */
/**
 * The athlete's own numbers as the phone last sent them: max and threshold heart rate, threshold pace and FTP
 * from its training view, resting heart rate from the latest day that has one. Null when it sent none of them.
 */
export function athleteNumbers(training: ViewTrainingBody | undefined, days: readonly NativeDayVitals[]): AthleteNumbers | null {
  const positive = (value: number | undefined) => (value !== undefined && Number.isFinite(value) && value > 0 ? value : undefined);
  const resting = [...days].filter((d) => positive(d.restingHR) !== undefined).sort((a, b) => calendarDayKey(a.day).localeCompare(calendarDayKey(b.day))).pop()?.restingHR;
  const found: AthleteNumbers = {
    maxHr: positive(training?.maxHr), restingHr: positive(resting), lthr: positive(training?.thresholdHr),
    thresholdPace: positive(training?.thresholdPaceSecPerKm), ftp: positive(training?.ftp),
  };
  for (const key of Object.keys(found) as (keyof AthleteNumbers)[]) if (found[key] === undefined) delete found[key];
  return Object.keys(found).length > 0 ? found : null;
}

export async function standing(): Promise<Standing> {
  // A failed check is an error, not "signed out": saving to the browser while signed in to COROS would leave
  // the workout off the watch without anyone noticing.
  const [view, session] = await Promise.all([syncView(), hubSession().catch((error: unknown) => {
    if (error instanceof HubError && !SESSION_CHECK_FAILED.has(error.code)) return null;
    throw error;
  })]);
  const toCoros = session?.state === "signedIn";
  const sample = !toCoros && !view;
  const numbers = sample ? sampleNumbers : view ? athleteNumbers(view.all("view.training")[0]?.body, view.all("health.day").map((i) => i.body)) : null;
  return { toCoros, today: dayKey(sample ? SAMPLE_TODAY : new Date()), pacing: sample ? sampleProfile.pacing : null, numbers, sample };
}

/* ───────────── The builder ───────────── */

/** The COROS calendar entry a workout is, for the calls that change it. */
export interface CorosRef { day: string; idInPlan: string; name: string }

export interface BuilderData {
  doc: BuilderDoc;
  /** The day chosen on the calendar. */
  date: string;
  today: string;
  /** The id it is saved under in this browser, when it is. */
  savedId: string | null;
  repeatWeeks: number;
  /** The COROS calendar entry it is, when it is one. */
  coros: CorosRef | null;
  /** Opened from the library to plan: it is already there, so saving doesn't add another copy. */
  fromLibrary: boolean;
  /** The saved workout it was opened from, when that one can be written: scheduling can update it too. */
  libraryId?: string | null;
  /** Opened to change the saved workout itself: saving writes the library, not a day. */
  editsLibrary?: boolean;
  /** The COROS saved workout it was opened from: its steps keep COROS's own rows when it is planned. */
  library?: string | null;
  /** Saving goes to the COROS calendar (else to this browser). */
  toCoros: boolean;
  pacing: Record<Sport, Pacing> | null;
  numbers: AthleteNumbers | null;
}

export interface BuilderQuery { id?: string | null; date?: string | null; sport?: string | null; library?: string | null; edit?: string | null }

const docOfSaved = (w: Workout): BuilderDoc => w.doc ?? legacyDoc(w, sampleProfile.zones, newStepId);

/**
 * What the builder opens with: a workout from the COROS calendar or this browser (`id`), a library workout to
 * plan afresh (`library`) or to change in the library itself (`edit`), or a new workout of `sport` on `date`.
 */
export async function loadWorkoutBuilder(query: BuilderQuery): Promise<Loaded<BuilderData>> {
  const at = await standing();
  const base = { today: at.today, pacing: at.pacing, numbers: at.numbers, savedId: null, repeatWeeks: 1, coros: null, fromLibrary: false };
  const date = isDayKey(query.date) ? query.date : at.today;
  const coros = query.id ? parseCorosWorkoutId(query.id) : null;
  if (query.id && coros) {
    const days = await hubCalendar(coros.day, coros.day);
    const planned = days.data.flatMap((d) => d.workouts).find((w) => w.idInPlan === coros.idInPlan);
    if (!planned) throw new Error(t("This workout is not on your COROS calendar any more."));
    if (!planned.workout) throw new Error(t("This workout has steps the builder can't edit yet. Change it in the COROS app."));
    return fromCoros({
      ...base, doc: docFromHub(planned.workout, newStepId), date: planned.day, toCoros: true,
      coros: { day: planned.day, idInPlan: planned.idInPlan, name: planned.name },
    });
  }
  if (query.id) {
    const saved = savedWorkouts().find((w) => w.id === query.id);
    if (saved) return fromBrowser({ ...base, doc: docOfSaved(saved), date: saved.date, savedId: saved.id, repeatWeeks: saved.repeatWeeks, toCoros: false });
    const planned = at.sample ? sampleWorkouts.find((w) => w.id === query.id) : undefined;
    if (planned) return fromSample({ ...base, doc: docOfSaved(planned), date: planned.date, toCoros: false });
    throw new Error(t("This workout is not saved on this computer any more."));
  }
  if (query.edit) {
    // The saved workout itself: its steps keep COROS's ids, so what the builder can't show about them survives the save.
    if (at.toCoros) {
      const saved = (await hubWorkout(query.edit)).data;
      if (!saved.workout) throw new Error(t("This workout has steps the builder can't edit yet. Change it in the COROS app."));
      return fromCoros({ ...base, doc: docFromHub(saved.workout, newStepId), date, toCoros: true, fromLibrary: true, libraryId: query.edit, editsLibrary: true });
    }
    const kept = libraryWorkouts().find((w) => w.id === query.edit);
    if (kept) return fromBrowser({ ...base, doc: { ...docOfSaved(kept), name: kept.name }, date, toCoros: false, fromLibrary: true, libraryId: kept.id, editsLibrary: true });
    throw new Error(t("This workout is not in your library any more."));
  }
  if (query.library) {
    if (at.toCoros) {
      const saved = (await hubWorkout(query.library)).data;
      if (!saved.workout) throw new Error(t("This workout has steps the builder can't edit yet. Schedule it from the COROS app."));
      return fromCoros({ ...base, doc: docFromHub(saved.workout, newStepId), date, toCoros: true, fromLibrary: true, library: query.library, libraryId: query.library });
    }
    const kept = libraryWorkouts().find((w) => w.id === query.library);
    if (kept) return fromBrowser({ ...base, doc: docOfSaved(kept), date, toCoros: false, fromLibrary: true, libraryId: kept.id });
    const sample = at.sample ? sampleLibrary.find((w) => w.id === query.library) : undefined;
    if (sample) return fromSample({ ...base, doc: sample.doc, date, toCoros: false, fromLibrary: true });
    throw new Error(t("This workout is not in your library any more."));
  }
  const doc = newDoc(isSport(query.sport) ? query.sport : "run", [newStepId(), newStepId(), newStepId()]);
  return at.toCoros ? fromCoros({ ...base, doc, date, toCoros: true }) : fromBrowser({ ...base, doc, date, toCoros: false });
}

/** COROS's exercise list for strength workouts and HYROX stations. Not signed in to COROS there is none: names are typed. */
export async function loadExerciseList(sport: HubSport, toCoros: boolean): Promise<Loaded<HubExercise[]>> {
  return toCoros && (sport === "strength" || sport === "hyrox") ? hubExercises(sport) : fromBrowser([]);
}

export interface ScheduleRequest {
  doc: BuilderDoc;
  date: string;
  toCoros: boolean;
  /** Editing this COROS calendar entry. */
  coros?: CorosRef | null;
  /** The athlete's own numbers, so a percentage target goes to COROS with the bpm, pace or watts it comes to. */
  numbers?: AthleteNumbers | null;
  /** A new entry copied from this COROS saved workout: steps that kept their COROS id go over as COROS has them. */
  library?: string | null;
  /** Editing this workout saved in the browser. */
  savedId?: string | null;
  repeatWeeks?: number;
  saveToLibrary: boolean;
  /** A copy opened from this saved workout: write its steps over that workout too, in place of a new library copy. */
  updateLibrary?: string | null;
  pacing: Record<Sport, Pacing> | null;
}

export interface ScheduleResult {
  where: "coros" | "browser";
  /** The workout is on the calendar but the library copy failed, and why. */
  libraryProblem?: string;
  /** A new calendar entry's id: COROS's id of it, or the id it is saved under in this browser. Not set for an edit of a COROS entry. */
  ref?: string;
}

/** The workout as COROS takes it, or the reason it can't go. */
function forCoros(doc: BuilderDoc, numbers?: AthleteNumbers | null): HubWorkout {
  const unwired = docUnwired(doc);
  if (unwired.length > 0) {
    throw new NotWiredError("workout-coros-targets", t("Not connected yet, so this can't go to COROS from here: {list}.", { list: unwired.join(", ") }));
  }
  const workout = docToHub(doc, numbers);
  const problem = hubWorkoutProblem(workout);
  if (problem) throw new Error(problem);
  return workout;
}

/**
 * Puts a workout on its day: on the COROS calendar when signed in to Training Hub (a new entry, or the entry
 * being edited), otherwise in this browser. Quick training, the builder and the library all save through here.
 */
export async function scheduleWorkout(request: ScheduleRequest): Promise<ScheduleResult> {
  const { doc, date } = request;
  if (!isDayKey(date)) throw new Error(t("Pick a day."));
  if (!docReady(doc, !request.toCoros)) throw new Error(t("Some steps still need a value."));
  if (!request.toCoros) {
    const id = request.savedId ?? newWorkoutId();
    saveWorkout(savedFromDoc(doc, date, id, request.pacing, request.savedId ? request.repeatWeeks ?? 1 : 1));
    if (request.updateLibrary) {
      if (!updateKept(request.updateLibrary, doc)) return { where: "browser", ref: id, libraryProblem: t("This workout is not in your library any more.") };
    } else if (request.saveToLibrary) keepInBrowserLibrary(doc, date);
    return { where: "browser", ref: id };
  }
  const workout = forCoros(doc, request.numbers);
  if (request.coros) {
    await hubUpdateScheduled(request.coros, workout);
    return { where: "coros" };
  }
  if (date < dayKey(new Date())) throw new Error(t("COROS takes planned workouts from today on."));
  // Only a copy whose steps still carry COROS's ids has rows to bring over.
  const from = request.library && listSteps(doc.items).some((step) => step.coros !== undefined) ? request.library : undefined;
  const ref = (await hubScheduleWorkout(date, workout, {}, from)).data;
  if (!request.saveToLibrary && !request.updateLibrary) return { where: "coros", ref };
  try {
    if (request.updateLibrary) await hubUpdateWorkout(request.updateLibrary, workout);
    else await hubSaveWorkout(workout, {}, from);
    return { where: "coros", ref };
  } catch (e) {
    return { where: "coros", ref, libraryProblem: e instanceof Error ? e.message : t("COROS didn't save the library copy.") };
  }
}

function keepInBrowserLibrary(doc: BuilderDoc, date: string): void {
  const name = doc.name.trim() || t(DEFAULT_NAME);
  saveToLibrary({ id: `lib-${newWorkoutId()}`, name, sport: calendarSport(doc.sport), date, repeatWeeks: 1, items: docToLegacy(doc) ?? [], doc: { ...doc, name } });
}

/** Writes the builder's workout over the kept workout `id`, in its place. False when it is not kept any more. */
function updateKept(id: string, doc: BuilderDoc): boolean {
  const kept = libraryWorkouts().find((w) => w.id === id);
  if (!kept) return false;
  const name = doc.name.trim() || t(DEFAULT_NAME);
  return updateInLibrary({ ...kept, name, sport: calendarSport(doc.sport), items: docToLegacy(doc) ?? [], doc: { ...doc, name } });
}

/**
 * Saves the builder's workout over the saved workout `id` itself, with no day: in the COROS workout library when
 * signed in to Training Hub, otherwise in this browser. Days it is already planned on stay as they were.
 */
export async function saveLibraryWorkout(request: { id: string; doc: BuilderDoc; toCoros: boolean; numbers?: AthleteNumbers | null }): Promise<void> {
  const { id, doc } = request;
  if (!docReady(doc, !request.toCoros)) throw new Error(t("Some steps still need a value."));
  if (request.toCoros) {
    await hubUpdateWorkout(id, forCoros(doc, request.numbers));
    return;
  }
  if (!updateKept(id, doc)) throw new Error(t("This workout is not in your library any more."));
}

/** Takes a planned workout off the COROS calendar, or out of this browser. */
export async function removeWorkout(target: { coros?: CorosRef | null; savedId?: string | null }): Promise<void> {
  if (target.coros) await hubRemoveScheduled(target.coros);
  else if (target.savedId) deleteWorkout(target.savedId);
}

/* ───────────── Add to calendar ───────────── */

export interface LibraryRow {
  id: string;
  name: string;
  sport: HubSport | null;
  sportName: string;
  /** The steps, when they are known; a COROS list sometimes comes without them. */
  doc: BuilderDoc | null;
  total: string;
  tags: string[];
  load: number | null;
  used: string | null;
}

export interface AddData {
  today: string;
  /** Scheduling goes to the COROS calendar (else to this browser). */
  toCoros: boolean;
  pacing: Record<Sport, Pacing> | null;
  library: LibraryRow[];
  /** Why the COROS library couldn't be read; the rest of the page still works. */
  libraryError?: string;
}

/**
 * The "Add to calendar" page: where a new workout would go, and the saved workouts to pick from: the COROS
 * workout library when signed in to Training Hub, else the ones kept in this browser, else (only with nobody signed
 * in to the store on this computer) the sample athlete's.
 */
export async function loadAddToCalendar(): Promise<Loaded<AddData>> {
  const at = await standing();
  const base = { today: at.today, toCoros: at.toCoros, pacing: at.pacing };
  if (at.toCoros) {
    let saved: Awaited<ReturnType<typeof hubWorkouts>>["data"];
    try {
      saved = (await hubWorkouts()).data;
    } catch (error) {
      return fromCoros({ ...base, library: [], libraryError: error instanceof Error ? error.message : t("COROS's workout library couldn't be read.") });
    }
    const library = saved.map((w): LibraryRow => {
      // Steps keep COROS's ids: planned from here, the copy is built from the saved workout's own rows.
      const doc = w.workout ? docFromHub(w.workout, newStepId) : null;
      return {
        id: w.id, name: w.name, sport: w.sport, sportName: w.sport ? sportLabel(w.sport) : t("Other"), doc,
        total: doc ? docSummary(doc, null) : hubDetail(w.totals), tags: [], load: null, used: null,
      };
    });
    return fromCoros({ ...base, library });
  }
  const row = (id: string, doc: BuilderDoc, extra: Partial<LibraryRow> = {}): LibraryRow => ({
    id, name: doc.name || t(DEFAULT_NAME), sport: doc.sport, sportName: sportLabel(doc.sport), doc,
    total: docSummary(doc, pacingFor(doc.sport, at.pacing)), tags: [], load: null, used: null, ...extra,
  });
  const kept = libraryWorkouts();
  if (kept.length > 0) return fromBrowser({ ...base, library: kept.map((w) => row(w.id, { ...docOfSaved(w), name: w.name })) });
  // Signed in to the store on this computer, the sample athlete's library is never shown: the list is empty until something is saved.
  if (!at.sample) return fromBrowser({ ...base, library: [] });
  return fromSample({ ...base, library: sampleLibrary.map((w) => row(w.id, w.doc, { tags: w.tags, load: w.load, used: w.used })) });
}

/**
 * Takes a workout out of the library: COROS's when signed in to Training Hub, otherwise the one kept in this
 * browser. Days it is already planned on stay. The sample athlete's can't be changed.
 */
export async function removeLibraryWorkout(id: string, toCoros = false): Promise<void> {
  if (toCoros) await hubDeleteWorkout(id);
  else removeFromLibrary(id);
}

/** Plans a library workout on `date`, through the same save as the builder. */
export async function scheduleLibraryWorkout(row: Pick<LibraryRow, "id" | "doc">, date: string, toCoros: boolean, pacing: Record<Sport, Pacing> | null): Promise<ScheduleResult> {
  let doc = row.doc;
  if (!doc && toCoros) {
    const saved = (await hubWorkout(row.id)).data;
    doc = saved.workout ? docFromHub(saved.workout, newStepId) : null;
  }
  if (!doc) throw new Error(t("This workout has steps this app can't write yet. Schedule it from the COROS app."));
  return scheduleWorkout({ doc, date, toCoros, saveToLibrary: false, pacing, library: toCoros && row.id ? row.id : null });
}
