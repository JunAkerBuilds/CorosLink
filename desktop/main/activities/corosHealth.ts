// Sleep, HRV, resting and average heart rate, steps, stress and training load from COROS's own MCP server, for someone who keeps the COROS app
// on their phone and has no phone paired here: in Connected mode, with COROS's MCP server added and signed in (Coach
// settings → Tools, or "Connect COROS MCP" on Connections), the computer reads the last days into `health.night` and
// `health.day`, the items the Sleep and Health screens draw. CorosLink read the same tools (its sleepDataService,
// dailyHealthDataService and healthInsightsService); what is read, and how, is in corosHealthParse.ts.
//
// - Only in Connected mode. In Local mode the watch syncs straight to this computer, and that stays the one source.
// - Only reads: the tools it calls only query. It goes through the athlete's own MCP server entry (ai/mcp.ts), and a
//   run never opens a sign-in: only the athlete's "Connect" does.
// - A night or day the phone or the watch wrote is theirs. A night of theirs is never touched; a day of theirs only has
//   what it lacks filled in (COROS's resting heart rate on a day the watch gave steps for). What this service wrote
//   itself it updates, as COROS's figures settle over the next syncs.
// - Answers are read in a worker. A value COROS didn't measure stays out, never zero.
// - The first run reaches back 28 days, a week per call; later runs read the last 7 days again. Daily health and
//   training load are asked for a month in one call every run, and for the week when COROS refuses that.
// - COROS's warning that it is seeing too many calls ends the run, and nothing from it is kept.
// - COROS's recovery and the latest night's HRV status go to `health.status` for readiness on this computer: a new
//   reading replaces the old one, and what a run didn't read stays as it was (readiness lets recovery go after 12 hours).
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { Worker } from "node:worker_threads";
import { t } from "@/lib/i18n";
import { corosMcpUrl, corosRegion, pickCorosServer, type CorosRegion, COROS_REGIONS } from "../ai/corosMcp";
import type { McpHub } from "../ai/mcp";
import type { McpStore } from "../ai/mcpStore";
import { HEALTH_TOOLS, healthRequests, parseHealthAnswers, refusedWindow, type HealthAnswer, type HealthKind, type HealthRequests, type ParsedHealth, type ToolSchema } from "./corosHealthParse";
import type { HealthWorkerResponse } from "./corosHealthWorker";
import { refSeconds } from "../watch/engine/native";
import type { HealthStatusBody } from "@/data/sync/native";

const FIRST_WEEKS = 4;
const DAY_MS = 86_400_000;
const PARSE_TIMEOUT_MS = 30_000;

type Body = Record<string, unknown>;

/** The store as this service uses it (LocalStore). */
export interface HealthStore {
  get(collection: string, id: string): Body | undefined;
  /** Whether the store ever held the item, deleted since included. */
  known?(collection: string, id: string): boolean;
  write(changes: readonly { collection: string; id: string; body?: object }[]): unknown;
}

/** The athlete's COROS MCP server, as this service reaches it (ai/mcp.ts, ai/mcpStore.ts). */
export interface CorosMcpAccess {
  server(): { id: string; name: string; enabled: boolean; region: CorosRegion } | undefined;
  signedIn(id: string): Promise<boolean>;
  tools(id: string): Promise<readonly ToolSchema[]>;
  call(id: string, tool: string, args: Record<string, unknown>): Promise<{ text: string; isError: boolean }>;
  add(region: CorosRegion): Promise<string>;
  enable(id: string): void;
  /** Opens COROS's sign-in in the browser and waits for it. */
  signIn(id: string): Promise<void>;
}

export interface HealthHost {
  store: () => HealthStore;
  localMode: () => boolean;
  mcp: CorosMcpAccess;
  /** Where the service keeps its own state (JSON). */
  stateFile: string;
  /** The answers read into bodies; in a worker when the app runs. */
  parse?: (answers: HealthAnswer[]) => Promise<ParsedHealth>;
  log?: (line: string) => void;
  now?: () => Date;
  timeZone?: string;
}

export type HealthState = "idle" | "running" | "localMode" | "noServer" | "off" | "signin" | "failed";

