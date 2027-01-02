// The Claude Code engine against a scripted `claude` program that reads the stream-json message, calls the watchmaker
// tools over the real MCP bridge and answers in stream-json, as `claude -p` does: no built-in tools but the web ones,
// only our MCP server, the rules and the token in files, pictures attached, steps, failure, cancellation and the
// folder removed afterwards.
import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { AssetStore } from "../automation/assets";
import { claudeShell, runClaude, SHELL_SETTINGS, watchmakerClaudeInput } from "./claude";
import type { ToolResult, WatchmakerEvent, WatchmakerTools } from "./tools";

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
const temp = () => mkdtempSync(path.join(tmpdir(), "clink-claude-"));

/** The fake CLI: reads its files and the message, then plays `scenario`. Writes what it saw to `report`. */
function fakeClaude(scenario: string, report: string): string {
  const file = path.join(temp(), "claude");
  writeFileSync(file, `#!${process.execPath}
const fs = require("node:fs");
const argv = process.argv.slice(2);
const after = (flag) => argv[argv.indexOf(flag) + 1];
const seen = { argv, cwd: process.cwd(), env: { key: process.env.ANTHROPIC_API_KEY ?? null, tmp: process.env.TMPDIR ?? null }, results: {} };
seen.system = fs.readFileSync(after("--system-prompt-file"), "utf8");
const server = JSON.parse(fs.readFileSync(after("--mcp-config"), "utf8")).mcpServers.watchmaker;
seen.server = { type: server.type, url: server.url, mode: fs.statSync(after("--mcp-config")).mode & 0o777 };
const save = () => fs.writeFileSync(${JSON.stringify(report)}, JSON.stringify(seen));
const out = (m) => process.stdout.write(JSON.stringify(m) + "\\n");
let n = 0;
async function tool(name, args) {
  const r = await fetch(server.url, { method: "POST", headers: { ...server.headers, "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: ++n, method: "tools/call", params: { name, arguments: args } }) });
  return (await r.json()).result;
}
const say = (text) => out({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text } } });
const turn = () => out({ type: "stream_event", event: { type: "message_start" } });
const scenarios = {
  async work() {
    out({ type: "system", subtype: "init", model: "claude-fable-5-2" });
    turn(); say("Working on it.");
    seen.results.doc = await tool("get_document", {});
    seen.results.apply = await tool("apply_commands", { commands: [{ op: "noop" }] });
    seen.results.preview = await tool("render_preview", {});
    out({ type: "assistant", message: { content: [{ type: "tool_use", id: "w1", name: "WebSearch", input: { query: "dial" } }] } });
    out({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "w1" }] } });
    // Our own tool calls show up as tool_use blocks too; they aren't shown twice.
    out({ type: "assistant", message: { content: [{ type: "tool_use", id: "m1", name: "mcp__watchmaker__get_document", input: {} }] } });
    turn(); say("Done: blue.");
    save();
    out({ type: "result", subtype: "success", is_error: false, result: "Done: blue." });
  },
  async shell() {
    turn(); say("Scripting.");
    seen.files = fs.readdirSync(".");
    out({ type: "assistant", message: { content: [{ type: "tool_use", id: "b1", name: "Bash", input: { command: "make" } }, { type: "tool_use", id: "r1", name: "Read", input: {} }] } });
    fs.writeFileSync("made.png", Buffer.from(${JSON.stringify(PNG.toString("base64"))}, "base64"));
    out({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "b1" }] } });
    seen.results.preview = await tool("render_preview", {});
    seen.results.imported = await tool("import_file", { path: "made.png" });
    seen.results.outside = await tool("import_file", { path: "../mcp.json" });
    save();
    out({ type: "result", subtype: "success", is_error: false, result: "Scripting." });
  },
  async hang() { turn(); say("Thinking"); save(); setInterval(() => {}, 1000); },
  async fail() { out({ type: "result", subtype: "error_during_execution", is_error: true, result: "You've hit your usage limit." }); },
  async failStderr() { process.stderr.write("401 unauthorized\\n"); out({ type: "result", subtype: "error_during_execution", is_error: true, result: "" }); },
  async whole() { out({ type: "result", subtype: "success", is_error: false, result: "All at once." }); },
};
let buffer = "";
process.stdin.on("data", (d) => { buffer += d; });
process.stdin.on("end", () => { seen.input = JSON.parse(buffer.trim()); scenarios[${JSON.stringify(scenario)}]().catch((e) => { seen.error = String(e); save(); process.exit(1); }); });
`);
  chmodSync(file, 0o755);
  return file;
}

/** Tools standing in for the editor: edits count, previews come back as pictures. */
function stubTools(assets: AssetStore): WatchmakerTools & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    defs: [
      { name: "get_document", description: "d", input_schema: { type: "object", properties: {}, required: [] } },
      { name: "apply_commands", description: "a", input_schema: { type: "object", properties: { commands: { type: "array" } }, required: ["commands"] } },
      { name: "render_preview", description: "r", input_schema: { type: "object", properties: {}, required: [] } },
    ],
    async run(name): Promise<ToolResult> {
      calls.push(name);
      if (name === "apply_commands") return { text: "{\"revision\":4}", edited: true };
      if (name === "render_preview") { const assetId = await assets.put(PNG); return { text: JSON.stringify({ assetId }), pictures: [{ assetId, why: "Preview" }] }; }
      return { text: "{\"revision\":3}" };
    },
    read: async () => ({}),
    session: () => null,
  };
}

