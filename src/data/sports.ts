import { fromCoros, fromSample, fromSynced, type Loaded } from "./core";
import { hubCalendar, hubSession } from "./hub";
import { sampleSportActivities, sampleSports, sampleSportsNow } from "./sample/sports";
import { put, syncView, type SyncView } from "./sync";
import { canonical } from "./sync/canonical";
import { bestsFromViewAsync, mergeBests, trimmedBests } from "./sync/bests";
import { actFromNative, plannedFromHub, sportsFromItems, type PlannedWorkout } from "./sync/sports";
import { trainingOfAsync } from "./sync/trainingLocal";
import { refToDate, type NativeActivity, type TrainingSnapshotBody, type ViewTrainingBody } from "./sync/native";
import { detectSports, type Family, type SportAct } from "@/lib/sports";
import { dayKey } from "@/lib/format";

/** How a reading reads: mint for good, gold for something to look at, grey otherwise. */
export type Tone = "good" | "attention" | "neutral";
export interface Chip { tone: Tone; text: string }
export interface Figure { value: string; label: string }

/** The colour a sport or a reading is drawn in (`data-hue` in sports.css). */
export type Hue = "run" | "ride" | "swim" | "strength" | "gold" | "lime" | "rose" | "coral" | "violet" | "slate";

/** One of the four tiles under the hero. `href` is the section it jumps to. */
export interface Tile { label: string; chip: Chip | null; value: string; unit: string; spark: number[] | null; hue: Hue; text: string; href: string }

/** One bar: its value label, its one or two axis labels, and a planned amount drawn as a dashed outline on top. */
export interface Bar { value: number; top: string; label: string; sub?: string; planned?: number; now?: boolean; over?: boolean }
export interface BarChart { bars: Bar[]; /** A dashed line across the chart, with its legend text. */ line: { value: number; text: string } | null; planned: boolean; label: string }

/** A line with a soft area. `labels` are the right-hand scale (top, middle, bottom) and `dates` the first, middle and last. */
export interface LineChart { values: number[]; marks: string[]; dates: string[]; label: string; /** Lower values are drawn higher (a time getting faster). */ flip?: boolean }

/** A section's head: the phone's section name, its chip, how it is read, and its headline. */
export interface Reading { chip: Chip | null; headline: string; sub: string | null }

/** A section with nothing to show, and why: the phone's own "needs" line, or "Nothing from your phone yet". */
export interface Missing { missing: string }
export const isMissing = (v: unknown): v is Missing => typeof v === "object" && v !== null && "missing" in v;

export interface SplitShare { name: string; percent: number; detail: string; hue: Hue }

/* ───────────── Hub ───────────── */

export interface HubRing { family: Family; name: string; percent: number | null; value: string; of: string | null; href: string; label: string }
export interface Standout { family: Family; title: string; detail: string; chip: Chip; href: string }
export interface HubCard { family: Family; name: string; headline: string; spark: number[] | null; figures: Figure[]; href: string }
export interface HoursWeek { /** The week's Monday, YYYY-MM-DD. */ start: string; label: string; sub?: string; total: number; parts: { family: Family; hours: number }[]; planned: number; now: boolean }

export interface SportsHub {
  day: string;
  range: string;
  headline: string;
  text: string | null;
  figures: Figure[];
  rings: HubRing[];
  standouts: Standout[];
  hours: { weeks: HoursWeek[]; total: string; label: string; families: Family[]; planned: boolean };
  cards: HubCard[];
  also: { name: string; sessions: string; time: string; last: string }[];
}

/* ───────────── Running ───────────── */

export interface RunPage {
  hero: { ring: { percent: number; label: string } | null; chip: string; headline: string; text: string | null; figures: Figure[]; chart: BarChart; chartTitle: string };
  tiles: Tile[];
  much: Reading & {
    weeks: BarChart;
    days: BarChart;
    long: { limit: string; last: string; lastOver: boolean; longest: string; runs: BarChart } | null;
  };
  coach: { headline: string; next: { title: string; chips: string[] } | null; facts: Figure[] };
  hard: (Reading & { split: SplitShare[]; weeks: { label: string; runs: { kind: string; day: number }[]; today: number | null }[] }) | Missing;
  /** `trend` is the focus race's prediction over six weeks and each `change` the move in them, from the figures kept here day by day (`training.snapshot`). */
  engine: (Reading & { trend: LineChart | null; predictions: { name: string; time: string; change: string | null; focus: boolean }[]; vo2: string | null; vo2Change: string | null; marks: Figure[]; bests: { name: string; value: string; date: string; fresh: boolean }[] }) | Missing;
  durability: (Reading & { points: { top: string; label: string; percent: number; held: boolean }[]; label: string }) | Missing;
  efficiency: (Reading & { chart: LineChart }) | Missing;
}

