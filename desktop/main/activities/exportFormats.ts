// An activity as a file: FIT, GPX, TCX, KML or CSV, as CorosLink's Export offered them (its fileType 4, 1, 3, 2, 0).
// COROS CSV is COROS's own CSV, as CorosLink saved it: asked of COROS and saved as it comes (exporter.ts). Every
// other format is made here from one recording: the activity's own FIT file when this computer has it (the watch's, or
// COROS's original), else C-LINK's synced copy of the recording (`activity.detail`, thinned to a few hundred points).
// - A FIT file this computer has is exported as it is, byte for byte, unless the activity is trimmed: then every
//   format, FIT too, holds only the part kept.
// - The CSV is the recording itself, a row a sample with every value the watch measured (heart rate, pace, cadence,
//   power, running dynamics, temperature), in metric units and UTC ISO times, for analysis elsewhere.
// - A value that wasn't measured is left empty, never guessed. GPX and KML need a GPS track; TCX and CSV need samples.
// Pure: the main process reads the files and runs this in a worker (exportWorker.ts).
import { fitMessages, FIT_RECORD, recordingFromFit, type ActivityRecording, type RecordingLap, type RecordingSample, type RoutePoint } from "../watch/engine/activityRecording";
import { writeFit } from "../watch/engine/fitWriter";
import type { Lap, Sample, Session } from "../watch/engine/sportRecord";
import type { ActivityTrimBody } from "@/data/sync/native";
import { sampleClock, timeAtDistance, workoutClock } from "@/lib/recordingClock";
import { normalizeActivityTrim } from "@/data/sync/activityTrim";
import { usesPace, type Sport } from "../watch/engine/workoutSummary";

export type ExportFormat = "fit" | "gpx" | "tcx" | "kml" | "csv" | "coros-csv";

/** The formats in CorosLink's order, with COROS's fileType numbers; `fromCoros` ones only come from COROS. */
export const EXPORT_FORMATS: readonly { format: ExportFormat; label: string; extension: string; mime: string; corosFileType: number; fromCoros?: true }[] = [
  { format: "fit", label: "FIT", extension: "fit", mime: "application/vnd.ant.fit", corosFileType: 4 },
  { format: "gpx", label: "GPX", extension: "gpx", mime: "application/gpx+xml", corosFileType: 1 },
  { format: "tcx", label: "TCX", extension: "tcx", mime: "application/vnd.garmin.tcx+xml", corosFileType: 3 },
  { format: "kml", label: "KML", extension: "kml", mime: "application/vnd.google-earth.kml+xml", corosFileType: 2 },
  { format: "csv", label: "CSV", extension: "csv", mime: "text/csv", corosFileType: 0 },
  { format: "coros-csv", label: "COROS CSV", extension: "csv", mime: "text/csv", corosFileType: 0, fromCoros: true },
];

export const isExportFormat = (value: unknown): value is ExportFormat => EXPORT_FORMATS.some((f) => f.format === value);
export const formatInfo = (format: ExportFormat) => EXPORT_FORMATS.find((f) => f.format === format)!;

/** What the store says about the activity (its `activity` item), in the units used here. */
export interface ExportActivity {
  id: string;
  name: string;
  sport: Sport;
  sportCode?: number;
  /** Unix seconds. */
  start: number;
  durationS?: number;
  distanceM?: number;
  calories?: number;
  avgHr?: number;
  maxHr?: number;
}

/** Where the recording came from: the activity's FIT file, or C-LINK's synced copy. */
export type ExportSource = { kind: "fit"; fit: Uint8Array; trim?: ActivityTrimBody } | { kind: "copy"; detail: Record<string, unknown> };

/** A recording with its absolute start (Unix seconds) and whether it's the full one. */
export interface Recording extends ActivityRecording {
  start: number;
  full: boolean;
  /** The GPS track with times, when the samples carry one; else the copy's untimed route. */
  track: RoutePoint[];
}