export interface HealthStatus {
  state: HealthState;
  /** When the last run went through, ISO. */
  lastRun?: string;
  /** Nights and days the last run wrote. */
  nights: number;
  days: number;
  /** The COROS region of the athlete's server. */
  region?: CorosRegion;
  /** Why the last run stopped, in words. */
  problem?: string;
}

interface Saved {
  /** Items this service wrote, by `collection/id`: a hash of the body it wrote, so it knows them again. */
  mine: Record<string, string>;
  /** Set once a run went through: later runs read only the last week. */
  through?: string;
  lastRun?: string;
  nights?: number;
  days?: number;
}

const two = (n: number) => String(n).padStart(2, "0");
const dayKey = (d: Date) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;

/** The same text for the same body, whatever order its members came in. */
function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${stable((value as Body)[k])}`).join(",")}}`;
  return JSON.stringify(value);
}
const hash = (body: unknown) => createHash("sha256").update(stable(body)).digest("base64url").slice(0, 22);

/** The bodies one run writes, given what the store holds: theirs stay theirs, ours are kept current. */
export function healthChanges(parsed: ParsedHealth, store: HealthStore, mine: Record<string, string>): { changes: { collection: string; id: string; body: object }[]; mine: Record<string, string> } {
  const changes: { collection: string; id: string; body: object }[] = [];
  const nextMine = { ...mine };
  const consider = (collection: "health.night" | "health.day", id: string, ours: Body) => {
    const k = `${collection}/${id}`;
    const existing = store.get(collection, id);
    if (!existing) {
      // Deleted here: not brought back, even if this service wrote the item before.
      if (store.known?.(collection, id)) { delete nextMine[k]; return; }
      changes.push({ collection, id, body: ours });
      nextMine[k] = hash(ours);
      return;
    }
    if (mine[k] && mine[k] === hash(existing)) {
      // Laid over what an earlier run wrote: a tool that failed or went missing this run leaves its figures as they
      // were, where writing only this run's would take them away.
      const merged: Body = { ...existing, ...ours };
      if (stable(existing) !== stable(merged)) { changes.push({ collection, id, body: merged }); nextMine[k] = hash(merged); }
      return;
    }
    // The phone's or the watch's.
    delete nextMine[k];
    if (collection === "health.night" && (existing.totalMinutes != null || existing.score != null || (Array.isArray(existing.stages) && existing.stages.length > 0))) return;
    const filled: Body = { ...existing };
    for (const [field, value] of Object.entries(ours)) if (filled[field] === undefined) filled[field] = value;
    if (stable(filled) !== stable(existing)) changes.push({ collection, id, body: filled });
  };
  for (const [id, night] of Object.entries(parsed.nights)) consider("health.night", id, night as unknown as Body);
  for (const [id, day] of Object.entries(parsed.days)) consider("health.day", id, day as unknown as Body);
  return { changes, mine: nextMine };
}

const dayOfCalendar = (d: { year: number; month: number; day: number }) => `${d.year}-${two(d.month)}-${two(d.day)}`;

/**
 * The `health.status` item after a run, or undefined when nothing changed: the recovery read now (dated `now`), the HRV
 * status of a night no older than the one kept, and whatever this run didn't read as it was.
 */
export function healthStatusChange(parsed: ParsedHealth["status"] | undefined, existing: Body | undefined, now: Date): { collection: "health.status"; id: string; body: HealthStatusBody } | undefined {
  const had = (existing ?? {}) as HealthStatusBody;
  const next: HealthStatusBody = { ...had };
  if (parsed?.recovery) next.recovery = { ...parsed.recovery, at: refSeconds(now) };
  if (parsed?.hrv && (!had.hrv?.day || dayOfCalendar(parsed.hrv.day) >= dayOfCalendar(had.hrv.day))) next.hrv = parsed.hrv;
  return stable(next) !== stable(had) ? { collection: "health.status", id: "me", body: next } : undefined;
}

