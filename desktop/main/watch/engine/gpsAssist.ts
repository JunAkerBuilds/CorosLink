// The watch's GPS assistance (satellite data): what it reports it holds, read as the COROS app reads it, and the
// top-up a sync sends. Rewritten from CorosLink's corosWatchGpsAssist.ts and localSync/satelliteSync.ts.
//
// The watch says what it holds in two places:
// 1. The SystemBind reply (17 bytes). Byte 0 holds the bind version in its high nibble; bytes 11–14 are the
//    satellite-data word: from version 4, a 24-bit start hour, 3-bit data type and 5-bit chip type (144 hours of
//    data); before, a 24-bit start hour, a 6-bit count of 6-hour blocks, then 1-bit type and chip.
// 2. Settings type 13 (FW_INFO), which the app reads right after binding and which wins whenever it reports a
//    duration: file type, data type, 6-hour block count and start hour, a second file, and the short-term ephemeris.
//
// File type: 0 MediaTek/Airoha EPO (data type 0 GPS only, 1 all systems), 1 Sony, 2 Airoha ELPO, 3 Synaptics LTO.
//
// Firmware 3.2008.0 of the five checked models answers the bind with version 3 and the type bit set, so the bind
// alone can't name the receiver: settings type 13 does. The PACE 4 picks by its hardware variant (0 EPO, 1 ELPO,
// 2 LTO, 3 Sony); the PACE 4 Pro and PACE 3 always say ELPO, the PACE Pro and APEX 4 LTO with an RTO ephemeris.
//
// Not sent: Sony and EPO data (a PACE 4 of hardware variant 0 reports none, and no file it would load is known).
import { CorosError } from "./bytes";
import { BLOCK_BYTES, blockHeader } from "./dataFile";
import { cepFileFor, cepFileIsNewer, cepTransfer, unixMsOfWatchHour, watchHour, type CepFile, type CepFormat, type CepSpec } from "./gpsAssistFiles";
import { targetOf } from "./models";
import type { WatchSession } from "./session";
import { decodeSettings, SETTINGS_GET, settingsRequest } from "./settings";

/** Settings type 13. */
export const FW_INFO = 13;
/** Marks an ephemeris file type, as the app stores it. */
const EPHEMERIS = 0x10000;

export type SatelliteFormat = "mtk-epo" | "airoha-epo" | "sony" | "elpo" | "synaptics-lto" | "unknown";

export interface GpsAssistance {
  format: SatelliteFormat;
  fileType: number;
  /** 0 GPS only, 1 all systems. */
  dataType: number;
  /** How long the loaded data covers, in hours (the firmware reports a fixed figure per receiver). */
  durationHours: number;
  /** Start of the loaded data, as the watch counts it (hours; 0 when it holds none). */
  startHour: number;
  /** The second file (ELPO from 72 hours ahead, SendFile 68): start in hours since 2014. */
  second?: { startHour: number; durationHours: number };
  /** Short-term ephemeris (Synaptics RTO, SendFile 70): start in hours since 2014. */
  ephemeris?: { fileType: number; dataType: number; startHour: number; durationHours: number };
  source: "bind" | "settings";
}

/** The format the app picks for a file type and data type. */
export function satelliteFormat(fileType: number, dataType: number): SatelliteFormat {
  switch (fileType) {
    case 0: return dataType === 0 ? "mtk-epo" : dataType === 1 ? "airoha-epo" : "unknown";
    case 1: return "sony";
    case 2: return dataType === 1 ? "elpo" : "unknown";
    case 3: return dataType === 1 ? "synaptics-lto" : "unknown";
    default: return "unknown";
  }
}

