// Antigravity: Coach answered by Google's Antigravity agent with the athlete's Google account, over ACP. When the
// athlete already has Google's `agy` CLI installed (`agy acp`), C-LINK uses it directly — no 115 MB download and fast
// startup. Otherwise it falls back to the pinned standalone runtime downloaded from Google, verified by SHA-256, and
// kept in the app's data folder with a private sign-in of its own.
import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { createWriteStream, existsSync, statSync } from "node:fs";
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { stripVTControlCharacters } from "node:util";
import type { CoachModel } from "@/lib/coach/loop";
import { CoachModelError } from "@/server/coach/anthropic";
import { AcpAgent, AcpError, acpAnswer, acpFailure, allowCoachTools, sessionModels } from "./acp";
import { agentModel, type AgentAsk } from "./agent";
import { BRIDGE_NAME, bridgeStdioServer } from "./bridge";
import { DETECT_MS, locateProgram, programEnv, runProgram } from "./cli";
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
const CLI_PROTOCOL = 1;
const AUTH_LINK = "Open the following link to authenticate the ACP server: ";
/** Google's OAuth sign-in page, the only link a sign-in opens. */
const GOOGLE_SIGN_IN = /https:\/\/accounts\.google\.com\/(?:o\/oauth2\/(?:v2\/)?auth|signin\/oauth)\S*/;
/** A download that gets nothing for this long is given up. */
const STALL_MS = 60_000;
const LOGIN_MS = 6 * 60_000;
/** A sign-in step this slow says so, with the agent's last words. */
const SLOW_MS = 20_000;
const LOG_LINES = 30;
const win = process.platform === "win32";
/**
 * How long listing the models may take. On Windows each bundled start unpacks the agent (about 7,400 files, 321 MB)
 * while the antivirus scans it: a minute or more on a small PC, before the agent says anything.
 */
const MODELS_MS = win ? 4 * 60_000 : 60_000;
const MODELS_CLI_MS = 30_000;
const CLI_PROBE_MS = 15_000;
const CLI_AUTH_TTL_MS = 5 * 60_000;
/**
 * Removing a run's temp folder right after its programs end: Windows may still hold a file for a moment. Few retries:
 * Node retries each locked file, and a folder still held by a stray process would otherwise take minutes.
 */
const RM_RETRY = { recursive: true, force: true, maxRetries: 2, retryDelay: 200 } as const;
/**
 * How long a kept Antigravity waits for the next question before it's stopped: bundled keeps ~300 MB against a minute's
 * Windows start; the native `agy` CLI starts fast so it only stays warm for active follow-ups.
 */
const KEEP_MS = 30 * 60_000;
const KEEP_CLI_MS = 10 * 60_000;
/** Clearing old leftovers in the background: what is still held is left for the next time. */
const RM_ONCE = { recursive: true, force: true } as const;
const FILES = win ? { server: "agy_acp_server.exe", harness: "localharness_external.exe" } : { server: "agy_acp_server.par", harness: "localharness_external" };

/** Ambient Google credentials and settings that must not reach the bundled agent: it uses only its own sign-in. */
const AMBIENT = ["GEMINI_API_KEY", "GOOGLE_API_KEY", "GOOGLE_APPLICATION_CREDENTIALS", "GOOGLE_CLOUD_PROJECT", "GOOGLE_CLOUD_LOCATION", "GOOGLE_CLOUD_QUOTA_PROJECT", "GOOGLE_GENAI_USE_VERTEXAI", "GCLOUD_PROJECT", "CLOUDSDK_CORE_PROJECT", "GEMINI_HOME", "ANTIGRAVITY_HARNESS_PATH", "AGY_ACP_FORCE_FILE_STORAGE", "AGY_ACP_DEFAULT_MODEL", "BROWSER", "PYTHONUNBUFFERED", "ELECTRON_RUN_AS_NODE"];

type Backend = { kind: "cli"; program: string; args: string[] } | { kind: "bundled" };
const backendKey = (b: Backend) => (b.kind === "cli" ? `cli:${b.program}` : "bundled");

/** The sign-in link the agent prints, when it asks for one. */
export const signInLink = (line: string): string | null => {
  const at = line.indexOf(AUTH_LINK);
  if (at >= 0) {
    const url = line.slice(at + AUTH_LINK.length).trim().split(/\s/)[0];
    return /^https:\/\/accounts\.google\.com\//.test(url) ? url : null;
  }
  // An installed `agy` may word it otherwise: Google's sign-in page itself, anywhere in the line, is the link too.
  return GOOGLE_SIGN_IN.exec(stripVTControlCharacters(line))?.[0].replace(/[.,;:)\]}>"']+$/, "") ?? null;
};

