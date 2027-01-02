// What the compare page's cards say, worked out once from the loaded activities. The maths is in lib/compare; this
// turns it into labelled figures in the athlete's units and words.
import type { Activity, ActivityDetail, StrengthExercise } from "@/data/activities";
import type { CompareSide } from "@/data/compare";
import { formatDay, formatDistance, paceOver } from "@/lib/activities";
import { exact, normalizedPower, swimNumbers, trackOf, type Track } from "@/lib/activityDetail";
import { change, daysBetween, flatPace, heartRateWinner, lastValue, meanByPart, metresPerBeat, movingClock, paceAtHeartRate, paceByPart, secondHalfFade, sharedHeartRate, within, type Better, type Change, type Course } from "@/lib/compare";
import { movingTimer } from "@/lib/recordingClock";
import { clock, thousands } from "@/lib/format";
import { t } from "@/lib/i18n";
import type { Family } from "@/lib/sports";
import { distanceIn, distanceUnit, heightIn, heightUnit, paceIn, paceUnitLabel, speedIn, speedUnit, swimIn, swimPaceIn, swimPaceUnitLabel, swimUnit, temp, weightIn, weightUnit } from "@/lib/units";

/** The families whose pace is on foot. */
export const FOOT: readonly Family[] = ["run", "walk", "hike"];

/** The colour each family is drawn in: the athlete's own sport colours where they have one, the Sports pages' others. */
export const FAMILY_COLOR: Record<Family, string> = {
  run: "var(--sport-run)", ride: "var(--sport-ride)", swim: "var(--sport-swim)", strength: "var(--sport-strength)",
  walk: "var(--h-lime)", hike: "var(--h-coral)", snow: "var(--h-violet)", climb: "var(--h-rose)", other: "var(--sport-other)",
};

/** One headline figure: this one's value, the other's, and the change in words. */
export interface Measure {
  key: string;
  label: string;
  now: string;
  unit?: string;
  /** The other's value with its unit. */
  was: string;
  /** Who did better; null draws no chip. */
  change: Change | null;
  words: string;
}

/** Two activities as the page compares them: the one opened (`a`) and the one it is compared with (`b`). */
export interface Pair {
  a: CompareSide;
  b: CompareSide;
  sameRoute: boolean;
  /** Not the same family: only what they share is compared, and nothing is better. */
  twoSports: boolean;
}

/** The activity, named as its own page names it: a gym session by its logged workout ("Push day"). */
export const activityOf = (s: CompareSide): Activity => {
  const w = s.detail.extras?.workout?.name?.trim();
  return w && w !== t("Workout") && w !== s.detail.activity.name ? { ...s.detail.activity, name: w } : s.detail.activity;
};

/** The day as the page names an activity everywhere: "Thu 5 Nov". */
export const dayOf = (s: CompareSide): string => formatDay(activityOf(s).start);

/** Seconds as a change reads: "26 s" under a minute, "4:14" over. */
export const secondsText = (s: number): string => (Math.abs(s) < 59.5 ? `${Math.round(Math.abs(s))} s` : clock(Math.round(Math.abs(s))));

/** A recording's track that covered a distance: where it was when, to race, split and chart by. */
export type CourseTrack = Track & Course & { dist: number[]; powerTime: number[] };

/**
 * A track to race, split and chart by, with the distance it covered; null without distance. Distance recordings already
 * have the workout clock. Only convert a time-axis recording to moving time here.
 */
export function courseOf(detail: ActivityDetail): CourseTrack | null {
  const { streams, activity: a } = detail;
  if (!streams || streams.x.length < 2) return null;
  const track = trackOf(streams, a.sport, a.durationS);
  if (!track.dist || !(track.dist[track.n - 1] > 0)) return null;
  const time = streams.axis === "time" ? movingClock(track.time, track.speed, a.durationS) : track.time;
  const elapsedS = streams.axis === "time" ? track.time : streams.elapsedS;
  const powerTime = streams.axis === "distance" && streams.power ? movingTimer(track.dist, time) : time;
  return { ...track, time, dist: track.dist, elapsedS, powerTime };
}

/** Within a tenth of each other's distance: close enough that "the last 2 km" or "every split" means the same stretch. */
export const similarDistance = (p: Pair): boolean => within(activityOf(p.a).distanceM, activityOf(p.b).distanceM, 0.1);

