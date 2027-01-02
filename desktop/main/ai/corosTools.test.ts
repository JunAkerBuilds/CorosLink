import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { COROS_AUTO_ON, COROS_DECEMBER_TOOLS, COROS_READ_TOOLS } from "./corosTools";
import { McpHub, type McpServerView } from "./mcp";
import { McpStore, type McpServerConfig } from "./mcpStore";
import { AIVault } from "./vault";

const KEPT = [
  "querySportRecords", "queryActivityLapData", "queryCustomActivityLapData", "downloadActivityFitFiles", "queryActivityFitFileDownloadUrls",
  "queryDailyHealthData", "querySleepOverview", "querySleepHrv", "queryHealthCheckTimeSeries", "queryStressTimeSeries", "queryMenstruationCycles",
  "queryTrainingSchedule", "queryTrainingPlanLibrary", "queryTrainingPlanDetails", "createTrainingPlan", "updateTrainingPlan", "queryWorkoutLibrary",
  "queryWorkoutDetails", "createSingleWorkout", "updateWorkoutDetails", "scheduleWorkout", "createScheduledWorkout", "queryScheduledWorkoutDetails",
  "updateScheduledWorkout", "uploadRouteFile", "queryUserInfo", "queryDevices",
];
const GONE = ["getActivityDetail", "queryAvgHeartRate", "queryFitnessAssessmentOverview", "queryRecoveryStatus", "queryRestingHeartRate", "queryStressLevel", "queryTrainingLoadAssessment"];
const NOVEMBER = [...KEPT, ...GONE];
const DECEMBER = [...KEPT, ...COROS_DECEMBER_TOOLS];
const WRITES = ["saveWeight", "uploadActivityFile", "submitFeedback"];
const NEW_READS = COROS_DECEMBER_TOOLS.filter((n) => !WRITES.includes(n));
const BEFORE = Date.UTC(2026, 10, 20), AFTER = Date.UTC(2026, 11, 20);
const COROS = "https://mcpeu.coros.com/mcp";

const hubs: McpHub[] = [];
afterEach(async () => { vi.restoreAllMocks(); await Promise.all(hubs.splice(0).map((h) => h.closeAll())); });

/** What the server answers tools/list with, page by page; an Error fails the page. */
type Pages = { tools: string[]; next?: string }[] | Error;

/** The real hub and store on a fake server at `url`; `list` is its tools, changed as the test goes. */
async function setup(saved: Partial<McpServerConfig> & { names?: string[] } = {}, url = COROS, name = "COROS") {
  const folder = mkdtempSync(path.join(tmpdir(), "clink-coros-tools-"));
  const vault = new AIVault(folder, { encrypt: async (t) => Buffer.from(t), decrypt: async (b) => ({ text: b.toString(), stale: false }) });
  const state: { pages: Pages } = { pages: [{ tools: DECEMBER }] };
  let store = new McpStore(folder, vault);
  const open = () => {
    const hub = new McpHub(store, { openExternal: () => {} });
    hubs.push(hub);
    vi.spyOn(hub as unknown as { transportFor: () => Promise<unknown> }, "transportFor").mockImplementation(async () => {
      const [mine, theirs] = InMemoryTransport.createLinkedPair();
      const server = new Server({ name: "fake", version: "1" }, { capabilities: { tools: { listChanged: true } } });
      server.setRequestHandler(ListToolsRequestSchema, async (request) => {
        if (state.pages instanceof Error) throw state.pages;
        const at = request.params?.cursor ? Number(request.params.cursor) : 0;
        const page = state.pages[at];
        return { tools: page.tools.map((n) => ({ name: n, inputSchema: { type: "object" as const } })), ...(page.next ? { nextCursor: page.next } : {}) };
      });
      await server.connect(theirs);
      return { transport: mine, stderr: () => "" };
    });
    return hub;
  };
  let hub = open();
  const add = async () => (await store.add({ name, transport: "http", url, auth: "oauth" })).id;
  let id = await add();
  const { names, ...rest } = saved;
  Object.assign(store.get(id)!, rest, names ? { known: names.map((n) => ({ name: n, description: "" })) } : {});
  store.update(id, {});
  const post = async (action: string, body: object = {}) => {
    const r = await hub.answer(new Request(`http://app/api/desktop/mcp/${action}`, { method: "POST", body: JSON.stringify({ id, ...body }) }));
    return ((await r.json()) as { servers: McpServerView[] }).servers.find((s) => s.id === id)!;
  };
  return {
    state, post,
    connect: () => post("connect"),
    on: () => [...store.get(id)!.on].sort(),
    news: () => store.get(id)!.news,
    /** C-LINK quit and opened again: what was saved is read back. */
    restart: async () => { await hub.closeAll(); store = new McpStore(folder, vault); hub = open(); },
    again: async () => { await post("remove"); id = await add(); },
  };
}
const sorted = (...names: (readonly string[])[]) => names.flat().sort();

describe("COROS's tool lists", () => {
  it("are as its guide has them, with nothing that writes among the ones that read", () => {
    expect([NOVEMBER.length, KEPT.length, DECEMBER.length]).toEqual([34, 27, 39]);
    expect(COROS_READ_TOOLS.size).toBe(28);
    expect([...COROS_AUTO_ON].sort()).toEqual(sorted(NEW_READS));
    expect(DECEMBER.filter((n) => !COROS_READ_TOOLS.has(n)).sort()).toEqual(sorted(WRITES, [
      "createTrainingPlan", "updateTrainingPlan", "createSingleWorkout", "updateWorkoutDetails", "scheduleWorkout", "createScheduledWorkout", "updateScheduledWorkout", "uploadRouteFile",
    ]));
    expect([...COROS_READ_TOOLS].filter((n) => !DECEMBER.includes(n))).toEqual([]);
  });
});

