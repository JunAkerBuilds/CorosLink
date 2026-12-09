// The activities COROS has recorded (activity/query, filtered by startDay / endDay), and the link to one's FIT file
// (activity/detail/download). Ported from the desktop app's Training Hub activity list and export. Also renaming one
// and saving how it felt with a note (both activity/update), sent as COROS's own activity page sends them.
// - The list sends startTime in seconds since 1970, totalTime and workoutTime in whole seconds, the distance in metres
//   and the calories in calories (thousandths of a kcal).
// - COROS's id (labelId) is beyond a safe integer: it is taken only as text, never through a JSON number.
import type { MatchableActivity } from "@/lib/intervals";
import type { HubSession, TrainingHub } from "./client";
import { HubProblem } from "./errors";
import { at, list, num, text, type Json } from "./json";
import { t } from "@/lib/i18n";

const PAGE_SIZE = 100;
const MAX_PAGES = 50;

/** One page of `activity/query` as matchable activities. Times are whole seconds; the start is seconds since 1970. */
export function parseRecorded(raw: Json | undefined): MatchableActivity[] {
  return (list(at(raw, "dataList")) ?? []).map((item) => ({
    startEpochMs: (num(at(item, "startTime")) ?? 0) * 1000,
    movingSec: num(at(item, "totalTime")) ?? 0,
    distanceM: num(at(item, "distance")) ?? 0,
  }));
}

/** Every page of `activity/query` from `fromDay` to `toDay` (both `YYYYMMDD`), until a short page ends the list. */
async function pages<T>(hub: TrainingHub, session: HubSession, fromDay: string, toDay: string, parse: (raw: Json | undefined) => T[]): Promise<T[]> {
  const all: T[] = [];
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    const raw = await hub.get("activity/query", { size: String(PAGE_SIZE), pageNumber: String(page), startDay: fromDay, endDay: toDay }, session);
    const found = list(at(raw, "dataList"))?.length ?? 0;
    all.push(...parse(raw));
    if (found < PAGE_SIZE) break;
  }
  return all;
}

/** Every activity from `fromDay` to `toDay` (both `YYYYMMDD`), for matching. */
export function recorded(hub: TrainingHub, session: HubSession, fromDay: string, toDay: string): Promise<MatchableActivity[]> {
  return pages(hub, session, fromDay, toDay, parseRecorded);
}

/** An activity as COROS lists it, with what the Activities list needs. Undefined is "COROS didn't say". */
export interface HubActivity {
  /** COROS's id (labelId), digits only. */
  id: string;
  name?: string;
  /** COROS's sport code. */
  sportType: number;
  /** Seconds since 1970. */
  startTime: number;
  /** Seconds, pauses left out where COROS says so. */
  durationSeconds?: number;
  distanceMeters?: number;
  averageHR?: number;
  maxHR?: number;
  /** kcal. */
  calories?: number;
  trainingLoad?: number;
  elevationGain?: number;
  averageCadence?: number;
  averagePower?: number;
}

const positive = (value: number | undefined): number | undefined => (value !== undefined && Number.isFinite(value) && value > 0 ? value : undefined);

/** COROS's id as text: a string of digits, or a number only while it is exact. */
function labelId(value: Json | undefined): string | undefined {
  if (typeof value === "number" && !Number.isSafeInteger(value)) return undefined;
  const id = text(value);
  return id !== undefined && /^\d{1,24}$/.test(id) ? id : undefined;
}

/** One page of `activity/query` as activities; an entry without an id, sport or start is left out. */
export function parseActivities(raw: Json | undefined): HubActivity[] {
  return (list(at(raw, "dataList")) ?? []).flatMap((item): HubActivity[] => {
    const id = labelId(at(item, "labelId")) ?? labelId(at(item, "activityId"));
    const sportType = num(at(item, "sportType"));
    const startTime = num(at(item, "startTime"));
    if (!id || sportType === undefined || !Number.isInteger(sportType) || !positive(startTime)) return [];
    const name = text(at(item, "name"))?.trim();
    const moving = positive(num(at(item, "workoutTime"))), total = positive(num(at(item, "totalTime")));
    const calories = positive(num(at(item, "calorie")));
    const activity: HubActivity = {
      id, sportType, startTime: startTime as number,
      ...(name ? { name: name.slice(0, 200) } : {}),
      durationSeconds: moving !== undefined && (total === undefined || moving <= total) ? moving : total,
      distanceMeters: positive(num(at(item, "distance"))),
      averageHR: positive(num(at(item, "avgHr"))),
      maxHR: positive(num(at(item, "maxHr"))),
      calories: calories === undefined ? undefined : Math.round(calories / 1000) || undefined,
      trainingLoad: positive(num(at(item, "trainingLoad"))),
      elevationGain: positive(num(at(item, "ascent"))),
      averageCadence: positive(num(at(item, "avgCadence"))),
      averagePower: positive(num(at(item, "avgPower"))),
    };
    for (const key of Object.keys(activity) as (keyof HubActivity)[]) if (activity[key] === undefined) delete activity[key];
    return [activity];
  });
}

/** Every activity from `fromDay` to `toDay` (both `YYYYMMDD`), with what the Activities list needs. */
export function activities(hub: TrainingHub, session: HubSession, fromDay: string, toDay: string): Promise<HubActivity[]> {
  return pages(hub, session, fromDay, toDay, parseActivities);
}

/** COROS's file types for an activity's download (CorosLink's export: 0 CSV, 1 GPX, 2 KML, 3 TCX, 4 FIT). */
export const FIT_FILE = 4;
export const CSV_FILE = 0;

/** Where COROS keeps activity files: https on its own hosts or its storage buckets, nothing else. */
export function isActivityFileURL(value: string): boolean {
  let url: URL;
  try { url = new URL(value); } catch { return false; }
  if (url.protocol !== "https:" || url.username || url.password || url.port) return false;
  const host = url.hostname;
  return host === "coros.com" || host.endsWith(".coros.com") || host.endsWith(".amazonaws.com") || host.endsWith(".aliyuncs.com");
}

/** The link to an activity's file (FIT unless asked). COROS takes the request as a POST with its parameters in the query. */
export async function activityFileURL(hub: TrainingHub, session: HubSession, id: string, sportType: number, fileType = FIT_FILE): Promise<string> {
  const data = await hub.postQuery("activity/detail/download", { labelId: id, sportType: String(sportType), fileType: String(fileType) }, session);
  const link = text(at(data, "fileUrl"));
  if (!link || !isActivityFileURL(link)) throw new HubProblem(t("COROS didn't give a file for this activity."));
  return link;
}

/** The longest name COROS's own activity page takes. */
export const MAX_ACTIVITY_NAME = 150;

/** COROS's own id for an activity is digits only; the watch's (`coros-<start>-<type>`) is not known to COROS. */
export const isCorosActivityId = (id: string): boolean => /^\d{1,40}$/.test(id);

/** Renames a recorded activity on the COROS account. The id goes as text: it is beyond a safe integer. */
export async function rename(hub: TrainingHub, session: HubSession, id: string, name: string): Promise<void> {
  await hub.post("activity/update", { type: 1, labelId: id, name }, session);
}

/** The longest note kept with an activity. */
export const MAX_ACTIVITY_NOTE = 500;

/**
 * Saves how an activity felt (1 very light … 5 max effort; 0 takes it away) and its note on the COROS account.
 * COROS's page sends both together, so both go.
 */
export async function saveFeeling(hub: TrainingHub, session: HubSession, id: string, felt: number, note: string): Promise<void> {
  await hub.post("activity/update", { labelId: id, feelType: felt, sportNote: note }, session);
}
