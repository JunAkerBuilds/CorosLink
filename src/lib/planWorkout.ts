// One plan workout in words: where it sits in the plan, and its steps for the side Coach, which only gets each
// workout's name and minutes with the plan and so needs the open one spelled out to change it well. Pure.
import { docToHub, pacingFor, sportLabel } from "@/lib/builder";
import { dayMonth } from "@/lib/calendar";
import { workoutBody } from "@/lib/coach/sportCard";
import { t } from "@/lib/i18n";
import { entryDay, planDayNames, trainingPlanEntryMetrics, type PlanPacing, type TrainingPlanDocument, type TrainingPlanEntry } from "@/lib/plan";

/** "Week 3 · Tue 12 Dec"; "Week 3 · Tue" without a start date; "Holding area" off the weeks. */
export function entryWhere(plan: Pick<TrainingPlanDocument, "startDate">, entry: Pick<TrainingPlanEntry, "weekIndex" | "dayIndex">): string {
  if (entry.dayIndex === undefined) return t("Holding area");
  const day = planDayNames(plan)[entry.dayIndex] ?? "";
  const date = entryDay(plan, entry);
  return t("Week {n} · {day}", { n: entry.weekIndex + 1, day: date ? `${day} ${dayMonth(date)}` : day });
}

/** The workout's steps, one line each ("4 × Work 1.00 km · 4:30–4:40 /km · rest 90 s"); empty without steps. */
export function workoutStepsText(entry: TrainingPlanEntry, pacing: PlanPacing = null): string[] {
  const doc = entry.workout?.doc;
  if (!doc || !doc.items.length) return [];
  const body = workoutBody(docToHub(doc), { pacing: pacingFor(doc.sport, pacing) });
  return body.list.flatMap((group) => {
    const lines = group.rows.map((row) => [row.name, row.amount, row.target, row.rest ? `rest ${row.rest}` : ""].filter(Boolean).join(" · "));
    if (group.repeats <= 1) return lines;
    return [`${group.repeats} ×`, ...lines.map((line) => `  ${line}`)];
  });
}

/** What the side Coach is told about the workout open in the plan editor, so "change this one" lands on it. */
export function openWorkoutText(plan: TrainingPlanDocument, entry: TrainingPlanEntry, pacing: PlanPacing = null): string {
  const m = trainingPlanEntryMetrics(entry, pacing);
  const steps = workoutStepsText(entry, pacing);
  const figures = [m.durationSeconds ? `${Math.round(m.durationSeconds / 60)} min` : "", m.distanceMeters ? `${(m.distanceMeters / 1000).toFixed(2)} km` : "", m.trainingLoad ? `load ${Math.round(m.trainingLoad)}` : ""].filter(Boolean).join(", ");
  return [
    `The athlete has this workout open (plan entry id ${entry.id}): “${entry.title ?? entry.workout?.name ?? "Workout"}”, ${entryWhere(plan, entry)}${entry.workout ? `, ${sportLabel(entry.workout.sport)}` : ""}${figures ? `, ${figures}` : ""}.`,
    ...(steps.length ? ["Its steps:", ...steps.map((line) => `  ${line}`)] : []),
    ...(entry.notes?.trim() ? [`Notes: ${entry.notes.trim()}`] : []),
    "When they ask to change “this workout”, replace this entry (keep its day) with a plan edit.",
  ].join("\n");
}
