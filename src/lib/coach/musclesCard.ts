// Coach's Muscle readiness card: each muscle's fatigue from the phone, with the Strength page's own states. Pure.
import type { MuscleState } from "@/data/strength";
import { muscleRow } from "@/data/sync/strength";
import { t } from "@/lib/i18n";
import { quoted, type AthleteItems, type Clock, refMs, dayOfRef } from "./items";

/** Each muscle's fatigue and state, most tired first. */
export interface MusclesCard {
  kind: "muscles";
  id: string;
  eyebrow: string;
  title: string;
  read?: string;
  /** Fatigue is 0 to 100; state and note are the Strength page's (`muscleRow`). */
  muscles: { name: string; fatigue: number; state: MuscleState; note: string }[];
  /** Gym sessions in the last seven days, their working sets (done, not warm-ups) and the newest one. */
  week?: { sessions: number; sets?: number; last?: { name: string; day: string } };
}

/** Muscles that can take work now: ready, or overdue (not trained for a while). */
export const freshMuscles = (card: MusclesCard): string[] => card.muscles.filter((m) => m.state !== "recovering").map((m) => m.name);

export function musclesCard(items: AthleteItems, clock: Clock, id: string, input: { title?: unknown; read?: unknown }): { card: MusclesCard } | { error: string } {
  const now = new Date(clock.nowMs);
  const muscles = (items.strength?.muscles ?? []).filter((m) => typeof m?.name === "string" && m.name).map((m) => muscleRow(m, now));
  if (!muscles.length) return { error: "the phone hasn't sent muscle fatigue yet, so there is no muscle card to draw." };
  // Most tired first; recovering before the rest at equal fatigue, then the phone's order.
  const rank = (s: MuscleState) => (s === "recovering" ? 0 : s === "ready" ? 1 : 2);
  const sorted = muscles.map((m, i) => ({ m, i })).sort((a, b) => b.m.fatigue - a.m.fatigue || rank(a.m.state) - rank(b.m.state) || a.i - b.i).map(({ m }) => m);
  const ready = muscles.filter((m) => m.state === "ready").length;
  const since = clock.nowMs - 7 * 86_400_000;
  const recent = items.gymWorkouts.filter((w) => typeof w.start === "number" && refMs(w.start) >= since && refMs(w.start) <= clock.nowMs).sort((a, b) => b.start - a.start);
  const newest = recent[0];
  const sets = recent.reduce((n, w) => n + (w.entries ?? []).reduce((k, e) => k + (e.sets ?? []).filter((x) => x && x.doneAt != null && x.kind !== "warmUp").length, 0), 0);
  return {
    card: {
      kind: "muscles", id, eyebrow: t("Muscles · today"),
      title: quoted(input.title, 80) || t("{n} of {total} ready", { n: ready, total: muscles.length }),
      read: quoted(input.read, 240) || undefined,
      muscles: sorted.map((m) => ({ name: m.name, fatigue: m.fatigue, state: m.state, note: m.note })),
      week: { sessions: recent.length, ...(sets ? { sets } : {}), ...(newest ? { last: { name: quoted(newest.name, 40) || t("Workout"), day: dayOfRef(newest.start, clock) } } : {}) },
    },
  };
}
