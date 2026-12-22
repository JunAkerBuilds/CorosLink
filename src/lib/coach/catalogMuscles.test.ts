// Coach and the muscles and equipment COROS's catalog gives each exercise (#198 saves them for COROS's muscle map):
// the exercise search finds and shows them, a weight on a bodyweight-only exercise is pointed out, and the card shows
// the muscles COROS's map will. The numbers are COROS's own, as its catalog gives them for these exercises.
import { describe, expect, it } from "vitest";
import type { HubExercise, HubWorkout } from "@/data/hub";
import { seedItems } from "@/data/sampleSeed";
import { bodyweightOnly, catalogFacts, catalogMuscles } from "./catalogAnatomy";
import { athleteItems, type Clock } from "./items";
import { planEntries } from "./read";
import { stepMuscles, workoutBody } from "./sportCard";
import { runTool, type HubLoaders, type ToolContext } from "./tools";
import { searchExercises, weightOnBodyweight } from "./workout";

const SQUATS: HubExercise = { id: "1", name: "Squats", code: "T1001", muscle: [8], muscleRelevance: [8, 7, 14], equipment: [1] };
const POWER: HubExercise = { id: "2", name: "Power Squats", code: "T1002", muscle: [7], muscleRelevance: [7, 8, 9, 14], equipment: [3] };
const CURLS: HubExercise = { id: "3", name: "Lying Leg Curls", code: "T1069", muscle: [8], muscleRelevance: [8, 15], equipment: [6] };
const BENCH: HubExercise = { id: "4", name: "Bench Press", code: "T1041", muscle: [2], muscleRelevance: [2, 4], equipment: [3] };
const DIPS: HubExercise = { id: "5", name: "Dips", code: "T1005", muscle: [2], muscleRelevance: [2, 1, 4], equipment: [1] };
const OWN: HubExercise = { id: "6", name: "My cable thing" };
const CATALOG = [SQUATS, POWER, CURLS, BENCH, DIPS, OWN];

const NOW = new Date(2026, 11, 18, 10);
const clock: Clock = { nowMs: NOW.getTime(), offsetMin: NOW.getTimezoneOffset() };
const items = athleteItems(seedItems(NOW));
const hub: HubLoaders = { catalog: async () => CATALOG, library: async () => [], libraryWorkout: async () => ({ problem: "none" }) };
let n = 0;
const ctx = (): ToolContext => ({ items, clock, entries: planEntries(items, [], []), hubNote: null, hub, browser: [], newId: () => `ID-${++n}`, asked: false });
const lift = (exercise: string, kg?: number) => ({ steps: [{ kind: "training", target: "reps", count: 8, sets: 3, exercise, intensity: kg ? { kind: "weight", low: kg } : { kind: "bodyweight" } }] });

