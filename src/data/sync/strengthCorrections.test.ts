import { describe, expect, it } from "vitest";
import type { NativeStrengthCorrection, NativeStrengthFix } from "./native";
import {
  addRow, correctedSets, correctionFor, draftFor, draftFrom, fixesOf, keptCount, newEntry, replaced, sameDraft, splitAt, toSave, untouched, watchOrder,
  withoutRow,
} from "./strengthCorrections";

// The phone's own cases (CorosKit StrengthCorrectionsTests), as this computer's detail holds the watch's sets: only
// the working ones. Squat 5 × 100, (rest), squat 5 × 100, (rest), bench 8 × 60.
const SQUAT = 28, BENCH = 0;
const watch = () => [
  { startS: 0, durationS: 30, reps: 5, weightKg: 100, category: SQUAT },
  { startS: 120, durationS: 30, reps: 5, weightKg: 100, category: SQUAT },
  { startS: 240, durationS: 40, reps: 8, weightKg: 60, category: BENCH },
];
const NOW = 820_000_000;
/** What saving these fixes keeps, as a correction (the test fails when it isn't one). */
const kept = (fixes: NativeStrengthFix[]): NativeStrengthCorrection => {
  const saved = toSave(draftFrom(fixes), watch(), NOW);
  if (saved === null || saved === "watch") throw new Error(`not a correction: ${saved}`);
  return saved;
};

describe("a superset in the editor", () => {
  // A superset of two exercises in turn, two rounds, then a plank.
  const planned = () => [
    { startS: 0, durationS: 30, reps: 8, name: "Reverse Lunge", superset: 1 },
    { startS: 60, durationS: 30, reps: 16, name: "Lateral Squat", superset: 1 },
    { startS: 120, durationS: 30, reps: 7, name: "Reverse Lunge", superset: 1 },
    { startS: 180, durationS: 30, reps: 15, name: "Lateral Squat", superset: 1 },
    { startS: 240, durationS: 60, category: 19 },
  ];

  it("gathers each exercise's sets, and saves nothing when nothing changed", () => {
    const draft = draftFor(planned(), undefined);
    expect(draft.map((e) => [e.named ?? e.exercise, e.superset, e.rows.map((r) => r.source)])).toEqual([["Reverse Lunge", 1, [0, 2]], ["Lateral Squat", 1, [1, 3]], [19, undefined, [4]]]);
    expect(fixesOf(draft).map((f) => f.source)).toEqual([0, 1, 2, 3, 4]);
    expect(toSave(draft, planned(), NOW)).toBe("watch");
  });

  it("keeps a set added to one of its exercises after that exercise's last set, in the superset", () => {
    const draft = draftFor(planned(), undefined);
    draft[0] = addRow(draft[0]);
    draft[0].rows[2].reps = 6;
    const saved = toSave(draft, planned(), NOW);
    if (saved === null || saved === "watch") throw new Error("not a correction");
    expect(saved.sets.map((f) => f.source ?? `+${f.repetitions}`)).toEqual([0, 1, 2, "+6", 3, 4]);
    const sets = correctedSets(planned(), saved);
    expect(sets.map((s) => [s.reps, s.superset])).toEqual([[8, 1], [16, 1], [7, 1], [6, 1], [15, 1], [undefined, undefined]]);
    // Read back, the added set is with its exercise again.
    expect(draftFor(planned(), saved).map((e) => e.rows.length)).toEqual([3, 2, 1]);
  });
});

