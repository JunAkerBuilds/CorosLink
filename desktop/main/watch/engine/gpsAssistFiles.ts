// COROS's GPS assistance files ("cep"), as the phone app sends them: Airoha ELPO (PACE 4 Pro, PACE 3, a PACE 4 that
// reports ELPO) and Synaptics LTO with its RTO short-term ephemeris (PACE Pro, APEX 4, a PACE 4 that reports LTO).
// Rewritten from CorosLink's corosWatchCep.ts.
//
// COROS lists the newest files at epo.coros.com/cep/query (no sign-in; only a random number is sent) by `type`, each
// with a link on s3.coros.com, an MD5 and a timestamp. A file is a run of sections filling it exactly, each a 16-byte
// header {u32 start (seconds since 2014-01-01 UTC), u32 duration (seconds), u32 payload length, u8 section type,
// u8 subtype, u16 0} and its payload. It goes over SendFile whole, inside the watch's "HF" header (the first section's
// start as its time), with the start hour (since 2014) in the 3 extra bytes of every block header. The watch checks
// the HF header and both CRCs before it uses the file.
//
// Which file goes where follows what the watch reports (gpsAssist.ts). Firmware 3.2008.0:
// - ELPO, file 13: read as sections 5, 4 and 3. A PACE 4 (hardware variant 1) and the PACE 4 Pro report 144 hours, so
//   the 6-day file. The PACE 3 reports 72 hours (the 3-day file) and takes the next 96 as a second file, 68.
// - LTO, file 13, and RTO, file 70: the payload goes to the receiver, which refuses data that has run out; LTO must
//   cover 24 hours or more, RTO less.
// - Files 13, 68 and 70 take at most 256 KB. No model checks the subtype; C-LINK does.
import { createHash, randomInt } from "node:crypto";
import { CorosError } from "./bytes";
import { encodeDataFile, SATELLITE_FILE_LIMIT } from "./dataFile";
import { COROS_EPOCH } from "./systemBind";

export type CepFormat = "elpo" | "elpo-ahead" | "synaptics-lto" | "synaptics-rto";

export interface CepSpec {
  format: CepFormat;
  /** `type` in cep/query. */
  serverType: number;
  /** SendFile id. */
  fileId: number;
  /** Section types the file holds, the first one first. */
  sections: readonly number[];
  /** Subtype every section carries. */
  subtype: number;
  /** Hours the first section covers. */
  hours: number;
  /** How long a downloaded file is used before COROS is asked for a newer one. */
  refreshMs: number;
}

const ELPO_SECTIONS = [5, 4, 3] as const;
const SIX_HOURS = 6 * 3_600_000;

/** The COROS files C-LINK sends, by cep/query type. */
export const CEP_FILES: Readonly<Record<number, CepSpec>> = {
  /** ELPO_3: 72 hours from today. */
  61: { format: "elpo", serverType: 61, fileId: 13, sections: ELPO_SECTIONS, subtype: 1, hours: 72, refreshMs: SIX_HOURS },
  /** ELPO_7 (the "6day" file): 144 hours from today. */
  62: { format: "elpo", serverType: 62, fileId: 13, sections: ELPO_SECTIONS, subtype: 1, hours: 144, refreshMs: SIX_HOURS },
  /** ELPO_4: orbits from 72 hours ahead, the second file. */
  63: { format: "elpo-ahead", serverType: 63, fileId: 68, sections: ELPO_SECTIONS, subtype: 1, hours: 72, refreshMs: SIX_HOURS },
  /** SYNA_LTO: 168 hours. */
  82: { format: "synaptics-lto", serverType: 82, fileId: 13, sections: [6], subtype: 2, hours: 168, refreshMs: SIX_HOURS },
  /** SYNA_RTO: a 4-hour ephemeris, renewed through the day. */
  81: { format: "synaptics-rto", serverType: 81, fileId: 70, sections: [6], subtype: 3, hours: 4, refreshMs: 3_600_000 },
};

/**
 * The app's satellite-file table: cep/query type, duration (hours), file type, data type, file index. The EPO_GR rows
 * (51–53) are here so that a watch asking for them is matched, and then sent nothing.
 */
const APP_FILES: readonly (readonly [number, number, number, number, number])[] = [
  [51, 72, 0, 1, 0], [52, 144, 0, 1, 0], [53, 360, 0, 1, 0],
  [61, 72, 2, 1, 0], [62, 168, 2, 1, 0], [63, 96, 2, 1, 1],
  [81, 4, 0x10001, 1, 0], [82, 168, 3, 1, 0],
];

/**
 * The file for what the watch reports, picked as the app picks it: an exact duration match, else the 144- or 168-hour
 * file of that kind, else its first. Undefined for a file C-LINK doesn't send.
 */
