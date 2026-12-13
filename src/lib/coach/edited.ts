// What Coach's workout card says about a workout the athlete is changing (Restructure canvas CK15Fixes, CKD15Fixes):
// its name, while Coach's name describes the steps ("4 × 1 min"), and about how far and how long it is, timed
// warm-ups and cool-downs included. Pure; the same rules as C-LINK iOS (HubWorkout+Card.swift).
import type { WorkoutCard } from "@/data/coach";
import type { HubSport, HubWorkout, HubWorkoutStep } from "@/data/hub";

/** The part of a workout a name like "4 × 1 min" or "Tempo 3 × 2 km" describes. */
export interface MainSet { rounds: number | null; step: HubWorkoutStep }

const MILE = 1609.344;

const work = (s: HubWorkoutStep): number => (s.target === "time" ? s.seconds ?? 0 : s.target === "distance" ? (s.meters ?? 0) * 0.3 : 1);

/** The repeat with the most work (its rounds and its first work step), else the longest work step on its own. */
export function mainSet(w: HubWorkout): MainSet | null {
  let best: { size: number; set: MainSet } | null = null;
  for (const b of w.blocks) {
    if (b.repeats == null) continue;
    const first = b.steps.find((s) => s.kind === "training");
    if (!first) continue;
    const size = b.repeats * b.steps.filter((s) => s.kind === "training").reduce((sum, s) => sum + work(s), 0);
    if (!best || size > best.size) best = { size, set: { rounds: b.repeats, step: first } };
  }
  if (best) return best.set;
  const lone = w.blocks.filter((b) => b.repeats == null).map((b) => b.steps[0]).filter((s): s is HubWorkoutStep => !!s && s.kind === "training");
  if (!lone.length) return null;
  return { rounds: null, step: lone.reduce((a, b) => (work(b) > work(a) ? b : a)) };
}

/** "3", "2.5", "1.25": no trailing zeros. */
function number(value: number): string {
  const rounded = Math.round(value * 100) / 100;
  return String(Number(rounded.toFixed(2)));
}

/** The main set in a name's words: "4 × 3 km", "6 × 800 m", "3 × 12 min", "8 × 1:30", "45 min"; null when its work
 *  step ends on something a name doesn't say (the lap button, reps, routes). */