const FIT_EPOCH = 631_065_600;
const finite = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

/** From the store's `activity` body (start in seconds since 2001, as the sync contract has it). */
export function exportActivity(id: string, body: Record<string, unknown>): ExportActivity | null {
  const start = finite(body.start);
  if (start === undefined) return null;
  return {
    id, name: typeof body.name === "string" && body.name.trim() ? body.name.trim() : "Activity",
    sport: (typeof body.sport === "string" ? body.sport : "other") as Sport,
    sportCode: finite(body.sportCode), start: start + 978_307_200,
    durationS: finite(body.durationSeconds), distanceM: finite(body.distanceMeters), calories: finite(body.calories),
    avgHr: finite(body.averageHR), maxHr: finite(body.maxHR),
  };
}

const trackOf = (samples: readonly RecordingSample[]): RoutePoint[] =>
  samples.flatMap((s): RoutePoint[] => s.latitude === undefined || s.longitude === undefined || Math.abs(s.latitude) + Math.abs(s.longitude) < 0.0001 ? [] : [
    { latitude: s.latitude, longitude: s.longitude, elapsed: s.elapsed, heartRate: s.heartRate, altitude: s.altitude, distance: s.distance },
  ]);

/** The recording a source holds; null when it holds no samples or track. */
export function recordingOf(source: ExportSource, activity: ExportActivity): Recording | null {
  if (source.kind === "fit") {
    const recording = recordingFromFit(source.fit);
    if (!recording) return null;
    const first = fitMessages(source.fit, new Set([FIT_RECORD])).find((m) => m.timestamp !== undefined)?.timestamp;
    const track = trackOf(recording.samples);
    const whole = { ...recording, start: first === undefined ? activity.start : first + FIT_EPOCH, full: true, track };
    return source.trim ? trimRecording(whole, source.trim) : whole;
  }
  return recordingFromCopy(source.detail, activity);
}

/**
 * Only the samples inside a trim, at the watch's full resolution, with a middle cut closed up. Nothing outside it is
 * carried over: no point, lap or start time from before the first kept sample.
 */
export function trimRecording(r: Recording, trim: ActivityTrimBody): Recording | null {
  const parts = normalizeActivityTrim(trim)?.segments;
  if (!parts || r.samples.length < 2) return null;
  let far = 0;
  const at = r.samples.map((s) => (trim.axis === "time" ? s.elapsed : (far = Math.max(far, s.distance ?? far))));
  const first = at[0], span = at[at.length - 1] - first;
  if (!(span > 0)) return null;
  const samples: RecordingSample[] = [], laps: RecordingLap[] = [];
  const elapsed = r.samples.map((s) => s.elapsed), timerAtSample = r.samples.map((s) => s.timer ?? s.elapsed);
  const timerAt = (t: number) => timeAtDistance(elapsed, timerAtSample, t);
  let start = r.start, clock = 0, timer = 0, metres = 0;
  for (const [from, to] of parts) {
    const end = first + span * to;
    const kept = r.samples.filter((_, i) => at[i] >= first + span * from &&
      (to === 1 || at[i] < end || (at[i] === end && at[i - 1] !== end)));
    if (kept.length < 2) continue;
    const a = kept[0], b = kept[kept.length - 1];
    const a0 = kept.find((s) => s.distance !== undefined)?.distance ?? 0;
    // A second between the two sides of a cut, so no two samples share a time.
    if (samples.length) clock += 1; else start = r.start + a.elapsed;
    const offset = clock - a.elapsed;
    for (const s of kept) samples.push({
      ...s, elapsed: s.elapsed + offset, timer: s.timer == null ? undefined : timer + s.timer - (a.timer ?? 0),
      ...(s.distance === undefined ? {} : { distance: s.distance - a0 + metres }),
    });
    timer += (b.timer ?? b.elapsed) - (a.timer ?? a.elapsed);
    for (const lap of r.laps) {
      const long = lap.elapsed ?? lap.seconds;
      const lo = Math.max(lap.start, a.elapsed), hi = Math.min(lap.start + long, b.elapsed);
      if (!(hi > lo)) continue;
      const share = (hi - lo) / long, part = (v: number | undefined) => (v === undefined ? undefined : v * share);
      const full = a.timer == null ? 0 : timerAt(lap.start + long) - timerAt(lap.start);
      const seconds = lap.seconds * (full > 0 ? (timerAt(hi) - timerAt(lo)) / full : share);
      laps.push({ ...lap, start: lo + offset, seconds, elapsed: part(lap.elapsed), meters: part(lap.meters), ascent: part(lap.ascent), descent: part(lap.descent) });
    }
    clock = b.elapsed + offset;
    metres = samples.findLast((s) => s.distance !== undefined)?.distance ?? metres;
  }
  return samples.length < 2 ? null : { samples, laps, track: trackOf(samples), start, full: r.full };
}

