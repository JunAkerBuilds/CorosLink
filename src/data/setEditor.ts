// The set editor's side of the data layer: the sets the watch logged for a strength workout with the athlete's
// correction on them, the exercises a set can be given, and saving the correction (`strength.correction`). A paired
// phone takes a correction made here when it holds none of its own for that workout.
import { msg, t } from "@/lib/i18n";
import { syncView } from "./sync";
import { put, remove, SyncError } from "./sync/engine";
import { dateToRef, type NativeStrengthCorrection } from "./sync/native";
import { correctionFor, draftFor, toSave, watchOrder, type DraftEntry, type PickedExercise, type WatchSet } from "./sync/strengthCorrections";

/** An exercise the picker offers. */
export interface ExerciseChoice extends PickedExercise {
  /** "Barbell", in the app's language. */
  equipment: string;
  /** One of the athlete's own (`gym.meta`). */
  own?: true;
}

export interface SetEditorData {
  /** The watch's working sets, in the order corrections count them. */
  sets: WatchSet[];
  /** The sets ready to edit: the correction as it stands, else the watch's. */
  draft: DraftEntry[];
  corrected: boolean;
  /** The athlete's own exercises first, then the library's in its order (each family's standard one first). */
  choices: ExerciseChoice[];
}

const EQUIPMENT: Record<string, string> = {
  barbell: msg("Barbell"), dumbbell: msg("Dumbbell"), machine: msg("Machine"), cable: msg("Cable"), kettlebell: msg("Kettlebell"),
  bodyweight: msg("Body weight"), band: msg("Band"), smith: msg("Smith machine"), ezBar: msg("EZ bar"), trapBar: msg("Trap bar"), other: msg("Other"),
};
const equipmentName = (e: string | undefined) => t(EQUIPMENT[e ?? "other"] ?? EQUIPMENT.other);

/** The gym log's built-in exercises, generated from the phone's library (scripts/gen-gym-exercises.mjs). */
interface LibraryRow { i: string; n: string; e: string; f: number; k?: "b" | "d" }

/** The library's exercises as choices: the first of each family is its standard one. */
export function libraryChoices(rows: readonly LibraryRow[]): ExerciseChoice[] {
  const seen = new Set<number>();
  return rows.map((r) => {
    const standard = !seen.has(r.f);
    seen.add(r.f);
    return { id: r.i, name: r.n, family: r.f, equipment: equipmentName(r.e), ...(standard ? { standard: true } : {}) };
  });
}

const noView = () => new SyncError("signed_out", t("C-LINK is still starting. Try again in a moment."));

/** What the editor opens with. Throws when the workout has no sets from the watch to correct. */
export async function loadSetEditor(activityId: string): Promise<SetEditorData> {
  const view = await syncView();
  if (!view) throw noView();
  const recording = view.get("activity.detail", activityId);
  const sets = watchOrder(recording?.sets);
  if (!sets.length) throw new Error(t("The watch's sets for this workout haven't been read yet."));
  const correction = view.get("strength.correction", activityId);
  const library = (await import("./sync/gymExercises.json")).default as LibraryRow[];
  const own = (view.get("gym.meta", "me")?.customExercises ?? []).flatMap((x): ExerciseChoice[] =>
    x && typeof x.id === "string" && typeof x.name === "string" && x.name && Number.isInteger(x.family) && x.family! >= 0 && x.family! <= 31
      ? [{ id: x.id, name: x.name, family: x.family!, equipment: equipmentName(x.equipment), own: true }] : []);
  return {
    sets,
    draft: draftFor(sets, correction),
    corrected: correctionFor(sets, correction) != null,
    choices: [...own, ...libraryChoices(library)],
  };
}

/**
 * Saves the draft over the watch's sets. False, and nothing saved, when no set would be left. A draft that leaves the
 * watch's sets as they are takes the correction away.
 */
export function saveSetEdit(activityId: string, draft: readonly DraftEntry[], sets: readonly WatchSet[], corrected: boolean): boolean {
  const saved: NativeStrengthCorrection | "watch" | null = toSave(draft, [...sets], dateToRef(new Date()));
  if (saved === null) return false;
  if (saved === "watch") { if (corrected) remove("strength.correction", activityId); }
  else put("strength.correction", activityId, saved);
  return true;
}

/** Back to the sets as the watch logged them. */
export function restoreWatchSets(activityId: string): void {
  remove("strength.correction", activityId);
}
