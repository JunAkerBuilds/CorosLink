// Coach's take on Compare: the facts the athlete's AI is given about two to four workouts side by side, its
// instructions, and what is kept of its answer. Pure. Every difference is worked out here, never by the model.
import type { ActivityDetailBody, NativeActivity } from "@/data/sync/native";
import { sameRoute, type LatLon } from "@/lib/routeMatch";
import { clock, cleaned, languageName, shortened, PACE_SPORTS, swimUnits, workoutFacts, type FactOptions } from "./workoutNote";

export interface CompareItem { activity: NativeActivity; detail?: ActivityDetailBody }

const LETTERS = ["A", "B", "C", "D"];
const MILE = 1609.344;

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const words = (v: number, places: number, up: string, down: string, unit = "") => `${Math.abs(v).toFixed(places)}${unit} ${v >= 0 ? up : down}`;

/** The volume of a strength workout's logged sets, kg. */
const lifted = (d: ActivityDetailBody | undefined): number | null => {
  const sets = (d?.sets ?? []).filter((s) => s.phase !== "warmUp" && (s.weightKg ?? 0) > 0 && (s.reps ?? 0) > 0);
  return sets.length ? sets.reduce((sum, s) => sum + (s.weightKg as number) * (s.reps as number), 0) : null;
};

/** The lines the model is told: each workout's own facts, then this one (A) against each of the others. */
export function compareFacts(items: readonly CompareItem[], options: FactOptions = {}): string {
  const out: string[] = [];
  items.forEach((it, i) => {
    out.push(i === 0 ? "A, the workout the athlete opened:" : `${LETTERS[i]}, compared with it:`);
    out.push(workoutFacts(it.activity, it.detail, options), "");
  });
  const a = items[0];
  if (!a) return "";
  const unit = options.imperial ? MILE : 1000, unitName = options.imperial ? "mi" : "km";
  for (let i = 1; i < items.length; i++) {
    const b = items[i], L = LETTERS[i];
    const lines: string[] = [];
    const add = (line: string | null) => { if (line) lines.push(`- ${line}`); };
    const ta = num(a.activity.durationSeconds), tb = num(b.activity.durationSeconds);
    const da = num(a.activity.distanceMeters), db = num(b.activity.distanceMeters);
    const same = a.activity.sport === b.activity.sport;
    const swim = a.activity.sport === "poolSwim" || a.activity.sport === "openWater" ? swimUnits(options.imperial) : null;
    if (!same) add(`Different sports (${a.activity.sport} and ${b.activity.sport}): only time, heart rate, load and calories compare, and neither is better.`);
    if (num(a.activity.start) != null && num(b.activity.start) != null) add(`Days apart: ${Math.round(Math.abs((a.activity.start as number) - (b.activity.start as number)) / 86400)}`);
    const ra = a.detail?.route, rb = b.detail?.route;
    if (same && da && db && Array.isArray(ra) && Array.isArray(rb) && ra.length >= 10 && rb.length >= 10) {
      add(sameRoute({ distanceM: da, points: ra as LatLon[] }, { distanceM: db, points: rb as LatLon[] }) ? "Same route" : "Different routes");
    }
    if (same && da && db) {
      const delta = (da - db) / (swim?.metres ?? unit), places = swim ? 0 : 2;
      add(Number(delta.toFixed(places)) === 0 ? "Same distance" : `Distance: ${words(delta, places, "longer", "shorter", ` ${swim?.label ?? unitName}`)}`);
    }
    if (ta && tb) add(`Time: ${clock(Math.abs(ta - tb))} ${ta <= tb ? (same ? "quicker" : "shorter") : (same ? "slower" : "longer")}`);
    if (same && da && db && ta && tb) {
      if (PACE_SPORTS.has(a.activity.sport)) add(`Average pace: ${Math.round(Math.abs((ta / da - tb / db) * unit))} s per ${unitName} ${ta / da <= tb / db ? "faster" : "slower"}`);
      else if (a.activity.sport === "bike" || a.activity.sport === "indoorBike") add(`Average speed: ${words(((da / ta) - (db / tb)) * 3.6 * (1000 / unit), 1, "faster", "slower", ` ${unitName}/h`)}`);
      else if (swim) add(`Pace per 100 ${swim.label}: ${Math.round(Math.abs((ta / da - tb / db) * 100 * swim.metres))} s ${ta / da <= tb / db ? "faster" : "slower"}`);
    }
    const ha = num(a.activity.averageHR), hb = num(b.activity.averageHR);
    if (ha && hb) add(`Average heart rate: ${Math.abs(ha - hb) < 1 ? "the same" : words(ha - hb, 0, "higher", "lower", " bpm")}`);
    const pa = num(a.activity.averagePower), pb = num(b.activity.averagePower);
    if (same && pa && pb) add(`Average power: ${Math.abs(pa - pb) < 1 ? "the same" : words(pa - pb, 0, "more", "less", " W")}`);
    if (same && da && db && ta && tb && ha && hb && PACE_SPORTS.has(a.activity.sport)) {
      const ea = da / ((ta / 60) * ha), eb = db / ((tb / 60) * hb);
      add(`Metres per heartbeat (aerobic efficiency): ${ea.toFixed(3)} against ${eb.toFixed(3)}, ${words(((ea - eb) / eb) * 100, 1, "more", "less", "%")}`);
    }
    const va = lifted(a.detail), vb = lifted(b.detail);
    if (same && va && vb) add(`Weight lifted in all: ${Math.round(va)} kg against ${Math.round(vb)} kg, ${words(((va - vb) / vb) * 100, 1, "more", "less", "%")}`);
    const la = num(a.activity.trainingLoad), lb = num(b.activity.trainingLoad);
    if (la != null && lb != null) add(`Training load (points): ${Math.round(la)} against ${Math.round(lb)}`);
    if (lines.length) out.push(`Worked out, A against ${L}:`, ...lines, "");
  }
  return out.join("\n").trim();
}

