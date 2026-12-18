// Compare: the activities to put side by side, the ones the picker offers, and Coach's take on them.
// Everything is read from this computer; the take is written by the athlete's own AI, and only when they picked one.
import { fromSample, fromSynced, type Loaded } from "@/data/core";
import { WORKOUT_FACTS_VERSION } from "@/lib/ai/workoutNote";
import { createStore } from "@/data/local/store";
import { SAMPLE_ACTIVITIES, sampleActivityDetail, sampleRoute } from "@/data/sample/activities";
import { syncView, type SyncView } from "@/data/sync";
import { activitiesFromItems, gymMatcher } from "@/data/sync/activities";
import { familyOf } from "@/data/sync/sports";
import { syncedDetail, type Activity, type ActivityDetail, type Sport, type Stroke, type SwimData } from "@/data/activities";
import type { ActivityDetailBody } from "@/data/sync/native";
import { suggestions, type Candidate, type Suggestion } from "@/lib/compare";
import { projectRoute } from "@/data/sync/geo";
import { language, t } from "@/lib/i18n";
import { routeMatcher, similarDistance, type LatLon, type RouteSig } from "@/lib/routeMatch";
import type { Family } from "@/lib/sports";
import { imperial } from "@/lib/units";

/** The sample athlete's families, one for each sport family of the table. */
const SAMPLE_FAMILY: Record<Sport, Family> = { Run: "run", Walk: "walk", Hike: "hike", Ride: "ride", Swim: "swim", Strength: "strength", Other: "other" };

/** One activity on the compare page, with the family it is compared as. */
export interface CompareSide { detail: ActivityDetail; family: Family }

export interface Comparison {
  /** The one opened first, then the others in the order asked. Two to four. */
  sides: CompareSide[];
  /** For each side, whether it went the same way as the first (the first itself: true). */
  sameRoute: boolean[];
}

export interface CompareChoices {
  subject: Activity;
  family: Family;
  /** Every other activity of the same family. */
  candidates: Candidate[];
  /** Up to three to suggest, each with a small drawing of its route when it has one (a path in a 200 × 44 box). */
  suggested: (Suggestion & { sketch: string | null })[];
}

/** A route's line in a `w` × `h` box, its shape kept. */
function sketchOf(points: readonly { x: number; y: number }[], w = 200, h = 44, pad = 4): string | null {
  if (points.length < 2) return null;
  const xs = points.map((p) => p.x), ys = points.map((p) => p.y);
  const x0 = Math.min(...xs), y0 = Math.min(...ys), sx = Math.max(...xs) - x0 || 1, sy = Math.max(...ys) - y0 || 1;
  const k = Math.min((w - 2 * pad) / sx, (h - 2 * pad) / sy);
  const ox = (w - sx * k) / 2, oy = (h - sy * k) / 2;
  const step = Math.max(1, Math.floor(points.length / 120));
  return points.filter((_, i) => i % step === 0 || i === points.length - 1).map((p, i) => `${i ? "L" : "M"}${(ox + (p.x - x0) * k).toFixed(1)} ${(oy + (p.y - y0) * k).toFixed(1)}`).join(" ");
}

function routeSig(view: SyncView, a: Activity): RouteSig | null {
  const route = view.get("activity.detail", a.id)?.route;
  if (!Array.isArray(route) || route.length < 10 || !a.distanceM) return null;
  return { distanceM: a.distanceM, points: route as LatLon[] };
}

function syncedFamily(view: SyncView, id: string): Family {
  const body = view.get("activity", id);
  return body ? familyOf(body.sport, body.sportCode) : "other";
}

