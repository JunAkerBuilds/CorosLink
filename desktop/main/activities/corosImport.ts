// Activities from the athlete's COROS account, for someone who keeps the COROS app on their phone and has no phone
// paired here: in Connected mode, signed in to COROS (the `hub.session` item the Connections sign-in writes), the
// computer lists what COROS recorded and brings each new one in with its FIT file.
//
// - Only in Connected mode. In Local mode the watch syncs straight to this computer, and that stays the one source.
// - Only reads from COROS: the list, and each activity's FIT file from COROS's own hosts or storage buckets.
// - COROS's id is the activity's id here, the id the phone uses: a phone paired later updates the same item, and a
//   copy read from the watch is merged into it by the store's rule (duplicates.ts), keeping COROS's id.
// - An activity deleted here (a deletion marker) is never brought back. A start-and-stop blip is left out.
// - A name changed on COROS (Training Hub, the COROS app) since the last run is taken over, for any activity in the
//   run's window. Only a change is: the name a phone gave its copy stays until COROS's own name moves.
// - The FIT file is parsed in a worker. Without a detail the activity still comes in; its FIT is asked for again on
//   the next runs, a few times.
// - A strength workout a phone sent without the watch's sets gets its FIT file once, for the sets in it.
// - A pool swim whose detail has no lengths yet has its FIT file read once (the one kept here, else COROS's), for the
//   lengths in it.
// - The first run reaches back 30 days; later runs from the day before the last complete one. At most 50 new
//   activities a run, so a long gap fills over a few runs without holding COROS for minutes.
// - Older history comes in behind that: once a run has caught up, what is left of its 50 goes back through the
//   account 90 days at a time, newest first, until two years in a row have nothing (or 2010). While it is filling,
//   runs come every few minutes rather than every half hour, so a long history is in within hours of signing in.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { Worker } from "node:worker_threads";
import { activities, activityFileURL, FIT_FILE, isActivityFileURL, type HubActivity } from "@/server/hub/activities";
import { TrainingHub, type HubSession } from "@/server/hub/client";
import { readShared, SHARED_COLLECTION, SHARED_ID } from "@/server/hub/shared";
import { t } from "@/lib/i18n";
import { activityBody, isBlip, sportForCorosCode, SPORT_TITLES, type ActivitySummary } from "../watch/engine/workoutSummary";
import { detailFromFit } from "./duplicates";
import type { FitDetailRequest, FitDetailResponse } from "./fitWorker";

const FIRST_DAYS = 30;
/** Every run lists at least this far back: an activity reaches COROS when the watch next syncs, which can be days after it was done. */
const LOOK_BACK_DAYS = 30;
const MAX_NEW = 50;
const MAX_TRIES = 3;
/** Older history: how much of it one list call covers, how many calls a run makes at most, and when to stop. */
const HISTORY_WINDOW_DAYS = 90;
const HISTORY_WINDOWS_A_RUN = 8;
const HISTORY_EMPTY_DAYS = 730;
const HISTORY_FLOOR = "20100101";
/** How soon the next run comes while older history is still coming in. */
const HISTORY_EVERY_MS = 3 * 60_000;
const MAX_FIT_BYTES = 32 << 20;
const FIT_TIMEOUT_MS = 60_000;
const DAY_MS = 86_400_000;

type Body = Record<string, unknown>;

/** The store as the import uses it (LocalStore). */
export interface ImportStore {
  get(collection: string, id: string): Body | undefined;
  known(collection: string, id: string): boolean;
  write(changes: readonly { collection: string; id: string; body?: object }[]): unknown;
}

export interface ImportHost {
  store: () => ImportStore;
  localMode: () => boolean;
  fitFolder: string;
  /** Where the import keeps its own state (JSON). */
  stateFile: string;
  hub?: TrainingHub;
  fetch?: typeof fetch;
  /** An activity's detail from its FIT file; in a worker when the app runs. */
  detail?: (request: FitDetailRequest) => Promise<Body | null>;
  /** Signs in again with the saved login in place of a token COROS refused (corosLogin.ts); throws when it can't. */
  renew?: (deadToken: string) => Promise<unknown>;
  log?: (line: string) => void;
  now?: () => Date;
}

