// Activity export, as CorosLink had it: one activity as FIT, GPX, TCX, KML or CSV through a save dialog, and many at
// once into a folder (its "activity backup"), with progress and Stop. Served at /api/desktop/activity-export.
//
// Where an activity's recording comes from, best first:
// 1. Its FIT file on this computer (watch/fit/<id>.fit): what the watch sync, the COROS import and the move keep.
// 2. COROS's original, in Connected mode while signed in to COROS, for an activity COROS knows (its id is COROS's).
//    It's kept beside the others, so it's asked for once.
// 3. C-LINK's synced copy (`activity.detail`): a few hundred points, so the screen says the file is from the copy.
// COROS CSV is COROS's own CSV, as CorosLink saved it: only from COROS, so only in Connected mode while signed in,
// for an activity COROS knows. The other files are made in a worker (exportWorker.ts). A folder export skips files
// already there under the same name.
//
// A trimmed activity's file holds only the part kept, whichever source it's made from; COROS's CSV is of the whole
// recording, so it isn't offered for one.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { Worker } from "node:worker_threads";
import { t } from "@/lib/i18n";
import { readTrim, withTrim } from "@/data/sync/activityTrim";
import type { ActivityDetailBody, ActivityTrimBody, NativeActivity } from "@/data/sync/native";
import { answerExport, type ExportRequest, type ExportResponse } from "./exportWorker";
import { backupName, exportActivity, formatInfo, isExportFormat, suggestedName, type ExportActivity, type ExportFormat, type ExportSource } from "./exportFormats";

type Body = Record<string, unknown>;
const FIT_ID = /^[A-Za-z0-9._-]{1,80}$/;
/** Between COROS downloads in a folder export, as CorosLink paced its backup. */
const COROS_GAP_MS = 250;
const MAX_BATCH = 5000;
const WORKER_IDLE_MS = 30_000;
const WORKER_TIMEOUT_MS = 120_000;

export interface ExportStore {
  get(collection: string, id: string): Body | undefined;
  list(collection: string): { id: string; body: Body }[];
}

export interface ExportHost {
  store: () => ExportStore;
  /** The FIT files this computer keeps (watch/fit). */
  fitFolder: string;
  /** COROS's own file (FIT, or `fileType` 0 for its CSV), when the app may and can ask COROS (Connected mode, signed in); else null. */
  originalFile?: (id: string, sportCode: number, fileType: number) => Promise<Uint8Array | null>;
  /** Whether COROS could be asked at all right now: decides what the menu offers before anything is fetched. */
  canAskCoros?: (id: string) => boolean;
  saveDialog: (suggested: string, format: ExportFormat) => Promise<string | null>;
  folderDialog: () => Promise<string | null>;
  reveal: (target: string) => void;
  /** activityExport.cjs; without it the files are made in this process (tests). */
  workerScript?: string;
  log?: (line: string) => void;
  wait?: (ms: number) => Promise<void>;
}

/** Where the file was made from, for the screen to say. */
export type SourceKind = "fit" | "coros" | "copy";

export interface BatchStatus {
  state: "idle" | "running" | "done" | "stopped" | "failed";
  format?: ExportFormat;
  total: number;
  /** Activities gone through, written or not. */
  done: number;
  written: number;
  /** Already in the folder under the same name. */
  skipped: number;
  /** No recording, or none the format can hold. */
  missing: number;
  /** Written from C-LINK's copy rather than a FIT file. */
  fromCopy: number;
  folder?: string;
  problem?: string;
}

const isCorosId = (id: string) => /^\d+$/.test(id);
type Unnumbered = ExportRequest extends infer R ? (R extends ExportRequest ? Omit<R, "n"> : never) : never;