/** From an accepted 17-byte SystemBind reply; null for anything else. */
export function bindAssistance(reply: Uint8Array | null): GpsAssistance | null {
  if (reply?.length !== 17) return null;
  const word = Buffer.from(reply).readUInt32LE(11);
  const v4 = reply[0] >> 4 >= 4;
  const dataType = v4 ? (word >>> 24) & 7 : (word >>> 30) & 1;
  const fileType = v4 ? (word >>> 27) & 31 : (word >>> 31) & 1;
  return { format: satelliteFormat(fileType, dataType), fileType, dataType, durationHours: v4 ? 144 : ((word >>> 24) & 63) * 6, startHour: word & 0xffffff, source: "bind" };
}

/**
 * Settings type 13 (the bytes after its type and length), packed little-endian: block_size_ratio, watchface_version,
 * map_version, gps_epo_duration (6-hour blocks), gps_epo_type, gps_epo_file_type, gps_epo_duration2,
 * u32 gps_epo_start_hour, u32 gps_epo_start_hour2, then gps_eph_type, gps_eph_file_type, u32 gps_eph_start_hour,
 * gps_eph_duration (hours). As in the app, a reply without an EPO duration leaves the bind's figures in place.
 */
export function settingsAssistance(bind: GpsAssistance | null, payload: Uint8Array): GpsAssistance | null {
  const p = Buffer.from(payload);
  if (p.length < 15 || p[3] === 0) return bind;
  const dataType = p[4], fileType = p[5];
  return {
    format: satelliteFormat(fileType, dataType), fileType, dataType, durationHours: p[3] * 6, startHour: p.readUInt32LE(7),
    ...(p[6] > 0 ? { second: { startHour: p.readUInt32LE(11), durationHours: p[6] * 6 } } : {}),
    ...(p.length >= 22 && p[21] > 0 ? { ephemeris: { dataType: p[15], fileType: p[16] | EPHEMERIS, startHour: p.readUInt32LE(17), durationHours: p[21] } } : {}),
    source: "settings",
  };
}

/**
 * The models (models.ts ids) whose firmware was checked for each format. A file goes only to a model in its list:
 * the PACE Pro has a Synaptics receiver taking LTO, the PACE 4 Pro an Airoha one taking ELPO, and so on.
 */
export const FORMAT_MODELS: Readonly<Record<CepFormat, ReadonlySet<string>>> = {
  elpo: new Set(["pace-4", "pace-4-pro", "pace-3"]),
  "elpo-ahead": new Set(["pace-3"]),
  "synaptics-lto": new Set(["pace-4", "pace-pro", "apex-4"]),
  "synaptics-rto": new Set(["pace-4", "pace-pro", "apex-4"]),
};

const takesAny = (model: string | undefined): boolean => model !== undefined && Object.values(FORMAT_MODELS).some((models) => models.has(model));

/**
 * The COROS files this watch takes, in the order the app sends them (ephemeris, the main file, the second file): the
 * files picked from what it reports, each with the start of the data it holds in that slot. Empty for anything else.
 */
export function satelliteFilesFor(assist: GpsAssistance | null, model: string | undefined): { spec: CepSpec; watchStartHour: number }[] {
  if (!assist || model === undefined) return [];
  const slots: [CepSpec | undefined, number][] = [];
  const { ephemeris, second } = assist;
  if (ephemeris) slots.push([cepFileFor(ephemeris.durationHours, ephemeris.fileType, ephemeris.dataType, 0), ephemeris.startHour]);
  slots.push([cepFileFor(assist.durationHours, assist.fileType, assist.dataType, 0), assist.startHour]);
  if (second) slots.push([cepFileFor(second.durationHours, assist.fileType, assist.dataType, 1), second.startHour]);
  return slots.flatMap(([spec, watchStartHour]) => (spec && FORMAT_MODELS[spec.format].has(model) ? [{ spec, watchStartHour }] : []));
}

/** What the watch reports now: settings type 13, else the bind reply. Read-only. */
export function readGpsAssistance(session: WatchSession): Promise<GpsAssistance | null> {
  session.requireAuthenticated();
  return session.exclusively(async () => {
    const bind = bindAssistance(session.bindReply);
    const payload = decodeSettings(await session.link.exchange(SETTINGS_GET, settingsRequest([FW_INFO]), 20)).get(FW_INFO);
    return payload?.length ? settingsAssistance(bind, payload) : bind;
  });
}