/** Seconds a metre over the whole activity, for weighing heart rate; null without both. */
const secondsPerMetre = (x: Activity): number | null => (x.distanceM && x.distanceM > 0 && x.durationS > 0 ? x.durationS / x.distanceM : null);

type Kind = "faster" | "quicker" | "higher" | "more" | "longer" | "fewer";

/** Words for a difference: which way, and by how much. `diff` is now − was; for times and paces below 0 is faster. */
function wordsFor(kind: Kind, diff: number, amount: string): string {
  if (!/[1-9]/.test(amount)) return t("Same");
  switch (kind) {
    case "faster": return diff < 0 ? t("{amount} faster", { amount }) : t("{amount} slower", { amount });
    case "quicker": return diff > 0 ? t("{amount} faster", { amount }) : t("{amount} slower", { amount });
    case "higher": return diff > 0 ? t("{amount} higher", { amount }) : t("{amount} lower", { amount });
    case "more": return diff > 0 ? t("{amount} more", { amount }) : t("{amount} less", { amount });
    case "longer": return diff > 0 ? t("{amount} longer", { amount }) : t("{amount} shorter", { amount });
    default: return diff > 0 ? t("{amount} more", { amount }) : t("{amount} fewer", { amount });
  }
}

interface Spec {
  key: string; label: string; better: Better; same?: number; kind: Kind;
  text: (v: number) => string; unit?: string; amount: (d: number) => string;
  /** The value after "was" when it isn't `text` and the unit. */
  wasText?: (v: number) => string;
}

function make(spec: Spec, now: number | null | undefined, was: number | null | undefined, plain: boolean, wasWord?: string): Measure | null {
  if (now == null || was == null || !Number.isFinite(now) || !Number.isFinite(was)) return null;
  const c = change(now, was, plain ? "none" : spec.better, spec.same ?? 0);
  const wasValue = spec.wasText ? spec.wasText(was) : `${spec.text(was)}${spec.unit ? ` ${spec.unit}` : ""}`;
  return {
    key: spec.key, label: spec.label, now: spec.text(now), unit: spec.unit,
    was: wasWord ? `${wasWord} ${wasValue}` : t("was {value}", { value: wasValue }),
    change: c, words: wordsFor(spec.kind, c.diff, spec.amount(c.diff)),
  };
}

const round = (v: number) => String(Math.round(v));
/** Over the same ground a time is faster or slower; over different distances it is only longer or shorter. */
const timeSpec = (label: string, better: Better): Spec => ({ key: "time", label, better, kind: better === "none" ? "longer" : "faster", text: exact, amount: secondsText, same: 0.5 });
const hrSpec: Spec = { key: "hr", label: "", better: "lower", same: 2, kind: "higher", text: round, unit: "bpm", amount: (d) => `${Math.round(Math.abs(d))} bpm` };
const loadSpec: Spec = { key: "load", label: "", better: "none", kind: "higher", text: round, amount: (d) => round(Math.abs(d)) };
const kcalSpec: Spec = { key: "kcal", label: "", better: "none", kind: "fewer", text: (v) => thousands(Math.round(v)), unit: "kcal", amount: (d) => `${thousands(Math.round(Math.abs(d)))} kcal` };
const ascentSpec: Spec = { key: "ascent", label: "", better: "none", kind: "more", text: (v) => `+${Math.round(heightIn(v))}`, unit: heightUnit(), amount: (d) => `${Math.round(heightIn(Math.abs(d)))} ${heightUnit()}` };

/** Time compares only over about the same ground: within 3% of the distance, or when neither has one. */
const sameGround = (a: Activity, b: Activity) => (a.distanceM == null && b.distanceM == null) || (!!a.distanceM && !!b.distanceM && Math.abs(a.distanceM - b.distanceM) / Math.max(a.distanceM, b.distanceM) <= 0.03);

function distanceMeasure(p: Pair): Measure | null {
  const a = activityOf(p.a), b = activityOf(p.b);
  if (a.distanceM == null || b.distanceM == null) return null;
  const swim = p.a.family === "swim";
  const d = a.distanceM - b.distanceM;
  const amount = swim ? `${thousands(Math.round(swimIn(Math.abs(d))))} ${swimUnit()}` : Math.abs(d) < 1000 ? `${Math.round(swim ? swimIn(Math.abs(d)) : Math.abs(d))} m` : `${distanceIn(Math.abs(d)).toFixed(2)} ${distanceUnit()}`;
  const [value, unit] = formatDistance(a).split(" ");
  return {
    key: "distance", label: t("Distance"), now: value, unit, was: t("was {value}", { value: formatDistance(b) }),
    change: { diff: d, winner: "same" }, words: p.sameRoute && !swim ? t("Same route") : wordsFor("more", d, amount),
  };
}

