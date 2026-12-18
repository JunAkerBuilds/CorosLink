// Coach reads the sets the watch logged as the gym log, as the Strength screen and the activity page show them: an
// athlete who logs on the watch alone has their lifts there, not only laps with time and heart rate.
import { describe, expect, it } from "vitest";
import { REF_EPOCH_UNIX } from "@/data/sync/native";
import { readStrengthProgress } from "./analysis";
import { athleteItems, type Row } from "./items";
import { readStrength } from "./read";
import { liftHistory } from "./strengthCard";

const NOW = Date.UTC(2026, 11, 16, 12);
const clock = { nowMs: NOW, offsetMin: 0 };
/** Days ago at 18:00 UTC, as a ref date. */
const ref = (daysAgo: number) => Math.round((NOW - daysAgo * 86_400_000 + 6 * 3_600_000) / 1000) - REF_EPOCH_UNIX;
/** FIT's exercise_category 28 is squat. */
const squats = (kg: number, reps: number[]) => reps.map((r, i) => ({ startS: 60 + i * 180, durationS: 50, reps: r, weightKg: kg, category: 28 }));

function rows(extra: Row[] = []): Row[] {
  return [
    { collection: "activity", id: "W1", body: { name: "Leg Day", sport: "strength", start: ref(33), durationSeconds: 3000 } },
    { collection: "activity.detail", id: "W1", body: { sets: squats(86, [10, 10]) } },
    { collection: "activity", id: "W2", body: { name: "Leg Day", sport: "strength", start: ref(3), durationSeconds: 3000 } },
    { collection: "activity.detail", id: "W2", body: { sets: squats(60, [8, 7, 7]) } },
    { collection: "activity", id: "R1", body: { name: "Easy run", sport: "run", start: ref(2), durationSeconds: 1800 } },
    { collection: "activity.detail", id: "R1", body: { laps: [{ n: 1, durationS: 1800 }] } },
    ...extra,
  ];
}

