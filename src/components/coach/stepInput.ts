// Values and limits stay in storage units. Only the label, typed text and nudge size use the display unit.
import { parseNumber, type BuilderIntensityKind } from "@/lib/builder";
import {
  distanceIn, distanceFromInput, distanceUnit, heightIn, heightFromInput, heightUnit, imperial,
  paceIn, paceFromInput, paceUnitLabel, speedIn, speedFromInput, speedUnit,
  swimIn, swimFromInput, swimUnit, weightIn, weightFromInput, weightUnit,
} from "@/lib/units";
import { formatClock, parseClock } from "@/lib/workout";

export interface StepInput {
  text: (v: number) => string;
  parse: (s: string) => number | null;
  step: number;
  min: number;
  max: number;
  unit?: string;
}

export function nudgeValue(input: Pick<StepInput, "min" | "max">, value: number, by: number): number {
  return Math.max(input.min, Math.min(input.max, value + by));
}

const decimal = (convert: (v: number) => number) => (s: string) => {
  const value = parseNumber(s, 0, Number.MAX_SAFE_INTEGER);
  return value === null ? null : convert(value);
};

export const distanceInput = (pool: boolean, step: number): StepInput => ({
  unit: pool ? swimUnit() : distanceUnit(),
  text: (m) => pool ? String(+swimIn(m).toFixed(2)) : String(+distanceIn(m).toFixed(4)),
  parse: decimal(pool ? swimFromInput : distanceFromInput),
  min: pool ? swimFromInput(1) : 1, max: pool ? 100_000 : 1_000_000, step,
});

export const elevationInput = (): StepInput => ({
  unit: heightUnit(), text: (m) => `+${Math.round(heightIn(m))}`,
  parse: (s) => decimal(heightFromInput)(s.trim().replace(/^\+/, "")),
  min: 20, max: 10_000, step: heightFromInput(10),
});

export const paceInput = (): StepInput => ({
  unit: paceUnitLabel(), text: (v) => formatClock(paceIn(v)),
  parse: (s) => { const sec = parseClock(s); return sec === null ? null : paceFromInput(sec); },
  min: 120, max: 1440, step: paceFromInput(5),
});

/**
 * A pace range with one end typed: that end exactly as typed. When the two would cross, the other end moves along,
 * keeping the range's width (4:00–4:30, From typed 5:00: 5:00–5:30), so typing From then To gives what was typed.
 */
export function withPaceEnd(range: { low?: number; high?: number }, end: "low" | "high", value: number, limits: Pick<StepInput, "min" | "max">): { low: number; high: number } {
  const width = range.low !== undefined && range.high !== undefined ? Math.max(1, Math.abs(range.high - range.low)) : 10;
  if (end === "low") return { low: value, high: range.high !== undefined && range.high >= value ? range.high : Math.min(limits.max, value + width) };
  return { low: range.low !== undefined && range.low <= value ? range.low : Math.max(limits.min, value - width), high: value };
}

export const speedInput = (ski = false): StepInput => ({
  unit: speedUnit(), text: (v) => String(+speedIn(v).toFixed(2)), parse: decimal(speedFromInput),
  min: ski ? 1 : 0.1, max: ski ? 100 : 300, step: speedFromInput(0.5),
});

export const weightInput = (): StepInput => ({
  unit: weightUnit(), text: (v) => String(+weightIn(v).toFixed(2)), parse: decimal(weightFromInput),
  min: 0, max: 999.5, step: weightFromInput(imperial() ? 5 : 2.5),
});

/** Custom zones only. Built-in zones are supplied by COROS. The local builder stores at most 300% FTP. */
export function customRange(kind: BuilderIntensityKind): [number, number] {
  if (kind === "ftpPercent") return [40, 300];
  return [20, kind === "heartRatePercent" ? 120 : 140];
}

export const liftSeconds: StepInput = {
  unit: "s", text: String, min: 1, max: 3600, step: 5,
  parse: (s) => s.includes(":") ? parseClock(s) : parseNumber(s, 1, 3600, 1),
};

/** A formatted value can be rounded. Re-entering it must preserve the underlying measurement. */
export function typedValue(input: StepInput, value: number | undefined, draft: string): number | null {
  if (value !== undefined && draft === input.text(value)) return value;
  const v = input.parse(draft);
  return v !== null && Number.isFinite(v) && v >= input.min && v <= input.max ? v : null;
}