export function cepFileFor(durationHours: number, fileType: number, epoType: number, index: number): CepSpec | undefined {
  const anyIndex = APP_FILES.filter(([, , file, data]) => file === fileType && data === epoType);
  const kind = anyIndex.filter(([, , , , slot]) => slot === index);
  const prefer = (rows: typeof kind) => rows.find(([, hours]) => hours === 144 || hours === 168) ?? rows[0];
  const row = kind.find(([, hours]) => hours === durationHours) ?? prefer(kind) ?? prefer(anyIndex);
  return row ? CEP_FILES[row[0]] : undefined;
}

/** The HF header counts toward the watch's 256 KB. */
const MAX_BODY_BYTES = SATELLITE_FILE_LIMIT - 16;
const MAX_INDEX_BYTES = 64 * 1024;
const CEP_INDEX = "https://epo.coros.com/cep/query";
/** Seconds from GPS time 0 to the watch's 2014 epoch, as the watch adds them. */
const GPS_TO_WATCH_EPOCH = COROS_EPOCH - 315_964_800;
/** ELPO section 5: per 6-hour segment, 56 satellite records of 72 bytes, each stamped with the segment's GPS hour. */
const ELPO_SEGMENT_BYTES = 56 * 72;

export interface CepFile {
  format: CepFormat;
  serverType: number;
  /** The file as COROS serves it (sections only, no HF header). */
  data: Buffer;
  /** Start of the first section, seconds since 2014-01-01 UTC. */
  startSeconds: number;
  /** The same in hours, as the watch reports it. */
  startHour: number;
  /** Hours the first section covers. */
  hours: number;
}

/** Hours since 2014-01-01 UTC, the watch's count for this data. */
export const watchHour = (unixMs: number): number => Math.floor((unixMs / 1000 - COROS_EPOCH) / 3600);
export const unixMsOfWatchHour = (hour: number): number => (COROS_EPOCH + hour * 3600) * 1000;

const damaged = () => new CorosError("The satellite data isn't in the expected format.");

/** Checks a file against its format: whole sections of the expected types, and (ELPO) every satellite record stamped with its segment's hour. */
export function parseCepFile(bytes: Buffer, spec: CepSpec): CepFile {
  if (bytes.length < 17 || bytes.length > MAX_BODY_BYTES) throw damaged();
  const seen = new Set<number>();
  let first: { start: number; seconds: number; offset: number; length: number } | undefined;
  for (let offset = 0; offset < bytes.length;) {
    if (offset + 16 > bytes.length) throw damaged();
    const start = bytes.readUInt32LE(offset), seconds = bytes.readUInt32LE(offset + 4), length = bytes.readUInt32LE(offset + 8);
    const type = bytes[offset + 12];
    if (!length || offset + 16 + length > bytes.length || bytes[offset + 13] !== spec.subtype || bytes.readUInt16LE(offset + 14) !== 0 ||
        !spec.sections.includes(type) || seen.has(type) || (!first && type !== spec.sections[0]) || !start || !seconds) throw damaged();
    seen.add(type);
    first ??= { start, seconds, offset: offset + 16, length };
    offset += 16 + length;
  }
  if (!first || first.seconds !== spec.hours * 3600) throw damaged();
  if (spec.sections === ELPO_SECTIONS) {
    if (first.start % 3600 || first.length !== (spec.hours / 6) * ELPO_SEGMENT_BYTES) throw damaged();
    const firstGpsHour = (first.start + GPS_TO_WATCH_EPOCH) / 3600;
    for (let record = 0; record * 72 < first.length; record++) {
      const hour = firstGpsHour + Math.floor((record * 72) / ELPO_SEGMENT_BYTES) * 6;
      if (bytes.readUIntLE(first.offset + record * 72, 3) !== hour) throw new CorosError("The satellite data is out of order.");
    }
  }
  return { format: spec.format, serverType: spec.serverType, data: Buffer.from(bytes), startSeconds: first.start, startHour: Math.floor(first.start / 3600), hours: spec.hours };
}

/** The app's rule: send when COROS's file starts later than the data the watch reports. A file that has run out is never sent. */
export function cepFileIsNewer(watchStartHour: number | undefined, file: Pick<CepFile, "startHour" | "hours">, nowHour: number): boolean {
  if (file.startHour + file.hours <= nowHour) return false;
  return file.startHour > (watchStartHour ?? 0);
}

