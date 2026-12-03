// GPS assistance, with CorosLink's checks carried over (its test-coros-watch-commands and test-local-only-data
// "satellite data" tests): what the watch reports, which COROS file each model takes, the checks a file passes before
// it is sent, what goes over SendFile, the kept copies, and a whole top-up over the stand-in watch. The files are
// synthetic, in the layout of the ones cep/query lists; no COROS data is kept in the repository.
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { crc16Ccitt, u32 } from "./bytes";
import { blockHeader } from "./dataFile";
import { bindAssistance, FORMAT_MODELS, FW_INFO, satelliteFilesFor, satelliteFormat, sendGpsAssistance, settingsAssistance } from "./gpsAssist";
import { CEP_FILES, cepFileFor, cepFileIsNewer, cepTransfer, fetchCepFile, fetchCepIndex, parseCepFile, unixMsOfWatchHour, watchHour, type CepSpec } from "./gpsAssistFiles";
import { GpsAssistStore } from "./gpsAssistStore";
import { fakeSession, FakeWatch } from "./watchData.fake";

const EPOCH = 1_388_534_400;
const GPS_TO_WATCH_EPOCH = EPOCH - 315_964_800;
const md5 = (bytes: Uint8Array) => createHash("md5").update(bytes).digest("hex");

function section(startSeconds: number, hours: number, type: number, subtype: number, payload: Buffer): Buffer {
  const header = Buffer.alloc(16);
  header.writeUInt32LE(startSeconds, 0); header.writeUInt32LE(hours * 3600, 4); header.writeUInt32LE(payload.length, 8);
  header[12] = type; header[13] = subtype;
  return Buffer.concat([header, payload]);
}

/** ELPO section 5: 56 records of 72 bytes per 6-hour segment, each stamped with its segment's GPS hour. */
function elpoRecords(startSeconds: number, hours: number): Buffer {
  const segments = hours / 6;
  const bytes = Buffer.alloc(segments * 56 * 72, 0x5a);
  const firstGpsHour = (startSeconds + GPS_TO_WATCH_EPOCH) / 3600;
  for (let record = 0; record < segments * 56; record++) {
    bytes.writeUIntLE(firstGpsHour + Math.floor(record / 56) * 6, record * 72, 3);
    bytes[record * 72 + 3] = (record % 56) + 1;
  }
  return bytes;
}

/** An ELPO file as COROS serves it (type 62 by default: 144 hours from `startHour`). */
function elpoFile(startHour: number, hours = 144): Buffer {
  const start = startHour * 3600;
  return Buffer.concat([section(start, hours, 5, 1, elpoRecords(start, hours)), section(start, 72, 4, 1, Buffer.alloc(300, 1)), section(start, 72, 3, 1, Buffer.alloc(200, 2))]);
}

/** A Synaptics LTO (subtype 2, 168 h) or RTO (subtype 3, 4 h) file. Their starts are not on the hour. */
const synapticsFile = (startSeconds: number, hours = 168, subtype = 2, size = 9000): Buffer => section(startSeconds, hours, 6, subtype, Buffer.alloc(size, subtype));

/** Settings type 13 as the firmware writes it (the bytes after type and length). */
function fwInfo(o: { blocks: number; fileType: number; blocks2?: number; start?: number; start2?: number; eph?: { type: number; fileType: number; start: number; hours: number }; extra?: number }): Buffer {
  const bytes = Buffer.alloc((o.eph ? 23 : 15) + (o.extra ?? 0));
  bytes[0] = 1; bytes[1] = 6; bytes[2] = 1;
  bytes[3] = o.blocks; bytes[4] = 1; bytes[5] = o.fileType; bytes[6] = o.blocks2 ?? 0;
  bytes.writeUInt32LE(o.start ?? 0, 7); bytes.writeUInt32LE(o.start2 ?? 0, 11);
  if (o.eph) { bytes[15] = o.eph.type; bytes[16] = o.eph.fileType; bytes.writeUInt32LE(o.eph.start, 17); bytes[21] = o.eph.hours; }
  return bytes;
}

/** An accepted 17-byte bind reply, bytes 11–14 the satellite-data word. */
function bindReply(version: number, word: number): Buffer {
  const bytes = Buffer.alloc(17);
  bytes[0] = (version << 4) | 1;
  bytes.writeUInt32LE(word >>> 0, 11);
  return bytes;
}

