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
    // The speed around the stopped sample averages 2 m/s, so the 60 s stop reads as 50 s.
    expect(readBestEfforts(items({}), clock, { distances_m: [5000] })).toMatch(/^5 km: 21:40\.00 /m);
  });
});