/** `parseHealthAnswers` in a worker thread; in-process when the worker isn't built or can't start. */
export function parseInWorker(script: string): (answers: HealthAnswer[]) => Promise<ParsedHealth> {
  return (answers) => {
    const inProcess = () => Promise.resolve(parseHealthAnswers(answers));
    if (!existsSync(script)) return inProcess();
    let worker: Worker;
    try { worker = new Worker(script); } catch { return inProcess(); }
    return new Promise((resolve, reject) => {
      let settled = false;
      const finish = (work: () => void) => {
        if (settled) return;
        settled = true; clearTimeout(timer); work();
        void worker.terminate();
      };
      const timer = setTimeout(() => finish(() => reject(new Error("health answers took too long to read"))), PARSE_TIMEOUT_MS);
      worker.once("message", (r: HealthWorkerResponse) => finish(() => ("error" in r ? reject(new Error(r.error)) : resolve(r))));
      worker.once("error", (e) => finish(() => reject(e)));
      worker.once("exit", () => finish(() => reject(new Error("the health reader stopped"))));
      worker.postMessage(answers);
    });
  };
}

/** The athlete's MCP servers as this service reaches COROS's; `accountRegion`, the region of their COROS account. */
export function corosMcpAccess(store: McpStore, hub: McpHub, accountRegion: () => CorosRegion | null = () => null): CorosMcpAccess {
  return {
    server: () => {
      const s = pickCorosServer(store.list(), accountRegion());
      const region = s && corosRegion(s.url);
      return s && region ? { id: s.id, name: s.name, enabled: s.enabled, region } : undefined;
    },
    signedIn: async (id) => {
      const s = store.get(id);
      return !!s && (s.auth !== "oauth" || !!(await store.secrets(id)).oauth?.tokens);
    },
    tools: (id) => hub.serverTools(id),
    call: (id, tool, args) => hub.callServerTool(id, tool, args),
    add: async (region) => (await store.add({ name: "COROS", transport: "http", url: corosMcpUrl(region), auth: "oauth" })).id,
    enable: (id) => { store.update(id, { enabled: true }); },
    signIn: (id) => hub.signIn(id),
  };
}

const anomaly = (text: string) => /tool call anomal|session context pollution/i.test(text);
const wantsSignIn = (e: unknown) => !!(e as { signin?: unknown })?.signin;

export class CorosHealth {
  private saved: Saved;
  private running: Promise<HealthStatus> | null = null;
  private status: HealthStatus;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private readonly parse: (answers: HealthAnswer[]) => Promise<ParsedHealth>;
  private readonly now: () => Date;
  /** Tools COROS doesn't list, said once in the log. */
  private readonly missingSaid = new Set<string>();

  constructor(private readonly host: HealthHost) {
    this.parse = host.parse ?? ((answers) => Promise.resolve(parseHealthAnswers(answers)));
    this.now = host.now ?? (() => new Date());
    try {
      const raw = JSON.parse(readFileSync(host.stateFile, "utf8")) as Partial<Saved>;
      const mine = raw.mine && typeof raw.mine === "object" ? Object.fromEntries(Object.entries(raw.mine).filter(([, v]) => typeof v === "string")) : {};
      this.saved = { mine, ...(typeof raw.through === "string" ? { through: raw.through } : {}), ...(typeof raw.lastRun === "string" ? { lastRun: raw.lastRun } : {}),
        ...(typeof raw.nights === "number" ? { nights: raw.nights } : {}), ...(typeof raw.days === "number" ? { days: raw.days } : {}) };
    } catch {
      this.saved = { mine: {} };
    }
    this.status = this.made("idle");
  }

  private made(state: HealthState, problem?: string): HealthStatus {
    const region = this.host.mcp.server()?.region;
    return { state, nights: this.saved.nights ?? 0, days: this.saved.days ?? 0, ...(this.saved.lastRun ? { lastRun: this.saved.lastRun } : {}), ...(region ? { region } : {}), ...(problem ? { problem } : {}) };
  }

  /** Runs soon after launch, then every `everyMs` while the app is open. */
  start(everyMs = 60 * 60_000, firstMs = 20_000): void {
    const tick = (delay: number) => {
      this.timer = setTimeout(() => { void this.run().finally(() => { if (this.timer) tick(everyMs); }); }, delay);
      this.timer.unref?.();
    };
    tick(firstMs);
  }