/** One worker kept while files are being made, closed when idle. */
class Runner {
  private worker: Worker | null = null;
  private n = 0;
  private waiting = new Map<number, (r: ExportResponse) => void>();
  private idle: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly script?: string) {}

  ask(request: Unnumbered): Promise<ExportResponse> {
    const n = ++this.n;
    const full = { ...request, n } as ExportRequest;
    if (!this.script || !existsSync(this.script)) return Promise.resolve(answerExport(full));
    if (!this.worker) {
      try { this.worker = this.start(this.script); } catch { return Promise.resolve(answerExport(full)); }
    }
    if (this.idle) { clearTimeout(this.idle); this.idle = null; }
    const worker = this.worker;
    return new Promise((resolve) => {
      const timer = setTimeout(() => { this.waiting.delete(n); resolve({ n, error: "timeout" }); this.stop(); }, WORKER_TIMEOUT_MS);
      this.waiting.set(n, (r) => { clearTimeout(timer); resolve(r); });
      worker.postMessage(full);
    });
  }

  private start(script: string): Worker {
    const worker = new Worker(script);
    worker.on("message", (r: ExportResponse) => {
      this.waiting.get(r.n)?.(r);
      this.waiting.delete(r.n);
      if (this.waiting.size === 0 && !this.idle) this.idle = setTimeout(() => this.stop(), WORKER_IDLE_MS);
    });
    const fail = () => {
      for (const [n, resolve] of this.waiting) resolve({ n, error: "worker" });
      this.waiting.clear();
      this.worker = null;
    };
    worker.on("error", fail);
    worker.on("exit", fail);
    return worker;
  }

  stop(): void {
    if (this.idle) { clearTimeout(this.idle); this.idle = null; }
    const worker = this.worker;
    this.worker = null;
    void worker?.terminate();
  }
}

export class ActivityExport {
  private readonly runner: Runner;
  private batch: BatchStatus = { state: "idle", total: 0, done: 0, written: 0, skipped: 0, missing: 0, fromCopy: 0 };
  private stopAsked = false;
  /** The file or folder last written, for "Show in folder". */
  private lastWritten: string | null = null;
  private readonly wait: (ms: number) => Promise<void>;

  constructor(private readonly host: ExportHost) {
    this.runner = new Runner(host.workerScript);
    this.wait = host.wait ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  }

  stop(): void {
    this.stopAsked = true;
    this.runner.stop();
  }

  private activity(id: string): ExportActivity | null {
    const body = this.trimmed(id)?.activity ?? this.host.store().get("activity", id);
    return body ? exportActivity(id, body) : null;
  }

  /** The trimmed activity as it shows, with its trim; null for one that isn't trimmed. */
  private trimmed(id: string): { trim: ActivityTrimBody; activity: Body; detail: Body } | null {
    const store = this.host.store();
    const trim = readTrim(store.get("activity.trim", id)), activity = trim && store.get("activity", id);
    const made = activity && withTrim(activity as unknown as NativeActivity, store.get("activity.detail", id) as ActivityDetailBody | undefined, trim);
    return made ? { trim: trim!, activity: made.activity as unknown as Body, detail: made.detail as Body } : null;
  }

  private hasKeptFit(id: string): boolean {
    return FIT_ID.test(id) && existsSync(path.join(this.host.fitFolder, `${id}.fit`));
  }

  private keptFit(id: string): Uint8Array | null {
    if (!FIT_ID.test(id)) return null;
    try { return new Uint8Array(readFileSync(path.join(this.host.fitFolder, `${id}.fit`))); } catch { return null; }
  }

  /** The best recording there is for this activity, fetching COROS's original when it may. */
  private async source(a: ExportActivity, ask = true): Promise<{ source: ExportSource; kind: SourceKind } | null> {
    const trimmed = this.trimmed(a.id);
    const whole = (fit: Uint8Array): ExportSource => ({ kind: "fit", fit, ...(trimmed ? { trim: trimmed.trim } : {}) });
    const kept = this.keptFit(a.id);
    if (kept) return { source: whole(kept), kind: "fit" };
    if (ask && isCorosId(a.id) && a.sportCode !== undefined && this.host.originalFile) {
      try {
        const fit = await this.host.originalFile(a.id, a.sportCode, formatInfo("fit").corosFileType);
        if (fit) {
          try {
            mkdirSync(this.host.fitFolder, { recursive: true });
            const file = path.join(this.host.fitFolder, `${a.id}.fit`);
            if (!existsSync(file)) writeFileSync(file, fit);
          } catch { /* exported all the same */ }
          return { source: whole(fit), kind: "coros" };
        }
      } catch (e) {
        this.host.log?.(`Export: COROS's FIT wasn't read (${e instanceof Error ? e.name : "error"})`);
      }
    }
    const detail = trimmed?.detail ?? this.host.store().get("activity.detail", a.id);
    return detail ? { source: { kind: "copy", detail }, kind: "copy" } : null;
  }

