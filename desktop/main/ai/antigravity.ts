// Antigravity: Coach answered by Google's Antigravity agent with the athlete's Google account, over ACP. Its runtime
// is not installed with C-LINK: the pinned release (about 115 MB on a Mac) is downloaded from Google when the athlete
// first signs in, checked against its SHA-256, and kept in the app's data folder with a private sign-in of its own.
import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { createWriteStream, existsSync } from "node:fs";
import { mkdir, readdir, rename, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { stripVTControlCharacters } from "node:util";
import type { CoachModel } from "@/lib/coach/loop";
import { CoachModelError } from "@/server/coach/anthropic";
import { AcpAgent, acpAnswer, acpFailure, allowCoachTools, sessionModels } from "./acp";
import { agentModel, type AgentAsk } from "./agent";
import { BRIDGE_NAME, bridgeStdioServer } from "./bridge";
import type { AccountProvider } from "./service";
import { Trace, TRACING } from "./trace";
import { t } from "@/lib/i18n";

const VERSION = "1.4.3";
const BASE = "https://dl.google.com/agy-extensions/releases";
/** From the registry's agent.json for 1.4.3. */
const RELEASES: Record<string, { url: string; sha256: string; bytes: number }> = {
  "darwin-arm64": { url: `${BASE}/macos/agy-acp-server-1.4.3-darwin-arm64.zip`, sha256: "c57db0a9b8b712daa9c3c17cdb990a61842ea569f279e8bd79d7aa85a303b20b", bytes: 114_147_623 },
  "darwin-x64": { url: `${BASE}/macos/agy-acp-server-1.4.3-darwin-x86_64.zip`, sha256: "9392dbbdad7f0663dbfb5a0bf641297b0cf80d2ee9cd2d49a616bbbc7378731d", bytes: 119_801_100 },
  "linux-x64": { url: `${BASE}/linux/agy-acp-server-1.4.3-linux-x86_64.zip`, sha256: "0634ce5306ba92c932945455e7a83fda78e2d99c33fa8aa6ee0566206a382714", bytes: 336_846_435 },
  "linux-arm64": { url: `${BASE}/linux/agy-acp-server-1.4.3-linux-arm64.zip`, sha256: "05c153443b0b1175151c760eeddea538950bc9843e317d54786a1f03670182bc", bytes: 322_887_047 },
  "win32-x64": { url: `${BASE}/windows/agy-acp-server-1.4.3-windows-x86_64.zip`, sha256: "54c2e16378d9a4952e1da70e355f3c33c4f284308d6de48ab3e6e34a127bd325", bytes: 131_267_135 },
  "win32-arm64": { url: `${BASE}/windows/agy-acp-server-1.4.3-windows-arm64.zip`, sha256: "fcd46431ad33d3b510ce0b98fe7b43d095bd8b3f1c363ee2d57faa7ee981c7bb", bytes: 134_301_870 },
};
const PROTOCOL = 2;
const AUTH_LINK = "Open the following link to authenticate the ACP server: ";
/** A download that gets nothing for this long is given up. */
const STALL_MS = 60_000;
const LOGIN_MS = 6 * 60_000;
/** A sign-in step this slow says so, with the agent's last words. */
const SLOW_MS = 20_000;
const LOG_LINES = 30;
const win = process.platform === "win32";
/**
 * How long listing the models may take. On Windows each start unpacks the agent (about 7,400 files, 321 MB) while
 * the antivirus scans it: a minute or more on a small PC, before the agent says anything.
 */
const MODELS_MS = win ? 4 * 60_000 : 60_000;
/**
 * Removing a run's temp folder right after its programs end: Windows may still hold a file for a moment. Few retries:
 * Node retries each locked file, and a folder still held by a stray process would otherwise take minutes.
 */
const RM_RETRY = { recursive: true, force: true, maxRetries: 2, retryDelay: 200 } as const;
/**
 * How long a kept Antigravity waits for the next question before it's stopped: about 300 MB kept, against a minute's
 * start (T3 Code keeps agents that can't resume a conversation themselves for 30 minutes too).
 */
const KEEP_MS = 30 * 60_000;
/** Clearing old leftovers in the background: what is still held is left for the next time. */
const RM_ONCE = { recursive: true, force: true } as const;
const FILES = win ? { server: "agy_acp_server.exe", harness: "localharness_external.exe" } : { server: "agy_acp_server.par", harness: "localharness_external" };

/** Ambient Google credentials and settings that must not reach the agent: it uses only its own sign-in. */
const AMBIENT = ["GEMINI_API_KEY", "GOOGLE_API_KEY", "GOOGLE_APPLICATION_CREDENTIALS", "GOOGLE_CLOUD_PROJECT", "GOOGLE_CLOUD_LOCATION", "GOOGLE_CLOUD_QUOTA_PROJECT", "GOOGLE_GENAI_USE_VERTEXAI", "GCLOUD_PROJECT", "CLOUDSDK_CORE_PROJECT", "GEMINI_HOME", "ANTIGRAVITY_HARNESS_PATH", "AGY_ACP_FORCE_FILE_STORAGE", "BROWSER", "PYTHONUNBUFFERED", "ELECTRON_RUN_AS_NODE"];

/** The sign-in link the agent prints, when it asks for one. */
export const signInLink = (line: string): string | null => {
  const at = line.indexOf(AUTH_LINK);
  if (at < 0) return null;
  const url = line.slice(at + AUTH_LINK.length).trim().split(/\s/)[0];
  return /^https:\/\/accounts\.google\.com\//.test(url) ? url : null;
};

/**
 * The agent's environment: the computer's own, without ambient Google settings (Windows keys are case-insensitive),
 * with its private home. Python's webbrowser runs $BROWSER with the sign-in link; a command that exits at once means
 * a page is never opened behind the athlete's back. Windows has no `true`, so Electron runs as Node there, and shlex
 * reads the command, so its path uses forward slashes.
 */
export function agentEnv(input: { home: string; harness: string; temp: string }, base: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform, node: string = process.execPath): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(base)) if (!AMBIENT.includes(k.toUpperCase())) env[k] = v;
  return {
    ...env, GEMINI_HOME: input.home, ANTIGRAVITY_HARNESS_PATH: input.harness, AGY_ACP_FORCE_FILE_STORAGE: "1", PYTHONUNBUFFERED: "1",
    ...(platform === "win32"
      ? { ELECTRON_RUN_AS_NODE: "1", BROWSER: `'${node.replaceAll("\\", "/").replaceAll("'", "")}' -e 0 %s`, TEMP: input.temp, TMP: input.temp }
      : { BROWSER: "true", TMPDIR: input.temp }),
  };
}

