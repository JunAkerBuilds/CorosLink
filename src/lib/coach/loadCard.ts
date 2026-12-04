// The "Fitness, fatigue and form" card: the phone's daily fitness and fatigue lines over the last few weeks, with
// form (fitness − fatigue) between them and the acute:chronic load ratio, from what read_training reads for its
// fitness and load topics.
import type { LoadCard } from "@/data/coach";
import type { ViewTrainingBody } from "@/data/sync/native";
import { t } from "@/lib/i18n";
import type { Built } from "./cards";
import { formOf } from "./loadShape";
import { finite, isDay, quoted, shiftDay, type AthleteItems } from "./items";

export const LOAD_WEEKS = { min: 2, max: 26, fallback: 8 } as const;

/**
 * The last `weeks` × 7 days of the phone's fitness and fatigue (or all of it, when it is shorter), with form for
 * each day and the first and last day they cover. Null when the series is missing or its two lines disagree.
 */
export function loadSeries(f: ViewTrainingBody["fitness"], weeks: number) {
  if (!f || !isDay(f.start) || !f.fitness?.length || f.fatigue?.length !== f.fitness.length) return null;
  const n = f.fitness.length, from = Math.max(0, n - weeks * 7);
  const fitness = f.fitness.slice(from), fatigue = f.fatigue.slice(from);
  if (!fitness.every(finite) || !fatigue.every(finite)) return null;
  return { fitness, fatigue, form: fitness.map((v, k) => formOf(v, fatigue[k])), firstDay: shiftDay(f.start, from), lastDay: shiftDay(f.start, n - 1) };
}

/** Whole weeks asked for, kept to 2–26; 8 when not given. */
export function loadWeeks(v: unknown): number {
  const w = typeof v === "number" && Number.isFinite(v) ? Math.round(v) : LOAD_WEEKS.fallback;
  return Math.max(LOAD_WEEKS.min, Math.min(LOAD_WEEKS.max, w));
}

export function loadCard(items: AthleteItems, id: string, input: { weeks?: unknown; title?: unknown; read?: unknown }): Built<LoadCard> {
  const weeks = loadWeeks(input.weeks);
  const s = loadSeries(items.training?.fitness, weeks);
  if (!s || s.fitness.length < 2) return { error: "the phone hasn't sent fitness and fatigue, so there is nothing to draw. Say so." };
  const l = items.training?.load;
  const shownWeeks = Math.ceil(s.fitness.length / 7);
  return {
    card: {
      kind: "load", id, eyebrow: t("Load · last {n} weeks", { n: shownWeeks }), title: quoted(input.title, 80) || t("Fitness, fatigue and form"),
      firstDay: s.firstDay, lastDay: s.lastDay, fitness: s.fitness, fatigue: s.fatigue,
      ratio: l && finite(l.ratio) ? l.ratio : undefined, ratioStatus: quoted(l?.status, 24) || undefined,
      acute: l && finite(l.acute) ? l.acute : undefined, chronic: l && finite(l.chronic) ? l.chronic : undefined,
      read: quoted(input.read, 240) || undefined,
    },
  };
}