describe("new COROS tools", () => {
  it("that read come on when every tool was on and the list goes from 34 to 39, and the ones that write stay off", async () => {
    const c = await setup({ names: NOVEMBER, on: NOVEMBER, added: BEFORE });
    const view = await c.connect();
    expect(c.on()).toEqual(sorted(KEPT, NEW_READS));
    expect(c.news()?.added.slice().sort()).toEqual(sorted(COROS_DECEMBER_TOOLS));
    expect(view.news?.on.slice().sort()).toEqual(sorted(NEW_READS));
    expect(view.tools.find((t) => t.name === "saveWeight")).toMatchObject({ on: false, writes: true });
    expect(view.tools.find((t) => t.name === "queryRoutes")).not.toHaveProperty("writes");
    // Read once, the note is gone for good.
    expect((await c.post("seen")).news).toBeUndefined();
    await c.restart();
    expect((await c.connect()).news).toBeUndefined();
  });

  it("come on once for someone already at 27 of 39, and one switched off afterwards stays off", async () => {
    const c = await setup({ names: DECEMBER, on: KEPT, added: BEFORE });
    await c.connect();
    expect(c.on()).toEqual(sorted(KEPT, NEW_READS));
    await c.post("tools", { tool: "queryRoutes", on: false });
    await c.restart();
    await c.connect();
    expect(c.on()).not.toContain("queryRoutes");
    // All twelve off again is a pick now, not something to repair.
    for (const tool of NEW_READS) await c.post("tools", { tool, on: false });
    await c.restart();
    await c.connect();
    expect(c.on()).toEqual(sorted(KEPT));
  });

  it("stay off, with a note, when some tools were off", async () => {
    const on = KEPT.filter((n) => n !== "queryDevices");
    for (const names of [NOVEMBER, DECEMBER]) {
      const c = await setup({ names, on, added: BEFORE });
      await c.connect();
      expect(c.on()).toEqual(sorted(on));
      expect(c.news()).toEqual({ added: expect.arrayContaining([...COROS_DECEMBER_TOOLS]), on: [] });
    }
  });

  it("aren't repaired on a server added after COROS's change, where leaving them off was a pick", async () => {
    const c = await setup({ names: DECEMBER, on: KEPT, added: AFTER });
    expect((await c.connect()).news).toBeUndefined();
    expect(c.on()).toEqual(sorted(KEPT));
  });

  it("that C-LINK doesn't know, or that write, stay off", async () => {
    const c = await setup({ names: KEPT, on: KEPT, added: BEFORE });
    c.state.pages = [{ tools: [...KEPT, "queryBrandNew", "saveWeight", "queryRoutes"] }];
    const view = await c.connect();
    expect(c.on()).toEqual(sorted(KEPT, ["queryRoutes"]));
    expect(view.tools.find((t) => t.name === "queryBrandNew")).toMatchObject({ on: false, writes: true });
    expect(c.news()).toEqual({ added: ["queryBrandNew", "saveWeight", "queryRoutes"], on: ["queryRoutes"] });
  });

  it("that were switched off don't come on when COROS drops them and brings them back", async () => {
    const all = DECEMBER.filter((n) => n !== "queryRoutes");
    const c = await setup({ names: DECEMBER, on: all, added: BEFORE });
    c.state.pages = [{ tools: all }];
    await c.connect();
    c.state.pages = [{ tools: DECEMBER }];
    await c.connect();
    expect(c.on()).toEqual(sorted(all));
  });

  it("don't come from a list that failed, was cut short or was empty", async () => {
    const c = await setup({ names: NOVEMBER, on: NOVEMBER, added: BEFORE });
    for (const pages of [new Error("busy"), [{ tools: [] }], [{ tools: KEPT.slice(0, 9), next: "1" }, { tools: ["queryRoutes"], next: "1" }]] as Pages[]) {
      c.state.pages = pages;
      await c.connect();
      expect(c.on()).toEqual(sorted(NOVEMBER));
      expect(c.news()).toBeUndefined();
    }
    // The whole list, over two pages, is one change.
    c.state.pages = [{ tools: KEPT, next: "1" }, { tools: [...COROS_DECEMBER_TOOLS] }];
    await c.connect();
    expect(c.on()).toEqual(sorted(KEPT, NEW_READS));
  });

  it("stay off on any other server, one named COROS too", async () => {
    for (const url of ["https://mcp.example.com/mcp", "https://mcpeu.coros.com.evil.example/mcp", "http://mcpeu.coros.com/mcp"]) {
      for (const [names, on] of [[NOVEMBER, NOVEMBER], [DECEMBER, KEPT]]) {
        const c = await setup({ names, on, added: BEFORE }, url, "COROS");
        const view = await c.connect();
        expect(c.on()).toEqual(sorted(KEPT));
        expect(view.news).toBeUndefined();
        expect(view.tools.some((t) => t.writes)).toBe(false);
      }
    }
  });

  it("start off when the server is removed and added again", async () => {
    const c = await setup({ names: NOVEMBER, on: NOVEMBER, added: BEFORE });
    await c.connect();
    await c.again();
    for (let i = 0; i < 2; i++) {
      expect((await c.connect()).news).toBeUndefined();
      expect(c.on()).toEqual([]);
    }
  });

  it("keep the athlete's picks through signing out and back in", async () => {
    const c = await setup({ names: DECEMBER, on: KEPT, added: BEFORE });
    await c.connect();
    await c.post("tools", { tool: "queryMapMarkers", on: false });
    const picked = c.on();
    await c.post("signout");
    expect(c.on()).toEqual(picked);
    await c.restart();
    await c.connect();
    expect(c.on()).toEqual(picked);
  });
});