describe("a correction laid over the watch's sets", () => {
  it("keeps the planned exercise's name and the phase the watch logged", () => {
    const planned = [
      { startS: 0, durationS: 60, reps: 10, category: 31, name: "Warm-up", phase: "warmUp" as const },
      { startS: 100, durationS: 30, reps: 8, name: "Reverse Lunge" },
      { startS: 200, durationS: 30, reps: 8, name: "Reverse Lunge" },
    ];
    const fixes = untouched(planned);
    fixes[1] = { ...fixes[1], repetitions: 9 };
    fixes[2] = { ...fixes[2], exercise: SQUAT };
    const sets = correctedSets(planned, { sets: fixes, count: 3, editedAt: NOW });
    expect(sets.map((s) => [s.name, s.phase, s.reps])).toEqual([["Warm-up", "warmUp", 10], ["Reverse Lunge", undefined, 9], [undefined, undefined, 8]]);
    // The editor names them as the watch did, never saving the name.
    const draft = draftFor(planned, undefined);
    expect(draft.map((e) => [e.named, e.rows.length])).toEqual([["Warm-up", 1], ["Reverse Lunge", 2]]);
    expect(toSave(draft, planned, NOW)).toBe("watch");
  });


  it("keeps the watch's timing for changed reps and weight", () => {
    const fixes = untouched(watch());
    fixes[1] = { ...fixes[1], repetitions: 4, weightKg: 105 };
    const correction = kept(fixes);
    const sets = correctedSets(watch(), correction);
    expect(sets).toHaveLength(3);
    expect(sets[1]).toEqual({ startS: 120, durationS: 30, reps: 4, weightKg: 105, category: SQUAT });
    expect(sets[0]).toEqual(watch()[0]);
    expect(correctedSets(watch(), undefined)).toEqual(watch());
  });

  it("drops a removed set (its time is rest)", () => {
    const fixes = untouched(watch());
    fixes.splice(1, 1);
    const sets = correctedSets(watch(), kept(fixes));
    expect(sets.map((s) => s.startS)).toEqual([0, 240]);
    expect(sets[1].category).toBe(BENCH);
  });

  it("puts a set added by hand right before the watch's next set, and at the end", () => {
    const fixes = untouched(watch());
    fixes.splice(2, 0, { repetitions: 3, weightKg: 110, exercise: SQUAT });
    fixes.push({ repetitions: 6, weightKg: 60, exercise: BENCH });
    // One with no numbers isn't kept.
    fixes.push({ exercise: BENCH });
    const correction = kept(fixes);
    expect(correction.sets).toHaveLength(5);
    const sets = correctedSets(watch(), correction);
    expect(sets.map((s) => s.reps)).toEqual([5, 5, 3, 8, 6]);
    expect(sets[2]).toMatchObject({ startS: 240, durationS: 0 });
    expect(sets[4]).toMatchObject({ startS: 280, durationS: 0 });
    expect(sets.map((s) => s.startS)).toEqual([...sets.map((s) => s.startS)].sort((a, b) => a - b));
  });

  it("names the exercise picked instead, and the family's standard one is the watch's own naming", () => {
    const draft = draftFor(watch(), undefined);
    expect(draft.map((e) => e.rows.length)).toEqual([2, 1]);
    const legPress = { id: "leg-press", name: "Leg press", family: SQUAT };
    const swapped = [replaced(draft[0], legPress), draft[1]];
    const sets = correctedSets(watch(), kept(fixesOf(swapped)));
    expect(sets.slice(0, 2).map((s) => [s.category, s.exerciseID, s.exerciseName])).toEqual([[SQUAT, "leg-press", "Leg press"], [SQUAT, "leg-press", "Leg press"]]);
    expect(sets[2].exerciseID).toBeUndefined();
    // Picking the family's standard exercise changes nothing.
    expect(toSave([replaced(draft[0], { id: "squat-barbell", name: "Back squat", family: SQUAT, standard: true }), draft[1]], watch(), NOW)).toBe("watch");
  });

  it("goes when the fixes leave the watch's sets as they are, and saves nothing with no set left", () => {
    const fixes = untouched(watch());
    fixes[0] = { ...fixes[0], repetitions: 6 };
    const correction = kept(fixes);
    expect(fixesOf(draftFor(watch(), correction))).toEqual(fixes);
    expect(toSave(draftFrom(untouched(watch())), watch(), NOW)).toBe("watch");
    expect(toSave([], watch(), NOW)).toBeNull();
    // A set added with no numbers is no set.
    expect(toSave(draftFrom([{ exercise: BENCH }]), watch(), NOW)).toBeNull();
  });

  it("leaves another recording as the watch has it", () => {
    const fixes = untouched(watch());
    fixes[0] = { ...fixes[0], repetitions: 6 };
    const correction = kept(fixes);
    const other = watch().slice(0, 2);
    expect(correctionFor(other, correction)).toBeNull();
    expect(correctedSets(other, correction)).toEqual(other);
    expect(fixesOf(draftFor(other, correction))).toEqual(untouched(other));
  });

  it("writes the body a phone reads, and reads a phone's", () => {
    const fixes = untouched(watch());
    fixes[2] = { ...fixes[2], weightKg: 62.5 };
    expect(JSON.parse(JSON.stringify(kept(fixes)))).toEqual({
      sets: [
        { source: 0, repetitions: 5, weightKg: 100, exercise: SQUAT },
        { source: 1, repetitions: 5, weightKg: 100, exercise: SQUAT },
        { source: 2, repetitions: 8, weightKg: 62.5, exercise: BENCH },
      ],
      count: 3, editedAt: NOW,
    });
    // As a phone's JSONEncoder writes one: nil fields left out, a custom exercise named.
    const phone = { sets: [{ source: 1, repetitions: 6, exercise: SQUAT, exerciseID: "custom-1", exerciseName: "Hack squat" }, { source: 2 }], count: 3, editedAt: 818_000_000.5 };
    expect(correctedSets(watch(), phone)).toEqual([
      { startS: 120, durationS: 30, reps: 6, category: SQUAT, exerciseID: "custom-1", exerciseName: "Hack squat" },
      { startS: 240, durationS: 40 },
    ]);
  });

  it("orders the watch's sets by start, as a phone counts them", () => {
    const shuffled = [watch()[2], watch()[0], watch()[1]];
    expect(watchOrder(shuffled).map((s) => s.startS)).toEqual([0, 120, 240]);
    expect(untouched(shuffled).map((f) => f.source)).toEqual([0, 1, 2]);
    // A category a phone can't read back (32, run) isn't written.
    expect(untouched([{ startS: 0, durationS: 10, reps: 3, category: 32 }])).toEqual([{ source: 0, repetitions: 3 }]);
  });
});