/**
 * The bundled agent's environment: the computer's own, without ambient Google settings (Windows keys are
 * case-insensitive), with its private home. Python's webbrowser runs $BROWSER with the sign-in link; a command that
 * exits at once means a page is never opened behind the athlete's back. Windows has no `true`, so Electron runs as
 * Node there, and shlex reads the command, so its path uses forward slashes.
 */
export function agentEnv(input: { home: string; harness: string; temp: string; defaultModel?: string }, base: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform, node: string = process.execPath): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(base)) if (!AMBIENT.includes(k.toUpperCase())) env[k] = v;
  return {
    ...env, GEMINI_HOME: input.home, ANTIGRAVITY_HARNESS_PATH: input.harness, AGY_ACP_FORCE_FILE_STORAGE: "1", PYTHONUNBUFFERED: "1",
    ...(input.defaultModel ? { AGY_ACP_DEFAULT_MODEL: input.defaultModel } : {}),
    ...(platform === "win32"
      ? { ELECTRON_RUN_AS_NODE: "1", BROWSER: `'${node.replaceAll("\\", "/").replaceAll("'", "")}' -e 0 %s`, TEMP: input.temp, TMP: input.temp }
      : { BROWSER: "true", TMPDIR: input.temp }),
  };
}

/**
 * The installed `agy` CLI's environment: inherits the athlete's own sign-in and keyring, keeps temp files in C-LINK's
 * run folder, and suppresses browser opening outside an explicit sign-in.
 */
export function cliEnv(input: { temp: string; allowBrowser?: boolean }, base: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(base)) {
    const upper = k.toUpperCase();
    if (upper === "ELECTRON_RUN_AS_NODE" || (!input.allowBrowser && upper === "BROWSER")) continue;
    env[k] = v;
  }
  return {
    ...env,
    ...(platform === "win32"
      ? { TEMP: input.temp, TMP: input.temp, ...(input.allowBrowser ? {} : { BROWSER: "cmd /c exit 0" }) }
      : { TMPDIR: input.temp, ...(input.allowBrowser ? {} : { BROWSER: "true" }) }),
  };
}

/** Arguments for `agy acp`, disabling telemetry when this CLI build accepts the flag. */
export function cliArgs(help: string): string[] {
  return /(^|\s)--disable-telemetry\b/m.test(help) ? ["acp", "--disable-telemetry"] : ["acp"];
}

/** Coach's session: no built-in tools at all, Coach's tools declared up front, Coach's rules added. */
export function sessionExtra(system: string) {
  return { _meta: { antigravity: { enabledTools: [], eagerMcpServers: [BRIDGE_NAME], ...(system ? { systemPrompt: { append: system } } : {}) } } };
}

type Phase = "downloading" | "unpacking" | "starting" | "signing-in" | "checking-plan";

interface Login {
  phase: Phase; since: number; started: number; pct: number;
  /** The installed `agy` program when signing in through the CLI. */
  program?: string;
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
  /** Overrides `agy` CLI discovery (tests). */
  locate?: () => Promise<string | null>;
}

/** An Antigravity kept running between answers, with what its runs leave to delete once it stops. */
interface Kept {
  backend: Backend; backendKey: string;
  agent: AcpAgent; temp: string; heard: () => number; stop: () => Promise<void>; log: string[];
  /** Conversations to delete once it stops: Windows keeps their files locked while it runs. */
  forget: string[];
  idle?: NodeJS.Timeout;
}

/** A session still to delete, listed on disk until it is (`forget.json`). */
type Owed = { kind: Backend["kind"]; id: string };