export type ImportState = "idle" | "running" | "localMode" | "signedOut" | "failed";

export interface ImportStatus {
  state: ImportState;
  /** When the last run finished, ISO. */
  lastRun?: string;
  /** Activities brought in by the last run. */
  added: number;
  /** Why the last run stopped, in words. */
  problem?: string;
  /** Older history: still coming in, back to `historyFrom` (`YYYYMMDD`) so far, or all in. */
  history?: "filling" | "done";
  historyFrom?: string;
}

interface Saved {
  /** The last day (`YYYYMMDD`) a run went through completely. */
  through?: string;
  /** Activities in without a detail yet: their sport, and how many times the FIT was asked for. */
  pending: Record<string, { sportType: number; tries: number }>;
  lastRun?: string;
  added?: number;
  /** Older history: the next window ends the day before `before` (`YYYYMMDD`); `empty` is how many days back nothing was found. */
  history?: { before: string; empty: number; done?: boolean };
  /** The name COROS listed last run for each activity in the run's window, to tell when it has been renamed there. */
  names?: Record<string, string>;
}

const two = (n: number) => String(n).padStart(2, "0");
/** `YYYYMMDD` on this computer's calendar, as COROS's list takes days. */
export const hubDay = (d: Date): string => `${d.getFullYear()}${two(d.getMonth() + 1)}${two(d.getDate())}`;
const fromHubDay = (day: string): Date => new Date(Number(day.slice(0, 4)), Number(day.slice(4, 6)) - 1, Number(day.slice(6, 8)));

const isHistory = (v: unknown): v is Saved["history"] => {
  const h = v as Saved["history"];
  return typeof h === "object" && h !== null && typeof h.before === "string" && /^\d{8}$/.test(h.before) && typeof h.empty === "number";
};

/** The `activity` body for an activity COROS listed, or null for one the app never lists. */
export function importedBody(a: HubActivity): Body | null {
  const sport = sportForCorosCode(a.sportType) ?? "other";
  const summary: ActivitySummary = {
    id: a.id, name: a.name ?? SPORT_TITLES[sport], sport, sportCode: a.sportType, start: new Date(a.startTime * 1000),
    distanceMeters: a.distanceMeters, durationSeconds: a.durationSeconds, averageHR: a.averageHR, maxHR: a.maxHR,
    calories: a.calories, trainingLoad: a.trainingLoad, elevationGain: a.elevationGain, averageCadence: a.averageCadence,
    averagePower: a.averagePower,
  };
  return isBlip(summary) ? null : activityBody(summary);
}

/** `detailFromFit` in a worker thread; in-process when the worker isn't built or can't start. */
export function detailInWorker(script: string): (request: FitDetailRequest) => Promise<Body | null> {
  return (request) => {
    const inProcess = () => Promise.resolve(detailFromFit(request.fit, request.sport, request.thresholdHR));
    if (!existsSync(script)) return inProcess();
    let worker: Worker;
    try { worker = new Worker(script); } catch { return inProcess(); }
    return new Promise((resolve) => {
      let settled = false;
      const finish = (detail: Body | null) => {
        if (settled) return;
        settled = true; clearTimeout(timer); resolve(detail);
        void worker.terminate();
      };
      const timer = setTimeout(() => finish(null), 60_000);
      worker.once("message", (response: FitDetailResponse) => finish(response.detail));
      worker.once("error", () => finish(null));
      worker.once("exit", () => finish(null));
      worker.postMessage(request);
    });
  };
}

const said = (e: unknown): string => (e instanceof Error && e.name.startsWith("Hub") ? e.message : t("COROS couldn't be reached. Check your connection and try again."));

