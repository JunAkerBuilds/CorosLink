// Coach's tools for an AI that runs as its own program (Claude Code, Gemini CLI, OpenCode, Antigravity): a small MCP
// server over HTTP on 127.0.0.1, for one answer only. It takes a random bearer token, offers exactly Coach's tools and
// refuses anything else. Calls are handed to `call`; nothing here reads data itself. Watchmaker's Codex engine uses it
// too, with its own name and pictures in the results.
import { randomBytes, timingSafeEqual } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import type { ToolDef } from "@/lib/coach/tools";

export const BRIDGE_NAME = "clink";
const MAX_BODY = 4 * 1024 * 1024;

export interface ToolBridge { url: string; token: string; close(): void }

/** A tool's answer: text, and pictures for agents that look at them. */
export interface BridgeResult { text: string; isError?: boolean; images?: { mime: string; data: string }[] }

type Rpc = { jsonrpc: "2.0"; id?: number | string | null; method?: string; params?: Record<string, unknown> };

async function readBody(req: IncomingMessage): Promise<string> {
  let body = "";
  for await (const chunk of req) {
    body += chunk;
    if (body.length > MAX_BODY) throw new Error("too large");
  }
  return body;
}

const same = (a: string, b: string) => {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

/**
 * Whether a request may reach a loopback tool server at all: the right token (compared in constant time), a
 * loopback Host on its port (a page that rebinds a name to 127.0.0.1 still sends its own name), and no foreign Origin.
 * 0 when it may, else the status to answer.
 */
export function admitted(headers: IncomingMessage["headers"], token: string, port: number): number {
  const auth = headers.authorization ?? "";
  if (!auth.startsWith("Bearer ") || !same(auth.slice(7), token)) return 401;
  const host = headers.host ?? "";
  if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) return 403;
  const origin = headers.origin;
  if (origin && origin !== `http://127.0.0.1:${port}` && origin !== `http://localhost:${port}`) return 403;
  return 0;
}

/**
 * `readOnly`: the tools that only read (Coach's look-ups), listed with MCP's `readOnlyHint`. An agent runs such calls
 * together instead of one after another (Claude Code does), so a batch of look-ups reaches Coach as one round.
 */
