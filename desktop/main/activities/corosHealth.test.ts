// The COROS MCP health service against a fake store and a fake COROS server: when it runs, what it asks, and whose
// nights and days it leaves alone.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { CorosRegion } from "../ai/corosMcp";
import { CorosHealth, type CorosMcpAccess, type HealthStore } from "./corosHealth";
import type { ToolSchema } from "./corosHealthParse";

type Body = Record<string, unknown>;

class FakeStore implements HealthStore {
  items = new Map<string, Body | null>();
  writes = 0;
  get(c: string, id: string) { return this.items.get(`${c}/${id}`) ?? undefined; }
  known(c: string, id: string) { return this.items.has(`${c}/${id}`); }
  write(changes: readonly { collection: string; id: string; body?: object }[]) {
    this.writes++;
    for (const ch of changes) this.items.set(`${ch.collection}/${ch.id}`, JSON.parse(JSON.stringify(ch.body)) as Body);
  }
}

const RANGE = { properties: { startDate: { type: "string", description: "yyyyMMdd" }, endDate: { type: "string", description: "yyyyMMdd" } } };
const TOOLS: ToolSchema[] = [
  { name: "querySleepOverview", inputSchema: RANGE },
  { name: "querySleepHrv", inputSchema: RANGE },
  { name: "queryRestingHeartRate", inputSchema: RANGE },
  { name: "queryDailyHealthData", inputSchema: { properties: { days: { type: "integer" } } } },
  { name: "createScheduledWorkout", inputSchema: {} },
];

const ANSWERS: Record<string, string> = {
  querySleepOverview: "2026-10-20\nSleep Score: 62\nMain Sleep (asleep): 5h 56min\nMain Sleep Window: 2026-10-20 00:57 - 2026-10-20 08:29",
  querySleepHrv: "2026-10-20:\n  HRV Avg: 83 ms\n2026-10-21:\n  HRV Avg: 80 ms",
  queryRestingHeartRate: "2026-10-20: 52 bpm\n2026-10-21: 51 bpm",
  queryDailyHealthData: "2026-10-21\nSteps: 9,000",
};

function setup(over: Partial<{ local: boolean; server: boolean; enabled: boolean; signedIn: boolean; answer: (tool: string, args: Body) => { text: string; isError: boolean } | Error }> = {}) {
  const store = new FakeStore();
  const calls: { tool: string; args: Body }[] = [];
  const opened: string[] = [];
  const state = { local: over.local ?? false, server: over.server ?? true, enabled: over.enabled ?? true, signedIn: over.signedIn ?? true, region: "us" as CorosRegion };
  const mcp: CorosMcpAccess = {
    server: () => (state.server ? { id: "coros", name: "COROS", enabled: state.enabled, region: state.region } : undefined),
    signedIn: async () => state.signedIn,
    tools: async () => TOOLS,
    call: async (_id, tool, args) => {
      calls.push({ tool, args });
      const a = over.answer?.(tool, args) ?? { text: ANSWERS[tool] ?? "", isError: false };
      if (a instanceof Error) throw a;
      return a;
    },
    add: async (region) => { state.server = true; state.region = region; opened.push(`add ${region}`); return "coros"; },
    enable: () => { state.enabled = true; },
    signIn: async () => { opened.push("signin"); state.signedIn = true; },
  };
  const folder = mkdtempSync(path.join(tmpdir(), "clink-coros-health-"));
  const make = () => new CorosHealth({ store: () => store, localMode: () => state.local, mcp, stateFile: path.join(folder, "state.json"), now: () => new Date(2026, 9, 21, 9, 0), timeZone: "UTC" });
  return { store, calls, opened, state, health: make(), make };
}

