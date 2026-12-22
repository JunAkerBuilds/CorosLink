// Coach's health cards (Restructure canvas sections 13 and 14, desktop boards CKD13Ready and CKD14Cards): readiness
// with what moves it, resting heart rate, stress, daily activity, body and one night's sleep. Pure: built from what the
// phone synced to this computer, never from words the model typed. When the phone is a few days behind, a card draws
// the latest day that came, under that day's date. Where the board had data this computer doesn't get (stress by the
// hour, muscle mass), the card shows what is here and says so in its label.
import type { CoachHue, MetricCard, ReadinessCard } from "@/data/coach";
import { calendarDayKey, refToMs, type NativeDayVitals } from "@/data/sync/native";
import { weekdayName } from "@/lib/calendar";
import { band, readinessDetailOf, type ReadinessPartKind } from "@/data/sync/trainingLocal";
import { thousands } from "@/lib/format";
import { msg, t } from "@/lib/i18n";
import { weightIn, weightUnit } from "@/lib/units";
import type { Built } from "./cards";
import { dayOfRef, quoted, shiftDay, shownDay, shownDayMonth, shownWeekday, today, type AthleteItems, type Clock } from "./items";

export type HealthKind = "readiness" | "resting_hr" | "stress" | "daily_activity" | "body" | "sleep_night";
export const HEALTH_KINDS: readonly HealthKind[] = ["readiness", "resting_hr", "stress", "daily_activity", "body", "sleep_night"];

const mean = (v: readonly number[]) => v.reduce((s, x) => s + x, 0) / v.length;
const sd = (v: readonly number[]) => { const m = mean(v); return Math.sqrt(v.reduce((s, x) => s + (x - m) ** 2, 0) / Math.max(1, v.length - 1)); };
const r1 = (v: number) => Math.round(v * 10) / 10;
const hm = (minutes: number) => { const m = Math.round(minutes); return m >= 60 ? t("{h} h {m} m", { h: Math.floor(m / 60), m: m % 60 }) : t("{m} min", { m }); };

/** How far back a card still draws the latest day the phone sent, when nothing newer has come. */
const RECENT = 14;
/** "Today" at a chart's right end, or the last day's date when the phone is behind. */
const endTick = (day: string, now: string) => (day === now ? t("Today") : shownDayMonth(day));

/** The day vitals up to `now`, oldest first, keyed by day. */
function daysUpTo(items: AthleteItems, now: string): { day: string; v: NativeDayVitals }[] {
  return items.days.map((v) => ({ day: calendarDayKey(v.day), v })).filter((d) => d.day <= now).sort((a, b) => (a.day < b.day ? -1 : 1));
}

/* ───────────── Readiness ───────────── */

const PART_NAMES: Record<ReadinessPartKind, string> = { hrv: "HRV", lastNight: msg("Last night"), sleepDebt: msg("Sleep debt"), restingHR: msg("Resting HR"), fatigue: msg("Training fatigue"), timing: msg("Sleep timing") };
const CAP_WHY: Record<string, string> = { shortNight: msg("under five hours asleep"), strain: msg("heart rate up while HRV is down"), fatigue: msg("COROS recovery under 50%"), unwell: msg("you said you feel unwell") };
const CAP_LINE: Record<string, string> = { shortNight: msg("Capped by a short night"), strain: msg("Capped by strain"), fatigue: msg("Capped by training fatigue"), unwell: msg("Capped while you feel unwell") };

function partReading(kind: ReadinessPartKind, value: number, normal: number | undefined): string {
  switch (kind) {
    case "hrv": return normal != null ? t("{v} ms · usual {n}", { v: Math.round(value), n: Math.round(normal) }) : t("{v} ms", { v: Math.round(value) });
    case "lastNight": return hm(value);
    case "sleepDebt": return value >= 1 ? t("{time} short", { time: hm(value) }) : t("None");
    case "restingHR": return normal != null ? t("{v} bpm · usual {n}", { v: Math.round(value), n: Math.round(normal) }) : t("{v} bpm", { v: Math.round(value) });
    case "fatigue": return t("{n}% recovered", { n: Math.round(value) });
    case "timing": return t("{n} min spread", { n: Math.round(value) });
  }
}