/** Coach's session: no built-in tools at all, Coach's tools declared up front, Coach's rules added. */
export function sessionExtra(system: string) {
  return { _meta: { antigravity: { enabledTools: [], eagerMcpServers: [BRIDGE_NAME], ...(system ? { systemPrompt: { append: system } } : {}) } } };
}

type Phase = "downloading" | "unpacking" | "starting" | "signing-in" | "checking-plan";

interface Login {
  phase: Phase; since: number; started: number; pct: number;
  /** Google's page, once the agent has given it. */
  url?: string;
  /** The agent's last log line, said when a step is slow. */
  lastLine?: string;
  /** Each step reached and when, for the error report. */
  steps: string[];
  cancelled: boolean; abort: AbortController; agent?: AcpAgent;
}

/** What the page says while a sign-in is under way. */
export function loginMessage(login: Pick<Login, "phase" | "since" | "pct" | "url" | "lastLine">, now = Date.now()): string {
  const slow = now - login.since > SLOW_MS;
  const last = slow && login.lastLine ? ` ${t("Antigravity's last message: “{line}”", { line: login.lastLine.slice(0, 200) })}` : "";
  switch (login.phase) {
    case "downloading": return t("Downloading Antigravity… {pct}%", { pct: login.pct });
    case "unpacking": return t("Unpacking Antigravity…");
    case "starting": return (slow ? t("Antigravity is still starting. Its first start can take a few minutes, longer on Windows while your antivirus checks it.") : t("Starting Antigravity…")) + last;
    case "signing-in":
      if (login.url) return t("Finish signing in with Google in your browser. Closed the page? Open it again.");
      return (slow ? t("Antigravity hasn't given Google's sign-in page yet. Wait a little, or cancel and try again.") : t("Opening Google's sign-in page…")) + last;
    case "checking-plan": return (slow ? t("Signed in. Google is still checking that your plan includes Antigravity.") : t("Signed in. Checking that your Google plan includes Antigravity…")) + last;
  }
}

