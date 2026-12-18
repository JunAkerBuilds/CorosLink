import { fromSample, fromSynced, NotWiredError, type Loaded } from "@/data/core";
import { preferredNote, readNote, WORKOUT_FACTS_VERSION } from "@/lib/ai/workoutNote";
import { createStore } from "@/data/local/store";
import { language, t } from "@/lib/i18n";
import { imperial } from "@/lib/units";
import { addMinutes, weatherFrom, weatherUrl } from "@/lib/openMeteo";
import { SAMPLE_ACTIVITIES, sampleActivityDetail } from "@/data/sample/activities";
import { syncView, type SyncView } from "@/data/sync";
import { syncNow } from "@/data/sync/engine";
import { hubRenameActivity, hubSaveFeeling, hubSession } from "@/data/hub";
import { put, remove } from "@/data/sync/engine";
import { trainingOfAsync } from "@/data/sync/trainingLocal";
import {
  activitiesFromItems, activityFromNative, detailFromBody, exerciseNames, gymWorkoutFromWatch, gymMatcher, strengthFromGym, strengthFromWatch,
} from "@/data/sync/activities";
import { setsEffort } from "@/lib/activityDetail";
import { workoutDetail } from "@/data/sync/strength";
import type { GymWorkoutDetail } from "@/data/strength";
import { correctionFor, watchOrder } from "@/data/sync/strengthCorrections";

/** The sport families the table filters by. "Run" holds every run on foot; walks and hikes have their own; "Other" everything without a family. */
export type Sport = "Run" | "Walk" | "Hike" | "Ride" | "Strength" | "Swim" | "Other";
export const SPORTS: readonly Sport[] = ["Run", "Walk", "Hike", "Ride", "Strength", "Swim", "Other"];

/** One row of the activities table. Durations are seconds with hundredths kept. */
export interface Activity {
  /** Preserved from the native sport before grouping by family. */
  supportsElevation?: boolean;
  id: string;
  /** Local start time, `YYYY-MM-DDTHH:MM`. */
  start: string;
  name: string;
  sport: Sport;
  /** The exact sport when it says more than the family: "Trail run", "Hike", "Pool swim". */
  sportName?: string;
  distanceM: number | null;
  durationS: number;
  avgHr: number | null;
  maxHr: number | null;
  elevationGainM: number | null;
  /** Steps per minute for runs, crank turns per minute for rides. */
  cadence: number | null;
  load: number | null;
  calories?: number | null;
  /** Average power in watts, when the watch or a meter measured it. */
  avgPowerW?: number | null;
}

export interface Lap {
  n: number;
  distanceM: number | null;
  durationS: number;
  avgHr: number | null;
  maxHr: number | null;
  cadence: number | null;
  elevationM: number | null;
  /** The name a workout step or a manual lap carries, such as "Warm up". */
  name?: string;
  /** Recorded per lap by some watches; the page fills what it can from the recording otherwise. */
  powerW?: number | null;
  maxPowerW?: number | null;
  strideM?: number | null;
  groundContactMs?: number | null;
  verticalOscCm?: number | null;
  ascentM?: number | null;
  descentM?: number | null;
}

/**
 * Per-sample recordings, all the same length as `x`.
 * `x` is metres from the start (`axis: "distance"`) or seconds from the start (`axis: "time"`).
 * `pace` is seconds per km for runs, seconds per 100 m for swims and km/h for rides.
 */
export interface Streams {
  axis: "distance" | "time";
  x: number[];
  pace: number[] | null;
  hr: number[] | null;
  elevation: number[] | null;
  cadence: number[] | null;
  /** Metres from the start at each sample of a recording drawn over time, when it is known. */
  distance?: number[] | null;
  /** Watts. */
  power?: number[] | null;
  /** Running dynamics: ground contact (ms), vertical oscillation (cm), stride length (m). */
  groundContact?: number[] | null;
  verticalOsc?: number[] | null;
  stride?: number[] | null;
}

/** The value range each chart is drawn over, as [low, high]. */
export interface ChartScales {
  pace: [number, number] | null;
  hr: [number, number] | null;
  elevation: [number, number] | null;
}