/** The activities that can be compared with `id`: its own family's, each marked for route and distance. */
export async function loadCompareChoices(id: string): Promise<Loaded<CompareChoices | null>> {
  const view = await syncView();
  if (!view) {
    const subject = SAMPLE_ACTIVITIES.find((a) => a.id === id);
    if (!subject) return fromSample(null);
    const family = SAMPLE_FAMILY[subject.sport], route = sampleRoute(id);
    const candidates = SAMPLE_ACTIVITIES.filter((a) => a.id !== id && SAMPLE_FAMILY[a.sport] === family).map((a): Candidate => ({
      id: a.id, start: a.start, name: a.name, distanceM: a.distanceM, durationS: a.durationS,
      sameRoute: route != null && sampleRoute(a.id) === route, similar: similarDistance(a.distanceM, subject.distanceM), routed: sampleRoute(a.id) != null,
    }));
    const suggested = suggestions(subject.start, candidates).map((x) => ({ ...x, sketch: sketchOf(sampleActivityDetail(x.id)?.route ?? []) }));
    return fromSample({ subject, family, candidates, suggested });
  }
  const all = activitiesFromItems(view.all("activity"));
  const found = all.find((a) => a.id === id);
  if (!found) return fromSynced(null);
  const family = syncedFamily(view, id);
  // A gym session goes by its logged workout's name ("Push day"), as the Strength screen names it.
  const gym = family === "strength" ? view.all("gym.workout").map((w) => w.body) : [];
  const match = gymMatcher(gym);
  const named = (a: Activity) => {
    const body = gym.length ? view.get("activity", a.id) : undefined;
    const name = body ? match(body)?.name?.trim() : undefined;
    return name || a.name;
  };
  const subject = { ...found, name: named(found) };
  const mine = routeSig(view, subject);
  const same = mine ? routeMatcher(mine) : null;
  const candidates: Candidate[] = [];
  for (const a of all) {
    if (a.id === id || syncedFamily(view, a.id) !== family) continue;
    const theirs = same ? routeSig(view, a) : null;
    candidates.push({
      id: a.id, start: a.start, name: named(a), distanceM: a.distanceM, durationS: a.durationS,
      sameRoute: !!same && !!theirs && same(theirs), similar: similarDistance(a.distanceM, subject.distanceM), routed: !!theirs,
    });
  }
  const suggested = suggestions(subject.start, candidates).map((x) => {
    const route = view.get("activity.detail", x.id)?.route;
    return { ...x, sketch: Array.isArray(route) ? sketchOf(projectRoute(route, 200, 44, 0)) : null };
  });
  return fromSynced({ subject, family, candidates, suggested });
}

const STROKES: Record<string, Stroke> = { freestyle: "Freestyle", backstroke: "Backstroke", breaststroke: "Breaststroke", butterfly: "Butterfly", drill: "Drill", medley: "Medley", mixed: "Medley" };

/**
 * A pool swim's lengths as the swim cards read them, from the lengths its FIT file gave (rests are the gaps between
 * one length's end and the next one's start). Null without lengths or with a pool that can't be right.
 */
export function swimFromBody(body: ActivityDetailBody | undefined, distanceM: number | null): SwimData | null {
  const raw = (body?.lengths ?? []).filter((l) => l != null && Number.isFinite(l.durationS) && l.durationS > 0);
  if (raw.length === 0) return null;
  const poolM = body?.poolM && body.poolM > 0 ? body.poolM : distanceM ? distanceM / raw.length : null;
  if (poolM == null || poolM < 10 || poolM > 100) return null;
  return {
    poolM,
    lengths: raw.map((l, i) => {
      const next = raw[i + 1];
      const rest = next && Number.isFinite(next.startS) && Number.isFinite(l.startS) ? next.startS - (l.startS + l.durationS) : 0;
      return { stroke: STROKES[l.stroke ?? "freestyle"] ?? "Freestyle", seconds: l.durationS, strokes: l.strokes != null && l.strokes > 0 ? l.strokes : null, restAfterS: Math.max(0, Math.round(rest * 100) / 100) };
    }),
  };
}