/**
 * One line for Settings → Error logs: what failed, the steps it reached and when, how the program ended, and the
 * agent's last words, or that it said nothing at all.
 */
export function failureReport(purpose: string, message: string, steps: readonly string[], log: readonly string[], more: { ending?: string | null; heard?: number } = {}): string {
  const tail = log.slice(-4).map((l) => l.slice(0, 140)).join(" | ");
  const words = tail ? ` — last lines: ${tail}` : more.heard === 0 ? " — Antigravity wrote nothing" : more.heard ? ` — Antigravity wrote ${more.heard} lines, none kept` : "";
  return `Antigravity ${purpose}: ${message}${steps.length ? ` — reached ${steps.join(", ")}` : ""}${more.ending ? ` — the program ${more.ending}` : ""}${words}`;
}

/** The steps a run reached, each with the seconds since it began. A step is noted once. */
function stepper(): { steps: string[]; step: (what: string) => void } {
  const began = Date.now(), steps: string[] = [];
  return { steps, step: (what) => { if (!steps.some((s) => s.startsWith(`${what} `))) steps.push(`${what} ${((Date.now() - began) / 1000).toFixed(1)} s`); } };
}

export interface AntigravityHost {
  /** Opens Google's sign-in page in the athlete's browser. */
  openExternal(url: string): void;
  /** Writes a failure to Settings → Error logs. */
  log?(line: string): void;
}

/** An Antigravity kept running between answers, with what its runs leave to delete once it stops. */
interface Kept {
  agent: AcpAgent; temp: string; heard: () => number; stop: () => Promise<void>; log: string[];
  /** Conversations to delete once it stops: Windows keeps their files locked while it runs. */
  forget: string[];
  idle?: NodeJS.Timeout;
}

export class AntigravityAccount implements AccountProvider {
  readonly canSignOut = true;
  /** Each start unpacks the agent, a minute on a small Windows PC: short extras (chat titles) don't ask it. */
  readonly slowStart = true;
  /**
   * The Antigravity answering now, kept for the next question as coding apps keep their agents: a start costs a
   * minute on a small Windows PC, a question on a running one a few seconds. Stopped after KEEP_MS unused, on sign-in
   * or sign-out, when C-LINK quits, and when Stop isn't honoured within 15 s (Stop otherwise only cancels the answer).
   */
  private kept: Kept | null = null;
  private login: Login | null = null;
  /** Why the last sign-in didn't finish, until the next one. */
  private failed: string | null = null;
  private listed: { at: number; models: string[] } | null = null;
  /** A tracing build says once, in the error log, where its trace is. */
  private traceNoted = false;
  /**
   * One Antigravity at a time: each start unpacks hundreds of megabytes, and two or three starting together (sign-in,
   * the model list, a Coach answer) made each of them slow enough to time out on a small Windows PC.
   */
  private queue: Promise<unknown> = Promise.resolve();
  /** The model list being fetched, which a second ask waits for instead of starting another Antigravity. */
  private listing: Promise<string[]> | null = null;
  /** Old temp folders being cleared, in the background. */
  private sweeping: Promise<void> = Promise.resolve();

  private exclusive<T>(run: () => Promise<T>): Promise<T> {
    const turn = this.queue.then(run, run);
    this.queue = turn.catch(() => {});
    return turn;
  }

  /** The kept Antigravity, started and initialized when there is none. Only inside exclusive(). */
  private async running(): Promise<{ kept: Kept; fresh: boolean }> {
    const now = this.kept;
    if (now && now.agent.alive) { clearTimeout(now.idle); return { kept: now, fresh: false }; }
    await this.retire();
    const log: string[] = [];
    const run = await this.start("Antigravity, kept for Coach", null, log);
    const kept: Kept = { ...run, log, forget: [] };
    this.kept = kept;
    try {
      await kept.agent.initialize(PROTOCOL);
    } catch (error) {
      await this.retire();
      throw error;
    }
    return { kept, fresh: true };
  }