export class AntigravityAccount implements AccountProvider {
  readonly programName = "agy";
  /** Which backend was most recently resolved: the native `agy` CLI starts fast and owns its own sign-in. */
  private lastBackend: Backend["kind"] | null = null;
  get canSignOut(): boolean { return this.lastBackend !== "cli"; }
  /** Bundled runtime unpacks on each start (a minute on a small Windows PC); the installed `agy` CLI starts fast. */
  get slowStart(): boolean { return this.lastBackend !== "cli"; }
  /**
   * The Antigravity answering now, kept for the next question as coding apps keep their agents: a bundled start costs a
   * minute on a small Windows PC, a question on a running one a few seconds. Stopped after KEEP_MS/KEEP_CLI_MS unused,
   * on sign-in or sign-out, when C-LINK quits, and when Stop isn't honoured within 15 s (Stop otherwise only cancels
   * the answer).
   */
  private kept: Kept | null = null;
  private login: Login | null = null;
  /** Why the last sign-in didn't finish, until the next one. */
  private failed: string | null = null;
  private listed: { at: number; models: string[] } | null = null;
  seen?: (model: string) => void;
  /** Cached `agy acp --help` capability check per installed binary file. */
  private readonly cliSupport = new Map<string, Promise<string[] | null>>();
  /** Cached CLI sign-in probe so opening Settings doesn't start `agy acp` repeatedly. */
  private cliAuth: { program: string; at: number; ready: boolean; problem?: string } | null = null;
  private probing: { program: string; run: Promise<boolean> } | null = null;
  /** A tracing build says once, in the error log, where its trace is. */
  private traceNoted = false;
  /**
   * One Antigravity at a time: bundled starts unpack hundreds of megabytes, and two or three starting together
   * (sign-in, the model list, a Coach answer) made each of them slow enough to time out on a small Windows PC.
   */
  private queue: Promise<unknown> = Promise.resolve();
  /** The model list being fetched, which a second ask waits for instead of starting another Antigravity. */
  private listing: Promise<string[]> | null = null;
  /** Old temp folders being cleared, in the background. */
  private sweeping: Promise<void> = Promise.resolve();

  constructor(
    private readonly folder: string,
    private readonly host: AntigravityHost,
    private readonly chosen: () => string | null = () => null,
  ) {
    // What a quit or crash left before its Antigravity stopped goes first.
    this.queue = this.forgetLeftovers().catch(() => {});
  }

  private exclusive<T>(run: () => Promise<T>): Promise<T> {
    const turn = this.queue.then(run, run);
    this.queue = turn.catch(() => {});
    return turn;
  }

  /** Whether an installed `agy` binary supports `agy acp`, returning the args to launch it with, or null. */
  private acpArgsFor(program: string): Promise<string[] | null> {
    let key = program;
    let statOk = false;
    try { const s = statSync(program); key = `${program}\0${s.size}\0${s.mtimeMs}`; statOk = true; } catch { /* gone: not cached */ }
    let check = this.cliSupport.get(key);
    if (!check) {
      check = runProgram(program, ["acp", "--help"], { env: programEnv(), timeoutMs: DETECT_MS })
        .then((out) => {
          // A start that failed, timed out or was killed (no exit code: macOS stopping a new binary's first run) is
          // asked again next time; a clean non-zero exit is this binary's answer, kept for its version.
          if (out === null || out.code === null || !statOk) {
            if (this.cliSupport.get(key) === check) this.cliSupport.delete(key);
            return null;
          }
          return out.code === 0 ? cliArgs(`${out.stdout}\n${out.stderr}`) : null;
        });
      this.cliSupport.set(key, check);
    }
    return check;
  }

  /** Prefers an installed `agy` CLI that supports `acp`; falls back to C-LINK's downloaded runtime otherwise. */
  private async resolveBackend(): Promise<Backend> {
    const program = this.host.locate ? await this.host.locate() : await locateProgram("agy", this.chosen(), programEnv());
    if (program) {
      const args = await this.acpArgsFor(program);
      if (args) {
        if (this.lastBackend !== "cli") this.listed = null;
        this.lastBackend = "cli";
        return { kind: "cli", program, args };
      }
    }
    if (this.lastBackend === "cli") this.listed = null;
    this.lastBackend = "bundled";
    return { kind: "bundled" };
  }

  /** The kept Antigravity, started and initialized when there is none (or the backend changed). Only inside exclusive(). */
  private async running(backend: Backend, defaultModel?: string, signal?: AbortSignal): Promise<{ kept: Kept; fresh: boolean }> {
    if (signal?.aborted) throw new CoachModelError("unreachable", t("Stopped."));
    const key = backendKey(backend);
    const now = this.kept;
    if (now && now.agent.alive && now.backendKey === key) { clearTimeout(now.idle); return { kept: now, fresh: false }; }
    await this.retire();
    if (signal?.aborted) throw new CoachModelError("unreachable", t("Stopped."));
    const log: string[] = [];
    const run = await this.start(backend, "Antigravity, kept for Coach", null, log, { defaultModel });
    const kept: Kept = { ...run, backend, backendKey: key, log, forget: [] };
    this.kept = kept;
    const stopInit = () => kept.agent.close();
    const timer = setTimeout(stopInit, MODELS_MS);
    signal?.addEventListener("abort", stopInit, { once: true });
    try {
      if (signal?.aborted) throw new CoachModelError("unreachable", t("Stopped."));
      await kept.agent.initialize(backend.kind === "cli" ? CLI_PROTOCOL : PROTOCOL);
    } catch (error) {
      await this.retire();
      throw error;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", stopInit);
    }
    return { kept, fresh: true };
  }