describe("the draft", () => {
  it("adds a set like the last, deletes one, and drops an exercise left with none", () => {
    const draft = draftFor(watch(), undefined);
    const more = [addRow(draft[0]), draft[1]];
    expect(more[0].rows[2]).toMatchObject({ reps: 5, weightKg: 100 });
    expect(more[0].rows[2].source).toBeUndefined();
    expect(keptCount(more)).toBe(4);
    expect(withoutRow(more, more[1].rows[0].key)).toHaveLength(1);
    expect(sameDraft(draft, draftFor(watch(), undefined))).toBe(true);
    expect(sameDraft(more, draft)).toBe(false);
  });

  it("splits a run the watch logged as one exercise into two", () => {
    // Four whole-body sets: two squats and two lunges.
    const sets = [0, 100, 200, 300].map((startS) => ({ startS, durationS: 40, reps: 8, category: 29 }));
    const draft = draftFor(sets, undefined);
    expect(draft).toHaveLength(1);
    const two = splitAt(draft, draft[0].rows[2].key);
    expect(two.map((e) => e.rows.length)).toEqual([2, 2]);
    expect(splitAt(draft, draft[0].rows[0].key)).toEqual(draft);
    const named = [replaced(two[0], { id: "squat-barbell", name: "Back squat", family: SQUAT, standard: true }), replaced(two[1], { id: "walking-lunge", name: "Walking lunge", family: 17 })];
    const correction = toSave(named, sets, NOW) as NativeStrengthCorrection;
    expect(correctedSets(sets, correction).map((s) => [s.category, s.exerciseID])).toEqual([[SQUAT, undefined], [SQUAT, undefined], [17, "walking-lunge"], [17, "walking-lunge"]]);
    // Read back, the draft is the two exercises.
    expect(draftFor(sets, correction).map((e) => [e.exercise, e.rows.length])).toEqual([[SQUAT, 2], [17, 2]]);
  });

  it("adds an exercise with one empty set, which isn't kept until it has a number", () => {
    const draft = [...draftFor(watch(), undefined), newEntry({ id: "plank", name: "Plank", family: 19 })];
    expect(draft[2]).toMatchObject({ exercise: 19, exerciseID: "plank", exerciseName: "Plank" });
    expect(keptCount(draft)).toBe(3);
    expect(toSave(draft, watch(), NOW)).toBe("watch");
  });
});

