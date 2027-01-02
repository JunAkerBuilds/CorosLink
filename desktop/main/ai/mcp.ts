// The athlete's own MCP servers, as tools for Coach. A server is started (stdio) or reached (Streamable HTTP) the
// first time it is needed, its tools are listed, and Coach is offered only the ones the athlete turned on, named
// "<server>__<tool>" (mcpNames.ts). Calls are forwarded with a time limit and come back as text, cut when very long.
// It answers the settings page at /api/desktop/mcp/*; nothing secret goes back to the page.
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { auth, UnauthorizedError } from "@modelcontextprotocol/sdk/client/auth.js";
import { getDefaultEnvironment, StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import { ToolListChangedNotificationSchema, type Tool } from "@modelcontextprotocol/sdk/types.js";
import type { ExtraTools } from "@/lib/coach/loop";
import type { ToolDef, ToolResult } from "@/lib/coach/tools";
import { findProgram, searchPath } from "./cli";
import { corosRegion } from "./corosMcp";
import { corosToolReads, corosToolsChange, type CorosNews } from "./corosTools";
import { toolName } from "./mcpNames";
import { openCallback, registrationRefused, sharingRefreshes, VaultOAuth } from "./mcpOAuth";
import { checkInput, McpInputError, type McpServerConfig, type McpStore } from "./mcpStore";
import { t } from "@/lib/i18n";

export const CONNECT_MS = 20_000;
export const CALL_MS = 60_000;
const CALL_MAX_MS = 180_000;
/** How long an answer waits for a server that is still starting before going on without it. */
const OFFER_WAIT_MS = 8_000;
export const MAX_RESULT = 24_000;
/** The app's own services read whole answers (a week of COROS sleep is a few KB); the cap only guards memory. */
const MAX_SERVICE_RESULT = 1_000_000;
const MAX_TOOLS = 128;
const MAX_DESCRIPTION = 1_000;
const STDERR_TAIL = 2_000;

export type McpState = "off" | "idle" | "connecting" | "connected" | "error" | "signin";

export interface McpToolView { name: string; description: string; on: boolean; as: string; /** COROS's own server only: it isn't known to only read. */ writes?: boolean }
export interface McpServerView {
  id: string; name: string; enabled: boolean; transport: McpServerConfig["transport"]; auth: McpServerConfig["auth"];
  /** The command line or the URL, without anything secret. */
  target: string;
  envNames: string[]; headerNames: string[];
  state: McpState; error?: string;
  signedIn: boolean;
  tools: McpToolView[];
  /** Tools COROS added that the athlete hasn't been told about, and the ones of them on for Coach. */
  news?: CorosNews;
}

/** One of COROS's own servers, by its address and never its name. */
const isCoros = (server: McpServerConfig): boolean => server.transport === "http" && corosRegion(server.url) !== null;

interface Live { client: Client; transport: Transport; tools: Tool[]; stderr: () => string }
interface Conn { live?: Live; pending?: Promise<Live>; connecting?: Transport; state: McpState; error?: string }

export interface McpHooks {
  /** Opens a URL in the athlete's browser (OAuth sign-in). */
  openExternal(url: string): void;
  /** Starts a stdio server; tests swap it. */
  stdio?(server: McpServerConfig, env: Record<string, string>): Transport;
  log?(line: string): void;
}

const reply = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

function withTimeout<T>(work: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: NodeJS.Timeout;
  return Promise.race([work, new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(message)), ms); })]).finally(() => clearTimeout(timer));
}

/** A tool's input schema as every provider takes it: an object with properties, without the $schema line. */
export function schemaOf(tool: Pick<Tool, "inputSchema">): ToolDef["input_schema"] {
  const raw = (tool.inputSchema ?? {}) as Record<string, unknown>;
  const { $schema: _drop, ...rest } = raw;
  void _drop;
  return { ...rest, type: "object", properties: typeof rest.properties === "object" && rest.properties ? rest.properties as Record<string, unknown> : {} } as ToolDef["input_schema"];
}