  /** What the menu offers for one activity, without asking COROS. */
  private async offer(id: string): Promise<{ formats: ExportFormat[]; source: SourceKind | null; name?: string }> {
    const a = this.activity(id);
    if (!a) return { formats: [], source: null };
    const offered = await this.localOffer(a);
    return this.corosKnows(a) && !this.trimmed(id) ? { ...offered, formats: [...offered.formats, "coros-csv"] } : offered;
  }

  /** Whether COROS can be asked for this activity's own files now. */
  private corosKnows(a: ExportActivity): boolean {
    return isCorosId(a.id) && a.sportCode !== undefined && !!this.host.originalFile && !!this.host.canAskCoros?.(a.id);
  }

  private async localOffer(a: ExportActivity): Promise<{ formats: ExportFormat[]; source: SourceKind | null; name?: string }> {
    const local = await this.source(a, false);
    // COROS's original holds everything the watch recorded: every format, if it turns out to have a track.
    if (local?.kind !== "fit" && this.corosKnows(a)) {
      return { formats: ["fit", "gpx", "tcx", "kml", "csv"], source: "coros", name: a.name };
    }
    if (!local) return { formats: [], source: null, name: a.name };
    const r = await this.runner.ask({ op: "formats", source: local.source, activity: a });
    return { formats: r.formats ?? [], source: local.kind, name: a.name };
  }

  /** One activity's file, or why there's none. */
  private async make(a: ExportActivity, format: ExportFormat): Promise<{ bytes: Uint8Array; kind: SourceKind } | { problem: string }> {
    if (formatInfo(format).fromCoros) {
      if (!this.corosKnows(a)) return { problem: t("COROS CSV comes from your COROS account. Sign in to COROS on Connections, in Connected mode.") };
      if (this.trimmed(a.id)) return { problem: t("This activity has no recording to save as {format}.", { format: formatInfo(format).label }) };
      const bytes = await this.host.originalFile!(a.id, a.sportCode!, formatInfo(format).corosFileType).catch(() => null);
      return bytes ? { bytes, kind: "coros" } : { problem: t("COROS didn't give a CSV for this activity.") };
    }
    const found = await this.source(a);
    if (!found) return { problem: t("There's no recording of this activity on this computer to export.") };
    const r = await this.runner.ask({ op: "file", format, source: found.source, activity: a });
    if (r.bytes) return { bytes: r.bytes, kind: found.kind };
    if (r.error) {
      this.host.log?.(`Export: ${format} wasn't made (${r.error === "timeout" || r.error === "worker" ? r.error : "error"})`);
      return { problem: t("The file couldn't be made. Try again.") };
    }
    return {
      problem: format === "gpx" || format === "kml"
        ? t("This activity has no GPS track, so it can't be saved as {format}.", { format: formatInfo(format).label })
        : t("This activity has no recording to save as {format}.", { format: formatInfo(format).label }),
    };
  }

  private async saveOne(id: string, format: ExportFormat): Promise<Response> {
    const a = this.activity(id);
    if (!a) return problem(t("This activity isn't here any more."), 404);
    const made = await this.make(a, format);
    if ("problem" in made) return problem(made.problem, 422);
    const target = await this.host.saveDialog(suggestedName(a, format), format);
    if (!target) return json({ saved: false, source: made.kind });
    try {
      await writeFile(target, made.bytes);
    } catch (e) {
      this.host.log?.(`Export: file wasn't written (${e instanceof Error ? e.name : "error"})`);
      return problem(t("The file couldn't be saved there. Pick another folder."), 500);
    }
    this.lastWritten = target;
    return json({ saved: true, file: path.basename(target), source: made.kind });
  }

  /** The newest activity that has a recording to export, for "Download my latest activity FIT file". */
  private latestId(): string | null {
    const all = this.host.store().list("activity")
      .filter((a) => typeof a.body.start === "number")
      .sort((x, y) => (y.body.start as number) - (x.body.start as number));
    return all[0]?.id ?? null;
  }