/* ───────────── Two routes: effort ───────────── */

/** What two runs on different routes compare by, worked out once for the headline, Coach and the cards. Paces are seconds a metre, as if flat. */
export interface Effort {
  flat: [number | null, number | null];
  /** The heart rate both held longest, and each one's pace at it. */
  bpm: number | null;
  atBpm: [number | null, number | null];
  /** How much slower each second half was: 0.108 is 10.8%. */
  fade: [number | null, number | null];
  thirds: [(number | null)[], (number | null)[]];
  /** Heart rate in each half. */
  halvesHr: [(number | null)[], (number | null)[]];
}

/** Effort for two activities on foot on different routes; null without both courses. */
export function effortOf(p: Pair, ca: CourseTrack | null, cb: CourseTrack | null): Effort | null {
  if (!ca || !cb) return null;
  const sa = p.a.detail.streams, sb = p.b.detail.streams;
  const ea = sa?.elevation ?? null, eb = sb?.elevation ?? null, ha = sa?.hr ?? null, hb = sb?.hr ?? null;
  const whole = (c: CourseTrack, e: number[] | null) => flatPace(c, e, 0, lastValue(c.dist));
  const bpm = ha && hb ? sharedHeartRate(ca, ha, cb, hb) : null;
  return {
    flat: [whole(ca, ea), whole(cb, eb)],
    bpm,
    atBpm: bpm != null && ha && hb ? [paceAtHeartRate(ca, ha, ea, bpm), paceAtHeartRate(cb, hb, eb, bpm)] : [null, null],
    fade: [secondHalfFade(ca), secondHalfFade(cb)],
    thirds: [paceByPart(ca, ea, 3), paceByPart(cb, eb, 3)],
    halvesHr: [ha ? meanByPart(ca, ha, 2) : [], hb ? meanByPart(cb, hb, 2) : []],
  };
}

/** A pace measure in seconds a km, faster being better. */
const paceSpec = (key: string, label: string): Spec => ({ key, label, better: "lower", same: 0.5, kind: "faster", text: (v) => clock(Math.round(paceIn(v))), unit: paceUnitLabel(), amount: (d) => `${Math.round(paceIn(Math.abs(d)))} s` });
const perKm = (v: number | null) => (v == null ? null : v * 1000);

/**
 * The headline figures for two activities of one family. With `effort` (two on foot on different routes) the clock is
 * only context, and pace is read as if flat and at one heart rate both held.
 */
