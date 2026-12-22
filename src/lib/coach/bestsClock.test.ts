// Coach's best efforts are timed by the watch's clock, stops included, as COROS and Strava time them, and not from
// the speed, which shortens a stop.
import { describe, expect, it } from "vitest";
import { REF_EPOCH_UNIX } from "@/data/sync/native";
import { readBestEfforts } from "./analysis";
import { athleteItems } from "./items";

const NOW = Date.UTC(2026, 11, 16, 12);
const clock = { nowMs: NOW, offsetMin: 0 };
const ref = (daysAgo: number) => Math.round((NOW - daysAgo * 86_400_000) / 1000) - REF_EPOCH_UNIX;

// 6 km at 4 m/s, a 60 s stop at 2.5 km (speed 0 there), every 100 m.
const x = Array.from({ length: 61 }, (_, i) => i * 100);
const speedMps = x.map((m) => (m === 2500 ? 0 : 4));
const elapsedS = x.map((m) => m / 4 + (m > 2500 ? 60 : 0));
const items = (streams: object) => athleteItems([
  { collection: "activity", id: "R", body: { name: "Easy", sport: "run", start: ref(3), distanceMeters: 6000, durationSeconds: 1500 } },
  { collection: "activity.detail", id: "R", body: { streams: { axis: "distance", x, speedMps, ...streams } } },
], new Date(NOW));

describe("Coach's best efforts", () => {
  it("are timed by the watch's clock, stops included", () => {
    const text = readBestEfforts(items({ elapsedS }), clock, { distances_m: [5000] });
    // The fastest 5 km avoids as much of the stop as it can: 0.1 km before it is still in, so 1250 + 60 s.
    expect(text).toMatch(/^5 km: 21:50\.00 /m);
  });

  it("without the clock (a phone's recording), still read from the speed", () => {
    // Moving time: the stop isn't in the speed, so 5 km at 4 m/s.
    expect(readBestEfforts(items({}), clock, { distances_m: [5000] })).toMatch(/^5 km: 20:50\.00 /m);
  });

  it("keep best power on moving time, so a stop doesn't stretch one hard reading over the wait", () => {
    // 30 km at 10 m/s and 200 W, a 25 min stop at 15 km, one 400 W reading as it sets off.
    const km = Array.from({ length: 301 }, (_, i) => i * 100);
    const ride = (streams: object) => athleteItems([
      { collection: "activity", id: "B", body: { name: "Ride", sport: "bike", start: ref(3), distanceMeters: 30_000, durationSeconds: 3000 } },
      { collection: "activity.detail", id: "B", body: { streams: { axis: "distance", x: km, speedMps: km.map(() => 10), powerW: km.map((m) => (m === 15_100 ? 400 : 200)), ...streams } } },
    ], new Date(NOW));
    const stopped = ride({ elapsedS: km.map((m) => m / 10 + (m > 15_000 ? 1500 : 0)) });
    const input = { durations_s: [1200], sport: "ride" };
    const power = readBestEfforts(stopped, clock, input).match(/^20 min power: ([\d.]+) W/m);
    expect(Number(power?.[1])).toBeGreaterThanOrEqual(200);
    expect(Number(power?.[1])).toBeLessThan(203);
    expect(readBestEfforts(stopped, clock, input)).toBe(readBestEfforts(ride({}), clock, input).replace(/one every [\d.]+ s/, readBestEfforts(stopped, clock, input).match(/one every [\d.]+ s/)![0]));
    // The watts beside a distance leave the wait out too; its time keeps it.
    const far = readBestEfforts(stopped, clock, { distances_m: [30_000], sport: "ride" });
    expect(far).toMatch(/^30 km: 1:15:00\.00 /m);
    expect(Number(far.match(/, ([\d.]+) W\)/)?.[1])).toBeLessThan(202);
  });
});