  private async startBatch(ids: string[], format: ExportFormat): Promise<Response> {
    if (this.batch.state === "running") return json(this.batch);
    const unique = [...new Set(ids)].filter((id) => typeof id === "string" && id.length > 0).slice(0, MAX_BATCH);
    if (unique.length === 0) return problem(t("Pick at least one activity."), 400);
    const folder = await this.host.folderDialog();
    if (!folder) return json({ ...this.batch, cancelled: true });
    this.stopAsked = false;
    this.batch = { state: "running", format, total: unique.length, done: 0, written: 0, skipped: 0, missing: 0, fromCopy: 0, folder: path.basename(folder) };
    this.lastWritten = folder;
    void this.runBatch(unique, format, folder);
    return json(this.batch);
  }

  private async runBatch(ids: string[], format: ExportFormat, folder: string): Promise<void> {
    try {
      mkdirSync(folder, { recursive: true });
      for (const id of ids) {
        if (this.stopAsked) { this.batch = { ...this.batch, state: "stopped" }; return; }
        const a = this.activity(id);
        if (!a) { this.batch.missing++; this.batch.done++; continue; }
        const target = path.join(folder, backupName(a, format));
        if (existsSync(target)) { this.batch.skipped++; this.batch.done++; continue; }
        const askedCoros = this.corosKnows(a) && (formatInfo(format).fromCoros || !this.hasKeptFit(a.id));
        const made = await this.make(a, format);
        if ("problem" in made) this.batch.missing++;
        else {
          await writeFile(target, made.bytes);
          this.batch.written++;
          if (made.kind === "copy") this.batch.fromCopy++;
        }
        this.batch.done++;
        if (askedCoros) await this.wait(COROS_GAP_MS);
      }
      this.batch = { ...this.batch, state: "done" };
    } catch (e) {
      this.host.log?.(`Export: folder export stopped (${e instanceof Error ? e.name : "error"})`);
      this.batch = { ...this.batch, state: "failed", problem: t("The files couldn't be saved in that folder. Pick another one.") };
    }
  }

  /**
   * GET ?id= → what can be exported; POST /save {id, format} (id "latest": the newest activity); POST /folder
   * {ids, format}; GET /folder → progress; DELETE /folder → stop; POST /reveal → show the last file or folder.
   */
  async answer(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const rest = url.pathname.replace(/^\/api\/desktop\/activity-export\/?/, "");
    try {
      if (rest === "" && request.method === "GET") {
        const id = url.searchParams.get("id") ?? "";
        return json(await this.offer(id));
      }
      if (rest === "save" && request.method === "POST") {
        const body = (await request.json().catch(() => ({}))) as { id?: unknown; format?: unknown };
        if (!isExportFormat(body.format)) return problem(t("Pick a format."), 400);
        const id = body.id === "latest" ? this.latestId() : typeof body.id === "string" ? body.id : null;
        if (!id) return problem(t("There are no activities to export yet."), 404);
        return await this.saveOne(id, body.format);
      }
      if (rest === "folder") {
        if (request.method === "GET") return json(this.batch);
        if (request.method === "DELETE") { if (this.batch.state === "running") this.stopAsked = true; return json(this.batch); }
        if (request.method === "POST") {
          const body = (await request.json().catch(() => ({}))) as { ids?: unknown; format?: unknown };
          if (!isExportFormat(body.format)) return problem(t("Pick a format."), 400);
          return await this.startBatch(Array.isArray(body.ids) ? body.ids.filter((v): v is string => typeof v === "string") : [], body.format);
        }
      }
      if (rest === "reveal" && request.method === "POST") {
        if (this.lastWritten) this.host.reveal(this.lastWritten);
        return json({ ok: !!this.lastWritten });
      }
    } catch (e) {
      this.host.log?.(`Export failed (${e instanceof Error ? e.name : "error"})`);
      return problem(t("The file couldn't be made. Try again."), 500);
    }
    return json({ error: { message: t("Not allowed.") } }, 405);
  }
}

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
const problem = (message: string, status: number) => json({ error: { message } }, status);
