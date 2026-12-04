import { spawn } from "node:child_process";
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { ToolDef } from "@/lib/coach/tools";
import { AntigravityAccount, agentEnv, cliArgs, cliEnv, failureReport, loginMessage, sessionExtra, signInLink } from "./antigravity";
import { BRIDGE_NAME, bridgeStdioServer, openBridge, type ToolBridge } from "./bridge";

describe("Antigravity", () => {
  it("keeps ambient Google settings from the bundled agent, whatever their case", () => {
    const env = agentEnv({ home: "/h", harness: "/r/harness", temp: "/t", defaultModel: "gemini-3.8-flash" }, { PATH: "/bin", GEMINI_API_KEY: "k", google_api_key: "k", AGY_ACP_DEFAULT_MODEL: "other", Browser: "x", HOME: "/u" }, "darwin");
    expect(env).toMatchObject({ PATH: "/bin", HOME: "/u", GEMINI_HOME: "/h", ANTIGRAVITY_HARNESS_PATH: "/r/harness", AGY_ACP_FORCE_FILE_STORAGE: "1", AGY_ACP_DEFAULT_MODEL: "gemini-3.8-flash", BROWSER: "true", TMPDIR: "/t" });
    expect(Object.keys(env).filter((k) => /api_key|^browser$/i.test(k) && k !== "BROWSER")).toEqual([]);
  });

  it("never lets the agent open a browser on Windows", () => {
    const env = agentEnv({ home: "h", harness: "r", temp: "C:\\t" }, {}, "win32", "C:\\Program Files\\C-LINK\\C-LINK.exe");
    expect(env).toMatchObject({ ELECTRON_RUN_AS_NODE: "1", BROWSER: "'C:/Program Files/C-LINK/C-LINK.exe' -e 0 %s", TEMP: "C:\\t", TMP: "C:\\t" });
  });

  it("inherits the athlete's environment for the installed agy CLI and gates BROWSER outside sign-in", () => {
    const quiet = cliEnv({ temp: "/t" }, { PATH: "/bin", HOME: "/u", BROWSER: "firefox", ELECTRON_RUN_AS_NODE: "1" }, "darwin");
    expect(quiet).toMatchObject({ PATH: "/bin", HOME: "/u", TMPDIR: "/t", BROWSER: "true" });
    expect(quiet.ELECTRON_RUN_AS_NODE).toBeUndefined();

    const signIn = cliEnv({ temp: "/t", allowBrowser: true }, { PATH: "/bin", HOME: "/u", BROWSER: "firefox" }, "darwin");
    expect(signIn).toMatchObject({ PATH: "/bin", HOME: "/u", TMPDIR: "/t", BROWSER: "firefox" });

    const winQuiet = cliEnv({ temp: "C:\\t" }, { PATH: "C:\\bin", ELECTRON_RUN_AS_NODE: "1" }, "win32");
    expect(winQuiet).toMatchObject({ TEMP: "C:\\t", TMP: "C:\\t", BROWSER: "cmd /c exit 0" });
    expect(winQuiet.ELECTRON_RUN_AS_NODE).toBeUndefined();
  });

  it("finds Google's sign-in page however the agent words it, and nothing else", () => {
    expect(signInLink("Open the following link to authenticate the ACP server: https://accounts.google.com/o/oauth2/auth?x=1")).toBe("https://accounts.google.com/o/oauth2/auth?x=1");
    expect(signInLink("Please visit https://accounts.google.com/o/oauth2/v2/auth?client_id=a&state=b.")).toBe("https://accounts.google.com/o/oauth2/v2/auth?client_id=a&state=b");
    expect(signInLink("\u001b[1m(https://accounts.google.com/signin/oauth?as=1)\u001b[0m")).toBe("https://accounts.google.com/signin/oauth?as=1");
    expect(signInLink("refreshing at https://oauth2.googleapis.com/token")).toBeNull();
    expect(signInLink("see https://accounts.google.com/ServiceLogin")).toBeNull();
    expect(signInLink("Internal server unavailable")).toBeNull();
  });

  it("passes --disable-telemetry to agy acp only when the CLI advertises it", () => {
    expect(cliArgs("Usage: agy acp [flags]\n  --disable-telemetry  Disable telemetry\n")).toEqual(["acp", "--disable-telemetry"]);
    expect(cliArgs("Usage: agy acp [flags]\n  --sandbox  Run sandboxed\n")).toEqual(["acp"]);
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
    // A hang on Windows left only "The program stopped." in the log: how it ended, and a silent agent, are said too.
    expect(failureReport("model list", "no session in 60 s", ["started 0.0 s", "initialized 4.1 s", "requested 4.1 s"], [], { ending: "was stopped by C-LINK", heard: 0 }))
      .toBe("Antigravity model list: no session in 60 s — reached started 0.0 s, initialized 4.1 s, requested 4.1 s — the program was stopped by C-LINK — Antigravity wrote nothing");
    expect(failureReport("Coach answer", "x", [], [], { ending: "exited on its own with code 1", heard: 3 })).toBe("Antigravity Coach answer: x — the program exited on its own with code 1 — Antigravity wrote 3 lines, none kept");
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

// On a small Windows PC each bundled Antigravity start unpacks 321 MB; three at once (sign-in, model list, Coach
// answer) all timed out, and every ended run left its unpacked copy behind (1.6 GB after five tries).
describe("Antigravity runs", () => {
  const dirs: string[] = [];
  afterEach(async () => { for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true }); });
  type Inside = { exclusive<T>(run: () => Promise<T>): Promise<T>; sweep(): Promise<void>; sweeping: Promise<void>; forget(id: unknown): Promise<boolean> };

  it("runs one at a time, and a failed run doesn't block the next", async () => {
    const account = new AntigravityAccount("/nowhere", { openExternal: () => {}, locate: async () => null }) as unknown as Inside;
    const order: string[] = [];
    const run = (name: string, ms: number, fail = false) => account.exclusive(async () => {
      order.push(`${name} start`);
      await new Promise((r) => setTimeout(r, ms));
      order.push(`${name} end`);
      if (fail) throw new Error(name);
      return name;
    });
    const results = await Promise.allSettled([run("a", 20, true), run("b", 5), run("c", 1)]);
    expect(order).toEqual(["a start", "a end", "b start", "b end", "c start", "c end"]);
    expect(results.map((r) => r.status)).toEqual(["rejected", "fulfilled", "fulfilled"]);
  });

  it("clears what earlier runs left in the temp folder", async () => {
    const folder = await mkdtemp(path.join(tmpdir(), "agy-"));
    dirs.push(folder);
    const old = path.join(folder, "antigravity", "tmp", "run-1");
    await mkdir(path.join(old, "_MEI12345"), { recursive: true });
    await writeFile(path.join(old, "_MEI12345", "python.dll"), "x");
    const account = new AntigravityAccount(folder, { openExternal: () => {}, locate: async () => null }) as unknown as Inside;
    await account.sweep();
    await account.sweeping;
    expect(await readdir(path.join(folder, "antigravity", "tmp"))).toEqual([]);
  });

  // On Windows the conversation file is locked while Antigravity runs: deleting it then failed the whole sign-in
  // and model list (EBUSY). It's deleted after the agent stops, and a failure there is never the run's failure.
  it("deletes Antigravity's copy of a conversation, and never fails on it", async () => {
    const folder = await mkdtemp(path.join(tmpdir(), "agy-"));
    dirs.push(folder);
    const acp = path.join(folder, "antigravity", "home", "antigravity-acp");
    const id = "2352c644-c209-49ae-9293-27596cbb2d57";
    await mkdir(path.join(acp, "conversations"), { recursive: true });
    await mkdir(path.join(acp, "brain", id), { recursive: true });
    await writeFile(path.join(acp, "conversations", `${id}.db`), "x");
    await writeFile(path.join(acp, "conversations", "other.db"), "x");
    const account = new AntigravityAccount(folder, { openExternal: () => {}, locate: async () => null }) as unknown as Inside;
    await account.forget(id);
    expect(await readdir(path.join(acp, "conversations"))).toEqual(["other.db"]);
    expect(await readdir(path.join(acp, "brain"))).toEqual([]);
    await expect(account.forget("../escape")).resolves.toBe(true);
  });

  // With the athlete's own `agy`, its sessions are in their own history; a kept one is only stopped after 10 minutes
  // unused, so quitting C-LINK before that left every recent Coach session there.
  it("deletes at the next start the sessions a quit left in the athlete's own agy", async () => {
    if (process.platform === "win32") return;
    const folder = await mkdtemp(path.join(tmpdir(), "agy-quit-"));
    dirs.push(folder);
    const gemini = path.join(folder, "gemini", "antigravity");
    const id = "cli-1-abcdefgh";
    await mkdir(path.join(gemini, "conversations"), { recursive: true });
    await mkdir(path.join(gemini, "brain", id), { recursive: true });
    await writeFile(path.join(gemini, "conversations", `${id}.db`), "x");
    await writeFile(path.join(gemini, "conversations", "mine.db"), "x");
    const fakeAgy = path.join(folder, "agy");
    await writeFile(fakeAgy, `#!${process.execPath}
const args = process.argv.slice(2);
if (args.includes("--help")) { process.stdout.write("Usage: agy acp\\n"); process.exit(0); }
let n = 0, buf = "";
const send = (m) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...m }) + "\\n");
process.stdin.on("data", (d) => {
  buf += d; const lines = buf.split("\\n"); buf = lines.pop();
  for (const line of lines) {
    if (!line.trim()) continue;
    const m = JSON.parse(line);
    if (m.method === "session/new") send({ id: m.id, result: { sessionId: "cli-" + (++n) + "-abcdefgh" } });
    else if (m.method === "session/prompt") {
      send({ method: "session/update", params: { update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "OK" } } } });
      send({ id: m.id, result: { stopReason: "end_turn" } });
    } else if (m.id !== undefined) send({ id: m.id, result: m.method === "initialize" ? { protocolVersion: 1 } : null });
  }
});
`);
    await chmod(fakeAgy, 0o755);
    const before = process.env.GEMINI_HOME;
    process.env.GEMINI_HOME = path.join(folder, "gemini");
    const ask = { system: "", prompt: "Hi", files: [], bridge: { url: "http://127.0.0.1:1/mcp", token: "t", close: () => {} }, signal: new AbortController().signal, onText: () => {} };
    try {
      const host = { openExternal: () => {}, locate: async () => fakeAgy };
      const account = new AntigravityAccount(folder, host);
      expect((await (account as unknown as { answerNow(model: string, ask: unknown): Promise<{ text: string }> }).answerNow("", ask)).text).toBe("OK");
      // Quit while it's kept: the session is still in the athlete's agy, and listed to delete.
      account.stopNow();
      expect(JSON.parse(await readFile(path.join(folder, "antigravity", "forget.json"), "utf8"))).toEqual([{ kind: "cli", id }]);
      expect((await readdir(path.join(gemini, "conversations"))).sort()).toEqual([`${id}.db`, "mine.db"]);
      // The next start deletes it before anything else runs, and only it.
      const next = new AntigravityAccount(folder, host) as unknown as Inside;
      await next.exclusive(async () => {});
      expect(await readdir(path.join(gemini, "conversations"))).toEqual(["mine.db"]);
      expect(await readdir(path.join(gemini, "brain"))).toEqual([]);
      await expect(readFile(path.join(folder, "antigravity", "forget.json"), "utf8")).rejects.toThrow();
    } finally {
      if (before === undefined) delete process.env.GEMINI_HOME; else process.env.GEMINI_HOME = before;
    }
  });

  it("asks an agy again whose acp check was killed rather than answered", async () => {
    if (process.platform === "win32") return;
    const folder = await mkdtemp(path.join(tmpdir(), "agy-killed-"));
    dirs.push(folder);
    const agy = path.join(folder, "agy");
    const calls = path.join(folder, "calls.txt");
    // Killed on its first run (as macOS can stop a new binary), then a clean "no acp here".
    await writeFile(agy, `#!${process.execPath}
const fs = require("node:fs");
const seen = fs.existsSync(${JSON.stringify(calls)});
fs.appendFileSync(${JSON.stringify(calls)}, "1\\n");
if (!seen) process.kill(process.pid, "SIGKILL");
process.exit(1);
`);
    await chmod(agy, 0o755);
    const account = new AntigravityAccount(folder, { openExternal: () => {}, locate: async () => agy });
    await account.status();
    await account.status();
    await account.status();
    expect((await readFile(calls, "utf8")).trim().split("\n")).toHaveLength(2);
  });

  // Coding apps keep their agent running between messages; starting Antigravity for each answer cost a minute per
  // message on a small Windows PC. A second answer, and the model list, reuse the one already running.
  it("keeps one bundled Antigravity running for the next answer and the model list", async () => {
    if (process.platform === "win32") return;
    const folder = await mkdtemp(path.join(tmpdir(), "agy-"));
    dirs.push(folder);
    const root = path.join(folder, "antigravity");
    const runtime = path.join(root, "runtime", "1.4.3");
    const starts = path.join(folder, "starts.txt");
    await mkdir(runtime, { recursive: true });
    await mkdir(path.join(root, "home", "antigravity-acp"), { recursive: true });
    await writeFile(path.join(root, "home", "antigravity-acp", "acp_token.json"), "{}");
    // A stand-in agent: counts its starts, opens sessions with two models, answers prompts with "OK"; a prompt saying
    // "wait" is answered only once it's cancelled.
    const fake = `#!${process.execPath}
require("node:fs").appendFileSync(${JSON.stringify(starts)}, "start\\n");
let n = 0, buf = "", waiting = null;
const send = (m) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...m }) + "\\n");
process.stdin.on("data", (d) => {
  buf += d; const lines = buf.split("\\n"); buf = lines.pop();
  for (const line of lines) {
    if (!line.trim()) continue;
    const m = JSON.parse(line);
    if (m.method === "initialize") send({ id: m.id, result: { protocolVersion: 2 } });
    else if (m.method === "session/new") send({ id: m.id, result: { sessionId: "session-" + (++n) + "-abcdefgh", configOptions: [{ id: "model", type: "select", options: [{ value: "g-1" }, { value: "g-2" }] }] } });
    else if (m.method === "session/prompt" && JSON.stringify(m.params).includes("wait")) waiting = m.id;
    else if (m.method === "session/cancel") { if (waiting !== null) send({ id: waiting, result: { stopReason: "cancelled" } }); waiting = null; }
    else if (m.method === "session/prompt") { send({ method: "session/update", params: { update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "OK" } } } }); send({ id: m.id, result: { stopReason: "end_turn" } }); }
    else if (m.id !== undefined) send({ id: m.id, result: null });
  }
});
`;
    await writeFile(path.join(runtime, "agy_acp_server.par"), fake);
    await chmod(path.join(runtime, "agy_acp_server.par"), 0o755);
    const account = new AntigravityAccount(folder, { openExternal: () => {}, locate: async () => null });
    const inside = account as unknown as { answerNow(model: string, ask: unknown): Promise<{ text: string }> };
    const ask = (prompt = "OK?", signal = new AbortController().signal) => ({ system: "", prompt, files: [], bridge: { url: "http://127.0.0.1:1/mcp", token: "t", close: () => {} }, signal, onText: () => {} });
    try {
      expect((await inside.answerNow("", ask())).text).toBe("OK");
      expect(account.slowStart).toBe(true);
      expect(account.canSignOut).toBe(true);
      expect((await inside.answerNow("", ask())).text).toBe("OK");
      expect(await account.models()).toEqual(["", "g-1", "g-2"]);
      // Stop cancels the answer; the same Antigravity answers the next question.
      const stop = new AbortController();
      const stopped = inside.answerNow("", ask("wait for me", stop.signal));
      setTimeout(() => stop.abort(), 300);
      await expect(stopped).rejects.toThrow("Stopped.");
      expect((await inside.answerNow("", ask())).text).toBe("OK");
      expect((await readFile(starts, "utf8")).trim().split("\n")).toHaveLength(1);
    } finally {
      account.stopNow();
    }
  });

  it("prefers an installed agy CLI over ACP, reuses one process, and skips slowStart", async () => {
    if (process.platform === "win32") return;
    const folder = await mkdtemp(path.join(tmpdir(), "agy-cli-"));
    dirs.push(folder);
    const fakeAgy = path.join(folder, "agy");
    const runs = path.join(folder, "runs.txt");
    const authFile = path.join(folder, "authed");
    await writeFile(authFile, "1");
    const script = `#!${process.execPath}
const fs = require("node:fs");
const args = process.argv.slice(2);
if (args[0] === "acp" && args.includes("--help")) {
  process.stdout.write("Usage: agy acp\\n  --disable-telemetry  Disable telemetry\\n");
  process.exit(0);
}
fs.appendFileSync(${JSON.stringify(runs)}, args.join(" ") + "\\n");
let n = 0, buf = "";
const send = (m) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...m }) + "\\n");
process.stdin.on("data", (d) => {
  buf += d; const lines = buf.split("\\n"); buf = lines.pop();
  for (const line of lines) {
    if (!line.trim()) continue;
    const m = JSON.parse(line);
    if (m.method === "initialize") send({ id: m.id, result: { protocolVersion: 1, authMethods: [{ id: "oauth-personal" }] } });
    else if (m.method === "authenticate") {
      process.stderr.write("Open the following link to authenticate the ACP server: https://accounts.google.com/o/oauth2/auth?x=1\\n");
      fs.writeFileSync(${JSON.stringify(authFile)}, "1");
      send({ id: m.id, result: {} });
    } else if (m.method === "session/new") {
      if (!fs.existsSync(${JSON.stringify(authFile)})) send({ id: m.id, error: { code: -32000, message: "Authentication required" } });
      else send({ id: m.id, result: { sessionId: "cli-" + (++n) + "-abcdefgh", configOptions: [{ id: "model", type: "select", options: [{ value: "gemini-4-neon" }] }] } });
    } else if (m.method === "session/prompt") {
      send({ method: "session/update", params: { update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "CLI OK" } } } });
      send({ id: m.id, result: { stopReason: "end_turn" } });
    } else if (m.id !== undefined) send({ id: m.id, result: null });
  }
});
`;
    await writeFile(fakeAgy, script);
    await chmod(fakeAgy, 0o755);

    const opened: string[] = [];
    const account = new AntigravityAccount(folder, { openExternal: (u) => opened.push(u), locate: async () => fakeAgy });
    const inside = account as unknown as { answerNow(model: string, ask: unknown): Promise<{ text: string }> };
    const ask = (prompt = "Hi") => ({ system: "Be brief.", prompt, files: [], bridge: { url: "http://127.0.0.1:1/mcp", token: "t", close: () => {} }, signal: new AbortController().signal, onText: () => {} });

    try {
      // Signed-in CLI is discovered immediately, caches models, and reports fast start with no global sign-out.
      const st = await account.status();
      expect(st).toMatchObject({ ready: true, program: fakeAgy, canForget: false });
      expect(account.slowStart).toBe(false);
      expect(account.canSignOut).toBe(false);
      expect(await account.models()).toEqual(["", "gemini-4-neon"]);

      // Two answers reuse one kept `agy acp --disable-telemetry` process without any bundled runtime present.
      expect((await inside.answerNow("", ask())).text).toBe("CLI OK");
      expect((await inside.answerNow("", ask())).text).toBe("CLI OK");
      const started = (await readFile(runs, "utf8")).trim().split("\n");
      // One probe run + one kept answer run.
      expect(started).toEqual(["acp --disable-telemetry", "acp --disable-telemetry"]);

      // Unauthenticated CLI signs in over ACP and opens Google's link.
      await account.signOut();
      await rm(authFile);
      expect(await account.status()).toMatchObject({ ready: false, program: fakeAgy, canForget: false });
      await account.signIn();
      for (let i = 0; i < 40; i++) {
        if ((await account.status()).ready) break;
        await new Promise((r) => setTimeout(r, 50));
      }
      expect(opened).toEqual(["https://accounts.google.com/o/oauth2/auth?x=1"]);
      expect(await account.status()).toMatchObject({ ready: true, program: fakeAgy, canForget: false });
    } finally {
      account.stopNow();
    }
  });

  it("falls back to the bundled runtime when an installed agy binary doesn't support acp, and caches that result", async () => {
    if (process.platform === "win32") return;
    const folder = await mkdtemp(path.join(tmpdir(), "agy-old-"));
    dirs.push(folder);
    const oldAgy = path.join(folder, "agy");
    const calls = path.join(folder, "calls.txt");
    await writeFile(oldAgy, `#!${process.execPath}\nrequire("node:fs").appendFileSync(${JSON.stringify(calls)}, "1\\n");\nprocess.exit(1);\n`);
    await chmod(oldAgy, 0o755);

    const account = new AntigravityAccount(folder, { openExternal: () => {}, locate: async () => oldAgy });
    const st = await account.status();
    expect(st.ready).toBe(false);
    expect(st.program).toBeUndefined();
    expect(st.canForget).toBe(true);
    expect(account.slowStart).toBe(true);
    // Repeated status checks reuse the cached negative acp check instead of spawning agy again.
    await account.status();
    expect((await readFile(calls, "utf8")).trim().split("\n")).toHaveLength(1);
  });

  it("reports non-auth CLI probe failures accurately instead of claiming Not signed in", async () => {
    if (process.platform === "win32") return;
    const folder = await mkdtemp(path.join(tmpdir(), "agy-broken-"));
    dirs.push(folder);
    const brokenAgy = path.join(folder, "agy");
    const script = `#!${process.execPath}
const args = process.argv.slice(2);
if (args[0] === "acp" && args.includes("--help")) { process.stdout.write("Usage: agy acp\\n"); process.exit(0); }
process.stderr.write("Internal server unavailable\\n");
process.exit(1);
`;
    await writeFile(brokenAgy, script);
    await chmod(brokenAgy, 0o755);

    const account = new AntigravityAccount(folder, { openExternal: () => {}, locate: async () => brokenAgy });
    const st = await account.status();
    expect(st.ready).toBe(false);
    expect(st.problem).not.toBe("Not signed in.");
    expect(st.problem).toMatch(/Antigravity couldn't answer/);
  });
});