describe("COROS health runs", () => {
  it("never in Local mode, and never without COROS MCP added, on, or signed in; a run never opens a sign-in", async () => {
    for (const [over, state] of [[{ local: true }, "localMode"], [{ server: false }, "noServer"], [{ enabled: false }, "off"]] as const) {
      const { health, calls, opened } = setup(over);
      expect((await health.run()).state).toBe(state);
      expect(calls).toEqual([]);
      expect(opened).toEqual([]);
    }
    const signedOut = setup({ signedIn: false });
    expect((await signedOut.health.current()).state).toBe("signin");
    const expired = setup({ answer: () => Object.assign(new Error("Sign in to use it."), { signin: true }) });
    expect((await expired.health.run()).state).toBe("signin");
    expect(expired.opened).toEqual([]);
  });

  it("reads four weeks the first time and one after, only the health tools, writing nights and days", async () => {
    const { health, calls, store, make } = setup();
    const first = await health.run();
    expect(first).toMatchObject({ state: "idle", nights: 1, days: 2 });
    expect(calls.filter((c) => c.tool === "querySleepOverview").map((c) => c.args)).toEqual([
      { startDate: "20261015", endDate: "20261021" }, { startDate: "20261008", endDate: "20261014" },
      { startDate: "20261001", endDate: "20261007" }, { startDate: "20260924", endDate: "20260930" },
    ]);
    // A tool that only takes "the last n days" is asked once.
    expect(calls.filter((c) => c.tool === "queryDailyHealthData").map((c) => c.args)).toEqual([{ days: 7 }]);
    expect(calls.some((c) => c.tool === "createScheduledWorkout")).toBe(false);
    expect(store.get("health.night", "2026-10-20")).toMatchObject({ totalMinutes: 356, score: 62 });
    expect(store.get("health.day", "2026-10-20")).toEqual({ day: { year: 2026, month: 10, day: 20 }, sleepMinutes: 356, sleepScore: 62, hrv: 83, restingHR: 52 });
    expect(store.get("health.day", "2026-10-21")).toEqual({ day: { year: 2026, month: 10, day: 21 }, hrv: 80, restingHR: 51, steps: 9000 });

    // The state is kept: the next run, even after a restart, asks for one week.
    calls.length = 0;
    await make().run();
    expect(calls.filter((c) => c.tool === "querySleepOverview")).toHaveLength(1);
  });

  it("leaves the phone's and the watch's nights alone, fills only what their days lack, and keeps its own current", async () => {
    const { health, store } = setup();
    store.items.set("health.night/2026-10-20", { day: { year: 2026, month: 10, day: 20 }, totalMinutes: 360, stages: [{ start: 1, end: 2, stage: "deep" }] });
    store.items.set("health.day/2026-10-20", { day: { year: 2026, month: 10, day: 20 }, steps: 7000, hrv: 85 });
    await health.run();
    expect(store.get("health.night", "2026-10-20")).toEqual({ day: { year: 2026, month: 10, day: 20 }, totalMinutes: 360, stages: [{ start: 1, end: 2, stage: "deep" }] });
    expect(store.get("health.day", "2026-10-20")).toEqual({ day: { year: 2026, month: 10, day: 20 }, steps: 7000, hrv: 85, sleepMinutes: 356, sleepScore: 62, restingHR: 52 });

    // Its own day, as COROS's figure settles, is brought up to date.
    ANSWERS.queryRestingHeartRate = "2026-10-20: 52 bpm\n2026-10-21: 49 bpm";
    await health.run();
    expect(store.get("health.day", "2026-10-21")).toMatchObject({ restingHR: 49 });
    ANSWERS.queryRestingHeartRate = "2026-10-20: 52 bpm\n2026-10-21: 51 bpm";

    // Once the phone writes its own body over it, that day is the phone's.
    store.items.set("health.day/2026-10-21", { day: { year: 2026, month: 10, day: 21 }, restingHR: 48 });
    await health.run();
    expect(store.get("health.day", "2026-10-21")).toEqual({ day: { year: 2026, month: 10, day: 21 }, restingHR: 48, hrv: 80, steps: 9000 });
  });

  it("doesn't bring back a night deleted here", async () => {
    const { health, store } = setup();
    store.items.set("health.night/2026-10-20", null);
    await health.run();
    expect(store.get("health.night", "2026-10-20")).toBeUndefined();
  });

  it("doesn't bring back its own night after it was deleted here", async () => {
    const { health, store, make } = setup();
    await health.run();
    expect(store.get("health.night", "2026-10-20")).toBeDefined();
    store.items.set("health.night/2026-10-20", null);
    await make().run();
    expect(store.get("health.night", "2026-10-20")).toBeUndefined();
  });

  it("stops at COROS's warning of too many calls and keeps nothing from the run", async () => {
    const { health, store, calls } = setup({ answer: (tool) => (tool === "querySleepHrv" ? { text: "Tool call anomalies detected. High risk of session context pollution.", isError: false } : { text: ANSWERS[tool], isError: false }) });
    const status = await health.run();
    expect(status.state).toBe("failed");
    expect(status.problem).toMatch(/turned the request away/);
    expect(store.writes).toBe(0);
    expect(calls.at(-1)?.tool).toBe("querySleepHrv");
  });

  it("goes on past a tool that fails, and says why the server can't be reached", async () => {
    const { health, store } = setup({ answer: (tool) => (tool === "querySleepHrv" ? { text: "internal error", isError: true } : { text: ANSWERS[tool], isError: false }) });
    expect((await health.run()).state).toBe("idle");
    expect(store.get("health.day", "2026-10-20")).not.toHaveProperty("hrv");
    const down = setup({ answer: () => new Error("fetch failed") });
    expect(await down.health.run()).toMatchObject({ state: "failed", problem: expect.stringMatching(/couldn't be reached/) });
  });
});

describe("Connecting COROS MCP", () => {
  const ask = (health: CorosHealth, body?: object) =>
    health.answer(new Request("clink://app/api/desktop/coros-health", body ? { method: "POST", body: JSON.stringify(body) } : {})).then(async (r) => ({ status: r.status, body: (await r.json()) as Body }));

  it("adds COROS's server for the region, signs in on the athlete's click, then reads", async () => {
    const { health, opened, store } = setup({ server: false, signedIn: false });
    expect((await ask(health)).body.state).toBe("noServer");
    expect((await ask(health, { action: "connect" })).status).toBe(502);
    const done = await ask(health, { action: "connect", region: "eu" });
    expect(opened).toEqual(["add eu", "signin"]);
    expect(done.body).toMatchObject({ state: "idle", region: "eu" });
    expect(store.get("health.night", "2026-10-20")).toBeDefined();
  });

  it("does nothing in Local mode", async () => {
    const { health, opened } = setup({ local: true, server: false });
    expect((await ask(health, { action: "connect", region: "us" })).body.state).toBe("localMode");
    expect(opened).toEqual([]);
  });
});
