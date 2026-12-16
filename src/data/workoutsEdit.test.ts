// Saved workouts changed in the library itself, and a copy that also updates the one it came from: in the store on
// this computer, and through Training Hub when signed in to COROS. No request leaves the test.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { HubWorkout } from "@/data/hub";

const coros = vi.hoisted(() => ({
  signedIn: false,
  refuseUpdate: false,
  calls: [] as { what: string; id?: string; workout?: unknown }[],
  tempo: { name: "Tempo 5 km", sport: "run", description: "", blocks: [
    { repeats: null, steps: [{ id: "1", kind: "training", target: "distance", meters: 5000, intensity: { kind: "pace", low: 255, high: 265 } }] }] },
}));
// An in-memory store in place of sync's engine, as in local/synced.test.ts: kept workouts are synced items here.
const mem = vi.hoisted(() => {
  const items = new Map<string, Map<string, unknown>>();
  let revision = 0;
  return {
    reset() { items.clear(); revision++; },
    peekItems: (c: string) => [...(items.get(c) ?? new Map()).entries()].map(([id, body]) => ({ id, version: 1, body })),
    put: (c: string, id: string, body: unknown) => { (items.get(c) ?? items.set(c, new Map()).get(c)!).set(id, body); revision++; },
    remove: (c: string, id: string) => { items.get(c)?.delete(id); revision++; },
    subscribeSync: () => () => {},
    syncRevision: () => revision,
    syncLoaded: () => true,
  };
});
vi.mock("@/data/sync/engine", async (original) => ({ ...(await original<typeof import("@/data/sync/engine")>()), ...mem }));
vi.mock("@/data/sync", () => ({ syncView: async () => ({ all: () => [] }) }));
vi.mock("@/data/hub", async (original) => ({
  ...(await original<typeof import("@/data/hub")>()),
  hubSession: async () => ({ state: coros.signedIn ? "signedIn" : "signedOut" }),
  hubWorkout: async (id: string) => ({ origin: "coros", data: { id, name: coros.tempo.name, sportCode: 1, sport: "run", hasSteps: true, workout: coros.tempo, totals: { seconds: 0, meters: 5000, sets: 0 } } }),
  hubScheduleWorkout: async (_day: string, workout: unknown) => { coros.calls.push({ what: "schedule", workout }); return { origin: "coros", data: "9" }; },
  hubSaveWorkout: async (workout: unknown) => { coros.calls.push({ what: "add", workout }); return { origin: "coros", data: null }; },
  hubUpdateWorkout: async (id: string, workout: unknown) => {
    coros.calls.push({ what: "update", id, workout });
    if (coros.refuseUpdate) throw new Error("COROS said no");
  },
  hubDeleteWorkout: async (id: string) => { coros.calls.push({ what: "delete", id }); },
}));

import { libraryStore, libraryWorkouts, savedWorkouts, workoutStore } from "./local/workouts";
import { loadWorkoutBuilder, newStepId, removeLibraryWorkout, saveLibraryWorkout, scheduleWorkout, type Workout } from "./workouts";
import { docFromHub } from "@/lib/builder";

const kept = (id: string, name: string): Workout => ({
  id, name, sport: "run", date: "2026-12-01", repeatWeeks: 1, items: [], doc: { ...docFromHub(coros.tempo as HubWorkout, newStepId, false), name },
});

beforeEach(() => {
  coros.signedIn = false; coros.refuseUpdate = false; coros.calls = [];
  mem.reset();
  libraryStore.set([kept("lib-a", "Tempo 5 km"), kept("lib-b", "Long run")]);
  workoutStore.set([]);
});

