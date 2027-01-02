// Watchmaker answered by the athlete's own Claude Code (`claude -p`, as Coach runs it in ai/claudeCode.ts), for those
// who have Claude rather than Codex. It gets Watchmaker's tools, over a private MCP server made for this one message
// (ai/bridge.ts), and Claude Code's own web search and web fetch. Where Claude Code can sandbox its shell (macOS, and
// Linux with bubblewrap and socat; `claudeShell`), it also gets that shell and its file tools in a fresh temporary
// folder: the sandbox lets commands write only there and gives them no network, the file tools refuse writes outside
// it, and Claude Code won't start if the sandbox can't. Elsewhere (Windows, an old Claude Code) it runs with the
// tools and the web only. It can't generate images, so its rules send illustration to render_svg or a script
// (rules.ts). No settings of the athlete's, no saved session; the model is the one picked in the panel, or the
// account's default. Signing in is Claude Code's own (`claude auth login`, or Coach's AI page).
import { execFile, type ChildProcessWithoutNullStreams } from "node:child_process";
import { minimalEnv } from "../../childEnv";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { stripVTControlCharacters } from "node:util";
import { openBridge, type BridgeResult } from "../../ai/bridge";
import { claudeEnv } from "../../ai/claudeCode";
import { compareVersions, locateProgram, runProgram, startProgram } from "../../ai/cli";
import { sniffImage, type AssetStore } from "../automation/assets";
import { folderSaver, IMPORT_FILE, importFile } from "./folder";
import { STEP_WORDS, type ToolResult, type WatchmakerEvent, type WatchmakerTools } from "./tools";
import { msg, t } from "@/lib/i18n";

const SERVER = "watchmaker";
/** Claude Code's own tools Watchmaker always keeps: looking things up. */
const WEB_TOOLS = ["WebSearch", "WebFetch"];
/** With a sandboxed shell: the shell and the file tools, in its folder. */
const SHELL_TOOLS = ["Bash", "Read", "Write", "Edit", "Glob", "Grep"];
/** Claude Code's own tools as steps in the chat; reading and searching files aren't shown. */
const OWN_WORDS: Record<string, string> = {
  WebSearch: msg("Searching the web"), WebFetch: msg("Reading a web page"), Bash: msg("Running a command"), Write: msg("Changing a file"), Edit: msg("Changing a file"),
};
/** The first Claude Code whose path rules and write guard confine the file tools to the working folder. */
const SHELL_SINCE = "2.1.317";
/**
 * The shell's confinement, given as `--settings`: commands run only inside Claude Code's sandbox (never outside it,
 * even when one fails there), Claude Code refuses to start when the sandbox can't, and the file tools refuse writes
 * outside the working folder. No network domains are allowed, so sandboxed commands have none.
 */
export const SHELL_SETTINGS = {
  sandbox: { enabled: true, failIfUnavailable: true, autoAllowBashIfSandboxed: true, allowUnsandboxedCommands: false },
  permissions: { denyInsteadOfPrompting: true, blockWritesOutsideWorkingDirectories: true },
};

const shellChecks = new Map<string, Promise<boolean>>();
/**
 * Whether this Claude Code can be given a shell: its sandbox exists here (macOS; Linux with bubblewrap and socat; not
 * Windows) and it is new enough to confine the file tools. Asked once per program.
 */
export function claudeShell(program: string, platform: NodeJS.Platform = process.platform): Promise<boolean> {
  let check = shellChecks.get(program);
  if (!check) {
    check = (async () => {
      if (platform !== "darwin" && platform !== "linux") return false;
      if (platform === "linux" && !((await locateProgram("bwrap", null, claudeEnv())) && (await locateProgram("socat", null, claudeEnv())))) return false;
      const version = (await runProgram(program, ["--version"], { env: claudeEnv() }))?.stdout;
      return !!version && compareVersions(version, SHELL_SINCE) >= 0;
    })().catch(() => false);
    shellChecks.set(program, check);
  }
  return check;
}
/** The most one picture may weigh as Claude takes it (5 MB once base64). */
const MAX_PICTURE_BYTES = 3_700_000;