/** Today's readiness as the Dashboard works it out, with the three parts moving it most and the last seven mornings. */
export function readinessCard(items: AthleteItems, clock: Clock, id: string, input: { title?: unknown; read?: unknown }): Built<ReadinessCard> {
  // Use calendar keys, including across DST changes. The local calculator reads the Date's calendar day.
  const now = today(clock);
  // COROS's recovery and Illness mode are read as of now, also for the mornings before (as on the phone).
  const extras = { status: items.healthStatus, illness: items.illness, loadRatio: items.training?.load?.ratio, at: new Date(clock.nowMs) };
  const on = (day: string) => readinessDetailOf(items.days, items.nights, items.feelByDay?.[day], new Date(day + "T12:00:00"), extras);
  // Today; else the latest day the phone sent within the recent window, drawn under that day's date.
  const day = daysUpTo(items, now).map((d) => d.day).filter((d) => d >= shiftDay(now, -RECENT)).reverse().find((d) => on(d) != null);
  const detail = day ? on(day) : undefined;
  if (!day || !detail) return { error: "there isn't enough HRV and sleep from the phone yet to work out readiness (it needs two weeks of nights). Say so." };
  // As on the dashboard, a synced training view takes precedence over a local estimate.
  const score = items.training?.readiness?.score ?? detail.score;
  const cap = score === detail.score ? detail.cap : undefined;
  const week = Array.from({ length: 7 }, (_, k) => {
    const at = shiftDay(day, k - 6);
    return { day: at, score: k === 6 ? score : on(at)?.score ?? null };
  });
  const yesterday = week[5].score;
  const parts = [...detail.parts].sort((a, b) => a.score - b.score).slice(0, 3)
    .map((p) => ({ name: t(PART_NAMES[p.kind]), reading: partReading(p.kind, p.value, p.normal), score: p.score }));
  const weakest = [...detail.parts].sort((a, b) => a.score - b.score)[0];
  const why = cap ? t(CAP_LINE[cap.why]) : weakest && weakest.score < 65 ? t("{part} holds it back", { part: t(PART_NAMES[weakest.kind]) }) : t("Everything near your usual");
  return {
    card: {
      kind: "readiness", id, eyebrow: t("Readiness"), title: quoted(input.title, 80) || t("Readiness {n}", { n: score }), read: quoted(input.read, 240) || undefined,
      score, band: items.training?.readiness?.status ?? band(score), why, week, parts,
      ...(yesterday != null ? { change: score - yesterday } : {}),
      ...(cap ? { cap: { limit: cap.limit, why: t(CAP_WHY[cap.why]) } } : {}),
    },
  };
}

/* ───────────── Resting heart rate ───────────── */

function restingHr(items: AthleteItems, clock: Clock, base: Pick<MetricCard, "id" | "title" | "read">): Built<MetricCard> {
  const now = today(clock);
  const all = daysUpTo(items, now).filter((d) => (d.v.restingHR ?? 0) > 0).map((d) => ({ day: d.day, bpm: d.v.restingHR! }));
  const last = all[all.length - 1];
  if (!last || last.day < shiftDay(now, -RECENT)) return { error: `the phone hasn't sent a resting heart rate in the last ${RECENT} days. Say so.` };
  const before = all.filter((d) => d.day < last.day && d.day >= shiftDay(last.day, -30)).map((d) => d.bpm);
  const nights = all.filter((d) => d.day > shiftDay(last.day, -30));
  const week = all.filter((d) => d.day > shiftDay(last.day, -7));
  const low = week.reduce((a, b) => (b.bpm < a.bpm ? b : a));
  const usual: [number, number] | undefined = before.length >= 7 ? [Math.round(mean(before) - sd(before)), Math.round(mean(before) + sd(before))] : undefined;
  const diff = before.length >= 7 ? last.bpm - Math.round(mean(before)) : 0;
  return {
    card: {
      kind: "metric", metric: "resting_hr", ...base, eyebrow: t("Resting heart rate"), when: last.day === now ? t("Last night") : shownDay(last.day),
      value: String(last.bpm), unit: "bpm",
      status: before.length < 7 ? undefined : diff < 0 ? t("{n} under your usual", { n: -diff }) : diff > 0 ? t("{n} over your usual", { n: diff }) : t("Right at your usual"),
      statusHue: diff > 0 ? "rose" : "mint",
      tiles: [
        { value: String(Math.round(mean(week.map((d) => d.bpm)))), unit: "bpm", label: t("7-night avg") },
        { value: String(low.bpm), unit: "bpm", label: t("Lowest · {day}", { day: shownWeekday(low.day) }) },
        ...(usual ? [{ value: t("{low}–{high}", { low: usual[0], high: usual[1] }), label: t("Your usual") }] : []),
      ],
      line: { values: nights.map((d) => d.bpm), band: usual, hue: "rose", ticks: [shownDayMonth(nights[0].day), t("Last {n} nights", { n: nights.length }), endTick(last.day, now)] },
      href: "/health", hrefLabel: t("Open resting heart rate"),
    },
  };
}

