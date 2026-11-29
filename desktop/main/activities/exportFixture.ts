// A FIT file for export tests (exportFormats.test.ts, exporter.test.ts), written the way the watch sync writes one.
import { writeFit } from "../watch/engine/fitWriter";
import type { Session } from "../watch/engine/sportRecord";

export const START = 1_782_424_729; // 2026-06-25, Unix seconds

/** A 3-minute outdoor run with GPS, heart rate, cadence, power and running dynamics, as the watch writes it. */
export function sampleRunFit(): Uint8Array {
  const samples = Array.from({ length: 181 }, (_, i) => ({
    ts: START + i, lat: 45.3963 + i * 0.00002, lon: -75.7516, alt: 63 + i / 100, dist: i * 3, speed: 3, hr: 120 + (i % 30),
    cadence: 85, power: 240, stepLength: 1060, groundTime: 240, verticalOscillation: 82, verticalRatio: 7.7,
  }));
  const session: Session = {
    watchActivityId: "coros-1-0", sportType: 100, deviceSportType: 100, startTs: START, endTs: START + 180, elapsedSec: 180, timerSec: 180,
    distanceM: 540, calories: 40, avgHr: 135, maxHr: 149, ascentM: 2, descentM: 0, dynamics: {},
    activeWindows: [{ lower: START, upper: START + 180 }],
    laps: [{ index: 0, startTs: START, elapsedSec: 180, timerSec: 180, distanceM: 540, calories: 40, avgHr: 135, maxHr: 149, ascentM: 2, descentM: 0, dynamics: {} }],
    samples,
  };
  return writeFit(session);
}
