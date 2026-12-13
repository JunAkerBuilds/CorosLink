import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { LocalStore } from "../localStore";
import { CoachHub, seqBase, type AskApi, type EventFrame } from "./coachHub";
import { conversationEntries } from "./coachEntries";

const lines = (...events: object[]) => new Response(events.map((e) => `${JSON.stringify(e)}\n`).join(""), { headers: { "Content-Type": "application/x-ndjson" } });

function setUp(answer: (path: string, body: unknown) => Response | Promise<Response> = () => lines(
  { t: "text", delta: "Easy " }, { t: "text", delta: "day." },
  { t: "done", blocks: [{ kind: "text", text: "Easy day." }], suggestions: ["Why?"], sources: [], tokens: 10 },
)) {
  const store = new LocalStore(path.join(mkdtempSync(path.join(tmpdir(), "coach-hub-")), "clink.db"));
  const asked: { path: string; body: unknown }[] = [];
  const ask: AskApi = async (p, body) => { asked.push({ path: p, body }); return p === "/api/ai/title" ? Response.json({ title: "Rest day" }) : answer(p, body); };
  const hub = new CoachHub({ items: () => store, ask, provider: async () => "claude-code", pollMs: 60_000 });
  const frames: EventFrame[] = [];
  return { store, hub, asked, frames, client: { send: (f: EventFrame) => frames.push(f) } };
}

const settle = async (hub: CoachHub, id: string) => {
  for (let i = 0; i < 50 && (await hub.getSession(id)).activeTurn; i++) await new Promise((r) => setTimeout(r, 5));
  await new Promise((r) => setTimeout(r, 5));
};