/** What the five models' 3.2008.0 firmware reports, by receiver. */
const REPORTS = {
  /** PACE 4 (hardware variant 1) and PACE 4 Pro: 24 blocks, ELPO, an ELPO ephemeris (file type 0) the app has no file for. */
  elpo: (start: number) => ({ bind: bindReply(3, start | (24 << 24) | (1 << 30)), settings: fwInfo({ blocks: 24, fileType: 2, start, eph: { type: 1, fileType: 0, start, hours: 4 }, extra: 9 }) }),
  /** PACE 3: 72 hours in file 13 and 96 more in file 68, no ephemeris. */
  elpoTwoFiles: (start: number, start2: number) => ({ bind: bindReply(3, start | (12 << 24) | (1 << 30)), settings: fwInfo({ blocks: 12, fileType: 2, blocks2: 16, start, start2 }) }),
  /** PACE Pro, APEX 4, PACE 4 (variant 2): LTO for 168 hours and RTO for 4. */
  lto: (start: number, ephStart: number) => ({ bind: bindReply(3, start | (28 << 24) | (1 << 30)), settings: fwInfo({ blocks: 28, fileType: 3, start, eph: { type: 1, fileType: 1, start: ephStart, hours: 4 } }) }),
  /** PACE 4 (variant 0): no figures; the bind says all systems, chip 0, and nothing loaded. */
  epo: () => ({ bind: bindReply(3, 1 << 30), settings: fwInfo({ blocks: 0, fileType: 0 }) }),
};
type Report = { bind: Buffer; settings: Buffer };

const CHECKED = ["pace-4", "pace-4-pro", "pace-pro", "apex-4", "pace-3"];
const read = (report: Report) => settingsAssistance(bindAssistance(report.bind), report.settings);
const files = (assist: ReturnType<typeof read>, model: string | undefined) => satelliteFilesFor(assist, model).map(({ spec, watchStartHour }) => [spec.serverType, spec.fileId, watchStartHour]);

