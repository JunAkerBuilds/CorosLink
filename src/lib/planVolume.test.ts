import { describe, expect, it } from "vitest";
import { sampleLibrary } from "@/data/sample/workoutLibrary";
import { sampleProfile } from "@/data/sample/workouts";
import type { BuilderDoc } from "./builder";
import {
  createTrainingPlan, measureBars, measureText, peakBy, planEntryFromWorkout, renameEntry, scheduledWeeks, trainingPlanEntryMetrics, weekMeasures, weekVolumeText, withEntryDoc,
  type PlanEnv, type PlanWorkout, type TrainingPlanDocument, type TrainingPlanEntry,
} from "./plan";
import { entryWhere, openWorkoutText, workoutStepsText } from "./planWorkout";

function env(): PlanEnv {
  let n = 0;
  return { newId: (prefix) => `${prefix}:${++n}`, now: () => "2026-11-20T08:00:00.000Z" };
}
const doc = (id: string) => sampleLibrary.find((w) => w.id === id)!.doc;
const workout = (id: string): PlanWorkout => ({ key: id, name: doc(id).name, sport: doc(id).sport, doc: doc(id) });
const TIMED = "sample-lib-sweet"; // 85 min on the bike
const RUN = "sample-lib-cruise"; // 9.6 km run

/** Week 1: the ride (Tue, load 100) and the run (Thu, load 60); week 2: the ride (load 220); the run again in the holding area. */
function plan(e = env()): TrainingPlanDocument {
  const p = createTrainingPlan("Block", "local", e);
  const at = (w: number, d: number | undefined, id: string, load?: number): TrainingPlanEntry => ({ ...planEntryFromWorkout(workout(id), w, d, undefined, e), ...(load ? { plannedTrainingLoad: load } : {}) });
  return { ...p, startDate: "2026-11-30", entries: [at(0, 1, TIMED, 100), at(0, 3, RUN, 60), at(1, 1, TIMED, 220), at(0, undefined, RUN)] };
}

describe("weekly volume", () => {
  it("sums each week's time and distance from its scheduled workouts; the holding area counts in no week", () => {
    const weeks = scheduledWeeks(plan());
    expect(weeks.map((w) => [w.durationSeconds, w.distanceMeters])).toEqual([[5100, 9600], [5100, 0], [0, 0], [0, 0]]);
    expect(weekVolumeText(weeks[0])).toBe("1 h 25 min · 9.60 km");
    expect(weekVolumeText(weeks[1])).toBe("1 h 25 min");
    expect(weekVolumeText(weeks[2])).toBe("");
  });
  it("offers only the measures some week has, and finds each one's biggest week", () => {
    const weeks = scheduledWeeks(plan());
    expect(weekMeasures(weeks)).toEqual(["load", "time", "distance"]);
    expect(weekMeasures([{ workouts: 1, durationSeconds: 600, distanceMeters: 0, trainingLoad: 0 }])).toEqual(["time"]);
    expect(peakBy(weeks, "load")).toEqual({ index: 1, value: 220 });
    expect(peakBy(weeks, "time")).toEqual({ index: 0, value: 5100 });
    expect(peakBy(weeks, "distance")).toEqual({ index: 0, value: 9600 });
    expect(peakBy(weeks.slice(2), "distance")).toEqual({ index: -1, value: 0 });
  });
  it("draws the chart by the picked measure, with full-precision labels", () => {
    const p = plan(), weeks = scheduledWeeks(p);
    const bars = measureBars(p, weeks, "distance");
    expect(bars.map((b) => b.share)).toEqual([1, 0, 0, 0]);
    expect(bars[0].text).toBe("9.60 km");
    expect(measureBars(p, weeks, "time").map((b) => b.text)).toEqual(["1 h 25 min", "1 h 25 min", "0 min", "0 min"]);
    expect(measureText(1234.4, "load")).toBe("1,234");
  });
});

describe("one plan workout", () => {
  it("says where it sits", () => {
    const p = plan();
    expect(entryWhere(p, p.entries[2])).toBe("Week 2 · Tue 8 Dec");
    expect(entryWhere({ startDate: undefined }, p.entries[2])).toBe("Week 2 · Tue");
    expect(entryWhere(p, p.entries[3])).toBe("Holding area");
  });
  it("spells out its steps for Coach, with its id so Coach changes that entry", () => {
    const p = plan(), ride = p.entries[0];
    const steps = workoutStepsText(ride);
    expect(steps.length).toBeGreaterThan(2);
    expect(steps).toContain("3 ×");
    const text = openWorkoutText(p, ride);
    expect(text).toContain(`plan entry id ${ride.id}`);
    expect(text).toContain("Week 1 · Tue 1 Dec");
    expect(text).toContain("85 min, load 100");
    expect(text).toContain("Its steps:");
    expect(workoutStepsText({ ...ride, workout: { ...ride.workout!, doc: undefined } })).toEqual([]);
  });
  it("doesn't put a second 'rest' before a swim rest folded into its step", () => {
    const doc: BuilderDoc = { name: "Pool", sport: "swim", description: "", poolLength: 25, items: [
      { type: "repeat", id: "r", count: 4, steps: [
        { type: "step", id: "s", kind: "training", target: "distance", meters: 100, intensity: { kind: "none" } },
        { type: "step", id: "t", kind: "rest", target: "time", seconds: 60, intensity: { kind: "none" } },
      ] },
    ] };
    const entry = planEntryFromWorkout({ key: "pool", name: "Pool", sport: "swim", doc }, 0, 0, undefined, env());
    const steps = workoutStepsText(entry);
    expect(steps).toContain("  Swim · 100 m · 1:00 rest");
    expect(steps.join("\n")).not.toContain("rest 1:00 rest");
  });
  it("renames the card, the workout and its steps document together", () => {
    const ride = plan().entries[0];
    const named = renameEntry(ride, "Sweet spot, long");
    expect([named.title, named.workout?.name, named.workout?.doc?.name]).toEqual(["Sweet spot, long", "Sweet spot, long", "Sweet spot, long"]);
    expect(ride.title).not.toBe("Sweet spot, long");
  });
  it("takes edited steps, drops the old recorded figures and scales a recorded load by the new time", () => {
    const ride = { ...plan().entries[0], plannedDurationSeconds: 999, notes: "Keep cadence high" };
    const shorter = { ...ride.workout!.doc!, name: "Shorter ride", items: ride.workout!.doc!.items.slice(0, 1) };
    const next = withEntryDoc(ride, shorter);
    expect(next.title).toBe("Shorter ride");
    expect(next.workout?.doc?.items).toHaveLength(1);
    expect(next.plannedDurationSeconds).toBeUndefined();
    expect(next.notes).toBe("Keep cadence high");
    const before = trainingPlanEntryMetrics(ride).durationSeconds, after = trainingPlanEntryMetrics(next).durationSeconds;
    expect(after).toBeLessThan(before);
    expect(next.plannedTrainingLoad).toBe(Math.round(100 * (after / before)));
    // With the athlete's paces the load comes from the steps themselves, so the recorded one isn't kept.
    const run = { ...plan().entries[1] };
    const paced = withEntryDoc(run, run.workout!.doc!, sampleProfile.pacing);
    expect(paced.plannedTrainingLoad).toBeUndefined();
    expect(trainingPlanEntryMetrics(paced, sampleProfile.pacing).trainingLoad).toBeGreaterThan(0);
  });
});