/* ───────────── Stress ───────────── */

const STRESS_LEVELS = [msg("Rest"), msg("Low"), msg("Medium"), msg("High")];
/** COROS's stress levels: 0–25 rest, 26–50 low, 51–75 medium, 76–100 high. */
const stressLevel = (v: number) => (v <= 25 ? 0 : v <= 50 ? 1 : v <= 75 ? 2 : 3);
const STRESS_HUES: CoachHue[] = ["cyan", "gold", "orange", "rose"];

function stress(items: AthleteItems, clock: Clock, base: Pick<MetricCard, "id" | "title" | "read">): Built<MetricCard> {
  const now = today(clock);
  const all = daysUpTo(items, now).filter((d) => (d.v.stress ?? -1) >= 0).map((d) => ({ day: d.day, v: Math.round(d.v.stress!) }));
  const last = all[all.length - 1];
  if (!last || last.day < shiftDay(now, -RECENT)) return { error: `the phone hasn't sent stress in the last ${RECENT} days. Say so.` };
  // The seven days up to the latest one that came.
  const days = all.filter((d) => d.day > shiftDay(last.day, -7));
  const lo = days.reduce((a, b) => (b.v < a.v ? b : a)), hi = days.reduce((a, b) => (b.v > a.v ? b : a));
  const level = stressLevel(last.v);
  return {
    card: {
      kind: "metric", metric: "stress", ...base, eyebrow: t("Stress"), when: last.day === now ? t("Today so far") : shownDay(last.day),
      value: String(last.v), status: last.day === now ? t("{level} · today’s average", { level: t(STRESS_LEVELS[level]) }) : t("{level} · the day’s average", { level: t(STRESS_LEVELS[level]) }), statusHue: STRESS_HUES[level],
      tiles: [
        { value: String(Math.round(mean(days.map((d) => d.v)))), label: t("7-day avg") },
        { value: String(lo.v), label: t("Lowest · {day}", { day: shownWeekday(lo.day) }), hue: STRESS_HUES[stressLevel(lo.v)] },
        { value: String(hi.v), label: t("Highest · {day}", { day: shownWeekday(hi.day) }), hue: STRESS_HUES[stressLevel(hi.v)] },
      ],
      bars: days.map((d) => ({ label: shownWeekday(d.day), value: d.v, hue: STRESS_HUES[stressLevel(d.v)], ...(d.day === last.day ? { now: true } : {}) })),
      href: "/health", hrefLabel: t("Open stress"),
    },
  };
}

/* ───────────── Daily activity ───────────── */

/** A target from the last 30 days' average, rounded to a tidy step; the round number when there's no history. */
function usualTarget(history: readonly number[], step: number, fallback: number): number {
  const seen = history.filter((v) => v > 0);
  return seen.length >= 7 ? Math.max(step, Math.round(mean(seen) / step) * step) : fallback;
}

const hasActivity = (v: NativeDayVitals | undefined) => !!v && (v.steps != null || v.exerciseMinutes != null || v.calories != null);
const goalOf = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : undefined);

