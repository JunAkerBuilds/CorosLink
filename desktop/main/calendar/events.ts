// Turns C-LINK's local store items (recorded activities, planned workouts, planned gym routines) and optionally
// COROS Training Hub scheduled workouts into deterministic, content-hashed calendar events for Apple Calendar
// (iCloud CalDAV), Google Calendar (API v3), and .ics export.
import { timerSummary, withTrim } from "@/data/sync/activityTrim";
import { sampleClock } from "@/lib/recordingClock";
import { climbOf } from "@/lib/activityElevation";
import { createHash } from "node:crypto";
import type { SavedWorkout } from "@/data/workouts";
import { calendarDayKey, refToDate, type ActivityDetailBody, type NativeActivity, type NativeGymPlanned, type NativeGymRoutine } from "@/data/sync/native";
import { SPORT_TITLE } from "@/data/sync/geo";
import { addDays, isDayKey, occurrences } from "@/lib/calendar";
import { msg, t } from "@/lib/i18n";
import { distance, distanceIn, height, swimDistance } from "@/lib/units";
import type { CalendarSyncOptions } from "../../shared/calendarSync";

export type CalendarEventKind = "planned" | "completed";

export interface CalendarSyncEvent {
  /** Stable logical key (e.g. "activity:123", "workout:w1:2026-05-01", "gym-plan:abc", "coros:2026-05-01:42"). */
  key: string;
  /** Deterministic RFC 5545 UID ("clink-<24 hex>@clink.local"). */
  uid: string;
  /** SHA-256 hash of all synced fields, used for incremental diffing. */
  hash: string;
  kind: CalendarEventKind;
  summary: string;
  description: string;
  category: string;
  allDay: boolean;
  /** All-day: "YYYY-MM-DD". Timed: ISO-8601 UTC timestamp ("YYYY-MM-DDTHH:MM:SS.000Z"). */
  start: string;
  /** All-day: exclusive end date ("YYYY-MM-DD"). Timed: ISO-8601 UTC timestamp. */
  end: string;
}

/** The store slice this module reads (LocalStore). */
export interface CalendarEventStore {
  get?(collection: string, id: string): Record<string, unknown> | undefined;
  list(collection: string): { id: string; body: Record<string, unknown> }[];
}

/** Timed workouts end at wall time. The duration in the event description is time on the timer.
 * Only load a detail within the lookback window, or when a trim could have changed the start. */
function* shownActivities(store: CalendarEventStore, cutoffMs: number | null, times: boolean) {
  const trims = new Map(store.list("activity.trim").map((r) => [r.id, r.body]));
  const details = !store.get && (times || trims.size) ? new Map(store.list("activity.detail").map((r) => [r.id, r.body])) : null;
  for (const { id, body } of store.list("activity")) {
    const activity = body as unknown as NativeActivity, trim = trims.get(id);
    if (!activity || typeof activity.start !== "number" || !Number.isFinite(activity.start)) continue;
    if (!trim && cutoffMs != null && refToDate(activity.start).getTime() < cutoffMs) continue;
    const detail = times || trim ? (store.get?.("activity.detail", id) ?? details?.get(id)) as ActivityDetailBody | undefined : undefined;
    const made = withTrim(activity, detail, trim);
    const streams = (made?.detail ?? detail)?.streams;
    const elapsed = times && streams?.axis === "distance" && Array.isArray(streams.x)
      ? sampleClock(streams.elapsedS, streams.x.length)?.at(-1) : undefined;
    yield { body: made?.activity ?? timerSummary(activity, detail)?.body ?? activity, elapsed };
  }
}

export interface ExtraPlannedEvent {
  key: string;
  date: string;
  name: string;
  sport?: string;
  detail?: string;
  load?: number;
}

const SPORT_CATEGORY: Record<string, string> = {
  run: "Running",
  indoorRun: "Running",
  trailRun: "Trail Running",
  track: "Track",
  bike: "Cycling",
  ride: "Cycling",
  indoorBike: "Cycling",
  swim: "Swimming",
  poolSwim: "Swimming",
  openWater: "Swimming",
  strength: "Strength",
  cardio: "Cardio",
  walk: "Walking",
  hike: "Hiking",
  ski: "Skiing",
  row: "Rowing",
  multisport: "Multisport",
  other: "Workout",
};

const MIN_TIMED_SECONDS = 60;
const DEFAULT_TIMED_SECONDS = 30 * 60;

/** Deterministic RFC 5545 UID for a logical C-LINK event key. */
export function eventUid(key: string): string {
  const hex = createHash("sha256").update(`clink-cal-uid:${key}`).digest("hex").slice(0, 24);
  return `clink-${hex}@clink.local`;
}

