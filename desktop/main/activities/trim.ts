// Trimming a recorded activity on this computer: writes the trimmed `activity` and `activity.detail` into the local
// store, keeping the original body in a file beside the store until Restore original is asked for. Served at
// /api/desktop/activity-trim for the activity page's Trim activity dialog (renderer/parts/ActivityTrim.tsx).
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { t } from "@/lib/i18n";
import { activityTrimAxis, normalizeActivityTrim, trimActivity, type ActivityTrimAxis, type ActivityTrimRange } from "@/data/sync/activityTrim";
import { canonical } from "@/data/sync/canonical";
import type { ActivityDetailBody, NativeActivity } from "@/data/sync/native";

type Body = Record<string, unknown>;

interface Backup {
  version: 1;
  activity: Body;
  detail?: Body;
  /** The trim currently applied (or last applied), so reopening the dialog starts from it. */
  trim?: ActivityTrimRange;
}

export interface TrimChange {
  collection: string;
  id: string;
  body?: object;
  deleted?: true;
}

export interface TrimStore {
  get(collection: string, id: string): Body | undefined;
  write(changes: readonly TrimChange[]): { written: number; conflicts: number; skipped: number };
}

export interface TrimHost {
  store: () => TrimStore;
  /** Where the original bodies are kept (one JSON file per activity). */
  folder: string;
  log?: (line: string) => void;
}

export interface TrimStatus {
  found: boolean;
  trimmable: boolean;
  trimmed: boolean;
  hasOriginal: boolean;
  axis?: ActivityTrimAxis;
}

export interface TrimData extends TrimStatus {
  activity: Body;
  detail?: Body;
  trim?: ActivityTrimRange;
}

const ID = /^[A-Za-z0-9._:\-]{1,128}$/;
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
const problem = (message: string, status: number) => json({ error: { message } }, status);
const isBag = (v: unknown): v is Body => typeof v === "object" && v !== null && !Array.isArray(v);

function sameBody(a: Body | undefined, b: Body | undefined): boolean {
  return canonical(a ?? null) === canonical(b ?? null);
}

export class ActivityTrim {
  constructor(private readonly host: TrimHost) {}

  private file(id: string): string {
    return path.join(this.host.folder, `${id}.json`);
  }

  private readBackup(id: string): Backup | null {
    const file = this.file(id);
    if (!existsSync(file)) return null;
    try {
      const parsed = JSON.parse(readFileSync(file, "utf8")) as Partial<Backup> | null;
      if (!parsed || parsed.version !== 1 || !isBag(parsed.activity)) return null;
      return {
        version: 1, activity: parsed.activity,
        ...(isBag(parsed.detail) ? { detail: parsed.detail } : {}),
        ...(parsed.trim && typeof parsed.trim === "object" ? { trim: parsed.trim } : {}),
      };
    } catch {
      return null;
    }
  }

  private writeBackup(id: string, backup: Backup): void {
    mkdirSync(this.host.folder, { recursive: true });
    const file = this.file(id), temp = `${file}.tmp`;
    writeFileSync(temp, JSON.stringify(backup));
    renameSync(temp, file);
  }

  private clearBackup(id: string): void {
    try { rmSync(this.file(id), { force: true }); } catch (e) { this.host.log?.(`Activity trim: original file wasn't removed (${e instanceof Error ? e.name : "error"})`); }
  }

  /** The recording trims are measured against: the saved original when there is one, else what the store holds now. */
  private base(id: string): { activity: Body; detail?: Body; axis: ActivityTrimAxis | null; backup: Backup | null } | null {
    const store = this.host.store();
    const current = store.get("activity", id);
    if (!current) return null;
    const backup = this.readBackup(id);
    const activity = backup?.activity ?? current;
    const detail = backup?.detail ?? store.get("activity.detail", id);
    const axis = activityTrimAxis(activity as unknown as NativeActivity, detail as unknown as ActivityDetailBody | undefined);
    return { activity, detail, axis, backup };
  }

  status(id: string): TrimStatus {
    if (!ID.test(id)) return { found: false, trimmable: false, trimmed: false, hasOriginal: false };
    const store = this.host.store();
    const current = store.get("activity", id);
    if (!current) return { found: false, trimmable: false, trimmed: false, hasOriginal: false };
    const base = this.base(id);
    if (!base) return { found: false, trimmable: false, trimmed: false, hasOriginal: false };
    const hasOriginal = base.backup != null;
    const currentDetail = store.get("activity.detail", id);
    const trimmed = hasOriginal && (!sameBody(current, base.backup!.activity) || !sameBody(currentDetail, base.backup!.detail));
    return { found: true, trimmable: base.axis != null, trimmed, hasOriginal, ...(base.axis ? { axis: base.axis } : {}) };
  }

  /** The original recording and last trim for the dialog's preview; null when the activity has nothing to trim. */
  data(id: string): TrimData | null {
    if (!ID.test(id)) return null;
    const base = this.base(id);
    if (!base || !base.axis) return null;
    const status = this.status(id);
    const trim = base.backup?.trim ? normalizeActivityTrim(base.backup.trim) : null;
    return {
      ...status,
      activity: base.activity,
      ...(base.detail ? { detail: base.detail } : {}),
      ...(trim ? { trim: { from: trim.from, to: trim.to, ...(trim.cut ? { cut: trim.cut } : {}) } } : {}),
    };
  }