function dailyActivity(items: AthleteItems, clock: Clock, base: Pick<MetricCard, "id" | "title" | "read">): Built<MetricCard> {
  const now = today(clock);
  const days = daysUpTo(items, now);
  // Today; else the latest day the phone sent, when it's a few days behind.
  const shown = days.filter((d) => hasActivity(d.v) && d.day >= shiftDay(now, -RECENT)).at(-1);
  if (!shown) return { error: `the phone hasn't sent steps or activity in the last ${RECENT} days. Say so.` };
  const isToday = shown.day === now;
  // The watch's own daily goals; the athlete's 30-day usual where the watch hasn't sent one.
  const watch = items.watch?.goals;
  const month = days.filter((d) => d.day < shown.day && d.day >= shiftDay(shown.day, -30)).map((d) => d.v);
  const goals = {
    steps: goalOf(watch?.steps) ?? usualTarget(month.map((v) => v.steps ?? 0), 500, 10_000),
    exercise: goalOf(watch?.exerciseMinutes) ?? usualTarget(month.map((v) => v.exerciseMinutes ?? 0), 5, 30),
    kcal: goalOf(watch?.calories) ?? usualTarget(month.map((v) => v.calories ?? 0), 50, 600),
  };
  const steps = shown.v.steps ?? 0, exercise = shown.v.exerciseMinutes ?? 0, kcal = shown.v.calories ?? 0;
  const closed = [steps >= goals.steps ? t("Steps") : "", exercise >= goals.exercise ? t("Exercise") : "", kcal >= goals.kcal ? t("Active kcal") : ""].filter(Boolean);
  const left = Math.max(0, goals.steps - steps);
  const week = Array.from({ length: 7 }, (_, k) => shiftDay(shown.day, k - 6)).map((day) => ({ day, v: days.find((d) => d.day === day)?.v.steps ?? 0 }));
  return {
    card: {
      kind: "metric", metric: "daily_activity", ...base, eyebrow: t("Daily activity"), when: isToday ? t("Today so far") : shownDay(shown.day),
      value: thousands(steps), unit: t("steps"),
      status: [
        closed.length ? (closed.length === 1 ? t("{goal} goal closed", { goal: closed[0] }) : t("{n} goals closed", { n: closed.length })) : "",
        left ? (isToday ? t("{n} steps to go", { n: thousands(left) }) : t("{n} steps short", { n: thousands(left) })) : "",
      ].filter(Boolean).join(" · ") || undefined,
      statusHue: "mint",
      tiles: [],
      rings: [
        { label: t("steps"), value: steps, target: goals.steps, unit: "", hue: "orange" },
        { label: t("min exercise"), value: exercise, target: goals.exercise, unit: "", hue: "mint" },
        { label: t("active kcal"), value: kcal, target: goals.kcal, unit: "", hue: "coral" },
      ],
      bars: week.map((d) => ({ label: shownWeekday(d.day), value: d.v, hue: "orange", ...(d.day === shown.day ? { now: true } : {}) })),
      goal: goals.steps,
      href: "/health", hrefLabel: t("Open daily activity"),
    },
  };
}

/* ───────────── Body ───────────── */

interface WeighIn { day: string; weightKg: number; bodyFatPct?: number }

/**
 * Weigh-ins up to `now`, oldest first, merged as the Body page merges them: the phone's one weight (`view.body`, often
 * the watch's or a scale's) on the day it was taken, and the ones typed on the web, a typed one winning its day.
 */
function weighIns(items: AthleteItems, clock: Clock, now: string): WeighIn[] {
  const byDay = new Map<string, WeighIn>();
  const view = items.body, kg = view?.weightKg, at = view?.weightAt ?? view?.computedAt;
  if (typeof kg === "number" && kg > 0 && typeof at === "number" && Number.isFinite(at)) byDay.set(dayOfRef(at, clock), { day: dayOfRef(at, clock), weightKg: kg });
  for (const m of items.measurements) if (m.weightKg > 0) byDay.set(m.day, m);
  return [...byDay.values()].filter((m) => m.day <= now).sort((a, b) => (a.day < b.day ? -1 : 1));
}