const series = (streams: Record<string, unknown>, key: string, n: number): (number | undefined)[] => {
  const values = Array.isArray(streams[key]) ? (streams[key] as unknown[]) : [];
  return Array.from({ length: n }, (_, i) => finite(values[i]));
};

/**
 * File timestamps use elapsed seconds, even across a pause. A copy without a clock still falls back to speed.
 * The copy's route is untimed, so it stays a track of its own and no sample gets a position.
 */
export function recordingFromCopy(detail: Record<string, unknown>, activity: ExportActivity): Recording | null {
  const streams = (detail.streams ?? {}) as Record<string, unknown>;
  const x = Array.isArray(streams.x) ? (streams.x as unknown[]).map(finite) : [];
  const n = x.length;
  const speed = series(streams, "speedMps", n), hr = series(streams, "hr", n), elevation = series(streams, "elevationM", n);
  const cadence = series(streams, "cadence", n), power = series(streams, "powerW", n);
  // The copy keeps both feet's steps for sports on foot; samples here keep FIT's one-foot count.
  const perLeg = usesPace(activity.sport) ? 2 : 1;
  const watch = streams.axis === "distance" ? sampleClock(streams.elapsedS, n) : null;
  const timer = streams.axis === "distance"
    ? workoutClock({ elapsedS: watch ?? undefined, timerS: Array.isArray(streams.timerS) ? streams.timerS : undefined }, n, activity.durationS) : null;
  let elapsed: number[] = [];
  let distance: (number | undefined)[] = [];
  if (streams.axis === "time") {
    elapsed = x.map((v) => v ?? 0);
    let d = 0;
    distance = elapsed.map((t, i) => {
      if (i > 0) d += Math.max(0, t - elapsed[i - 1]) * (speed[i] ?? speed[i - 1] ?? 0);
      return speed.some((v) => v !== undefined) ? d : undefined;
    });
  } else if (timer) {
    distance = x;
    elapsed = watch ?? timer;
  } else if (n > 0) {
    distance = x;
    const raw = [0];
    for (let i = 1; i < n; i++) {
      const gap = Math.max(0, (x[i] ?? 0) - (x[i - 1] ?? 0));
      const v = speed[i] ?? speed[i - 1];
      raw.push(raw[i - 1] + (v && v > 0.1 ? gap / v : 0));
    }
    const total = raw[n - 1];
    const scale = activity.durationS && total > 0 ? activity.durationS / total : 1;
    elapsed = raw.map((t) => t * scale);
  }
  const samples: RecordingSample[] = x.map((_, i) => ({
    elapsed: elapsed[i], timer: timer?.[i], distance: distance[i], altitude: elevation[i], heartRate: hr[i], speed: speed[i],
    cadence: cadence[i] === undefined ? undefined : cadence[i]! / perLeg, power: power[i],
  }));
  // Lap totals count timer seconds. Place the lap on the elapsed timeline used by TCX and FIT samples.
  const atTimer = (t: number) => timer ? timeAtDistance(timer, elapsed, t) : t;
  let lapStart = 0;
  const laps: RecordingLap[] = (Array.isArray(detail.laps) ? (detail.laps as Record<string, unknown>[]) : []).flatMap((lap) => {
    const seconds = finite(lap.durationS);
    if (seconds === undefined || !(seconds > 0)) return [];
    const out: RecordingLap = {
      start: atTimer(lapStart), seconds, elapsed: atTimer(lapStart + seconds) - atTimer(lapStart), meters: finite(lap.distanceM), averageHR: finite(lap.avgHr), maxHR: finite(lap.maxHr),
      averageCadence: finite(lap.cadence) === undefined ? undefined : finite(lap.cadence)! / perLeg, ascent: finite(lap.elevationM),
    };
    lapStart += seconds;
    return [out];
  });
  const track = (Array.isArray(detail.route) ? (detail.route as unknown[]) : []).flatMap((p): RoutePoint[] => {
    if (!Array.isArray(p)) return [];
    const lat = finite(p[0]), lon = finite(p[1]);
    return lat === undefined || lon === undefined ? [] : [{ latitude: lat, longitude: lon }];
  });
  if (samples.length === 0 && track.length === 0) return null;
  return { samples, laps, track, start: activity.start, full: false };
}

