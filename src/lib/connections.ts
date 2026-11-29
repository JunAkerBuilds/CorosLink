// The words and counts on the Profile and connections page (`/connect`). Pure: every value comes in as an
// argument, so the page can never show something the app doesn't hold.
import { locale, msg, t } from "@/lib/i18n";

export type Tone = "ok" | "quiet" | "bad";
export type MonoHue = "coral" | "blue" | "pink" | "amber" | "mint" | "grey";

/** Which AI Coach answers with, as `CoachAccessInfo["key"]` names it. */
export type CoachKeyKind = "own" | "mock" | "none";

export const COACH_KEY_WORDS: Record<CoachKeyKind, string> = {
  own: msg("Your own AI"), mock: msg("Scripted dev model, not an AI"), none: msg("None yet"),
};

/** Coach has a real AI behind it, the athlete's own pick; the scripted dev model is not a connection. */
export const coachKeyConnected = (key: CoachKeyKind): boolean => key === "own";

/** How many of the page's connections are on. A state that isn't known yet (null, undefined) counts as off. */
export function connectedCount(states: readonly (boolean | null | undefined)[]): number {
  return states.filter((state) => state === true).length;
}

/** The Hevy card's pill. A sync that failed is said on the pill; the saved key still counts as a connection. */
export function hevyPill(hevy: { connected: boolean; syncing: boolean; syncProblem: string | null }): { tone: Tone; text: string } {
  if (!hevy.connected) return { tone: "quiet", text: t("Not connected") };
  if (hevy.syncing) return { tone: "quiet", text: t("Syncing…") };
  if (hevy.syncProblem) return { tone: "bad", text: t("Couldn't sync") };
  return { tone: "ok", text: t("Connected") };
}

/** "Read 40 workouts so far" while a sync runs; null before the first page is in. */
export function hevyProgress(read: number | null): string | null {
  if (read == null) return null;
  return t("Read {n} so far", { n: read.toLocaleString(locale("en-US")) });
}

/** "128 workouts", "1 workout"; null when nothing is cached. */
export function hevyCachedLabel(workouts: number | null): string | null {
  if (workouts == null) return null;
  return workouts === 1 ? t("1 workout") : t("{n} workouts", { n: workouts.toLocaleString(locale("en-US")) });
}

/** Where one row on the page stands. `quiet` rows (optional, or set up elsewhere) are shown but never counted. */
export type Standing = "ok" | "warn" | "off" | "quiet";
/** The page's filter: everything, or the rows that stand one way. */
export type ConnectFilter = "all" | "ok" | "warn" | "off";

/** A row is shown under every filter that is its standing; `quiet` rows only under All. */
export const shownUnder = (filter: ConnectFilter, standing: Standing): boolean => filter === "all" || filter === standing;

export interface Tally { all: number; ok: number; warn: number; off: number; areas: Record<string, { on: number; of: number }> }

/** The counts on the filters and the jump bar: each area's connected rows out of the ones that count. */
export function tally(rows: Iterable<{ area: string; standing: Standing }>): Tally {
  const out: Tally = { all: 0, ok: 0, warn: 0, off: 0, areas: {} };
  for (const row of rows) {
    const area = (out.areas[row.area] ??= { on: 0, of: 0 });
    if (row.standing === "quiet") continue;
    out.all += 1;
    out[row.standing] += 1;
    area.of += 1;
    if (row.standing === "ok") area.on += 1;
  }
  return out;
}

/** The pill's tone for a standing: the page's pills know ok, bad (needs attention) and quiet. */
export const toneOf = (standing: Standing): Tone => (standing === "ok" ? "ok" : standing === "warn" ? "bad" : "quiet");

/** Two letters for a name with no monogram of its own: "Claude Code" → "CC", "DeepSeek" → "DE". */
export function monogram(name: string): string {
  const words = name.replace(/[()]/g, "").split(/[\s-]+/).filter(Boolean);
  const letters = words.length > 1 ? words[0][0] + words[1][0] : (words[0] ?? "?").slice(0, 2);
  return letters.toUpperCase();
}