export class CorosImport {
  private saved: Saved;
  private running: Promise<ImportStatus> | null = null;
  /** When a run last started (ms), whatever came of it: what "a check a moment ago" is measured from. */
  private startedAt = 0;
  /** The token of a session COROS said had ended. */
  private expiredToken: string | null = null;
  private status: ImportStatus;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private readonly hub: TrainingHub;
  private readonly fetchImpl: typeof fetch;
  private readonly detail: (request: FitDetailRequest) => Promise<Body | null>;
  private readonly now: () => Date;
  /** Strength workouts whose FIT was asked for this time the app runs: not asked again until it restarts. */
  private readonly setsAsked = new Set<string>();
  private readonly lengthsAsked = new Set<string>();

  constructor(private readonly host: ImportHost) {
    this.hub = host.hub ?? new TrainingHub();
    this.fetchImpl = host.fetch ?? ((...args) => fetch(...args));
    this.detail = host.detail ?? ((r) => Promise.resolve(detailFromFit(r.fit, r.sport, r.thresholdHR)));
    this.now = host.now ?? (() => new Date());
    try {
      const raw = JSON.parse(readFileSync(host.stateFile, "utf8")) as Partial<Saved>;
      this.saved = { pending: typeof raw.pending === "object" && raw.pending ? raw.pending : {}, ...(typeof raw.through === "string" && /^\d{8}$/.test(raw.through) ? { through: raw.through } : {}),
        ...(typeof raw.lastRun === "string" ? { lastRun: raw.lastRun } : {}), ...(typeof raw.added === "number" ? { added: raw.added } : {}),
        ...(isHistory(raw.history) ? { history: raw.history } : {}),
        ...(typeof raw.names === "object" && raw.names && !Array.isArray(raw.names) ? { names: Object.fromEntries(Object.entries(raw.names as Record<string, unknown>).filter((e): e is [string, string] => typeof e[1] === "string")) } : {}) };
    } catch {
      this.saved = { pending: {} };
    }
    this.status = { state: "idle", added: this.saved.added ?? 0, ...(this.saved.lastRun ? { lastRun: this.saved.lastRun } : {}), ...this.historyStatus() };
  }

  private historyStatus(): Pick<ImportStatus, "history" | "historyFrom"> {
    const h = this.saved.history;
    return h ? { history: h.done ? "done" : "filling", historyFrom: h.before } : {};
  }

  /** Older history still to come in, and the last run went through: the next run comes soon. */
  private filling(): boolean {
    return this.status.state === "idle" && !!this.saved.history && !this.saved.history.done;
  }

  /** Runs soon after launch, then every `everyMs` while the app is open. */
  start(everyMs = 30 * 60_000, firstMs = 15_000): void {
    const tick = (delay: number) => {
      this.timer = setTimeout(() => { void this.run().finally(() => { if (this.timer) tick(this.filling() ? Math.min(everyMs, HISTORY_EVERY_MS) : everyMs); }); }, delay);
      this.timer.unref?.();
    };
    tick(firstMs);
  }