/* ───────────── Riding ───────────── */

export interface PowerTile { name: string; watts: string; perKg: string | null; note: string; best: boolean }

export interface RidePage {
  hero: {
    chip: string; headline: string; text: string | null; figures: Figure[];
    curve: { recent: (number | null)[]; best: number[]; marks: number[]; tiles: PowerTile[]; label: string } | Missing;
  };
  tiles: Tile[];
  much: Reading & { weeks: BarChart; figures: Figure[] };
  /** `biggest` is the highest climb found in the last 4 weeks' recordings; null when none has one. */
  climb: (Reading & { weeks: BarChart; biggest: { title: string; detail: string; tag: string | null; rate: string | null } | null }) | Missing;
  zones: (Reading & { rows: { zone: string; name: string; range: string; percent: number; text: string; hue: Hue }[] }) | Missing;
  ftp: (Reading & { trend: LineChart | null; figures: Figure[] }) | Missing;
  vo2: (Reading & { figures: Figure[] }) | Missing;
  balance: (Reading & { split: SplitShare[]; note: string }) | Missing;
  perBeat: (Reading & { chart: LineChart | null }) | Missing;
  records: { name: string; value: string; date: string }[];
}

/* ───────────── Swimming ───────────── */

export interface SwimPage {
  hero: { chip: string; headline: string; text: string | null; figures: Figure[]; lanes: { label: string; value: string; share: number; now: boolean }[]; lanesLabel: string };
  tiles: Tile[];
  /** `trend` is critical swim speed as the bests stood at the end of each of the last six weeks. */
  css: (Reading & { bands: { name: string; text: string; hue: Hue }[]; trend: LineChart | null }) | Missing;
  /** Each swim's average pace per 100 m, rests included: all the activity list can say. */
  pace: (Reading & { chart: LineChart | null }) | Missing;
  /** SWOLF and the stroke mix read each length of the pool, which only a swim read from the watch's own file carries. */
  swolf: (Reading & { compare: Figure[]; chart: LineChart | null; stats: Figure[] }) | Missing;
  strokes: (Reading & { rows: SplitShare[] }) | Missing;
  records: (Reading & { rows: { name: string; value: string; date: string; fresh: boolean }[] }) | Missing;
}

/* ───────────── Walking, Hiking, Skiing, Climbing ───────────── */

/** One recent session: its name, kind and day, and the figures the activity list has for it. */
export interface RecentSession { id: string; name: string; kind: string; date: string; figures: string[] }

/**
 * The page of a sport the activity list alone can read: walking, hiking, skiing and snowboarding, climbing.
 * Only what each activity carries (time, distance, climb, heart rate), nothing made up.
 */
export interface SportPage {
  family: Family;
  hero: { chip: string; headline: string; text: string | null; figures: Figure[]; chart: BarChart };
  /** The last four weeks against the four before, with the split by kind when there is more than one. */
  month: Reading & { figures: Figure[]; kinds: SplitShare[] | null };
  /** Metres climbed a week. Null for a sport with no climb in its list (climbing's height is the wall's). */
  climb: (Reading & { weeks: BarChart }) | Missing | null;
  recent: RecentSession[];
  records: { name: string; value: string; date: string }[];
}

export interface Sports {
  /** The person's sports, most time first, worked out from the last 90 days. Empty when nothing is known: everything shows. */
  families: Family[];
  hub: SportsHub;
  run: RunPage | null;
  ride: RidePage | null;
  swim: SwimPage | null;
  walk: SportPage | null;
  hike: SportPage | null;
  snow: SportPage | null;
  climb: SportPage | null;
}

/** What Training Hub has planned for the rest of this week, when it is connected. A failure there leaves the plan out. */
async function plannedThisWeek(now: Date): Promise<{ planned: PlannedWorkout[]; hub: boolean }> {
  try {
    const signal = AbortSignal.timeout(5000);
    const session = await hubSession(false, signal);
    if (session.state !== "signedIn") return { planned: [], hub: false };
    const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7));
    const sunday = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + 6);
    return { planned: plannedFromHub((await hubCalendar(dayKey(monday), dayKey(sunday), signal)).data), hub: true };
  } catch {
    return { planned: [], hub: false };
  }
}