/** Which formats a recording can be written as. */
export function formatsFor(recording: Recording | null): ExportFormat[] {
  if (!recording) return [];
  const timed = recording.samples.length > 0;
  const route = recording.track.length > 1;
  return EXPORT_FORMATS.filter((f) => !f.fromCoros).map((f) => f.format).filter((f) => (f === "gpx" || f === "kml" ? route : timed));
}

// ------------------------------------------------------------------ helpers

const xml = (s: string): string => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[c]!);
const iso = (unix: number): string => new Date(Math.round(unix * 1000)).toISOString().replace(/\.000Z$/, "Z");
/** Shortest exact text for a number: no float noise beyond what was measured. */
const num = (v: number, places = 7): string => String(Number(v.toFixed(places)));
const encode = (text: string): Uint8Array => new TextEncoder().encode(text);

const TCX_SPORT = (sport: Sport): string =>
  usesPace(sport) ? "Running" : ["ride", "indoorRide", "mountainBike", "gravelRide", "eBike"].includes(sport) || sport.toLowerCase().includes("ride") || sport.toLowerCase().includes("bike") ? "Biking" : "Other";

// --------------------------------------------------------------------- FIT

/** A FIT file from a recording that didn't come as one (C-LINK's copy), through the watch's FIT writer. */
export function fitFromRecording(r: Recording, a: ExportActivity): Uint8Array {
  const ts = (elapsed: number) => Math.round(r.start + elapsed);
  const last = r.samples[r.samples.length - 1];
  const elapsedSec = last?.timer != null ? last.elapsed : a.durationS ?? last?.elapsed ?? 0;
  const timerSec = Math.min(elapsedSec, last?.timer ?? a.durationS ?? elapsedSec);
  // A regenerated file must keep pauses in the session and in the event stream. The saved copy only
  // resolves the stopped time between successive samples, so close each pause at the later sample.
  const activeWindows: Session["activeWindows"] = [];
  let lower = ts(0);
  for (let i = 1; i < r.samples.length; i++) {
    const prev = r.samples[i - 1], next = r.samples[i];
    if (prev.timer == null || next.timer == null) continue;
    const stop = ts(prev.elapsed + next.timer - prev.timer);
    if (stop >= ts(next.elapsed)) continue;
    if (stop > lower) activeWindows.push({ lower, upper: stop });
    lower = ts(next.elapsed);
  }
  if (ts(elapsedSec) > lower) activeWindows.push({ lower, upper: ts(elapsedSec) });
  const samples: Sample[] = r.samples.map((s) => ({
    ts: ts(s.elapsed), lat: s.latitude, lon: s.longitude, alt: s.altitude, dist: s.distance, speed: s.speed, hr: s.heartRate,
    cadence: s.cadence === undefined ? undefined : Math.round(s.cadence), power: s.power,
  }));
  const laps: Lap[] = r.laps.map((lap, index) => ({
    index, startTs: ts(lap.start), elapsedSec: lap.elapsed ?? lap.seconds, timerSec: lap.seconds, distanceM: lap.meters ?? 0, calories: 0,
    avgHr: lap.averageHR, maxHr: lap.maxHR, avgCadence: lap.averageCadence === undefined ? undefined : Math.round(lap.averageCadence),
    avgPower: lap.averagePower, maxPower: lap.maxPower, ascentM: lap.ascent ?? 0, descentM: lap.descent ?? 0, dynamics: {},
  }));
  const session: Session = {
    watchActivityId: a.id, sportType: a.sportCode ?? 0, deviceSportType: a.sportCode ?? 0,
    startTs: Math.round(r.start), endTs: ts(elapsedSec), elapsedSec, timerSec,
    distanceM: a.distanceM ?? last?.distance ?? 0, calories: a.calories ?? 0, avgHr: a.avgHr, maxHr: a.maxHr,
    ascentM: 0, descentM: 0, dynamics: {}, activeWindows,
    laps, samples,
  };
  return writeFit(session);
}