/** A tool's answer as text for the model. Pictures and sound aren't passed on; a very long answer is cut. */
export function resultText(result: { content?: unknown; structuredContent?: unknown; isError?: boolean }, max = MAX_RESULT): string {
  const parts: string[] = [];
  for (const c of Array.isArray(result.content) ? result.content as Record<string, unknown>[] : []) {
    if (c.type === "text" && typeof c.text === "string") parts.push(c.text);
    else if (c.type === "image") parts.push(`[an image (${String(c.mimeType ?? "image")}) that can't be shown here]`);
    else if (c.type === "audio") parts.push("[audio that can't be played here]");
    else if (c.type === "resource") {
      const r = (c.resource ?? {}) as Record<string, unknown>;
      parts.push(typeof r.text === "string" ? r.text : `[a file: ${String(r.uri ?? "")}]`);
    } else if (c.type === "resource_link") parts.push(`[link: ${String(c.name ?? "")} ${String(c.uri ?? "")}]`.trim());
  }
  if (!parts.length && result.structuredContent !== undefined) parts.push(JSON.stringify(result.structuredContent));
  let text = parts.join("\n\n").trim() || (result.isError ? "The tool failed and said nothing." : "The tool answered with nothing.");
  if (text.length > max) text = `${text.slice(0, max)}\n… (cut: ${text.length - max} more characters)`;
  return text;
}

/**
 * Whether a call failed because the connection is gone, so one fresh connection is worth a try: the program quit,
 * the socket dropped, or the server forgot its MCP session (after it restarted, or the session ran out while idle)
 * and answers 404 as the spec has it, or 400 "no valid session" as some servers do. The SDK keeps sending the dead
 * session's id, so without a new connection every call fails until C-LINK restarts.
 */
export function connectionGone(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  const code = (error as { code?: unknown } | null)?.code;
  return /closed|not connected|EPIPE|ECONNRESET/i.test(message) || code === 404 || (code === 400 && /session/i.test(message));
}

/** Why connecting failed, in words for the settings page. */
function why(error: unknown, server: McpServerConfig, stderr: string): string {
  if (registrationRefused(error)) return t("{server} doesn't accept C-LINK yet, so it can't be connected.", { server: server.name });
  const code = (error as { code?: unknown })?.code;
  if (code === "ENOENT" || code === "ENOTDIR" || /\b(ENOENT|ENOTDIR)\b/.test(String((error as Error)?.message))) return server.command ? t("Couldn't find {command}.", { command: server.command }) : t("Couldn't find the command.");
  let message = error instanceof Error ? error.message : String(error);
  if (/fetch failed|ECONNREFUSED|ENOTFOUND/i.test(message)) message = t("Couldn't reach the server.");
  const last = stderr.trim().split("\n").filter(Boolean).at(-1);
  return `${message.slice(0, 240)}${last && !message.includes(last) ? ` · ${last.slice(0, 200)}` : ""}`;
}

export class McpHub {
  private readonly conns = new Map<string, Conn>();
  /** Coach's name for each offered tool → its server and the server's own name for it. */
  private routes = new Map<string, { id: string; tool: string }>();

  constructor(private readonly store: McpStore, private readonly hooks: McpHooks) {}

  private conn(id: string): Conn {
    let c = this.conns.get(id);
    if (!c) { c = { state: "idle" }; this.conns.set(id, c); }
    return c;
  }

  private async transportFor(server: McpServerConfig): Promise<{ transport: Transport; stderr: () => string; oauth?: VaultOAuth }> {
    const secrets = await this.store.secrets(server.id);
    if (server.transport === "stdio") {
      // A plain environment (not the app's own, which may hold keys), the usual program folders on PATH, and the
      // athlete's own values for this server.
      const env: Record<string, string> = { ...getDefaultEnvironment(), PATH: searchPath().join(path.delimiter), ...secrets.env };
      if (this.hooks.stdio) return { transport: this.hooks.stdio(server, env), stderr: () => "" };
      // A path (either slash, or a drive letter on Windows) is used as given; a bare name is looked up.
      const command = /[\\/]/.test(server.command!) ? server.command! : findProgram(server.command!);
      if (!command) throw Object.assign(new Error(t("Couldn't find {command}.", { command: server.command ?? "" })), { code: "ENOENT" });
      const transport = new StdioClientTransport({ command, args: server.args ?? [], env, cwd: os.homedir(), stderr: "pipe" });
      let tail = "";
      transport.stderr?.on("data", (d: Buffer) => { tail = (tail + d.toString()).slice(-STDERR_TAIL); });
      return { transport, stderr: () => tail };
    }
    const headers: Record<string, string> = { ...secrets.headers };
    if (server.auth === "bearer" && secrets.bearer) headers.Authorization = `Bearer ${secrets.bearer}`;
    const oauth = server.auth === "oauth" ? new VaultOAuth(this.store, server.id, secrets.oauth?.redirect ?? "http://127.0.0.1/callback", undefined, server.scope) : undefined;
    const transport = new StreamableHTTPClientTransport(new URL(server.url!), { requestInit: { headers }, authProvider: oauth, ...(oauth ? { fetch: sharingRefreshes() } : {}) });
    return { transport, stderr: () => "", oauth };
  }

