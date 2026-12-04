// Pure shaping for the "Fitness, fatigue and form" card, shared by the card's builder and the card itself.
import { addDays, dayMonth } from "@/lib/calendar";

/** Form as read_training gives it: fitness − fatigue to one decimal. */
export const formOf = (fitness: number, fatigue: number) => Math.round((fitness - fatigue) * 10) / 10;

/** One label per week, or every few weeks so there are no more than eight: the day and month at the start and where a month turns, else the day. */
export function weekLabels(firstDay: string, days: number): { at: number; label: string }[] {
  const weeks = Math.ceil(days / 7), step = Math.ceil(weeks / 8), out: { at: number; label: string }[] = [];
  let month = "";
  for (let w = 0; w < weeks; w += step) {
    const day = addDays(firstDay, w * 7), m = day.slice(0, 7);
    out.push({ at: w * 7, label: m !== month ? dayMonth(day) : String(Number(day.slice(8))) });
    month = m;
  }
  return out;
}

