import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { AcpAgent, acpAnswer, MAX_REFUSED_CALLS, MAX_TOOL_CALLS } from "./acp";
import { AGENT_ROUNDS, type AgentAsk } from "./agent";

// A stand-in ACP agent: it thinks, then makes `CALLS` tool calls, and answers unless it is cancelled first.
const FAKE = String.raw`
const calls = Number(process.env.CALLS);
let buffer = "";
const send = (m) => process.stdout.write(JSON.stringify(m) + "\n");
const update = (u) => send({ jsonrpc: "2.0", method: "session/update", params: { sessionId: "s-12345678", update: u } });
let prompt = null;
process.stdin.on("data", (d) => {
  buffer += d;
  const lines = buffer.split("\n"); buffer = lines.pop();
  for (const line of lines) {
    const m = JSON.parse(line);
    if (m.method === "initialize") send({ jsonrpc: "2.0", id: m.id, result: { protocolVersion: 2 } });
    else if (m.method === "session/new") send({ jsonrpc: "2.0", id: m.id, result: { sessionId: "s-12345678" } });
    else if (m.method === "session/cancel") { if (prompt !== null) send({ jsonrpc: "2.0", id: prompt, result: { stopReason: "cancelled" } }); prompt = null; }
    else if (m.method === "session/prompt") {
      prompt = m.id;
      update({ sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "Hmm" } });
      for (let i = 0; i < calls; i++) update({ sessionUpdate: "tool_call", toolCallId: "t" + i, title: "look" });
      if (process.env.ANSWERS) setTimeout(() => {
        update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Done." } });
        if (prompt !== null) send({ jsonrpc: "2.0", id: prompt, result: { stopReason: "end_turn" } });
      }, 50);
    }
  }
});
`;

let folder = "";
afterEach(async () => { if (folder) await rm(folder, { recursive: true, force: true }); });

async function answer(calls: number, refusing?: () => boolean) {
  folder = await mkdtemp(path.join(tmpdir(), "clink-acp-"));
  const script = path.join(folder, "agent.cjs");
  await writeFile(script, FAKE);
  const agent = AcpAgent.start(process.execPath, [script], { cwd: folder, env: { ...process.env, CALLS: String(calls), ANSWERS: calls <= (refusing ? MAX_REFUSED_CALLS : MAX_TOOL_CALLS) ? "1" : "", ELECTRON_RUN_AS_NODE: "1" } });
  let thoughts = 0;
  const ask: AgentAsk = { system: "", prompt: "Hi", files: [], bridge: { url: "http://127.0.0.1:1/mcp", token: "t", close() {} }, signal: new AbortController().signal, onText: () => {}, onThinking: () => { thoughts += 1; }, refusing };
  try {
    return { done: await acpAnswer(agent, ask, { name: "Fake", cwd: folder, model: "" }), thoughts };
  } finally {
    agent.close();
    await agent.done;
  }
}

describe("An ACP agent's answer", () => {
  it("says when the agent is thinking", async () => {
    const { done, thoughts } = await answer(2);
    expect(done.text).toBe("Done.");
    expect(thoughts).toBe(1);
  });

  it(`stops an agent that calls tools more than ${MAX_TOOL_CALLS} times, and says why`, async () => {
    await expect(answer(MAX_TOOL_CALLS + 1)).rejects.toThrow(/kept looking things up/);
  });

  it("lets every one of Coach's rounds carry several calls", async () => {
    expect((await answer(AGENT_ROUNDS * 4)).done.text).toBe("Done.");
  });

  it("stops an agent sooner once its look-ups are refused", async () => {
    expect((await answer(MAX_REFUSED_CALLS, () => true)).done.text).toBe("Done.");
    await expect(answer(MAX_REFUSED_CALLS + 1, () => true)).rejects.toThrow(/kept looking things up/);
  });
});
