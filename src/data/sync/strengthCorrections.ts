// The athlete's corrections to the sets a watch logged for a strength workout (`strength.correction`): reps, weights
// and exercises the watch got wrong, sets it missed and sets it made up. COROS can't take them, so they're kept by
// activity id and laid over the watch's working sets wherever those are read. A phone and this computer read and write
// the same bodies (CorosKit's StrengthCorrections, rewritten here). Pure: bodies in, sets and drafts out.
import type { ActivityDetailBody, NativeStrengthCorrection, NativeStrengthFix, RefDate } from "./native";

export type WatchSet = NonNullable<ActivityDetailBody["sets"]>[number];

/**
 * A working set as it reads with the correction on it. A set added by hand has no length. `untimed` is a set of a
 * correction read without the watch's sets (`correctionAlone`): when it was done isn't known.
 */
export interface CorrectedSet extends WatchSet { exerciseID?: string; exerciseName?: string; untimed?: true }

const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const above = (v: unknown): number | undefined => (finite(v) && v > 0 ? v : undefined);
/** A FIT family a phone can read back (`StrengthExercise`): 0 to 31. */
const family = (v: unknown): number | undefined => (Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 31 ? (v as number) : undefined);
const text = (v: unknown): string | undefined => (typeof v === "string" && v ? v : undefined);

/** The watch's working sets in the order corrections count them: by start, as a phone orders them. */
export function watchOrder(sets: ActivityDetailBody["sets"]): WatchSet[] {
  return (Array.isArray(sets) ? sets : []).filter((s) => s != null && finite(s.startS) && above(s.durationS) != null).sort((a, b) => a.startS - b.startS);
}

/** Has reps or a weight: what a set added by hand needs to be kept. */
const hasNumbers = (fix: NativeStrengthFix) => above(fix.repetitions) != null || above(fix.weightKg) != null;

/** A fix with only what it holds, the way a phone writes one. */
function clean(fix: NativeStrengthFix): NativeStrengthFix {
  const out: NativeStrengthFix = {};
  if (Number.isInteger(fix.source) && fix.source! >= 0) out.source = fix.source;
  const reps = above(fix.repetitions);
  if (reps != null && Number.isInteger(reps)) out.repetitions = reps;
  const kg = above(fix.weightKg);
  if (kg != null) out.weightKg = kg;
  const f = family(fix.exercise);
  if (f != null) out.exercise = f;
  if (text(fix.exerciseID)) out.exerciseID = fix.exerciseID;
  if (text(fix.exerciseName)) out.exerciseName = fix.exerciseName;
  return out;
}

const KEYS = ["source", "repetitions", "weightKg", "exercise", "exerciseID", "exerciseName"] as const;
const sameFix = (a: NativeStrengthFix, b: NativeStrengthFix) => KEYS.every((k) => a[k] === b[k]);
const sameFixes = (a: readonly NativeStrengthFix[], b: readonly NativeStrengthFix[]) => a.length === b.length && a.every((f, i) => sameFix(f, b[i]));

/** The fixes that change nothing: every working set of the watch's as it is. */
export function untouched(sets: ActivityDetailBody["sets"]): NativeStrengthFix[] {
  return watchOrder(sets).map((s, source) => clean({ source, repetitions: s.reps, weightKg: s.weightKg, exercise: s.category }));
}

/** The correction, when it is one for this recording: a recording with another count of working sets isn't the one corrected. */
export function correctionFor(sets: ActivityDetailBody["sets"], correction: NativeStrengthCorrection | undefined): NativeStrengthCorrection | null {
  if (!correction || !Array.isArray(correction.sets) || correction.sets.length === 0 || !Number.isInteger(correction.count)) return null;
  return correction.count === watchOrder(sets).length ? correction : null;
}

/**
 * A correction's sets when the watch's own aren't here: a phone sends a workout's recording without them, and they are
 * read on this computer only once it has the workout's FIT file. The correction lists every set the athlete kept,
 * with its reps, weight and exercise, so the workout reads as they left it; only when each set was done is missing.
 */