/** Content hash over every field synced to external calendars so unchanged events are skipped. */
export function eventHash(fields: Omit<CalendarSyncEvent, "uid" | "hash">): string {
  return createHash("sha256")
    .update(JSON.stringify([fields.key, fields.kind, fields.summary, fields.description, fields.category, fields.allDay, fields.start, fields.end]))
    .digest("hex")
    .slice(0, 32);
}

export function buildEvent(fields: Omit<CalendarSyncEvent, "uid" | "hash">): CalendarSyncEvent {
  return { ...fields, uid: eventUid(fields.key), hash: eventHash(fields) };
}

function formatDuration(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}h ${String(m).padStart(2, "0")}m`;
  if (m > 0) return s > 0 ? `${m}m ${String(s).padStart(2, "0")}s` : `${m}m`;
  return `${s}s`;
}

const PLANNED_SPORT_TITLE: Record<string, string> = {
  run: msg("Running"),
  indoorRun: msg("Running"),
  trailRun: msg("Trail run"),
  track: msg("Track run"),
  bike: msg("Cycling"),
  ride: msg("Cycling"),
  indoorBike: msg("Cycling"),
  swim: msg("Swimming"),
  poolSwim: msg("Swimming"),
  openWater: msg("Swimming"),
  strength: msg("Strength"),
  cardio: msg("Cardio"),
  walk: msg("Walking"),
  hike: msg("Hiking"),
  ski: msg("Skiing"),
  row: msg("Rowing"),
  multisport: msg("Multisport"),
  other: msg("Workout"),
};

function formatActivityDistance(a: NativeActivity): string {
  const m = a.distanceMeters ?? 0;
  if (a.sport === "poolSwim" || a.sport === "openWater") return swimDistance(m);
  return distance(m, distanceIn(m) >= 100 ? 1 : 2);
}

function isoDayOf(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, "0");
  const d = String(date.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function activityDescription(a: NativeActivity): string {
  const lines: string[] = [];
  const sport = t(SPORT_TITLE[a.sport] ?? msg("Workout"));
  lines.push(t("Sport: {sport}", { sport }));
  if (a.distanceMeters && Number.isFinite(a.distanceMeters) && a.distanceMeters > 0) {
    lines.push(t("Distance: {value}", { value: formatActivityDistance(a) }));
  }
  if (a.durationSeconds && Number.isFinite(a.durationSeconds) && a.durationSeconds > 0) {
    lines.push(t("Duration: {value}", { value: formatDuration(a.durationSeconds) }));
  }
  const gain = climbOf(a);
  if (gain != null) {
    lines.push(t("Elevation gain: {value}", { value: height(gain) }));
  }
  if (a.averageHR && Number.isFinite(a.averageHR) && a.averageHR > 0) {
    const avg = Math.round(a.averageHR);
    lines.push(
      a.maxHR && Number.isFinite(a.maxHR) && a.maxHR > 0
        ? t("Avg HR: {avg} bpm (Max {max} bpm)", { avg, max: Math.round(a.maxHR) })
        : t("Avg HR: {avg} bpm", { avg }),
    );
  }
  if (a.calories && Number.isFinite(a.calories) && a.calories > 0) {
    lines.push(t("Calories: {value} kcal", { value: Math.round(a.calories) }));
  }
  if (a.trainingLoad && Number.isFinite(a.trainingLoad) && a.trainingLoad > 0) {
    lines.push(t("Training Load: {value}", { value: Math.round(a.trainingLoad) }));
  }
  lines.push(t("Synced from C-LINK"));
  return lines.join("\n");
}

function workoutDescription(w: SavedWorkout): string {
  const lines: string[] = [];
  const sport = t(PLANNED_SPORT_TITLE[w.sport] ?? msg("Workout"));
  lines.push(t("Planned {sport}", { sport }));
  if (w.summary?.detail) lines.push(w.summary.detail);
  if (w.summary?.load && Number.isFinite(w.summary.load) && w.summary.load > 0) {
    lines.push(t("Planned load: {value} TL", { value: Math.round(w.summary.load) }));
  }
  if (w.doc?.description?.trim()) lines.push("", w.doc.description.trim());
  lines.push(t("Synced from C-LINK"));
  return lines.join("\n");
}

function gymPlanDescription(routine: NativeGymRoutine | undefined): string {
  const lines: string[] = [t("Planned {sport}", { sport: t("Strength") })];
  const count = routine?.entries?.length ?? 0;
  if (count > 0) lines.push(count === 1 ? t("1 exercise") : t("{n} exercises", { n: count }));
  if (routine?.note?.trim()) lines.push("", routine.note.trim());
  lines.push(t("Synced from C-LINK"));
  return lines.join("\n");
}

function isSavedWorkout(body: Record<string, unknown>): body is Record<string, unknown> & SavedWorkout {
  return typeof body.id === "string" && typeof body.name === "string" && typeof body.date === "string" && isDayKey(body.date);
}

/**
 * Collects all C-LINK calendar events matching `options` (and optional COROS Hub planned workouts).
 * Returned sorted chronologically by start date/time, deduplicated by key.
 */
export function collectCalendarEvents(
  store: CalendarEventStore | null,
  options: CalendarSyncOptions,
  now = new Date(),
  extraPlanned: readonly ExtraPlannedEvent[] = [],
): CalendarSyncEvent[] {
  const cutoffDay = options.lookbackDays > 0 ? addDays(isoDayOf(now), -options.lookbackDays) : null;
  const cutoffMs = options.lookbackDays > 0 ? now.getTime() - options.lookbackDays * 86_400_000 : null;
  const byKey = new Map<string, CalendarSyncEvent>();

  if (store && options.includeCompleted) {
    for (const row of shownActivities(store, cutoffMs, true)) {
      const a = row.body;
      if (!a || typeof a.id !== "string" || typeof a.start !== "number" || !Number.isFinite(a.start)) continue;
      const start = refToDate(a.start);
      if (Number.isNaN(start.getTime())) continue;
      if (cutoffMs !== null && start.getTime() < cutoffMs) continue;
      const durationSec = typeof a.durationSeconds === "number" && Number.isFinite(a.durationSeconds) && a.durationSeconds > 0
        ? Math.max(MIN_TIMED_SECONDS, Math.round(a.durationSeconds))
        : DEFAULT_TIMED_SECONDS;
      const end = new Date(start.getTime() + (row.elapsed ?? durationSec) * 1000);
      const sport = t(SPORT_TITLE[a.sport] ?? msg("Workout"));
      const ev = buildEvent({
        key: `activity:${a.id}`,
        kind: "completed",
        summary: a.name?.trim() || sport,
        description: activityDescription(a),
        category: SPORT_CATEGORY[a.sport] ?? "Workout",
        allDay: false,
        start: start.toISOString(),
        end: end.toISOString(),
      });
      byKey.set(ev.key, ev);
    }
  }

  if (options.includePlanned) {
    if (store) {
      // Saved local workouts (`training.workout`)
      for (const row of store.list("training.workout")) {
        if (!isSavedWorkout(row.body)) continue;
        const w = row.body;
        const repeat = typeof w.repeatWeeks === "number" && Number.isFinite(w.repeatWeeks) ? Math.max(1, Math.min(52, Math.floor(w.repeatWeeks))) : 1;
        for (const date of occurrences(w.date, repeat)) {
          if (cutoffDay !== null && date < cutoffDay) continue;
          const ev = buildEvent({
            key: `workout:${w.id}:${date}`,
            kind: "planned",
            summary: w.name.trim() || t("Planned Workout"),
            description: workoutDescription(w),
            category: SPORT_CATEGORY[w.sport] ?? "Workout",
            allDay: true,
            start: date,
            end: addDays(date, 1),
          });
          byKey.set(ev.key, ev);
        }
      }

      // Planned gym routines (`gym.planned` + `gym.routine`)
      const routines = new Map<string, NativeGymRoutine>();
      for (const row of store.list("gym.routine")) {
        const r = row.body as unknown as NativeGymRoutine;
        if (r && typeof r.id === "string") routines.set(r.id, r);
      }
      for (const row of store.list("gym.planned")) {
        const p = row.body as unknown as NativeGymPlanned;
        if (!p || typeof p.id !== "string" || !p.day || !Number.isFinite(p.day.year) || !Number.isFinite(p.day.month) || !Number.isFinite(p.day.day)) continue;
        const date = calendarDayKey(p.day);
        if (!isDayKey(date) || (cutoffDay !== null && date < cutoffDay)) continue;
        const routine = routines.get(p.routineID);
        const ev = buildEvent({
          key: `gym-plan:${p.id}`,
          kind: "planned",
          summary: routine?.name?.trim() || t("Gym workout"),
          description: gymPlanDescription(routine),
          category: "Strength",
          allDay: true,
          start: date,
          end: addDays(date, 1),
        });
        byKey.set(ev.key, ev);
      }
    }

    // Optional COROS Training Hub scheduled workouts
    for (const item of extraPlanned) {
      if (!isDayKey(item.date) || (cutoffDay !== null && item.date < cutoffDay)) continue;
      const lines = [t("Planned {sport}", { sport: t(PLANNED_SPORT_TITLE[item.sport ?? "other"] ?? msg("Workout")) })];
      if (item.detail) lines.push(item.detail);
      if (item.load && Number.isFinite(item.load) && item.load > 0) lines.push(t("Planned load: {value} TL", { value: Math.round(item.load) }));
      lines.push(t("Synced from C-LINK"));
      const ev = buildEvent({
        key: item.key,
        kind: "planned",
        summary: item.name.trim() || t("Planned Workout"),
        description: lines.join("\n"),
        category: SPORT_CATEGORY[item.sport ?? "other"] ?? "Workout",
        allDay: true,
        start: item.date,
        end: addDays(item.date, 1),
      });
      byKey.set(ev.key, ev);
    }
  }

  return [...byKey.values()].sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : a.key.localeCompare(b.key)));
}

/** Builds a stable, plan-scoped key for a COROS Training Hub scheduled workout without relying on list index. */
export function corosPlannedKey(
  entry: { day: string; planId?: string; idInPlan?: string; planProgramId?: string; name?: string; sportCode?: number | null },
  seen?: Map<string, number>,
): string {
  let base: string;
  if (entry.planId && entry.idInPlan) {
    base = `coros:${entry.day}:${entry.planId}:${entry.idInPlan}`;
  } else if (entry.idInPlan) {
    base = `coros:${entry.day}:${entry.idInPlan}`;
  } else if (entry.planProgramId) {
    base = `coros:${entry.day}:prog:${entry.planProgramId}`;
  } else {
    const slug = createHash("sha256")
      .update(`${entry.sportCode ?? ""}:${(entry.name ?? "").trim().toLowerCase()}`)
      .digest("hex")
      .slice(0, 12);
    base = `coros:${entry.day}:item:${slug}`;
  }
  if (!seen) return base;
  const n = seen.get(base) ?? 0;
  seen.set(base, n + 1);
  return n === 0 ? base : `${base}:${n}`;
}

/** Counts local C-LINK calendar events matching `options` without formatting descriptions or hashing. */
export function countCalendarEvents(
  store: CalendarEventStore | null,
  options: CalendarSyncOptions,
  now = new Date(),
): number {
  return collectLocalKeys(store, options, now, true).size;
}

/**
 * Returns all local event keys whose source item still exists in `store` and whose category is enabled in `options`,
 * regardless of `lookbackDays`. Used so previously synced events aged past the lookback window aren't deleted remotely.
 */
export function existingCalendarKeys(store: CalendarEventStore | null, options: CalendarSyncOptions): Set<string> {
  return collectLocalKeys(store, options, new Date(), false);
}

/** Cutoff day (`YYYY-MM-DD`) for `options.lookbackDays`, or null when all history is enabled. */
export function lookbackCutoffDay(options: CalendarSyncOptions, now = new Date()): string | null {
  return options.lookbackDays > 0 ? addDays(isoDayOf(now), -options.lookbackDays) : null;
}

function collectLocalKeys(
  store: CalendarEventStore | null,
  options: CalendarSyncOptions,
  now: Date,
  applyLookback: boolean,
): Set<string> {
  const keys = new Set<string>();
  if (!store) return keys;
  const cutoffDay = applyLookback && options.lookbackDays > 0 ? addDays(isoDayOf(now), -options.lookbackDays) : null;
  const cutoffMs = applyLookback && options.lookbackDays > 0 ? now.getTime() - options.lookbackDays * 86_400_000 : null;

  if (options.includeCompleted) {
    for (const row of shownActivities(store, cutoffMs, false)) {
      const a = row.body;
      if (!a || typeof a.id !== "string" || typeof a.start !== "number" || !Number.isFinite(a.start)) continue;
      const start = refToDate(a.start);
      if (Number.isNaN(start.getTime())) continue;
      if (cutoffMs !== null && start.getTime() < cutoffMs) continue;
      keys.add(`activity:${a.id}`);
    }
  }

  if (options.includePlanned) {
    for (const row of store.list("training.workout")) {
      if (!isSavedWorkout(row.body)) continue;
      const w = row.body;
      const repeat = typeof w.repeatWeeks === "number" && Number.isFinite(w.repeatWeeks) ? Math.max(1, Math.min(52, Math.floor(w.repeatWeeks))) : 1;
      for (const date of occurrences(w.date, repeat)) {
        if (cutoffDay !== null && date < cutoffDay) continue;
        keys.add(`workout:${w.id}:${date}`);
      }
    }
    for (const row of store.list("gym.planned")) {
      const p = row.body as unknown as NativeGymPlanned;
      if (!p || typeof p.id !== "string" || !p.day || !Number.isFinite(p.day.year) || !Number.isFinite(p.day.month) || !Number.isFinite(p.day.day)) continue;
      const date = calendarDayKey(p.day);
      if (!isDayKey(date) || (cutoffDay !== null && date < cutoffDay)) continue;
      keys.add(`gym-plan:${p.id}`);
    }
  }

  return keys;
}
