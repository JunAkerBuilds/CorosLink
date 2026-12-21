// The Route history card: every time the athlete did this route, from what list_similar_activities finds. Pure.
// Every number on the card comes from here, never from the model.
import type { RouteRun, RoutesCard } from "@/data/coachRoutes";
import type { NativeActivity } from "@/data/sync/native";
import { clock as clockText } from "@/lib/format";
import { msg, t } from "@/lib/i18n";
import { paceIn, paceUnitLabel, speedText, swimPaceText } from "@/lib/units";
import { similarTo } from "./analysis";
import type { Built } from "./cards";
import { dayOfRef, familyOf, finite, quoted, shownDayMonth, shownSport, type AthleteItems, type Clock, type Family } from "./items";
import { findActivity } from "./read";

const COUNT: Record<Family, string> = { run: msg("{n} runs"), walk: msg("{n} walks"), hike: msg("{n} hikes"), ride: msg("{n} rides"), swim: msg("{n} swims"), strength: msg("{n} sessions"), other: msg("{n} sessions") };

const speedOf = (a: NativeActivity): number | null =>
  finite(a.distanceMeters) && finite(a.durationSeconds) && a.distanceMeters > 0 && a.durationSeconds > 0 ? a.distanceMeters / a.durationSeconds : null;

/** Pace or speed the way the athlete reads it for this sport, in their units, to the hundredth. */
function paceWords(family: Family, mps: number): string {
  if (family === "ride") return speedText(mps * 3.6, 2);
  if (family === "swim") return swimPaceText(100 / mps, 2);
  return `${clockText(paceIn(1000 / mps), 2)} ${paceUnitLabel()}`;
}

export interface RoutesInput { activity_id?: unknown; match?: unknown; limit?: unknown; title?: unknown; read?: unknown }

export function routesCard(items: AthleteItems, clock: Clock, id: string, input: RoutesInput): Built<RoutesCard> {
  const a = findActivity(items, input.activity_id);
  if (!a) return { error: "no activity with that id. Use an id from read_activities." };
  const { hits, hasRoute, match } = similarTo(items, a, typeof input.match === "string" ? input.match : undefined);
  if (match === "route" && !hasRoute) return { error: "this activity has no stored GPS route; try match \"distance\"." };
  const onRoute = hits.filter((h) => h.route);
  const route = onRoute.length > 0;
  const chosen = (route ? onRoute : hits).map((h) => h.b);
  if (!chosen.length) return { error: "no other activity like this one on this computer, so there is no history to draw. Say so in words." };
  const limit = Math.max(2, Math.min(30, Math.round(finite(input.limit) ? input.limit : 12)));
  const others = chosen.sort((x, y) => (y.start ?? 0) - (x.start ?? 0)).slice(0, limit - 1);
  const family = familyOf(a.sport);
  const runs: RouteRun[] = [];
  for (const b of [a, ...others]) {
    const mps = speedOf(b);
    if (mps === null) continue;
    const day = dayOfRef(b.start ?? 0, clock);
    const hr = finite(b.averageHR) && b.averageHR > 0 ? b.averageHR : undefined;
    runs.push({
      id: b.id, day, label: shownDayMonth(day), at: b.start ?? 0, mps, paceText: paceWords(family, mps),
      ...(hr ? { hr, perBeat: (mps * 60) / hr } : {}), ...(b.id === a.id ? { given: true as const } : {}),
    });
  }
  runs.sort((x, y) => x.at - y.at);
  if (runs.length < 2 || !runs.some((r) => r.given)) return { error: "fewer than two of these have a distance and a time, so there is no history to draw. Say so in words." };
  const best = runs.reduce((m, r) => (r.mps > m.mps ? r : m));
  best.best = true;
  // The two or three that matter: this one, the one before it (or after, when it is the first), and the fastest.
  const at = runs.findIndex((r) => r.given);
  const listed = new Set([runs[at], runs[at > 0 ? at - 1 : at + 1], best]);
  for (const r of listed) r.listed = true;
  const name = quoted(a.name, 60) || shownSport(a.sport);
  return {
    card: {
      kind: "routes", id, route, activityId: a.id, runs,
      eyebrow: `${route ? t("Same route") : t("Similar distance")} · ${t(COUNT[family], { n: runs.length })}`,
      title: quoted(input.title, 80) || t("{name} over time", { name }),
      chartLabel: t("{n} times from {first} to {last}, faster higher", { n: runs.length, first: runs[0].label, last: runs[runs.length - 1].label }),
      read: quoted(input.read, 240) || undefined,
    },
  };
}

/** What the model reads back: each one with its id, so it can compare any two. */
export function routesText(card: RoutesCard): string {
  const lines = card.runs.map((r) => `${r.day} ${r.id}: ${r.paceText}${r.hr ? `, ${r.hr} bpm` : ""}${r.perBeat ? `, ${r.perBeat.toFixed(4)} m/beat` : ""}${r.given ? " (this one)" : ""}${r.best ? " (fastest)" : ""}`);
  return `${card.route ? "On the same GPS route" : "No route match, so about the same distance or name"}, oldest first:\n${lines.join("\n")}`;
}