describe("what the watch reports", () => {
  it("reads the chip and start from the bind reply", () => {
    const hour = watchHour(Date.UTC(2026, 9, 19));
    // Version 4: 24-bit hour, 3-bit type, 5-bit chip, 144 hours.
    expect(bindAssistance(bindReply(4, hour | (1 << 24) | (3 << 27)))).toEqual({ format: "synaptics-lto", fileType: 3, dataType: 1, durationHours: 144, startHour: hour, source: "bind" });
    expect(bindAssistance(bindReply(4, hour | (3 << 27)))?.format).toBe("unknown"); // LTO is always all-systems data
    expect(bindAssistance(bindReply(4, hour | (1 << 27)))?.format).toBe("sony");
    // Version 3: a 6-bit count of 6-hour blocks.
    expect(bindAssistance(bindReply(3, hour | (24 << 24)))).toMatchObject({ format: "mtk-epo", durationHours: 144 });
    expect(bindAssistance(Buffer.alloc(4))).toBeNull();
    expect(bindAssistance(null)).toBeNull();
  });

  it("sends EPO receivers nothing", () => {
    const hour = watchHour(Date.UTC(2026, 9, 19));
    // What 3.2008.0 of all five models sends in the bind reply: version 3, 24 blocks, the type bit set, chip bit 0.
    const firmware = bindAssistance(bindReply(3, hour | (24 << 24) | (1 << 30)));
    expect(firmware).toMatchObject({ format: "airoha-epo", dataType: 1, fileType: 0, durationHours: 144 });
    const gpsOnly = bindAssistance(bindReply(3, hour | (24 << 24)));
    for (const model of [...CHECKED, undefined]) {
      expect(satelliteFilesFor(firmware, model)).toEqual([]);
      expect(satelliteFilesFor(gpsOnly, model)).toEqual([]);
    }
  });

  it("names the receiver and the files from settings type 13, by model", () => {
    const today = watchHour(Date.UTC(2026, 9, 20, 9, 30));
    const start = today - 9;

    // ELPO (PACE 4 variant 1, PACE 4 Pro): 24 blocks = 144 hours, so the 6-day file (type 62) in file 13.
    const elpo = read(REPORTS.elpo(start));
    expect(elpo).toMatchObject({ format: "elpo", source: "settings", fileType: 2, dataType: 1, durationHours: 144, startHour: start });
    expect(elpo?.ephemeris?.fileType).toBe(0x10000); // an ELPO ephemeris type the app has no file for
    for (const model of ["pace-4", "pace-4-pro", "pace-3"]) expect(files(elpo, model)).toEqual([[62, 13, start]]);
    for (const model of ["pace-pro", "apex-4", "pace-2", undefined]) expect(files(elpo, model)).toEqual([]);

    // PACE 3: 72 hours (type 61) in file 13 and the next 96 (type 63) in file 68, compared with its second start.
    const twoFiles = read(REPORTS.elpoTwoFiles(start, start + 72));
    expect([twoFiles?.durationHours, twoFiles?.second]).toEqual([72, { startHour: start + 72, durationHours: 96 }]);
    expect(files(twoFiles, "pace-3")).toEqual([[61, 13, start], [63, 68, start + 72]]);
    expect(files(twoFiles, "pace-4")).toEqual([[61, 13, start]]); // file 68 only where it was checked

    // LTO (PACE Pro, APEX 4, PACE 4 variant 2): the RTO ephemeris first (file 70), then LTO (file 13), as the app sends them.
    const lto = read(REPORTS.lto(start, today - 2));
    expect([lto?.format, lto?.durationHours, lto?.ephemeris]).toEqual(["synaptics-lto", 168, { dataType: 1, fileType: 0x10001, startHour: today - 2, durationHours: 4 }]);
    for (const model of ["pace-pro", "apex-4", "pace-4"]) expect(files(lto, model)).toEqual([[81, 70, today - 2], [82, 13, start]]);
    for (const model of ["pace-4-pro", "pace-3"]) expect(files(lto, model)).toEqual([]);

    // PACE 4 variant 0: no figures in type 13, so the bind decides: all-systems EPO, which no model is checked for.
    const epo = read(REPORTS.epo());
    expect(epo).toMatchObject({ format: "airoha-epo", source: "bind", startHour: 0 });
    for (const model of CHECKED) expect(files(epo, model)).toEqual([]);

    // Without type 13 the bind alone (version 3, chip 0, all systems) can't name the receiver: nothing is sent.
    for (const report of [REPORTS.elpo(start), REPORTS.lto(start, start)]) {
      for (const model of CHECKED) expect(files(bindAssistance(report.bind), model)).toEqual([]);
    }
    expect(settingsAssistance(null, Buffer.alloc(3))).toBeNull(); // a short reply changes nothing
    expect(files(null, "pace-4")).toEqual([]);
  });

  it("picks the file by reported duration, as the app does", () => {
    const asked: [number, number, number, number][] = [[144, 2, 1, 0], [168, 2, 1, 0], [72, 2, 1, 0], [96, 2, 1, 1], [168, 3, 1, 0], [4, 0x10001, 1, 0], [0, 0, 1, 0], [4, 0x10000, 1, 0], [144, 1, 0, 0]];
    expect(asked.map((a) => cepFileFor(...a)?.serverType ?? null)).toEqual([62, 62, 61, 63, 82, 81, null, null, null]);
    expect([satelliteFormat(0, 0), satelliteFormat(0, 1), satelliteFormat(1, 0), satelliteFormat(2, 1), satelliteFormat(3, 1), satelliteFormat(9, 1)])
      .toEqual(["mtk-epo", "airoha-epo", "sony", "elpo", "synaptics-lto", "unknown"]);
  });

  it("sends each format only to the models checked for it", () => {
    expect(Object.fromEntries(Object.entries(FORMAT_MODELS).map(([format, models]) => [format, [...models].sort()]))).toEqual({
      elpo: ["pace-3", "pace-4", "pace-4-pro"], "elpo-ahead": ["pace-3"],
      "synaptics-lto": ["apex-4", "pace-4", "pace-pro"], "synaptics-rto": ["apex-4", "pace-4", "pace-pro"],
    });
  });
});