export function phrase(set: MainSet, imperial = false): string | null {
  let amount: string;
  const s = set.step;
  if (s.target === "distance") {
    const m = s.meters ?? 0;
    if (!(m > 0)) return null;
    amount = imperial && m >= 400 ? `${number(m / MILE)} mi` : m < 1000 ? `${number(Math.round(m))} m` : `${number(m / 1000)} km`;
  } else if (s.target === "time") {
    const sec = Math.round(s.seconds ?? 0);
    if (!(sec > 0)) return null;
    amount = sec < 60 ? `${sec} s` : sec % 60 === 0 ? `${sec / 60} min` : `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;
  } else return null;
  return set.rounds != null ? `${set.rounds} × ${amount}` : amount;
}

/** Whether "1" with "min", "60" with "s", "1:30", "800" with "m" or "2" with "km" is the step's amount. */
function means(text: string, unit: string | undefined, s: HubWorkoutStep): boolean {
  const u = unit?.toLowerCase();
  if (text.includes(":")) {
    const parts = text.split(":").map(Number);
    return parts.length === 2 && s.target === "time" && Math.abs(parts[0] * 60 + parts[1] - (s.seconds ?? -1)) < 0.5;
  }
  const value = Number(text.replace(",", "."));
  if (!Number.isFinite(value)) return false;
  if (s.target === "time") {
    const sec = s.seconds ?? -1;
    if (u === "s" || u === "sec" || u === "secs" || u === "\"") return Math.abs(value - sec) < 0.5;
    if (u === "min" || u === "mins" || u === "minutes" || u === "'" || u === "′" || u === undefined) return Math.abs(value * 60 - sec) < 0.5;
    return false;
  }
  if (s.target === "distance") {
    const m = s.meters ?? -1;
    if (u === "km") return Math.abs(value * 1000 - m) < 1;
    if (u === "m") return Math.abs(value - m) < 1;
    if (u === "mi") return Math.abs(value * MILE - m) < 5;
    if (u === undefined) return Math.abs(value - m) < 1 || Math.abs(value * 1000 - m) < 1;
  }
  return false;
}

/** Where `name` says `set` (its rounds when it has them, and its amount, whatever the spelling: "4×1min", "4 x 1 min",
 *  "4 × 60 s", "6 × 800m", "3 x 2km", "8 × 1:30"), as [start, end); null when it doesn't. */
export function phraseAt(name: string, set: MainSet): [number, number] | null {
  const rounds = set.rounds == null ? "" : String.raw`(\d{1,3})\s*[×xX*]\s*`;
  const pattern = new RegExp(String.raw`(?<![\d.,:])${rounds}(\d+(?:[.,]\d+)?(?::\d{2})?)\s*(km|mi|m|min|mins|minutes|sec|secs|s|'|′|")?(?![\p{L}\d])`, "gu");
  for (const match of name.matchAll(pattern)) {
    const offset = set.rounds == null ? 0 : 1;
    if (set.rounds != null && Number(match[1]) !== set.rounds) continue;
    if (!means(match[1 + offset], match[2 + offset], set.step)) continue;
    return [match.index!, match.index! + match[0].length];
  }
  return null;
}

/** Coach's name for `edited`: where `coachName` spells out Coach's main set, that part follows the main set now;
 *  every other word stays. A name with no such part is kept as it is. */
export function followTitle(coachName: string, coach: HubWorkout, edited: HubWorkout, imperial = false): string {
  const was = mainSet(coach), now = mainSet(edited);
  const next = now ? phrase(now, imperial) : null;
  const at = was ? phraseAt(coachName, was) : null;
  if (!next || !at) return coachName;
  return coachName.slice(0, at[0]) + next + coachName.slice(at[1]);
}

/** About how long and how far a workout is. `guessed` when some of it is worked out rather than stated by a step. */
export interface Estimate { seconds: number; meters: number; guessed: boolean }

/** A HYROX station or a gym exercise: done in sets, not covered at a pace. */
const functional = (s: HubWorkoutStep, sport: HubSport): boolean => sport === "strength" || (s.kind === "training" && (!!s.exercise || (sport === "hyrox" && (!!s.name || s.target === "reps"))));

/**
 * Timed steps count at their pace or speed target; a timed warm-up, cool-down or work step of a run with no pace
 * counts at `easyPace` (seconds per km) when it is known. Rests count only with a pace of their own. Distances count
 * at their pace or speed; strength sets at four seconds a rep plus their rests.
 */
export function estimate(w: HubWorkout, easyPace?: number | null): Estimate {
  const out: Estimate = { seconds: 0, meters: 0, guessed: false };
  const running = w.sport === "run" || w.sport === "trailRun" || w.sport === "hyrox";
  for (const b of w.blocks) {
    for (let r = 0; r < Math.max(1, b.repeats ?? 1); r++) {
      for (const s of b.steps) {
        const i = s.intensity;
        const middle = i.low != null ? (i.low + (i.high ?? i.low)) / 2 : null;
        // Metres a second.
        let speed: number | null =
          (i.kind === "pace" || i.kind === "effortPace") && middle && middle > 0 ? 1000 / middle
          : i.kind === "speed" && middle && middle > 0 ? middle / 3.6
          : (i.kind === "thresholdPacePercent" || i.kind === "effortPacePercent") && i.valueLow && i.valueHigh ? 2000 / (i.valueLow + i.valueHigh)
          : null;
        if (speed == null && running && s.kind !== "rest" && !functional(s, w.sport) && easyPace && easyPace > 0) speed = 1000 / easyPace;
        if (functional(s, w.sport)) {
          const sets = s.sets ?? 1;
          const one = s.target === "time" ? s.seconds ?? 0 : s.target === "distance" ? 0 : (s.count ?? 10) * 4;
          out.seconds += sets * one + Math.max(0, sets - 1) * (s.restSeconds ?? 0);
          if (s.target === "distance") out.meters += (s.meters ?? 0) * sets;
          out.guessed = true;
          continue;
        }
        if (s.target === "time") {
          out.seconds += s.seconds ?? 0;
          if (speed) { out.meters += (s.seconds ?? 0) * speed; out.guessed = true; }
        } else if (s.target === "distance") {
          out.meters += s.meters ?? 0;
          if (speed) { out.seconds += (s.meters ?? 0) / speed; out.guessed = true; }
          else if (w.sport === "swim") { out.seconds += (s.meters ?? 0) * 1.2; out.guessed = true; }
        }
      }
    }
  }
  return out;
}

/** The easy pace a run with no pace target is counted at: three quarters of threshold speed, as the iPhone does. */
export const easyPaceOf = (thresholdPace: number | null | undefined): number | null => (thresholdPace && thresholdPace > 0 ? thresholdPace / 0.75 : null);

/**
 * A workout card's note for the version it now holds (Restructure canvas CKD18Note): Coach's own while the card is
 * Coach's version (its steps and its day), else owed until Coach has looked at the change, with Coach's note kept
 * aside. The old note never stands for a workout Coach didn't write.
 */
export function settledNote(b: WorkoutCard): WorkoutCard {
  const theirs = !!b.coachHub || (b.coachDate !== undefined && b.coachDate !== b.date);
  if (!theirs) {
    if (b.coachNote === undefined && b.noteState === undefined) return b;
    const { coachNote, noteState: _s, ...rest } = b; void _s;
    return { ...rest, note: coachNote ?? b.note };
  }
  return { ...b, coachNote: b.coachNote ?? b.note, note: "", noteState: "owed" };
}