const daysApart = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
const signed1 = (v: number) => (v > 0 ? `+${r1(v)}` : v < 0 ? `−${r1(-v)}` : "0");

function body(items: AthleteItems, clock: Clock, base: Pick<MetricCard, "id" | "title" | "read">): Built<MetricCard> {
  const now = today(clock);
  const weighed = weighIns(items, clock, now);
  const last = weighed[weighed.length - 1];
  if (!last) return { error: "no weigh-ins have reached this computer. Say so." };
  // The 90 days up to the latest weigh-in, and how long the weigh-ins shown actually span.
  const span = weighed.filter((m) => m.day > shiftDay(last.day, -90));
  const first = span[0];
  const spanDays = Math.max(1, daysApart(first.day, last.day));
  const change = r1(weightIn(last.weightKg) - weightIn(first.weightKg));
  // Slow and steady: no more than half a percent of body weight a week, the pace that keeps muscle.
  const weeks = Math.max(1, spanDays / 7);
  const steady = change !== 0 && Math.abs(last.weightKg - first.weightKg) / weeks <= 0.005 * last.weightKg;
  // The trend: a straight line through the 90 days' weigh-ins.
  const xs = span.map((_, i) => i), ys = span.map((m) => weightIn(m.weightKg));
  const mx = mean(xs), my = mean(ys);
  const slope = xs.length > 1 ? xs.reduce((s, x, i) => s + (x - mx) * (ys[i] - my), 0) / Math.max(1e-9, xs.reduce((s, x) => s + (x - mx) ** 2, 0)) : 0;
  const withFat = [...span].reverse().find((m) => m.bodyFatPct != null);
  // Body age as the phone worked it out, against the age in the Fuel profile.
  const bodyAge = items.body?.bodyAge?.value, age = items.fuelProfile?.age;
  const ageTile = typeof bodyAge === "number" && bodyAge > 0 ? [{
    value: String(r1(bodyAge)), unit: typeof age === "number" ? t("{change} yrs", { change: signed1(bodyAge - age) }) : t("yrs"), label: t("Body age"),
    ...(typeof age === "number" ? { hue: (bodyAge <= age ? "mint" : "orange") as CoachHue } : {}),
  }] : [];
  return {
    card: {
      kind: "metric", metric: "body", ...base, eyebrow: t("Body"), when: last.day === now ? t("This morning") : shownDay(last.day),
      value: String(r1(weightIn(last.weightKg))), unit: weightUnit(),
      status: span.length > 1
        ? (change === 0 ? t("Steady over {n} days", { n: spanDays })
          : steady ? t("{change} {unit} in {n} days, slow and steady", { change: signed1(change), unit: weightUnit(), n: spanDays })
          : t("{change} {unit} in {n} days", { change: signed1(change), unit: weightUnit(), n: spanDays }))
        : undefined,
      statusHue: "mint",
      tiles: [
        ...(withFat ? [
          { value: String(r1(withFat.bodyFatPct!)), unit: "%", label: t("Body fat"), hue: "gold" as const },
          { value: String(r1(weightIn(withFat.weightKg * (1 - withFat.bodyFatPct! / 100)))), unit: weightUnit(), label: t("Lean mass") },
        ] : []),
        ...ageTile,
      ],
      ...(span.length > 1 ? { line: { values: ys.map(r1), trend: [r1(my - slope * mx), r1(my + slope * (xs.length - 1 - mx))] as [number, number], dots: true, hue: "mint" as const, ticks: [shownDayMonth(first.day), t("Last {n} days", { n: spanDays }), endTick(last.day, now)] as [string, string, string] } } : {}),
      href: "/body", hrefLabel: t("Open body"),
    },
  };
}

/* ───────────── One night ───────────── */

const SLEEP_WORDS = [msg("Poor"), msg("Fair"), msg("Good"), msg("Excellent")];
const sleepWord = (score: number) => t(SLEEP_WORDS[score >= 90 ? 3 : score >= 80 ? 2 : score >= 70 ? 1 : 0]);