  /** After a run: kept for the next one, or let go if it stopped. */
  private rest(kept: Kept): void {
    if (this.kept !== kept) return;
    if (!kept.agent.alive) { void this.exclusive(() => this.retire(kept)); return; }
    clearTimeout(kept.idle);
    const ms = kept.backend.kind === "cli" ? KEEP_CLI_MS : KEEP_MS;
    kept.idle = setTimeout(() => void this.exclusive(() => this.retire(kept)), ms);
    kept.idle.unref?.();
  }

  /** Stops the kept Antigravity and deletes its runs' conversations. */
  private async retire(which: Kept | null = this.kept): Promise<void> {
    if (!which) return;
    if (this.kept === which) this.kept = null;
    clearTimeout(which.idle);
    await which.stop();
    const gone: string[] = [];
    for (const id of which.forget) if (await this.forget(id, which.backend.kind)) gone.push(id);
    if (gone.length) await this.owe((list) => list.filter((o) => !gone.includes(o.id)));
  }

  /** On quit: the kept Antigravity is ended at once (its programs would outlive C-LINK on Windows). */
  stopNow(): void {
    this.kept?.agent.close();
    this.login?.agent?.close();
  }

  /**
   * Clears what earlier bundled runs left in the temp folder: each start unpacks the agent there (321 MB on Windows),
   * and a run whose programs were ended can't clean up after itself. Runs one at a time, so none of it is in use. A
   * tracing build keeps the runs' own files and removes only the unpacked agent.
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

  private get dirs() {
    const root = path.join(this.folder, "antigravity");
    const home = path.join(root, "home");
    // GEMINI_HOME is `home` in bundled mode; the agent keeps its sign-in and sessions in `acp` inside it.
    return { root, runtime: path.join(root, "runtime", VERSION), home, acp: path.join(home, "antigravity-acp"), workspace: path.join(root, "workspace"), temp: path.join(root, "tmp") };
  }

  private installed(): boolean {
    return existsSync(path.join(this.dirs.runtime, FILES.server));
  }

  private signedIn(): boolean {
    return existsSync(path.join(this.dirs.acp, "acp_token.json"));
  }

  /** Checks once whether the installed `agy` CLI is already signed in, caching its model list and closing cleanly. */
  private async probeCli(backend: Extract<Backend, { kind: "cli" }>): Promise<boolean> {
    if (this.kept && this.kept.agent.alive && this.kept.backendKey === backendKey(backend)) {
      this.cliAuth = { program: backend.program, at: Date.now(), ready: true };
      return true;
    }
    const log: string[] = [];
    let stop: (() => Promise<void>) | null = null;
    let sessionId: unknown = null;
    try {
      const started = await this.start(backend, "CLI sign-in check", null, log);
      stop = started.stop;
      const timer = setTimeout(() => started.agent.close(), CLI_PROBE_MS);
      try {
        await started.agent.initialize(CLI_PROTOCOL);
        const session = (await started.agent.request("session/new", { cwd: this.dirs.workspace, mcpServers: [], ...sessionExtra("") })) as { sessionId?: string };
        sessionId = session.sessionId;
        const models = this.listedFrom(session);
        if (models.length > 1) this.listed = { at: Date.now(), models };
        this.cliAuth = { program: backend.program, at: Date.now(), ready: true };
        return true;
      } finally {
        clearTimeout(timer);
      }
    } catch (error) {
      const failure = acpFailure("Antigravity", error, log.join("\n"));
      const problem = failure.code === "bad_key" ? undefined : failure.message;
      this.cliAuth = { program: backend.program, at: Date.now(), ready: false, ...(problem ? { problem } : {}) };
      return false;
    } finally {
      await stop?.();
      await this.forget(sessionId, "cli");
    }
  }