  /** The server's live connection, made if there is none. Throws with words for the athlete. */
  connect(id: string): Promise<Live> {
    const c = this.conn(id);
    if (c.live) return Promise.resolve(c.live);
    if (c.pending) return c.pending;
    const server = this.store.get(id);
    if (!server) return Promise.reject(new Error(t("There's no such server.")));
    if (!server.enabled) return Promise.reject(new Error(t("{name} is off.", { name: server.name })));
    c.state = "connecting";
    c.error = undefined;
    const attempt = (async (): Promise<Live> => {
      const { transport, stderr, oauth } = await this.transportFor(server).catch((error: unknown) => { throw new Error(why(error, server, "")); });
      c.connecting = transport;
      const client = new Client({ name: "C-LINK Coach", version: "1" });
      try {
        await withTimeout(client.connect(transport, { timeout: CONNECT_MS }), CONNECT_MS, t("No answer in {seconds} s.", { seconds: CONNECT_MS / 1000 }));
        const { tools, whole } = await withTimeout(this.listTools(client), CONNECT_MS, t("No answer in {seconds} s.", { seconds: CONNECT_MS / 1000 }));
        const live: Live = { client, transport, tools, stderr };
        client.setNotificationHandler(ToolListChangedNotificationSchema, async () => {
          const next = await this.listTools(client).catch(() => null);
          if (!next) return;
          live.tools = next.tools;
          this.remember(id, next.tools, next.whole);
        });
        client.onclose = () => {
          // Gone (the program quit, the server dropped us): the next use connects again.
          const entry = this.conns.get(id);
          if (entry && entry.live === live) { entry.live = undefined; entry.state = "idle"; }
        };
        this.remember(id, tools, whole);
        return live;
      } catch (error) {
        await client.close().catch(() => {});
        const signin = oauth?.needsSignIn || error instanceof UnauthorizedError || (server.auth === "oauth" && /401|unauthori[sz]ed/i.test(String((error as Error)?.message)));
        throw Object.assign(new Error(signin ? t("Sign in to use it.") : why(error, server, stderr())), { signin });
      } finally {
        if (c.connecting === transport) c.connecting = undefined;
      }
    })();
    c.pending = attempt;
    attempt.then((live) => { c.live = live; c.state = "connected"; }, (error: Error & { signin?: boolean }) => {
      c.state = error.signin ? "signin" : "error";
      c.error = error.message;
      this.hooks.log?.(`MCP ${server.name}: ${error.message}`);
    }).finally(() => { c.pending = undefined; });
    return attempt;
  }

  /**
   * A call that found the server wants a sign-in again (its tokens were refused and couldn't be refreshed): the
   * connection goes, settings says "Sign in", and the log says so. False for any other failure.
   */
  private async signInLost(id: string, error: unknown): Promise<boolean> {
    const server = this.store.get(id);
    if (!server || server.auth !== "oauth") return false;
    // Only the connection's own refusal (HTTP 401): a tool's error that merely mentions 401 or "unauthorized" (its own
    // upstream refused something) leaves the sign-in alone.
    if (!(error instanceof UnauthorizedError) && (error as { code?: unknown } | null)?.code !== 401) return false;
    await this.disconnect(id);
    const c = this.conn(id);
    c.state = "signin";
    c.error = t("Sign in to use it.");
    this.hooks.log?.(`MCP ${server.name}: ${c.error}`);
    return true;
  }