  /** After a run: kept for the next one, or let go if it stopped. */
  private rest(kept: Kept): void {
    if (this.kept !== kept) return;
    if (!kept.agent.alive) { void this.exclusive(() => this.retire(kept)); return; }
    clearTimeout(kept.idle);
    kept.idle = setTimeout(() => void this.exclusive(() => this.retire(kept)), KEEP_MS);
    kept.idle.unref?.();
  }

  /** Stops the kept Antigravity and deletes its runs' conversations. */
  private async retire(which: Kept | null = this.kept): Promise<void> {
    if (!which) return;
    if (this.kept === which) this.kept = null;
    clearTimeout(which.idle);
    await which.stop();
    for (const id of which.forget) await this.forget(id);
  }

  /** On quit: the kept Antigravity is ended at once (its programs would outlive C-LINK on Windows). */
  stopNow(): void {
    this.kept?.agent.close();
    this.login?.agent?.close();
  }

  /**
   * Clears what earlier runs left in the temp folder: each start unpacks the agent there (321 MB on Windows), and a
   * run whose programs were ended can't clean up after itself. Runs one at a time, so none of it is in use. A tracing
   * build keeps the runs' own files and removes only the unpacked agent.
   */
  private async sweep(): Promise<void> {
    const { temp } = this.dirs;
    const old = await readdir(temp).catch(() => [] as string[]);
    // In the background, one folder at a time: the start doesn't wait on it (deleting thousands of files on a slow,
    // scanned disk held the start back), and only folders listed before this run's own is made are touched.
    this.sweeping = this.sweeping.then(async () => {
      for (const entry of old) {
        const dir = path.join(temp, entry);
        if (TRACING) await removeUnpacked(dir, RM_ONCE); else await rm(dir, RM_ONCE).catch(() => {});
      }
    });
  }

  constructor(private readonly folder: string, private readonly host: AntigravityHost) {}

  private get dirs() {
    const root = path.join(this.folder, "antigravity");
    const home = path.join(root, "home");
    // GEMINI_HOME is `home`; the agent keeps its sign-in and sessions in `acp` inside it.
    return { root, runtime: path.join(root, "runtime", VERSION), home, acp: path.join(home, "antigravity-acp"), workspace: path.join(root, "workspace"), temp: path.join(root, "tmp") };
  }

  private installed(): boolean {
    return existsSync(path.join(this.dirs.runtime, FILES.server));
  }

  private signedIn(): boolean {
    return existsSync(path.join(this.dirs.acp, "acp_token.json"));
  }

  async status() {
    const login = this.login;
    if (login) return { ready: false, signingIn: true, signInPage: !!login.url, canCancelSignIn: true, problem: loginMessage(login) };
    const release = RELEASES[`${process.platform}-${process.arch}`];
    if (!release) return { ready: false, problem: t("Antigravity isn't made for this computer.") };
    if (this.installed() && this.signedIn()) return { ready: true, account: t("Google account") };
    if (this.failed) return { ready: false, problem: this.failed };
    if (!this.installed()) return { ready: false, problem: t("Signing in downloads Antigravity from Google ({mb} MB).", { mb: Math.round(release.bytes / 1e6) }) };
    return { ready: false, problem: t("Not signed in.") };
  }

