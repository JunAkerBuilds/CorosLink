import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { ToolDef } from "@/lib/coach/tools";
import { agentEnv, failureReport, loginMessage, sessionExtra } from "./antigravity";
import { BRIDGE_NAME, bridgeStdioServer, openBridge, type ToolBridge } from "./bridge";

describe("Antigravity", () => {
  it("keeps ambient Google settings from the agent, whatever their case", () => {
    const env = agentEnv({ home: "/h", harness: "/r/harness", temp: "/t" }, { PATH: "/bin", GEMINI_API_KEY: "k", google_api_key: "k", Browser: "x", HOME: "/u" }, "darwin");
    expect(env).toMatchObject({ PATH: "/bin", HOME: "/u", GEMINI_HOME: "/h", ANTIGRAVITY_HARNESS_PATH: "/r/harness", AGY_ACP_FORCE_FILE_STORAGE: "1", BROWSER: "true", TMPDIR: "/t" });
    expect(Object.keys(env).filter((k) => /api_key|^browser$/i.test(k) && k !== "BROWSER")).toEqual([]);
  });

  it("never lets the agent open a browser on Windows", () => {
    const env = agentEnv({ home: "h", harness: "r", temp: "C:\\t" }, {}, "win32", "C:\\Program Files\\C-LINK\\C-LINK.exe");
    expect(env).toMatchObject({ ELECTRON_RUN_AS_NODE: "1", BROWSER: "'C:/Program Files/C-LINK/C-LINK.exe' -e 0 %s", TEMP: "C:\\t", TMP: "C:\\t" });
  });

  it("starts sessions with no built-in tools and Coach's tools declared up front", () => {
    expect(sessionExtra("")).toEqual({ _meta: { antigravity: { enabledTools: [], eagerMcpServers: [BRIDGE_NAME] } } });
    expect(sessionExtra("Be brief.")._meta.antigravity).toMatchObject({ systemPrompt: { append: "Be brief." } });
  });

  it("says which sign-in step it's on, and the agent's last words once a step is slow", () => {
    const at = 1_000_000;
    expect(loginMessage({ phase: "downloading", since: at, pct: 40 }, at)).toBe("Downloading Antigravity… 40%");
    expect(loginMessage({ phase: "starting", since: at, pct: 0, lastLine: "loading" }, at + 1000)).toBe("Starting Antigravity…");
    expect(loginMessage({ phase: "starting", since: at, pct: 0, lastLine: "loading" }, at + 30_000)).toContain("“loading”");
    expect(loginMessage({ phase: "signing-in", since: at, pct: 0, url: "https://accounts.google.com/x" }, at)).toContain("Open it again");
    expect(loginMessage({ phase: "checking-plan", since: at, pct: 0 }, at + 30_000)).toContain("still checking");
  });

  it("reports a failure with the steps reached and the last lines", () => {
    expect(failureReport("sign-in", "No plan.", ["starting 0.2 s", "signing-in 3.0 s"], ["a", "b"])).toBe("Antigravity sign-in: No plan. — reached starting 0.2 s, signing-in 3.0 s — last lines: a | b");
  });
});

describe("The stdio tool relay", () => {
  let bridge: ToolBridge | null = null, folder = "";
  afterEach(async () => { bridge?.close(); if (folder) await rm(folder, { recursive: true, force: true }); });

  // Antigravity on Windows never finishes reaching the HTTP bridge itself, so its tools go through this relay.
  it("carries the MCP handshake and tool calls to the bridge", async () => {
    const tools: ToolDef[] = [{ name: "get_weather", description: "Weather", input_schema: { type: "object", properties: {} } } as ToolDef];
    bridge = await openBridge(tools, async (name) => ({ text: `called ${name}` }));
    folder = await mkdtemp(path.join(tmpdir(), "clink-relay-"));
    const server = await bridgeStdioServer(bridge, folder) as { command: string; args: string[]; env: { name: string; value: string }[] };
    expect(server.args.join(" ")).not.toContain(bridge.token);
    const child = spawn(server.command, server.args, { env: { ...process.env, ...Object.fromEntries(server.env.map((e) => [e.name, e.value])) }, stdio: ["pipe", "pipe", "inherit"] });
    let out = "";
    const replies = new Promise<string[]>((resolve) => child.stdout.on("data", (d: Buffer) => {
      out += d.toString();
      const lines = out.split("\n").filter(Boolean);
      if (lines.length >= 3) resolve(lines);
    }));
    const send = (m: object) => child.stdin.write(`${JSON.stringify(m)}\n`);
    send({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } });
    send({ jsonrpc: "2.0", method: "notifications/initialized" });
    send({ jsonrpc: "2.0", id: 2, method: "tools/list" });
    send({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "get_weather", arguments: {} } });
    const got = (await replies).map((l) => JSON.parse(l) as { id: number; result: Record<string, unknown> });
    child.stdin.end();
    const byId = Object.fromEntries(got.map((r) => [r.id, r.result]));
    expect(byId[1]).toMatchObject({ capabilities: { tools: {} } });
    expect(byId[2]).toMatchObject({ tools: [{ name: "get_weather" }] });
    expect(byId[3]).toMatchObject({ content: [{ type: "text", text: "called get_weather" }] });
  });
});
