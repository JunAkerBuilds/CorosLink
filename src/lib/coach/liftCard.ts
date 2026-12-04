// The lift progress card: each lift's estimated one-rep max session by session, from the same sessions
// read_strength_progress counts. Pure; every number on the card comes from here, never from the model.
import type { LiftRow, LiftsCard } from "@/data/coach";
import gymMuscles from "@/data/sync/gymMuscles.json";
import { t } from "@/lib/i18n";
import { strengthSessions, matchExercises, type StrengthSession } from "./analysis";
import { finite, quoted, shownDayMonth, type AthleteItems, type Clock } from "./items";
import type { Built } from "./cards";

/** The gym log's own exercises done for reps against the body's weight ("b"): any weight logged is added to it. */
const KINDS = gymMuscles.exercises as unknown as Record<string, { k?: string } | undefined>;
export const isBodyweight = (exerciseId: string) => KINDS[exerciseId]?.k === "b";

const round2 = (v: number) => Math.round(v * 100) / 100;
/** Sessions drawn per lift: the newest ones. */
const MAX_POINTS = 60;

/**
 * One lift's row: its estimated one-rep max per session (sessions without a set of 1–12 reps with weight left out),
 * or for a bodyweight lift the heaviest load added. Null when no session has such a number.
 */
export function liftRow(name: string, sessions: readonly StrengthSession[], bodyweight: boolean): LiftRow | null {
  const counted = sessions.filter((s) => (bodyweight ? s.topKg > 0 : s.e1rm > 0)).slice(-MAX_POINTS);
  if (!counted.length) return null;
  const values = counted.map((s) => round2(bodyweight ? s.topKg : s.e1rm));
  const first = values[0], last = values[values.length - 1];
  return {
    name, sessions: sessions.length, days: counted.map((s) => s.day), values,
    tops: counted.map((s) => (s.topReps ? `${bodyweight ? "+" : ""}${round2(s.topKg)} kg × ${s.topReps}` : `${bodyweight ? "+" : ""}${round2(s.topKg)} kg`)),
    ...(values.length > 1 && first > 0 ? { changePct: round2(((last - first) / first) * 100) } : {}),
    ...(bodyweight ? { added: true as const } : {}),
  };
}

export function liftsCard(items: AthleteItems, clock: Clock, id: string, input: { exercise?: unknown; start_date?: unknown; end_date?: unknown; days?: unknown; limit?: unknown; title?: unknown; read?: unknown }): Built<LiftsCard> {
  const names = items.strength?.exerciseNames ?? {};
  const range = { start_date: typeof input.start_date === "string" ? input.start_date : undefined, end_date: typeof input.end_date === "string" ? input.end_date : undefined, days: finite(input.days) ? input.days : undefined };
  const { from, to, byExercise } = strengthSessions(items, clock, range);
  if (!byExercise.size) return { error: `no logged gym sets from ${from} to ${to}, so there is no lift to draw.` };
  const nameOf = (x: string) => quoted(names[x]) || quoted(x.replace(/[-_]+/g, " "), 80);
  const rowOf = (x: string) => liftRow(nameOf(x), byExercise.get(x)!, isBodyweight(x));
  const ranked = [...byExercise.keys()].sort((a, b) => byExercise.get(b)!.length - byExercise.get(a)!.length);
  const query = quoted(input.exercise, 80);
  const eyebrow = t("Strength · since {day}", { day: shownDayMonth(from) });
  const base = { kind: "lifts" as const, id, eyebrow, from, to, read: quoted(input.read, 240) || undefined, href: "/strength" };
  if (query) {
    const hits = matchExercises(ranked, names, query);
    if (!hits.length) return { error: `no logged exercise matches "${query}" from ${from} to ${to}. Logged: ${ranked.slice(0, 30).map(nameOf).join("; ")}.` };
    const row = hits.map(rowOf).find((r): r is LiftRow => r !== null);
    if (!row) return { error: `"${nameOf(hits[0])}" has no set of 1–12 reps with weight from ${from} to ${to}, so there is no estimated one-rep max to draw.` };
    return { card: { ...base, title: quoted(input.title, 80) || row.name, rows: [row], focus: true } };
  }
  const limit = Math.max(1, Math.min(12, Math.round(finite(input.limit) ? input.limit : 6)));
  const rows = ranked.map(rowOf).filter((r): r is LiftRow => r !== null).slice(0, limit);
  if (!rows.length) return { error: "no logged lift has a set of 1–12 reps with weight in that range, so there is no estimated one-rep max to draw." };
  return { card: { ...base, title: quoted(input.title, 80) || t("Your main lifts"), rows } };
}