describe("COROS files", () => {
  const start = watchHour(Date.UTC(2026, 9, 20));
  const ltoStart = start * 3600 + 1023;
  const elpo = parseCepFile(elpoFile(start), CEP_FILES[62]);
  const lto = parseCepFile(synapticsFile(ltoStart), CEP_FILES[82]);
  const rto = parseCepFile(synapticsFile(ltoStart, 4, 3), CEP_FILES[81]);

  it("are checked before they are sent", () => {
    expect([elpo.format, elpo.serverType, elpo.startHour, elpo.hours, elpo.startSeconds]).toEqual(["elpo", 62, start, 144, start * 3600]);
    expect(parseCepFile(elpoFile(start, 72), CEP_FILES[61]).hours).toBe(72);
    expect([lto.format, lto.startHour, lto.startSeconds, lto.hours]).toEqual(["synaptics-lto", start, ltoStart, 168]); // not on the hour
    expect([rto.format, rto.hours]).toEqual(["synaptics-rto", 4]);

    const refused = (bytes: Buffer, spec: CepSpec) => expect(() => parseCepFile(bytes, spec)).toThrow(/expected format|out of order/);
    refused(elpoFile(start), CEP_FILES[82]); // an ELPO file is not LTO
    refused(synapticsFile(ltoStart), CEP_FILES[81]); // LTO is not RTO (subtype)
    refused(synapticsFile(ltoStart, 4, 3), CEP_FILES[82]); // RTO is not LTO
    refused(elpoFile(start, 72), CEP_FILES[62]); // a 72-hour file is not the 6-day one
    refused(Buffer.concat([elpoFile(start), Buffer.alloc(1)]), CEP_FILES[62]); // trailing bytes
    refused(elpoFile(start).subarray(0, 5000), CEP_FILES[62]); // cut short
    const first = section(start * 3600, 144, 5, 1, elpoRecords(start * 3600, 144));
    const four = section(start * 3600, 72, 4, 1, Buffer.alloc(9));
    refused(Buffer.concat([four, first]), CEP_FILES[62]); // section 5 comes first
    refused(Buffer.concat([first, four, four]), CEP_FILES[62]); // a section twice
    refused(Buffer.concat([first, section(start * 3600, 72, 9, 1, Buffer.alloc(9))]), CEP_FILES[62]); // an unknown section
    const restamped = Buffer.from(elpoFile(start)); restamped.writeUIntLE(1, 16 + 56 * 72 * 3, 3);
    refused(restamped, CEP_FILES[62]); // a satellite record stamped with another hour
    refused(section(start * 3600 + 60, 144, 5, 1, elpoRecords(start * 3600, 144)), CEP_FILES[62]); // ELPO starts on the hour
    refused(synapticsFile(ltoStart, 168, 2, 262_144 - 16 - 16 + 1), CEP_FILES[82]); // more than the watch takes
    refused(Buffer.alloc(16), CEP_FILES[82]); // empty
    expect(parseCepFile(synapticsFile(ltoStart, 168, 2, 262_144 - 32), CEP_FILES[82]).data.length).toBe(262_144 - 16); // exactly 256 KB with the HF header
  });

  it("go over SendFile in an HF header, the start hour in every block header", () => {
    for (const [file, id] of [[elpo, 13], [lto, 13], [rto, 70]] as const) {
      const { fileId, bytes, extra } = cepTransfer(file);
      expect([fileId, bytes.subarray(0, 2).toString("latin1"), bytes[2], bytes[3], bytes.readUInt32LE(4), bytes.readUInt32LE(8)]).toEqual([id, "HF", 0, id, file.startSeconds, file.data.length]);
      expect(bytes.readUInt16LE(12)).toBe(crc16Ccitt(file.data));
      expect(bytes.readUInt16LE(14)).toBe(crc16Ccitt(bytes.subarray(0, 14)));
      expect(bytes.subarray(16).equals(file.data)).toBe(true);
      expect(extra).toEqual([file.startHour & 255, (file.startHour >> 8) & 255, file.startHour >> 16]);
      const header = blockHeader(fileId, bytes.subarray(4096, 8192), 4096, bytes.length, extra);
      expect([...header.subarray(0, 3), header.readUInt32LE(3), header.readUInt32LE(9), ...header.subarray(16, 20)]).toEqual([0x78, 0, id, 4096, bytes.length - 4096, ...extra, 3]);
    }
    expect(blockHeader(68, Buffer.alloc(10), 0, 262_144, [255, 255, 255])).toHaveLength(21); // satellite files: up to 256 KB, any hour byte
    expect(() => blockHeader(70, Buffer.alloc(10), 0, 262_145, [1, 2, 3])).toThrow(/invalid/);
    expect(() => blockHeader(41, Buffer.alloc(10), 0, 65_537, 1)).toThrow(/invalid/); // other files keep their 64 KB
    expect(() => blockHeader(41, Buffer.alloc(10), 0, 10, 255)).toThrow(/invalid/);
    expect(() => blockHeader(69, Buffer.alloc(10), 0, 10, [1, 2, 3])).toThrow(/invalid/); // hours only on satellite files
  });

  it("are sent only when newer than the watch's, and never once run out", () => {
    const now = start + 5;
    expect(cepFileIsNewer(start - 24, elpo, now)).toBe(true); // yesterday's data on the watch
    expect(cepFileIsNewer(0, elpo, now)).toBe(true); // nothing on the watch
    expect(cepFileIsNewer(undefined, elpo, now)).toBe(true);
    expect(cepFileIsNewer(start, elpo, now)).toBe(false); // the same file
    expect(cepFileIsNewer(start + 24, elpo, now)).toBe(false); // the watch has newer data
    expect(cepFileIsNewer(0, elpo, start + 144)).toBe(false); // run out
    expect(cepFileIsNewer(0, rto, start + 4)).toBe(false); // an RTO 4 hours old
  });
});

