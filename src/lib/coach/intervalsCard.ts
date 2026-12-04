// The intervals card: the reps read_intervals finds in one session, as one bar each with its time (or pace) and
// peak heart rate, and how the last rep compares with the first. Pure; every number comes from findIntervals.
import type { CardStat, IntervalsCard } from "@/data/coach";
import { clock as clockText, signed } from "@/lib/format";
import { t } from "@/lib/i18n";
import { distanceIn, distanceUnit, imperial, paceIn, paceUnitLabel, speedIn, speedUnit, swimIn, swimUnit } from "@/lib/units";
import { findIntervals, type Piece } from "./analysis";
import type { Built } from "./cards";
import { dayOfRef, familyOf, finite, quoted, shownDay, shownSport, type AthleteItems, type Clock } from "./items";
import { findActivity, trackOf } from "./read";

/** Reps within this share of their median distance are "the same distance", and their times are compared. Reps found
 * in a stream gain or lose a sample of jog at each end, so the margin is wider than a measured track would need. */
const SAME_DISTANCE = 0.08;

const median = (xs: readonly number[]): number => { const s = [...xs].sort((a, b) => a - b); const k = s.length >> 1; return s.length % 2 ? s[k] : (s[k - 1] + s[k]) / 2; };

/** A rep's distance as a track session names it: "800 m", "1.5 km", "1 mi". */
export function repDistance(metres: number): string {
  if (metres < 2000) return `${Math.round(metres / 50) * 50} m`;
  const v = distanceIn(metres);
  return `${Number(v.toFixed(imperial() ? 2 : 1))} ${distanceUnit()}`;
}

/** What the card writes for each rep, its average, and the change from first to last. */
function measureFor(reps: readonly Piece[], family: ReturnType<typeof familyOf>, usePower: boolean): {
  measure: IntervalsCard["measure"]; label: (p: Piece) => string; avg: () => CardStat; fade: (f: Piece, l: Piece) => { value: string; unit: string; worse: number };
} {
  const metres = reps.map((p) => p.metres), mid = median(metres);
  if (usePower) {
    return {
      measure: "power", label: (p) => `${Number(p.watts.toFixed(1))} W`,
      avg: () => { const T = reps.reduce((s, p) => s + p.seconds, 0); return { label: t("Avg rep"), value: String(Number((reps.reduce((s, p) => s + p.watts * p.seconds, 0) / T).toFixed(1))), unit: "W" }; },
      fade: (f, l) => ({ value: signed(l.watts - f.watts, 1), unit: "W", worse: (f.watts - l.watts) / f.watts }),
    };
  }
  if (mid > 0 && metres.every((m) => Math.abs(m - mid) <= SAME_DISTANCE * mid)) {
    return {
      measure: "time", label: (p) => clockText(p.seconds, 2),
      avg: () => ({ label: t("Avg rep"), value: clockText(reps.reduce((s, p) => s + p.seconds, 0) / reps.length, 2), unit: `/${repDistance(mid)}` }),
      fade: (f, l) => ({ value: signed(l.seconds - f.seconds, 2), unit: "s", worse: (l.seconds - f.seconds) / f.seconds }),
    };
  }
  const all = () => { const T = reps.reduce((s, p) => s + p.seconds, 0), M = reps.reduce((s, p) => s + p.metres, 0); return { T, M }; };
  if (family === "ride") {
    const kmh = (p: { metres: number; seconds: number }) => speedIn((p.metres / p.seconds) * 3.6);
    return {
      measure: "speed", label: (p) => `${kmh(p).toFixed(1)} ${speedUnit()}`,
      avg: () => { const { T, M } = all(); return { label: t("Avg rep"), value: kmh({ metres: M, seconds: T }).toFixed(1), unit: speedUnit() }; },
      fade: (f, l) => ({ value: signed(kmh(l) - kmh(f), 1), unit: speedUnit(), worse: (kmh(f) - kmh(l)) / kmh(f) }),
    };
  }
  // Pace: per 100 m (or yards) in the water, per kilometre (or mile) on land.
  const swim = family === "swim";
  const per = (p: { metres: number; seconds: number }) => (swim ? p.seconds / (swimIn(p.metres) / 100) : paceIn((p.seconds * 1000) / p.metres));
  const unit = swim ? `/100 ${swimUnit()}` : paceUnitLabel();
  return {
    measure: "pace", label: (p) => clockText(per(p), 2),
    avg: () => { const { T, M } = all(); return { label: t("Avg rep"), value: clockText(per({ metres: M, seconds: T }), 2), unit }; },
    fade: (f, l) => ({ value: signed(per(l) - per(f), 2), unit: `s${unit}`, worse: (per(l) - per(f)) / per(f) }),
  };
}

export function intervalsCard(items: AthleteItems, clock: Clock, id: string, input: { activity_id?: unknown; min_seconds?: unknown; title?: unknown; read?: unknown }): Built<IntervalsCard> {
  const a = findActivity(items, input.activity_id);
  if (!a) return { error: "no activity with that id. Use an id from read_activities." };
  const track = trackOf(items, a.id);
  if (!track) return { error: "this activity has no stored streams to find reps in, so the intervals card can't be drawn. Answer in words from read_intervals." };
  const family = familyOf(a.sport);
  const found = findIntervals(track, family, { min_seconds: finite(input.min_seconds) ? input.min_seconds : undefined });
  if (typeof found === "string") return { error: `${found} So the intervals card can't be drawn; answer in words.` };
  const work = found.reps.map((r) => r.work).filter((p) => p.seconds > 0 && p.metres > 0 && (!found.usePower || finite(p.watts)));
  if (work.length < 2) return { error: "fewer than two reps were found, so there is nothing to compare on an intervals card. Answer in words from read_intervals." };
  const m = measureFor(work, family, found.usePower);
  const first = work[0], last = work[work.length - 1];
  const fade = m.fade(first, last);
  const stats: CardStat[] = [m.avg(), { label: t("Fade"), value: fade.value, unit: fade.unit, hue: fade.worse > 0.03 ? "coral" : "mint" }];
  if (finite(first.hr) && finite(last.hr)) stats.push({ label: t("HR creep"), value: signed(last.hr - first.hr, 1), unit: "bpm" });
  const peaks = work.map((p) => p.maxHr).filter(finite);
  return {
    card: {
      kind: "intervals", id, activityId: a.id,
      eyebrow: t("Intervals · {day}", { day: shownDay(dayOfRef(a.start ?? 0, clock)) }),
      title: quoted(input.title, 60) || quoted(a.name) || shownSport(a.sport),
      stats, measure: m.measure,
      reps: work.map((p) => ({ label: m.label(p), effort: found.usePower ? p.watts : p.metres / p.seconds, ...(finite(p.maxHr) ? { peakHr: p.maxHr } : {}) })),
      chartLabel: peaks.length
        ? t("{n} reps as bars, taller for harder, with peak heart rate from {low} to {high} bpm", { n: work.length, low: Math.min(...peaks), high: Math.max(...peaks) })
        : t("{n} reps as bars, taller for harder", { n: work.length }),
      read: quoted(input.read, 240) || undefined,
    },
  };
}