/**
 * Sends one COROS file whole, in 4 KB blocks, the start hour in every block header. A transfer that stops partway
 * drops the link, as route sends do; the watch's CRC check keeps it from using a partial file.
 */
export function sendSatelliteFile(session: WatchSession, file: CepFile): Promise<void> {
  session.requireAuthenticated();
  const model = targetOf(session.link.info)?.id;
  if (model === undefined || !FORMAT_MODELS[file.format].has(model)) throw new CorosError("Not available on this watch.");
  const { fileId, bytes, extra } = cepTransfer(file);
  return session.exclusively(async () => {
    let offset = 0;
    try {
      while (offset < bytes.length) {
        const block = bytes.subarray(offset, Math.min(offset + BLOCK_BYTES, bytes.length));
        await session.link.sendFileBlock(blockHeader(fileId, block, offset, bytes.length, extra), block, fileId);
        offset += block.length;
      }
    } catch (error) {
      if (offset > 0) await session.link.disconnect().catch(() => undefined);
      throw error;
    }
    session.satelliteSent.set(file.format, file.startHour);
  });
}

/** How long a sync waits for COROS's files, all together. */
const DOWNLOAD_WAIT_MS = 12_000;

export interface SatelliteSent {
  files: number;
  /** When the main file's data runs out (Unix ms), when one was sent. */
  coveredUntil?: number;
  /** The first file that couldn't be downloaded or sent. */
  problem?: string;
}

/**
 * Tops up the watch's GPS assistance, as the COROS app does. Each file the watch takes, in the app's order, is sent
 * when COROS has one that starts later than the data the watch holds in that slot and hasn't run out; it replaces that
 * data whole. A file already sent on this connection is not sent again.
 *
 * Each file stands on its own: one that can't be downloaded or sent doesn't keep the others from the watch (offline,
 * a kept LTO still goes when the RTO has run out). Null when the watch takes nothing C-LINK sends.
 *
 * The files are asked for together and waited on for `waitMs` in all, so a server that doesn't answer can't hold the
 * sync (and the watch's link) open; a download that comes later is kept for the next sync.
 */
export async function sendGpsAssistance(session: WatchSession, files: { file(spec: CepSpec): Promise<CepFile> }, now = Date.now(), waitMs = DOWNLOAD_WAIT_MS): Promise<SatelliteSent | null> {
  const model = targetOf(session.link.info)?.id;
  if (!takesAny(model)) return null;
  const planned = satelliteFilesFor(await readGpsAssistance(session), model);
  if (!planned.length) return null;
  const nowHour = watchHour(now);
  const result: SatelliteSent = { files: 0 };
  const late = new Promise<never>((_resolve, reject) => { setTimeout(() => reject(new CorosError("The satellite-data server didn't answer.")), waitMs).unref?.(); });
  late.catch(() => undefined);
  const asked = planned.map(({ spec }) => {
    const file = Promise.race([files.file(spec), late]);
    file.catch(() => undefined);
    return file;
  });
  for (const [i, { spec, watchStartHour }] of planned.entries()) {
    try {
      const file = await asked[i];
      const sent = session.satelliteSent.get(spec.format);
      if ((sent !== undefined && sent >= file.startHour) || !cepFileIsNewer(watchStartHour, file, nowHour)) continue;
      await sendSatelliteFile(session, file);
      result.files += 1;
      // The main file says how long the watch is covered (the ephemeris lasts hours; the second ELPO file continues the first).
      if (spec.fileId === 13) result.coveredUntil = unixMsOfWatchHour(file.startHour + file.hours);
    } catch (error) {
      result.problem ??= error instanceof Error ? error.message : String(error);
    }
  }
  return result;
}