/** A point of the route drawing in its 760 × 420 box, with the metres covered on reaching it. */
export interface RoutePoint {
  x: number;
  y: number;
  d: number;
  /** Where the point is on Earth. Only a recorded route has these; the sample sketch does not. */
  lat?: number;
  lon?: number;
}

/** A route point that can be placed on a real map. */
export type PlacedPoint = RoutePoint & { lat: number; lon: number };

export interface ZoneTime {
  zone: number;
  /** Lowest and highest heart rate of the zone; null where it is open-ended. */
  fromBpm: number | null;
  toBpm: number | null;
  seconds: number;
}

/** The athlete's own marks the page measures an activity against. Each is missing until the phone has worked it out. */
export interface Thresholds {
  /** Threshold heart rate, bpm. */
  hr?: number;
  maxHr?: number;
  /** Threshold pace, seconds per km. */
  paceSPerKm?: number;
  /** Functional threshold power, watts. */
  ftp?: number;
  weightKg?: number;
}

/** Where the activity sits in its Monday-to-Sunday week. */
export interface WeekShare {
  /** 1 for the week's first workout. */
  index: number;
  count: number;
  /** 0 to 1; null when the week has no time or no load to share. */
  time: number | null;
  load: number | null;
}

export interface RecordRow { what: string; rank: string; value: string; pace?: string; best?: boolean }

export type Stroke = "Freestyle" | "Breaststroke" | "Backstroke" | "Butterfly" | "Medley" | "Drill";

/** One length of the pool. `restAfterS` is the time spent at the wall before the next one. */
export interface SwimLength { stroke: Stroke; seconds: number; strokes: number | null; restAfterS: number }

export interface SwimData { poolM: number; lengths: SwimLength[] }

export interface StrengthSet {
  /** Kilograms on the bar, or added to bodyweight for a bodyweight exercise. Null when no load was logged. */
  weightKg: number | null;
  reps: number | null;
  /** Seconds under load, when timed. */
  seconds: number | null;
  /** Seconds from the start of the activity to the end of the set, when known. */
  endS: number | null;
  warmUp?: boolean;
}

/** `superset`: the plan's superset the exercise was done in, from 1; the exercises of one sit together. */
export interface StrengthExercise { name: string; bodyweight?: boolean; superset?: number; sets: StrengthSet[] }

export interface MuscleWork {
  name: string;
  /** Effective sets this session. */
  sets: number;
  /** The muscle group, as gymMuscles.json and the 3D figure name it ("upperBack"); `name` is its title. */
  key?: string;
}

export interface StrengthSession {
  exercises: StrengthExercise[];
  /** Per-muscle work, when the exercises are known well enough to say. */
  muscles?: MuscleWork[];
  /** A turntable strip drawn for exactly this session's muscles. */
  figure?: { light: string; dark: string; label: string };
}

export interface Weather {
  tempC: number; feelsC?: number; humidityPct?: number; dewPointC?: number;
  windKmh?: number; windFrom?: string; gustKmh?: number; finishTempC?: number; sky?: string; note?: string;
  /** What kind of sky `sky` names, for its icon. */
  skyKind?: SkyKind;
  /** Where the reading is from, as a caption. */
  source?: string;
}

export type SkyKind = "clear" | "cloud" | "fog" | "rain" | "snow" | "storm";

/** Things only some sources hold. Every one is left out when the source has nothing, and its card is not drawn. */
export interface ActivityExtras {
  device?: string;
  /** Wall-clock seconds from start to finish, stops included. */
  elapsedS?: number;
  /** Lowest and highest reading of the watch's own thermometer, °C. */
  watchTempC?: [number, number];
  summary?: string;
  summaryOutdated?: boolean;
  weather?: Weather;
  journal?: { felt?: number; tags?: string[]; note?: string; /** COROS has the same. */ coros?: boolean };
  gear?: { name: string; note?: string };
  records?: RecordRow[];
  relativeEffort?: { score: number; harderThanPct: number | null; basis: string };
  swim?: SwimData;
  strength?: StrengthSession;
  /**
   * A strength workout as the Strength screen tells it: the gym log's workout, or the one the watch's sets make, with
   * each exercise's best and its last time, and when each set ended.
   */
  workout?: GymWorkoutDetail;
}