describe("COROS's catalog muscles and equipment", () => {
  it("names them as COROS's map shows them: main muscles, then the others involved", () => {
    expect(catalogMuscles(POWER)).toEqual({ primary: ["quads"], secondary: ["hamstrings", "adductors", "glutes"] });
    expect(catalogMuscles(BENCH)).toEqual({ primary: ["chest"], secondary: ["triceps"] });
    expect(catalogMuscles(OWN)).toBeNull();
    expect(catalogMuscles({ muscle: [99], muscleRelevance: [2] })).toBeNull();
    expect(catalogFacts(POWER)).toBe("barbell; quads · hamstrings, adductors, glutes");
    expect(catalogFacts(CURLS)).toBe("machine; hamstrings · calves");
    expect(catalogFacts(OWN)).toBe("");
    expect([SQUATS, POWER, DIPS, OWN].map(bodyweightOnly)).toEqual([true, false, true, false]);
  });

  it("finds exercises by equipment and muscles as well as by name, a name word counting most", () => {
    expect(searchExercises(CATALOG, "squat").map((e) => e.name)).toEqual(["Squats", "Power Squats"]);
    expect(searchExercises(CATALOG, "squat, barbell")[0].name).toBe("Power Squats");
    expect(searchExercises(CATALOG, "hamstrings").map((e) => e.name)).toEqual(["Squats", "Lying Leg Curls", "Power Squats"]);
    expect(searchExercises(CATALOG, "chest, triceps").map((e) => e.name)).toEqual(["Dips", "Bench Press"]);
    expect(searchExercises(CATALOG, "bench, chest")[0].name).toBe("Bench Press");
    // A word the name repeats counts once.
    const side: HubExercise = { id: "7", name: "Lateral Squats Or Side Squats", muscle: [7], muscleRelevance: [7, 8, 14], equipment: [1] };
    expect(searchExercises([side, POWER], "squat, barbell").map((e) => e.name)).toEqual(["Power Squats", "Lateral Squats Or Side Squats"]);
  });

  it("shows each result's equipment and muscles to Coach", async () => {
    const text = (await runTool("search_exercises", { query: "squat" }, ctx())).text.split("\n")[0];
    expect(text).toBe("COROS exercises: Squats (bodyweight; hamstrings · quads, glutes); Power Squats (barbell; quads · hamstrings, adductors, glutes)");
  });

  it("points out a weight on an exercise COROS lists as bodyweight alone, once across a plan", async () => {
    const legs = (exercise: string, kg?: number) => ({ name: "Legs", sport: "strength", blocks: [lift(exercise, kg), lift("Lying Leg Curls", 40)] });
    const loaded = await runTool("propose_workout", { date: "2026-12-19", workout: legs("Squats", 60) }, ctx());
    expect(loaded.text).toContain("Check: COROS lists “Squats” as bodyweight alone");
    expect((await runTool("propose_workout", { date: "2026-12-19", workout: legs("Power Squats", 60) }, ctx())).text).not.toContain("Check:");
    expect((await runTool("propose_workout", { date: "2026-12-19", workout: legs("Squats") }, ctx())).text).not.toContain("Check:");
    const plan = await runTool("propose_training_plan", { start_date: "2026-12-19", name: "Block", workouts: [{ day: 1, workout: legs("Squats", 60) }, { day: 3, workout: legs("Squats", 62.5) }] }, ctx());
    expect(plan.text.match(/Check: COROS lists “Squats”/g)).toHaveLength(1);
    const step = (exercise: HubExercise, low: number) => ({ kind: "training" as const, target: "reps" as const, count: 8, intensity: { kind: "weight" as const, low }, exercise });
    expect(weightOnBodyweight({ name: "", sport: "strength", description: "", blocks: [{ repeats: null, steps: [step(DIPS, 10)] }, { repeats: null, steps: [step(BENCH, 60)] }] })).toEqual(["Dips"]);
  });

  it("shows on the card the muscles COROS's map will, and the app's own for an exercise COROS gives none", () => {
    expect(stepMuscles({ exercise: BENCH })).toEqual([["chest", 1], ["triceps", 0.5]]);
    expect(stepMuscles({ exercise: { id: "", name: "Barbell Bench Press" } })?.[0][0]).toBe("chest");
    const w: HubWorkout = { name: "Push", sport: "strength", description: "", blocks: [
      { repeats: null, steps: [{ kind: "training", target: "reps", count: 8, sets: 4, intensity: { kind: "weight", low: 60 }, exercise: BENCH }] },
      { repeats: null, steps: [{ kind: "training", target: "reps", count: 10, sets: 2, intensity: { kind: "bodyweight" }, exercise: DIPS }] }] };
    const body = workoutBody(w);
    // Chest 4 + 2 sets; triceps half of each (2 + 1); shoulders half of the dips' 2.
    expect(body.shares?.map((s) => [s.name, s.value])).toEqual([["Chest", "6"], ["Triceps", "3"], ["Shoulders", "1"]]);
  });
});