export function compareInstructions(language: string, count: number): string {
  return [
    `You write Coach's take on ${count === 2 ? "two" : count === 3 ? "three" : "four"} of an athlete's workouts put side by side in C-LINK, a training app for COROS watches: what changed from one to the other, like a coach's comment. Second person, plain words, warm but honest, no hype, no emojis, no hashtags, no markdown, no lists.`,
    "Answer in two parts: on the first line alone, a headline of two to five words ending with a full stop; then, on the next line, two or three sentences, at most 320 characters.",
    "Rules:",
    "- Use only the facts given. Never invent numbers, workouts or causes.",
    "- A is the workout the athlete opened; say what changed in A against the others.",
    "- Compare only as the \"Worked out\" lines do; don't work out differences between numbers yourself.",
    "- Each number belongs to its own fact; never move one to another fact or turn a score into a time.",
    "- Where the facts say different sports, call nothing better or worse.",
    `- Write in ${languageName(language)}, the athlete's own language, with the spelling and words of their region.`,
    "- Keep numbers, paces and units as the facts give them.",
    "- It's a reading of the watch's data, not medical advice.",
  ].join("\n");
}

/** The headline and the sentences from the model's answer; null when nothing is left. */
export function parseCompareNote(answer: string): { headline: string; text: string } | null {
  const lines = answer.split("\n").map((l) => cleaned(l.replace(/^#+\s*/, ""))).filter((l): l is string => !!l);
  if (lines.length === 0) return null;
  if (lines.length === 1) {
    // One paragraph: its first sentence leads.
    const m = /^(.{2,60}?[.!?。！？])\s+(.+)$/.exec(lines[0]);
    return m ? { headline: m[1], text: shortened(m[2]) } : { headline: "", text: shortened(lines[0]) };
  }
  const headline = lines[0].length <= 60 ? lines[0] : "";
  return { headline, text: shortened((headline ? lines.slice(1) : lines).join(" ")) };
}
