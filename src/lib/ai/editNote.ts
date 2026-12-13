// Coach's note on a workout card the athlete changed before adding it (Restructure canvas CKD18Note): what their
// version means, in a sentence or two. Pure: the facts the model is given, its instructions, and what is kept of its
// answer. The facts are the two versions in words, both days and what else is planned around them.
import type { HubWorkout } from "@/data/hub";
import { workoutBody } from "@/lib/coach/sportCard";
import { estimate } from "@/lib/coach/edited";
import { formatClock } from "@/lib/workout";
import { languageName } from "./workoutNote";

export const EDIT_NOTE_MAX = 240;

export interface EditFacts {
  /** The sport, in the athlete's words. */
  sport: string;
  /** What the athlete asked Coach for. */
  question: string;
  /** Coach's own note on its version. */
  coachNote: string;
  /** Coach's version and the athlete's: the day and the workout, each in words. */
  coach: { day: string; workout: string };
  yours: { day: string; workout: string };
  /** What else is planned around the two days: "Tue 15 Dec: Lower body strength". */
  around: string[];
}

/** A workout in words: its name, its steps, about how long and how far. */
export function workoutWords(w: HubWorkout): string {
  const body = workoutBody(w);
  const about = estimate(w);
  const sums = [about.seconds > 0 ? `about ${formatClock(Math.round(about.seconds))}` : "", about.meters > 0 ? `about ${(about.meters / 1000).toFixed(1)} km` : ""].filter(Boolean).join(", ");
  return [w.name, body.label, sums].filter(Boolean).join(". ");
}

export function editInstructions(language: string): string {
  return [
    "You are Coach in C-LINK, a training app for COROS watches. You suggested a workout on a card; before adding it to their calendar, the athlete changed it (its steps, its day, or both).",
    "Write the card's new note: what their version means for this session and the days around it, the way a coach would say it in passing.",
    "Rules:",
    "- One or two short sentences, at most 220 characters. Second person, plain words, no greeting, no markdown, no lists, no emojis.",
    "- Name the change that matters (a fourth rep, 2.5 kg more, another day) and what it means: load, recovery, what comes next, how to do it well.",
    "- If their version is fine, say so and why. If it needs care, say how, kindly; never tell them off.",
    "- Use only the facts given. Never invent numbers, workouts or history.",
    `- Write in ${languageName(language)}, the athlete's own language, with the spelling and words of their region.`,
  ].join("\n");
}

const line = (text: string, max: number) => text.replace(/\s+/g, " ").trim().slice(0, max);

export function editPrompt(f: EditFacts): string {
  const sameDay = f.coach.day === f.yours.day;
  return [
    "Answer with only the note.",
    "",
    `Sport: ${f.sport}`,
    f.question ? `The athlete asked: ${line(f.question, 400)}` : "",
    `Your version${sameDay ? "" : `, on ${f.coach.day}`}: ${line(f.coach.workout, 900)}`,
    f.coachNote ? `Your note on it: ${line(f.coachNote, 300)}` : "",
    `Their version, on ${f.yours.day}: ${line(f.yours.workout, 900)}`,
    f.around.length ? `Also planned: ${f.around.map((a) => line(a, 80)).join("; ")}` : "Nothing else is planned around it.",
  ].filter(Boolean).join("\n");
}

/** The note in a reply: without a "Note:" label, markdown or quotes, cut at a sentence end. Null if none. */
export function cleanEditNote(reply: string): string | null {
  let out = reply.trim().replace(/^(?:note|coach)\s*[:：]\s*/i, "").replaceAll("**", "").replace(/[*_`#]/g, "");
  out = out.replace(/^[\s"“”'‘’]+|[\s"“”'‘’]+$/g, "").replace(/\s+/g, " ").trim();
  if (!out) return null;
  if (out.length <= EDIT_NOTE_MAX) return out;
  const head = out.slice(0, EDIT_NOTE_MAX);
  const end = Math.max(...[".", "!", "?", "。", "！", "？"].map((mark) => head.lastIndexOf(mark)));
  return end > EDIT_NOTE_MAX / 3 ? head.slice(0, end + 1) : `${head.trimEnd()}…`;
}

const words = (v: unknown, max: number): string | null => (typeof v === "string" ? v.slice(0, max) : null);
const side = (v: unknown): EditFacts["coach"] | null => {
  if (typeof v !== "object" || v === null) return null;
  const o = v as Record<string, unknown>;
  const day = words(o.day, 60), workout = words(o.workout, 2000);
  return day !== null && workout ? { day, workout } : null;
};

/** The facts as the page sent them, or null when they aren't facts. */
export function readEditFacts(raw: unknown): EditFacts | null {
  if (typeof raw !== "object" || raw === null) return null;
  const o = raw as Record<string, unknown>;
  const coach = side(o.coach), yours = side(o.yours);
  if (!coach || !yours) return null;
  const around = Array.isArray(o.around) ? o.around.filter((a): a is string => typeof a === "string").slice(0, 20).map((a) => a.slice(0, 120)) : [];
  return { sport: words(o.sport, 40) ?? "", question: words(o.question, 600) ?? "", coachNote: words(o.coachNote, 600) ?? "", coach, yours, around };
}
