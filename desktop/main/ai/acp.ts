// The Agent Client Protocol: newline-delimited JSON-RPC 2.0 over an agent program's stdio. Gemini CLI, OpenCode and
// Antigravity all speak it. C-LINK is the client: it starts a session with only Coach's tools (over the bridge),
// sends one prompt, and streams the agent's words back. Files and terminals are never offered to the agent.
import { spawn, type ChildProcess } from "node:child_process";
import { minimalEnv } from "../childEnv";
import type { CoachFile } from "@/lib/coach/files";
import { textFileBlock } from "@/lib/coach/files";
import { CoachModelError } from "@/server/coach/anthropic";
import type { AgentAsk, AgentDone } from "./agent";
import { BRIDGE_NAME, type ToolBridge } from "./bridge";
import { startProgram } from "./cli";
import { t } from "@/lib/i18n";

type Json = Record<string, unknown>;

export class AcpError extends Error {
  constructor(message: string, readonly code?: number, readonly data?: unknown) { super(message); this.name = "AcpError"; }
}

interface AgentOptions {
  onPermission?: (params: Json) => Json;
  onStderr?: (line: string) => void;
  /** Every message, output line and process event, for a tracing build. */
  trace?: (kind: "sent" | "received" | "stderr" | "process", text: string) => void;
}

export class AcpAgent {
  onUpdate: (update: Json) => void = () => {};
  private next = 1;
  private readonly pending = new Map<number, { method: string; resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  private buffer = "";
  private exited = false;
  private closing = false;
  readonly done: Promise<void>;

  private constructor(private readonly child: ChildProcess, private readonly options: AgentOptions) {
    options.trace?.("process", `started pid ${child.pid ?? "none"}`);
    child.stdin?.on("error", () => { /* child exited while a write was in flight */ });
    child.stdout!.on("data", (d: Buffer) => this.read(d.toString("utf8")));
    let errBuffer = "";
    child.stderr!.on("data", (d: Buffer) => {
      errBuffer += d.toString("utf8");
      if (errBuffer.length > 64 * 1024) errBuffer = errBuffer.slice(-64 * 1024);
      const lines = errBuffer.split("\n");
      errBuffer = lines.pop() ?? "";
      for (const line of lines) { options.trace?.("stderr", line); options.onStderr?.(line); }
    });
    this.done = new Promise((resolve) => {
      let ended = false;
      const end = (why: string) => { if (ended) return; ended = true; this.fail(new AcpError(why)); resolve(); };
      child.on("error", (error) => { options.trace?.("process", `couldn't start: ${error.message}`); end(t("The program couldn't be started.")); });
      // "close" waits for the program's output to close too. A process it started that outlives it can hold that
      // open for ever (Windows), so its own exit is enough a moment later.
      child.on("exit", (code, signal) => {
        options.trace?.("process", `exited, code ${code ?? "none"}${signal ? `, ${signal}` : ""}`);
        setTimeout(() => end(t("The program stopped.")), 3_000).unref();
      });
      child.on("close", () => { options.trace?.("process", "output closed"); end(t("The program stopped.")); });
    });
  }

  static start(file: string, args: string[], options: { cwd: string; env: NodeJS.ProcessEnv } & AgentOptions): AcpAgent {
    // Throws when the program can't be started at all (a Windows shim C-LINK can't read).
    return new AcpAgent(startProgram(file, args, { cwd: options.cwd, env: options.env, stdio: ["pipe", "pipe", "pipe"] }), options);
  }

  initialize(protocolVersion = 1): Promise<Json> {
    return this.request("initialize", { protocolVersion, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false }, clientInfo: { name: "clink", title: "C-LINK", version: "1" } }) as Promise<Json>;
  }

