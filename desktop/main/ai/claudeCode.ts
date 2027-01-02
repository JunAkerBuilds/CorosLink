// Claude Code: Coach answered by the athlete's own Claude subscription, through the `claude` program they installed
// and signed in to. Each answer runs `claude -p` with no built-in tools, no settings, no saved session, and only
// Coach's tools (over the bridge). Signing in is Claude Code's own (`claude auth login`).
import type { ChildProcess, ChildProcessWithoutNullStreams } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { CoachModel } from "@/lib/coach/loop";
import { textFileBlock } from "@/lib/coach/files";
import { CoachModelError } from "@/server/coach/anthropic";
import { agentModel, type AgentAsk, type AgentDone } from "./agent";
import { BRIDGE_NAME } from "./bridge";
import { locateProgram, logProgram, programEnv, runProgram, startProgram } from "./cli";
import type { AccountProvider, EffortLevels } from "./service";
import { t } from "@/lib/i18n";

/** Anything that would point Claude Code away from the athlete's subscription. */
const NOT_SUBSCRIPTION = ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_BASE_URL", "CLAUDE_CODE_USE_BEDROCK", "CLAUDE_CODE_USE_VERTEX", "CLAUDE_CODE_USE_FOUNDRY", "CLAUDE_CODE_USE_ANTHROPIC_AWS"];
const IDLE_MS = 3 * 60_000;
/** How long a browser sign-in stays open. */
const LOGIN_MS = 10 * 60_000;
/** What `claude --effort` takes, lowest first. */
const CLAUDE_EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;