  /** The server's tools; `whole` is false when it has more than were read, or said the same page twice. */
  private async listTools(client: Client): Promise<{ tools: Tool[]; whole: boolean }> {
    const tools: Tool[] = [];
    let whole = false;
    const seen = new Set<string>();
    let cursor: string | undefined;
    for (let page = 0; page < 20; page++) {
      const answer = await client.listTools(cursor ? { cursor } : undefined, { timeout: CONNECT_MS });
      for (const t of answer.tools) if (!tools.some((x) => x.name === t.name)) tools.push(t);
      whole = !answer.nextCursor && tools.length <= MAX_TOOLS;
      if (!answer.nextCursor || seen.has(answer.nextCursor) || tools.length >= MAX_TOOLS) break;
      seen.add(answer.nextCursor);
      cursor = answer.nextCursor;
    }
    return { tools: tools.slice(0, MAX_TOOLS), whole };
  }

  private remember(id: string, tools: readonly Tool[], whole: boolean): void {
    const server = this.store.get(id);
    if (!server) return;
    const coros = isCoros(server);
    // COROS's new tools can come on by themselves, so a list that is cut short or empty isn't taken as a change.
    if (coros && (!whole || !tools.length)) return;
    const known = tools.map((t) => ({ name: t.name, description: (t.description ?? t.title ?? "").slice(0, MAX_DESCRIPTION) }));
    if (coros) {
      const change = { known, ...corosToolsChange(server, known.map((k) => k.name)) };
      const { on, leftOff, corosChecked, news } = server;
      if (JSON.stringify(change) !== JSON.stringify({ known: server.known, on, leftOff, corosChecked, news })) this.store.update(id, change);
      return;
    }
    // A tool the server no longer has is turned off, so a new one with its name doesn't come on by itself.
    const on = server.on.filter((n) => known.some((k) => k.name === n));
    if (JSON.stringify(known) !== JSON.stringify(server.known) || on.length !== server.on.length) this.store.update(id, { known, on });
  }

  async disconnect(id: string): Promise<void> {
    const c = this.conns.get(id);
    if (!c) return;
    const live = c.live ?? (c.pending ? await c.pending.catch(() => undefined) : undefined);
    c.live = undefined;
    c.state = "idle";
    c.error = undefined;
    await live?.client.close().catch(() => {});
  }

  /** The last step of quitting, which can't wait: any server program still running is told to stop. */
  stopNow(): void {
    for (const c of this.conns.values()) {
      for (const tr of [c.live?.transport, c.connecting]) {
        const pid = tr instanceof StdioClientTransport ? tr.pid : null;
        if (pid) { try { process.kill(pid, "SIGTERM"); } catch { /* already gone */ } }
      }
    }
  }

  /** On quit: every server closed, every program stopped. */
  async closeAll(): Promise<void> {
    await Promise.all([...this.conns.keys()].map((id) => this.disconnect(id)));
  }

  async view(server: McpServerConfig): Promise<McpServerView> {
    const c = this.conn(server.id);
    const secrets = server.auth === "oauth" ? await this.store.secrets(server.id) : {};
    const target = server.transport === "stdio" ? [server.command, ...(server.args ?? [])].join(" ") : server.url ?? "";
    return {
      id: server.id, name: server.name, enabled: server.enabled, transport: server.transport, auth: server.auth, target,
      envNames: server.envNames, headerNames: server.headerNames,
      state: server.enabled ? c.state : "off", ...(c.error && server.enabled ? { error: c.error } : {}),
      signedIn: !!secrets.oauth?.tokens,
      tools: server.known.map((t) => ({ name: t.name, description: t.description, on: server.on.includes(t.name), as: toolName(server.slug, t.name), ...(isCoros(server) && !corosToolReads(t.name) ? { writes: true } : {}) })),
      ...(server.news ? { news: { added: server.news.added, on: server.news.on.filter((n) => server.on.includes(n)) } } : {}),
    };
  }

  async status(): Promise<{ servers: McpServerView[] }> {
    return { servers: await Promise.all(this.store.list().map((s) => this.view(s))) };
  }