// --------------------------------------------------------------------- GPX

export function toGpx(r: Recording, a: ExportActivity): string {
  const points = r.track.map((p) => {
    const ext = p.heartRate !== undefined
      ? `<extensions><gpxtpx:TrackPointExtension><gpxtpx:hr>${Math.round(p.heartRate)}</gpxtpx:hr></gpxtpx:TrackPointExtension></extensions>`
      : "";
    const ele = p.altitude !== undefined ? `<ele>${num(p.altitude, 2)}</ele>` : "";
    const time = p.elapsed !== undefined ? `<time>${iso(r.start + p.elapsed)}</time>` : "";
    return `<trkpt lat="${num(p.latitude)}" lon="${num(p.longitude)}">${ele}${time}${ext}</trkpt>`;
  });
  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<gpx version="1.1" creator="C-LINK" xmlns="http://www.topografix.com/GPX/1/1" xmlns:gpxtpx="http://www.garmin.com/xmlschemas/TrackPointExtension/v1">`,
    `<metadata><name>${xml(a.name)}</name><time>${iso(r.start)}</time></metadata>`,
    `<trk><name>${xml(a.name)}</name><type>${xml(a.sport)}</type><trkseg>`,
    ...points,
    `</trkseg></trk></gpx>`,
    "",
  ].join("\n");
}

// --------------------------------------------------------------------- TCX

export function toTcx(r: Recording, a: ExportActivity): string {
  const perLeg = usesPace(a.sport);
  const point = (s: RecordingSample) => [
    `<Trackpoint><Time>${iso(r.start + s.elapsed)}</Time>`,
    s.latitude !== undefined && s.longitude !== undefined ? `<Position><LatitudeDegrees>${num(s.latitude)}</LatitudeDegrees><LongitudeDegrees>${num(s.longitude)}</LongitudeDegrees></Position>` : "",
    s.altitude !== undefined ? `<AltitudeMeters>${num(s.altitude, 2)}</AltitudeMeters>` : "",
    s.distance !== undefined ? `<DistanceMeters>${num(s.distance, 2)}</DistanceMeters>` : "",
    s.heartRate !== undefined ? `<HeartRateBpm><Value>${Math.round(s.heartRate)}</Value></HeartRateBpm>` : "",
    // TCX's Cadence is a bike's crank turns; a run's goes in RunCadence, per leg as FIT has it.
    s.cadence !== undefined && !perLeg ? `<Cadence>${Math.round(s.cadence)}</Cadence>` : "",
    s.speed !== undefined || s.power !== undefined || (s.cadence !== undefined && perLeg)
      ? `<Extensions><ns3:TPX>${s.speed !== undefined ? `<ns3:Speed>${num(s.speed, 3)}</ns3:Speed>` : ""}${s.cadence !== undefined && perLeg ? `<ns3:RunCadence>${Math.round(s.cadence)}</ns3:RunCadence>` : ""}${s.power !== undefined ? `<ns3:Watts>${Math.round(s.power)}</ns3:Watts>` : ""}</ns3:TPX></Extensions>`
      : "",
    `</Trackpoint>`,
  ].join("");
  // One lap for the whole when the recording has none.
  const laps: RecordingLap[] = r.laps.length ? r.laps : [{ start: 0, seconds: r.samples.at(-1)?.timer ?? a.durationS ?? r.samples.at(-1)?.elapsed ?? 0, meters: a.distanceM, averageHR: a.avgHr, maxHR: a.maxHr }];
  const body = laps.map((lap, i) => {
    const end = i + 1 < laps.length ? laps[i + 1].start : Infinity;
    const inLap = r.samples.filter((s) => s.elapsed >= lap.start && s.elapsed < end);
    return [
      `<Lap StartTime="${iso(r.start + lap.start)}">`,
      `<TotalTimeSeconds>${num(lap.seconds, 3)}</TotalTimeSeconds>`,
      `<DistanceMeters>${num(lap.meters ?? 0, 2)}</DistanceMeters>`,
      i === 0 && a.calories !== undefined && laps.length === 1 ? `<Calories>${Math.round(a.calories)}</Calories>` : `<Calories>0</Calories>`,
      lap.averageHR !== undefined ? `<AverageHeartRateBpm><Value>${Math.round(lap.averageHR)}</Value></AverageHeartRateBpm>` : "",
      lap.maxHR !== undefined ? `<MaximumHeartRateBpm><Value>${Math.round(lap.maxHR)}</Value></MaximumHeartRateBpm>` : "",
      `<Intensity>Active</Intensity><TriggerMethod>Manual</TriggerMethod>`,
      `<Track>${inLap.map(point).join("")}</Track>`,
      `</Lap>`,
    ].join("");
  });
  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<TrainingCenterDatabase xmlns="http://www.garmin.com/xmlschemas/TrainingCenterDatabase/v2" xmlns:ns3="http://www.garmin.com/xmlschemas/ActivityExtension/v2">`,
    `<Activities><Activity Sport="${TCX_SPORT(a.sport)}"><Id>${iso(r.start)}</Id><Notes>${xml(a.name)}</Notes>`,
    ...body,
    `</Activity></Activities></TrainingCenterDatabase>`,
    "",
  ].join("\n");
}

