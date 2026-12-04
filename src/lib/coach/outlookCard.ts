// The Race outlook card: the phone's race prediction for one distance against the race the athlete is training for.
// Pure. Every time on it is the phone's (`view.training.predictions`) or the goal race's; the race's name, day and
// goal come from the model (what the athlete told Coach) or from a goal race the phone sent for that distance, and
// are left off when neither has them. The phone keeps only today's predictions, so the card shows no "since" figure.
import type { OutlookCard } from "@/data/coach";
import { clock as clockText } from "@/lib/format";
import { t } from "@/lib/i18n";
import type { Built } from "./cards";
import { finite, isDay, quoted, shownDayMonth, today, type AthleteItems, type Clock } from "./items";

/** The distances a prediction can be asked for, by the tool's names. */
export const OUTLOOK_DISTANCES = { "5k": 5000, "10k": 10000, half_marathon: 21097.5, marathon: 42195 } as const;
export type OutlookDistance = keyof typeof OUTLOOK_DISTANCES;

/** Same race when within 1% of the distance (a half marathon sent as 21.1 km still counts). */
const sameDistance = (a: number, b: number) => Math.abs(a - b) <= b * 0.01;

/** "1:28:00", "88:00", "5280" or a number of seconds → seconds; anything else → undefined. */
export function goalSeconds(v: unknown): number | undefined {
  if (finite(v)) return v > 0 ? v : undefined;
  if (typeof v !== "string") return undefined;
  const parts = v.trim().split(":");
  if (parts.length > 3 || parts.some((p) => !/^\d+(\.\d+)?$/.test(p))) return undefined;
  const s = parts.reduce((sum, p) => sum * 60 + Number(p), 0);
  return s > 0 ? s : undefined;
}

export function outlookCard(items: AthleteItems, clock: Clock, id: string, input: {
  distance?: unknown; race_name?: unknown; race_date?: unknown; goal_time?: unknown; title?: unknown; read?: unknown;
}): Built<OutlookCard> {
  const key = Object.keys(OUTLOOK_DISTANCES).find((k) => k === input.distance) as OutlookDistance | undefined;
  if (!key) return { error: `distance must be one of ${Object.keys(OUTLOOK_DISTANCES).join(", ")}.` };
  const meters = OUTLOOK_DISTANCES[key];
  const predictions = (items.training?.predictions ?? [])
    .filter((p) => p && finite(p.meters) && finite(p.seconds) && p.meters > 0 && p.seconds > 0)
    .sort((a, b) => a.meters - b.meters);
  const main = predictions.find((p) => sameDistance(p.meters, meters));
  if (!main) {
    return { error: predictions.length
      ? `the phone has no ${key} prediction; it has ${predictions.map((p) => quoted(p.name, 20)).join(", ")}.`
      : "the phone hasn't sent any race predictions yet." };
  }
  if (input.race_date !== undefined && !isDay(input.race_date)) return { error: "race_date must be YYYY-MM-DD." };
  if (input.goal_time !== undefined && goalSeconds(input.goal_time) === undefined) return { error: "goal_time must be a time like 1:28:00." };

  // A goal race the phone sent for this distance fills in what the model left out; nothing else does.
  const now = today(clock);
  const phoneRace = (items.training?.goalRaces ?? [])
    .filter((r) => r && isDay(r.day) && r.day >= now && finite(r.distanceMeters) && sameDistance(r.distanceMeters, meters))
    .sort((a, b) => (a.day < b.day ? -1 : 1))[0];
  const raceName = quoted(input.race_name, 60) || (phoneRace ? quoted(phoneRace.name, 60) : "");
  const raceDay = isDay(input.race_date) ? input.race_date : phoneRace?.day;
  const goal = goalSeconds(input.goal_time) ?? (phoneRace && finite(phoneRace.goalSeconds) && phoneRace.goalSeconds > 0 ? phoneRace.goalSeconds : undefined);

  const race = [raceName, raceDay ? shownDayMonth(raceDay) : ""].filter(Boolean).join(", ");
  const daysToGo = raceDay && raceDay >= now ? Math.round((Date.parse(`${raceDay}T12:00:00Z`) - Date.parse(`${now}T12:00:00Z`)) / 86_400_000) : undefined;
  const distanceName = quoted(main.name, 30);
  return {
    card: {
      kind: "outlook", id,
      eyebrow: race ? t("Race outlook · {race}", { race }) : t("Race outlook"),
      title: quoted(input.title, 80) || t("Where you'd finish today"),
      distance: distanceName, seconds: main.seconds,
      ...(goal !== undefined ? { goalSeconds: goal } : {}),
      ...(raceName ? { race: raceName } : {}),
      ...(raceDay ? { day: raceDay } : {}),
      ...(daysToGo !== undefined ? { daysToGo } : {}),
      others: predictions.filter((p) => p !== main).map((p) => ({ name: quoted(p.name, 30), seconds: p.seconds })),
      read: quoted(input.read, 240) || undefined,
    },
  };
}

/** What the model reads back about the card it drew. */
export function outlookText(c: OutlookCard): string {
  const goal = c.goalSeconds !== undefined ? ` Goal ${clockText(c.goalSeconds)}: the prediction is ${clockText(Math.abs(c.seconds - c.goalSeconds))} ${c.seconds > c.goalSeconds ? "slower" : "faster"}.` : " No goal time on it.";
  const race = c.race ? ` Race: ${c.race}${c.day ? ` on ${c.day}` : ""}${c.daysToGo !== undefined ? `, ${c.daysToGo} days away` : ""}.` : "";
  return `On the card: ${c.distance} predicted ${clockText(c.seconds)}.${goal}${race} The phone keeps no earlier predictions, so the card shows no change over time.`;
}