  /** Downloads and unpacks the pinned runtime. A download that stalls, runs long or is cancelled leaves nothing. */
  private async install(login: Login): Promise<void> {
    const release = RELEASES[`${process.platform}-${process.arch}`];
    if (!release) throw new CoachModelError("unreachable", t("Antigravity isn't made for this computer."));
    const { runtime, root } = this.dirs;
    const zip = path.join(root, `download-${randomUUID()}.zip`), unpacked = `${runtime}.${randomUUID()}`;
    await mkdir(root, { recursive: true, mode: 0o700 });
    const stalled = new AbortController();
    let stall: NodeJS.Timeout | undefined;
    const arm = () => { clearTimeout(stall); stall = setTimeout(() => stalled.abort(), STALL_MS); };
    const signal = AbortSignal.any([stalled.signal, login.abort.signal]);
    this.enter(login, "downloading");
    arm();
    try {
      const response = await fetch(release.url, { signal });
      if (!response.ok || !response.body) throw new CoachModelError("unreachable", t("Antigravity couldn't be downloaded."));
      const hash = createHash("sha256");
      let got = 0;
      const meter = new Transform({
        transform(chunk: Buffer, _encoding, done) {
          got += chunk.length;
          if (got > release.bytes) { done(new CoachModelError("unreachable", t("The Antigravity download didn't match Google's release. Nothing was installed."))); return; }
          hash.update(chunk);
          login.pct = Math.floor((got / release.bytes) * 100);
          arm();
          done(null, chunk);
        },
      });
      await pipeline(Readable.fromWeb(response.body as import("node:stream/web").ReadableStream), meter, createWriteStream(zip, { mode: 0o600 }), { signal });
      clearTimeout(stall);
      if (got !== release.bytes || hash.digest("hex") !== release.sha256) throw new CoachModelError("unreachable", t("The Antigravity download didn't match Google's release. Nothing was installed."));
      this.enter(login, "unpacking");
      await mkdir(unpacked, { recursive: true, mode: 0o700 });
      await unzip(zip, unpacked);
      if (!existsSync(path.join(unpacked, FILES.server))) throw new CoachModelError("unreachable", t("The Antigravity download is missing its program."));
      await rm(runtime, { recursive: true, force: true });
      await rename(unpacked, runtime);
    } catch (error) {
      if (stalled.signal.aborted && !login.cancelled) throw new CoachModelError("unreachable", t("The Antigravity download stopped. Check your connection and try again."));
      throw error;
    } finally {
      clearTimeout(stall);
      await rm(zip, { force: true });
      await rm(unpacked, { recursive: true, force: true });
    }
  }

  private enter(login: Login, phase: Phase): void {
    login.phase = phase;
    login.since = Date.now();
    login.steps.push(`${phase} ${((login.since - login.started) / 1000).toFixed(1)} s`);
  }

  /** Starts the agent with its private home; a sign-in link it prints goes to `onLink`. */
  private async start(purpose: string, onLink: ((url: string) => void) | null, log: string[]): Promise<{ agent: AcpAgent; temp: string; heard: () => number; stop: () => Promise<void> }> {
    const { root, runtime, home, workspace, temp } = this.dirs;
    // Runs are one at a time and none is running now: any Antigravity from this folder is a leftover.
    await endStrays(runtime);
    await this.sweep();
    const tmp = path.join(temp, randomUUID());
    await Promise.all([home, workspace, tmp].map((d) => mkdir(d, { recursive: true, mode: 0o700 })));
    const env = agentEnv({ home, harness: path.join(runtime, FILES.harness), temp: tmp });
    const trace = TRACING ? new Trace(path.join(root, "trace.log")) : null;
    const began = Date.now();
    if (trace) {
      if (!this.traceNoted) { this.traceNoted = true; this.host.log?.(`Antigravity is traced to ${path.join(root, "trace.log")}`); }
      trace.line("run", `── ${purpose} ── Antigravity ${VERSION} on ${process.platform}-${process.arch}, ${Math.round(os.totalmem() / 1e9)} GB memory, ${Math.round(os.freemem() / 1e9)} GB free`);
      trace.line("run", `env: ${["GEMINI_HOME", "ANTIGRAVITY_HARNESS_PATH", "AGY_ACP_FORCE_FILE_STORAGE", "BROWSER", "TEMP", "TMP", "TMPDIR", "ELECTRON_RUN_AS_NODE", "PYTHONUNBUFFERED", "HTTPS_PROXY", "HTTP_PROXY", "NO_PROXY"].map((k) => `${k}=${env[k] ?? "-"}`).join(" ")}`);
      trace.folder("runtime", runtime, 1);
      trace.folder("home", home);
      trace.processes(["agy_acp_server", "localharness"]);
    }
    let heard = 0;
    const agent: AcpAgent = AcpAgent.start(path.join(runtime, FILES.server), process.platform === "linux" ? ["--uid="] : [], {
      cwd: workspace, env, onPermission: allowCoachTools,
      ...(trace ? { trace: (kind: string, text: string) => trace.line(kind, text) } : {}),
      onStderr: (raw) => {
        const url = signInLink(raw);
        const line = stripVTControlCharacters(raw).trim();
        if (line) heard += 1;
        // The sign-in link stays out of the log: it is the athlete's.
        if (!url && line && !line.includes("loadCodeAssist response") && !line.includes(AUTH_LINK)) { log.push(line.slice(0, 400)); if (log.length > LOG_LINES) log.shift(); }
        if (!url) return;
        // Outside sign-in, a lapsed sign-in must never wait on a browser.
        if (onLink) onLink(url); else agent.close();
      },
    });
    // A tracing build looks every 10 s: what it still waits for, which agent programs run, what's in its temp folder.
    const watch = trace ? setInterval(() => {
      trace.line("waiting", `${Math.round((Date.now() - began) / 1000)} s in; waiting for ${agent.waiting.join(", ") || "nothing"}`);
      trace.processes(["agy_acp_server", "localharness"]);
      trace.folder("temp", tmp);
    }, 10_000) : null;
    return {
      agent, temp: tmp, heard: () => heard,
      stop: async () => {
        if (watch) clearInterval(watch);
        agent.close();
        await agent.done;
        if (trace) {
          // The temp folder is kept: the agent's own files in it are part of the trace.
          trace.line("run", `── ${purpose} ended after ${Math.round((Date.now() - began) / 1000)} s; temp folder kept: ${tmp}`);
          trace.folder("temp", tmp);
          setTimeout(() => trace.processes(["agy_acp_server", "localharness"]), 4_000).unref();
          await removeUnpacked(tmp);
          return;
        }
        await rm(tmp, RM_RETRY).catch(() => {});
      },
    };
  }

