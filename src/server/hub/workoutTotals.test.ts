// The totals a program carries to COROS.
import { describe, expect, it } from "vitest";
import type { HubWorkout } from "@/data/hub";
import { buildProgram } from "./workout";

describe("a program's estimated time", () => {
  it("is the timed steps' sum", () => {
    const run: HubWorkout = { name: "Easy", sport: "run", description: "", blocks: [
      { repeats: 2, steps: [{ kind: "training", target: "time", seconds: 600, intensity: { kind: "none" } }, { kind: "rest", target: "time", seconds: 60, intensity: { kind: "none" } }] }] };
    expect(buildProgram(run).estimatedTime).toBe(1320);
  });

  it("is left out when no step is timed, so COROS's own duration shows", () => {
    const gym: HubWorkout = { name: "Legs", sport: "strength", description: "", blocks: [
      { repeats: null, steps: [{ kind: "training", target: "reps", count: 8, intensity: { kind: "none" }, exercise: { id: "2", name: "Squat" }, sets: 3 }] }] };
    const program = buildProgram(gym);
    expect("estimatedTime" in program).toBe(false);
    // Editing a program that had one drops it too.
    expect("estimatedTime" in buildProgram(gym, { ...program, estimatedTime: 0 })).toBe(false);
  });
});