export async function openBridge(tools: readonly ToolDef[], call: (name: string, input: unknown) => Promise<BridgeResult>, serverName = "C-LINK Coach", readOnly: ReadonlySet<string> = new Set()): Promise<ToolBridge> {
  const token = randomBytes(32).toString("base64url");
  const offered = new Set(tools.map((t) => t.name));

  async function answer(rpc: Rpc): Promise<unknown> {
    switch (rpc.method) {
      case "initialize":
        return { protocolVersion: typeof rpc.params?.protocolVersion === "string" ? rpc.params.protocolVersion : "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: serverName, version: "1" } };
      case "ping":
        return {};
      case "tools/list":
        return { tools: tools.map((t) => ({ name: t.name, description: t.description, inputSchema: t.input_schema, ...(readOnly.has(t.name) ? { annotations: { readOnlyHint: true } } : {}) })) };
      case "tools/call": {
        const name = String(rpc.params?.name ?? "");
        if (!offered.has(name)) return { content: [{ type: "text", text: `Error: there is no tool called ${name}.` }], isError: true };
        const result = await call(name, rpc.params?.arguments ?? {});
        const images = (result.images ?? []).map((i) => ({ type: "image", data: i.data, mimeType: i.mime }));
        return { content: [{ type: "text", text: result.text }, ...images], isError: !!result.isError };
      }
      default:
        throw Object.assign(new Error(`Unknown method ${rpc.method}`), { code: -32601 });
    }
  }

  let port = 0;
  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const refused = admitted(req.headers, token, port);
    if (refused) { res.writeHead(refused).end(); return; }
    if (req.method !== "POST") { res.writeHead(405, { Allow: "POST" }).end(); return; }
    let parsed: Rpc | Rpc[];
    try { parsed = JSON.parse(await readBody(req)) as Rpc | Rpc[]; } catch { res.writeHead(400).end(); return; }
    const batch = Array.isArray(parsed) ? parsed : [parsed];
    const replies = await Promise.all(batch.filter((r) => r.id !== undefined && r.id !== null).map(async (r) => {
      try { return { jsonrpc: "2.0", id: r.id, result: await answer(r) }; } catch (error) {
        return { jsonrpc: "2.0", id: r.id, error: { code: (error as { code?: number }).code ?? -32603, message: error instanceof Error ? error.message : "failed" } };
      }
    }));
    // Notifications only (initialized, cancelled): accepted, nothing to say.
    if (!replies.length) { res.writeHead(202).end(); return; }
    res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(Array.isArray(parsed) ? replies : replies[0]));
  }

  const server = createServer((req, res) => { handle(req, res).catch(() => { if (!res.headersSent) res.writeHead(500).end(); }); });
  await new Promise<void>((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", () => resolve()); });
  port = (server.address() as AddressInfo).port;
  return { url: `http://127.0.0.1:${port}/mcp`, token, close: () => { server.closeAllConnections(); server.close(); } };
}

// A stdio MCP server that hands each line to the bridge over loopback HTTP from Node. It runs under Electron as Node
// and needs no packages; the token comes in through the environment, never the command line.
export const RELAY_SOURCE = String.raw`"use strict";
const url = process.env.CLINK_BRIDGE_URL;
const auth = "Bearer " + process.env.CLINK_BRIDGE_TOKEN;
const send = (m) => { try { process.stdout.write(JSON.stringify(m) + "\n"); } catch {} };
process.stdout.on("error", () => {});
process.stdin.on("error", () => {});
let queue = Promise.resolve(), ready = false, buffer = "";
const running = new Set();
const shutdown = new AbortController();
async function forward(line) {
  let message;
  try { message = JSON.parse(line); } catch { return; }
  if (shutdown.signal.aborted) return;
  try {
    const signal = AbortSignal.any ? AbortSignal.any([shutdown.signal, AbortSignal.timeout(300000)]) : shutdown.signal;
    const response = await fetch(url, { method: "POST", headers: { authorization: auth, "content-type": "application/json", accept: "application/json" }, body: line, signal });
    const text = await response.text();
    if (response.status === 202) return;
    if (!response.ok) throw new Error("HTTP " + response.status);
    if (text.trim()) send(JSON.parse(text));
  } catch (error) {
    if (shutdown.signal.aborted) return;
    if (message && message.id !== undefined && message.id !== null) send({ jsonrpc: "2.0", id: message.id, error: { code: -32603, message: String((error && error.message) || error) } });
  }
}
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  buffer += chunk;
  const lines = buffer.split("\n");
  buffer = lines.pop();
  for (const line of lines) {
    if (!line.trim()) continue;
    // The handshake runs in order; after it, tool calls run side by side.
    const run = ready ? queue.then(() => forward(line)) : (queue = queue.then(() => forward(line)));
    if (/"method"\s*:\s*"notifications\/initialized"/.test(line)) ready = true;
    running.add(run);
    run.finally(() => running.delete(run));
  }
});
const end = () => {
  if (!shutdown.signal.aborted) shutdown.abort();
  setTimeout(() => process.exit(0), 200).unref();
  Promise.allSettled([...running]).then(() => process.exit(0));
};
process.stdin.on("end", end);
process.stdin.on("close", end);
`;

/**
 * The bridge as an ACP stdio MCP server: a Node relay the agent starts and talks to over pipes, so the agent never
 * opens a loopback socket itself. Antigravity's own HTTP client stalls reaching the bridge on Windows.
 */
export async function bridgeStdioServer(bridge: ToolBridge, folder: string, node: string = process.execPath): Promise<Record<string, unknown>> {
  const relay = path.join(folder, "clink-mcp-relay.cjs");
  await writeFile(relay, RELAY_SOURCE, { mode: 0o600 });
  return {
    name: BRIDGE_NAME, command: node, args: [relay],
    env: [{ name: "ELECTRON_RUN_AS_NODE", value: "1" }, { name: "CLINK_BRIDGE_URL", value: bridge.url }, { name: "CLINK_BRIDGE_TOKEN", value: bridge.token }],
  };
}