export function correctionAlone(sets: ActivityDetailBody["sets"], correction: NativeStrengthCorrection | undefined): CorrectedSet[] {
  if (watchOrder(sets).length > 0 || !correction || !Array.isArray(correction.sets) || !Number.isInteger(correction.count) || correction.count <= 0) return [];
  const seen = new Set<number>();
  return correction.sets.flatMap((raw): CorrectedSet[] => {
    if (raw == null) return [];
    const fix = clean(raw);
    if (fix.source != null ? fix.source >= correction.count || seen.has(fix.source) : !hasNumbers(fix)) return [];
    if (fix.source != null) seen.add(fix.source);
    return [{
      startS: 0, durationS: 0, untimed: true,
      ...(fix.repetitions != null ? { reps: fix.repetitions } : {}),
      ...(fix.weightKg != null ? { weightKg: fix.weightKg } : {}),
      ...(fix.exercise != null ? { category: fix.exercise } : {}),
      ...(fix.exerciseID ? { exerciseID: fix.exerciseID } : {}),
      ...(fix.exerciseName ? { exerciseName: fix.exerciseName } : {}),
    }];
  });
}

/**
 * The watch's working sets with the correction laid over them. A corrected set keeps the watch's timing. A set the
 * athlete removed is gone (its time is rest). A set added by hand has no length and sits right before the watch's next
 * set (after the last one, at the end). Without a correction for this recording, the watch's sets as they are; without the watch's sets, the correction's own (`correctionAlone`).
 */
export function correctedSets(sets: ActivityDetailBody["sets"], correction: NativeStrengthCorrection | undefined): CorrectedSet[] {
  const watch = watchOrder(sets);
  const fixes = correctionFor(sets, correction)?.sets;
  if (!fixes) return watch.length ? watch : correctionAlone(sets, correction);
  const count = watch.length;
  const kept = new Map<number, NativeStrengthFix>();
  // Sets added by hand, by the watch set they follow (-1 before the first).
  const added = new Map<number, NativeStrengthFix[]>();
  let last = -1;
  for (const raw of fixes) {
    if (raw == null) continue;
    const fix = clean(raw);
    if (fix.source != null) {
      if (fix.source >= count || kept.has(fix.source)) continue;
      kept.set(fix.source, fix);
      last = Math.max(last, fix.source);
    } else if (hasNumbers(fix)) {
      added.set(last, [...(added.get(last) ?? []), fix]);
    }
  }
  // A fix can't hold a category above 31 (a phone reads 0 to 31): with none, such a set keeps the watch's. Below that,
  // a fix with no exercise means none, as a phone writes it.
  // A watch set keeps its phase and superset, and its planned exercise's name while the fix leaves its exercise as the
  // watch logged it. A set added by hand is in the superset of the watch set it follows.
  const made = (fix: NativeStrengthFix, startS: number, durationS: number, logged?: WatchSet, after?: WatchSet): CorrectedSet => {
    const superset = (logged ?? after)?.superset;
    const category = fix.exercise ?? (logged?.category != null && family(logged.category) == null ? logged.category : undefined);
    // A set added by hand below one of a planned exercise's is that exercise too, unless another was picked for it.
    const named = logged ?? after;
    const same = named != null && !fix.exerciseID && !fix.exerciseName && category === named.category;
    return {
      startS, durationS,
      ...(fix.repetitions != null ? { reps: fix.repetitions } : {}),
      ...(fix.weightKg != null ? { weightKg: fix.weightKg } : {}),
      ...(category != null ? { category } : {}),
      ...(fix.exerciseID ? { exerciseID: fix.exerciseID } : {}),
      ...(fix.exerciseName ? { exerciseName: fix.exerciseName } : {}),
      ...(same && named.name ? { name: named.name } : {}),
      ...(logged?.phase ? { phase: logged.phase } : {}),
      ...(superset ? { superset } : {}),
    };
  };
  const out: CorrectedSet[] = [];
  watch.forEach((set, index) => {
    for (const fix of added.get(index - 1) ?? []) out.push(made(fix, set.startS, 0, undefined, watch[index - 1]));
    const fix = kept.get(index);
    if (fix) out.push(made(fix, set.startS, set.durationS, set));
  });
  const end = watch.reduce((most, s) => Math.max(most, s.startS + s.durationS), 0);
  for (const fix of added.get(count - 1) ?? []) out.push(made(fix, end, 0, undefined, watch[count - 1]));
  return out;
}