export function headline(p: Pair, effort?: Effort | null): Measure[] {
  const a = activityOf(p.a), b = activityOf(p.b), fam = p.a.family;
  const out: (Measure | null)[] = [];
  const add = (spec: Spec, now: number | null | undefined, was: number | null | undefined, plain = false) => out.push(make(spec, now, was, plain));
  const hr = { ...hrSpec, label: t("Avg heart rate") }, load = { ...loadSpec, label: t("Load") }, kcal = { ...kcalSpec, label: t("Calories") }, ascent = { ...ascentSpec, label: t("Ascent") };

  if (FOOT.includes(fam)) {
    out.push(distanceMeasure(p));
    add(timeSpec(fam === "hike" ? t("Moving time") : t("Time"), !effort && sameGround(a, b) ? "lower" : "none"), a.durationS, b.durationS);
    if (effort) {
      add(paceSpec("flatPace", t("Pace adjusted for hills")), perKm(effort.flat[0]), perKm(effort.flat[1]));
      if (effort.bpm != null) add(paceSpec("paceAtBpm", t("Pace at {bpm} bpm", { bpm: effort.bpm })), perKm(effort.atBpm[0]), perKm(effort.atBpm[1]));
    } else if (fam === "hike") {
      const rate = (x: Activity) => (x.elevationGainM != null && x.durationS > 0 ? x.elevationGainM / (x.durationS / 3600) : null);
      add({ key: "climbRate", label: t("Climbing speed"), better: "higher", same: 1, kind: "quicker", text: (v) => round(heightIn(v)), unit: `${heightUnit()}/h`, amount: (d) => `${Math.round(heightIn(Math.abs(d)))} ${heightUnit()}/h` }, rate(a), rate(b));
    } else {
      add({ key: "pace", label: t("Avg pace"), better: "lower", same: 0.5, kind: "faster", text: (v) => clock(Math.round(paceIn(v))), unit: paceUnitLabel(), amount: (d) => `${Math.round(paceIn(Math.abs(d)))} s` }, paceOver("Run", a.distanceM, a.durationS), paceOver("Run", b.distanceM, b.durationS));
    }
    add(hr, a.avgHr, b.avgHr);
    if (!effort) add(ascent, a.elevationGainM, b.elevationGainM);
    add(load, a.load, b.load);
  } else if (fam === "ride") {
    add(timeSpec(t("Time"), sameGround(a, b) ? "lower" : "none"), a.durationS, b.durationS);
    add({ key: "speed", label: t("Avg speed"), better: "higher", same: 0.05, kind: "quicker", text: (v) => speedIn(v).toFixed(1), unit: speedUnit(), amount: (d) => `${speedIn(Math.abs(d)).toFixed(1)} ${speedUnit()}` }, paceOver("Ride", a.distanceM, a.durationS), paceOver("Ride", b.distanceM, b.durationS));
    const watts = (label: string, key: string): Spec => ({ key, label, better: "higher", same: 0.5, kind: "more", text: round, unit: "W", amount: (d) => `${Math.round(Math.abs(d))} W` });
    add(watts(t("Avg power"), "power"), a.avgPowerW, b.avgPowerW);
    add(watts(t("Normalized power"), "np"), np(p.a.detail), np(p.b.detail));
    add(hr, a.avgHr, b.avgHr);
    if (a.avgPowerW == null || b.avgPowerW == null) add(ascent, a.elevationGainM, b.elevationGainM);
    add(load, a.load, b.load);
  } else if (fam === "swim") {
    out.push(distanceMeasure(p));
    const sa = p.a.detail.extras?.swim, sb = p.b.detail.extras?.swim;
    const na = sa?.lengths.length ? swimNumbers(sa) : null, nb = sb?.lengths.length ? swimNumbers(sb) : null;
    add({ key: "pace", label: t("Swim pace"), better: "lower", same: 0.5, kind: "faster", text: (v) => clock(Math.round(swimPaceIn(v))), unit: swimPaceUnitLabel(), amount: (d) => `${Math.round(swimPaceIn(Math.abs(d)))} s` },
      na?.paceS ?? paceOver("Swim", a.distanceM, a.durationS), nb?.paceS ?? paceOver("Swim", b.distanceM, b.durationS));
    add({ key: "swolf", label: "SWOLF", better: "lower", same: 0.05, kind: "higher", text: (v) => v.toFixed(1), amount: (d) => Math.abs(d).toFixed(1) }, na?.swolf, nb?.swolf);
    add({ key: "strokes", label: t("Strokes a length"), better: "lower", same: 0.05, kind: "fewer", text: (v) => v.toFixed(1), amount: (d) => Math.abs(d).toFixed(1) }, na?.strokesPerLength, nb?.strokesPerLength);
    add({ key: "perStroke", label: t("Per stroke"), better: "higher", same: 0.005, kind: "longer", text: (v) => swimIn(v).toFixed(2), unit: swimUnit(), amount: (d) => `${Math.round(swimIn(Math.abs(d)) * 100)} cm` }, na?.perStrokeM, nb?.perStrokeM);
    add(hr, a.avgHr, b.avgHr);
  } else if (fam === "strength") {
    const ea = exercisesOf(p.a.detail), eb = exercisesOf(p.b.detail);
    const vol = (list: StrengthExercise[] | null) => (list ? list.reduce((s, x) => s + x.sets.filter((y) => !y.warmUp).reduce((v, y) => v + (y.weightKg ?? 0) * (y.reps ?? 0), 0), 0) : null);
    const reps = (list: StrengthExercise[] | null) => (list ? list.reduce((s, x) => s + x.sets.filter((y) => !y.warmUp).reduce((v, y) => v + (y.reps ?? 0), 0), 0) : null);
    const sets = (list: StrengthExercise[] | null) => (list ? list.reduce((s, x) => s + x.sets.filter((y) => !y.warmUp).length, 0) : null);
    const va = vol(ea), vb = vol(eb);
    const volume = make({ key: "volume", label: t("Volume"), better: "higher", same: 0.5, kind: "more", text: (v) => thousands(Math.round(weightIn(v))), unit: weightUnit(), amount: (d) => `${thousands(Math.round(weightIn(Math.abs(d))))} ${weightUnit()}` }, va && va > 0 ? va : null, vb && vb > 0 ? vb : null, false);
    if (volume && va && vb && Math.abs(va - vb) >= 0.5) volume.words = `${volume.words}, ${va >= vb ? "+" : "−"}${Math.abs(((va - vb) / vb) * 100).toFixed(1)}%`;
    out.push(volume);
    add({ key: "reps", label: t("Reps"), better: "higher", kind: "fewer", text: thousands, amount: (d) => thousands(Math.abs(d)) }, reps(ea), reps(eb));
    add({ key: "sets", label: t("Sets"), better: "none", kind: "fewer", text: thousands, amount: (d) => thousands(Math.abs(d)) }, sets(ea), sets(eb));
    add({ ...timeSpec(t("Time"), "none"), kind: "longer", text: (v) => clock(Math.round(v)) }, a.durationS, b.durationS);
    add(hr, a.avgHr, b.avgHr);
    const ra = p.a.detail.extras?.workout?.records, rb = p.b.detail.extras?.workout?.records;
    if (ra != null && rb != null) add({ key: "bests", label: t("New bests"), better: "higher", kind: "fewer", text: thousands, amount: (d) => thousands(Math.abs(d)) }, ra, rb);
  } else {
    add(timeSpec(t("Time"), "none"), a.durationS, b.durationS);
    out.push(distanceMeasure(p));
    add(hr, a.avgHr, b.avgHr);
    add(ascent, a.elevationGainM, b.elevationGainM);
    add(load, a.load, b.load);
    add(kcal, a.calories, b.calories);
  }
  // Heart rate is only better or worse against the work done: lower when as fast or faster, higher when as slow or
  // slower. Without a pace (strength, other workouts) it is plain unless the two lasted about as long.
  const hrMeasure = out.find((m) => m?.key === "hr");
  if (hrMeasure && a.avgHr != null && b.avgHr != null) {
    // On different routes the pace as if flat weighs the work; else the plain pace does.
    const pa = effort?.flat[0] ?? secondsPerMetre(a), pb = effort?.flat[1] ?? secondsPerMetre(b);
    const pace = fam !== "strength" && pa != null && pb != null ? { now: pa, was: pb }
      : within(a.durationS, b.durationS, 0.05) ? { now: 1, was: 1 } : null;
    hrMeasure.change = { diff: hrMeasure.change?.diff ?? a.avgHr - b.avgHr, winner: heartRateWinner(a.avgHr, b.avgHr, pace) };
  }
  return out.filter((m): m is Measure => m != null).slice(0, 6);
}