export interface ClaudeJob {
  program: string;
  instructions: string;
  prompt: string;
  /** Pictures for the message, attached in this order. */
  pictures: { name: string; bytes: Buffer }[];
  tools: WatchmakerTools;
  assets: AssetStore;
  emit(event: WatchmakerEvent): void;
  signal: AbortSignal;
  /** How long Claude Code may stay silent before the answer is given up. */
  idleMs?: number;
  /** A `claude --model` name (opus, sonnet…); absent or "" is the account's default. */
  model?: string;
  /** Give it the sandboxed shell and file tools in its folder (see `claudeShell`). */
  shell?: boolean;
  /** Signed in to an Anthropic Console account, not a Claude subscription. */
  console?: boolean;
}

export interface ClaudeOutcome { text: string; edits: number; stopped: boolean }

/** The `claude -p` arguments for one message. The rules and the bridge's token are in files only this user can read. */
export function watchmakerClaudeArgs(files: { system: string; mcp: string }, options: { model?: string; shell?: boolean } = {}): string[] {
  const own = options.shell ? [...SHELL_TOOLS, ...WEB_TOOLS] : WEB_TOOLS;
  // Edit(*) and Write(*) reach only the working folder; the bare names would reach every file. Reads in it need no rule.
  const allowed = [`mcp__${SERVER}__*`, ...(options.shell ? ["Bash", "Edit(*)", "Write(*)"] : []), ...WEB_TOOLS];
  return [
    "-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--include-partial-messages",
    "--system-prompt-file", files.system, "--tools", own.join(","), "--mcp-config", files.mcp, "--strict-mcp-config",
    "--allowedTools", allowed.join(","), "--permission-mode", "dontAsk", "--setting-sources", "", "--no-session-persistence",
    ...(options.shell ? ["--settings", JSON.stringify(SHELL_SETTINGS)] : []),
    ...(options.model ? ["--model", options.model] : []),
  ];
}

/** The message as Claude Code's stream-json input: the prompt, then its pictures. One too large for Claude is named instead. */
export function watchmakerClaudeInput(prompt: string, pictures: { name: string; bytes: Buffer }[], saved: string[] = []): string {
  const left: string[] = [];
  const blocks = pictures.flatMap((p) => {
    const kind = sniffImage(p.bytes);
    if (!kind || p.bytes.length > MAX_PICTURE_BYTES) { left.push(p.name); return []; }
    return [{ type: "image", source: { type: "base64", media_type: `image/${kind}`, data: p.bytes.toString("base64") } }];
  });
  const named = saved.length ? `\n\n(The attached pictures are also in your folder, in order: ${saved.join(", ")}.)` : "";
  const note = left.length ? `${named}\n\n(Not attached, too large to look at: ${left.join(", ")}.)` : named;
  return `${JSON.stringify({ type: "user", message: { role: "user", content: [{ type: "text", text: `${prompt}${note}` }, ...blocks] } })}\n`;
}

const said = (error: unknown) => JSON.stringify({ error: { code: "FAILED", message: error instanceof Error ? error.message : String(error) } });

/** `plan`: signed in to a Claude subscription. Otherwise Claude Code's own words say best what's wrong. */
function failure(text: string, plan: boolean): Error {
  if (!plan) return new Error(text ? t("Claude Code couldn't answer: {reason}", { reason: text.slice(0, 200) }) : t("Claude Code couldn't answer."));
  if (/rate limit|usage limit|limit reached|out of (extra )?usage/i.test(text)) return new Error(t("Your Claude plan has reached its usage limit for now."));
  if (/log ?in|auth|credential|401/i.test(text)) return new Error(t("Claude Code isn't signed in. Sign in on the AI page."));
  return new Error(text ? t("Claude Code couldn't answer: {reason}", { reason: text.slice(0, 200) }) : t("Claude Code couldn't answer."));
}

type Block = { type?: string; id?: string; name?: string; tool_use_id?: string; is_error?: boolean };
type StreamEvent = {
  type?: string; subtype?: string; is_error?: boolean; result?: string; errors?: unknown[];
  event?: { type?: string; delta?: { type?: string; text?: string } };
  message?: { content?: Block[] | string };
};