/** What goes over SendFile: the file in an HF header carrying its start time, and the start hour for the block headers. */
export function cepTransfer(file: CepFile): { fileId: number; bytes: Buffer; extra: [number, number, number] } {
  const spec = CEP_FILES[file.serverType];
  if (!spec || spec.format !== file.format) throw new CorosError("Unknown satellite data.");
  const bytes = encodeDataFile(file.data, spec.fileId, new Date((COROS_EPOCH + file.startSeconds) * 1000));
  if (bytes.length > SATELLITE_FILE_LIMIT) throw new CorosError("The satellite data is larger than the watch takes.");
  const hour = file.startHour;
  return { fileId: spec.fileId, bytes, extra: [hour & 0xff, (hour >> 8) & 0xff, (hour >> 16) & 0xff] };
}

const noAnswer = () => new CorosError("The satellite-data server didn't answer.");
const noData = () => new CorosError("The satellite-data server sent no data.");

async function get(url: string | URL, timeoutMs: number, fetchImpl: typeof fetch): Promise<Response> {
  try { return await fetchImpl(url, { signal: AbortSignal.timeout(timeoutMs) }); } catch { throw noAnswer(); }
}

/** A response body, refused (and the rest left unread) once it is larger than `maxBytes`, so a misbehaving server can't fill memory. */
async function readCapped(response: Response, maxBytes: number): Promise<Buffer> {
  const tooLarge = () => new CorosError("The satellite data is larger than expected.");
  if (Number(response.headers.get("content-length") ?? NaN) > maxBytes) {
    await response.body?.cancel().catch(() => undefined);
    throw tooLarge();
  }
  if (!response.body) return Buffer.from(await response.arrayBuffer());
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    let part: Awaited<ReturnType<typeof reader.read>>;
    try { part = await reader.read(); } catch { throw noAnswer(); }
    if (part.done) break;
    total += part.value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw tooLarge();
    }
    chunks.push(part.value);
  }
  return Buffer.concat(chunks);
}

export interface CepIndexEntry { type: number; url: string; md5: string; timestamp: number }

/** The newest files COROS has, by type. No account; nothing about the athlete is sent. */
export async function fetchCepIndex(fetchImpl: typeof fetch = fetch): Promise<CepIndexEntry[]> {
  // The app adds a random number so that no cache answers with an old list.
  const response = await get(`${CEP_INDEX}?r=${randomInt(1, 2 ** 47)}`, 20_000, fetchImpl);
  if (!response.ok) throw new CorosError(`The satellite-data server isn't available right now (error ${response.status}).`);
  let body: unknown;
  try { body = JSON.parse((await readCapped(response, MAX_INDEX_BYTES)).toString("utf8")); } catch (error) {
    if (error instanceof SyntaxError) throw noData();
    throw error;
  }
  const data = body && typeof body === "object" ? (body as { data?: unknown }).data : undefined;
  if (!Array.isArray(data)) throw noData();
  return data.flatMap((item: unknown) => {
    const entry = item as Partial<CepIndexEntry> | null;
    return entry && typeof entry === "object" && Number.isSafeInteger(entry.type) && typeof entry.url === "string" &&
      typeof entry.md5 === "string" && /^[0-9a-f]{32}$/i.test(entry.md5) && Number.isFinite(entry.timestamp)
      ? [{ type: entry.type as number, url: entry.url, md5: entry.md5.toLowerCase(), timestamp: entry.timestamp as number }]
      : [];
  });
}

/** Downloads the newest file of one format and checks it: link, size, MD5, format, and its start against the list's timestamp. */
export async function fetchCepFile(spec: CepSpec, fetchImpl: typeof fetch = fetch, index?: CepIndexEntry[]): Promise<CepFile> {
  const entry = (index ?? await fetchCepIndex(fetchImpl)).find((item) => item.type === spec.serverType);
  if (!entry) throw noData();
  const badLink = () => new CorosError("The satellite-data server sent an unexpected download link.");
  let link: URL;
  try { link = new URL(entry.url); } catch { throw badLink(); }
  if (link.protocol !== "https:" || !/(^|\.)coros\.com$/.test(link.hostname)) throw badLink();
  const response = await get(link, 60_000, fetchImpl);
  if (!response.ok) throw new CorosError(`Satellite data couldn't be downloaded (error ${response.status}).`);
  const bytes = await readCapped(response, MAX_BODY_BYTES);
  if (createHash("md5").update(bytes).digest("hex") !== entry.md5) throw new CorosError("The satellite data was damaged during download.");
  const file = parseCepFile(bytes, spec);
  // The list dates each file by its start (ELPO, LTO) or its creation a few seconds later (RTO); a file far from that is not the one listed.
  if (Math.abs(file.startSeconds - (entry.timestamp - COROS_EPOCH)) > 2 * 86_400) throw damaged();
  return file;
}