/** What two different sports share: time, heart rate, load and calories, none of them better. */
export function sharedHeadline(p: Pair, otherWord: string): Measure[] {
  const a = activityOf(p.a), b = activityOf(p.b);
  const plain = (spec: Spec, now: number | null | undefined, was: number | null | undefined) => make(spec, now, was, true, otherWord);
  return [
    plain({ ...timeSpec(t("Time"), "none"), kind: "longer" }, a.durationS, b.durationS),
    plain({ ...hrSpec, label: t("Avg heart rate") }, a.avgHr, b.avgHr),
    plain({ ...loadSpec, label: t("Load") }, a.load, b.load),
    plain({ ...kcalSpec, label: t("Calories") }, a.calories, b.calories),
  ].filter((m): m is Measure => m != null);
}

function np(detail: ActivityDetail): number | null {
  const s = detail.streams;
  if (!s?.power || s.power.length < 8) return null;
  const track = trackOf(s, detail.activity.sport, detail.activity.durationS);
  return normalizedPower(track.time, s.power, track.axis);
}

/** A strength workout's exercises: the sets logged with it, else the gym log's. */
export function exercisesOf(detail: ActivityDetail): StrengthExercise[] | null {
  const own = detail.extras?.strength?.exercises;
  if (own?.length) return own;
  const logged = detail.extras?.workout?.exercises;
  if (!logged?.length) return null;
  return logged.map((x) => ({
    name: x.name,
    sets: x.sets.map((s) => ({ weightKg: s.weightKg ?? null, reps: s.reps ?? null, seconds: s.seconds ?? null, endS: s.endS ?? null, ...(s.kind === "warmUp" ? { warmUp: true } : {}) })),
  }));
}

/* ───────────── Like for like ───────────── */

export type ChipIcon = "check" | "calendar" | "temp" | "wind" | "pool" | "route" | "distance";
export interface LikeChip { icon: ChipIcon; text: string }

