import { describe, expect, it } from "vitest";
import { courseOf } from "@/components/activities/compare/model";
import { activityFromNative, detailFromBody } from "@/data/sync/activities";
import { trimActivity } from "@/data/sync/activityTrim";
import type { ActivityDetailBody, NativeActivity } from "@/data/sync/native";
import { actFromNative, recordingFrom } from "@/data/sync/sports";
import { splitsFromTrack, trackOf } from "./activityDetail";
import { readComparison, splitsOf } from "./coach/analysis";
import { kmSplits } from "./coach/cards";
import { athleteItems } from "./coach/items";
import { trackOf as coachTrack } from "./coach/read";
import { sampleClock, timeAtDistance, workoutClock } from "./recordingClock";

const run: NativeActivity = { id: "R", name: "Run", sport: "run", start: 800_000_000, distanceMeters: 2000, durationSeconds: 700 };
// A 100 s rest on the running timer at 500 m, plus a separate 60 s pause in the first kilometre.
const x = [0, 500, 500, 1000, 1500, 2000];
const elapsedS = [0, 150, 250, 460, 610, 760];
const timerS = [0, 150, 250, 400, 550, 700];
const streams = { axis: "distance" as const, x, elapsedS, timerS, hr: [120, 140, 110, 150, 160, 160] };
const activity = activityFromNative(run.id, run)!;

describe("the recording's clocks", () => {
  it.each([true, false])("keeps the rest in every workout split, with speed present = %s", (speed) => {
    const body = { streams: { ...streams, speedMps: speed ? x.map(() => 3) : undefined } };
    const detail = detailFromBody(activity, body);
    const ui = trackOf(detail.streams!, activity.sport, activity.durationS);
    expect(ui.time).toEqual(timerS);
    expect(ui.dt.reduce((a, b) => a + b)).toBe(700);
    expect(splitsFromTrack(ui, detail.streams!, activity.sport, 1000).map((s) => s.durationS)).toEqual([400, 300]);
    expect(courseOf(detail)?.time).toEqual(timerS);
    expect(recordingFrom(actFromNative(run)!, body)?.t).toEqual(timerS);
    const items = athleteItems([
      { collection: "activity", id: run.id, body: run },
      { collection: "activity.detail", id: run.id, body },
    ]);
    const analysis = coachTrack(items, run)!;
    expect(analysis.time).toEqual(timerS);
    expect(splitsOf(analysis, 1000).map((s) => s.seconds)).toEqual([400, 300]);
    expect(kmSplits(run, body)).toEqual([400, 300]);
    expect(coachTrack(items, run, "elapsed")?.time).toEqual(elapsedS);
    if (speed) expect(coachTrack(items, run, "moving")?.time[2]).toBeCloseTo(500 / 3);
  });

  it("shows a timed total even when the summary supplied wall time", () => {
    const summary = { ...activity, durationS: 760 };
    const detail = detailFromBody(summary, { streams });
    expect(detail.activity.durationS).toBe(700);
    expect(detail.extras?.elapsedS).toBe(760);
    expect(summary.durationS).toBe(760);
  });

  it("uses the first crossing of a marker even if the watch waits on it", () => {
    expect(timeAtDistance(x, timerS, 500)).toBe(150);
    expect(timeAtDistance(x, timerS, 750)).toBe(325);
    expect(kmSplits(run, { streams }, 500)).toEqual([150, 250, 150, 150]);
  });

  it("prefers native kilometre laps to an interpolated crossing", () => {
    const laps = [401, 299].map((durationS, i) => ({ n: i + 1, durationS, distanceM: 1000 }));
    expect(kmSplits(run, { streams, laps })).toEqual([401, 299]);
    const items = athleteItems(["A", "B"].flatMap((id, i) => [
      { collection: "activity", id, body: { ...run, id, start: run.start! + i * 86400 } },
      { collection: "activity.detail", id, body: { streams, laps: i ? [] : laps } },
    ]));
    const compared = readComparison(items, { nowMs: Date.now(), offsetMin: 0 }, ["A", "B"]);
    expect(compared).toMatch(/km 1.00: A 6:41.00 .*B 6:40.00 /);
  });

  it("removes only the known pause budget from older elapsed-only details", () => {
    const elapsedS = [0, 10, 20, 90, 100];
    expect(workoutClock({ elapsedS }, 5, 40)).toEqual([0, 10, 20, 30, 40]);
    expect(workoutClock({ elapsedS }, 5, 100)).toEqual(elapsedS);
    expect(workoutClock({ timerS: [0, 3], elapsedS }, 5)).toEqual(elapsedS);
    expect(workoutClock({ timerS: [0, 20, 20, 70, 80], elapsedS }, 5)).toEqual(elapsedS);
    expect(sampleClock([10, 10, 20], 3)).toEqual([0, 0, 10]);
    for (const bad of [[0, 1], [0, 0, 0], [0, 2, 1], [-1, 0, 1], [0, null, 2], [0, NaN, 2], [0, 1, Infinity]]) {
      expect(sampleClock(bad, 3)).toBeNull();
    }
    const legacy = { ...streams, elapsedS: [0, 1], timerS: undefined, speedMps: x.map(() => 3) };
    const detail = detailFromBody(activity, { streams: legacy });
    expect(trackOf(detail.streams!, activity.sport, activity.durationS).time[3]).toBeCloseTo(350);
  });

  it("trims by timer, shifts the start by elapsed time and closes both clocks across a cut", () => {
    const body: ActivityDetailBody = { streams, laps: [{ n: 1, durationS: 700, distanceM: 2000 }] };
    const head = trimActivity(run, body, { from: 0, to: 0.5 })!;
    expect(head.activity.durationSeconds).toBe(400);
    expect(head.detail.laps?.[0].durationS).toBe(400);
    expect(head.detail.streams?.elapsedS?.at(-1)).toBe(460);
    const tail = trimActivity(run, body, { from: 0.5, to: 1 })!;
    expect(tail.activity.start).toBe(run.start! + 460);
    expect(tail.activity.durationSeconds).toBe(300);
    expect(tail.detail.streams?.timerS).toEqual([0, 150, 300]);
    const cut = trimActivity(run, body, { from: 0, to: 1, cut: { from: 0.5, to: 0.75 } })!;
    expect(cut.activity.durationSeconds).toBe(550);
    expect(cut.detail.streams?.elapsedS?.at(-1)).toBe(610);
    expect(cut.detail.streams?.timerS?.at(-1)).toBe(550);
  });
});