describe("a saved workout kept on this computer", () => {
  it("opens as itself to edit, and as a copy that knows where it came from", async () => {
    const edit = await loadWorkoutBuilder({ edit: "lib-a" });
    expect(edit.origin).toBe("browser");
    expect(edit.data).toMatchObject({ editsLibrary: true, libraryId: "lib-a", fromLibrary: true, toCoros: false });
    const copy = await loadWorkoutBuilder({ library: "lib-a" });
    expect(copy.data).toMatchObject({ libraryId: "lib-a", fromLibrary: true });
    expect(copy.data.editsLibrary).toBeUndefined();
    await expect(loadWorkoutBuilder({ edit: "gone" })).rejects.toThrow("This workout is not in your library any more.");
  });

  it("is saved over itself, in its place, with no day and no second copy", async () => {
    const { doc } = (await loadWorkoutBuilder({ edit: "lib-a" })).data;
    await saveLibraryWorkout({ id: "lib-a", doc: { ...doc, name: "Tempo 6 km" }, toCoros: false });
    expect(libraryWorkouts().map((w) => [w.id, w.name])).toEqual([["lib-a", "Tempo 6 km"], ["lib-b", "Long run"]]);
    expect(libraryWorkouts()[0].doc?.name).toBe("Tempo 6 km");
    expect(savedWorkouts()).toEqual([]);
    await expect(saveLibraryWorkout({ id: "gone", doc, toCoros: false })).rejects.toThrow("This workout is not in your library any more.");
  });

  it("is updated by a scheduled copy only when asked", async () => {
    const { doc } = (await loadWorkoutBuilder({ library: "lib-a" })).data;
    const changed = { ...doc, name: "Tempo 6 km" };
    await scheduleWorkout({ doc: changed, date: "2026-12-17", toCoros: false, saveToLibrary: false, pacing: null });
    expect(libraryWorkouts().map((w) => w.name)).toEqual(["Tempo 5 km", "Long run"]);
    const result = await scheduleWorkout({ doc: changed, date: "2026-12-18", toCoros: false, saveToLibrary: false, updateLibrary: "lib-a", pacing: null });
    expect(result.libraryProblem).toBeUndefined();
    expect(libraryWorkouts().map((w) => [w.id, w.name])).toEqual([["lib-a", "Tempo 6 km"], ["lib-b", "Long run"]]);
    expect(savedWorkouts().map((w) => w.date)).toEqual(["2026-12-17", "2026-12-18"]);
  });

  it("says so when the workout to update has gone, with the day still planned", async () => {
    const { doc } = (await loadWorkoutBuilder({ library: "lib-a" })).data;
    const result = await scheduleWorkout({ doc, date: "2026-12-17", toCoros: false, saveToLibrary: false, updateLibrary: "gone", pacing: null });
    expect(result).toMatchObject({ where: "browser", libraryProblem: "This workout is not in your library any more." });
    expect(savedWorkouts()).toHaveLength(1);
  });

  it("comes out of the library", async () => {
    await removeLibraryWorkout("lib-a");
    expect(libraryWorkouts().map((w) => w.id)).toEqual(["lib-b"]);
    expect(coros.calls).toEqual([]);
  });
});

describe("a saved workout in the COROS library", () => {
  beforeEach(() => { coros.signedIn = true; });

  it("keeps COROS's step ids when edited in place, and for a copy, which takes the saved workout's rows along", async () => {
    const edit = await loadWorkoutBuilder({ edit: "501" });
    expect(edit.origin).toBe("coros");
    expect(edit.data).toMatchObject({ editsLibrary: true, libraryId: "501", toCoros: true });
    expect(edit.data.doc.items[0]).toMatchObject({ coros: "1" });
    const copy = await loadWorkoutBuilder({ library: "501" });
    expect(copy.data).toMatchObject({ libraryId: "501", library: "501", fromLibrary: true });
    expect(copy.data.doc.items[0]).toMatchObject({ coros: "1" });
  });

  it("is written over itself in COROS, with nothing put on the calendar", async () => {
    const { doc } = (await loadWorkoutBuilder({ edit: "501" })).data;
    await saveLibraryWorkout({ id: "501", doc: { ...doc, name: "Tempo 6 km" }, toCoros: true });
    expect(coros.calls).toHaveLength(1);
    expect(coros.calls[0]).toMatchObject({ what: "update", id: "501", workout: { name: "Tempo 6 km", blocks: [{ steps: [{ id: "1", meters: 5000 }] }] } });
  });

  it("is updated, not copied again, by a scheduled copy that asks for it", async () => {
    const { doc } = (await loadWorkoutBuilder({ library: "501" })).data;
    const result = await scheduleWorkout({ doc, date: "2099-01-01", toCoros: true, saveToLibrary: false, updateLibrary: "501", pacing: null });
    expect(result).toEqual({ where: "coros", ref: "9" });
    expect(coros.calls.map((call) => call.what)).toEqual(["schedule", "update"]);
    expect(coros.calls[1].id).toBe("501");
  });

  it("stays on the calendar when COROS refuses the library update, and says why", async () => {
    coros.refuseUpdate = true;
    const { doc } = (await loadWorkoutBuilder({ library: "501" })).data;
    const result = await scheduleWorkout({ doc, date: "2099-01-01", toCoros: true, saveToLibrary: false, updateLibrary: "501", pacing: null });
    expect(result).toEqual({ where: "coros", ref: "9", libraryProblem: "COROS said no" });
  });

  it("comes out of COROS's library, not this computer's", async () => {
    await removeLibraryWorkout("501", true);
    expect(coros.calls).toEqual([{ what: "delete", id: "501" }]);
    expect(libraryWorkouts()).toHaveLength(2);
  });
});