/** The activities asked for, in order, with whether each went the same way as the first. Null when one is missing. */
export async function loadComparison(ids: readonly string[]): Promise<Loaded<Comparison | null>> {
  const view = await syncView();
  if (!view) {
    const sides = ids.map((id) => sampleActivityDetail(id)).map((detail) => (detail ? { detail, family: SAMPLE_FAMILY[detail.activity.sport] } : null));
    if (sides.some((s) => s == null) || sides.length < 2) return fromSample(null);
    const first = sampleRoute(ids[0]);
    return fromSample({ sides: sides as CompareSide[], sameRoute: ids.map((id, i) => i === 0 || (first != null && sampleRoute(id) === first)) });
  }
  const details = await Promise.all(ids.map((id) => syncedDetail(view, id, false)));
  if (details.some((d) => d == null) || details.length < 2) return fromSynced(null);
  const sides = (details as ActivityDetail[]).map((detail) => {
    const family = syncedFamily(view, detail.activity.id);
    if (family === "swim" && !detail.extras?.swim) {
      const swim = swimFromBody(view.get("activity.detail", detail.activity.id), detail.activity.distanceM);
      if (swim) detail.extras = { ...detail.extras, swim };
    }
    return { detail, family };
  });
  const first = routeSig(view, sides[0].detail.activity);
  const same = first ? routeMatcher(first) : null;
  return fromSynced({
    sides,
    sameRoute: sides.map((s, i) => {
      if (i === 0) return true;
      const other = same ? routeSig(view, s.detail.activity) : null;
      return !!same && !!other && same(other);
    }),
  });
}

/* ───────────── Coach's take ───────────── */

/** What the athlete's AI wrote about a comparison: a few words to lead, then two or three sentences. */
export interface CompareNote { headline: string; text: string; factsVersion?: number }

/** Notes already written, kept in this browser by the activities, language and units they were written for. */
const notes = createStore<Record<string, CompareNote & { at: number }>>("compare.notes.v1", {});
const KEEP = 40;

const noteKey = (ids: readonly string[]) => `${ids.join(",")}|${language()}|${imperial() ? "imperial" : "metric"}`;

export const keptCompareNote = (ids: readonly string[]): CompareNote | null => {
  const kept = notes.get()[noteKey(ids)];
  return kept ? { headline: kept.headline, text: kept.text, factsVersion: kept.factsVersion } : null;
};

/** Whether Coach has an AI to write with: the athlete's own pick in Coach settings. Asking says nothing to any AI. */
export async function compareCoachReady(): Promise<boolean> {
  try {
    const response = await fetch("/api/coach/key", { credentials: "same-origin", cache: "no-store", headers: { Accept: "application/json" } });
    const body = (await response.json().catch(() => null)) as { key?: string } | null;
    // "own" is the athlete's pick in Coach settings; the scripted dev model writes no takes.
    return response.ok && body?.key === "own";
  } catch {
    return false;
  }
}

/**
 * Has the athlete's AI write Coach's take on these activities (the first is the one opened), and keeps it. Throws
 * with C-LINK's sentence when it can't: no AI picked, the AI unreachable.
 */
export async function writeCompareNote(ids: readonly string[]): Promise<CompareNote> {
  let response: Response;
  try {
    response = await fetch("/api/ai/compare", {
      method: "POST", credentials: "same-origin", cache: "no-store",
      headers: { "Content-Type": "application/json", "X-Clink-Hub": "1" },
      body: JSON.stringify({ ids, language: language(), imperial: imperial(), utcOffsetMinutes: -new Date().getTimezoneOffset() }),
    });
  } catch {
    throw new Error(t("C-LINK couldn't be reached. Try again."));
  }
  const body = (await response.json().catch(() => null)) as { note?: CompareNote; error?: { message?: string } } | null;
  if (!response.ok || !body?.note) throw new Error(body?.error?.message ?? t("C-LINK couldn't finish that. Try again."));
  const note = { ...body.note, factsVersion: WORKOUT_FACTS_VERSION };
  const key = noteKey(ids);
  notes.set((all) => {
    const next = { ...all, [key]: { ...note, at: Date.now() } };
    const keys = Object.keys(next).sort((a, b) => next[b].at - next[a].at);
    for (const k of keys.slice(KEEP)) delete next[k];
    return next;
  });
  return note;
}
