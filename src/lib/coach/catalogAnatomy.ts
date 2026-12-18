// COROS's exercise catalog numbers muscles and equipment (`muscle`, `muscleRelevance`, `equipment` on each exercise;
// see readCatalog). COROS publishes no names for them: these are read off the catalog itself, from the exercises that
// train only one muscle or use only one kind of equipment (bench presses and flys are 2, curls 3, shrugs 11…), and
// agree with the muscle map COROS's app draws for them. Muscles are named as C-LINK's own table names them.
import type { HubExercise } from "@/data/hub";

/** COROS's muscle numbers as C-LINK's muscle keys. */
export const CATALOG_MUSCLES: Readonly<Record<number, string>> = {
  1: "shoulders", 2: "chest", 3: "biceps", 4: "triceps", 5: "forearms", 6: "abs", 7: "quads", 8: "hamstrings", 9: "adductors",
  10: "abductors", 11: "traps", 12: "lats", 13: "lowerBack", 14: "glutes", 15: "calves",
};

/** COROS's equipment numbers in words. */
export const CATALOG_EQUIPMENT: Readonly<Record<number, string>> = {
  1: "bodyweight", 2: "dumbbell", 3: "barbell", 4: "weight plate", 5: "cable", 6: "machine", 7: "exercise ball", 8: "bosu ball", 9: "band",
  10: "medicine ball", 11: "kettlebell", 12: "hangboard", 13: "rower", 16: "other equipment",
};

const named = (ids: readonly number[] | undefined, table: Readonly<Record<number, string>>) =>
  [...new Set((ids ?? []).map((n) => table[n]).filter((name): name is string => !!name))];

/** An exercise's muscles as COROS's map shows them: the main ones, and the others it involves. Null when the catalog gives none. */
export function catalogMuscles(exercise: Pick<HubExercise, "muscle" | "muscleRelevance"> | undefined): { primary: string[]; secondary: string[] } | null {
  const primary = named(exercise?.muscle, CATALOG_MUSCLES);
  if (!primary.length) return null;
  return { primary, secondary: named(exercise?.muscleRelevance, CATALOG_MUSCLES).filter((m) => !primary.includes(m)) };
}

/** An exercise's equipment in words; empty when the catalog gives none. */
export const catalogEquipment = (exercise: Pick<HubExercise, "equipment"> | undefined): string[] => named(exercise?.equipment, CATALOG_EQUIPMENT);

/** Whether COROS lists it as done with bodyweight alone: a weight on it is load added to the body. */
export const bodyweightOnly = (exercise: Pick<HubExercise, "equipment"> | undefined): boolean => {
  const kit = catalogEquipment(exercise);
  return kit.length === 1 && kit[0] === "bodyweight";
};

const words = (key: string) => key.replace(/[A-Z]/g, (c) => ` ${c.toLowerCase()}`);

/** "barbell; quads · hamstrings, adductors, glutes": equipment, then main · other muscles, for the model. Empty without either. */
export function catalogFacts(exercise: HubExercise): string {
  const kit = catalogEquipment(exercise).join(", "), muscles = catalogMuscles(exercise);
  const body = muscles ? `${muscles.primary.map(words).join(", ")}${muscles.secondary.length ? ` · ${muscles.secondary.map(words).join(", ")}` : ""}` : "";
  return [kit, body].filter(Boolean).join("; ");
}

/** The words a search can find an exercise by besides its name: its equipment and main muscles, and the others it involves. */
export function catalogWords(exercise: HubExercise): { main: string; other: string } {
  const muscles = catalogMuscles(exercise);
  return { main: [...catalogEquipment(exercise), ...(muscles?.primary ?? []).map(words)].join(" "), other: (muscles?.secondary ?? []).map(words).join(" ") };
}