function sleepNight(items: AthleteItems, clock: Clock, base: Pick<MetricCard, "id" | "title" | "read">, date?: string): Built<MetricCard> {
  const now = today(clock);
  const nights = items.nights.map((n) => ({ day: calendarDayKey(n.day), n })).filter((x) => x.day <= (date ?? now) && (x.n.totalMinutes ?? 0) > 0).sort((a, b) => (a.day < b.day ? -1 : 1));
  const pick = nights[nights.length - 1];
  if (!pick || (date && pick.day !== date)) return { error: date ? `no night ending on ${date} has reached this computer. Say so.` : "no night's sleep has reached this computer. Say so." };
  const n = pick.n, total = n.totalMinutes!, h = Math.floor(Math.round(total) / 60), m = Math.round(total) % 60;
  const score = n.nightScore ?? n.score;
  const share = (v?: number) => (v && total ? Math.round((v / total) * 100) : 0);
  const spans = (n.stages ?? []).map((s) => ({ start: refToMs(s.start), end: refToMs(s.end), stage: s.stage }));
  const wakes = (n.stages ?? []).filter((s) => s.stage === "awake").length;
  return {
    card: {
      kind: "metric", metric: "sleep_night", ...base, eyebrow: t("Sleep"), when: t("{day} night", { day: pick.day === now ? weekdayName(shiftDay(pick.day, -1)) : shownDay(shiftDay(pick.day, -1)) }),
      value: String(h), unit: "h", more: { value: String(m), unit: "m" },
      status: n.bedtime != null && n.wakeTime != null ? t("asleep · {bed} → {wake}", { bed: clockOf(refToMs(n.bedtime), clock), wake: clockOf(refToMs(n.wakeTime), clock) }) : undefined,
      tiles: [
        ...(n.deepMinutes != null ? [{ value: hm(n.deepMinutes), label: t("Deep · {p}%", { p: share(n.deepMinutes) }), hue: "violet" as const }] : []),
        ...(n.remMinutes != null ? [{ value: hm(n.remMinutes), label: t("REM · {p}%", { p: share(n.remMinutes) }), hue: "cyan" as const }] : []),
        ...(n.awakeMinutes != null ? [{ value: hm(n.awakeMinutes), label: wakes ? t("Awake · {n}×", { n: wakes }) : t("Awake"), hue: "orange" as const }] : []),
      ],
      ...(spans.length && n.bedtime != null && n.wakeTime != null ? { night: { bed: refToMs(n.bedtime), wake: refToMs(n.wakeTime), spans, ...(score != null ? { score, word: sleepWord(score) } : {}) } } : {}),
      href: `/health/sleep?night=${pick.day}`, hrefLabel: t("Open the night"),
    },
  };
}

function clockOf(ms: number, clock: Clock): string {
  // Desktop knows its own historical DST offsets. A different asking device supplies only a fixed offset.
  const offset = new Date(clock.nowMs).getTimezoneOffset() === clock.offsetMin ? new Date(ms).getTimezoneOffset() : clock.offsetMin;
  const d = new Date(ms - offset * 60_000);
  return `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
}

/** One health card by kind; an error the model reads back when there's nothing to draw. */
export function healthCard(kind: HealthKind, items: AthleteItems, clock: Clock, id: string, input: { title?: unknown; read?: unknown; date?: unknown }): Built<ReadinessCard | MetricCard> {
  const base = { id, title: quoted(input.title, 80) || "", read: quoted(input.read, 240) || undefined };
  const withTitle = (b: Built<MetricCard>): Built<MetricCard> => ("card" in b && !b.card.title ? { card: { ...b.card, title: b.card.eyebrow } } : b);
  switch (kind) {
    case "readiness": return readinessCard(items, clock, id, input);
    case "resting_hr": return withTitle(restingHr(items, clock, base));
    case "stress": return withTitle(stress(items, clock, base));
    case "daily_activity": return withTitle(dailyActivity(items, clock, base));
    case "body": return withTitle(body(items, clock, base));
    case "sleep_night": return withTitle(sleepNight(items, clock, base, typeof input.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(input.date) ? input.date : undefined));
  }
}