  stop(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  /** What the page shows: whether it can run here, and how the last run went. */
  current(): ImportStatus {
    if (this.running) return { ...this.status, state: "running" };
    if (this.host.localMode()) return { ...this.status, state: "localMode" };
    if (!this.session()) return { ...this.status, state: "signedOut" };
    // Signed in (or out of Local mode) since the last run stopped for it: run now rather than at the next tick.
    if ((this.status.state === "signedOut" && this.session()?.accessToken !== this.expiredToken) || this.status.state === "localMode") {
      void this.run();
      return { ...this.status, state: "running" };
    }
    return this.status;
  }

  /** One run; a run already going is joined rather than started twice. */
  run(): Promise<ImportStatus> {
    if (!this.running) {
      this.startedAt = this.now().getTime();
      this.running = this.go().finally(() => { this.running = null; });
    }
    return this.running;
  }

  /**
   * A run unless one started less than `minMs` ago: for the window coming to the front and screens that show
   * activities opening, as CorosLink asked COROS whenever its Calendar opened, without asking on every click.
   */
  runIfStale(minMs: number): Promise<ImportStatus> {
    if (this.running) return this.running;
    if (this.startedAt && this.now().getTime() - this.startedAt < minMs) return Promise.resolve(this.current());
    return this.run();
  }

  private session(): HubSession | null {
    return readShared(this.host.store().get(SHARED_COLLECTION, SHARED_ID))?.session ?? null;
  }

  private save(): void {
    try {
      mkdirSync(path.dirname(this.host.stateFile), { recursive: true });
      const temp = `${this.host.stateFile}.tmp`;
      writeFileSync(temp, JSON.stringify(this.saved));
      renameSync(temp, this.host.stateFile);
    } catch (e) {
      this.host.log?.(`COROS import state wasn't saved (${e instanceof Error ? e.name : "error"})`);
    }
  }

  /** COROS ended the session: remembered by its token, so it isn't sent again, and said once in Error logs. */
  private expired(session: HubSession, added: number, problem: string, error?: unknown): ImportStatus {
    if (this.expiredToken !== session.accessToken) {
      const code = (error as { corosCode?: unknown } | undefined)?.corosCode;
      this.host.log?.(`COROS import: COROS ended the Training Hub session${typeof code === "string" && code ? ` (COROS ${code})` : ""}. Sign in again on Connections.`);
    }
    this.expiredToken = session.accessToken;
    return this.finish("signedOut", added, problem);
  }

  private finish(state: ImportState, added: number, problem?: string): ImportStatus {
    // "Checked" means a run that went through: one stopped before COROS answered keeps the last one's time.
    if (state === "idle") { this.saved.lastRun = this.now().toISOString(); this.saved.added = added; }
    this.save();
    this.status = { state, added: this.saved.added ?? 0, ...(this.saved.lastRun ? { lastRun: this.saved.lastRun } : {}), ...this.historyStatus(), ...(problem ? { problem } : {}) };
    return this.status;
  }

  /** COROS refused `session`: true when the saved login signed in again (the store then has the new session). */
  private async renewed(session: HubSession): Promise<boolean> {
    if (!this.host.renew) return false;
    try { await this.host.renew(session.accessToken); return true; } catch { return false; }
  }

  /** One run; `again` is the run after the saved login signed in again, which doesn't renew a second time. */
  private async go(again = false): Promise<ImportStatus> {
    if (this.host.localMode()) return this.finish("localMode", 0);
    const session = this.session();
    if (!session) return this.finish("signedOut", 0);
    const today = this.now();
    // A session COROS already ended isn't tried again until the athlete signs in (a new token).
    if (session.accessToken === this.expiredToken) return this.finish("signedOut", 0, t("COROS signed you out. Sign in again on Connections."));
    const from = this.saved.through
      ? new Date(Math.min(fromHubDay(this.saved.through).getTime() - DAY_MS, today.getTime() - LOOK_BACK_DAYS * DAY_MS))
      : new Date(today.getTime() - FIRST_DAYS * DAY_MS);
    let listed: HubActivity[];
    try {
      listed = await activities(this.hub, session, hubDay(from), hubDay(today));
    } catch (e) {
      if (e instanceof Error && e.name === "HubExpired") {
        if (!again && await this.renewed(session)) return this.go(true);
        return this.expired(session, 0, t("COROS signed you out. Sign in again on Connections."), e);
      }
      return this.finish("failed", 0, said(e));
    }
    let added = 0, capped = false, setsAsked = 0;
    const namesBefore = this.saved.names ?? {};
    // Kept for what this run lists, so the list never grows past the window.
    this.saved.names = Object.fromEntries(listed.flatMap((a) => (a.name ? [[a.id, a.name]] : [])));
    try {
      // Oldest first, so a capped run leaves the newest for the next one and `through` stays honest.
      for (const a of listed.sort((x, y) => x.startTime - y.startTime)) {
        if (this.host.localMode()) return this.finish("localMode", added);
        const store = this.host.store();
        if (store.known("activity", a.id)) {
          this.takeNewName(store, a, namesBefore[a.id]);
          if (this.saved.pending[a.id] && store.get("activity", a.id) && !store.get("activity.detail", a.id)) await this.fillDetail(session, a.id);
          else if (setsAsked < MAX_NEW && (await this.fillSets(session, a) || await this.fillLengths(session, a))) setsAsked++;
          continue;
        }
        if (added >= MAX_NEW) { capped = true; break; }
        if (await this.bringIn(session, a)) added++;
      }
      // Caught up: what is left of this run's allowance goes to older history.
      if (!capped) added += await this.olderHistory(session, today, MAX_NEW - added);
      // Activities from before this run's window still waiting for their detail.
      const listedIds = new Set(listed.map((a) => a.id));
      for (const id of Object.keys(this.saved.pending)) if (!listedIds.has(id)) await this.fillDetail(session, id);
    } catch (e) {
      if (e instanceof Error && e.name === "HubExpired") {
        // What came in so far stays; the next run, with the new session, carries on from the same day.
        if (!again && await this.renewed(session)) return this.go(true);
        return this.expired(session, added, t("COROS signed you out. Sign in again on Connections."), e);
      }
      return this.finish("failed", added, said(e));
    }
    if (!capped) this.saved.through = hubDay(today);
    if (added) this.host.log?.(`COROS import: ${added} activit${added === 1 ? "y" : "ies"} brought in`);
    return this.finish("idle", added);
  }

  /** COROS lists another name than last run: the activity here takes it. */
  private takeNewName(store: ImportStore, a: HubActivity, before: string | undefined): void {
    if (!a.name || before === undefined || a.name === before) return;
    const had = store.get("activity", a.id);
    if (!had || had.name === a.name) return;
    store.write([{ collection: "activity", id: a.id, body: { ...had, name: a.name } }]);
    this.host.log?.("COROS import: an activity was renamed on COROS");
  }

  /** Brings one listed activity in with its detail. False when it is left out or arrived some other way meanwhile. */
  private async bringIn(session: HubSession, a: HubActivity): Promise<boolean> {
    const body = importedBody(a);
    if (!body) return false;
    const detail = await this.fetchDetail(session, a.id, a.sportType, String(body.sport));
    // The FIT may have taken a while: a phone or the watch may have brought the activity in meanwhile.
    if (this.host.store().known("activity", a.id)) return false;
    this.host.store().write([{ collection: "activity", id: a.id, body }, ...(detail ? [{ collection: "activity.detail", id: a.id, body: detail }] : [])]);
    if (detail) delete this.saved.pending[a.id];
    else this.saved.pending[a.id] = { sportType: a.sportType, tries: 1 };
    return true;
  }

  /**
   * Older history, newest first, up to `allowance` activities: 90 days a list call, from where the last run left off.
   * Stopping mid-window, the next run starts again on the day it stopped at; what is already here is skipped.
   */
  private async olderHistory(session: HubSession, today: Date, allowance: number): Promise<number> {
    const h = this.saved.history ??= { before: hubDay(new Date(today.getTime() - FIRST_DAYS * DAY_MS)), empty: 0 };
    let added = 0;
    for (let windows = 0; windows < HISTORY_WINDOWS_A_RUN && !h.done && added < allowance; windows++) {
      const end = new Date(fromHubDay(h.before).getTime() - DAY_MS / 2);
      const start = new Date(end.getTime() - (HISTORY_WINDOW_DAYS - 1) * DAY_MS);
      const listed = await activities(this.hub, session, hubDay(start), hubDay(end));
      let stoppedOn: string | null = null;
      for (const a of listed.sort((x, y) => y.startTime - x.startTime)) {
        if (this.host.localMode()) return added;
        if (this.host.store().known("activity", a.id)) continue;
        if (added >= allowance) { stoppedOn = hubDay(new Date(a.startTime * 1000)); break; }
        if (await this.bringIn(session, a)) added++;
      }
      if (stoppedOn) { h.before = hubDay(new Date(fromHubDay(stoppedOn).getTime() + DAY_MS * 1.5)); break; }
      h.before = hubDay(start);
      h.empty = listed.length ? 0 : h.empty + HISTORY_WINDOW_DAYS;
      if (h.empty >= HISTORY_EMPTY_DAYS || h.before <= HISTORY_FLOOR) {
        h.done = true;
        this.host.log?.("COROS import: older history is all in");
      }
    }
    return added;
  }

  /** Asks again for the FIT of an activity in without a detail, until it has tried enough. */
  private async fillDetail(session: HubSession, id: string): Promise<void> {
    const waiting = this.saved.pending[id];
    const store = this.host.store();
    const activity = store.get("activity", id);
    if (!waiting || !activity || store.get("activity.detail", id)) { delete this.saved.pending[id]; return; }
    const detail = await this.fetchDetail(session, id, waiting.sportType, String(activity.sport ?? "other"));
    if (detail) {
      if (!this.host.store().get("activity.detail", id)) this.host.store().write([{ collection: "activity.detail", id, body: detail }]);
      delete this.saved.pending[id];
    } else if (++waiting.tries >= MAX_TRIES) {
      delete this.saved.pending[id];
    }
  }

  /**
   * A strength workout a phone sent with a detail and no FIT file here: its FIT is asked for once, kept beside the
   * watch's, and the sets the watch logged in it are added to the phone's detail. True when COROS was asked.
   */
  private async fillSets(session: HubSession, a: HubActivity): Promise<boolean> {
    const store = this.host.store();
    const activity = store.get("activity", a.id), had = store.get("activity.detail", a.id);
    if (activity?.sport !== "strength" || !had || Array.isArray(had.sets) || this.setsAsked.has(a.id)) return false;
    if (existsSync(path.join(this.host.fitFolder, `${a.id}.fit`))) return false;
    this.setsAsked.add(a.id);
    let sets: unknown;
    // COROS ending the session (or anything else thrown) isn't an answer: asked again on the next run.
    try { sets = (await this.fetchDetail(session, a.id, a.sportType, "strength"))?.sets; } catch (error) { this.setsAsked.delete(a.id); throw error; }
    const now = this.host.store().get("activity.detail", a.id);
    if (Array.isArray(sets) && sets.length && now && !Array.isArray(now.sets)) this.host.store().write([{ collection: "activity.detail", id: a.id, body: { ...now, sets } }]);
    return true;
  }

  /**
   * A pool swim with a detail and no lengths in it (one made before lengths were read, or sent by a phone): its FIT
   * file is read once for the lengths the watch logged, the one kept here first, COROS's when that has none. They are
   * added to the detail; an empty list marks a swim whose file has none, so it isn't read again. True when COROS was asked.
   */
  private async fillLengths(session: HubSession, a: HubActivity): Promise<boolean> {
    const store = this.host.store();
    const activity = store.get("activity", a.id), had = store.get("activity.detail", a.id);
    if (activity?.sport !== "poolSwim" || !had || Array.isArray(had.lengths) || this.lengthsAsked.has(a.id)) return false;
    this.lengthsAsked.add(a.id);
    const has = (detail: Body | null) => Array.isArray(detail?.lengths) && detail.lengths.length > 0;
    let detail: Body | null = null, asked = false;
    try {
      const file = path.join(this.host.fitFolder, `${a.id}.fit`);
      if (existsSync(file)) detail = await this.detail({ fit: readFileSync(file), sport: "poolSwim" });
    } catch { /* COROS's file is asked for instead */ }
    if (!has(detail)) {
      asked = true;
      // COROS ending the session (or anything else thrown) isn't an answer: asked again on the next run.
      try { detail = await this.fetchDetail(session, a.id, a.sportType, "poolSwim"); } catch (error) { this.lengthsAsked.delete(a.id); throw error; }
    }
    const now = this.host.store().get("activity.detail", a.id);
    if (detail && now && !Array.isArray(now.lengths)) {
      this.host.store().write([{ collection: "activity.detail", id: a.id, body: { ...now, lengths: has(detail) ? detail.lengths : [], ...(has(detail) && detail.poolM != null ? { poolM: detail.poolM } : {}) } }]);
    }
    return asked;
  }

  /** The activity's detail from its FIT file, which is kept beside the watch's; null when there is none to make. */
  private async fetchDetail(session: HubSession, id: string, sportType: number, sport: string): Promise<Body | null> {
    let fit: Uint8Array;
    try {
      const link = await activityFileURL(this.hub, session, id, sportType);
      fit = await this.download(link);
    } catch (e) {
      if (e instanceof Error && e.name === "HubExpired") throw e;
      this.host.log?.(`COROS import: no FIT file for an activity (${e instanceof Error ? e.name : "error"})`);
      return null;
    }
    const threshold = this.host.store().get("view.training", "me")?.thresholdHr;
    const detail = await this.detail({ fit, sport, ...(typeof threshold === "number" && Number.isFinite(threshold) ? { thresholdHR: threshold } : {}) });
    if (!detail) return null;
    try {
      mkdirSync(this.host.fitFolder, { recursive: true });
      const file = path.join(this.host.fitFolder, `${id}.fit`);
      if (!existsSync(file)) writeFileSync(file, fit);
    } catch { /* the detail stands without the file */ }
    return detail;
  }

  /** Whether COROS may be asked for an activity's file now: Connected mode, signed in, a session COROS hasn't ended. */
  canAsk(): boolean {
    const session = this.host.localMode() ? null : this.session();
    return !!session && session.accessToken !== this.expiredToken;
  }

  /** COROS's own file of one activity (FIT unless asked), for export (exporter.ts); null when COROS can't be asked or has none. */
  async originalFile(id: string, sportType: number, fileType = FIT_FILE): Promise<Uint8Array | null> {
    if (!this.canAsk()) return null;
    const session = this.session()!;
    try {
      return await this.download(await activityFileURL(this.hub, session, id, sportType, fileType));
    } catch (e) {
      if (e instanceof Error && e.name === "HubExpired") this.expiredToken = session.accessToken;
      return null;
    }
  }

  private async download(link: string): Promise<Uint8Array> {
    if (!isActivityFileURL(link)) throw new Error("not a COROS file");
    const response = await this.fetchImpl(link, { redirect: "error", cache: "no-store", signal: AbortSignal.timeout(FIT_TIMEOUT_MS) });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    if (Number(response.headers.get("content-length") ?? 0) > MAX_FIT_BYTES) throw new Error("too large");
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.byteLength > MAX_FIT_BYTES || bytes.byteLength < 14) throw new Error("not a file");
    return bytes;
  }

  /** The import's endpoint: GET for its status, POST to run now (`?ifOlderThan=<seconds>`: unless one ran that recently). */
  async answer(request: Request): Promise<Response> {
    const headers = { "Cache-Control": "no-store" };
    if (request.method === "POST") {
      if (this.host.localMode()) return Response.json(this.current(), { headers });
      const older = Number(new URL(request.url).searchParams.get("ifOlderThan"));
      if (Number.isFinite(older) && older > 0) return Response.json(await this.runIfStale(Math.min(older, 3600) * 1000), { headers });
      return Response.json(await this.run(), { headers });
    }
    if (request.method === "GET") return Response.json(this.current(), { headers });
    return Response.json({ error: { message: t("Not allowed.") } }, { status: 405, headers });
  }
}