  request(method: string, params: unknown): Promise<unknown> {
    if (this.exited) return Promise.reject(new AcpError(t("The program isn't running.")));
    const id = this.next++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { method, resolve, reject });
      this.write({ jsonrpc: "2.0", id, method, params });
    });
  }

  notify(method: string, params: unknown): void {
    if (!this.exited) this.write({ jsonrpc: "2.0", method, params });
  }

  /**
   * Stops the program. On Windows that is its whole process tree: an agent there may run its work in processes of
   * its own, which outlive their parent (holding its files and memory) when only the parent is ended.
   */
  close(): void {
    if (this.child.exitCode !== null || this.child.killed || this.closing) return;
    this.closing = true;
    if (process.platform === "win32" && this.child.pid) {
      // The tree is followed from the parent down, so the parent goes last: ended first, its children are orphaned
      // and taskkill no longer finds them.
      const pid = this.child.pid;
      this.options.trace?.("process", `ending process tree ${pid}`);
      const last = () => { if (this.child.exitCode === null) this.child.kill(); };
      try {
        const killer = spawn("taskkill.exe", ["/pid", String(pid), "/T", "/F"], { windowsHide: true, stdio: "ignore", env: minimalEnv() });
        const fallback = setTimeout(last, 5_000);
        killer.on("exit", (code) => { clearTimeout(fallback); this.options.trace?.("process", `taskkill finished, code ${code}`); last(); });
        killer.on("error", () => { clearTimeout(fallback); last(); });
      } catch {
        last();
      }
      return;
    }
    this.child.kill();
    const hardKill = setTimeout(() => {
      if (this.child.exitCode === null && this.child.signalCode === null) {
        try { this.child.kill("SIGKILL"); } catch { /* already gone */ }
      }
    }, 3_000);
    hardKill.unref();
    this.child.once("exit", () => clearTimeout(hardKill));
  }

  /** Still running and not being stopped: one kept between answers can take another. */
  get alive(): boolean {
    return !this.exited && !this.closing && !this.child.killed && this.child.exitCode === null;
  }

  /** The requests still waiting for an answer, for a trace. */
  get waiting(): string[] {
    return [...this.pending.entries()].map(([id, p]) => `${p.method} #${id}`);
  }

  /** The program's process id. */
  get pid(): number | undefined {
    return this.child.pid;
  }

  /** How the program ended, for an error report: stopped by C-LINK or on its own. Null while it runs. */
  get ending(): string | null {
    if (this.child.killed || (this.closing && this.child.exitCode !== null)) return "was stopped by C-LINK";
    if (this.child.exitCode !== null) return `exited on its own with code ${this.child.exitCode}`;
    if (this.child.signalCode) return `was ended by ${this.child.signalCode}`;
    return null;
  }

  private write(message: Json): void {
    this.options.trace?.("sent", JSON.stringify(message));
    try { this.child.stdin!.write(`${JSON.stringify(message)}\n`); } catch { /* exiting */ }
  }

  private read(text: string): void {
    this.buffer += text;
    const lines = this.buffer.split("\n");
    this.buffer = lines.pop() ?? "";
    for (const line of lines) {
      if (!line.trim()) continue;
      this.options.trace?.("received", line);
      let m: { id?: number | string; method?: string; params?: Json; result?: unknown; error?: { message?: string; code?: number; data?: unknown } };
      try { m = JSON.parse(line); } catch { continue; }
      if (m.method && m.id !== undefined) this.answer(m.id, m.method, m.params ?? {});
      else if (m.method === "session/update") this.onUpdate((m.params?.update ?? {}) as Json);
      else if (typeof m.id === "number" && this.pending.has(m.id)) {
        const p = this.pending.get(m.id)!;
        this.pending.delete(m.id);
        if (m.error) p.reject(new AcpError(String(m.error.message ?? "The agent refused."), m.error.code, m.error.data));
        else p.resolve(m.result);
      }
    }
  }

  /** Requests from the agent: permission is the caller's to give; nothing else is offered. */
  private answer(id: number | string, method: string, params: Json): void {
    if (method === "session/request_permission") {
      this.write({ jsonrpc: "2.0", id, result: this.options.onPermission?.(params) ?? { outcome: { outcome: "cancelled" } } });
      return;
    }
    this.write({ jsonrpc: "2.0", id, error: { code: -32601, message: `C-LINK doesn't offer ${method}.` } });
  }

  private fail(error: Error): void {
    this.exited = true;
    for (const p of this.pending.values()) p.reject(error);
    this.pending.clear();
  }
}

/** The bridge as an ACP MCP server. */
export const bridgeServer = (bridge: ToolBridge): Json => ({ type: "http", name: BRIDGE_NAME, url: bridge.url, headers: [{ name: "Authorization", value: `Bearer ${bridge.token}` }] });

/** Allows a call to Coach's own tools, once; anything that could run or change something is declined. */
export function allowCoachTools(params: Json): Json {
  const call = (params.toolCall ?? {}) as { kind?: unknown; title?: unknown; _meta?: { is_mcp_tool_call?: unknown; mcp?: { server?: unknown } } };
  const allow = ((params.options ?? []) as { optionId?: unknown; kind?: unknown }[]).find((o) => o?.kind === "allow_once");
  const risky = ["execute", "edit", "delete", "move", "fetch"].includes(String(call.kind));
  const otherServer = call._meta?.mcp?.server !== undefined && call._meta.mcp.server !== BRIDGE_NAME;
  if (risky || otherServer || typeof allow?.optionId !== "string") return { outcome: { outcome: "cancelled" } };
  return { outcome: { outcome: "selected", optionId: allow.optionId } };
}