  /** Starts signing in and returns; the page looks again until it's done, and can cancel it or open Google's page again. */
  async signIn(): Promise<void> {
    if (this.login) return;
    if (!RELEASES[`${process.platform}-${process.arch}`]) throw new CoachModelError("unreachable", t("Antigravity isn't made for this computer."));
    const now = Date.now();
    const login: Login = { phase: "starting", since: now, started: now, pct: 0, steps: [], cancelled: false, abort: new AbortController() };
    this.login = login;
    this.failed = null;
    void this.exclusive(() => this.runSignIn(login)).finally(() => { if (this.login === login) this.login = null; });
  }

  private async runSignIn(login: Login): Promise<void> {
    const log: string[] = [];
    let ran: { agent: AcpAgent; heard: () => number } | null = null;
    // A new sign-in starts its own Antigravity: the kept one (the old sign-in) goes first.
    await this.retire();
    try {
      if (!this.installed()) await this.install(login);
      if (login.cancelled) return;
      this.enter(login, "starting");
      const { agent, heard, stop } = await this.start("sign-in", (url) => { if (login.url) return; login.url = url; this.host.openExternal(url); }, log);
      login.agent = agent;
      ran = { agent, heard };
      let sessionId: unknown = null;
      const timer = setTimeout(() => agent.close(), LOGIN_MS);
      const watch = setInterval(() => { login.lastLine = log.at(-1); }, 500);
      try {
        if (login.cancelled) return;
        await agent.initialize(PROTOCOL);
        this.enter(login, "signing-in");
        await agent.request("authenticate", { methodId: "oauth-personal" });
        // Signing in isn't enough: Google checks the account's plan when a session starts.
        this.enter(login, "checking-plan");
        const session = (await agent.request("session/new", { cwd: this.dirs.workspace, mcpServers: [], ...sessionExtra("") })) as { sessionId?: string };
        sessionId = session.sessionId;
        this.listed = null;
      } finally {
        clearTimeout(timer);
        clearInterval(watch);
        await stop();
        await this.forget(sessionId);
      }
    } catch (error) {
      if (login.cancelled) return;
      const failure = acpFailure("Antigravity", error, log.join("\n"));
      this.failed = failure.message;
      this.host.log?.(failureReport("sign-in", failure.message, login.steps, log, { ending: ran?.agent.ending, heard: ran?.heard() }));
    }
  }