describe("a set whose category a correction can't carry", () => {
  // A phone reads families 0 to 31 only, so a fix never holds the watch's 32 (a run): correcting any other set used to
  // turn that one into "Exercise".
  it("keeps the watch's own category, in the corrected sets and in the draft", () => {
    const RUN = 32;
    const sets = [{ startS: 0, durationS: 300, category: RUN }, ...watch().map((s) => ({ ...s, startS: s.startS + 400 }))];
    const fixes = untouched(sets);
    expect(fixes[0]).toEqual({ source: 0 });
    fixes[2] = { ...fixes[2], repetitions: 4 };
    const correction = toSave(draftFrom(fixes, sets), sets, NOW) as NativeStrengthCorrection;
    expect(correction.sets[0]).toEqual({ source: 0 });
    const corrected = correctedSets(sets, correction);
    expect(corrected[0]).toEqual({ startS: 0, durationS: 300, category: RUN });
    expect(corrected[2]).toMatchObject({ reps: 4, category: SQUAT });
    // A set added by hand has no watch set to take one from.
    expect(correctedSets(sets, { ...correction, sets: [...correction.sets, { repetitions: 5 }] }).at(-1)).toEqual({ startS: 680, durationS: 0, reps: 5 });
    const draft = draftFor(sets, correction);
    expect(draft[0]).toMatchObject({ shown: RUN, rows: [{ source: 0 }] });
    expect(draft[0].exercise).toBeUndefined();
    // Picking an exercise for it names it by what was picked, and isn't the watch's any more.
    expect(replaced(draft[0], { id: "x", name: "Rower", family: 2 })).not.toHaveProperty("shown");
  });
});

describe("a correction with no watch sets here", () => {
  // What a phone saved for a workout whose recording it sent without the watch's sets.
  const phone: NativeStrengthCorrection = {
    count: 4, editedAt: NOW,
    sets: [{ exercise: 0, repetitions: 10, source: 0, weightKg: 25 }, { exercise: 0, repetitions: 4, source: 1, weightKg: 25 }, { exercise: 0, repetitions: 5, source: 2, weightKg: 25 }, { exercise: 0, source: 3, weightKg: 25 }],
  };

  it("reads as the athlete left it, with no times", () => {
    expect(correctedSets(undefined, phone)).toEqual([
      { startS: 0, durationS: 0, untimed: true, reps: 10, weightKg: 25, category: 0 },
      { startS: 0, durationS: 0, untimed: true, reps: 4, weightKg: 25, category: 0 },
      { startS: 0, durationS: 0, untimed: true, reps: 5, weightKg: 25, category: 0 },
      { startS: 0, durationS: 0, untimed: true, weightKg: 25, category: 0 },
    ]);
  });

  it("keeps a set added by hand that has numbers, and drops a set named twice or past the count", () => {
    const sets = correctedSets([], { ...phone, count: 2, sets: [{ source: 0, repetitions: 8 }, { repetitions: 6 }, {}, { source: 0, repetitions: 9 }, { source: 2, repetitions: 3 }] });
    expect(sets.map((s) => s.reps)).toEqual([8, 6]);
  });

  it("isn't a correction to edit: there are no watch sets to count it against", () => {
    expect(correctionFor(undefined, phone)).toBeNull();
    expect(correctedSets(undefined, { ...phone, count: 0 })).toEqual([]);
  });
});