/** The question as ACP content blocks. */
export function acpPrompt(prompt: string, files: readonly CoachFile[]): Json[] {
  return [
    { type: "text", text: prompt },
    ...files.map((f): Json => f.kind === "image" ? { type: "image", mimeType: f.mime, data: f.data }
      : f.kind === "pdf" ? { type: "resource", resource: { uri: `file:///${encodeURIComponent(f.name)}`, mimeType: "application/pdf", blob: f.data } }
      : { type: "text", text: textFileBlock(f) }),
  ];
}

export interface ModelChoice { value: string; name: string }

/** The models a session offers and the one it uses, from `configOptions` (newer agents) or `models`. */
export function sessionModels(session: unknown): { models: ModelChoice[]; current?: string } {
  const s = (session ?? {}) as { configOptions?: unknown; models?: { currentModelId?: unknown; availableModels?: unknown } };
  if (Array.isArray(s.configOptions)) {
    const option = (s.configOptions as Json[]).find((o) => o?.id === "model" || o?.category === "model");
    if (option && Array.isArray(option.options)) {
      const flat = (option.options as Json[]).flatMap((e) => (Array.isArray(e?.options) ? (e.options as Json[]) : [e]));
      return {
        models: flat.filter((o) => typeof o?.value === "string" && o.value).map((o) => ({ value: o.value as string, name: typeof o.name === "string" && o.name ? o.name : (o.value as string) })),
        current: typeof option.currentValue === "string" ? option.currentValue : undefined,
      };
    }
  }
  const available = Array.isArray(s.models?.availableModels) ? (s.models.availableModels as Json[]) : [];
  return {
    models: available.filter((m) => typeof m?.modelId === "string" && m.modelId).map((m) => ({ value: m.modelId as string, name: typeof m.name === "string" && m.name ? m.name : (m.modelId as string) })),
    current: typeof s.models?.currentModelId === "string" ? s.models.currentModelId : undefined,
  };
}

/** Switches a session's model: the config option where offered, else the older call. */
export async function setModel(agent: AcpAgent, sessionId: string, model: string): Promise<void> {
  if (!model) return;
  await agent.request("session/set_config_option", { sessionId, configId: "model", value: model })
    .catch(() => agent.request("session/set_model", { sessionId, modelId: model }))
    .catch(() => { throw new CoachModelError("refused_request", t("The model {model} isn't available. Pick another on the AI page.", { model })); });
}

/** What an ACP failure means for the athlete. The agent's own words are kept when they say more than ours. */
export function acpFailure(name: string, error: unknown, log = ""): CoachModelError {
  if (error instanceof CoachModelError) return error;
  const said = error instanceof Error ? error.message.slice(0, 240) : "";
  const text = `${said} ${(error as AcpError)?.data ? JSON.stringify((error as AcpError).data) : ""} ${log}`;
  if (/quota|balance|credit|rate.?limit|usage limit|resource.?exhausted|\b429\b/i.test(text)) return new CoachModelError("rate_limited", said ? `${name}: ${said.replace(/^Internal error: /, "")}` : t("{name} has reached its usage limit for now.", { name }));
  if (/no longer supported|migrate/i.test(said)) return new CoachModelError("bad_key", `${name}: ${said}`);
  if (/unauthenticated|authentication required|not (signed|logged) in|sign.?in required|log.?in required|credential|\b401\b/i.test(text)) return new CoachModelError("bad_key", said && !/^internal error$/i.test(said) ? `${name}: ${said}` : t("{name} isn't signed in. Sign in on the AI page.", { name }));
  return new CoachModelError("overloaded", said ? t("{name} couldn't answer: {reason}", { name, reason: said }) : t("{name} couldn't answer.", { name }));
}

const IDLE_MS = 3 * 60_000;
/** How long a kept agent has to stop an answer after Stop before it is ended (T3 Code allows 15 s too). */
const CANCEL_MS = 15_000;
/** An agent is stopped after this many calls made once Coach's rounds are used up: they are refused, and one that keeps trying would never go quiet. */
export const MAX_REFUSED_CALLS = 12;
/** An agent is stopped past this many calls in all, whatever they are: Coach's 24 rounds with several calls each fit well inside. */
export const MAX_TOOL_CALLS = 120;

/**
 * One answer from an ACP agent already started: a session with Coach's tools, the model set, one prompt. The
 * session's `extra` params (Antigravity's `_meta`) and a hook after it starts (OpenCode picks its agent) are the
 * agent's own.
 */
