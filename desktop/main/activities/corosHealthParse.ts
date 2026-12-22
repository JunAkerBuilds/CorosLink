// COROS MCP's health answers, read into `health.night` and `health.day` bodies (the shapes the watch and the phone
// write: watch/engine/insights.ts encodeSleepNight / encodeDayVitals). Pure, so it runs in a worker (corosHealthWorker.ts).
//
// COROS answers with an indented text report rather than JSON: section titles over `====` rules, a `YYYY-MM-DD` line
// (or `--- YYYYMMDD ---`) opening each day (the day you woke up), `Label: value` lines (`Sleep Score: 62`,
// `HRV Avg: 83 ms — Normal`, several on one line split by `|`), `2026-10-20: 52 bpm` for a day's one value, and
// `key=value, key=value` records. JSON answers are read the same way. These forms were checked against live answers on
// 2026-11-28. What is read:
//
// - Sleep (querySleepOverview): score, time asleep, awake time, bedtime and wake time, naps; deep/light/REM as minutes
//   from the daily answer's sleep summary, else from the overview's shares of the time in bed.
// - Sleep HRV (querySleepHrv): each night's average, on the day it ended. Never a health check's HRV or a timed sample.
// - The day's resting and average heart rate, steps, exercise minutes, average stress and the night's heart rate
//   (queryDailyHealthData). COROS's daily "Calories" are active calories, matching health.day.calories from the watch.
//   Its header's `Resting HR (current)` is the newest day's when that day has none; a day's or a night's average never is.
// - Training load (queryEvoLab's trainingLoad section).
// - For readiness (`health.status`, as CorosKit's TrainingInsights reads them): recovery now (queryEvoLab's recovery
//   section: `Recovery: 82%`, `Level: …`, `Estimated Full Recovery: 9h`, no date), and the latest night's HRV with COROS's
//   `Baseline` and `Normal Range: 60 - 104 ms` (querySleepHrv's assessment).
// - COROS merged its tools on 17 December 2026. An account that still lists the old ones is asked through them:
//   queryRestingHeartRate, queryAvgHeartRate, queryTrainingLoadAssessment and queryRecoveryStatus, whose texts are the same.
//
// Rules: a value COROS didn't measure stays out, never zero (COROS writes 0 ms, 0 bpm, score 0 or -1 for those); only
// values under a day count, never an undated summary or a timed sample; an answer that says "no data" is an empty
// answer, and one that can't be read at all says so rather than passing for empty.
import { compact, refSeconds } from "../watch/engine/native";
import type { HealthStatusBody, NativeDayVitals, NativeSleepNight } from "@/data/sync/native";

export type HealthKind = "sleep" | "sleepHrv" | "restingHR" | "avgHR" | "daily" | "load" | "recovery";

/**
 * The tools read for each kind, the first the server lists wins. querySleepData is querySleepOverview's old name;
 * queryEvoLab took over load and recovery, and the daily answer the heart rates, on 17 December 2026.
 */
export const HEALTH_TOOLS: Record<HealthKind, readonly string[]> = {
  sleep: ["querySleepOverview", "querySleepData"],
  sleepHrv: ["querySleepHrv"],
  restingHR: ["queryRestingHeartRate"],
  avgHR: ["queryAvgHeartRate"],
  daily: ["queryDailyHealthData"],
  load: ["queryEvoLab", "queryTrainingLoadAssessment"],
  recovery: ["queryEvoLab", "queryRecoveryStatus"],
};

export interface HealthAnswer { kind: HealthKind; text: string }

export interface ParsedHealth {
  /** `YYYY-MM-DD` → body. */
  nights: Record<string, NativeSleepNight>;
  days: Record<string, NativeDayVitals>;
  /** COROS's recovery now and the latest night's HRV status; the service dates the recovery as it reads it. */
  status: { recovery?: Omit<NonNullable<HealthStatusBody["recovery"]>, "at">; hrv?: HealthStatusBody["hrv"] };
  /** Kinds whose answer couldn't be read at all. */
  unread: HealthKind[];
  /** COROS turned the calls away (its "tool call anomalies" warning): nothing from it is data. */
  refused: boolean;
}

/** One day's lines (or one undated summary): normalised label → every value it had, in order. */
export interface Rec { date?: string; fields: Map<string, string[]> }