export interface ActivityDetail {
  activity: Activity;
  laps: Lap[];
  /** The same activity cut by workout step, when it followed a structured workout. */
  steps: Lap[] | null;
  /** Null until the recording has been read: then there are no charts to draw. */
  streams: Streams | null;
  scales: ChartScales | null;
  route: RoutePoint[] | null;
  zones: ZoneTime[];
  /** The heart-rate zones set on the watch, with no time in them: the page sorts the recording into these when it has them. */
  watchZones?: ZoneTime[];
  /** Spoken descriptions of the drawings, when someone wrote them. */
  labels?: { route?: string; pace?: string; hr?: string; elevation?: string };
  /**
   * Set when the sets the watch logged can be corrected here: a strength workout with the watch's sets and no gym log
   * for it. `corrected` when the athlete's correction is on them.
   */
  editSets?: { corrected: boolean };
  thresholds?: Thresholds;
  week?: WeekShare;
  extras?: ActivityExtras;
}

/** An activity whose recording is there to chart. */
export type RecordedDetail = ActivityDetail & { streams: Streams; scales: ChartScales };

export async function listActivities(): Promise<Loaded<Activity[]>> {
  const view = await syncView();
  if (!view) return fromSample(SAMPLE_ACTIVITIES);
  return fromSynced(activitiesFromItems(view.all("activity")));
}

/** One activity with laps, streams, route and zones. `data` is null when no activity has this id. */
export async function getActivity(id: string): Promise<Loaded<ActivityDetail | null>> {
  const view = await syncView();
  if (!view) return fromSample(sampleActivityDetail(id));
  const detail = await syncedDetail(view, id, true);
  const result = fromSynced(detail);
  if (detail && !detail.extras?.weather) {
    result.refresh = weatherFor(detail).then((weather) =>
      weather ? fromSynced({ ...detail, extras: { ...detail.extras, weather } }) : null);
  }
  return result;
}

/**
 * An activity from the store, as its page shows it. `page` also asks for its note when there is none yet and reads the
 * weather when none is kept; without it (Compare) only what is already on this computer is used.
 */
export async function syncedDetail(view: SyncView, id: string, page: boolean): Promise<ActivityDetail | null> {
  const body = view.get("activity", id);
  const activity = body ? activityFromNative(id, body) : null;
  if (!body || !activity) return null;
  const phone = body.sport === "strength" ? view.all("gym.workout").map((w) => w.body) : [];
  const match = gymMatcher(phone), gym = match(body);
  const recording = view.get("activity.detail", id);
  const correction = view.get("strength.correction", id);
  const names = exerciseNames(view);
  // A strength workout's effort ranks among the others' efforts from their sets.
  let setScores: Map<string, number> | undefined;
  if (body.sport === "strength") {
    setScores = new Map();
    for (const x of view.all("activity")) {
      if (x.body.sport !== "strength" || x.body.start == null) continue;
      const logged = match(x.body);
      const session = logged ? strengthFromGym(logged, x.body.start, names) : strengthFromWatch(view.get("activity.detail", x.id)?.sets, view.get("strength.correction", x.id), names);
      const score = setsEffort(session?.exercises);
      if (score != null) setScores.set(x.id, score);
    }
  }
  const detail = detailFromBody(activity, recording, {
    all: activitiesFromItems(view.all("activity")),
    training: await trainingOfAsync(view),
    gym: gym && body.start != null ? { workout: gym, start: body.start, names } : undefined,
    correction, names, setScores,
  });
  if (body.sport === "strength" && !gym && watchOrder(recording?.sets).length > 0) detail.editSets = { corrected: correctionFor(recording?.sets, correction) != null };
  if (body.sport === "strength" && body.start != null) {
    // Compared with every earlier workout, the ones the watch logged alone among them, as the Strength screen does.
    const named = { ...names };
    const watchOnly = view.all("activity").flatMap((x) => {
      if (x.body.sport !== "strength" || match(x.body)) return [];
      const w = gymWorkoutFromWatch(x.id, x.body, view.get("activity.detail", x.id), named, view.get("strength.correction", x.id));
      return w?.entries?.length ? [w] : [];
    });
    const own = gym ?? watchOnly.find((w) => w.id === id);
    if (own) detail.extras = { ...detail.extras, workout: workoutDetail(own, [...phone, ...watchOnly], named, undefined, body.start) };
  }
  // Prefer the app's language and then the newest facts revision for that language.
  const notes = view.all("ai.note").map((n) => n.body).filter((n) => n.kind === "workout" && n.key === id && n.text);
  const lang = language();
  const note = preferredNote(notes, lang);
  const journal = view.get("activity.journal", id);
  if (journal && (journal.felt || journal.note)) detail.extras = { ...detail.extras, journal: { felt: journal.felt, note: journal.note, coros: journal.coros === true } };
  if (note) detail.extras = { ...detail.extras, summary: note.text, summaryOutdated: (note.factsVersion ?? 0) < WORKOUT_FACTS_VERSION };
  else if (page) askForNote(id, lang);
  if (!detail.extras?.weather) {
    const weather = weatherStore.get()[id];
    if (weather) detail.extras = { ...detail.extras, weather };
  }
  return detail;
}