export async function acpAnswer(agent: AcpAgent, ask: AgentAsk, options: {
  name: string; cwd: string; model: string; protocolVersion?: number; extra?: Json;
  /** False when the agent's own configuration declares the bridge (OpenCode). */
  bridgeInSession?: boolean;
  started?: (session: Json, sessionId: string) => Promise<void>;
  /** The agent's log, for saying why it failed. */
  log?: () => string;
  /** The bridge as the session's MCP server, when not over HTTP (Antigravity's stdio relay). */
  server?: (bridge: ToolBridge) => Promise<Json>;
  /** The agent was initialized already (one kept running between answers). */
  ready?: boolean;
  /** Leaves the agent running after the answer, for the next one. Stop cancels the answer and keeps it too. */
  keep?: boolean;
  /** How far the answer got, for the error report: initialized, session asked for, session, prompt, tool. */
  step?: (what: "initialized" | "requested" | "session" | "prompt" | "tool") => void;
}): Promise<AgentDone> {
  let text = "", idle: NodeJS.Timeout | undefined, sessionId = "", toolCalls = 0, refusedCalls = 0, cancelling: NodeJS.Timeout | undefined;
  const tooMany = () => toolCalls > MAX_TOOL_CALLS || refusedCalls > MAX_REFUSED_CALLS;
  const awake = () => { clearTimeout(idle); idle = setTimeout(() => agent.close(), IDLE_MS); };
  const stop = () => {
    if (!options.keep) { agent.close(); return; }
    // Like coding apps: a kept agent is asked to stop this answer and stays for the next one (a new start costs a
    // minute on a small Windows PC). Only one that doesn't stop in time is ended.
    if (sessionId) agent.notify("session/cancel", { sessionId });
    cancelling ??= setTimeout(() => agent.close(), CANCEL_MS);
  };
  if (ask.signal.aborted) {
    if (!options.keep) agent.close();
    throw new CoachModelError("unreachable", t("Stopped."));
  }
  ask.signal.addEventListener("abort", stop, { once: true });
  agent.onUpdate = (u) => {
    if (!tooMany()) awake();
    if (u.sessionUpdate === "tool_call") {
      options.step?.("tool");
      toolCalls++;
      if (ask.refusing?.()) refusedCalls++;
      if (tooMany() && sessionId) {
        agent.notify("session/cancel", { sessionId });
        cancelling ??= setTimeout(() => agent.close(), CANCEL_MS);
      }
    }
    const content = u.content as { type?: string; text?: unknown } | undefined;
    if (u.sessionUpdate === "agent_thought_chunk" && content?.type === "text" && content.text) ask.onThinking?.();
    if (u.sessionUpdate === "agent_message_chunk" && content?.type === "text" && typeof content.text === "string" && content.text) {
      text += content.text;
      ask.onText(content.text);
    }
  };
  awake();
  try {
    if (!options.ready) await agent.initialize(options.protocolVersion ?? 1);
    options.step?.("initialized");
    const servers = options.bridgeInSession === false ? [] : [options.server ? await options.server(ask.bridge) : bridgeServer(ask.bridge)];
    options.step?.("requested");
    const session = (await agent.request("session/new", { cwd: options.cwd, mcpServers: servers, ...options.extra })) as Json;
    sessionId = typeof session?.sessionId === "string" ? session.sessionId : "";
    if (!sessionId) throw new AcpError(t("{name} didn't start a session.", { name: options.name }));
    options.step?.("session");
    await options.started?.(session, sessionId);
    // Stopped while the session was opening: nothing to cancel, nothing to ask.
    if (ask.signal.aborted) throw new CoachModelError("unreachable", t("Stopped."));
    await setModel(agent, sessionId, options.model);
    options.step?.("prompt");
    const result = (await agent.request("session/prompt", { sessionId, prompt: acpPrompt(ask.prompt, ask.files) })) as { stopReason?: string; usage?: { inputTokens?: number; outputTokens?: number; thoughtTokens?: number } } | null;
    if (ask.signal.aborted) throw new CoachModelError("unreachable", t("Stopped."));
    if (!text.trim() && result?.stopReason === "refusal") throw new CoachModelError("refused_request", `${options.name} declined to answer.`);
    if (!text.trim() && tooMany()) throw new CoachModelError("overloaded", t("{name} kept looking things up without answering. Ask again, more narrowly.", { name: options.name }));
    // Token use, where the agent reports it.
    const usage = result?.usage ?? {};
    return { text, inputTokens: usage.inputTokens ?? 0, outputTokens: (usage.outputTokens ?? 0) + (usage.thoughtTokens ?? 0) };
  } catch (error) {
    if (ask.signal.aborted) throw new CoachModelError("unreachable", t("Stopped."));
    throw acpFailure(options.name, error, options.log?.() ?? "");
  } finally {
    clearTimeout(idle);
    clearTimeout(cancelling);
    ask.signal.removeEventListener("abort", stop);
    agent.onUpdate = () => {};
    if (!options.keep) agent.close();
  }
}