const job = (program: string, folder: string, signal = new AbortController().signal) => {
  const assets = new AssetStore(path.join(folder, "assets"));
  const tools = stubTools(assets);
  const events: WatchmakerEvent[] = [];
  return { tools, events, assets, run: (more: { shell?: boolean; model?: string; console?: boolean } = {}) => runClaude({ ...more, program, instructions: "RULES", prompt: "Make it blue", pictures: [{ name: "ref.png", bytes: PNG }], tools, assets, emit: (e) => events.push(e), signal }) };
};

describe("Claude Code engine", () => {
  it("runs a message with the watchmaker tools and the web only", async () => {
    const folder = temp();
    const report = path.join(folder, "report.json");
    const before = process.env.ANTHROPIC_API_KEY;
    process.env.ANTHROPIC_API_KEY = "sk-not-the-subscription";
    const { tools, events, run } = job(fakeClaude("work", report), folder);
    const outcome = await run().finally(() => { if (before === undefined) delete process.env.ANTHROPIC_API_KEY; else process.env.ANTHROPIC_API_KEY = before; });
    expect(outcome).toEqual({ text: "Working on it.\n\nDone: blue.", edits: 1, stopped: false });
    const seen = JSON.parse(readFileSync(report, "utf8"));
    const after = (flag: string) => seen.argv[seen.argv.indexOf(flag) + 1];
    // Print mode over stream-json; no shell or file tools; only our MCP server; nothing asked, no settings, no session.
    expect(seen.argv).toEqual(expect.arrayContaining(["-p", "--strict-mcp-config", "--no-session-persistence"]));
    expect(after("--tools")).toBe("WebSearch,WebFetch");
    expect(after("--allowedTools")).toBe("mcp__watchmaker__*,WebSearch,WebFetch");
    expect(after("--permission-mode")).toBe("dontAsk");
    expect(after("--setting-sources")).toBe("");
    expect(seen.argv).not.toContain("--model");
    // The rules and the bridge's token are in files only this user can read, never on the command line.
    expect(seen.system).toBe("RULES");
    expect(seen.server).toMatchObject({ type: "http", url: expect.stringMatching(/^http:\/\/127\.0\.0\.1:\d+\/mcp$/) });
    if (process.platform !== "win32") expect(seen.server.mode).toBe(0o600);
    expect(seen.argv.join(" ")).not.toMatch(/Bearer/);
    // The athlete's subscription answers, not an API key in the environment.
    expect(seen.env.key).toBeNull();
    // The message, with its picture attached.
    expect(seen.input.message.content[0]).toEqual({ type: "text", text: "Make it blue" });
    expect(seen.input.message.content[1]).toEqual({ type: "image", source: { type: "base64", media_type: "image/png", data: PNG.toString("base64") } });
    // Tools ran against the face; a preview came back as a picture.
    expect(tools.calls).toEqual(["get_document", "apply_commands", "render_preview"]);
    expect(seen.results.preview.content.map((c: { type: string }) => c.type)).toEqual(["text", "image"]);
    // The chat saw its own steps and the web search, but not our tools twice.
    expect(events.filter((e) => e.t === "step").map((e) => (e as { tool: string }).tool)).toEqual(["get_document", "apply_commands", "render_preview", "claude_WebSearch"]);
    expect(events.filter((e) => e.t === "step-done").every((e) => (e as { ok: boolean }).ok)).toBe(true);
    expect(events.filter((e) => e.t === "picture").map((e) => (e as { why: string }).why)).toEqual(["Preview"]);
    // The folder is gone.
    expect(existsSync(seen.cwd)).toBe(false);
  });

  it("with a shell: the sandbox settings, a folder of its own for its files, and images taken only from it", async () => {
    const folder = temp();
    const report = path.join(folder, "report.json");
    const { events, assets, run } = job(fakeClaude("shell", report), folder);
    await expect(run({ shell: true, model: "opus" })).resolves.toMatchObject({ text: "Scripting.", stopped: false });
    const seen = JSON.parse(readFileSync(report, "utf8"));
    const after = (flag: string) => seen.argv[seen.argv.indexOf(flag) + 1];
    // The shell and file tools are on, but edits are allowed only in the working folder, and never by their bare names.
    expect(after("--tools")).toBe("Bash,Read,Write,Edit,Glob,Grep,WebSearch,WebFetch");
    expect(after("--allowedTools")).toBe("mcp__watchmaker__*,Bash,Edit(*),Write(*),WebSearch,WebFetch");
    expect(after("--permission-mode")).toBe("dontAsk");
    expect(after("--model")).toBe("opus");
    // Commands run only in the sandbox, Claude Code won't start without it, and the file tools can't write outside.
    expect(JSON.parse(after("--settings"))).toEqual(SHELL_SETTINGS);
    expect(SHELL_SETTINGS).toMatchObject({
      sandbox: { enabled: true, failIfUnavailable: true, allowUnsandboxedCommands: false },
      permissions: { blockWritesOutsideWorkingDirectories: true },
    });
    expect(SHELL_SETTINGS.sandbox).not.toHaveProperty("excludedCommands");
    expect(SHELL_SETTINGS.sandbox).not.toHaveProperty("network");
    // It works in a folder of its own, beside the rules and the token rather than with them; its temp folder is that one.
    expect(path.basename(seen.cwd)).toBe("work");
    expect(after("--mcp-config")).toBe(path.join(path.dirname(seen.cwd), "mcp.json"));
    expect(seen.env.tmp).toBe(seen.cwd);
    // The message's picture is in the folder and named in the message; a preview is saved there too.
    expect(seen.files).toEqual(["1-ref.png"]);
    expect(seen.input.message.content[0].text).toMatch(/also in your folder, in order: .*1-ref\.png/);
    expect(seen.results.preview.content[0].text).toMatch(/Saved in your folder/);
    // An image it made comes in; a file outside its folder doesn't.
    expect(JSON.parse(seen.results.imported.content[0].text.split("\n")[0]).assetId).toMatch(/^img_/);
    expect(seen.results.outside.isError).toBe(true);
    expect((await assets.get(JSON.parse(seen.results.imported.content[0].text.split("\n")[0]).assetId)).bytes.equals(PNG)).toBe(true);
    // Its command is a step; reading a file isn't.
    expect(events.filter((e) => e.t === "step").map((e) => (e as { tool: string }).tool)).toEqual(["claude_Bash", "render_preview", "import_file", "import_file"]);
    expect(existsSync(path.dirname(seen.cwd))).toBe(false);
  });

  it("gives a shell only where Claude Code can sandbox it and confine its file tools", async () => {
    const versioned = (version: string) => { const file = path.join(temp(), "claude"); writeFileSync(file, `#!${process.execPath}\nconsole.log(${JSON.stringify(version)});\n`); chmodSync(file, 0o755); return file; };
    expect(await claudeShell(versioned("2.1.331 (Claude Code)"), "darwin")).toBe(true);
    expect(await claudeShell(versioned("2.1.316 (Claude Code)"), "darwin")).toBe(false);
    expect(await claudeShell(versioned("2.1.331 (Claude Code)"), "win32")).toBe(false);
    expect(await claudeShell(path.join(temp(), "missing"), "darwin")).toBe(false);
  });

  it("stops: ends the program and keeps what was said", async () => {
    const folder = temp();
    const report = path.join(folder, "report.json");
    const abort = new AbortController();
    const { events, run } = job(fakeClaude("hang", report), folder, abort.signal);
    const running = run();
    for (let i = 0; i < 100 && !events.some((e) => e.t === "text"); i++) await new Promise((r) => setTimeout(r, 30));
    abort.abort();
    await expect(running).resolves.toEqual({ text: "Thinking", edits: 0, stopped: true });
    expect(existsSync(JSON.parse(readFileSync(report, "utf8")).cwd)).toBe(false);
  });

  it("says why an answer failed, takes one that came whole, and says when Claude Code can't start", async () => {
    const folder = temp();
    await expect(job(fakeClaude("fail", path.join(folder, "r.json")), folder).run()).rejects.toThrow(/usage limit/);
    await expect(job(fakeClaude("failStderr", path.join(folder, "r.json")), folder).run()).rejects.toThrow(/isn't signed in/);
    // On an Anthropic Console account there is no plan, and the AI page can't sign in to it: Claude Code's own words.
    await expect(job(fakeClaude("fail", path.join(folder, "r.json")), folder).run({ console: true })).rejects.toThrow(/couldn't answer: You've hit your usage limit/);
    await expect(job(fakeClaude("failStderr", path.join(folder, "r.json")), folder).run({ console: true })).rejects.toThrow(/couldn't answer: 401 unauthorized/);
    await expect(job(fakeClaude("whole", path.join(folder, "r.json")), folder).run()).resolves.toMatchObject({ text: "All at once." });
    await expect(job(path.join(folder, "missing-claude"), folder).run()).rejects.toThrow();
    const aborted = new AbortController();
    aborted.abort();
    await expect(job(path.join(folder, "missing-claude"), folder, aborted.signal).run()).resolves.toEqual({ text: "", edits: 0, stopped: true });
  });

  it("names a picture too large for Claude instead of attaching it", () => {
    const big = Buffer.concat([PNG, Buffer.alloc(4_000_000)]);
    const input = JSON.parse(watchmakerClaudeInput("Hi", [{ name: "ref.png", bytes: PNG }, { name: "huge.png", bytes: big }])) as { message: { content: { type: string; text?: string }[] } };
    expect(input.message.content.map((c) => c.type)).toEqual(["text", "image"]);
    expect(input.message.content[0].text).toMatch(/Not attached, too large to look at: huge\.png/);
  });
});