/* ───────────── Editing ───────────── */

export interface DraftRow { key: string; source?: number; reps?: number; weightKg?: number }

/**
 * One exercise of the draft: consecutive sets of one exercise together, or every set of it in a superset. `shown` is
 * the watch's own category when it is one a correction can't carry (above 31), `named` the planned exercise's name the
 * watch logged, `superset` the plan's superset: shown, never saved.
 */
export interface DraftEntry { key: string; exercise?: number; exerciseID?: string; exerciseName?: string; shown?: number; named?: string; superset?: number; rows: DraftRow[] }

let made = 0;
const key = () => `d${++made}`;

/**
 * The draft of these fixes: consecutive sets of one exercise together, and within one of the plan's supersets every set
 * of each exercise. `sets`, the watch's, name what a fix can't. A set added by hand stays with the set before it.
 */
export function draftFrom(fixes: readonly NativeStrengthFix[], sets?: ActivityDetailBody["sets"]): DraftEntry[] {
  const watch = watchOrder(sets);
  const entries: DraftEntry[] = [];
  let previous: DraftEntry | undefined;
  for (const raw of fixes) {
    const fix = clean(raw);
    const set = fix.source != null ? watch[fix.source] : undefined;
    const logged = fix.exercise == null ? set?.category : undefined;
    let shown = logged != null && family(logged) == null ? logged : undefined;
    let named = set?.name && !fix.exerciseID && !fix.exerciseName && (fix.exercise ?? shown) === set.category ? set.name : undefined;
    // A set added by hand is the exercise it was added to, named as it is, unless another was picked for it.
    const unpicked = (x: { exerciseID?: string; exerciseName?: string }) => !x.exerciseID && !x.exerciseName;
    if (!set && previous && unpicked(fix) && unpicked(previous) && fix.exercise === previous.exercise) ({ shown, named } = previous);
    const superset = set ? set.superset : previous?.superset;
    const row: DraftRow = { key: key(), source: fix.source, reps: fix.repetitions, weightKg: fix.weightKg };
    const same = (e: DraftEntry) => e.exercise === fix.exercise && e.exerciseID === fix.exerciseID && e.exerciseName === fix.exerciseName && e.shown === shown && e.named === named && e.superset === superset;
    let into: DraftEntry | undefined;
    if (fix.source == null && previous && same(previous)) into = previous;
    else if (superset != null) for (let k = entries.length - 1; k >= 0 && entries[k].superset === superset && !into; k--) { if (same(entries[k])) into = entries[k]; }
    else if (entries.length && same(entries[entries.length - 1])) into = entries[entries.length - 1];
    if (into) into.rows.push(row);
    else entries.push(into = { key: key(), exercise: fix.exercise, exerciseID: fix.exerciseID, exerciseName: fix.exerciseName, ...(shown != null ? { shown } : {}), ...(named ? { named } : {}), ...(superset != null ? { superset } : {}), rows: [row] });
    previous = into;
  }
  return entries;
}

/** The workout ready to edit: its correction as it stands, else the watch's sets. */
export function draftFor(sets: ActivityDetailBody["sets"], correction: NativeStrengthCorrection | undefined): DraftEntry[] {
  return draftFrom(correctionFor(sets, correction)?.sets ?? untouched(sets), sets);
}