/**
 * COROS's VO2 max and race predictions as kept day by day, for the Running page's six weeks. COROS sends only today's,
 * so each time they differ from the last kept they are kept under today (`training.snapshot`): the history starts the
 * day this first runs and is never filled in backwards.
 */
function trainingSnapshots(view: SyncView, now: Date): { day: string; body: TrainingSnapshotBody }[] {
  const kept = view.all("training.snapshot").map((i) => ({ day: i.id, body: i.body })).sort((a, b) => (a.day < b.day ? -1 : 1));
  const phone = view.get("view.training", "me");
  const vo2max = typeof phone?.vo2max === "number" && phone.vo2max > 0 ? phone.vo2max : undefined;
  const predictions = (phone?.predictions ?? []).filter((p) => p != null && p.seconds > 0 && p.meters > 0).map((p) => ({ name: p.name, meters: p.meters, seconds: p.seconds }));
  if (vo2max == null && !predictions.length) return kept;
  const body: TrainingSnapshotBody = { ...(vo2max != null ? { vo2max } : {}), ...(predictions.length ? { predictions } : {}) };
  const last = kept[kept.length - 1];
  // The store keeps keys sorted: compared as it keeps them, or every load would save the same snapshot again.
  if (last && canonical(last.body) === canonical(body)) return kept;
  const today = dayKey(now);
  try { put("training.snapshot", today, body); } catch { return kept; }
  return [...kept.filter((k) => k.day !== today), { day: today, body }];
}

/** The personal bests as they stood at the end of each of the last six weeks, the last of them now's. */
async function bestsOverSixWeeks(view: SyncView, training: ViewTrainingBody | undefined, now: Date): Promise<{ at: Date; bests: ViewTrainingBody["bests"] }[]> {
  const phone = view.get("view.training", "me")?.bests, trimmed = trimmedBests(view.all("activity"));
  const out: { at: Date; bests: ViewTrainingBody["bests"] }[] = [];
  for (let back = 5; back >= 1; back--) {
    const at = new Date(now.getTime() - back * 7 * 86_400_000);
    // A best the phone sent with no date can't be placed, so it counts from the start.
    out.push({ at, bests: mergeBests(phone?.filter((b) => b.at == null || refToDate(b.at).getTime() <= at.getTime()), await bestsFromViewAsync(view, at), trimmed) });
  }
  return [...out, { at: now, bests: training?.bests }];
}

/**
 * The Sports hub and each sport's page, worked out in the browser from what the phone synced
 * (activities, recordings, the training view) and, when Training Hub is connected, this week's planned workouts.
 */
export async function loadSports(): Promise<Loaded<Sports>> {
  const view = await syncView();
  if (!view) return fromSample(sampleSports());
  const now = new Date();
  const calendar = plannedThisWeek(now);
  const training = await trainingOfAsync(view, now);
  const local = {
    activities: view.all("activity").map((i) => i.body),
    details: view.all("activity.detail").map((i) => ({ id: i.id, body: i.body })),
    training, snapshots: trainingSnapshots(view, now), bestsHistory: await bestsOverSixWeeks(view, training, now),
    strength: view.get("view.strength", "me"),
    body: view.get("view.body", "me"),
    gym: view.all("gym.workout").map((i) => i.body),
  };
  const result = fromSynced(sportsFromItems({ ...local, planned: [] }, now));
  result.refresh = calendar.then(({ hub, planned }) =>
    hub && planned.length ? fromCoros(sportsFromItems({ ...local, planned }, now)) : null);
  return result;
}

/** Only the person's sports, most time first, for what lists them outside the Sports pages (the Go to palette). */
export async function loadSportFamilies(): Promise<Family[]> {
  const view = await syncView();
  const now = view ? new Date() : sampleSportsNow();
  const activities: NativeActivity[] = view ? view.all("activity").map((i) => i.body) : sampleSportActivities();
  return detectSports(activities.map(actFromNative).filter((a): a is SportAct => a != null && a.at.getTime() <= now.getTime()), now);
}

/** What a Coach question opens: the Coach page with the question in its message box. */
export const coachHref = (question: string): string => `/coach?ask=${encodeURIComponent(question)}`;