describe("Coach for phones", () => {
  it("numbers events under 2^31, growing from launch to launch", async () => {
    // Older C-LINK for Android reads `cursor` and `seq` as a 32-bit Int.
    expect(seqBase(Date.parse("2031-12-31T00:00:00Z"))).toBeLessThan(2 ** 31 - 1);
    expect(seqBase(Date.parse("2026-11-29T12:00:00Z"))).toBeGreaterThan(seqBase(Date.parse("2026-11-29T11:59:59Z")));
    const { hub } = setUp();
    const { id } = (await hub.createSession()).session;
    expect((await hub.getSession(id)).cursor).toBeLessThan(2 ** 31 - 1);
  });

  it("starts a restarted hub above every number the last launch used, even within the same second", async () => {
    const { store, hub, frames, client } = setUp();
    const seqFile = path.join(mkdtempSync(path.join(tmpdir(), "coach-seq-")), "coach-event-numbers.json");
    const ask: AskApi = async (p) => (p === "/api/ai/title" ? Response.json({ title: "Rest day" }) : lines(
      ...Array.from({ length: 300 }, () => ({ t: "text", delta: "a" })),
      { t: "done", blocks: [{ kind: "text", text: "a".repeat(300) }], suggestions: [], sources: [], tokens: 10 },
    ));
    const first = new CoachHub({ items: () => store, ask, provider: async () => "claude-code", pollMs: 60_000, seqFile });
    const { session } = await first.createSession();
    await first.subscribe(client, session.id, null);
    await first.send({ sessionId: session.id, clientMessageId: "m1", text: "Long answer, please" });
    await settle(first, session.id);
    const highest = Math.max(...frames.map((f) => f.seq));
    expect(frames.length).toBeGreaterThan(300);
    expect(JSON.parse(readFileSync(seqFile, "utf8")).reserved).toBeGreaterThan(highest);
    first.stop();

    // Restarted at once: the clock alone gives the same start, the saved number moves it past the last launch.
    const second = new CoachHub({ items: () => store, ask, provider: async () => "claude-code", pollMs: 60_000, seqFile });
    const cursor = (await second.getSession(session.id)).cursor;
    expect(cursor).toBeGreaterThan(highest);
    expect(cursor).toBeLessThan(2 ** 31 - 1);
    // A phone holding the last launch's cursor gets a snapshot, not this launch's events.
    expect((await second.subscribe(client, session.id, highest)).mode).toBe("snapshot");
    second.stop();
    hub.stop();
  });

  it("answers a phone's question, saves it as the Coach page does, and numbers every event", async () => {
    const { store, hub, asked, frames, client } = setUp();
    const { session } = await hub.createSession();
    expect((await hub.listSessions()).map((s) => s.id)).toEqual([session.id]);
    const sub = await hub.subscribe(client, session.id, null);
    expect(sub).toMatchObject({ mode: "snapshot", snapshot: { entries: [], activeTurn: null } });
    const start = sub.mode === "snapshot" ? sub.snapshot.cursor : 0;

    const { requestId } = await hub.send({ sessionId: session.id, clientMessageId: "m1", text: "How hard today?" });
    await settle(hub, session.id);

    // One numbering, no gaps, from the snapshot's cursor.
    expect(frames.map((f) => f.seq)).toEqual(frames.map((_, i) => start + i + 1));
    expect(frames.map((f) => f.event)).toEqual(expect.arrayContaining(["entry.appended", "turn.started", "turn.delta", "turn.completed"]));
    expect(frames.find((f) => f.event === "turn.started")!.data).toEqual({ requestId });

    // Saved in the page's own format, so the Coach page shows it.
    expect(store.get("coach.message", `${session.id}.0000`)).toMatchObject({ conversationId: session.id, n: 0, message: { from: "you", text: "How hard today?" } });
    expect(store.get("coach.message", `${session.id}.0001`)).toMatchObject({ n: 1, message: { from: "coach", blocks: [{ kind: "text", text: "Easy day." }] } });
    expect(store.get("coach.conversation", session.id)).toMatchObject({ suggestions: ["Why?"] });
    expect((await hub.getSession(session.id)).entries).toEqual([
      { kind: "message", role: "user", content: "How hard today?" },
      { kind: "message", role: "assistant", content: "Easy day." },
    ]);
    expect(asked[0]).toMatchObject({ path: "/api/coach", body: { text: "How hard today?", history: [] } });
    // The AI names a new conversation, as on the page.
    expect(store.get("coach.conversation", session.id)?.title).toBe("Rest day");
  });

  it("runs a resent message once and refuses a second question while answering", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const { hub } = setUp(async () => { await gate; return lines({ t: "done", blocks: [{ kind: "text", text: "Ok" }], suggestions: [], sources: [], tokens: 1 }); });
    const { session } = await hub.createSession();
    const first = await hub.send({ sessionId: session.id, clientMessageId: "same", text: "Hi" });
    expect(await hub.send({ sessionId: session.id, clientMessageId: "same", text: "Hi" })).toEqual(first);
    await expect(hub.send({ sessionId: session.id, clientMessageId: "other", text: "Again" })).rejects.toMatchObject({ code: "busy" });
    release();
    await settle(hub, session.id);
  });

  it("replays what a phone missed, and gives a snapshot for a cursor it no longer has", async () => {
    const { hub, client } = setUp();
    const { session } = await hub.createSession();
    const snap = await hub.subscribe(client, session.id, null);
    const cursor = snap.mode === "snapshot" ? snap.snapshot.cursor : -1;
    await hub.send({ sessionId: session.id, clientMessageId: "a", text: "Hi" });
    await settle(hub, session.id);
    const missed: EventFrame[] = [];
    expect(await hub.subscribe({ send: (f) => missed.push(f) }, session.id, cursor)).toEqual({ mode: "replay" });
    await new Promise((r) => setTimeout(r, 1));
    expect(missed[0].seq).toBe(cursor + 1);
    expect(await hub.subscribe(client, session.id, 5)).toMatchObject({ mode: "snapshot" });
  });

  it("passes on what the Coach page wrote, and starts the phone over when something was taken away", async () => {
    const { store, hub, frames, client } = setUp();
    const { session } = await hub.createSession();
    await hub.send({ sessionId: session.id, clientMessageId: "a", text: "Hi" });
    await settle(hub, session.id);
    await hub.subscribe(client, session.id, null);
    store.write([{ collection: "coach.message", id: `${session.id}.0002`, body: { conversationId: session.id, n: 2, at: 0, message: { id: "x", from: "you", text: "From the page" } } }]);
    await hub.check();
    expect(frames.at(-1)).toMatchObject({ event: "entry.appended", data: { index: 2, entry: { role: "user", content: "From the page" } } });

    const before = frames.at(-1)!.seq;
    store.write([{ collection: "coach.message", id: `${session.id}.0002`, deleted: true }]);
    await hub.check();
    // A skipped number: C-LINK asks for everything after its cursor, which is a snapshot now.
    expect(frames.at(-1)!.seq).toBe(before + 2);
    expect(await hub.subscribe(client, session.id, before)).toMatchObject({ mode: "snapshot", snapshot: { entries: [{ role: "user" }, { role: "assistant" }] } });
  });

  it("answers Coach's question with the choice's words and marks it answered", async () => {
    const { store, hub } = setUp();
    const id = "C1";
    store.write([
      { collection: "coach.conversation", id, body: { title: "Plan", startedAt: 0, updatedAt: 0 } },
      { collection: "coach.message", id: `${id}.0000`, body: { conversationId: id, n: 0, at: 0, message: { id: "q", from: "coach", blocks: [{ kind: "question", id: "Q1", title: "Which day?", options: [{ id: "sat", title: "Saturday", detail: "" }] }] } } },
    ]);
    expect((await hub.getSession(id)).entries[0]).toMatchObject({ kind: "coachPrompt", prompt: { promptId: "Q1", question: "Which day?", choices: [{ id: "sat", label: "Saturday" }] } });
    await hub.send({ sessionId: id, clientMessageId: "p", promptAnswer: { promptId: "Q1", choiceId: "sat" } });
    await settle(hub, id);
    expect(store.get("coach.message", `${id}.0001`)).toMatchObject({ message: { from: "you", text: "Saturday" } });
    expect((await hub.getSession(id)).entries[0]).toMatchObject({ prompt: { answer: "Saturday" } });
  });

  it("sends each tool's words once as it starts, and Coach's line between tools as thinking", async () => {
    // The phone's trail (CorosKit CoachTranscript) starts a step on each `turn.tool` call and shows the last line of
    // `turn.thinking`; the working card's own title ("Coach is on it") is not a tool.
    const working = (...steps: object[]) => ({ t: "working", card: { kind: "working", id: "working", title: "Coach is on it", steps } });
    const { hub, frames, client, store } = setUp(() => lines(
      working({ text: "Reading your question", done: false, live: true }),
      working({ text: "Reading your activities", done: false }),
      working({ text: "Reading your activities", done: true }, { text: "Putting it together", done: false, live: true }),
      working({ text: "Reading your activities", done: true }, { text: "Reading your sleep", done: false }),
      working({ text: "Reading your activities", done: true }, { text: "Reading your sleep", done: true }, { text: "Putting it together", done: false, live: true }),
      { t: "text", delta: "Easy day." },
      { t: "done", blocks: [{ kind: "text", text: "Easy day." }], suggestions: [], sources: [], tokens: 10 },
    ));
    const { session } = await hub.createSession();
    await hub.subscribe(client, session.id, null);
    await hub.send({ sessionId: session.id, clientMessageId: "a", text: "How am I?" });
    await settle(hub, session.id);
    const trail = frames.filter((f) => f.event === "turn.tool" || f.event === "turn.thinking").map((f) => [f.event, (f.data as { tool?: string; delta?: string }).tool ?? (f.data as { delta: string }).delta]);
    expect(trail).toEqual([
      ["turn.thinking", "Reading your question"],
      ["turn.tool", "Reading your activities"],
      ["turn.thinking", "\nPutting it together"],
      ["turn.tool", "Reading your sleep"],
      ["turn.thinking", "\nPutting it together"],
    ]);
    expect(frames.find((f) => f.event === "turn.tool")?.data).toMatchObject({ status: "call" });
    // The answer keeps the steps as the page keeps them ("Thought for N s"), without the line between tools.
    const saved = store.get("coach.message", `${session.id}.0001`) as { message: { thought?: { seconds: number; steps: { text: string }[] } } };
    expect(saved.message.thought?.steps.map((x) => x.text)).toEqual(["Reading your activities", "Reading your sleep"]);
    expect(saved.message.thought?.seconds).toBeGreaterThanOrEqual(1);
  });

  it("saves a failed answer as the page does, and says so", async () => {
    const { hub, frames, client, store } = setUp(() => lines({ t: "text", delta: "Hal" }, { t: "error", code: "model", message: "The AI refused." }));
    const { session } = await hub.createSession();
    await hub.subscribe(client, session.id, null);
    await hub.send({ sessionId: session.id, clientMessageId: "a", text: "Hi" });
    await settle(hub, session.id);
    expect(frames.at(-1)).toMatchObject({ event: "turn.failed", data: { message: "The AI refused." } });
    expect(store.get("coach.message", `${session.id}.0001`)).toMatchObject({ message: { blocks: [{ kind: "text", text: "Hal" }, { kind: "failed", text: "The AI refused." }] } });
  });

  it("deletes a conversation for every device", async () => {
    const { hub, store } = setUp();
    const { session } = await hub.createSession();
    await hub.send({ sessionId: session.id, clientMessageId: "a", text: "Hi" });
    await settle(hub, session.id);
    await hub.deleteSession(session.id);
    expect(store.get("coach.conversation", session.id)).toBeUndefined();
    expect(store.list("coach.message")).toHaveLength(0);
    await expect(hub.getSession(session.id)).rejects.toMatchObject({ code: "not_found" });
  });
});

