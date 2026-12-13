import { describe, expect, it } from "vitest";
import type { HubWorkout } from "@/data/hub";
import { docToHub, listSteps } from "@/lib/builder";
import { docOf, liftSteps, newLift, withLiftStep, withNewLift, withoutLift, withRepeats, withStep } from "./WorkoutEditing";
import { gymItems, parseWorkout } from "@/lib/coach/workout";

const TEMPO: HubWorkout = {
  name: "Tempo 3 × 2 km", sport: "run", description: "",
  blocks: [
    { repeats: null, steps: [{ kind: "warmup", target: "time", seconds: 900, intensity: { kind: "none" } }] },
    { repeats: 3, steps: [{ kind: "training", target: "distance", meters: 2000, intensity: { kind: "pace", low: 270, high: 280 } }, { kind: "rest", target: "time", seconds: 120, intensity: { kind: "none" } }] },
    { repeats: null, steps: [{ kind: "cooldown", target: "time", seconds: 600, intensity: { kind: "none" } }] },
  ],
};

describe("editing a Coach workout on its card", () => {
  it("reads the card's COROS workout as the builder's form and back unchanged", () => {
    expect(docToHub(docOf(TEMPO))).toEqual(TEMPO);
  });
  it("counts steps the way the card lists them, a repeat's steps once each", () => {
    expect(listSteps(docOf(TEMPO).items).map((s) => s.kind)).toEqual(["warmup", "training", "rest", "cooldown"]);
  });
  it("changes one step and leaves the rest as Coach wrote them", () => {
    const doc = docOf(TEMPO);
    const rep = listSteps(doc.items)[1];
    const hub = docToHub(withStep(doc, 1, { ...rep, meters: 1600, intensity: { ...rep.intensity, low: 265, high: 275 } }));
    expect(hub.blocks[1].steps[0]).toMatchObject({ meters: 1600, intensity: { kind: "pace", low: 265, high: 275 } });
    expect(hub.blocks[0]).toEqual(TEMPO.blocks[0]);
    expect(hub.blocks[1].steps[1]).toEqual(TEMPO.blocks[1].steps[1]);
  });
  it("sets a repeat's count within COROS's limits", () => {
    expect(withRepeats(TEMPO, 1, 4).blocks[1].repeats).toBe(4);
    expect(withRepeats(TEMPO, 1, 1).blocks[1].repeats).toBe(2);
    expect(withRepeats(TEMPO, 1, 400).blocks[1].repeats).toBe(99);
  });
});

describe("editing a gym workout's lifts on its card", () => {
  const made = parseWorkout({
    name: "Lower body strength", sport: "strength", blocks: [
      { steps: [{ kind: "warmup", target: "time", seconds: 480, intensity: { kind: "none" }, name: "Bike and mobility" }] },
      { steps: [{ kind: "training", target: "reps", count: 6, sets: 4, restSeconds: 150, exercise: "Back squat", intensity: { kind: "weight", low: 80 } }] },
      { steps: [{ kind: "training", target: "time", seconds: 45, sets: 3, restSeconds: 45, exercise: "Plank", intensity: { kind: "bodyweight" } }] },
      { steps: [{ kind: "cooldown", target: "time", seconds: 300, intensity: { kind: "none" }, name: "Stretch" }] },
    ],
  }, "2026-12-15", "w");
  if ("error" in made) throw new Error(made.error);
  const draft = made.draft!;

  it("lists the lifts between the warm-up and the cool-down", () => {
    expect(liftSteps(draft).map((x) => x.s.name)).toEqual(["Back squat", "Plank"]);
  });
  it("changes, removes and adds a lift, the new one before the cool-down", () => {
    const heavier = withLiftStep(draft, 0, { ...liftSteps(draft)[0].s, intensity: { kind: "weight", low: 82.5 } });
    expect(liftSteps(heavier)[0].s.intensity).toEqual({ kind: "weight", low: 82.5 });
    expect(liftSteps(withoutLift(draft, 1)).map((x) => x.s.name)).toEqual(["Back squat"]);
    const more = withNewLift(draft, newLift("Hip thrust"));
    expect(liftSteps(more).map((x) => x.s.name)).toEqual(["Back squat", "Plank", "Hip thrust"]);
    expect(more.blocks.at(-1)?.steps[0].kind).toBe("cooldown");
  });
  it("writes the lines this computer's calendar keeps the way a new card's are written", () => {
    const lines = gymItems(withLiftStep(draft, 0, { ...liftSteps(draft)[0].s, sets: 5 }), "w").map((i) => (i.type === "step" ? i.label : ""));
    expect(lines).toEqual(["Bike and mobility", "Back squat · 5 × 6 · 80 kg", "Plank · 3 × 0:45 · bodyweight", "Stretch"]);
    expect(gymItems(draft, "w").map((i) => (i.type === "step" ? i.label : ""))).toEqual(made.workout!.items.map((i) => (i.type === "step" ? i.label : "")));
  });
});
