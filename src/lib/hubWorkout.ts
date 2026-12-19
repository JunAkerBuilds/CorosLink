/** COROS calendar workouts in the builder: their entry IDs, and COROS targets in words. */
import type { HubHeartBasis, HubIntensity, HubWorkout } from "@/data/hub";
import { clock as clockText } from "@/lib/format";
import { msg, t } from "@/lib/i18n";
import { imperial, paceIn, paceUnitLabel, speedIn, speedUnit, weightIn, weightUnit } from "@/lib/units";

/** Which COROS calendar entry a builder workout came from, with the workout as COROS sent it. */
export interface CorosLink {
  day: string;
  idInPlan: string;
  name: string;
  original: HubWorkout;
}

const UNITS: Partial<Record<HubIntensity["kind"], () => string>> = { heartRate: () => "bpm", power: () => "W", speed: speedUnit, cadence: () => "/min", weight: weightUnit };
/** A target's number in the shown units: speed and weight convert (to a tenth), the rest stay as COROS sent them. */
const shown = (kind: HubIntensity["kind"], v: number): number => {
  const out = kind === "speed" ? speedIn(v) : kind === "weight" ? weightIn(v) : v;
  return imperial() && out !== v ? Math.round(out * 10) / 10 : out;
};
const NAMES: Partial<Record<HubIntensity["kind"], string>> = {
  heartRate: msg("Heart rate"), power: msg("Power"), speed: msg("Speed"), cadence: msg("Cadence"), weight: msg("Weight"),
  pace: msg("Pace"), effortPace: msg("Effort Pace"), rpe: "RPE", stroke: msg("Stroke"), grade: msg("Grade"), bodyweight: msg("Bodyweight"),
};
const HR_BASIS_LABEL: Record<HubHeartBasis, string> = {
  maxHr: msg("% Max Heart Rate"), reserve: msg("% Heart Rate Reserve"), lthr: msg("% Lactate Threshold HR"),
};

/** A COROS target in words: "Heart rate 140–155 bpm", "71–80 % Max Heart Rate", "5.10a". */
export function intensityLabel(i: HubIntensity): string {
  const known = NAMES[i.kind];
  const name = known ? t(known) : t("COROS target");
  if (i.kind === "stroke" && i.stroke) return t("Stroke: {stroke}", { stroke: i.stroke });
  if (i.kind === "grade") {
    const suffix = i.gradeSystem ? ` (${i.gradeSystem})` : "";
    if (i.grade) return `${i.grade}${suffix}`;
    if (i.gradeOffset !== undefined) {
      return i.gradeOffset === 0 ? t("Onsight grade") : t("Onsight {offset}", { offset: `${i.gradeOffset > 0 ? "+" : "−"}${Math.abs(i.gradeOffset)}` });
    }
    return name;
  }
  if (i.low == null) return name;
  if (i.kind === "pace" || i.kind === "effortPace") {
    const low = Math.min(i.low, i.high ?? i.low), high = Math.max(i.low, i.high ?? i.low);
    const fmt = (v: number) => clockText(paceIn(v), v % 1 ? 2 : 0);
    const range = high !== low ? `${fmt(low)}–${fmt(high)} ${paceUnitLabel()}` : `${fmt(low)} ${paceUnitLabel()}`;
    return i.kind === "effortPace" ? t("Effort Pace {range}", { range }) : t("Pace {range}", { range });
  }
  const range = i.high != null && i.high !== i.low ? `${shown(i.kind, i.low)}–${shown(i.kind, i.high)}` : `${shown(i.kind, i.low)}`;
  if (i.kind === "heartRatePercent") return `${range} ${t(HR_BASIS_LABEL[i.basis ?? "maxHr"])}`;
  if (i.kind === "thresholdPacePercent") return `${range} ${t("% Threshold Pace")}`;
  if (i.kind === "effortPacePercent") return `${range} ${t("% Effort Pace")}`;
  if (i.kind === "ftpPercent") return `${range} % FTP`;
  const unit = UNITS[i.kind]?.();
  return `${name} ${range}${unit ? ` ${unit}` : ""}`;
}

/** Builder ID of a COROS calendar entry, and back. */
export function corosWorkoutId(day: string, idInPlan: string): string {
  return `coros-${day}-${idInPlan}`;
}
export function parseCorosWorkoutId(id: string): { day: string; idInPlan: string } | null {
  const m = /^coros-(\d{4}-\d{2}-\d{2})-(.+)$/.exec(id);
  return m ? { day: m[1], idInPlan: m[2] } : null;
}