/**
 * The draft's sets as fixes, in the watch's order: a superset's exercises gather their sets on screen, but a phone
 * reads a set added by hand as following the watch set before it, so each keeps its place after the set it was added
 * below (one added first in an exercise, after the exercise before).
 */
export function fixesOf(draft: readonly DraftEntry[]): NativeStrengthFix[] {
  let at = -1;
  const placed = draft.flatMap((e) => e.rows.map((r) => {
    at = r.source ?? at + 1e-6;
    return { at, fix: clean({ source: r.source, repetitions: r.reps, weightKg: r.weightKg, exercise: e.exercise, exerciseID: e.exerciseID, exerciseName: e.exerciseName }) };
  }));
  return placed.map((p, k) => ({ ...p, k })).sort((a, b) => a.at - b.at || a.k - b.k).map((p) => p.fix);
}

/** Whether two drafts would save the same sets. */
export const sameDraft = (a: readonly DraftEntry[], b: readonly DraftEntry[]) => sameFixes(fixesOf(a), fixesOf(b));

/** The sets Save would keep: the watch's own, and added ones with reps or a weight. */
export const keptCount = (draft: readonly DraftEntry[]) => fixesOf(draft).filter((f) => f.source != null || hasNumbers(f)).length;

/**
 * What saving the draft keeps: the correction, "watch" when it leaves the watch's sets as they are (the correction
 * goes), or null when no set would be left (nothing is saved). Added sets with no reps or weight are dropped.
 */
export function toSave(draft: readonly DraftEntry[], sets: ActivityDetailBody["sets"], now: RefDate): NativeStrengthCorrection | "watch" | null {
  const fixes = fixesOf(draft).filter((f) => f.source != null || hasNumbers(f));
  if (fixes.length === 0) return null;
  const watch = untouched(sets);
  if (sameFixes(fixes, watch)) return "watch";
  return { sets: fixes, count: watch.length, editedAt: now };
}

/** An exercise a set can be given: from the gym log's library or the athlete's own. */
export interface PickedExercise { id: string; name: string; family: number; /** The family's standard exercise, which a watch's set of the family already is. */ standard?: boolean }

/** The exercise picked instead: its family, with its own id and name unless it's the family's standard one. */
export function replaced(entry: DraftEntry, picked: PickedExercise): DraftEntry {
  const next: DraftEntry = { key: entry.key, rows: entry.rows, exercise: family(picked.family), ...(entry.superset != null ? { superset: entry.superset } : {}) };
  if (!picked.standard) { next.exerciseID = picked.id; next.exerciseName = picked.name; }
  return next;
}

/** A new exercise with one empty set. */
export const newEntry = (picked: PickedExercise): DraftEntry => replaced({ key: key(), rows: [{ key: key() }] }, picked);

/** Another set like the entry's last. */
export function addRow(entry: DraftEntry): DraftEntry {
  const last = entry.rows[entry.rows.length - 1];
  return { ...entry, rows: [...entry.rows, { key: key(), ...(last?.reps != null ? { reps: last.reps } : {}), ...(last?.weightKg != null ? { weightKg: last.weightKg } : {}) }] };
}

/** The draft with one set gone; an exercise left with no sets goes with its last one. */
export function withoutRow(draft: readonly DraftEntry[], rowKey: string): DraftEntry[] {
  return draft.map((e) => ({ ...e, rows: e.rows.filter((r) => r.key !== rowKey) })).filter((e) => e.rows.length > 0);
}

/** The sets from `rowKey` on as an exercise of their own, right after: how a run the watch logged as one becomes two. */
export function splitAt(draft: readonly DraftEntry[], rowKey: string): DraftEntry[] {
  return draft.flatMap((e) => {
    const at = e.rows.findIndex((r) => r.key === rowKey);
    if (at <= 0) return [e];
    return [{ ...e, rows: e.rows.slice(0, at) }, { ...e, key: key(), rows: e.rows.slice(at) }];
  });
}