  async status() {
    const login = this.login;
    if (login) {
      return {
        ready: false, signingIn: true, signInPage: !!login.url, canCancelSignIn: true, problem: loginMessage(login),
        ...(login.program ? { program: login.program, canForget: false } : {}),
      };
    }
    const backend = await this.resolveBackend();
    if (backend.kind === "cli") {
      const key = backendKey(backend);
      if (this.kept && this.kept.agent.alive && this.kept.backendKey === key) {
        return { ready: true, program: backend.program, account: t("Google account"), canForget: false };
      }
      if (this.cliAuth && this.cliAuth.program === backend.program && Date.now() - this.cliAuth.at < CLI_AUTH_TTL_MS) {
        return this.cliAuth.ready
          ? { ready: true, program: backend.program, account: t("Google account"), canForget: false }
          : { ready: false, program: backend.program, canForget: false, problem: this.failed ?? this.cliAuth.problem ?? t("Not signed in.") };
      }
      if (this.probing?.program !== backend.program) {
        const run = this.exclusive(() => this.probeCli(backend)).finally(() => {
          if (this.probing?.run === run) this.probing = null;
        });
        this.probing = { program: backend.program, run };
      }
      const ready = await this.probing.run;
      return ready
        ? { ready: true, program: backend.program, account: t("Google account"), canForget: false }
        : { ready: false, program: backend.program, canForget: false, problem: this.failed ?? this.cliAuth?.problem ?? t("Not signed in.") };
    }
    const release = RELEASES[`${process.platform}-${process.arch}`];
    if (!release) return { ready: false, canForget: true, problem: t("Antigravity isn't made for this computer.") };
    if (this.installed() && this.signedIn()) return { ready: true, account: t("Google account"), canForget: true };
    if (this.failed) return { ready: false, canForget: true, problem: this.failed };
    if (!this.installed()) return { ready: false, canForget: true, problem: t("Signing in downloads Antigravity from Google ({mb} MB).", { mb: Math.round(release.bytes / 1e6) }) };
    return { ready: false, canForget: true, problem: t("Not signed in.") };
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

  /** Starts the agent (installed `agy acp` or downloaded runtime); a sign-in link it prints goes to `onLink`. */
  private async start(
    backend: Backend,
    purpose: string,
    onLink: ((url: string) => void) | null,
    log: string[],
    options: { allowBrowser?: boolean; defaultModel?: string } = {},
  ): Promise<{ agent: AcpAgent; temp: string; heard: () => number; stop: () => Promise<void> }> {
    const { root, runtime, home, workspace, temp } = this.dirs;
    const isCli = backend.kind === "cli";
    // Bundled runs are one at a time and unpack hundreds of megabytes: end leftover strays and sweep old temp dirs.
    if (!isCli) {
      await endStrays(runtime);
      await this.sweep();
    }
    const tmp = path.join(temp, randomUUID());
    await Promise.all([workspace, tmp, ...(isCli ? [] : [home])].map((d) => mkdir(d, { recursive: true, mode: 0o700 })));
    const env = isCli
      ? cliEnv({ temp: tmp, allowBrowser: options.allowBrowser }, programEnv())
      : agentEnv({ home, harness: path.join(runtime, FILES.harness), temp: tmp, defaultModel: options.defaultModel });
    const trace = TRACING ? new Trace(path.join(root, "trace.log")) : null;
    const began = Date.now();
    if (trace) {
      if (!this.traceNoted) { this.traceNoted = true; this.host.log?.(`Antigravity is traced to ${path.join(root, "trace.log")}`); }
      trace.line("run", `── ${purpose} ── ${isCli ? `agy CLI (${backend.program})` : `Antigravity ${VERSION}`} on ${process.platform}-${process.arch}, ${Math.round(os.totalmem() / 1e9)} GB memory, ${Math.round(os.freemem() / 1e9)} GB free`);
      trace.line("run", `env: ${["GEMINI_HOME", "ANTIGRAVITY_HARNESS_PATH", "AGY_ACP_FORCE_FILE_STORAGE", "AGY_ACP_DEFAULT_MODEL", "BROWSER", "TEMP", "TMP", "TMPDIR", "ELECTRON_RUN_AS_NODE", "PYTHONUNBUFFERED", "HTTPS_PROXY", "HTTP_PROXY", "NO_PROXY"].map((k) => `${k}=${env[k] ?? "-"}`).join(" ")}`);
      if (!isCli) { trace.folder("runtime", runtime, 1); trace.folder("home", home); trace.processes(["agy_acp_server", "localharness"]); }
    }
    let heard = 0;
    const command = isCli ? backend.program : path.join(runtime, FILES.server);
    const args = isCli ? backend.args : (process.platform === "linux" ? ["--uid="] : []);
    const agent: AcpAgent = AcpAgent.start(command, args, {
      cwd: workspace, env, onPermission: allowCoachTools,
      ...(trace ? { trace: (kind: string, text: string) => trace.line(kind, text) } : {}),
      onStderr: (raw) => {
        const url = signInLink(raw);
        const line = stripVTControlCharacters(raw).trim();
        if (line) heard += 1;
        // The sign-in link stays out of the log: it is the athlete's.
        if (!url && line && !line.includes("loadCodeAssist response") && !line.includes(AUTH_LINK)) { log.push(line.slice(0, 400)); if (log.length > LOG_LINES) log.shift(); }
        if (!url) return;
        if (onLink) { onLink(url); return; }
        // Outside sign-in, a lapsed sign-in must never wait on a browser; the log says why it stopped (acpFailure reads
        // it as signed out), without the link.
        log.push("Not signed in: Antigravity asked for Google's sign-in page.");
        if (log.length > LOG_LINES) log.shift();
        agent.close();
      },
    });
    // A tracing build looks every 10 s: what it still waits for, which agent programs run, what's in its temp folder.
    const watch = trace ? setInterval(() => {
      trace.line("waiting", `${Math.round((Date.now() - began) / 1000)} s in; waiting for ${agent.waiting.join(", ") || "nothing"}`);
      if (!isCli) trace.processes(["agy_acp_server", "localharness"]);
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
          if (!isCli) {
            setTimeout(() => trace.processes(["agy_acp_server", "localharness"]), 4_000).unref();
            await removeUnpacked(tmp);
          }
          return;
        }
        await rm(tmp, RM_RETRY).catch(() => {});
      },
    };
  }