/** Weather already read for an activity, kept in this browser so a visit asks Open-Meteo once. */
const weatherStore = createStore<Record<string, Weather>>("activity.weather.v2", {});

/**
 * The weather at the start of an outdoor activity's route, from Open-Meteo. Null for one without a route,
 * and quietly null when Open-Meteo can't be reached: the card then stays empty.
 */
const weatherRequests = new Map<string, Promise<Weather | null>>();
function weatherFor(detail: ActivityDetail): Promise<Weather | null> {
  const id = detail.activity.id, pending = weatherRequests.get(id);
  if (pending) return pending;
  const request = fetchWeather(detail).finally(() => weatherRequests.delete(id));
  weatherRequests.set(id, request);
  return request;
}

async function fetchWeather(detail: ActivityDetail): Promise<Weather | null> {
  const a = detail.activity;
  const cached = weatherStore.get()[a.id];
  if (cached) return cached;
  const at = detail.route?.find((p) => p.lat != null && p.lon != null);
  if (!at || at.lat == null || at.lon == null || typeof fetch === "undefined") return null;
  const finish = addMinutes(a.start, (detail.extras?.elapsedS ?? a.durationS) / 60);
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), 8000);
  try {
    const response = await fetch(weatherUrl(at.lat, at.lon, a.start, finish, new Date()), { signal: stop.signal });
    if (!response.ok) return null;
    const weather = weatherFrom(await response.json(), a.start, finish);
    if (weather) weatherStore.set((all) => ({ ...all, [a.id]: weather }));
    return weather;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

const askedNotes = new Set<string>();

/**
 * Asks the server to write this workout's note, once a visit. When it does, the note arrives as a synced item and
 * the page reads it again. Quiet when it can't (no key on the server yet, offline): the card stays as it was.
 */
function askForNote(id: string, language: string): void {
  if (typeof window === "undefined" || askedNotes.has(id)) return;
  askedNotes.add(id);
  void fetch("/api/ai/note", {
    method: "POST", credentials: "same-origin", cache: "no-store",
    headers: { "Content-Type": "application/json", "X-Clink-Hub": "1" },
    body: JSON.stringify({ kind: "workout", key: id, language, imperial: imperial(), utcOffsetMinutes: -new Date().getTimezoneOffset() }),
  }).then((response) => { if (response.ok) void syncNow().catch(() => {}); }, () => {});
}

/**
 * Has the server write this workout's note again, whatever it wrote before; the new one arrives as a synced item.
 * Throws with the server's sentence when it can't (no AI picked, the AI unreachable).
 */
export async function writeNoteAgain(id: string): Promise<void> {
  let response: Response;
  try {
    response = await fetch("/api/ai/note", {
      method: "POST", credentials: "same-origin", cache: "no-store",
      headers: { "Content-Type": "application/json", "X-Clink-Hub": "1" },
      body: JSON.stringify({ kind: "workout", key: id, language: language(), imperial: imperial(), utcOffsetMinutes: -new Date().getTimezoneOffset(), again: true }),
    });
  } catch {
    throw new Error(t("C-LINK couldn't be reached. Try again."));
  }
  if (!response.ok) {
    const said = ((await response.json().catch(() => null)) as { error?: { message?: string } } | null)?.error?.message;
    throw new Error(said ?? t("C-LINK couldn't finish that. Try again."));
  }
  const result = await response.json() as { written?: boolean; saved?: boolean; note?: unknown };
  const winner = readNote(result.note);
  const corrected = winner?.key === id && (winner.factsVersion ?? 0) >= WORKOUT_FACTS_VERSION;
  if (!corrected || (result.written && !result.saved)) throw new Error(t("C-LINK couldn't finish that. Try again."));
  await syncNow();
}

export async function exportActivityFit(id: string): Promise<never> {
  void id;
  throw new NotWiredError("activities.exportFit", t("Export FIT is not connected yet. The original file stays on your COROS account."));
}

let mapToken: Promise<string | null> | null = null;
/** Sent when the athlete saves or removes a Mapbox token (desktop/renderer/maps.ts): the next map asks again. */
export const MAP_TOKEN_CHANGED = "clink:map-token";
if (typeof window !== "undefined") window.addEventListener(MAP_TOKEN_CHANGED, () => { mapToken = null; });

/**
 * The public Mapbox token the map tiles are asked for with, from this site's server. Null when none is saved, or the
 * person is signed out: the route then goes on the host's own map, or is drawn as a sketch.
 */
export function loadMapToken(): Promise<string | null> {
  mapToken ??= fetch("/api/map/token", { cache: "no-store" })
    .then((r) => (r.ok ? r.json() : null))
    .then((body: { token?: unknown } | null) => (typeof body?.token === "string" ? body.token : null))
    .catch(() => null);
  return mapToken;
}

/** Table columns the person chose to hide, saved in this browser. */
export const hiddenColumnsStore = createStore<string[]>("activities.hiddenColumns", []);

/** The longest name COROS takes for an activity. */
export const MAX_ACTIVITY_NAME = 150;

/** Whether COROS knows the activity by this id (its own are digits; one read straight off the watch has none yet). */
export const knownToCoros = (id: string): boolean => /^\d{1,40}$/.test(id);

/** Renames a recorded activity on the COROS account, then here. Needs Training Hub signed in. */
export async function renameActivity(id: string, name: string): Promise<void> {
  await hubRenameActivity(id, name);
  await syncNow().catch(() => {});
}

/** The longest note kept with an activity. */
export const MAX_ACTIVITY_NOTE = 500;

/**
 * Keeps how an activity went: how hard it felt (1 very light … 5 max effort, null for not said) and a note. Kept on
 * this computer always; also sent to the COROS account when Training Hub is signed in and COROS knows the activity.
 * Answers whether COROS has it; throws COROS's refusal after the copy here is kept.
 */
export async function saveJournal(id: string, felt: number | null, note: string): Promise<{ coros: boolean }> {
  const text = note.trim().slice(0, MAX_ACTIVITY_NOTE);
  const keep = (coros: boolean) => {
    if (felt == null && !text) remove("activity.journal", id);
    else put("activity.journal", id, { ...(felt != null ? { felt } : {}), ...(text ? { note: text } : {}), ...(coros ? { coros: true } : {}) });
  };
  const signedIn = knownToCoros(id) && (await hubSession().catch(() => null))?.state === "signedIn";
  if (!signedIn) { keep(false); return { coros: false }; }
  try {
    await hubSaveFeeling(id, felt ?? 0, text);
  } catch (e) {
    keep(false);
    throw e;
  }
  keep(true);
  return { coros: true };
}