const key = (label: string) => label.toLowerCase().replace(/[^a-z0-9]/g, "");
const RULE = /^[=\-_]{3,}$/;
const ISO = /^(\d{4})-(\d{2})-(\d{2})$/;

/** `YYYY-MM-DD` from `2026-10-20` or `20261020`, or undefined for anything else (or a day that doesn't exist). */
export function dayOf(raw: unknown): string | undefined {
  if (typeof raw !== "string" && typeof raw !== "number") return undefined;
  const s = String(raw).trim();
  const m = /^(\d{4})-?(\d{2})-?(\d{2})$/.exec(s);
  if (!m) return undefined;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(Date.UTC(y, mo - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === mo - 1 && date.getUTCDate() === d && y >= 2000 ? `${m[1]}-${m[2]}-${m[3]}` : undefined;
}

const put = (rec: Rec, label: string, value: string) => {
  const k = key(label), v = value.trim();
  if (!k || !v) return;
  rec.fields.set(k, [...(rec.fields.get(k) ?? []), v]);
};

const TIME_KEYS = ["timestamp", "time", "datetime", "measurementtime", "recordtime"];
const timed = (rec: Rec) => TIME_KEYS.some((k) => rec.fields.has(k));

const DATE_KEYS = new Set(["date", "day", "happenday", "summarydate", "healthdate", "wakeupday", "sleepdate"]);

/** A JSON answer's records: every object with plain values, dated by its own date field or the nearest one above it. */
function walk(value: unknown, date: string | undefined, out: Rec[], depth = 0): void {
  if (depth > 16) return;
  if (typeof value === "string") { out.push(...readReport(value).records.map((r) => (r.date || !date ? r : { ...r, date }))); return; }
  if (Array.isArray(value)) { for (const v of value) walk(v, date, out, depth + 1); return; }
  if (!value || typeof value !== "object") return;
  const entries = Object.entries(value as Record<string, unknown>);
  const own = entries.map(([k, v]) => (DATE_KEYS.has(key(k)) ? dayOf(v) : undefined)).find(Boolean) ?? date;
  const rec: Rec = { fields: new Map() };
  for (const [k, v] of entries) {
    if (typeof v === "number" || (typeof v === "string" && !/^[[{]/.test(v.trim()) && !/\n/.test(v))) put(rec, k, String(v));
    else if (typeof v === "string") walk(v, own, out, depth + 1);
    else walk(v, dayOf(k) ?? own, out, depth + 1);
  }
  const mine = entries.map(([k, v]) => (DATE_KEYS.has(key(k)) ? dayOf(v) : undefined)).find(Boolean);
  const dated = mine ?? (timed(rec) ? undefined : date);
  if (dated) rec.date = dated;
  if (rec.fields.size) out.push(rec);
}

/**
 * COROS's text report as records. A `YYYY-MM-DD` line opens a day; its `Label: value` and `key=value` lines belong to
 * it. When a day's lines are indented, an unindented label after them is an undated summary (`Baseline: 90 ms`).
 * `Note:` lines and sentences are prose.
 */
export function readReport(text: string): { records: Rec[]; prose: string[] } {
  if (/^\s*[[{"]/.test(text)) {
    let json: unknown;
    try { json = JSON.parse(text); } catch { json = undefined; }
    if (typeof json === "string") return readReport(json);
    if (json !== undefined) {
      const out: Rec[] = [];
      walk(json, undefined, out);
      return { records: out, prose: [] };
    }
  }
  const lines = text.split("\n");
  const records: Rec[] = [], prose: string[] = [];
  let current: Rec | null = null;
  let indented = false;
  let fenced = false; // the day opened with `--- 20261020 ---`: only the next such line ends it
  const close = () => { if (current?.fields.size) records.push(current); current = null; indented = false; };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i], trimmed = line.trim();
    if (!trimmed || RULE.test(trimmed)) continue;
    if (RULE.test(lines[i + 1]?.trim() ?? "")) { close(); continue; } // a section title
    const header = /^(?:[A-Za-z][A-Za-z ]*?\bfor\s+|-{2,}\s*)?(\d{4}-\d{2}-\d{2}|\d{8})(?:\s*-{2,}|\s*:\s*(.*)|\s*)$/.exec(trimmed);
    if (header && dayOf(header[1])) {
      close();
      current = { date: dayOf(header[1]), fields: new Map() };
      fenced = trimmed.startsWith("--");
      const rest = (header[2] ?? "").trim();
      // `2026-10-20: 52 bpm` is the day's one value; `2026-10-20: No data` is a day without any.
      if (/^-?\d[\d,.]*\s*[A-Za-z%/]*(?:\s*\(.*\))?$/.test(rest)) put(current, "value", rest);
      continue;
    }
    if (/^[A-Za-z_]\w*\s*=[^,]*(?:,\s*[A-Za-z_]\w*\s*=[^,]*)*$/.test(trimmed)) {
      const rec: Rec = { fields: new Map() };
      for (const pair of trimmed.split(/,\s*/)) {
        const at = pair.indexOf("=");
        put(rec, pair.slice(0, at), pair.slice(at + 1));
      }
      const own = [...rec.fields].map(([k, v]) => (DATE_KEYS.has(k) ? dayOf(v[0]) : undefined)).find(Boolean);
      // A timed sample is one reading, not the day's figure: it keeps only a date of its own.
      const date = own ?? (timed(rec) ? undefined : current?.date);
      if (date) rec.date = date;
      records.push(rec);
      continue;
    }
    // `Steps: 7,607 | Calories: 554 kcal | Exercise: 31 min`: several on one line.
    const pairs = trimmed.split(/\s+\|\s+/).map((piece) => /^([A-Za-z][^:=]{0,60}?):\s+(.+)$/.exec(piece));
    const labelled = pairs.find((pair) => pair !== null);
    if (labelled) {
      const k = key(labelled[1]);
      if (k === "note" || k === "notes") { prose.push(trimmed); continue; }
      if (k === "queryrange" || k === "today" || / list$/i.test(labelled[1])) continue;
      const isIndented = /^\s/.test(line);
      if (current?.date && current.fields.size && indented && !isIndented && !fenced) close();
      if (current?.date && isIndented) indented = true;
      current ??= { fields: new Map() };
      for (const pair of pairs) if (pair) put(current, pair[1], pair[2]);
      continue;
    }
    prose.push(trimmed);
  }
  close();
  return { records, prose };
}

// MARK: Values

/** A plain number at the start of the value (`83 ms — Normal`, `8,512`), or undefined. */
export function num(raw: string | undefined): number | undefined {
  if (raw === undefined) return undefined;
  const m = /^\s*(-?\d+(?:\.\d+)?)(?![\d:])/.exec(raw.replace(/(\d),(?=\d{3}\b)/g, "$1"));
  if (!m) return undefined;
  const n = Number(m[1]);
  return Number.isFinite(n) ? n : undefined;
}

/** Minutes from `5h 56min`, `56 min`, `1h`, `7:32`, or undefined. */
export function minutes(raw: string | undefined): number | undefined {
  if (raw === undefined) return undefined;
  const s = raw.trim().replace(/\s*\(.*\)\s*$/, "");
  const clock = /^(\d{1,2}):(\d{2})$/.exec(s);
  if (clock) return Number(clock[1]) * 60 + Number(clock[2]);
  const m = /^(?:(\d+(?:\.\d+)?)\s*h(?:ours?|rs?)?)?\s*(?:(\d+(?:\.\d+)?)\s*m(?:in(?:ute)?s?)?)?$/i.exec(s);
  if (!m || (m[1] === undefined && m[2] === undefined)) return undefined;
  return Number(m[1] ?? 0) * 60 + Number(m[2] ?? 0);
}

const positive = (n: number | undefined, max = Infinity) => (n !== undefined && n > 0 && n <= max ? n : undefined);

/** A moment on this computer's calendar from `2026-10-20 00:57`, `2026-07-20 10:58:00 PM` or a bare `00:57` on `day`. */
function moment(raw: string, day: string, before?: Date): Date | undefined {
  const m = /^(?:(\d{4}-\d{2}-\d{2})[ T])?(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?$/i.exec(raw.trim());
  if (!m) return undefined;
  let hour = Number(m[2]);
  if (m[5]) { if (hour < 1 || hour > 12) return undefined; hour = (hour % 12) + (/pm/i.test(m[5]) ? 12 : 0); }
  if (hour > 23 || Number(m[3]) > 59) return undefined;
  const on = dayOf(m[1] ?? day);
  if (!on) return undefined;
  const [y, mo, d] = on.split("-").map(Number);
  const at = new Date(y, mo - 1, d, hour, Number(m[3]), Number(m[4] ?? 0));
  // A bare start time later than the wake time was the evening before.
  if (!m[1] && before && at >= before) at.setDate(at.getDate() - 1);
  return at;
}

/** A sleep window `start - end` (or `start to end`) ending on `day`; undefined unless it runs forward, under a day. */
export function sleepWindow(raw: string | undefined, day: string): { start: Date; end: Date } | undefined {
  if (!raw) return undefined;
  const parts = raw.split(/\s+(?:-|–|—|to)\s+|(?<=\d)\s*[–—]\s*(?=\d)/);
  if (parts.length !== 2) return undefined;
  const end = moment(parts[1], day);
  const start = end && moment(parts[0], day, end);
  if (!start || !end || end <= start || end.getTime() - start.getTime() > 86_400_000) return undefined;
  return { start, end };
}

const first = (rec: Rec, ...names: string[]): string | undefined => {
  for (const n of names) { const v = rec.fields.get(n)?.[0]; if (v !== undefined) return v; }
  return undefined;
};

// MARK: Each kind

/** `deep`, `light` or `rem`: a share of the time in bed (`14%`), or a duration. */
function stage(rec: Rec, names: string[], inBed: number | undefined): number | undefined {
  const raw = first(rec, ...names);
  if (raw === undefined) return undefined;
  if (/%\s*$/.test(raw)) {
    const share = num(raw);
    return share !== undefined && share >= 0 && share <= 100 && inBed ? Math.round((share * inBed) / 100) : undefined;
  }
  return minutes(raw);
}

function night(rec: Rec, day: string): NativeSleepNight | undefined {
  const score = positive(num(first(rec, "sleepscore", "score")), 100);
  // The main sleep only: "Daily Sleep" counts naps in.
  const asleep = positive(minutes(first(rec, "mainsleepasleep", "mainsleep", "totalsleep", "sleepduration", "asleep")));
  if (score === undefined && asleep === undefined) return undefined; // no main sleep: a placeholder or naps only
  const window = sleepWindow(first(rec, "mainsleepwindow", "sleepwindow"), day);
  const inBed = positive(minutes(first(rec, "mainsleepperiodinclawake", "mainsleepperiod", "timeinbed")))
    ?? (window ? Math.round((window.end.getTime() - window.start.getTime()) / 60_000) : undefined);
  const awake = minutes(first(rec, "awaketime", "awake")) ?? stage(rec, ["awakeratio"], inBed);
  const naps = positive(minutes(first(rec, "napstotalasleep", "napstotal", "naps")));
  const napWindows = rec.fields.get("napwindow") ?? [];
  const nap = naps !== undefined && napWindows.length === 1 ? sleepWindow(napWindows[0], day) : undefined;
  const [y, m, d] = day.split("-").map(Number);
  return compact({
    day: { year: y, month: m, day: d },
    totalMinutes: asleep,
    score,
    deepMinutes: stage(rec, ["deepsleepratio", "deepratio", "deepsleep", "deep"], inBed),
    lightMinutes: stage(rec, ["lightsleepratio", "lightratio", "lightsleep", "light"], inBed),
    remMinutes: stage(rec, ["remratio", "remsleepratio", "remsleep", "rem"], inBed),
    awakeMinutes: awake,
    bedtime: window && refSeconds(window.start),
    wakeTime: window && refSeconds(window.end),
    averageHR: positive(num(first(rec, "averageheartrate", "avgheartrate", "sleepavghr", "avghr")), 250),
    napMinutes: naps,
    naps: nap && naps !== undefined ? [{ start: refSeconds(nap.start), end: refSeconds(nap.end), asleepMinutes: naps }] : undefined,
  } as NativeSleepNight & Record<string, unknown>);
}

type DayPart = Omit<NativeDayVitals, "day">;

const RECOVERY_KEYS = ["recoverypct", "recoverypercent", "recoverypercentage", "recoveryrate", "currentrecovery", "recoveryvalue", "recoverystatus",
  "recovery", "tiredratenew", "tiredrate", "recoveryscore", "percent", "percentage", "value", "score"];
const RECOVERY_LEVEL_KEYS = ["recoverylevel", "recoverystate", "level", "status", "recoverystatus", "state", "evaluation", "recoveryevaluation"];
const FULL_RECOVERY_KEYS = ["fullrecoveryhours", "hourstofullrecovery", "fullrecoverytime", "estimatedfullrecoverytime", "timetofullrecovery",
  "estimatedfullrecovery", "fullrecovery", "fullrecoveryin", "recoveryhours", "remaininghours", "remainingtime", "recoverytime"];

/** COROS's recovery from its answer's first record that has one (CorosKit `TrainingInsightsParser.recovery`). */
function recoveryOf(records: readonly Rec[]): ParsedHealth["status"]["recovery"] {
  for (const rec of records) {
    let percent = RECOVERY_KEYS.map((k) => num(rec.fields.get(k)?.[0])).find((n) => n !== undefined);
    if (percent === undefined) continue;
    if (percent > 0 && percent < 1) percent *= 100;
    if (percent < 0 || percent > 100) continue;
    const level = RECOVERY_LEVEL_KEYS.map((k) => rec.fields.get(k)?.[0]?.trim()).find((v) => !!v && num(v) === undefined && !/^no data$/i.test(v));
    const raw = first(rec, ...FULL_RECOVERY_KEYS);
    const inMinutes = minutes(raw);
    const plain = inMinutes === undefined ? num(raw) : undefined;
    const hours = inMinutes !== undefined ? inMinutes / 60 : plain !== undefined && plain < 200 ? plain : undefined;
    return compact({
      percent: Math.round(percent),
      status: level,
      fullRecoveryHours: hours !== undefined && hours >= 0 && hours <= 500 ? Math.round(hours * 10) / 10 : undefined,
    });
  }
  return undefined;
}

/** `60 - 104 ms` as its two ends, or undefined. */
function rangeOf(raw: string | undefined): [number, number] | undefined {
  const m = raw ? /(\d+(?:\.\d+)?)\s*(?:-|–|—|to|~)\s*(\d+(?:\.\d+)?)/.exec(raw) : null;
  if (!m) return undefined;
  const low = Math.round(Number(m[1])), high = Math.round(Number(m[2]));
  return low >= 1 && high <= 300 && low <= high ? [low, high] : undefined;
}

const inHrv = (n: number | undefined) => (n !== undefined && n >= 1 && n <= 300 ? Math.round(n) : undefined);

/**
 * The latest night's HRV status in one querySleepHrv answer: its average with COROS's baseline and normal range, from
 * that day's lines or an undated summary (CorosKit `TrainingInsightsParser`, "Sleep HRV").
 */
function hrvStatusOf(records: readonly Rec[]): (HealthStatusBody["hrv"] & { date: string }) | undefined {
  const nights = records.flatMap((rec) => {
    const average = rec.date && ISO.test(rec.date) ? dayPart("sleepHrv", rec).hrv : undefined;
    return average !== undefined && average >= 5 && average <= 300 ? [{ rec, date: rec.date!, average }] : [];
  }).sort((a, b) => (a.date < b.date ? -1 : 1));
  const latest = nights[nights.length - 1];
  if (!latest) return undefined;
  const pool = [latest.rec, ...records.filter((r) => !r.date && !timed(r))];
  const pick = (...names: string[]) => pool.map((r) => first(r, ...names)).find((v) => v !== undefined);
  const range = rangeOf(pick("normalrange", "hrvnormalrange", "range", "baselinerange", "normal"));
  const low = range?.[0] ?? inHrv(num(pick("normalrangelow", "rangelow", "normallow", "lowerlimit", "normalmin", "low")));
  const high = range?.[1] ?? inHrv(num(pick("normalrangehigh", "rangehigh", "normalhigh", "upperlimit", "normalmax", "high")));
  const [y, m, d] = latest.date.split("-").map(Number);
  return compact({
    date: latest.date,
    day: { year: y, month: m, day: d },
    average: Math.round(latest.average),
    baseline: inHrv(num(pick("baseline", "hrvbaseline", "sleephrvbase", "sleephrvbaseline", "baselinehrv", "base"))),
    rangeLow: low !== undefined && high !== undefined && low > high ? undefined : low,
    rangeHigh: low !== undefined && high !== undefined && low > high ? undefined : high,
  });
}

function dayPart(kind: Exclude<HealthKind, "sleep" | "recovery">, rec: Rec): DayPart {
  if (kind === "sleepHrv") {
    return { hrv: positive(num(first(rec, "hrvavg", "avgsleephrv", "sleephrvavg", "avghrv", "averagehrv", "nightlyaverage", "dailyaverage", "sleephrv", "hrv", "value")), 400) };
  }
  if (kind === "restingHR") {
    return { restingHR: positive(num(first(rec, "restingheartrate", "restinghr", "rhr", "restingheartratebpm", "value")), 250) };
  }
  if (kind === "avgHR") {
    return { averageHR: positive(num(first(rec, "averageheartrate", "avgheartrate", "avghr", "value")), 250) };
  }
  if (kind === "load") {
    const comment = first(rec, "comment", "loadcomment", "status");
    return {
      acuteLoad: nonNegative(num(first(rec, "shorttermload", "acuteload", "atl"))),
      chronicLoad: nonNegative(num(first(rec, "longtermload", "chronicload", "ctl"))),
      loadRatio: nonNegative(num(first(rec, "loadratio", "ratio"))),
      loadComment: comment && !/^no data$/i.test(comment.trim()) ? comment.trim() : undefined,
    };
  }
  const stress = average(first(rec, "averagestress", "avgstress", "stress"));
  // `Heart Rate: Avg 49 bpm`; a bare `Heart Rate: 61 bpm` is one reading, not the day's.
  const heartRate = first(rec, "heartrate");
  return {
    restingHR: positive(num(first(rec, "testrhr", "restingheartrate", "restinghr", "rhr", "restingheartratebpm")), 250),
    averageHR: positive(average(first(rec, "averageheartrate", "avgheartrate", "dailyavghr") ?? (heartRate && /^\s*avg/i.test(heartRate) ? heartRate : undefined)), 250),
    steps: positive(num(first(rec, "steps", "step", "stepcount", "stepscount", "totalsteps", "dailysteps"))),
    // COROS's daily "Calories" are active kilocalories, matching health.day.calories from the watch and phone.
    calories: positive(num(first(rec, "calories", "activecalories", "activekcal", "caloriesburned", "kcal"))),
    exerciseMinutes: positive(minutes(first(rec, "exercise", "exerciseminutes", "exercisetime"))),
    stress: stress !== undefined && stress > 0 && stress <= 100 ? stress : undefined,
  };
}

/** A night's exact stage minutes and heart rate from the daily answer's sleep summary. */
function nightPart(rec: Rec): Partial<NativeSleepNight> {
  return {
    deepMinutes: minutes(first(rec, "deep")),
    lightMinutes: minutes(first(rec, "light")),
    remMinutes: minutes(first(rec, "rem")),
    awakeMinutes: minutes(first(rec, "awake")),
    averageHR: positive(average(first(rec, "sleephr", "sleepheartrate")), 250),
  };
}

/** The resting heart rate now, from the daily answer's undated header, on the newest day it lists. */
function currentResting(records: readonly Rec[]): { day: string; restingHR: number } | undefined {
  const day = records.flatMap((r) => (r.date && ISO.test(r.date) ? [r.date] : [])).sort().at(-1);
  const bpm = records.filter((r) => !r.date && !timed(r)).map((r) => num(first(r, "restinghrcurrent", "restinghr", "restingheartrate", "rhr"))).find((n) => n !== undefined);
  return day && bpm !== undefined && bpm >= 25 && bpm <= 130 ? { day, restingHR: bpm } : undefined;
}

const nonNegative = (n: number | undefined) => (n !== undefined && n >= 0 ? n : undefined);
/** `Avg 32`, `Avg 59 bpm` or a plain number. */
const average = (raw: string | undefined) => (raw === undefined ? undefined : num(raw.replace(/^\s*avg\.?\s*/i, "")));

const anomaly = (text: string) => /tool call anomal|session context pollution/i.test(text);
const saysEmpty = (prose: readonly string[]) => prose.some((line) => /\bno\b.*\b(?:data|records?|found|available|recorded)\b|\bnot available\b/i.test(line));

/** Every answer of a run, read into bodies by day. Later answers fill what earlier ones left out, never replace it. */
export function parseHealthAnswers(answers: readonly HealthAnswer[]): ParsedHealth {
  const out: ParsedHealth = { nights: {}, days: {}, status: {}, unread: [], refused: false };
  let hrvStatus: ReturnType<typeof hrvStatusOf>;
  let resting: ReturnType<typeof currentResting>;
  let dailyRead = false;
  const exact: Record<string, Partial<NativeSleepNight>> = {};
  const dayBody = (day: string): NativeDayVitals => {
    const [y, m, d] = day.split("-").map(Number);
    return (out.days[day] ??= { day: { year: y, month: m, day: d } });
  };
  const fill = (target: Record<string, unknown>, part: Record<string, unknown>) => {
    for (const [k, v] of Object.entries(part)) if (v !== undefined && target[k] === undefined) target[k] = v;
  };
  for (const { kind, text } of answers) {
    if (anomaly(text)) { out.refused = true; continue; }
    const { records, prose } = readReport(text);
    if (kind === "recovery") {
      const recovery = recoveryOf(records);
      if (recovery) out.status.recovery ??= recovery;
      else if (!saysEmpty(prose) && (records.length > 0 || prose.length > 0)) out.unread.push(kind);
      continue;
    }
    const dated = records.filter((r): r is Rec & { date: string } => r.date !== undefined && ISO.test(r.date));
    if (kind === "sleepHrv") {
      const status = hrvStatusOf(records);
      if (status && (!hrvStatus || status.date > hrvStatus.date)) hrvStatus = status;
    }
    // The newest window's only (they are asked newest first): "current" says nothing about an older week.
    if (kind === "daily" && !dailyRead) { dailyRead = true; resting = currentResting(records); }
    let used = false;
    for (const rec of dated) {
      if (kind === "sleep") {
        const n = night(rec, rec.date);
        if (!n) continue;
        used = true;
        if (!out.nights[rec.date]) out.nights[rec.date] = n; else fill(out.nights[rec.date] as unknown as Record<string, unknown>, n as unknown as Record<string, unknown>);
        fill(dayBody(rec.date) as unknown as Record<string, unknown>, { sleepMinutes: n.totalMinutes, sleepScore: n.score });
      } else {
        if (kind === "daily") {
          const sleep = compact(nightPart(rec) as Record<string, unknown>);
          if (Object.keys(sleep).length) exact[rec.date] ??= sleep as Partial<NativeSleepNight>;
        }
        const part = compact(dayPart(kind, rec) as Record<string, unknown>);
        if (!Object.keys(part).length) continue;
        used = true;
        fill(dayBody(rec.date) as unknown as Record<string, unknown>, part);
      }
    }
    // Something, but no day in it and no "no data" either: a form this version doesn't know. (Days whose values were
    // all unmeasured are an empty answer.)
    if (!used && !dated.length && !saysEmpty(prose) && (records.length > 0 || prose.length > 0)) out.unread.push(kind);
  }
  // After every answer, so a day's own figure stands.
  if (resting) fill(dayBody(resting.day) as unknown as Record<string, unknown>, { restingHR: resting.restingHR });
  // The daily answer's stage minutes are exact; the overview's come from rounded shares. Only for nights the overview has.
  for (const [day, part] of Object.entries(exact)) {
    const n = out.nights[day] as unknown as Record<string, unknown> | undefined;
    if (!n) continue;
    for (const [k, v] of Object.entries(part)) if (v !== undefined) n[k] = v;
  }
  for (const [day, body] of Object.entries(out.days)) if (Object.keys(body).length === 1) delete out.days[day];
  if (hrvStatus) out.status.hrv = compact({ day: hrvStatus.day, average: hrvStatus.average, baseline: hrvStatus.baseline, rangeLow: hrvStatus.rangeLow, rangeHigh: hrvStatus.rangeHigh });
  return out;
}

// MARK: Asking

export interface ToolSchema { name: string; inputSchema?: { properties?: unknown; required?: unknown } }

export class UnsupportedTool extends Error { override name = "UnsupportedTool"; }

const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** Whether the tool takes a date range (then it is asked one window at a time), or only "the last n days". */
export function takesRange(tool: ToolSchema): boolean {
  const props = tool.inputSchema?.properties;
  return !!props && typeof props === "object" && Object.keys(props).some((k) => /^(start|begin|from|end|to)(date|day)$/.test(key(k)));
}

/**
 * Arguments for `from`…`to` (whole days on this computer's calendar), only with the properties the tool lists. A
 * required one this app can't fill throws (no guessing), as does a listed choice that no longer fits.
 */
export function healthArgs(tool: ToolSchema, from: Date, to: Date, timeZone: string): Record<string, unknown> {
  const props = tool.inputSchema?.properties && typeof tool.inputSchema.properties === "object" ? tool.inputSchema.properties as Record<string, unknown> : {};
  const required = Array.isArray(tool.inputSchema?.required) ? tool.inputSchema.required.filter((r): r is string => typeof r === "string") : [];
  const days = Math.round((new Date(to.getFullYear(), to.getMonth(), to.getDate()).getTime() - new Date(from.getFullYear(), from.getMonth(), from.getDate()).getTime()) / 86_400_000) + 1;
  const ranged = takesRange(tool);
  const args: Record<string, unknown> = {};
  for (const [name, spec] of Object.entries(props)) {
    const schema = (spec && typeof spec === "object" ? spec : {}) as { type?: unknown; enum?: unknown; description?: unknown; pattern?: unknown; default?: unknown };
    const k = key(name);
    let value: unknown;
    if (DAYS_KEYS.includes(k)) value = ranged ? undefined : days;
    else if (/^(start|begin|from|end|to)(date|day)$/.test(k)) {
      const day = ymd(/^(end|to)/.test(k) ? to : from);
      const compactDay = k.endsWith("day") || /yyyymmdd|8.digit/i.test(`${String(schema.description ?? "")} ${String(schema.pattern ?? "")}`);
      value = schema.type === "integer" || schema.type === "number" ? Number(day.replaceAll("-", "")) : compactDay ? day.replaceAll("-", "") : day;
    } else if (k === "timezone" || k === "tz") value = timeZone;
    else if (required.includes(name) && "default" in schema) value = schema.default;
    if (value === undefined) continue;
    if (schema.type === "string" && typeof value === "number") value = String(value);
    if (Array.isArray(schema.enum) && !schema.enum.includes(value)) throw new UnsupportedTool(`${tool.name}: ${name} no longer takes ${String(value)}`);
    args[name] = value;
  }
  const missing = required.filter((r) => !(r in args));
  if (missing.length) throw new UnsupportedTool(`${tool.name} wants ${missing.join(", ")}`);
  return args;
}

const DAILY_DAYS = 28;
/** COROS answers 31 days of training load at most, a week by default. */
const LOAD_DAYS = 31;
const DAYS_KEYS = ["days", "recentdays", "lastdays", "lastndays"];

/** What to ask a tool for one kind: `long` in one call where COROS allows it, else (or refused) `weeks`, newest first. */
export interface HealthRequests { long?: Record<string, unknown>; weeks: Record<string, unknown>[] }

/** The calls for `kind` on `today`. Throws `UnsupportedTool` when the tool can't be asked at all. */
export function healthRequests(kind: HealthKind, tool: ToolSchema, today: Date, weeks: number, timeZone: string): HealthRequests {
  const props = tool.inputSchema?.properties && typeof tool.inputSchema.properties === "object" ? tool.inputSchema.properties as Record<string, unknown> : undefined;
  const back = (days: number) => new Date(today.getFullYear(), today.getMonth(), today.getDate() - days);
  if (tool.name === "queryEvoLab") {
    // No dates: the load refuses them, and with them recovery answers its history rather than now.
    const section = kind === "recovery" ? "recovery" : "trainingLoad";
    const choices = (props?.section as { enum?: unknown } | undefined)?.enum;
    if (Array.isArray(choices) && !choices.includes(section)) throw new UnsupportedTool(`${tool.name}: section no longer takes ${section}`);
    return { ...(kind === "load" ? { long: { section, days: LOAD_DAYS } } : {}), weeks: [{ section }] };
  }
  const windows = kind !== "recovery" && takesRange(tool) ? weeks : 1;
  const asked = Array.from({ length: windows }, (_, week) => healthArgs(tool, back(week * 7 + 6), back(week * 7), timeZone));
  if (kind !== "daily") return { weeks: asked };
  // Every run asks for the month: days missed while COROS's tools changed, or while the app was closed, fill in.
  const days = Object.keys(props ?? {}).find((k) => DAYS_KEYS.includes(key(k)));
  try {
    const schema = days ? { ...tool, inputSchema: { properties: { [days]: props![days] } } } : tool;
    const long = healthArgs(schema, back(DAILY_DAYS - 1), today, timeZone);
    return Object.keys(long).length ? { long, weeks: asked } : { weeks: asked };
  } catch (e) {
    if (e instanceof UnsupportedTool) return { weeks: asked };
    throw e;
  }
}

/** Whether COROS turned a longer window down: an error, or an answer naming no day at all. */
export const refusedWindow = (answer: { text: string; isError: boolean }): boolean => answer.isError || !/\d{4}-?\d{2}-?\d{2}/.test(answer.text);