describe("the cep/query list and downloads", () => {
  const start = watchHour(Date.now()) - 3;
  const served: Record<number, Buffer> = { 62: elpoFile(start), 82: synapticsFile(start * 3600 + 7), 81: synapticsFile(start * 3600 + 7, 4, 3) };
  const entry = (type: number, extra: Record<string, unknown> = {}) => ({ happenDay: 20261020, md5: md5(served[type]), timestamp: EPOCH + start * 3600, type, url: `https://s3.coros.com/cep_v5/x/${type}.DAT`, ...extra });
  const requests: { url: string; init?: RequestInit }[] = [];
  const server = (data: unknown[], bodies = served) => (async (url: string | URL, init?: RequestInit) => {
    requests.push({ url: String(url), init });
    if (String(url).startsWith("https://epo.coros.com/cep/query")) return new Response(JSON.stringify({ data, message: "OK", result: "0000" }));
    return new Response(new Uint8Array(bodies[Number(/\/(\d+)\.DAT$/.exec(String(url))![1])]));
  }) as typeof fetch;
  const streamed = (bytes: Buffer) => new ReadableStream({ start(c) { for (let at = 0; at < bytes.length; at += 4096) c.enqueue(bytes.subarray(at, at + 4096)); c.close(); } });

  it("asks with only a random number and drops malformed entries", async () => {
    requests.length = 0;
    const index = await fetchCepIndex(server([entry(62), entry(82), { type: 5, url: 7 }, null, entry(81, { md5: "nope" })]));
    expect(index.map((i) => i.type)).toEqual([62, 82]);
    expect(requests[0].url).toMatch(/^https:\/\/epo\.coros\.com\/cep\/query\?r=\d+$/);
    expect([requests[0].init?.method, requests[0].init?.headers]).toEqual([undefined, undefined]); // no account, token or cookie
    for (const type of [62, 82, 81]) {
      const file = await fetchCepFile(CEP_FILES[type], server([entry(type)]));
      expect([file.serverType, file.startHour]).toEqual([type, start]);
    }
  });

  it("refuses what doesn't check out", async () => {
    await expect(fetchCepFile(CEP_FILES[62], server([entry(82)]))).rejects.toThrow(/sent no data/);
    await expect(fetchCepFile(CEP_FILES[62], server([entry(62, { md5: "0".repeat(32) })]))).rejects.toThrow(/damaged during download/);
    for (const url of ["http://s3.coros.com/cep_v5/x/62.DAT", "https://evil.example/cep_v5/x/62.DAT", "https://s3.coros.com.evil.example/62.DAT", "not a link"]) {
      await expect(fetchCepFile(CEP_FILES[62], server([entry(62, { url })]))).rejects.toThrow(/unexpected download link/);
    }
    // Not the file the list dates; an ELPO file listed as LTO.
    await expect(fetchCepFile(CEP_FILES[62], server([entry(62, { timestamp: EPOCH + (start - 72) * 3600 })]))).rejects.toThrow(/expected format/);
    await expect(fetchCepFile(CEP_FILES[82], server([entry(82, { md5: md5(served[62]) })], { 82: served[62] }))).rejects.toThrow(/expected format/);
    // Sizes are capped while reading, declared or not.
    const huge = Buffer.alloc(300_000, 1);
    const big = (async (url: string | URL) => String(url).includes("cep/query") ? new Response(JSON.stringify({ data: [entry(82, { md5: md5(huge) })] })) : new Response(streamed(huge))) as typeof fetch;
    await expect(fetchCepFile(CEP_FILES[82], big)).rejects.toThrow(/larger than expected/);
    await expect(fetchCepIndex((async () => new Response(streamed(Buffer.alloc(100_000, 0x20)))) as typeof fetch)).rejects.toThrow(/larger than expected/);
    await expect(fetchCepIndex((async () => new Response("null")) as typeof fetch)).rejects.toThrow(/sent no data/);
    await expect(fetchCepIndex((async () => new Response(JSON.stringify({ data: "x" }))) as typeof fetch)).rejects.toThrow(/sent no data/);
    await expect(fetchCepIndex((async () => new Response("", { status: 503 })) as typeof fetch)).rejects.toThrow(/isn't available right now/);
    await expect(fetchCepIndex((async () => { throw new TypeError("fetch failed"); }) as typeof fetch)).rejects.toThrow(/didn't answer/);
  });
});

const folders: string[] = [];
afterEach(() => { for (const f of folders.splice(0)) rmSync(f, { recursive: true, force: true }); });
const tempFolder = () => { const f = path.join(mkdtempSync(path.join(tmpdir(), "clink-gps-")), "satellite-data"); folders.push(path.dirname(f)); return f; };

describe("the kept copies", () => {
  it("are used while fresh, and a mismatched or damaged pair is discarded, never sent", async () => {
    const today = watchHour(Date.now()) - 1;
    const served: Record<number, Buffer> = { 62: elpoFile(today), 81: synapticsFile(today * 3600 + 9, 4, 3) };
    let lists = 0, downloads = 0, offline = false;
    const fetchImpl = (async (url: string | URL) => {
      if (offline) throw new TypeError("fetch failed");
      if (String(url).startsWith("https://epo.coros.com/cep/query")) {
        lists += 1;
        return new Response(JSON.stringify({ data: Object.entries(served).map(([type, bytes]) => ({ type: Number(type), md5: md5(bytes), timestamp: bytes.readUInt32LE(0) + EPOCH, url: `https://s3.coros.com/cep_v5/${type}.DAT` })) }));
      }
      downloads += 1;
      return new Response(new Uint8Array(served[Number(/(\d+)\.DAT$/.exec(String(url))![1])]));
    }) as typeof fetch;
    const folder = tempFolder();
    const store = () => new GpsAssistStore(folder, fetchImpl);
    const metaFile = path.join(folder, "cep-62.json"), bin = path.join(folder, "cep-62.bin");
    const meta = () => JSON.parse(readFileSync(metaFile, "utf8")) as Record<string, unknown>;

    const one = store();
    const [elpo, rto] = [await one.file(CEP_FILES[62]), await one.file(CEP_FILES[81])];
    expect([elpo.startHour, rto.serverType, lists, downloads]).toEqual([today, 81, 1, 2]); // one list for the files a sync needs together
    expect(readdirSync(folder).sort()).toEqual(["cep-62.bin", "cep-62.json", "cep-81.bin", "cep-81.json"]); // no temp files left
    const first = meta();
    expect([first.serverType, first.startSeconds, first.bytes, first.md5]).toEqual([62, today * 3600, served[62].length, md5(served[62])]);

    expect((await store().file(CEP_FILES[62])).startHour).toBe(today);
    expect(downloads).toBe(2); // a valid kept pair is used without a download

    // Other data under the description (a crash between the two renames): discarded and downloaded again.
    writeFileSync(bin, elpoFile(today - 24));
    expect((await store().file(CEP_FILES[62])).startHour).toBe(today);
    expect(downloads).toBe(3);
    expect(readFileSync(bin).equals(served[62])).toBe(true);
    // A file that matches its description but fails the format check (a record stamped with another hour).
    const stamped = Buffer.from(served[62]); stamped.writeUIntLE(7, 16 + 72, 3);
    writeFileSync(bin, stamped);
    writeFileSync(metaFile, JSON.stringify({ ...first, md5: md5(stamped) }));
    await store().file(CEP_FILES[62]);
    expect(downloads).toBe(4);
    // A description naming another type.
    writeFileSync(metaFile, JSON.stringify({ ...first, serverType: 61 }));
    await store().file(CEP_FILES[62]);
    expect(downloads).toBe(5);
    // A fetch time in the future isn't fresh forever.
    writeFileSync(metaFile, JSON.stringify({ ...meta(), fetchedAt: Date.now() + 30 * 86_400_000 }));
    await store().file(CEP_FILES[62]);
    expect(downloads).toBe(6);

    // Offline: a copy that hasn't run out still serves; a damaged one is never sent.
    writeFileSync(metaFile, JSON.stringify({ ...meta(), fetchedAt: Date.now() - 7 * 3_600_000 }));
    offline = true;
    expect((await store().file(CEP_FILES[62])).startHour).toBe(today);
    writeFileSync(path.join(folder, "cep-81.json"), "{not json");
    await expect(store().file(CEP_FILES[81])).rejects.toThrow(/didn't answer/);
    expect(existsSync(path.join(folder, "cep-81.bin"))).toBe(false); // the damaged pair is deleted
  });
});

describe("a top-up", () => {
  const now = Date.now();
  const today = watchHour(now) - 2;
  const server: Record<number, Buffer> = { 61: elpoFile(today, 72), 62: elpoFile(today), 63: elpoFile(today + 72, 72), 82: synapticsFile(today * 3600 + 5), 81: synapticsFile(today * 3600 + 5, 4, 3) };
  const NAMES: Record<string, [string, string | null]> = {
    "pace-4": ["COROS PACE 4 1A2B3C", "W336"], "pace-4-pro": ["COROS PACE 4 Pro 1A2B3C", "W337"], "pace-pro": ["COROS PACE Pro 2F1A6C", "W332"],
    "apex-4": ["COROS APEX 4 81D0", "W541"], "pace-3": ["COROS PACE 3 1A2B3C", "W331"], nomad: ["COROS NOMAD 1A2B3C", "W942"], none: ["Something else", null],
  };

  /** A stand-in watch reporting `report`, and COROS serving today's files. */
  function watch(model: string, report: Report | { bind: Buffer }) {
    const fake = new FakeWatch(...NAMES[model]);
    const { session } = fakeSession(fake);
    const sent: [number, number][] = [], downloads: number[] = [];
    const reportNow = (r: Report | { bind: Buffer }) => {
      session.bindReply = r.bind;
      if ("settings" in r) fake.settings.set(FW_INFO, r.settings); else fake.settings.delete(FW_INFO);
    };
    reportNow(report);
    const send = fake.sendFileBlock.bind(fake);
    fake.sendFileBlock = async (header, block, fileIndex) => {
      await send(header, block, fileIndex);
      if (u32(header, 9) === block.length) sent.push([fileIndex, header[16] | (header[17] << 8) | (header[18] << 16)]);
    };
    const source = { file: async (spec: CepSpec) => { downloads.push(spec.serverType); return parseCepFile(server[spec.serverType], spec); } };
    return { fake, session, sent, downloads, report: reportNow, run: (at = now) => sendGpsAssistance(session, source, at) };
  }

  it("sends a newer COROS file once per connection", async () => {
    // A PACE 4 reporting ELPO with yesterday's file: today's 6-day file goes in file 13, whole.
    const pace4 = watch("pace-4", REPORTS.elpo(today - 24));
    expect(await pace4.run()).toEqual({ files: 1, coveredUntil: unixMsOfWatchHour(today + 144) });
    expect(pace4.sent).toEqual([[13, today]]);
    expect(pace4.fake.receivedFiles.get(13)!.equals(cepTransfer(parseCepFile(server[62], CEP_FILES[62])).bytes)).toBe(true);
    // The watch still reports its old data (it hasn't taken the file yet): the same file isn't sent again on this connection.
    expect(await pace4.run()).toEqual({ files: 0 });
    expect(pace4.sent).toHaveLength(1);

    // A watch that already holds today's file gets nothing; nor does one whose newest COROS file has run out.
    const current = watch("pace-4-pro", REPORTS.elpo(today));
    expect(await current.run()).toEqual({ files: 0 });
    const late = watch("pace-4-pro", REPORTS.elpo(today - 300));
    expect(await late.run(now + 200 * 3_600_000)).toEqual({ files: 0 });
    expect([current.sent, late.sent]).toEqual([[], []]);
  });

  it("doesn't hold the sync for a server that never answers", async () => {
    const pacePro = watch("pace-pro", REPORTS.lto(today - 24, today - 3));
    // The RTO never comes; the LTO does. The wait is one for all the files, and the LTO still goes.
    const source = { file: (spec: CepSpec) => (spec.serverType === 81 ? new Promise<never>(() => {}) : Promise.resolve(parseCepFile(server[82], spec))) };
    expect(await sendGpsAssistance(pacePro.session, source, now, 20)).toEqual({ files: 1, coveredUntil: unixMsOfWatchHour(today + 168), problem: "The satellite-data server didn't answer." });
    expect(pacePro.sent).toEqual([[13, today]]);
  });

  it("sends each watch the files it takes, in the app's order", async () => {
    // PACE 3: 72 hours in file 13, then the 96 hours after in file 68 (each compared with its own start).
    const pace3 = watch("pace-3", REPORTS.elpoTwoFiles(today - 24, today + 48));
    expect((await pace3.run())?.files).toBe(2);
    expect(pace3.sent).toEqual([[13, today], [68, today + 72]]);

    // LTO watches: RTO (file 70) first, then LTO (file 13); only what is newer than the watch's.
    const pacePro = watch("pace-pro", REPORTS.lto(today, today - 3));
    expect(await pacePro.run()).toEqual({ files: 1 }); // only the ephemeris is newer
    expect(pacePro.sent).toEqual([[70, today]]);
    const apex4 = watch("apex-4", REPORTS.lto(today - 30, today - 3));
    expect((await apex4.run())?.files).toBe(2);
    expect(apex4.sent.map(([file]) => file)).toEqual([70, 13]);
  });

  it("downloads and sends nothing for a format not checked on the model", async () => {
    const others: [string, Report][] = [["pace-4-pro", REPORTS.lto(0, 0)], ["pace-3", REPORTS.lto(0, 0)], ["pace-pro", REPORTS.elpo(0)], ["apex-4", REPORTS.elpo(0)],
      ["pace-4", REPORTS.epo()], ["nomad", REPORTS.elpo(0)], ["none", REPORTS.lto(0, 0)]];
    for (const [model, report] of others) {
      const other = watch(model, report);
      expect(await other.run()).toBeNull();
      expect([other.sent, other.downloads]).toEqual([[], []]);
    }
    // The bind reply alone (type 13 unanswered) names no receiver: nothing is sent.
    const bindOnly = watch("pace-4", { bind: REPORTS.elpo(today - 24).bind });
    expect(await bindOnly.run()).toBeNull();
    expect(bindOnly.downloads).toEqual([]);
  });

  it("lets one file's failure leave the others to go, and drops the link when a transfer stops partway", async () => {
    // Offline for the RTO: the LTO still goes.
    const apex4 = watch("apex-4", REPORTS.lto(today - 30, today - 3));
    const source = { file: async (spec: CepSpec) => { if (spec.serverType === 81) throw new Error("The satellite-data server didn't answer."); return parseCepFile(server[82], spec); } };
    expect(await sendGpsAssistance(apex4.session, source, now)).toEqual({ files: 1, coveredUntil: unixMsOfWatchHour(today + 168), problem: "The satellite-data server didn't answer." });
    expect(apex4.sent).toEqual([[13, today]]);

    const pace4 = watch("pace-4", REPORTS.elpo(today - 24));
    let blocks = 0;
    const send = pace4.fake.sendFileBlock;
    pace4.fake.sendFileBlock = async (header, block, fileIndex) => { if (++blocks === 3) throw new Error("The watch did not acknowledge the file data block."); await send(header, block, fileIndex); };
    expect(await pace4.run()).toEqual({ files: 0, problem: "The watch did not acknowledge the file data block." });
    expect(pace4.fake.isConnected).toBe(false);
    expect(pace4.session.satelliteSent.size).toBe(0);
  });
});
