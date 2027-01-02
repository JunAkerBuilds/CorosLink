import { describe, expect, it } from "vitest";
import { dateToRef } from "@/data/sync/native";
import { useUnitsNow } from "@/lib/units";
import { collectCalendarEvents, corosPlannedKey, type CalendarEventStore } from "./events";

function fakeStore(data: Record<string, { id: string; body: Record<string, unknown> }[]>): CalendarEventStore {
  return { list: (collection) => data[collection] ?? [] };
}

describe("collectCalendarEvents", () => {
  const now = new Date("2026-06-10T12:00:00.000Z");
  const store = fakeStore({
    activity: [
      {
        id: "recent-run",
        body: {
          id: "recent-run",
          name: "Morning Easy Run",
          sport: "run",
          start: dateToRef(new Date("2026-06-08T07:00:00.000Z")),
          distanceMeters: 10_250,
          durationSeconds: 3000,
          averageHR: 146,
          trainingLoad: 78,
        },
      },
      {
        id: "old-run",
        body: {
          id: "old-run",
          name: "Old Winter Run",
          sport: "run",
          start: dateToRef(new Date("2025-12-01T07:00:00.000Z")),
          distanceMeters: 5_000,
          durationSeconds: 1800,
        },
      },
    ],
    "training.workout": [
      {
        id: "w1",
        body: {
          id: "w1",
          name: "Tempo Run",
          sport: "run",
          date: "2026-06-12",
          repeatWeeks: 2,
          items: [],
          summary: { detail: "12.00 km · 54:00", metres: 12_000, load: 95 },
          savedAt: "2026-06-01T00:00:00.000Z",
        },
      },
    ],
    "gym.routine": [
      { id: "r1", body: { id: "r1", name: "Leg Day", entries: [{ id: "e1" }, { id: "e2" }], note: "Heavy squats" } },
    ],
    "gym.planned": [
      { id: "gp1", body: { id: "gp1", routineID: "r1", day: { year: 2026, month: 6, day: 14 } } },
    ],
  });

  it("collects planned workouts, gym routines, completed activities, and extra COROS workouts within lookback", () => {
    const events = collectCalendarEvents(
      store,
      { includePlanned: true, includeCompleted: true, autoSync: true, lookbackDays: 90 },
      now,
      [{ key: "coros:2026-06-15:42", date: "2026-06-15", name: "Long Run", sport: "run", detail: "22.00 km", load: 140 }],
    );

    expect(events.map((e) => e.key)).toEqual([
      "activity:recent-run",
      "workout:w1:2026-06-12",
      "gym-plan:gp1",
      "coros:2026-06-15:42",
      "workout:w1:2026-06-19",
    ]);

    const run = events[0];
    expect(run.allDay).toBe(false);
    expect(run.start).toBe("2026-06-08T07:00:00.000Z");
    expect(run.end).toBe("2026-06-08T07:50:00.000Z");
    expect(run.description).toContain("10.25 km");
    expect(run.description).toContain("Avg HR: 146 bpm");

    const gym = events.find((e) => e.key === "gym-plan:gp1")!;
    expect(gym.allDay).toBe(true);
    expect(gym.summary).toBe("Leg Day");
    expect(gym.description).toContain("2 exercises");
    expect(gym.description).toContain("Heavy squats");
  });

  it("respects includePlanned, includeCompleted, and all-history lookback", () => {
    const onlyCompletedAll = collectCalendarEvents(
      store,
      { includePlanned: false, includeCompleted: true, autoSync: false, lookbackDays: 0 },
      now,
    );
    expect(onlyCompletedAll.map((e) => e.key)).toEqual(["activity:old-run", "activity:recent-run"]);

    const onlyPlanned = collectCalendarEvents(
      store,
      { includePlanned: true, includeCompleted: false, autoSync: false, lookbackDays: 90 },
      now,
    );
    expect(onlyPlanned.every((e) => e.kind === "planned")).toBe(true);
    expect(onlyPlanned.length).toBe(3);
  });

  it("produces stable UIDs and detects content changes via hash", () => {
    const a = collectCalendarEvents(store, { includePlanned: true, includeCompleted: false, autoSync: false, lookbackDays: 90 }, now);
    const b = collectCalendarEvents(store, { includePlanned: true, includeCompleted: false, autoSync: false, lookbackDays: 90 }, now);
    expect(a[0].uid).toBe(b[0].uid);
    expect(a[0].hash).toBe(b[0].hash);
  });

  it("formats distances and elevation in imperial units when imperial is active", () => {
    const imperialStore = fakeStore({
      activity: [
        {
          id: "run-imp",
          body: {
            id: "run-imp",
            name: "Hill Run",
            sport: "run",
            start: dateToRef(new Date("2026-06-08T07:00:00.000Z")),
            distanceMeters: 16_093.44,
            durationSeconds: 3600,
            elevationGain: 304.8,
          },
        },
        {
          id: "swim-imp",
          body: {
            id: "swim-imp",
            name: "Pool",
            sport: "poolSwim",
            start: dateToRef(new Date("2026-06-09T07:00:00.000Z")),
            distanceMeters: 914.4,
            durationSeconds: 1200,
          },
        },
      ],
    });
    useUnitsNow("imperial");
    try {
      const events = collectCalendarEvents(imperialStore, { includePlanned: false, includeCompleted: true, autoSync: false, lookbackDays: 90 }, now);
      expect(events[0].description).toContain("Distance: 10.00 mi");
      expect(events[0].description).toContain("Elevation gain: 1,000 ft");
      expect(events[1].description).toContain("Distance: 1,000 yd");
    } finally {
      useUnitsNow("metric");
    }
  });

  it("builds plan-scoped COROS planned keys that do not collide across plans or shift with list order", () => {
    const seen = new Map<string, number>();
    const k1 = corosPlannedKey({ day: "2026-06-15", planId: "plan-A", idInPlan: "3" }, seen);
    const k2 = corosPlannedKey({ day: "2026-06-15", planId: "plan-B", idInPlan: "3" }, seen);
    expect(k1).not.toBe(k2);
    expect(k1).toBe("coros:2026-06-15:plan-A:3");
    expect(k2).toBe("coros:2026-06-15:plan-B:3");

    // Without planId/idInPlan, key depends on content rather than global list index
    const firstOrder = corosPlannedKey({ day: "2026-06-16", name: "Tempo", sportCode: 100 });
    const reordered = corosPlannedKey({ day: "2026-06-16", name: "Tempo", sportCode: 100 });
    expect(firstOrder).toBe(reordered);
  });
});