/** One Watchmaker message, answered by Claude Code. Throws when it can't start or the answer fails. */
export async function runClaude(job: ClaudeJob): Promise<ClaudeOutcome> {
  const { emit, signal, assets, tools } = job;
  const shell = !!job.shell;
  const folder = await realpath(await mkdtemp(path.join(os.tmpdir(), "clink-watchmaker-")));
  // Its own files, away from the rules and the bridge's token.
  const work = path.join(folder, "work");
  const save = folderSaver(work);
  let text = "", edits = 0, n = 0, stopped = false;
  const steps = new Map<string, string>();
  const step = (key: string, tool: string, label: string) => { const id = `s${++n}`; steps.set(key, id); emit({ t: "step", id, tool, label }); };
  const stepDone = (key: string, ok: boolean, message?: string) => {
    const id = steps.get(key);
    if (!id) return;
    steps.delete(key);
    emit({ t: "step-done", id, ok, ...(message ? { message: message.slice(0, 400) } : {}) });
  };
  let awake = () => {};

  /** A watchmaker tool called by Claude Code over the bridge. */
  const call = async (name: string, input: unknown): Promise<BridgeResult> => {
    awake();
    const key = `tool${++n}`;
    step(key, name, name in STEP_WORDS ? t(STEP_WORDS[name]) : t("Working"));
    let result: ToolResult;
    try { result = shell && name === IMPORT_FILE.name ? await importFile(work, assets, input) : await tools.run(name, input, signal); } catch (error) { result = { text: said(error), isError: true }; }
    stepDone(key, !result.isError, result.isError ? result.text : undefined);
    if (result.edited) { edits++; emit({ t: "edit" }); }
    if (result.plan) emit({ t: "plan", items: result.plan });
    const images: { mime: string; data: string }[] = [];
    const saved: string[] = [];
    for (const p of result.pictures ?? []) {
      emit({ t: "picture", assetId: p.assetId, why: p.why });
      try {
        const a = await assets.get(p.assetId);
        if (a.bytes.length <= MAX_PICTURE_BYTES) images.push({ mime: a.mime, data: a.bytes.toString("base64") });
        if (shell) saved.push(await save(`${p.assetId}.${a.mime.split("/")[1]}`, a.bytes));
      } catch { /* gone: the id is still in the text */ }
    }
    awake();
    const note = saved.length ? `\n(Saved in your folder: ${saved.join(", ")})` : "";
    return { text: `${result.text}${note}`, isError: result.isError, images };
  };

  const bridge = await openBridge(shell ? [...tools.defs, IMPORT_FILE] : tools.defs, call, "C-LINK Watchmaker");
  let child: ChildProcessWithoutNullStreams | null = null;
  try {
    signal.throwIfAborted();
    const files = { system: path.join(folder, "rules.md"), mcp: path.join(folder, "mcp.json") };
    await writeFile(files.system, job.instructions, { mode: 0o600 });
    await writeFile(files.mcp, JSON.stringify({ mcpServers: { [SERVER]: { type: "http", url: bridge.url, headers: { Authorization: `Bearer ${bridge.token}` } } } }), { mode: 0o600 });
    await mkdir(work, { mode: 0o700 });
    const attached: string[] = [];
    if (shell) for (const p of job.pictures) attached.push(await save(p.name, p.bytes));
    signal.throwIfAborted();
    // With a shell: its own process group, so Stop ends its commands too. The sandbox lets commands write to $TMPDIR, so that is its folder.
    const claude = child = startProgram(job.program, watchmakerClaudeArgs(files, { model: job.model, shell }), {
      cwd: work, env: { ...claudeEnv(), ...(shell ? { TMPDIR: work } : {}) }, stdio: ["pipe", "pipe", "pipe"], detached: shell && process.platform !== "win32",
    }) as ChildProcessWithoutNullStreams;
    claude.stdin.on("error", () => { /* it exited while the message was written */ });

    await new Promise<void>((resolve, reject) => {
      let buffer = "", stderr = "", settled = false;
      let idle: ReturnType<typeof setTimeout> | undefined;
      let exitTimer: ReturnType<typeof setTimeout> | undefined;
      const finish = (error?: Error) => {
        if (settled) return;
        settled = true;
        clearTimeout(idle);
        clearTimeout(exitTimer);
        signal.removeEventListener("abort", onAbort);
        if (error) reject(error); else resolve();
      };
      const onAbort = () => { stopped = true; finish(); };
      const idleMs = job.idleMs ?? 10 * 60_000;
      awake = () => { clearTimeout(idle); if (!settled) idle = setTimeout(() => finish(new Error(t("Claude Code went quiet for too long. What it did stays; send another message to carry on."))), idleMs); };
      awake();
      signal.addEventListener("abort", onAbort, { once: true });
      const line = (raw: string) => {
        if (settled || !raw.trim()) return;
        let event: StreamEvent;
        try { event = JSON.parse(raw) as StreamEvent; } catch { return; }
        if (event.type === "stream_event" && event.event?.type === "content_block_delta" && event.event.delta?.type === "text_delta" && event.event.delta.text) {
          text += event.event.delta.text;
          emit({ t: "text", delta: event.event.delta.text });
        } else if (event.type === "stream_event" && event.event?.type === "message_start" && text && !text.endsWith("\n\n")) {
          // A new message after a tool call: keep the paragraphs apart.
          text += "\n\n";
          emit({ t: "text", delta: "\n\n" });
        } else if ((event.type === "assistant" || event.type === "user") && Array.isArray(event.message?.content)) {
          // Claude Code's own web tools as steps; the watchmaker tools are shown by `call`.
          for (const block of event.message.content) {
            if (block.type === "tool_use" && block.id && block.name && block.name in OWN_WORDS) step(`web${block.id}`, `claude_${block.name}`, t(OWN_WORDS[block.name]));
            else if (block.type === "tool_result" && block.tool_use_id) stepDone(`web${block.tool_use_id}`, !block.is_error);
          }
        } else if (event.type === "result") {
          if (event.is_error || event.subtype !== "success") {
            const errors = Array.isArray(event.errors) ? event.errors.map(String).filter(Boolean).join("; ") : "";
            const reason = (typeof event.result === "string" && event.result.trim()) || errors || stripVTControlCharacters(stderr).trim();
            finish(failure(reason, !job.console));
            return;
          }
          // An answer that came whole, without deltas.
          if (!text.trim() && event.result) { text = event.result; emit({ t: "text", delta: event.result }); }
          finish();
        }
      };
      const drain = () => { const tail = buffer; buffer = ""; line(tail); };
      claude.stdout.on("data", (d: Buffer) => {
        awake();
        buffer += d.toString("utf8");
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        lines.forEach(line);
      });
      claude.stderr.on("data", (d: Buffer) => { stderr = (stderr + d.toString("utf8")).slice(-4000); });
      claude.on("error", (error) => finish(new Error(`${t("Claude Code couldn't be started.")} ${error.message}`)));
      claude.on("exit", () => { exitTimer = setTimeout(() => { drain(); finish(failure(stripVTControlCharacters(stderr).trim(), !job.console)); }, 3_000); exitTimer.unref(); });
      claude.on("close", () => { drain(); finish(failure(stripVTControlCharacters(stderr).trim(), !job.console)); });
      claude.stdin.end(watchmakerClaudeInput(job.prompt, job.pictures, attached));
    });
  } catch (error) {
    if (!signal.aborted) throw error;
    stopped = true;
  } finally {
    for (const key of [...steps.keys()]) stepDone(key, false, t("Stopped."));
    bridge.close();
    if (child && child.exitCode === null && child.signalCode === null) {
      const ending = child;
      // With a shell it leads its own process group: end the commands it started too.
      const grouped = shell && process.platform !== "win32" && !!ending.pid;
      const exited = new Promise<void>((done) => {
        const hard = setTimeout(() => {
          if (ending.exitCode === null && ending.signalCode === null) {
            if (process.platform === "win32" && ending.pid) {
              execFile("taskkill", ["/pid", String(ending.pid), "/T", "/F"], { windowsHide: true, env: minimalEnv() }, () => done());
              return;
            }
            try { if (grouped) process.kill(-ending.pid!, "SIGKILL"); else ending.kill("SIGKILL"); } catch { /* gone */ }
          }
          done();
        }, 1_500);
        hard.unref();
        ending.once("exit", () => { clearTimeout(hard); done(); });
      });
      try { if (grouped) process.kill(-ending.pid!, "SIGTERM"); else ending.kill(); } catch { /* gone */ }
      await exited;
    }
    await rm(folder, { recursive: true, force: true }).catch(() => undefined);
  }
  return { text: text.trim(), edits, stopped };
}