  /** Starts signing in and returns; the page looks again until it's done, and can cancel it or open Google's page again. */
  async signIn(): Promise<void> {
    if (this.login) return;
    const backend = await this.resolveBackend();
    if (this.login) return;
    if (backend.kind === "bundled" && !RELEASES[`${process.platform}-${process.arch}`]) {
      throw new CoachModelError("unreachable", t("Antigravity isn't made for this computer."));
    }
    const now = Date.now();
    const login: Login = {
      phase: "starting", since: now, started: now, pct: 0, steps: [], cancelled: false, abort: new AbortController(),
      ...(backend.kind === "cli" ? { program: backend.program } : {}),
    };
    this.login = login;
    this.failed = null;
    void this.exclusive(() => this.runSignIn(backend, login)).finally(() => { if (this.login === login) this.login = null; });
  }

  private async runSignIn(backend: Backend, login: Login): Promise<void> {
    const log: string[] = [];
    let ran: { agent: AcpAgent; heard: () => number } | null = null;
    // A new sign-in starts its own Antigravity: the kept one (the old sign-in) goes first.
    await this.retire();
    try {
      if (backend.kind === "bundled" && !this.installed()) await this.install(login);
      if (login.cancelled) return;
      this.enter(login, "starting");
      const { agent, heard, stop } = await this.start(
        backend,
        "sign-in",
        (url) => { if (login.url) return; login.url = url; this.host.openExternal(url); },
        log,
        { allowBrowser: false },
      );
      login.agent = agent;
      ran = { agent, heard };
      let sessionId: unknown = null;
      const timer = setTimeout(() => agent.close(), LOGIN_MS);
      const watch = setInterval(() => { login.lastLine = log.at(-1); }, 500);
      try {
        if (login.cancelled) return;
        await agent.initialize(backend.kind === "cli" ? CLI_PROTOCOL : PROTOCOL);
        this.enter(login, "signing-in");
        try {
          await agent.request("authenticate", { methodId: "oauth-personal" });
        } catch (error) {
          // Some `agy` builds authenticate interactively outside ACP; if `authenticate` isn't offered, test session/new below.
          if (!(backend.kind === "cli" && error instanceof AcpError && error.code === -32601)) throw error;
        }
        // Signing in isn't enough: Google checks the account's plan when a session starts.
        this.enter(login, "checking-plan");
        const session = (await agent.request("session/new", { cwd: this.dirs.workspace, mcpServers: [], ...sessionExtra("") })) as { sessionId?: string };
        sessionId = session.sessionId;
        const models = this.listedFrom(session);
        this.listed = models.length > 1 ? { at: Date.now(), models } : null;
        if (backend.kind === "cli") this.cliAuth = { program: backend.program, at: Date.now(), ready: true };
      } finally {
        clearTimeout(timer);
        clearInterval(watch);
        await stop();
        await this.forget(sessionId, backend.kind);
      }
    } catch (error) {
      if (login.cancelled) return;
      if (backend.kind === "cli") this.cliAuth = { program: backend.program, at: Date.now(), ready: false };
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
    const backend = await this.resolveBackend();
    if (backend.kind === "bundled") await rm(this.dirs.home, { recursive: true, force: true });
    this.cliAuth = null;
    this.listed = null;
    this.failed = null;
  }

  /**
   * Coach keeps its own conversations: the bundled agent's copy of a session is deleted.
   * Called once the agent has stopped: on Windows its conversation file stays locked while it runs. A copy that still
   * can't be removed is left behind; it never fails the sign-in, model list or answer it came from. False when one
   * couldn't be removed.
   */
  private async forget(sessionId: unknown, kind: Backend["kind"] = "bundled"): Promise<boolean> {
    if (typeof sessionId !== "string" || !/^[A-Za-z0-9-]{8,80}$/.test(sessionId)) return true;
    const roots = kind === "bundled"
      ? [this.dirs.acp]
      : (() => {
        const home = process.env.GEMINI_HOME ?? path.join(os.homedir(), ".gemini");
        return [path.join(home, "antigravity"), path.join(home, "antigravity-acp")];
      })();
    let gone = true;
    const remove = (file: string) => rm(file, RM_RETRY).catch(() => { gone = false; });
    for (const root of roots) {
      for (const entry of await readdir(path.join(root, "conversations")).catch(() => [] as string[])) {
        if (entry === sessionId || entry.startsWith(`${sessionId}.`)) await remove(path.join(root, "conversations", entry));
      }
      await remove(path.join(root, "brain", sessionId));
    }
    return gone;
  }

  /**
   * The sessions still to delete, kept on disk until they are: a kept Antigravity is only stopped after KEEP_MS or
   * KEEP_CLI_MS unused, and a quit or crash before that would leave them (with the athlete's own `agy`, in its history).
   */
  private get owedFile(): string {
    return path.join(this.dirs.root, "forget.json");
  }

  private async owed(): Promise<Owed[]> {
    const parsed = await readFile(this.owedFile, "utf8").then((text) => JSON.parse(text) as unknown, () => null);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((o): o is Owed => (o?.kind === "cli" || o?.kind === "bundled") && typeof o.id === "string");
  }

  /** Changes the list of sessions still to delete. Only inside exclusive(), so two changes never overlap. */
  private async owe(change: (list: Owed[]) => Owed[]): Promise<void> {
    const next = change(await this.owed());
    try {
      if (!next.length) await rm(this.owedFile, { force: true });
      else {
        await mkdir(this.dirs.root, { recursive: true, mode: 0o700 });
        await writeFile(this.owedFile, JSON.stringify(next), { mode: 0o600 });
      }
    } catch { /* still deleted when its Antigravity stops in this run */ }
  }

  /** At start, before anything else runs: the sessions a quit or crash left are deleted. */
  private async forgetLeftovers(): Promise<void> {
    const owed = await this.owed();
    if (!owed.length) return;
    const gone = new Set<string>();
    for (const o of owed) if (await this.forget(o.id, o.kind)) gone.add(o.id);
    if (gone.size) await this.owe((list) => list.filter((o) => !gone.has(o.id)));
  }

  /** A new session's models, "" first; it runs on Antigravity's own default, which the picker then shows for "". */
  private listedFrom(session: unknown): string[] {
    const found = sessionModels(session);
    if (found.current) this.seen?.(found.current);
    return ["", ...found.models.map((m) => m.value)];
  }

  async models(): Promise<string[]> {
    // While signing in, the default is enough: listing would start a second Antigravity next to the sign-in's.
    if (this.login) return [""];
    const backend = await this.resolveBackend();
    if (this.listed && Date.now() - this.listed.at < 10 * 60_000) return this.listed.models;
    if (backend.kind === "bundled" && (!this.installed() || !this.signedIn())) return [""];
    if (backend.kind === "cli" && this.cliAuth && this.cliAuth.program === backend.program && !this.cliAuth.ready) return [""];
    this.listing ??= this.exclusive(() => this.listModels(backend)).finally(() => { this.listing = null; });
    return this.listing;
  }

  private async listModels(backend: Backend): Promise<string[]> {
    if (this.listed && Date.now() - this.listed.at < 10 * 60_000) return this.listed.models;
    const { steps, step } = stepper();
    const limit = backend.kind === "cli" ? MODELS_CLI_MS : MODELS_MS;
    let timedOut = false, kept: Kept | null = null;
    // The limit covers starting Antigravity too: a start that never ends must not hold the queue.
    const timer = setTimeout(() => { timedOut = true; this.kept?.agent.close(); }, limit);
    try {
      const ran = await this.running(backend);
      kept = ran.kept;
      step(ran.fresh ? "started" : "kept");
      step("requested");
      const session = (await kept.agent.request("session/new", { cwd: this.dirs.workspace, mcpServers: [], ...sessionExtra("") })) as { sessionId?: string };
      step("session");
      if (typeof session.sessionId === "string") {
        const id = session.sessionId;
        kept.forget.push(id);
        await this.owe((list) => [...list, { kind: backend.kind, id }]);
      }
      const models = this.listedFrom(session);
      this.listed = { at: Date.now(), models };
      if (backend.kind === "cli") this.cliAuth = { program: backend.program, at: Date.now(), ready: true };
      return models;
    } catch (error) {
      const log = kept?.log ?? [];
      const failure = acpFailure("Antigravity", error, log.join("\n"));
      if (backend.kind === "cli" && failure.code === "bad_key") this.cliAuth = { program: backend.program, at: Date.now(), ready: false };
      const why = timedOut ? `no session in ${limit / 1000} s` : failure.message;
      this.host.log?.(failureReport("model list", why, steps, log, { ending: kept?.agent.ending, heard: kept?.heard() }));
      throw failure;
    } finally {
      clearTimeout(timer);
      if (kept) this.rest(kept);
    }
  }

  private answer(model: string, ask: AgentAsk) {
    if (ask.signal.aborted) return Promise.reject(new CoachModelError("unreachable", t("Stopped.")));
    const queued = this.exclusive(() => this.answerNow(model, ask));
    return new Promise<Awaited<ReturnType<AntigravityAccount["answerNow"]>>>((resolve, reject) => {
      const onAbort = () => reject(new CoachModelError("unreachable", t("Stopped.")));
      ask.signal.addEventListener("abort", onAbort, { once: true });
      queued.then(
        (v) => { ask.signal.removeEventListener("abort", onAbort); resolve(v); },
        (e) => { ask.signal.removeEventListener("abort", onAbort); reject(e); },
      );
    });
  }

  private async answerNow(model: string, ask: AgentAsk) {
    if (ask.signal.aborted) throw new CoachModelError("unreachable", t("Stopped."));
    const backend = await this.resolveBackend();
    if (ask.signal.aborted) throw new CoachModelError("unreachable", t("Stopped."));
    if (backend.kind === "bundled" && !this.installed()) throw new CoachModelError("bad_key", t("Sign in to Antigravity on the AI page."));
    const { steps, step } = stepper();
    let kept: Kept | null = null;
    let sessionId: string | null = null;
    try {
      const ran = await this.running(backend, model || undefined, ask.signal);
      kept = ran.kept;
      step(ran.fresh ? "started" : "kept");
      const { agent, temp, log } = kept;
      const done = await acpAnswer(agent, ask, {
        name: "Antigravity", cwd: this.dirs.workspace, model, protocolVersion: backend.kind === "cli" ? CLI_PROTOCOL : PROTOCOL, extra: sessionExtra(ask.system),
        ready: true, keep: true,
        // Coach's tools over a stdio relay: on Windows the bundled agent's HTTP client stalls, and `agy acp` needs
        // `--process-per-session` for HTTP MCP servers; stdio avoids both.
        server: (bridge) => bridgeStdioServer(bridge, temp),
        step: (what) => step(what === "tool" ? "tools" : what),
        // Listed on disk as soon as it starts: a quit mid-answer still has it deleted at the next start.
        started: async (_s, id) => { sessionId = id; await this.owe((list) => [...list, { kind: backend.kind, id }]); }, log: () => log.join("\n"),
      });
      if (backend.kind === "cli") this.cliAuth = { program: backend.program, at: Date.now(), ready: true };
      return done;
    } catch (error) {
      if (ask.signal.aborted && !kept) throw new CoachModelError("unreachable", t("Stopped."));
      if (backend.kind === "cli" && error instanceof CoachModelError && error.code === "bad_key") {
        this.cliAuth = { program: backend.program, at: Date.now(), ready: false };
        this.listed = null;
      }
      // Stop pressed isn't a failure; a deadline that ran out (Test connection's) is.
      const timedOut = ask.signal.aborted && (ask.signal.reason as { name?: string } | undefined)?.name === "TimeoutError";
      if (error instanceof Error && (!ask.signal.aborted || timedOut)) {
        this.host.log?.(failureReport("Coach answer", timedOut ? "no answer in time" : error.message, steps, kept?.log ?? [], { ending: kept?.agent.ending, heard: kept?.heard() }));
      }
      throw error;
    } finally {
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

/** Removes the copies of the agent a bundled run unpacked into its temp folder (`_MEI…`, 321 MB each on Windows). */
async function removeUnpacked(dir: string, how: Parameters<typeof rm>[1] = RM_RETRY): Promise<void> {
  for (const entry of await readdir(dir).catch(() => [] as string[])) {
    if (entry.startsWith("_MEI")) await rm(path.join(dir, entry), how).catch(() => {});
  }
}

/**
 * Windows: ends bundled Antigravity programs left from earlier runs (a crash, or C-LINK closed mid-answer). Only
 * programs started from C-LINK's own copy count, never an Antigravity the athlete runs themselves.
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
