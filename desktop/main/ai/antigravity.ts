// Antigravity: Coach answered by Google's Antigravity agent with the athlete's Google account, over ACP. Its runtime
// is not installed with C-LINK: the pinned release (about 115 MB on a Mac) is downloaded from Google when the athlete
// first signs in, checked against its SHA-256, and kept in the app's data folder with a private sign-in of its own.
import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { createWriteStream, existsSync } from "node:fs";
import { mkdir, readdir, rename, rm, stat } from "node:fs/promises";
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

/** One line for Settings → Error logs: what failed, the steps it reached and when, and the agent's last words. */
export function failureReport(purpose: string, message: string, steps: readonly string[], log: readonly string[]): string {
  const tail = log.slice(-4).map((l) => l.slice(0, 140)).join(" | ");
  return `Antigravity ${purpose}: ${message}${steps.length ? ` — reached ${steps.join(", ")}` : ""}${tail ? ` — last lines: ${tail}` : ""}`;
}

export interface AntigravityHost {
  /** Opens Google's sign-in page in the athlete's browser. */
  openExternal(url: string): void;
  /** Writes a failure to Settings → Error logs. */
  log?(line: string): void;
}

export class AntigravityAccount implements AccountProvider {
  readonly canSignOut = true;
  private login: Login | null = null;
  /** Why the last sign-in didn't finish, until the next one. */
  private failed: string | null = null;
  private listed: { at: number; models: string[] } | null = null;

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
  private async start(onLink: ((url: string) => void) | null, log: string[]): Promise<{ agent: AcpAgent; temp: string; stop: () => Promise<void> }> {
    const { runtime, home, workspace, temp } = this.dirs;
    const tmp = path.join(temp, randomUUID());
    await Promise.all([home, workspace, tmp].map((d) => mkdir(d, { recursive: true, mode: 0o700 })));
    const env = agentEnv({ home, harness: path.join(runtime, FILES.harness), temp: tmp });
    const agent: AcpAgent = AcpAgent.start(path.join(runtime, FILES.server), process.platform === "linux" ? ["--uid="] : [], {
      cwd: workspace, env, onPermission: allowCoachTools,
      onStderr: (raw) => {
        const url = signInLink(raw);
        const line = stripVTControlCharacters(raw).trim();
        // The sign-in link stays out of the log: it is the athlete's.
        if (!url && line && !line.includes("loadCodeAssist response") && !line.includes(AUTH_LINK)) { log.push(line.slice(0, 400)); if (log.length > LOG_LINES) log.shift(); }
        if (!url) return;
        // Outside sign-in, a lapsed sign-in must never wait on a browser.
        if (onLink) onLink(url); else agent.close();
      },
    });
    return { agent, temp: tmp, stop: async () => { agent.close(); await agent.done; await rm(tmp, { recursive: true, force: true }); } };
  }

  /** Starts signing in and returns; the page looks again until it's done, and can cancel it or open Google's page again. */
  async signIn(): Promise<void> {
    if (this.login) return;
    if (!RELEASES[`${process.platform}-${process.arch}`]) throw new CoachModelError("unreachable", t("Antigravity isn't made for this computer."));
    const now = Date.now();
    const login: Login = { phase: "starting", since: now, started: now, pct: 0, steps: [], cancelled: false, abort: new AbortController() };
    this.login = login;
    this.failed = null;
    void this.runSignIn(login).finally(() => { if (this.login === login) this.login = null; });
  }

  private async runSignIn(login: Login): Promise<void> {
    const log: string[] = [];
    try {
      if (!this.installed()) await this.install(login);
      if (login.cancelled) return;
      this.enter(login, "starting");
      const { agent, stop } = await this.start((url) => { if (login.url) return; login.url = url; this.host.openExternal(url); }, log);
      login.agent = agent;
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
        await this.forget(session.sessionId);
        this.listed = null;
      } finally {
        clearTimeout(timer);
        clearInterval(watch);
        await stop();
      }
    } catch (error) {
      if (login.cancelled) return;
      const failure = acpFailure("Antigravity", error, log.join("\n"));
      this.failed = failure.message;
      this.host.log?.(failureReport("sign-in", failure.message, login.steps, log));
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
    await rm(this.dirs.home, { recursive: true, force: true });
    this.listed = null;
    this.failed = null;
  }

  /** Coach keeps its own conversations: the agent's copy of a session is deleted. */
  private async forget(sessionId: unknown): Promise<void> {
    if (typeof sessionId !== "string" || !/^[A-Za-z0-9-]{8,80}$/.test(sessionId)) return;
    const { acp } = this.dirs;
    for (const entry of await readdir(path.join(acp, "conversations")).catch(() => [] as string[])) {
      if (entry === sessionId || entry.startsWith(`${sessionId}.`)) await rm(path.join(acp, "conversations", entry), { recursive: true, force: true });
    }
    await rm(path.join(acp, "brain", sessionId), { recursive: true, force: true });
  }

  async models(): Promise<string[]> {
    if (this.listed && Date.now() - this.listed.at < 10 * 60_000) return this.listed.models;
    if (!this.installed() || !this.signedIn()) return [""];
    const log: string[] = [];
    const { agent, stop } = await this.start(null, log);
    const timer = setTimeout(() => agent.close(), 60_000);
    try {
      await agent.initialize(PROTOCOL);
      const session = (await agent.request("session/new", { cwd: this.dirs.workspace, mcpServers: [], ...sessionExtra("") })) as { sessionId?: string };
      await this.forget(session.sessionId);
      const models = ["", ...sessionModels(session).models.map((m) => m.value)];
      this.listed = { at: Date.now(), models };
      return models;
    } catch (error) {
      const failure = acpFailure("Antigravity", error, log.join("\n"));
      this.host.log?.(failureReport("model list", failure.message, [], log));
      throw failure;
    } finally {
      clearTimeout(timer);
      await stop();
    }
  }

  private async answer(model: string, ask: AgentAsk) {
    if (!this.installed()) throw new CoachModelError("bad_key", t("Sign in to Antigravity on the AI page."));
    const log: string[] = [], steps: string[] = [], began = Date.now();
    const step = (what: string) => { if (!steps.some((s) => s.startsWith(`${what} `))) steps.push(`${what} ${((Date.now() - began) / 1000).toFixed(1)} s`); };
    const { agent, temp, stop } = await this.start(null, log);
    let sessionId: unknown = null;
    try {
      return await acpAnswer(agent, ask, {
        name: "Antigravity", cwd: this.dirs.workspace, model, protocolVersion: PROTOCOL, extra: sessionExtra(ask.system),
        // Coach's tools over a stdio relay: on Windows the agent's own HTTP client never finishes reaching the bridge.
        server: (bridge) => bridgeStdioServer(bridge, temp),
        step: (what) => step(what === "tool" ? "tools" : what),
        started: async (_s, id) => { sessionId = id; }, log: () => log.join("\n"),
      });
    } catch (error) {
      if (!ask.signal.aborted && error instanceof Error) this.host.log?.(failureReport("Coach answer", error.message, steps.length ? steps : ["nothing"], log));
      throw error;
    } finally {
      await stop();
      await this.forget(sessionId);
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
