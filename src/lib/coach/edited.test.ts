import { describe, expect, it } from "vitest";
import type { HubWorkout, HubWorkoutStep } from "@/data/hub";
import type { WorkoutCard } from "@/data/coach";
import { estimate, followTitle, mainSet, phrase, phraseAt, settledNote } from "./edited";

const none = { kind: "none" as const };
const step = (p: Partial<HubWorkoutStep>): HubWorkoutStep => ({ kind: "training", target: "time", intensity: none, ...p });
const run = (rounds: number, work: Partial<HubWorkoutStep>): HubWorkout => ({
  name: "", sport: "run", description: "",
  blocks: [
    { repeats: null, steps: [step({ kind: "warmup", target: "time", seconds: 900 })] },
    { repeats: rounds, steps: [step(work), step({ kind: "rest", target: "time", seconds: 120 })] },
    { repeats: null, steps: [step({ kind: "cooldown", target: "time", seconds: 600 })] },
  ],
});

describe("the main set", () => {
  it("is the repeat with the most work", () => {
    const set = mainSet(run(4, { target: "distance", meters: 2000 }));
    expect(set?.rounds).toBe(4);
    expect(set?.step.meters).toBe(2000);
  });
  it("reads as a name would say it", () => {
    expect(phrase({ rounds: 4, step: step({ target: "time", seconds: 60 }) })).toBe("4 × 1 min");
    expect(phrase({ rounds: 6, step: step({ target: "distance", meters: 800 }) })).toBe("6 × 800 m");
    expect(phrase({ rounds: 3, step: step({ target: "distance", meters: 2000 }) })).toBe("3 × 2 km");
    expect(phrase({ rounds: 8, step: step({ target: "time", seconds: 90 }) })).toBe("8 × 1:30");
    expect(phrase({ rounds: null, step: step({ target: "time", seconds: 2700 }) })).toBe("45 min");
    expect(phrase({ rounds: 4, step: step({ target: "open" }) })).toBeNull();
  });
  it("is found in a name whatever its spelling", () => {
    const set = { rounds: 4, step: step({ target: "time", seconds: 60 }) };
    for (const name of ["4 × 1 min", "4x1min", "4 x 60 s", "4 × 1'"]) expect(phraseAt(`Tempo ${name} today`, set)).not.toBeNull();
    expect(phraseAt("Tempo 3 × 1 min", set)).toBeNull();
    expect(phraseAt("14 × 1 min", set)).toBeNull();
  });
});

describe("the title follows the steps", () => {
  it("rewrites only the part that names the steps", () => {
    const coach = run(4, { target: "time", seconds: 60 });
    const edited = run(4, { target: "distance", meters: 3000 });
    expect(followTitle("Hill 4 × 1 min", coach, edited)).toBe("Hill 4 × 3 km");
  });
  it("follows the rounds", () => {
    expect(followTitle("Tempo 3 × 2 km", run(3, { target: "distance", meters: 2000 }), run(4, { target: "distance", meters: 2000 }))).toBe("Tempo 4 × 2 km");
  });
  it("keeps a name that doesn't spell the steps out", () => {
    expect(followTitle("Long run, fast finish", run(3, { target: "distance", meters: 2000 }), run(4, { target: "distance", meters: 2000 }))).toBe("Long run, fast finish");
  });
});

describe("about how far", () => {
  it("counts timed warm-ups and cool-downs at the easy pace", () => {
    const w = run(4, { target: "distance", meters: 3000, intensity: { kind: "pace", low: 270, high: 280 } });
    const e = estimate(w, 347);
    // 12 km of reps, 25 min of warm-up and cool-down at 5:47 /km; the rests have no pace of their own.
    expect(e.meters / 1000).toBeCloseTo(12 + 1500 / 347, 1);
    expect(e.guessed).toBe(true);
  });
  it("leaves timed steps out without a pace to count them at", () => {
    expect(estimate(run(4, { target: "distance", meters: 1000 })).meters).toBe(4000);
  });
});

describe("Coach's note follows the athlete's version", () => {
  const card = { kind: "workout", id: "w", date: "2026-12-14", note: "Hold 4:30–4:40 and no faster." } as WorkoutCard;
  const hub = run(3, { target: "distance", meters: 2000 });
  it("is owed once the steps are the athlete's, Coach's own kept aside", () => {
    const edited = settledNote({ ...card, coachHub: hub });
    expect(edited).toMatchObject({ note: "", noteState: "owed", coachNote: "Hold 4:30–4:40 and no faster." });
  });
  it("is owed once the day is the athlete's", () => {
    expect(settledNote({ ...card, date: "2026-12-13", coachDate: "2026-12-14" }).noteState).toBe("owed");
  });
  it("keeps Coach's own aside through a second change", () => {
    const once = settledNote({ ...card, coachHub: hub });
    const twice = settledNote({ ...once, note: "A fourth rep adds about 21 load.", noteState: undefined });
    expect(twice.coachNote).toBe("Hold 4:30–4:40 and no faster.");
    expect(twice.noteState).toBe("owed");
  });
  it("comes back as Coach's own with Coach's version", () => {
    const back = settledNote({ ...card, note: "A fourth rep adds about 21 load.", coachNote: "Hold 4:30–4:40 and no faster." });
    expect(back.note).toBe("Hold 4:30–4:40 and no faster.");
    expect(back.coachNote).toBeUndefined();
    expect(back.noteState).toBeUndefined();
  });
  it("leaves a card that was never changed as it is", () => {
    expect(settledNote(card)).toBe(card);
  });
});