/** Days, weeks or months between two activities, as they'd be said. */
export function apartText(days: number): string {
  const d = Math.abs(days);
  if (d === 0) return t("The same day");
  if (d === 1) return t("1 day apart");
  if (d < 21) return t("{n} days apart", { n: d });
  if (d < 70) return t("{n} weeks apart", { n: Math.round(d / 7) });
  if (d < 330) return t("{n} months apart", { n: Math.round(d / 30.4) });
  if (d < 400) return t("A year apart");
  return t("{n} years apart", { n: Math.round(d / 365) });
}

const stepNames = (d: ActivityDetail) => (d.steps ?? []).map((s) => (s.name ?? "").trim().toLowerCase()).filter(Boolean);

/** What makes the two alike, so the reader knows how far the numbers line up. */
export function likeForLike(p: Pair, extra: { sameOrder?: number; samePool?: number | null; mainSet?: string | null }): LikeChip[] {
  const a = activityOf(p.a), b = activityOf(p.b);
  const out: LikeChip[] = [];
  if (p.twoSports) return [{ icon: "calendar", text: apartText(daysBetween(b.start, a.start)) }];
  if (p.sameRoute && a.distanceM != null) out.push({ icon: "check", text: t("Same route") });
  else if (a.distanceM && b.distanceM && Math.abs(a.distanceM - b.distanceM) / Math.max(a.distanceM, b.distanceM) <= 0.1) out.push({ icon: "check", text: t("Similar distance") });
  // What makes them unlike, said as plainly: a different route, and both distances when they are far apart.
  if (!p.sameRoute && p.a.detail.route?.length && p.b.detail.route?.length) out.push({ icon: "route", text: t("Different route") });
  if (a.distanceM && b.distanceM && !within(a.distanceM, b.distanceM, 0.1)) out.push({ icon: "distance", text: t("{a} and {b}", { a: formatDistance(a), b: formatDistance(b) }) });
  if (extra.samePool) out.push({ icon: "pool", text: t("Same pool, {length}", { length: `${Math.round(swimIn(extra.samePool))} ${swimUnit()}` }) });
  const sa = stepNames(p.a.detail), sb = stepNames(p.b.detail);
  if (sa.length >= 2 && sa.length === sb.length && sa.every((n, i) => n === sb[i])) out.push({ icon: "check", text: t("Same workout") });
  if (extra.mainSet) out.push({ icon: "check", text: t("Same main set, {set}", { set: extra.mainSet }) });
  if (extra.sameOrder) out.push({ icon: "check", text: t("Same {n} exercises, same order", { n: extra.sameOrder }) });
  out.push({ icon: "calendar", text: apartText(daysBetween(b.start, a.start)) });
  const wa = p.a.detail.extras?.weather, wb = p.b.detail.extras?.weather;
  if (wa && wb) out.push({ icon: "temp", text: t("{a} and {b}", { a: temp(wa.tempC), b: temp(wb.tempC) }) });
  if (wa?.windKmh != null && wb?.windKmh != null && (p.a.family === "ride" || Math.max(wa.windKmh, wb.windKmh) >= 20)) {
    out.push({ icon: "wind", text: t("Wind {a} and {b}", { a: Math.round(speedIn(wa.windKmh)), b: `${Math.round(speedIn(wb.windKmh))} ${speedUnit()}` }) });
  }
  return out;
}

/* ───────────── Coach's take: the figures ───────────── */

export interface FindingFigure { label: string; value: string; note: string; winner: Change["winner"] }

/** Metres a heartbeat for each, when both ran far and long enough to say. */
export function perBeat(p: Pair): [number, number] | null {
  const a = activityOf(p.a), b = activityOf(p.b);
  const x = metresPerBeat(a.distanceM, a.durationS, a.avgHr), y = metresPerBeat(b.distanceM, b.durationS, b.avgHr);
  return x != null && y != null ? [x, y] : null;
}

/** The figure a finding shows for a change of one measure: this one's value, and what it was. */
export function figure(label: string, value: string, was: string, now: number, then: number, better: Better, same = 0): FindingFigure {
  return { label, value, note: t("was {value}", { value: was }), winner: change(now, then, better, same).winner };
}

/** Day and time as the header shows them: Thu 19 Nov 2026 · 07:42. */
export function whenText(a: Activity): string {
  const [day, time = ""] = a.start.split("T");
  const [y] = day.split("-");
  return `${formatDay(a.start)} ${y} · ${time.slice(0, 5)}`;
}