  stop(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  /** What the page shows: whether it can run here, and how the last run went. */
  async current(): Promise<HealthStatus> {
    if (this.running) return { ...this.status, state: "running" };
    if (this.host.localMode()) return this.made("localMode");
    const server = this.host.mcp.server();
    if (!server) return this.made("noServer");
    if (!server.enabled) return this.made("off");
    if (!(await this.host.mcp.signedIn(server.id))) return this.made("signin");
    // Connected (or out of Local mode) since the last run stopped for it: run now rather than at the next tick.
    if (["noServer", "off", "localMode"].includes(this.status.state)) {
      void this.run();
      return { ...this.status, state: "running" };
    }
    return { ...this.status, region: server.region };
  }

  /** One run; a run already going is joined rather than started twice. */
  run(): Promise<HealthStatus> {
    this.running ??= this.go().finally(() => { this.running = null; });
    return this.running;
  }

  private save(): void {
    try {
      mkdirSync(path.dirname(this.host.stateFile), { recursive: true });
      const temp = `${this.host.stateFile}.tmp`;
      writeFileSync(temp, JSON.stringify(this.saved));
      renameSync(temp, this.host.stateFile);
    } catch (e) {
      this.host.log?.(`COROS health state wasn't saved (${e instanceof Error ? e.name : "error"})`);
    }
  }

  private finish(state: HealthState, problem?: string, written?: { nights: number; days: number }): HealthStatus {
    if (state === "idle" && written) { this.saved.lastRun = this.now().toISOString(); this.saved.nights = written.nights; this.saved.days = written.days; }
    this.save();
    this.status = this.made(state, problem);
    return this.status;
  }

  private failed(e: unknown): HealthStatus {
    if (wantsSignIn(e)) return this.finish("signin", t("COROS MCP wants you to sign in again."));
    this.host.log?.(`COROS health: ${e instanceof Error ? e.message.slice(0, 200) : "error"}`);
    return this.finish("failed", t("COROS MCP couldn't be reached. Check your connection and try again."));
  }

  private async go(): Promise<HealthStatus> {
    if (this.host.localMode()) return this.finish("localMode");
    const server = this.host.mcp.server();
    if (!server) return this.finish("noServer");
    if (!server.enabled) return this.finish("off");
    let tools: readonly ToolSchema[];
    try { tools = await this.host.mcp.tools(server.id); } catch (e) { return this.failed(e); }

    const today = this.now();
    const weeks = this.saved.through ? 1 : FIRST_WEEKS;
    const zone = this.host.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
    const answers: HealthAnswer[] = [];
    for (const kind of Object.keys(HEALTH_TOOLS) as HealthKind[]) {
      const tool = HEALTH_TOOLS[kind].map((name) => tools.find((x) => x.name === name)).find(Boolean);
      if (!tool) {
        // The daily answer has the heart rates on accounts without their own tools.
        const inDaily = (kind === "restingHR" || kind === "avgHR") && tools.some((x) => HEALTH_TOOLS.daily.includes(x.name));
        if (!inDaily && !this.missingSaid.has(kind)) { this.missingSaid.add(kind); this.host.log?.(`COROS health: COROS MCP lists no ${HEALTH_TOOLS[kind].join(" or ")}`); }
        continue;
      }
      let requests: HealthRequests;
      try { requests = healthRequests(kind, tool, today, weeks, zone); } catch (e) {
        this.host.log?.(`COROS health: ${e instanceof Error ? e.message : "a tool"} can't be asked`);
        continue;
      }
      // Newest week first, so a run cut short still has the latest days.
      const queue = requests.long ? [requests.long, ...requests.weeks] : requests.weeks;
      for (const args of queue) {
        if (this.host.localMode()) return this.finish("localMode");
        const long = args === requests.long;
        let answer: { text: string; isError: boolean };
        try { answer = await this.host.mcp.call(server.id, tool.name, args); } catch (e) {
          // COROS may refuse the longer window as a protocol error; the week tells whether it can be reached at all.
          if (long && !wantsSignIn(e)) continue;
          return this.failed(e);
        }
        if (anomaly(answer.text)) {
          this.host.log?.("COROS health: COROS MCP warned of too many calls; nothing from this run is kept");
          return this.finish("failed", t("COROS turned the request away. C-LINK tries again later."));
        }
        if (long && refusedWindow(answer)) continue;
        if (answer.isError) { this.host.log?.(`COROS health: ${tool.name} failed: ${answer.text.slice(0, 200)}`); break; }
        answers.push({ kind, text: answer.text });
        if (long) break;
      }
    }

    let parsed: ParsedHealth;
    try { parsed = await this.parse(answers); } catch (e) {
      this.host.log?.(`COROS health: answers weren't read (${e instanceof Error ? e.message : "error"})`);
      return this.finish("failed", t("COROS answered in a form C-LINK can't read yet."));
    }
    if (parsed.refused) return this.finish("failed", t("COROS turned the request away. C-LINK tries again later."));
    for (const kind of parsed.unread) this.host.log?.(`COROS health: COROS's ${kind} answer came in a form this version can't read`);
    // Nothing from the future: a day COROS dated ahead of this computer's calendar is left out.
    const todayKey = dayKey(today);
    for (const map of [parsed.nights, parsed.days]) for (const id of Object.keys(map)) if (id > todayKey) delete (map as Record<string, unknown>)[id];
    if (parsed.status?.hrv && dayOfCalendar(parsed.status.hrv.day) > todayKey) delete parsed.status.hrv;

    if (this.host.localMode()) return this.finish("localMode");
    const { changes, mine } = healthChanges(parsed, this.host.store(), this.saved.mine);
    const status = healthStatusChange(parsed.status, this.host.store().get("health.status", "me"), today);
    try {
      if (changes.length || status) this.host.store().write(status ? [...changes, status] : changes);
    } catch (e) {
      this.host.log?.(`COROS health: the store refused the write (${e instanceof Error ? e.message : "error"})`);
      return this.finish("failed", t("C-LINK couldn't save what COROS sent. Try again."));
    }
    // Only items of the last year are remembered as this service's.
    const oldest = dayKey(new Date(today.getTime() - 400 * DAY_MS));
    this.saved.mine = Object.fromEntries(Object.entries(mine).filter(([k]) => k.slice(k.indexOf("/") + 1) >= oldest));
    this.saved.through = todayKey;
    const written = { nights: changes.filter((c) => c.collection === "health.night").length, days: changes.filter((c) => c.collection === "health.day").length };
    if (changes.length) this.host.log?.(`COROS health: ${written.nights} nights and ${written.days} days from COROS MCP`);
    return this.finish("idle", undefined, written);
  }

  /** Adds COROS's server for `region` if there is none, turns it on, and signs in. The athlete's click, never a run's. */
  private async connect(region: unknown): Promise<HealthStatus> {
    let server = this.host.mcp.server();
    if (!server) {
      if (typeof region !== "string" || !COROS_REGIONS.includes(region as CorosRegion)) throw new Error(t("Pick your COROS account's region."));
      await this.host.mcp.add(region as CorosRegion);
      server = this.host.mcp.server();
      if (!server) throw new Error(t("That didn't work."));
    }
    if (!server.enabled) this.host.mcp.enable(server.id);
    // Also when the last run was told to sign in again: tokens COROS no longer takes can still be stored, and with
    // them kept the button would do nothing.
    if (!(await this.host.mcp.signedIn(server.id)) || this.status.state === "signin") await this.host.mcp.signIn(server.id);
    if (!(await this.host.mcp.signedIn(server.id))) return this.current();
    return this.run();
  }

  /** The endpoint: GET for the status; POST { action: "run" } to read now, { action: "connect", region } to connect. */
  async answer(request: Request): Promise<Response> {
    const headers = { "Cache-Control": "no-store" };
    if (request.method === "GET") return Response.json(await this.current(), { headers });
    if (request.method !== "POST") return Response.json({ error: { message: t("Not allowed.") } }, { status: 405, headers });
    if (this.host.localMode()) return Response.json(await this.current(), { headers });
    const body = (await request.json().catch(() => ({}))) as { action?: unknown; region?: unknown };
    try {
      if (body.action === "connect") return Response.json(await this.connect(body.region), { headers });
      return Response.json(await this.run(), { headers });
    } catch (e) {
      return Response.json({ error: { message: e instanceof Error ? e.message : t("That didn't work.") } }, { status: 502, headers });
    }
  }
}