  async cancelSignIn(): Promise<void> {
    const login = this.login;
    if (!login) return;
    login.cancelled = true;
    login.abort.abort();
    login.agent?.close();
    this.login = null;
  }

  /** Google's page again, for an athlete who closed it. Only the page the agent gave is ever opened. */
  async openSignInPage(): Promise<void> {
    if (this.login?.url) this.host.openExternal(this.login.url);
  }

  async signOut(): Promise<void> {
    await this.cancelSignIn();
    await this.exclusive(() => this.retire());
    await rm(this.dirs.home, { recursive: true, force: true });
    this.listed = null;
    this.failed = null;
  }

  /** Coach keeps its own conversations: the agent's copy of a session is deleted. */
  /**
   * Called once the agent has stopped: on Windows its conversation file stays locked while it runs. A copy that still
   * can't be removed is left behind; it never fails the sign-in, model list or answer it came from.
   */
  private async forget(sessionId: unknown): Promise<void> {
    if (typeof sessionId !== "string" || !/^[A-Za-z0-9-]{8,80}$/.test(sessionId)) return;
    const { acp } = this.dirs;
    for (const entry of await readdir(path.join(acp, "conversations")).catch(() => [] as string[])) {
      if (entry === sessionId || entry.startsWith(`${sessionId}.`)) await rm(path.join(acp, "conversations", entry), RM_RETRY).catch(() => {});
    }
    await rm(path.join(acp, "brain", sessionId), RM_RETRY).catch(() => {});
  }

  async models(): Promise<string[]> {
    if (this.listed && Date.now() - this.listed.at < 10 * 60_000) return this.listed.models;
    // While signing in, the default is enough: listing would start a second Antigravity next to the sign-in's.
    if (!this.installed() || !this.signedIn() || this.login) return [""];
    this.listing ??= this.exclusive(() => this.listModels()).finally(() => { this.listing = null; });
    return this.listing;
  }

  private async listModels(): Promise<string[]> {
    if (this.listed && Date.now() - this.listed.at < 10 * 60_000) return this.listed.models;
    const { steps, step } = stepper();
    let timedOut = false, kept: Kept | null = null;
    // The limit covers starting Antigravity too: a start that never ends must not hold the queue.
    const timer = setTimeout(() => { timedOut = true; this.kept?.agent.close(); }, MODELS_MS);
    try {
      const ran = await this.running();
      kept = ran.kept;
      step(ran.fresh ? "started" : "kept");
      step("requested");
      const session = (await kept.agent.request("session/new", { cwd: this.dirs.workspace, mcpServers: [], ...sessionExtra("") })) as { sessionId?: string };
      step("session");
      if (typeof session.sessionId === "string") kept.forget.push(session.sessionId);
      const models = ["", ...sessionModels(session).models.map((m) => m.value)];
      this.listed = { at: Date.now(), models };
      return models;
    } catch (error) {
      const log = kept?.log ?? [];
      const failure = acpFailure("Antigravity", error, log.join("\n"));
      const why = timedOut ? `no session in ${MODELS_MS / 1000} s` : failure.message;
      this.host.log?.(failureReport("model list", why, steps, log, { ending: kept?.agent.ending, heard: kept?.heard() }));
      throw failure;
    } finally {
      clearTimeout(timer);
      if (kept) this.rest(kept);
    }
  }


  private answer(model: string, ask: AgentAsk) {
    return this.exclusive(() => this.answerNow(model, ask));
  }

