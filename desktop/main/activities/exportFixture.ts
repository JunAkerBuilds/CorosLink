// A FIT file for export tests (exportFormats.test.ts, exporter.test.ts), written the way the watch sync writes one.
import { writeFit } from "../watch/engine/fitWriter";
import type { Session } from "../watch/engine/sportRecord";

export const START = 1_782_424_729; // 2026-06-25, Unix seconds

/**
 * A run whose every second is three records with one time, as in CorosLink 239: cadence and heart rate; position,
 * altitude and speed; distance.
 */
export function splitRunFit(seconds: number): Uint8Array {
  const le = (value: number, n: number) => Array.from({ length: n }, (_, i) => Number((BigInt(value) >> BigInt(8 * i)) & 0xffn));
  const degrees = (v: number) => le(Math.trunc((v * 2_147_483_648) / 180), 4);
  const body = [
    0x40, 0, 0, ...le(20, 2), 3, 253, 4, 0x86, 4, 1, 0x02, 3, 1, 0x02,
    0x41, 0, 0, ...le(20, 2), 5, 253, 4, 0x86, 0, 4, 0x85, 1, 4, 0x85, 2, 2, 0x84, 6, 2, 0x84,
    0x42, 0, 0, ...le(20, 2), 2, 253, 4, 0x86, 5, 4, 0x86,
  ];
  for (let i = 0; i < seconds; i++) {
    const at = le(1_100_000_000 + i, 4);
    body.push(0x00, ...at, 85, 140 + (i % 10));
    body.push(0x01, ...at, ...degrees(45.3963 + i * 0.00002), ...degrees(-75.7516), ...le((63 + 500) * 5, 2), ...le(3000, 2));
    body.push(0x02, ...at, ...le(i * 300, 4));
  }
  return Uint8Array.from([14, 0x20, 0, 0, ...le(body.length, 4), ...Buffer.from(".FIT"), 0, 0, ...body, 0, 0]);
}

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
