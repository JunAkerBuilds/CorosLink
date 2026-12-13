import { describe, expect, it } from "vitest";
import { inUnits } from "@/lib/units";
import { docFromHub, docToHub, listSteps, withKind } from "@/lib/builder";
import { canAddLift, fitsSteps } from "@/lib/coach/limits";
import { docOf, swimSet } from "./WorkoutEditing";
import { parseWorkout } from "@/lib/coach/workout";
import { customRange, distanceInput, elevationInput, liftSeconds, nudgeValue, paceInput, speedInput, typedValue, weightInput, withPaceEnd } from "./stepInput";

describe("Coach step editor", () => {
  it("counts rows inside repeats once at the COROS boundary for forms, lifts and generation", () => {
    const step = { kind: "training", target: "time", seconds: 10 };
    const blocks = [{ repeats: 4, steps: Array(20).fill(step) }, { repeats: 2, steps: Array(19).fill(step) }];
    const workout = { name: "Intervals", sport: "run", blocks };
    expect(fitsSteps(38, 1)).toBe(true);
    expect(fitsSteps(38, 2)).toBe(false);
    expect(canAddLift(workout)).toBe(false);
    expect(parseWorkout(workout, "2026-12-11", "a")).not.toHaveProperty("error");
    blocks[1].steps.push(step);
    expect(parseWorkout(workout, "2026-12-11", "a")).toMatchObject({ error: expect.stringContaining("39 steps") });
  });

  it("checks the target limits in storage units before sending a change", () => inUnits("metric", () => {
    expect(typedValue(paceInput(), 200, "1:59")).toBeNull();
    expect(typedValue(paceInput(), 200, "24:01")).toBeNull();
    expect(nudgeValue(weightInput(), 999, 5)).toBe(999.5);
    expect(nudgeValue(speedInput(true), 99, 5)).toBe(100);
    expect(typedValue(speedInput(), 20, "150")).toBe(150);
    expect(customRange("heartRatePercent")).toEqual([20, 120]);
    expect(customRange("thresholdPacePercent")).toEqual([20, 140]);
    expect(customRange("ftpPercent")).toEqual([40, 300]);
  }));

  it("only edits the rest immediately after a swim in a compound repeat", () => {
    const work = { kind: "training", target: "distance", meters: 100, intensity: { kind: "none" } } as const;
    const doc = docOf({ name: "Pool", description: "", sport: "swim", blocks: [{ repeats: 4, steps: [
      work, work, { kind: "rest", target: "time", seconds: 30, intensity: { kind: "none" } },
    ] }] });
    let edited = doc;
    const apply = (next: typeof doc) => { edited = next; };
    expect(swimSet(doc, 0, apply)?.rest).toBeNull();
    expect(swimSet(doc, 1, apply)?.rest).toBe(30);
    swimSet(doc, 1, apply)?.onRest(45);
    expect(listSteps(edited.items).map((s) => s.seconds)).toEqual([undefined, undefined, 45]);
  });

  it("converts the labelled units to storage units and accepts decimal commas", () => inUnits("imperial", () => {
    expect(typedValue(distanceInput(false, 100), 0, "1")).toBeCloseTo(1609.344);
    expect(typedValue(distanceInput(true, 25), 0, "100")).toBeCloseTo(91.44);
    expect(typedValue(speedInput(), 0, "10")).toBeCloseTo(16.09344);
    expect(typedValue(paceInput(), 0, "8:00")).toBeCloseTo(480 / 1.609344);
    expect(typedValue(elevationInput(), 0, "+100")).toBeCloseTo(30.48);
    expect(typedValue(weightInput(), 0, "22,5")).toBeCloseTo(22.5 * 0.45359237);
    expect(typedValue(distanceInput(false, 100), 0, "900")).toBeNull();
  }));

  it.each(["metric", "imperial"] as const)("keeps storage precision after displaying %s", (units) => inUnits(units, () => {
    for (const [spec, value] of [[distanceInput(false, 100), 919.93], [distanceInput(true, 25), 22.86], [speedInput(), 14.543], [paceInput(), 240.9], [weightInput(), 24.765], [elevationInput(), 120.15]] as const) {
      expect(typedValue(spec, value, spec.text(value))).toBe(value);
      expect(nudgeValue(spec, spec.max, spec.step * 10)).toBe(spec.max);
      expect(nudgeValue(spec, spec.min, -spec.step * 10)).toBe(spec.min);
    }
  }));

  it("uses seconds for bare lift durations and prevents out-of-bounds keyboard or button nudges", () => {
    expect(typedValue(liftSeconds, 10, "30")).toBe(30);
    expect(typedValue(liftSeconds, 10, "1:30")).toBe(90);
    expect(typedValue(liftSeconds, 10, "3601")).toBeNull();
    expect(nudgeValue(liftSeconds, 1, -30)).toBe(1);
    expect(nudgeValue(liftSeconds, 3599, 50)).toBe(3600);
  });

  it("keeps an incomplete HYROX Station choice across a draft redraw", () => {
    const doc = docFromHub({ name: "Race", description: "", sport: "hyrox", blocks: [
      { repeats: null, steps: [{ kind: "training", target: "time", seconds: 60, intensity: { kind: "none" } }] },
    ] }, () => "s");
    const station = withKind(doc, listSteps(doc.items)[0], "training", true);
    const restored = docFromHub(docToHub({ ...doc, items: [station] }), () => "s");
    expect(listSteps(restored.items)[0].station).toBe(true);
  });
  it("keeps a typed pace end in its own field: From then To gives exactly what was typed", () => {
    const limits = { min: 120, max: 1440 };
    // 4:00–4:30, From typed 5:00: To moves along, keeping the 30 s width…
    const first = withPaceEnd({ low: 240, high: 270 }, "low", 300, limits);
    expect(first).toEqual({ low: 300, high: 330 });
    // …and To typed 5:30 leaves From at 5:00.
    expect(withPaceEnd(first, "high", 330, limits)).toEqual({ low: 300, high: 330 });
    expect(withPaceEnd({ low: 300, high: 330 }, "high", 280, limits)).toEqual({ low: 250, high: 280 });
    expect(withPaceEnd({ low: 240, high: 300 }, "low", 260, limits)).toEqual({ low: 260, high: 300 });
    expect(withPaceEnd({}, "low", 1440, limits)).toEqual({ low: 1440, high: 1440 });
  });

  it("gives a lift Coach wrote without rest the minute COROS gets, not No rest", () => {
    const made = parseWorkout({ name: "Legs", sport: "strength", blocks: [{ repeats: null, steps: [
      { kind: "training", target: "reps", count: 8, sets: 3, exercise: "Back squat" },
      { kind: "training", target: "reps", count: 8, sets: 3, restSeconds: 0, exercise: "Lunge" },
    ] }] }, "2026-12-11", "a");
    expect(made).not.toHaveProperty("error");
    const steps = ("draft" in made ? made.draft ?? made.hub : null)?.blocks.flatMap((b) => b.steps);
    expect(steps?.map((s) => s.restSeconds)).toEqual([60, 0]);
    // Its time counts that minute: 3 × 8 reps at 3 s, and two rests.
    expect("workout" in made && made.workout?.items[0]).toMatchObject({ length: { seconds: 3 * 24 + 2 * 60 } });
  });
});
