import { describe, expect, it } from "vitest";
import type { ActivityDetailBody, NativeActivity } from "@/data/sync/native";
import { activityFromNative, detailFromBody } from "@/data/sync/activities";
import { actFromNative, recordingFrom } from "@/data/sync/sports";
import { syncedEntries } from "@/data/sync/calendar";
import { compareFacts } from "./ai/compareNote";
import { workoutFacts } from "./ai/workoutNote";
import { athleteItems } from "./coach/items";
import { readComparison } from "./coach/analysis";
import { activityTotals, readActivity, readStreams } from "./coach/read";
import { climbOf, supportsElevation } from "./activityElevation";

// Same fields and units as the phone's serialized activity. Keep the original altitude for raw sync.
const swim: NativeActivity = { id: "demo", name: "Example", sport: "poolSwim", sportCode: 300, start: 818700000, distanceMeters: 2050, durationSeconds: 2742, elevationGain: 779 };
const clock = { nowMs: Date.UTC(2026, 11, 11, 20), offsetMin: 0 };
const lap = { n: 1, durationS: 100, distanceM: 100, elevationM: 117 };
const detail: ActivityDetailBody = {
  laps: [lap], steps: [lap],
  streams: { axis: "time", x: [0, 10, 20], elevationM: [777, 778, 779], powerW: [110, 120, 130], cadence: [60, 61, 62] },
};

describe("recorded workout elevation", () => {
  it.each(["poolSwim", "openWater", "indoorRun", "indoorBike", "strength"] as const)("filters %s before grouping or deriving hills", (sport) => {
    const a = { ...swim, sport, sportCode: sport === "poolSwim" ? 300 : undefined };
    const b = { ...a, id: "other", elevationGain: undefined };
    const items = athleteItems([
      { collection: "activity", id: a.id, body: a }, { collection: "activity", id: b.id, body: b },
      { collection: "activity.detail", id: a.id, body: detail },
    ], new Date(clock.nowMs));
    const row = activityFromNative(a.id, a)!;
    const page = detailFromBody(row, detail);
    expect(row.elevationGainM).toBeNull();
    expect(page.streams?.elevation).toBeNull();
    expect(page.streams?.power).toEqual(detail.streams?.powerW);
    expect(page.streams?.cadence).toEqual(detail.streams?.cadence);
    expect(page.laps[0].elevationM).toBeNull();
    expect(page.steps?.[0].elevationM).toBeNull();
    const act = actFromNative(a)!;
    expect(act.climbM).toBeNull();
    expect(recordingFrom(act, detail)?.elev).toBeUndefined();
    expect(syncedEntries([a], [], [], new Date(clock.nowMs))[0].elevation).toBeUndefined();
    expect(workoutFacts(a, detail)).not.toContain("Elevation");
    expect(compareFacts([{ activity: a, detail }, { activity: b }])).not.toContain("779 m");
    expect(activityTotals([a], clock, "week", "This week")).not.toContain("+779 m");
    expect(readActivity(items, clock, a.id)).not.toMatch(/\+(779|117) m/);
    expect(readComparison(items, clock, [a.id, b.id])).not.toContain("+779 m");
    const streams = readStreams(items, clock, a.id);
    expect(streams).not.toMatch(/elevation|779 m|NaN/);
    expect(streams).toContain("120 W");
    expect(a.elevationGain).toBe(779);
    expect(detail.streams?.elevationM?.[2]).toBe(779);
    expect(lap.elevationM).toBe(117);
  });

  it("retains a real trail profile and applies a one metre threshold to the total", () => {
    const a: NativeActivity = { ...swim, sport: "trailRun", sportCode: 102 };
    const row = activityFromNative(a.id, a)!;
    expect(row.elevationGainM).toBe(779);
    expect(detailFromBody(row, detail).streams?.elevation).toEqual(detail.streams?.elevationM);
    expect(detailFromBody(row, detail).laps[0].elevationM).toBe(117);
    expect(workoutFacts(a, detail)).toContain("Elevation gain: 779 m");
    expect(climbOf({ ...a, elevationGain: 1 })).toBe(1);
    for (const elevationGain of [0.9, -1, Infinity, NaN, undefined]) expect(climbOf({ ...a, elevationGain })).toBeNull();
  });

  it("uses sport codes for rowers and gym cardio, including older imports", () => {
    expect(supportsElevation({ sport: "row", sportCode: 701 })).toBe(false);
    expect(supportsElevation({ sport: "row", sportCode: 700 })).toBe(true);
    for (const sportCode of [400, 901, 903, 904, 905, 906]) expect(supportsElevation({ sport: "cardio", sportCode })).toBe(false);
    expect(supportsElevation({ sport: "other", sportCode: 903 })).toBe(false);
    for (const sportCode of [401, 902, undefined]) expect(supportsElevation({ sport: "cardio", sportCode })).toBe(true);
  });

  it("reports no usable streams if altitude was the only indoor measurement", () => {
    const items = athleteItems([{ collection: "activity", id: swim.id, body: swim },
      { collection: "activity.detail", id: swim.id, body: { streams: { axis: "time", x: [0, 10], elevationM: [500, 779] } } }]);
    expect(readStreams(items, clock, swim.id)).toContain("No usable streams");
  });

  it("uses running pace and matches swim units across workout facts and comparisons", () => {
    for (const sport of ["indoorRun", "track"] as const) expect(workoutFacts({ ...swim, sport }, undefined)).toContain("Average pace: 22:18 /km");
    expect(workoutFacts(swim, undefined)).toContain("Average pace: 2:14 /100 m");
    const a = { ...swim, distanceMeters: 914.4, durationSeconds: 1200 };
    const b = { ...a, id: "other", distanceMeters: 457.2, durationSeconds: 650 };
    const facts = compareFacts([{ activity: a }, { activity: b }], { imperial: true });
    expect(facts).toContain("Average pace: 2:00 /100 yd");
    expect(facts).toContain("Distance: 500 yd longer");
    expect(facts).toContain("Pace per 100 yd: 10 s faster");
    const equal = compareFacts([{ activity: a }, { activity: { ...a, id: "other", durationSeconds: 1230 } }], { imperial: true });
    expect(equal).toContain("Same distance");
    expect(equal).not.toContain("0 yd longer");
  });
});