describe("a conversation as the phone reads it", () => {
  it("keeps words, questions and notes, and lists cards by title", () => {
    expect(conversationEntries([
      { id: "1", from: "you", text: "Look", files: ["plan.pdf"] },
      { id: "2", from: "coach", blocks: [
        { kind: "text", text: "First." }, { kind: "text", text: "Second." },
        { kind: "workout", id: "w", eyebrow: "Tomorrow", title: "Easy 8 km" },
        { kind: "note", id: "n", note: "remembered", text: "Knee is sore" },
        { kind: "working", id: "k", title: "Reading", steps: [] },
      ] },
      { nonsense: true },
    ])).toEqual([
      { kind: "message", role: "user", content: "Look", attachment: { label: "plan.pdf" } },
      { kind: "message", role: "assistant", content: "First.\n\nSecond." },
      { kind: "coachChart", preview: { title: "Tomorrow · Easy 8 km" } },
      { kind: "toolNotice", message: "Knee is sore" },
    ]);
  });
});

it("never reports a completed phone turn for an unrepresentable reply", async () => {
  const { hub, client, frames, store } = setUp(() => lines({ t: "done", blocks: [{ kind: "text", text: "界".repeat(90_000) }] }));
  try {
    const { session } = await hub.createSession();
    await hub.subscribe(client, session.id, null);
    await hub.send({ sessionId: session.id, clientMessageId: "large", text: "Build a plan" });
    await settle(hub, session.id);
    expect(frames.some((f) => f.event === "turn.failed")).toBe(true);
    expect(frames.some((f) => f.event === "turn.completed")).toBe(false);
    expect(store.get("coach.message", session.id + ".0001")).toBeUndefined();
  } finally { hub.stop(); store.close(); }
});

