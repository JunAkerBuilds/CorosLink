import { describe, expect, it } from "vitest";
import type { ModelMessage, ModelRequest } from "@/lib/coach/loop";
import { AGENT_ROUNDS, agentModel, promptFrom, type AgentDriver } from "./agent";
import { claudeArgs, claudeInput, claudeMcpConfig, parseAuthStatus } from "./claudeCode";

/** Calls a tool on the bridge the way an MCP client does. */
async function callTool(bridge: { url: string; token: string }, name: string, args: unknown, token = bridge.token) {
  const response = await fetch(bridge.url, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) });
  return response.status === 200 ? ((await response.json()) as { result: { content: { text: string }[]; isError: boolean } }).result : response.status;
}

const tool = { name: "read_profile", description: "d", input_schema: { type: "object" as const, properties: {} } };
const ask = (messages: ModelMessage[], over: Partial<ModelRequest> = {}): ModelRequest => ({ rules: "R", context: "C", messages, tools: [tool], allowTools: true, onText: () => {}, ...over });

describe("An agent as a Coach model", () => {
  it("holds each tool call open until Coach's loop has run it, then carries on", async () => {
    let seen: unknown = null, wrongToken: unknown = null, unknown: unknown = null;
    const driver: AgentDriver = async (a) => {
      expect(a.system).toBe("R\n\nC");
      a.onText("Checking. ");
      wrongToken = await callTool(a.bridge, "read_profile", {}, "nope");
      unknown = await callTool(a.bridge, "run_shell", {});
      seen = await callTool(a.bridge, "read_profile", { x: 1 });
      a.onText("You look ready.");
      return { text: "You look ready.", inputTokens: 10, outputTokens: 2 };
    };
    const model = agentModel(driver);
    const first = await model.turn(ask([{ role: "user", content: "How do I look?" }]));
    expect(first.stop).toBe("tools");
    expect(first.text).toBe("Checking.");
    expect(first.calls).toEqual([{ id: expect.any(String), name: "read_profile", input: { x: 1 } }]);
    expect(wrongToken).toBe(401);
    expect(unknown).toMatchObject({ isError: true });

    const second = await model.turn(ask([{ role: "user", content: "How do I look?" }, { role: "assistant", content: first.content }, { role: "user", content: [{ type: "tool_result", tool_use_id: first.calls[0].id, content: "VO2max 58" }] }]));
    expect(seen).toEqual({ content: [{ type: "text", text: "VO2max 58" }], isError: false });
    expect(second).toMatchObject({ stop: "end", text: "You look ready.", inputTokens: 10, outputTokens: 2 });
  });

  it("lists Coach's look-ups as read-only, so the agent runs them together, and its cards as not", async () => {
    const card = { ...tool, name: "show_workout" };
    let listed: { name: string; annotations?: { readOnlyHint?: boolean } }[] = [];
    const driver: AgentDriver = async (a) => {
      const response = await fetch(a.bridge.url, { method: "POST", headers: { Authorization: `Bearer ${a.bridge.token}`, "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) });
      listed = ((await response.json()) as { result: { tools: typeof listed } }).result.tools;
      return { text: "Done.", inputTokens: 0, outputTokens: 0 };
    };
    await agentModel(driver).turn(ask([{ role: "user", content: "hi" }], { tools: [tool, card], lookUps: new Set(["read_profile"]) }));
    expect(listed.map((t) => [t.name, t.annotations?.readOnlyHint])).toEqual([["read_profile", true], ["show_workout", undefined]]);
  });

  it("asks Coach for more rounds, for an agent that runs its look-ups one at a time", () => {
    expect(agentModel(async () => ({ text: "", inputTokens: 0, outputTokens: 0 })).rounds).toBe(AGENT_ROUNDS);
    expect(AGENT_ROUNDS).toBeGreaterThan(12);
  });

  it("turns away look-ups on Coach's last round", async () => {
    let answer: unknown = null;
    const model = agentModel(async (a) => { answer = await callTool(a.bridge, "read_profile", {}); return { text: "Done.", inputTokens: 0, outputTokens: 0 }; });
    const turn = await model.turn(ask([{ role: "user", content: "hi" }], { allowTools: false }));
    expect(turn.stop).toBe("end");
    expect(answer).toMatchObject({ isError: true });
  });

  it("cancels the agent and unblocks held calls when aborted between tool rounds", async () => {
    const ac = new AbortController();
    let driverAborted = false;
    let callSettled: unknown = null;
    const model = agentModel(async (a) => {
      a.signal.addEventListener("abort", () => { driverAborted = true; }, { once: true });
      callSettled = await callTool(a.bridge, "read_profile", {}).catch(() => "closed");
      return { text: "", inputTokens: 0, outputTokens: 0 };
    });
    const first = await model.turn(ask([{ role: "user", content: "Check" }], { signal: ac.signal }));
    expect(first.stop).toBe("tools");
    // Abort after turn() returned (while Coach would be running tools between rounds).
    ac.abort();
    await new Promise((r) => setTimeout(r, 30));
    expect(driverAborted).toBe(true);
    expect(callSettled).not.toBeNull();
  });

  it("rejects immediately when given an already-aborted signal", async () => {
    const ac = new AbortController();
    ac.abort();
    let started = false;
    const model = agentModel(async () => { started = true; return { text: "hi", inputTokens: 0, outputTokens: 0 }; });
    await expect(model.turn(ask([{ role: "user", content: "hi" }], { signal: ac.signal }))).rejects.toMatchObject({ code: "unreachable" });
    expect(started).toBe(false);
  });

  it("starts fresh with the conversation so far written out", () => {
    const { prompt } = promptFrom([{ role: "user", content: "First?" }, { role: "assistant", content: "First answer." }, { role: "user", content: "Second?" }]);
    expect(prompt).toBe("The conversation so far:\n\nAthlete: First?\n\nCoach: First answer.\n\nThe athlete now asks:\n\nSecond?");
  });

  it("runs Claude Code with Coach's tools only", () => {
    const files = { system: "/w/a.system.md", mcp: "/w/a.mcp.json" };
    const args = claudeArgs("haiku", files);
    expect(args).toEqual(expect.arrayContaining(["--tools", "", "--strict-mcp-config", "--no-session-persistence", "--model", "haiku"]));
    expect(args[args.indexOf("--allowedTools") + 1]).toBe("mcp__clink__*");
    expect(args).not.toContain("--effort");
    const strong = claudeArgs("opus", files, "xhigh");
    expect(strong[strong.indexOf("--effort") + 1]).toBe("xhigh");
    // Neither the prompt nor the bridge's token is on the command line, where any process could read it.
    expect(args[args.indexOf("--system-prompt-file") + 1]).toBe(files.system);
    expect(args[args.indexOf("--mcp-config") + 1]).toBe(files.mcp);
    expect(args).not.toContain("--system-prompt");
    expect(JSON.parse(claudeMcpConfig({ url: "http://127.0.0.1:1/mcp", token: "t" }))).toEqual({ mcpServers: { clink: { type: "http", url: "http://127.0.0.1:1/mcp", headers: { Authorization: "Bearer t" } } } });
    const input = JSON.parse(claudeInput({ prompt: "Look", files: [{ name: "a.png", mime: "image/png", kind: "image", data: "AAAA" }] }));
    expect(input.message.content[1]).toEqual({ type: "image", source: { type: "base64", media_type: "image/png", data: "AAAA" } });
  });
});

// CorosLink read the status out of noisy output; a strict read showed a signed-in athlete as "Not signed in".
describe("parseAuthStatus", () => {
  const status = { loggedIn: true, authMethod: "claude.ai", email: "athlete@example.com" };
  it("reads plain output", () => expect(parseAuthStatus(JSON.stringify(status, null, 2))).toEqual(status));
  it("reads past a byte-order mark and lines around the status", () => {
    expect(parseAuthStatus(`\uFEFF${JSON.stringify(status)}`)).toEqual(status);
    expect(parseAuthStatus(`Update available: 2.1.400\n${JSON.stringify(status)}\nDone.\n`)).toEqual(status);
  });
  it("reads nothing from empty or broken output", () => {
    expect(parseAuthStatus("")).toEqual({});
    expect(parseAuthStatus("Not logged in")).toEqual({});
    expect(parseAuthStatus("[1]")).toEqual({});
  });
});