/** The environment every `claude` run here gets: the athlete's subscription, no memory, no prompt history. */
export const claudeEnv = () => programEnv({ CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1", CLAUDE_CODE_SKIP_PROMPT_HISTORY: "1" }, NOT_SUBSCRIPTION);
const env = claudeEnv;

/** The bridge as Claude Code's MCP config. */
export function claudeMcpConfig(bridge: { url: string; token: string }): string {
  return JSON.stringify({ mcpServers: { [BRIDGE_NAME]: { type: "http", url: bridge.url, headers: { Authorization: `Bearer ${bridge.token}` } } } });
}

/**
 * The `claude -p` arguments for one answer. The system prompt (the athlete's profile, calendar and page) and the MCP
 * config (the bridge's token) are files only this user can read: on the command line any process could see them.
 */
export function claudeArgs(model: string, files: { system: string; mcp: string }, effort?: string): string[] {
  return [
    "-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--include-partial-messages",
    "--system-prompt-file", files.system, "--tools", "", "--mcp-config", files.mcp, "--strict-mcp-config",
    "--allowedTools", `mcp__${BRIDGE_NAME}__*`, "--permission-mode", "dontAsk", "--setting-sources", "", "--no-session-persistence",
    ...(model ? ["--model", model] : []),
    ...(effort ? ["--effort", effort] : []),
  ];
}

/** The question as Claude Code's stream-json input: words, then photos and PDFs as Claude's own blocks. */
export function claudeInput(ask: Pick<AgentAsk, "prompt" | "files">): string {
  const content: Record<string, unknown>[] = [
    { type: "text", text: ask.prompt },
    ...ask.files.flatMap((f): Record<string, unknown>[] => f.kind === "image" ? [{ type: "image", source: { type: "base64", media_type: f.mime, data: f.data } }]
      : f.kind === "pdf" ? [{ type: "document", source: { type: "base64", media_type: "application/pdf", data: f.data }, title: f.name }]
      : [{ type: "text", text: textFileBlock(f) }]),
  ];
  return `${JSON.stringify({ type: "user", message: { role: "user", content } })}\n`;
}

/** Signed in to a Claude subscription, rather than an account billed by use. */
const onPlan = (s: AuthStatus) => !!s.loggedIn && (s.authMethod === "claude.ai" || !!s.subscriptionType);
/** What `claude auth status` calls a sign-in billed to an Anthropic Console account (a token can also be a plan's). */
const CONSOLE_METHODS = ["oauth_token", "api_key", "api_key_helper"];

type AuthStatus = { loggedIn?: boolean; email?: string; authMethod?: string; subscriptionType?: string };

/**
 * What `claude auth status` says. Some installs print more than the status (an update notice, a warning, a byte-order
 * mark), so the status is read from the braces when the whole output isn't one: else a signed-in athlete reads as
 * "Not signed in" and Sign in can't fix it.
 */
export function parseAuthStatus(output: string): AuthStatus {
  const text = output.replace(/^\uFEFF/, "").trim();
  const read = (s: string): AuthStatus | null => {
    try { const v: unknown = JSON.parse(s); return v && typeof v === "object" && !Array.isArray(v) ? v as AuthStatus : null; } catch { return null; }
  };
  const start = text.indexOf("{"), end = text.lastIndexOf("}");
  return read(text) ?? (start >= 0 && end > start ? read(text.slice(start, end + 1)) : null) ?? {};
}

function failure(text: string): CoachModelError {
  if (/rate limit|usage limit|limit reached|out of (extra )?usage/i.test(text)) return new CoachModelError("rate_limited", t("Your Claude plan has reached its usage limit for now."));
  if (/log ?in|auth|credential|401/i.test(text)) return new CoachModelError("bad_key", t("Claude Code isn't signed in. Sign in on the AI page."));
  return new CoachModelError("overloaded", text ? t("Claude Code couldn't answer: {reason}", { reason: text.slice(0, 200) }) : t("Claude Code couldn't answer."));
}

/** `onModel`: the model this answer runs on, from Claude Code's first event (what "" turned out to be). */
function run(program: string, workspace: string, model: string, ask: AgentAsk, effort?: string, onModel?: (model: string) => void): Promise<AgentDone> {
  return new Promise((resolve, reject) => {
    if (ask.signal.aborted) { reject(new CoachModelError("unreachable", t("Stopped."))); return; }
    const id = randomUUID();
    const files = { system: path.join(workspace, `${id}.system.md`), mcp: path.join(workspace, `${id}.mcp.json`) };
    const cleanUp = () => { for (const file of Object.values(files)) rmSync(file, { force: true }); };
    let child: ChildProcessWithoutNullStreams;
    try {
      writeFileSync(files.system, ask.system, { mode: 0o600 });
      writeFileSync(files.mcp, claudeMcpConfig(ask.bridge), { mode: 0o600 });
      child = startProgram(program, claudeArgs(model, files, effort), { cwd: workspace, env: env(), stdio: ["pipe", "pipe", "pipe"] }) as ChildProcessWithoutNullStreams;
      child.stdin.on("error", () => { /* child exited while writing input */ });
    } catch (error) {
      cleanUp();
      reject(new CoachModelError("unreachable", error instanceof Error ? error.message : t("Claude Code couldn't be started.")));
      return;
    }
    let buffer = "", stderr = "", streamed = "", settled = false;
    let idle: NodeJS.Timeout;
    let exitTimer: NodeJS.Timeout | undefined;
    const finish = (error: Error | null, done?: AgentDone) => {
      if (settled) return;
      settled = true;
      clearTimeout(idle);
      clearTimeout(exitTimer);
      cleanUp();
      ask.signal.removeEventListener("abort", stop);
      if (child.exitCode === null && child.signalCode === null) {
        child.kill();
        const hardKill = setTimeout(() => {
          if (child.exitCode === null && child.signalCode === null) {
            try { child.kill("SIGKILL"); } catch { /* already gone */ }
          }
        }, 3_000);
        hardKill.unref();
        child.once("exit", () => clearTimeout(hardKill));
      }
      if (error) reject(error); else resolve(done!);
    };
    const stop = () => finish(new CoachModelError("unreachable", t("Stopped.")));
    const awake = () => { clearTimeout(idle); idle = setTimeout(() => finish(new CoachModelError("unreachable", t("Claude Code stopped answering."))), IDLE_MS); };
    awake();
    ask.signal.addEventListener("abort", stop, { once: true });
    const line = (raw: string) => {
      if (settled || !raw.trim()) return;
      let event: { type?: string; subtype?: string; model?: string; is_error?: boolean; result?: string; usage?: Record<string, number>; event?: { type?: string; delta?: { type?: string; text?: string } } };
      try { event = JSON.parse(raw); } catch { return; }
      if (event.type === "system" && event.subtype === "init") {
        if (typeof event.model === "string" && event.model) onModel?.(event.model);
      } else if (event.type === "stream_event" && event.event?.type === "content_block_delta" && event.event.delta?.type === "text_delta" && event.event.delta.text) {
        streamed += event.event.delta.text;
        ask.onText(event.event.delta.text);
      } else if (event.type === "stream_event" && event.event?.type === "message_start" && streamed) {
        // A new message after a tool call: keep the paragraphs apart.
        ask.onText("\n\n");
      } else if (event.type === "result") {
        if (event.is_error || event.subtype !== "success") { finish(failure(event.result ?? stderr)); return; }
        const u = event.usage ?? {};
        finish(null, { text: event.result ?? "", inputTokens: (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0), outputTokens: u.output_tokens ?? 0 });
      }
    };
    const drainTail = () => { const tail = buffer; buffer = ""; line(tail); };
    child.stdout.on("data", (d: Buffer) => {
      awake();
      buffer += d.toString("utf8");
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      lines.forEach(line);
    });
    child.stderr.on("data", (d: Buffer) => { stderr = (stderr + d.toString("utf8")).slice(-4000); });
    child.on("error", () => finish(new CoachModelError("unreachable", t("Claude Code couldn't be started."))));
    child.on("exit", () => { exitTimer = setTimeout(() => { drainTail(); finish(failure(stderr.trim())); }, 3_000); exitTimer.unref(); });
    child.on("close", () => { drainTail(); finish(failure(stderr.trim())); });
    child.stdin.end(claudeInput(ask));
  });
}

export class ClaudeCodeAccount implements AccountProvider {
  readonly canSignOut = false;
  readonly programName = "claude";
  seen?: (model: string) => void;
  /** `claude auth login` while it runs: sign-in happens in the browser, in the athlete's own time. */
  private login: ChildProcess | null = null;
  /** `chosen`: the path the athlete gave under Program, if any. */
  constructor(private readonly folder: string, private readonly chosen: () => string | null = () => null) {}

  private async program(): Promise<string> {
    const found = await locateProgram("claude", this.chosen(), env());
    if (!found) throw new CoachModelError("unreachable", t("Install Claude Code first: code.claude.com/docs/en/quickstart"));
    return found;
  }

  /** Coach's row: a Claude subscription only. */
  async status() {
    return this.check(false);
  }

  /**
   * Studio's Watchmaker: any sign-in `claude` can answer with, an Anthropic Console account too. It has no row for an
   * API key as Coach does, so `note` says who may be billed instead.
   */
  async anyStatus() {
    return this.check(true);
  }

  private async check(any: boolean): Promise<{ ready: boolean; program?: string; account?: string; problem?: string; signingIn?: boolean; note?: string }> {
    const program = await locateProgram("claude", this.chosen(), env());
    if (!program) return { ready: false, problem: t("Install Claude Code first: code.claude.com/docs/en/quickstart") };
    const out = await runProgram(program, ["auth", "status"], { env: env() });
    if (!out) return { ready: false, program, problem: t("Claude Code couldn't be started. Settings → Error logs says why.") };
    const s = parseAuthStatus(out.stdout);
    const account = s.email ? { account: s.email } : {};
    if (onPlan(s)) return { ready: true, program, ...account };
    // For Coach only a Claude subscription counts: anything else may be billed separately, and that is the Anthropic row's job.
    if (any && s.loggedIn) {
      // Answers run without the athlete's settings files, so a token kept only there can't answer: ask again as they run.
      const usable = await runProgram(program, ["--setting-sources", "", "auth", "status"], { env: env() });
      const u = usable ? parseAuthStatus(usable.stdout) : {};
      // No answer isn't "signed out": don't send a signed-in athlete to sign in again.
      if (u.loggedIn === undefined) return { ready: false, program, problem: t("Claude Code couldn't be started. Settings → Error logs says why.") };
      if (u.loggedIn) return { ready: true, program, ...(u.email ? { account: u.email } : {}), ...(!onPlan(u) && CONSOLE_METHODS.includes(u.authMethod ?? "") ? { note: t("Usage may be billed to your Anthropic Console account.") } : {}) };
      return { ready: false, program, problem: t("Claude Code's sign-in is only in its settings file, which Watchmaker doesn't read. Run claude auth login --console in a terminal.") };
    }
    return this.login ? { ready: false, program, signingIn: true, problem: t("Finish signing in in your browser.") } : { ready: false, program, problem: t("Not signed in to Claude Code.") };
  }

  /**
   * Starts Claude Code's own sign-in, in the browser, and returns: the athlete finishes it there and presses Check.
   * Nothing waits on it, so a slow or abandoned sign-in can't time out.
   */
  async signIn(): Promise<void> {
    const program = await this.program();
    // A program that can't start can't sign in either: say that plainly.
    if (!(await runProgram(program, ["--version"], { env: env() }))) throw new CoachModelError("unreachable", t("Claude Code couldn't be started. Settings → Error logs says why."));
    if ((await this.status()).ready || this.login) return;
    let child: ChildProcess;
    try {
      child = startProgram(program, ["auth", "login"], { env: env(), stdio: "ignore", detached: true, windowsHide: false });
    } catch (error) {
      throw new CoachModelError("unreachable", error instanceof Error ? error.message : t("Claude Code couldn't be started."));
    }
    this.login = child;
    // A sign-in left open in the browser isn't waited on for ever.
    const giveUp = setTimeout(() => child.kill(), LOGIN_MS);
    giveUp.unref();
    const done = () => { clearTimeout(giveUp); if (this.login === child) this.login = null; };
    child.on("error", (error) => { logProgram(`Couldn't start claude auth login: ${error.message}`); done(); });
    child.on("exit", done);
    child.unref();
  }

  /** Signing out of Claude Code would sign every app out; C-LINK just stops using it. */
  async signOut(): Promise<void> {}

  async models(): Promise<string[]> {
    return ["", "opus", "fable", "sonnet", "haiku"];
  }

  /** Claude Code's --effort levels; Haiku has none. */
  async efforts(model: string): Promise<EffortLevels | null> {
    return model === "haiku" ? null : { levels: [...CLAUDE_EFFORTS] };
  }

  model(model: string, effort?: string): CoachModel {
    const workspace = path.join(this.folder, "claude-coach");
    mkdirSync(workspace, { recursive: true, mode: 0o700 });
    // On the account's default, the first event says which model that is: the picker shows it from then on.
    return agentModel(async (ask) => run(await this.program(), workspace, model, ask, effort, model ? undefined : (m) => this.seen?.(m)));
  }
}
