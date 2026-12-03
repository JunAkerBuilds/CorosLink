// The newest COROS satellite file of each kind (gpsAssistFiles.ts), kept in the watch folder's `satellite-data` for
// the syncs that follow. COROS is asked for a newer one when the copy is older than its refresh time (6 hours; 1 hour
// for the 4-hour RTO) or has run out. Rewritten from CorosLink's watchCepService.ts.
//
// Each kind is a pair, `cep-<type>.bin` (as COROS serves it) and `cep-<type>.json` (when it was fetched, its type,
// size, MD5 and start), each written whole, data first. On load the pair is checked again (type, size, MD5, start and
// the whole format check); a pair that doesn't match is deleted, never sent.
import { createHash } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fetchCepFile, fetchCepIndex, parseCepFile, watchHour, type CepFile, type CepIndexEntry, type CepSpec } from "./gpsAssistFiles";

interface Meta { fetchedAt: number; serverType: number; startSeconds: number; bytes: number; md5: string }
interface Copy { fetchedAt: number; file: CepFile }

const md5 = (bytes: Uint8Array) => createHash("md5").update(bytes).digest("hex");

/** One per sync, so one list from COROS serves the files a sync asks for together (LTO and RTO, or both ELPO files). */
export class GpsAssistStore {
  private index: Promise<CepIndexEntry[]> | undefined;

  constructor(private readonly folder: string, private readonly fetchImpl: typeof fetch = fetch, private readonly now: () => number = Date.now) {}

  private paths(spec: CepSpec) {
    return { data: path.join(this.folder, `cep-${spec.serverType}.bin`), meta: path.join(this.folder, `cep-${spec.serverType}.json`) };
  }

  private async discard(spec: CepSpec): Promise<void> {
    for (const file of Object.values(this.paths(spec))) await rm(file, { force: true }).catch(() => undefined);
  }

  private async load(spec: CepSpec, now: number): Promise<Copy | undefined> {
    try {
      const meta = JSON.parse(await readFile(this.paths(spec).meta, "utf8")) as Partial<Meta> | null;
      const bytes = await readFile(this.paths(spec).data);
      if (meta && typeof meta === "object" && meta.serverType === spec.serverType && meta.bytes === bytes.length &&
          typeof meta.fetchedAt === "number" && Number.isFinite(meta.fetchedAt) && meta.md5 === md5(bytes)) {
        const file = parseCepFile(bytes, spec);
        // A fetch time in the future (the clock was ahead) would keep the copy "fresh" for good: it is due for a refresh.
        if (file.startSeconds === meta.startSeconds) return { fetchedAt: meta.fetchedAt > now ? 0 : meta.fetchedAt, file };
      }
    } catch { /* missing, not JSON, or not in the format: whatever is there is never used */ }
    await this.discard(spec);
    return undefined;
  }

  private async save(spec: CepSpec, copy: Copy): Promise<void> {
    const { data, startSeconds } = copy.file;
    const meta: Meta = { fetchedAt: copy.fetchedAt, serverType: spec.serverType, startSeconds, bytes: data.length, md5: md5(data) };
    const whole = async (file: string, bytes: Uint8Array | string) => {
      const temp = `${file}.${process.pid}.tmp`;
      try { await writeFile(temp, bytes); await rename(temp, file); } catch (error) { await rm(temp, { force: true }).catch(() => undefined); throw error; }
    };
    try {
      await mkdir(this.folder, { recursive: true });
      await whole(this.paths(spec).data, data);
      await whole(this.paths(spec).meta, JSON.stringify(meta));
    } catch { /* this sync still has the file; a half-replaced pair fails its check on the next load */ }
  }

  /** The newest file of a kind: the kept copy while recent and still valid, else a fresh download (or, offline, a copy that hasn't run out). */
  async file(spec: CepSpec): Promise<CepFile> {
    const now = this.now();
    const copy = await this.load(spec, now);
    const valid = copy !== undefined && copy.file.startHour + copy.file.hours > watchHour(now);
    if (copy && valid && now - copy.fetchedAt < spec.refreshMs) return copy.file;
    try {
      const index = (this.index ??= fetchCepIndex(this.fetchImpl));
      index.catch(() => { if (this.index === index) this.index = undefined; });
      const file = await fetchCepFile(spec, this.fetchImpl, await index);
      await this.save(spec, { fetchedAt: this.now(), file });
      return file;
    } catch (error) {
      if (copy && valid) return copy.file;
      throw error;
    }
  }
}