describe("Coach and the watch's sets", () => {
  it("reads strength workouts the watch logged as gym workouts, with their weights and reps", () => {
    const items = athleteItems(rows(), new Date(NOW));
    expect(items.gymWorkouts.map((w) => w.id)).toEqual(["W2", "W1"]);
    expect([...items.watchWorkouts]).toEqual(["W2", "W1"]);
    const text = readStrength(items, clock, { topic: "workouts" });
    expect(text).toContain("Last 2 gym workouts (of 2)");
    expect(text).toContain("logged on the watch [activity W2]");
    expect(text).toContain("Squat: 60 kg × 8, 60 kg × 7, 60 kg × 7");
    expect(text).toContain("Squat: 86 kg × 10, 86 kg × 10");
    // Last time's lift, which Coach's workouts build on, is the newest.
    expect(liftHistory(items.gymWorkouts, items.exerciseNames).get("squat")).toMatchObject({ kg: 60, reps: 8 });
    // Progress session by session, with the sets' reps rather than the watch's timing of them as holds.
    const progress = readStrengthProgress(items, clock, { exercise: "squat" });
    expect(progress).toContain('"Squat": 2 sessions');
    expect(progress).toContain("2 sets · 20 reps · top 86 kg × 10 · est. 1RM 114.67 kg · volume 1720 kg");
    expect(progress).toContain("3 sets · 22 reps · top 60 kg × 8 · est. 1RM 76 kg · volume 1320 kg");
    expect(progress).not.toContain("hold");
    expect(progress).toContain("can each cover several lifts");
    expect(liftHistory(items.gymWorkouts, items.exerciseNames).get("squat")?.seconds).toBe(0);
  });

  it("leaves the watch's warm-up sets out", () => {
    const sets = [{ startS: 0, durationS: 40, reps: 10, weightKg: 20, category: 28, phase: "warmUp" as const }, ...squats(70, [6])];
    const items = athleteItems([
      { collection: "activity", id: "W1", body: { name: "Legs", sport: "strength", start: ref(2), durationSeconds: 1200 } },
      { collection: "activity.detail", id: "W1", body: { sets } },
    ], new Date(NOW));
    expect(readStrengthProgress(items, clock, { exercise: "squat" })).toContain("1 sets · 6 reps · top 70 kg × 6");
  });

  it("keeps a named lift's last time over a watch category of the same name", () => {
    // Back squats logged on the phone ten days ago; goblet squats the watch logged as "Squat" three days ago.
    const phone = { id: "G1", name: "Legs", start: ref(10), end: ref(10) + 3000, entries: [{ id: "e", exerciseID: "back-squat", sets: [{ id: "s", kind: "normal", weightKg: 100, reps: 5, doneAt: ref(10) + 600 }] }] };
    const items = athleteItems([
      { collection: "activity", id: "W2", body: { name: "Legs", sport: "strength", start: ref(3), durationSeconds: 1200 } },
      { collection: "activity.detail", id: "W2", body: { sets: squats(20, [12, 12]) } },
      { collection: "gym.workout", id: "G1", body: phone },
      { collection: "view.strength", id: "me", body: { exerciseNames: { "back-squat": "Squat" } } },
    ], new Date(NOW));
    const lifts = liftHistory(items.gymWorkouts, items.exerciseNames);
    expect(lifts.get("squat")).toEqual({ kg: 100, reps: 5, seconds: 0 });
    // The watch's own entry stays readable by its id.
    expect(lifts.get("watch 28")).toMatchObject({ kg: 20, reps: 12 });
    // Without a named one, the watch's category is the last time.
    expect(liftHistory(items.gymWorkouts.filter((w) => w.id === "W2"), items.exerciseNames).get("squat")).toEqual({ kg: 20, reps: 12, seconds: 0 });
  });

  it("names exercises as the Strength screen does: the phone's over the athlete's own, either over the watch's", () => {
    const items = athleteItems(rows([
      { collection: "gym.meta", id: "me", body: { customExercises: [{ id: "x", name: "Mine" }, { id: "y", name: "Own name" }] } },
      { collection: "view.strength", id: "me", body: { exerciseNames: { x: "Phone name" } } },
    ]), new Date(NOW));
    expect(items.exerciseNames).toMatchObject({ x: "Phone name", y: "Own name", "watch-28": "Squat" });
  });

  it("uses the athlete's corrections and own exercises", () => {
    const correction = { sets: [8, 7, 7].map((repetitions, source) => ({ source, exercise: 28, exerciseID: "custom-1", weightKg: 62.5, repetitions })), count: 3, editedAt: ref(2) };
    const items = athleteItems(rows([
      { collection: "strength.correction", id: "W2", body: correction },
      { collection: "gym.meta", id: "me", body: { customExercises: [{ id: "custom-1", name: "Hack squat" }] } },
    ]), new Date(NOW));
    const text = readStrength(items, clock, { topic: "workouts" });
    expect(text).toContain("Hack squat: 62.5 kg × 8, 62.5 kg × 7, 62.5 kg × 7");
    expect(liftHistory(items.gymWorkouts, items.exerciseNames).get("hack squat")).toMatchObject({ kg: 62.5 });
  });

  it("keeps the phone's workout for a session both logged, and leaves out recordings without sets", () => {
    const phone = { id: "G1", name: "Leg Day", start: ref(3) + 30, end: ref(3) + 2900, entries: [{ id: "e", exerciseID: "back-squat", sets: [{ id: "s", kind: "normal", weightKg: 65, reps: 8, doneAt: ref(3) + 600 }] }] };
    const items = athleteItems(rows([
      { collection: "gym.workout", id: "G1", body: phone },
      { collection: "view.strength", id: "me", body: { exerciseNames: { "back-squat": "Back squat" } } },
      { collection: "activity", id: "W3", body: { name: "Mobility", sport: "strength", start: ref(1), durationSeconds: 900 } },
    ]), new Date(NOW));
    expect(items.gymWorkouts.map((w) => w.id)).toEqual(["G1", "W1"]);
    expect([...items.watchWorkouts]).toEqual(["W1"]);
    expect(readStrength(items, clock, { topic: "workouts" })).toContain("Back squat: 65 kg × 8");
  });

  it("says plainly when there is nothing from either", () => {
    const items = athleteItems(rows().filter((r) => r.id === "R1"), new Date(NOW));
    expect(readStrength(items, clock, { topic: "workouts" })).toBe("No gym workouts: none logged on the phone, and no strength activity with sets from the watch.");
  });
});
