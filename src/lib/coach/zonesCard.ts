// The Zones card: time in heart rate zones over a range, split easy (Z1–2) / middle (Z3) / hard (Z4 and up), with
// one row a week. The numbers are read_zones' own (`tallyZones`); this only shapes them. Pure.
import { secondsOf, shareOf, type ZoneSplit, type ZoneWeek, type ZonesCard } from "@/data/coachZones";
import { clock as clockText } from "@/lib/format";
import { msg, t } from "@/lib/i18n";
import { tallyZones, type RangeInput, type ZoneSeconds } from "./analysis";
import { mondayOfDay, quoted, shiftDay, shownDayMonth, type AthleteItems, type Clock, type Family } from "./items";
import type { HrZone } from "./zones";

/** Most week rows a card draws: the newest ones. */
export const MAX_WEEKS = 12;

const SPORT_WORDS: Record<Family, string> = { run: msg("Runs"), walk: msg("Walks"), hike: msg("Hikes"), ride: msg("Rides"), swim: msg("Swims"), strength: msg("Strength"), other: msg("Other") };

/** A zone tally as easy (Z1–2), middle (Z3) and hard (Z4 and up) seconds. */
export function splitOf(m: ZoneSeconds | undefined): ZoneSplit {
  const out: ZoneSplit = { easy: 0, middle: 0, hard: 0 };
  for (const [z, s] of m ?? []) {
    if (z <= 2) out.easy += s; else if (z === 3) out.middle += s; else out.hard += s;
  }
  return out;
}

/**
 * Every week from `from` to `to` (by Monday), oldest first, each with its time in zones from `perWeek` (keyed by
 * Monday) and zero where nothing was counted; the newest `max` when there are more.
 */
export function weeklySplit(perWeek: ReadonlyMap<string, ZoneSeconds>, from: string, to: string, max = MAX_WEEKS): { weeks: ZoneWeek[]; inRange: number } {
  const all: ZoneWeek[] = [];
  for (let monday = mondayOfDay(from); monday <= to; monday = shiftDay(monday, 7)) all.push({ monday, ...splitOf(perWeek.get(monday)) });
  return { weeks: all.slice(-max), inRange: all.length };
}

export function zonesCard(items: AthleteItems, clock: Clock, id: string, input: RangeInput & { title?: unknown; read?: unknown }, bounds: readonly HrZone[] | null): { card: ZonesCard } | { error: string } {
  const tally = tallyZones(items, clock, { ...input, group_by: "week" }, bounds);
  const { range: r } = tally;
  if (!r.list.length) return { error: `no ${r.family ? `${r.family} ` : ""}activities from ${r.span}. Say so.` };
  if (!tally.fromWatch && !tally.fromStream) return { error: `none of the ${r.list.length} activities from ${r.span} has heart rate zone times or a heart rate stream to sort into zones. Say so.` };
  const { weeks, inRange } = weeklySplit(tally.per, r.from, r.to);
  const span = `${shownDayMonth(r.from)} – ${shownDayMonth(r.to)}`;
  return {
    card: {
      kind: "zones", id,
      eyebrow: [t("Heart rate zones"), r.family ? t(SPORT_WORDS[r.family]) : null, span].filter(Boolean).join(" · "),
      title: quoted(input.title, 80) || t("Easy, middle and hard"),
      read: quoted(input.read, 240) || undefined,
      total: splitOf(tally.total), weeks, weeksInRange: inRange > weeks.length ? inRange : undefined,
      href: r.family === "run" ? "/sports/running" : r.family === "ride" ? "/sports/riding" : "/sports", hrefLabel: t("Open Sports"),
    },
  };
}

/** What the model reads back about a card it showed: the split overall and week by week. */
export function zonesSummary(c: ZonesCard): string {
  const line = (s: ZoneSplit) => `easy ${shareOf(s, "easy")}% · middle ${shareOf(s, "middle")}% · hard ${shareOf(s, "hard")}% of ${clockText(secondsOf(s))}`;
  return [
    `${c.title}. Overall: ${line(c.total)}.`,
    ...c.weeks.map((w) => `Week of ${w.monday}: ${secondsOf(w) ? line(w) : "nothing counted"}.`),
  ].join("\n");
}