  /** Coach's extra tools for one answer: the ones turned on, from servers that answer in time. Null when there are none. */
  async coachTools(): Promise<ExtraTools | null> {
    const wanted = this.store.list().filter((s) => s.enabled && s.on.length);
    if (!wanted.length) return null;
    const defs: ToolDef[] = [], words: Record<string, string> = {};
    const routes = new Map<string, { id: string; tool: string }>();
    await Promise.all(wanted.map(async (server) => {
      const live = await withTimeout(this.connect(server.id), OFFER_WAIT_MS, "slow").catch(() => null);
      if (!live) return;
      for (const tool of live.tools) {
        if (!server.on.includes(tool.name)) continue;
        const name = toolName(server.slug, tool.name);
        if (routes.has(name)) continue;
        routes.set(name, { id: server.id, tool: tool.name });
        const about = (tool.description ?? tool.title ?? "").slice(0, MAX_DESCRIPTION);
        defs.push({ name, description: `From ${server.name}, an MCP server the athlete added.${about ? ` ${about}` : ""}`, input_schema: schemaOf(tool) });
        words[name] = t("Asking {server}", { server: server.name });
      }
    }));
    if (!defs.length) return null;
    for (const [k, v] of routes) this.routes.set(k, v);
    return { defs, words, run: (name, input, signal) => this.call(name, input, signal) };
  }

  /** Runs one of Coach's calls on its server. Never throws. */
  async call(name: string, input: unknown, signal?: AbortSignal): Promise<ToolResult> {
    const route = this.routes.get(name);
    const server = route && this.store.get(route.id);
    if (!route || !server) return { text: `Error: there is no tool called ${name}.`, isError: true };
    if (!server.enabled || !server.on.includes(route.tool)) return { text: `Error: the athlete turned ${name} off.`, isError: true };
    const source = { title: server.name, detail: route.tool, href: "/coach/settings?section=mcp" };
    const args = typeof input === "object" && input !== null && !Array.isArray(input) ? input as Record<string, unknown> : {};
    for (let attempt = 0; attempt < 2; attempt++) {
      if (signal?.aborted) return { text: "Error: cancelled.", isError: true, source };
      try {
        const connecting = this.connect(server.id);
        const live = signal
          ? await new Promise<Live>((resolve, reject) => {
            const onAbort = () => reject(new Error("cancelled"));
            signal.addEventListener("abort", onAbort, { once: true });
            connecting.then(
              (v) => { signal.removeEventListener("abort", onAbort); resolve(v); },
              (e) => { signal.removeEventListener("abort", onAbort); reject(e); },
            );
          })
          : await connecting;
        const result = await live.client.callTool({ name: route.tool, arguments: args }, undefined, { timeout: CALL_MS, resetTimeoutOnProgress: true, maxTotalTimeout: CALL_MAX_MS, signal });
        const text = resultText(result as { content?: unknown; structuredContent?: unknown; isError?: boolean });
        return result.isError ? { text: `Error: ${text}`, isError: true, source } : { text, source };
      } catch (error) {
        if (signal?.aborted) return { text: "Error: cancelled.", isError: true, source };
        const message = error instanceof Error ? error.message : String(error);
        // The connection dropped under us: once more on a fresh one.
        if (attempt === 0 && connectionGone(error)) { await this.disconnect(server.id); continue; }
        if (await this.signInLost(server.id, error)) return { text: `Error: ${server.name} wants the athlete to sign in again (Coach settings → Tools) before ${route.tool} can run.`, isError: true, source };
        return { text: `Error: ${server.name} couldn't run ${route.tool}: ${message.slice(0, 300)}`, isError: true, source };
      }
    }
    return { text: `Error: ${server.name} couldn't run ${route.tool}.`, isError: true, source };
  }

  /** One server's tools with their input schemas, for the app's own services. Connects if needed; never opens a sign-in. */
  async serverTools(id: string): Promise<readonly Tool[]> {
    return (await this.connect(id)).tools;
  }

  /**
   * Runs one tool of one server for the app's own services (not Coach, so the athlete's on/off list for Coach doesn't
   * apply). Throws with words when the server can't be reached; `signin` is set on the error when it wants a sign-in.
   */
  async callServerTool(id: string, tool: string, args: Record<string, unknown>, max = MAX_SERVICE_RESULT): Promise<{ text: string; isError: boolean }> {
    for (let attempt = 0; ; attempt++) {
      try {
        const live = await this.connect(id);
        const result = await live.client.callTool({ name: tool, arguments: args }, undefined, { timeout: CALL_MS, resetTimeoutOnProgress: true, maxTotalTimeout: CALL_MAX_MS });
        return { text: resultText(result as { content?: unknown; structuredContent?: unknown; isError?: boolean }, max), isError: result.isError === true };
      } catch (error) {
        // The connection dropped under us: once more on a fresh one.
        if (attempt === 0 && connectionGone(error)) { await this.disconnect(id); continue; }
        if (await this.signInLost(id, error)) throw Object.assign(new Error(t("Sign in to use it.")), { signin: true });
        throw error;
      }
    }
  }