// --------------------------------------------------------------------- KML

export function toKml(r: Recording, a: ExportActivity): string {
  const coords = r.track.map((p) => `${num(p.longitude)},${num(p.latitude)}${p.altitude !== undefined ? `,${num(p.altitude, 2)}` : ""}`).join(" ");
  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>${xml(a.name)}</name>`,
    `<Style id="track"><LineStyle><color>ff3fa553</color><width>4</width></LineStyle></Style>`,
    `<Placemark><name>${xml(a.name)}</name><TimeStamp><when>${iso(r.start)}</when></TimeStamp><styleUrl>#track</styleUrl>`,
    `<LineString><tessellate>1</tessellate><altitudeMode>clampToGround</altitudeMode><coordinates>${coords}</coordinates></LineString></Placemark>`,
    `</Document></kml>`,
    "",
  ].join("\n");
}

// --------------------------------------------------------------------- CSV

export const RECORD_COLUMNS = [
  "timestamp_utc", "elapsed_s", "distance_m", "latitude", "longitude", "altitude_m", "heart_rate_bpm", "speed_m_s", "pace_s_per_km",
  "cadence_spm", "power_w", "temperature_c", "vertical_oscillation_mm", "ground_contact_ms", "stride_length_mm",
] as const;

const cell = (v: number | string | undefined): string => {
  if (v === undefined) return "";
  const s = typeof v === "number" ? num(v, 6) : v;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** A row a sample, RFC 4180 with CRLF lines. Cadence is steps (both feet) a minute for sports on foot, else rpm. */
export function toRecordsCsv(r: Recording, a: ExportActivity): string {
  const both = usesPace(a.sport) ? 2 : 1;
  const rows = r.samples.map((s) => [
    iso(r.start + s.elapsed), s.elapsed, s.distance, s.latitude, s.longitude, s.altitude, s.heartRate, s.speed,
    s.speed !== undefined && s.speed > 0.2 ? 1000 / s.speed : undefined,
    s.cadence === undefined ? undefined : s.cadence * both, s.power,
    // FIT keeps temperature as a signed byte.
    s.temperature === undefined ? undefined : s.temperature > 127 ? s.temperature - 256 : s.temperature,
    s.verticalOscillation, s.groundContact, s.stepLength,
  ].map(cell).join(","));
  return [RECORD_COLUMNS.join(","), ...rows].join("\r\n") + "\r\n";
}

// -------------------------------------------------------------------- whole

/** The file's bytes; null when this recording can't be written as `format`. */
export function exportBytes(format: ExportFormat, source: ExportSource, a: ExportActivity): Uint8Array | null {
  if (formatInfo(format).fromCoros) return null;
  if (format === "fit" && source.kind === "fit" && !source.trim) return source.fit;
  const r = recordingOf(source, a);
  if (!r || !formatsFor(r).includes(format)) return null;
  switch (format) {
    case "fit": return fitFromRecording(r, a);
    case "gpx": return encode(toGpx(r, a));
    case "tcx": return encode(toTcx(r, a));
    case "kml": return encode(toKml(r, a));
    // A byte-order mark, so spreadsheet apps read UTF-8.
    case "csv": return encode("﻿" + toRecordsCsv(r, a));
    case "coros-csv": return null;
  }
}

// -------------------------------------------------------------------- names

/** A name safe on every system: no path or reserved characters, no trailing dots or spaces, at most `max` long. */
export function safeName(name: string, max = 120): string {
  const cleaned = name
    .normalize("NFC")
    .replace(/[\u0000-\u001f\u007f<>:"/\\|?*]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[. ]+$/, "");
  const chars = Array.from(cleaned);
  const short = (chars.length > max ? chars.slice(0, max).join("") : cleaned).trim().replace(/[. ]+$/, "");
  return /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(short) ? `${short}_` : short;
}

const two = (n: number) => String(n).padStart(2, "0");
/** `YYYY-MM-DD` on this computer's calendar. */
export const localDay = (unix: number): string => {
  const d = new Date(unix * 1000);
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
};

/** The save dialog's suggestion: the activity's name (at most 120 characters), else `activity-<id>`. */
export const suggestedName = (a: ExportActivity, format: ExportFormat): string =>
  `${safeName(a.name) || `activity-${safeName(a.id)}`}.${formatInfo(format).extension}`;

/**
 * A file in a folder export: `YYYY-MM-DD_<name>_<id>.<ext>`, as CorosLink's backup named them. COROS's CSV ends
 * `_coros.csv`, so it and C-LINK's CSV of one activity can share a folder.
 */
export const backupName = (a: ExportActivity, format: ExportFormat): string =>
  `${localDay(a.start)}_${safeName(a.name, 80) || "activity"}_${safeName(a.id, 40)}${formatInfo(format).fromCoros ? "_coros" : ""}.${formatInfo(format).extension}`;