  private async answerNow(model: string, ask: AgentAsk) {
    if (ask.signal.aborted) throw new CoachModelError("unreachable", t("Stopped."));
    if (!this.installed()) throw new CoachModelError("bad_key", t("Sign in to Antigravity on the AI page."));
    const { steps, step } = stepper();
    // Stop while Antigravity is still starting ends the start.
    const stopStart = () => this.kept?.agent.close();
    ask.signal.addEventListener("abort", stopStart, { once: true });
    let kept: Kept | null = null;
    let sessionId: string | null = null;
    try {
      const ran = await this.running();
      kept = ran.kept;
      ask.signal.removeEventListener("abort", stopStart);
      step(ran.fresh ? "started" : "kept");
      const { agent, temp, log } = kept;
      return await acpAnswer(agent, ask, {
        name: "Antigravity", cwd: this.dirs.workspace, model, protocolVersion: PROTOCOL, extra: sessionExtra(ask.system),
        ready: true, keep: true,
        // Coach's tools over a stdio relay: on Windows the agent's own HTTP client never finishes reaching the bridge.
        server: (bridge) => bridgeStdioServer(bridge, temp),
        step: (what) => step(what === "tool" ? "tools" : what),
        started: async (_s, id) => { sessionId = id; }, log: () => log.join("\n"),
      });
    } catch (error) {
      if (ask.signal.aborted && !kept) throw new CoachModelError("unreachable", t("Stopped."));
      // Stop pressed isn't a failure; a deadline that ran out (Test connection's) is.
      const timedOut = ask.signal.aborted && (ask.signal.reason as { name?: string } | undefined)?.name === "TimeoutError";
      if (error instanceof Error && (!ask.signal.aborted || timedOut)) {
        this.host.log?.(failureReport("Coach answer", timedOut ? "no answer in time" : error.message, steps, kept?.log ?? [], { ending: kept?.agent.ending, heard: kept?.heard() }));
      }
      throw error;
    } finally {
      ask.signal.removeEventListener("abort", stopStart);
      if (kept) {
        if (sessionId) kept.forget.push(sessionId);
        this.rest(kept);
      }
    }
  }


  model(model: string): CoachModel {
    return agentModel((ask) => this.answer(model, ask));
  }
}

/** Unpacks a zip with the system's own tool: ditto on a Mac, unzip on Linux, PowerShell on Windows. */
async function unzip(zip: string, into: string): Promise<void> {
  const [file, args] = process.platform === "darwin" ? ["/usr/bin/ditto", ["-x", "-k", zip, into]]
    : win ? ["powershell.exe", ["-NoProfile", "-Command", `Expand-Archive -LiteralPath '${zip.replaceAll("'", "''")}' -DestinationPath '${into.replaceAll("'", "''")}' -Force`]]
    : ["unzip", ["-q", "-o", zip, "-d", into]];
  await new Promise<void>((resolve, reject) => {
    const child = spawn(file, args as string[], { stdio: "ignore" });
    child.on("error", reject);
    child.on("close", (code) => (code === 0 ? resolve() : reject(new CoachModelError("unreachable", t("Antigravity couldn't be unpacked.")))));
  });
  // Some archives keep the program one folder down.
  const inner = await readdir(into);
  if (inner.length === 1 && (await stat(path.join(into, inner[0]))).isDirectory() && !existsSync(path.join(into, FILES.server))) {
    for (const entry of await readdir(path.join(into, inner[0]))) await rename(path.join(into, inner[0], entry), path.join(into, entry));
  }
}

/** Removes the copies of the agent a run unpacked into its temp folder (`_MEI…`, 321 MB each on Windows). */
async function removeUnpacked(dir: string, how: Parameters<typeof rm>[1] = RM_RETRY): Promise<void> {
  for (const entry of await readdir(dir).catch(() => [] as string[])) {
    if (entry.startsWith("_MEI")) await rm(path.join(dir, entry), how).catch(() => {});
  }
}

/**
 * Windows: ends Antigravity programs left from earlier runs (a crash, or C-LINK closed mid-answer). Only programs
 * started from C-LINK's own copy count, never an Antigravity the athlete runs themselves.
 */
async function endStrays(runtime: string): Promise<void> {
  if (!win) return;
  const folder = runtime.replaceAll("'", "''");
  const script = `Get-CimInstance Win32_Process -Filter "Name='${FILES.server}' OR Name='${FILES.harness}'" | Where-Object { $_.ExecutablePath -and $_.ExecutablePath.StartsWith('${folder}', [StringComparison]::OrdinalIgnoreCase) } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`;
  await new Promise<void>((resolve) => {
    const child = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], { windowsHide: true, stdio: "ignore" });
    const timer = setTimeout(() => { child.kill(); resolve(); }, 20_000);
    child.on("error", () => { clearTimeout(timer); resolve(); });
    child.on("exit", () => { clearTimeout(timer); resolve(); });
  });
}