it("accepts a concurrent retry once and doesn't overwrite a slot claimed on desktop", async () => {
  let release!: (response: Response) => void;
  const wait = new Promise<Response>((resolve) => { release = resolve; });
  const { hub, store, frames, client } = setUp(() => wait);
  try {
    const { session } = await hub.createSession();
    const request = { sessionId: session.id, clientMessageId: "one", text: "New run?" };
    const [first, second] = await Promise.all([hub.send(request), hub.send(request)]);
    expect(second).toEqual(first);
    await hub.subscribe(client, session.id, null);
    const id = session.id + ".0001";
    const desktop = { conversationId: session.id, n: 1, at: 4, message: { id: "other", from: "you", text: "Desktop question" } };
    store.write([{ collection: "coach.message", id, body: desktop }]);
    release(lines({ t: "done", blocks: [{ kind: "text", text: "Late answer" }] }));
    await settle(hub, session.id);
    expect(store.get("coach.message", id)).toEqual(desktop);
    expect(frames.some((f) => f.event === "turn.failed")).toBe(true);
  } finally { hub.stop(); store.close(); }
});

it("answers a phone even when an earlier card can't be unpacked, leaving only that message out of the history", async () => {
  const { store, hub, asked } = setUp();
  const id = "C2";
  store.write([
    { collection: "coach.conversation", id, body: { title: "Plan", startedAt: 0, updatedAt: 0 } },
    { collection: "coach.message", id: `${id}.0000`, body: { conversationId: id, n: 0, at: 0, message: { id: "a", from: "you", text: "Plan my week" } } },
    // Packed, but damaged: its preview doesn't match what it holds.
    { collection: "coach.message", id: `${id}.0001`, body: { conversationId: id, n: 1, at: 0, message: { id: "b", from: "coach", blocks: [{ kind: "workout", id: "w" }], packedBlocks: { deflateV1: "eJyLjgUAARUAuQ==", bytes: 2 } } } },
    { collection: "coach.message", id: `${id}.0002`, body: { conversationId: id, n: 2, at: 0, message: { id: "c", from: "coach", blocks: [{ kind: "text", text: "Done." }] } } },
  ]);
  await hub.send({ sessionId: id, clientMessageId: "m", text: "And today?" });
  await settle(hub, id);
  expect(asked.find((a) => a.path === "/api/coach")?.body).toMatchObject({ history: [{ id: "a" }, { id: "c" }] });
  expect(store.get("coach.message", `${id}.0003`)).toMatchObject({ message: { from: "you", text: "And today?" } });
  expect(store.get("coach.message", `${id}.0004`)).toMatchObject({ message: { from: "coach" } });
});
