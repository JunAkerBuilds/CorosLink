import { expect, it } from "vitest";
import { sampleActivityDetail } from "@/data/sample/activities";
import { overlayRows } from "./foot";

it.each([7, 8])("uses the elevation caption, height and background together for %i points", (count) => {
  const detail = sampleActivityDetail("2026-11-10-hill-ride")!;
  const x = Array.from({ length: 8 }, (_, i) => i);
  detail.streams = { axis: "time", x, pace: x.map(() => 24), hr: null, power: null, cadence: null, elevation: x.slice(0, count) };
  const side = { detail, family: "ride" as const };
  const rows = overlayRows({ a: side, b: side, sameRoute: true, twoSports: false },
    { by: "time", axisA: x, axisB: x, at: x }, { elevation: true });
  const speed = rows.find((r) => r.key === "speed")!;
  expect(speed.height).toBe(count === 8 ? 130 : 110);
  expect(speed.sub === "over the elevation").toBe(count === 8);
  expect(!!speed.under?.(200, 100)).toBe(count === 8);
});