  /** Applies a trim to the original recording, writing the trimmed item bodies and keeping the original for restore. */
  apply(id: string, trim: ActivityTrimRange | null | undefined): { ok: true; data: TrimStatus & { trim?: ActivityTrimRange } } | { ok: false; status: number; error: string } {
    if (!ID.test(id)) return { ok: false, status: 404, error: t("This activity isn't here any more.") };
    const base = this.base(id);
    if (!base) return { ok: false, status: 404, error: t("This activity isn't here any more.") };
    if (!base.axis || !base.detail) return { ok: false, status: 422, error: t("This activity has no recording to trim.") };
    const normalized = normalizeActivityTrim(trim);
    if (!normalized) return { ok: false, status: 422, error: t("Move a handle to trim the start or end, or cut out a middle section.") };
    const result = trimActivity(base.activity as unknown as NativeActivity, base.detail as unknown as ActivityDetailBody, trim!);
    if (!result) return { ok: false, status: 422, error: t("That trim leaves nothing of the recording. Keep a little more.") };

    const hadBackup = base.backup != null;
    const backup: Backup = {
      version: 1, activity: base.activity, detail: base.detail,
      trim: { from: normalized.from, to: normalized.to, ...(normalized.cut ? { cut: normalized.cut } : {}) },
    };
    try {
      this.writeBackup(id, backup);
    } catch (e) {
      this.host.log?.(`Activity trim: original wasn't saved (${e instanceof Error ? e.name : "error"})`);
      return { ok: false, status: 500, error: t("The trim couldn't be saved. Try again.") };
    }
    const written = this.host.store().write([
      { collection: "activity", id, body: result.activity },
      { collection: "activity.detail", id, body: result.detail },
    ]);
    if (written.skipped > 0 || written.conflicts > 0) {
      if (!hadBackup) this.clearBackup(id);
      return { ok: false, status: 500, error: t("The trim couldn't be saved. Try again.") };
    }
    const status = this.status(id);
    if (!status.found) return { ok: false, status: 500, error: t("The trim couldn't be saved. Try again.") };
    return { ok: true, data: { ...status, trim: backup.trim } };
  }

  /** Puts the original recording back and removes the saved copy. Idempotent when nothing was trimmed. */
  restore(id: string): { ok: true; data: TrimStatus } | { ok: false; status: number; error: string } {
    if (!ID.test(id)) return { ok: false, status: 404, error: t("This activity isn't here any more.") };
    const store = this.host.store();
    if (!store.get("activity", id)) return { ok: false, status: 404, error: t("This activity isn't here any more.") };
    const backup = this.readBackup(id);
    if (!backup) return { ok: true, data: this.status(id) };
    const changes: TrimChange[] = [{ collection: "activity", id, body: backup.activity }];
    if (backup.detail) changes.push({ collection: "activity.detail", id, body: backup.detail });
    const written = store.write(changes);
    if (written.skipped > 0 || written.conflicts > 0) {
      return { ok: false, status: 500, error: t("The original couldn't be restored. Try again.") };
    }
    this.clearBackup(id);
    return { ok: true, data: this.status(id) };
  }

  /** GET ?id= → status; GET /data?id= → original bodies; POST /apply {id, trim}; POST /restore {id}. */
  async answer(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const rest = url.pathname.replace(/^\/api\/desktop\/activity-trim\/?/, "");
    try {
      if (rest === "" && request.method === "GET") {
        return json(this.status(url.searchParams.get("id") ?? ""));
      }
      if (rest === "data" && request.method === "GET") {
        const id = url.searchParams.get("id") ?? "";
        const data = this.data(id);
        if (data) return json(data);
        return problem(ID.test(id) && this.host.store().get("activity", id) ? t("This activity has no recording to trim.") : t("This activity isn't here any more."), ID.test(id) && this.host.store().get("activity", id) ? 422 : 404);
      }
      if (rest === "apply" && request.method === "POST") {
        const body = (await request.json().catch(() => null)) as { id?: unknown; trim?: unknown } | null;
        const id = typeof body?.id === "string" ? body.id : "";
        const trim = isBag(body?.trim) ? (body!.trim as unknown as ActivityTrimRange) : null;
        const result = this.apply(id, trim);
        if (!result.ok) return problem(result.error, result.status);
        return json(result.data);
      }
      if (rest === "restore" && request.method === "POST") {
        const body = (await request.json().catch(() => null)) as { id?: unknown } | null;
        const id = typeof body?.id === "string" ? body.id : "";
        const result = this.restore(id);
        if (!result.ok) return problem(result.error, result.status);
        return json(result.data);
      }
    } catch (e) {
      this.host.log?.(`Activity trim failed (${e instanceof Error ? e.name : "error"})`);
      return problem(t("The trim couldn't be saved. Try again."), 500);
    }
    return problem(t("Not allowed."), 405);
  }
}