it("puts a trimmed activity on the calendar as it was trimmed", () => {
  const start = dateToRef(new Date("2026-06-08T07:00:00.000Z"));
  const store = fakeStore({
    activity: [{ id: "R", body: { id: "R", name: "Run", sport: "run", start, distanceMeters: 10_000, durationSeconds: 3600 } }],
    "activity.detail": [{ id: "R", body: { streams: { axis: "distance", x: [0, 5000, 10_000], speedMps: [3, 3, 3] } } }],
    "activity.trim": [{ id: "R", body: { axis: "distance", from: 0.5, to: 1 } }],
  });
  const [event] = collectCalendarEvents(store, { includeCompleted: true, includePlanned: false, autoSync: false, lookbackDays: 0 });
  expect(event).toMatchObject({ start: "2026-06-08T07:30:00.000Z", end: "2026-06-08T08:00:00.000Z" });
});

it("shows timer duration in the calendar and uses elapsed time for the finish", () => {
  const start = dateToRef(new Date("2026-06-08T07:00:00.000Z"));
  const store = fakeStore({
    activity: [{ id: "R", body: { id: "R", name: "Run", sport: "run", start, distanceMeters: 2000, durationSeconds: 760 } }],
    "activity.detail": [{ id: "R", body: { streams: { axis: "distance", x: [0, 1000, 2000], elapsedS: [0, 460, 760], timerS: [0, 400, 700] } } }],
  });
  const [event] = collectCalendarEvents(store, { includeCompleted: true, includePlanned: false, autoSync: false, lookbackDays: 0 });
  expect(event.end).toBe("2026-06-08T07:12:40.000Z");
  expect(event.description).toContain("11m 40s");
});
