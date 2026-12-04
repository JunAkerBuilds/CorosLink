// Coach's Zones card: time in heart rate zones over a period, split easy / middle / hard, one row a week.
// Its own file so the card's shape stays apart from the other cards in data/coach.

/** Seconds in the easy (Z1–2), middle (Z3) and hard (Z4 and up) zones. */
export interface ZoneSplit { easy: number; middle: number; hard: number }

/** One week (from its Monday) of time in zones; all zero when nothing in it was counted. */
export interface ZoneWeek extends ZoneSplit { monday: string }

export interface ZonesCard {
  kind: "zones";
  id: string;
  eyebrow: string;
  title: string;
  read?: string;
  /** The whole range's time in each part. */
  total: ZoneSplit;
  /** Oldest first, every week of the range up to the newest `MAX` (see lib/coach/zonesCard). */
  weeks: ZoneWeek[];
  /** Weeks in the range when more than `weeks` holds. */
  weeksInRange?: number;
  href: string;
  hrefLabel: string;
}

/** A split's whole time in seconds. */
export const secondsOf = (s: ZoneSplit) => s.easy + s.middle + s.hard;

/** A part's share of a split, in percent to two places (as read_zones writes it); 0 for an empty split. */
export function shareOf(s: ZoneSplit, part: keyof ZoneSplit): number {
  const all = secondsOf(s);
  return all > 0 ? Math.round((s[part] / all) * 10_000) / 100 : 0;
}