  /** OAuth sign-in in the athlete's browser, then a fresh connection. */
  async signIn(id: string): Promise<void> {
    const server = this.store.get(id);
    if (!server || server.transport !== "http" || server.auth !== "oauth") throw new McpInputError(t("This server doesn't use sign-in."));
    await this.disconnect(id);
    const callback = await openCallback();
    try {
      const oauth = new VaultOAuth(this.store, id, callback.redirect, (url) => this.hooks.openExternal(url), server.scope);
      const fetchFn = sharingRefreshes();
      const first = await auth(oauth, { serverUrl: server.url!, fetchFn });
      if (first === "REDIRECT") {
        const code = await callback.code(() => oauth.sentState);
        await auth(oauth, { serverUrl: server.url!, authorizationCode: code, fetchFn });
      }
    } catch (error) {
      if (!registrationRefused(error)) throw error;
      // The server's own words stay in Error logs.
      this.hooks.log?.(`MCP ${server.name}: registration refused (${(error as Error).message.slice(0, 200)})`);
      throw new Error(why(error, server, ""));
    } finally {
      callback.close();
    }
    await this.connect(id).catch(() => {});
  }

  async signOut(id: string): Promise<void> {
    await this.disconnect(id);
    await this.store.setOAuth(id, null);
  }

  /** /api/desktop/mcp/*. */
  async answer(request: Request): Promise<Response> {
    const { pathname } = new URL(request.url);
    const action = pathname.slice("/api/desktop/mcp".length).replace(/^\//, "");
    const body = request.method === "POST" ? ((await request.json().catch(() => ({}))) as Record<string, unknown>) : {};
    const id = typeof body.id === "string" ? body.id : "";
    const server = id ? this.store.get(id) : undefined;
    try {
      if (request.method === "GET" && action === "") return reply(await this.status());
      if (request.method !== "POST") return reply({ error: "notFound" }, 404);

      if (action === "add") {
        const added = await this.store.add(checkInput(body));
        // Connects now to list its tools, unless it waits for a sign-in.
        if (added.auth !== "oauth") await this.connect(added.id).catch(() => {});
        return reply({ ...(await this.status()), added: added.id });
      }
      if (!server) return reply({ error: "invalid", message: t("There's no such server.") }, 404);

      if (action === "remove") {
        await this.disconnect(id);
        this.conns.delete(id);
        for (const [toolKey, r] of this.routes) if (r.id === id) this.routes.delete(toolKey);
        await this.store.remove(id);
        return reply(await this.status());
      }
      if (action === "enable") {
        const enabled = body.enabled === true;
        this.store.update(id, { enabled });
        if (enabled) await this.connect(id).catch(() => {}); else await this.disconnect(id);
        return reply(await this.status());
      }
      if (action === "tools") {
        // One tool ({ tool, on }) or all of them ({ all: true | false }).
        const names = server.known.map((t) => t.name);
        const on = typeof body.all === "boolean" ? (body.all ? names : [])
          : typeof body.tool === "string" && names.includes(body.tool) ? (body.on === true ? [...new Set([...server.on, body.tool])] : server.on.filter((n) => n !== body.tool))
          : null;
        if (!on) return reply({ error: "invalid", message: t("There's no such tool.") }, 400);
        this.store.update(id, { on });
        return reply(await this.status());
      }
      // The athlete has read the note about COROS's new tools.
      if (action === "seen") { this.store.update(id, { news: undefined }); return reply(await this.status()); }
      if (action === "connect") {
        await this.disconnect(id);
        await this.connect(id).catch(() => {});
        return reply(await this.status());
      }
      if (action === "signin") { await this.signIn(id); return reply(await this.status()); }
      if (action === "signout") { await this.signOut(id); return reply(await this.status()); }
    } catch (error) {
      const message = error instanceof Error ? error.message : t("That didn't work.");
      return reply({ error: error instanceof McpInputError ? "invalid" : "failed", message }, error instanceof McpInputError ? 400 : 502);
    }
    return reply({ error: "notFound" }, 404);
  }
}
