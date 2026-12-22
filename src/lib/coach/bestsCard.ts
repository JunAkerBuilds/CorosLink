// The best efforts card: a period's fastest distances (or best power on a bike), found in the stored streams,
// beside the all-time bests from the streams and the watch's own records. Pure.
import type { BestsCard } from "@/data/coach";
import type { NativeSport } from "@/data/sync/native";
import { clock as clockText } from "@/lib/format";
import { t } from "@/lib/i18n";
import { distanceIn, distanceUnit } from "@/lib/units";
import { effortsIn } from "./analysis";
import type { Built } from "./cards";
import { dayOfRef, familyOf, isDay, quoted, shownDayMonth, today, type AthleteItems, type Clock, type Family } from "./items";
import { activityRange } from "./read";

/** One candidate best: seconds over a distance, or watts (metres without power) over a duration. */
export interface Best { value: number; day: string; activityId?: string; watch?: boolean }

const ROW_DISTANCES: Partial<Record<Family, number[]>> = { run: [1000, 5000, 10000, 21097.5, 42195], swim: [100, 400, 1500], walk: [1000, 5000], hike: [1000, 5000], other: [1000, 5000] };
const ROW_DURATIONS: Partial<Record<Family, number[]>> = { ride: [60, 300, 1200, 3600] };
const FAMILIES: readonly string[] = ["run", "walk", "hike", "ride", "swim", "other"];

/**
 * The period's best and the all-time best among the candidates, and whether the period's is a new personal best:
 * the all-time best falls inside the period and there was an earlier effort it beat. Ties go to the earlier day.
 */
export function bestPair(all: readonly Best[], from: string, to: string, higherIsBetter: boolean): { period?: Best; allTime?: Best; pb: boolean } {
  const better = (a: Best, b: Best) => (a.value === b.value ? a.day < b.day : higherIsBetter ? a.value > b.value : a.value < b.value);
  const pick = (list: readonly Best[]) => list.reduce<Best | undefined>((b, x) => (!b || better(x, b) ? x : b), undefined);
  const inside = (x: Best) => x.day >= from && x.day <= to;
  const period = pick(all.filter(inside)), allTime = pick(all);
  const pb = !!allTime && inside(allTime) && all.some((x) => x.day < from);
  return { period, allTime, pb };
}

const distanceLabel = (m: number) =>
  Math.abs(m - 21097.5) < 1 ? t("Half marathon") : Math.abs(m - 42195) < 1 ? t("Marathon") : m < 1000 ? `${m} m` : `${m / 1000} km`;
const durationLabel = (s: number) => (s % 60 === 0 ? t("{n} min", { n: s / 60 }) : clockText(s));

export function bestsCard(items: AthleteItems, clock: Clock, id: string, input: { sport?: unknown; start_date?: unknown; end_date?: unknown; days?: unknown; title?: unknown; read?: unknown }): Built<BestsCard> {
  const fam = (typeof input.sport === "string" && FAMILIES.includes(input.sport) ? input.sport : "run") as Family;
  const now = today(clock), year = now.slice(0, 4);
  const days = typeof input.days === "number" && Number.isFinite(input.days) ? input.days : undefined;
  const start = isDay(input.start_date) ? input.start_date : days === undefined ? `${year}-01-01` : undefined;
  const { from, to } = activityRange(clock, { start_date: start, end_date: isDay(input.end_date) ? input.end_date : undefined, days });
  const distances = ROW_DISTANCES[fam] ?? [], durations = ROW_DURATIONS[fam] ?? [];
  if (!distances.length && !durations.length) return { error: `there are no best efforts for ${fam} on the card; use run, walk, hike, ride, swim or other.` };
  // A treadmill run never sets a personal best (sync/bests.ts).
  const list = items.activities.filter((a) => familyOf(a.sport) === fam && a.sport !== "indoorRun");
  const { byD, byT, searched, powered } = effortsIn(items, list, fam, distances, durations);
  if (!searched) return { error: "no activity of that sport has stored streams to find best efforts in. Answer from read_training records." };
  const dayOf = (start: number | undefined) => dayOfRef(start ?? 0, clock);
  // Phone and computed bests name the sport's family ("run", "ride", "swim"), not the watch's NativeSport codes.
  const bestFamily = (sport: string | undefined): Family => {
    if (!sport) return "run";
    const s = sport.toLowerCase();
    if (s.includes("swim") || s === "openwater") return "swim";
    if (s.includes("bike") || s.includes("ride") || s.includes("cycl")) return "ride";
    if (s.includes("run") || s === "track") return "run";
    return familyOf(sport as NativeSport);
  };
  const records = (items.training?.bests ?? []).filter((b) => bestFamily(b.sport) === fam && b.seconds > 0 && b.meters > 0);
  const when = (day: string) => (!day ? "" : day.startsWith(year) ? shownDayMonth(day) : `${shownDayMonth(day)} ${day.slice(0, 4)}`);
  const rows: BestsCard["rows"] = [];
  let headline: string | undefined, first: string | undefined;
  const add = (label: string, all: Best[], higher: boolean, show: (v: number) => string) => {
    const { period, allTime, pb } = bestPair(all, from, to, higher);
    if (!allTime) return;
    rows.push({ label, period: period ? show(period.value) : undefined, when: period ? when(period.day) || undefined : undefined, allTime: show(allTime.value), allTimeWhen: when(allTime.day) || undefined, ...(pb ? { pb } : {}) });
    if (pb && !headline) headline = period?.activityId;
    if (!first) first = period?.activityId;
  };
  distances.forEach((d, k) => {
    const all: Best[] = byD[k].map((e) => ({ value: e.seconds, day: dayOf(e.a.start), activityId: e.a.id }));
    for (const r of records) if (Math.abs(r.meters - d) <= Math.max(1, d * 0.005)) all.push({ value: r.seconds, day: r.at !== undefined ? dayOf(r.at) : "", activityId: r.activityId, watch: true });
    add(distanceLabel(d), all, false, (v) => clockText(v, 2));
  });
  durations.forEach((s, k) => {
    const all: Best[] = byT[k].filter((e) => !powered || Number.isFinite(e.watts)).map((e) => ({ value: powered ? e.watts : e.metres, day: dayOf(e.a.start), activityId: e.a.id }));
    add(powered ? t("{duration} power", { duration: durationLabel(s) }) : durationLabel(s), all, true, (v) => (powered ? `${Math.round(v * 10) / 10} W` : `${distanceIn(v).toFixed(2)} ${distanceUnit()}`));
  });
  if (!rows.length) return { error: "no activity went far or long enough for these best efforts. Say so." };
  const href = headline ?? first;
  const pbs = rows.filter((r) => r.pb).length;
  return {
    card: {
      kind: "bests", id, eyebrow: t("Best efforts · {from} to {to}", { from: when(from), to: when(to) }),
      title: quoted(input.title, 80) || (pbs === 1 ? t("1 new personal best") : pbs ? t("{n} new personal bests", { n: pbs }) : t("Best efforts")),
      periodLabel: from === `${year}-01-01` && to === now ? year : t("This period"),
      rows, href: href ? `/activities/${encodeURIComponent(href)}` : undefined, read: quoted(input.read, 240) || undefined,
    },
  };
}
