import { existsSync, mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseActivities } from "@/server/hub/activities";
import { TrainingHub } from "@/server/hub/client";
import { LocalStore } from "../localStore";
import { CorosImport } from "./corosImport";
import { ActivityRules } from "./duplicates";

const FIT = readFileSync(path.join(__dirname, "..", "watch", "engine", "fixtures", "sport-record-synthetic.fit"));
const REFERENCE_EPOCH = 978_307_200;
const UNIX = 1_793_307_200;
const SESSION = { accessToken: "token", userId: "42", regionId: "1", baseURL: "https://teamapi.coros.com" };

// A run as COROS's list sends it: the id as text, calories in thousandths of a kcal.
const listed = (over: Record<string, unknown> = {}) => ({
  labelId: "481944391810842725", name: "Morning Run", sportType: 100, startTime: UNIX, totalTime: 2460, workoutTime: 2400,
  distance: 8012, avgHr: 151, maxHr: 175, calorie: 612000, trainingLoad: 88, ascent: 23, ...over,
});

function setup(options: { list?: unknown[]; localMode?: boolean; signedIn?: boolean; fit?: "ok" | "fail"; expired?: boolean; detail?: () => Promise<Record<string, unknown> | null>; log?: (line: string) => void; renew?: (deadToken: string) => Promise<unknown> } = {}) {
  const folder = mkdtempSync(path.join(tmpdir(), "clink-import-"));
  const fitFolder = path.join(folder, "watch", "fit");
  mkdirSync(fitFolder, { recursive: true });
  const store = new LocalStore(path.join(folder, "clink.db"));
  store.attachRules(new ActivityRules(store, { fitFolder, ledger: path.join(folder, "activity-merges.json") }));
  if (options.signedIn !== false) store.write([{ collection: "hub.session", id: "me", body: SESSION }]);
  const calls: string[] = [];
  const state = { list: options.list ?? [listed()], fit: options.fit ?? "ok", localMode: options.localMode ?? false, nowMs: (UNIX + 86_400) * 1000 };
  const fetchImpl = (async (input: URL | RequestInfo, init?: RequestInit) => {
    const url = new URL(String(input));
    calls.push(url.pathname);
    if (url.hostname === "oss.coros.com") return state.fit === "ok" ? new Response(FIT) : new Response("gone", { status: 404 });
    if (options.expired && init?.headers && new Headers(init.headers).get("accesstoken") !== "token-2") return Response.json({ result: "0101", message: "token expired" });
    if (url.pathname === "/activity/query") return Response.json({ result: "0000", data: { dataList: state.list } });
    if (url.pathname === "/activity/detail/download") return Response.json({ result: "0000", data: { fileUrl: "https://oss.coros.com/a.fit" } });
    return Response.json({ result: "9999" });
  }) as typeof fetch;
  const importer = new CorosImport({
    store: () => store, localMode: () => state.localMode, fitFolder, stateFile: path.join(folder, "coros-import.json"),
    hub: new TrainingHub(fetchImpl), fetch: fetchImpl, now: () => new Date(state.nowMs), ...(options.detail ? { detail: options.detail } : {}), ...(options.log ? { log: options.log } : {}), ...(options.renew ? { renew: options.renew } : {}),
  });
  return { store, importer, calls, fitFolder, state };
}

describe("activities from the COROS account", () => {
  it("reads COROS's list, the id only as exact text", () => {
    const [a] = parseActivities({ dataList: [listed()] });
    expect(a).toEqual({ id: "481944391810842725", name: "Morning Run", sportType: 100, startTime: UNIX, durationSeconds: 2400, distanceMeters: 8012,
      averageHR: 151, maxHR: 175, calories: 612, trainingLoad: 88, elevationGain: 23 });
    // An id past a safe integer has already lost digits as a JSON number: it is left out, never guessed.
    expect(parseActivities({ dataList: [listed({ labelId: 481944391810842725 })] })).toEqual([]);
    expect(parseActivities({ dataList: [listed({ labelId: 12345 })] })[0].id).toBe("12345");
    expect(parseActivities({ dataList: [listed({ startTime: 0 }), listed({ sportType: undefined })] })).toEqual([]);
  });

  it("brings a new activity in under COROS's id, with its detail from the FIT file, and nothing twice", async () => {
    const { store, importer, fitFolder } = setup();
    expect(await importer.run()).toMatchObject({ state: "idle", added: 1 });
    expect(store.get("activity", "481944391810842725")).toMatchObject({ id: "481944391810842725", name: "Morning Run", sport: "run", sportCode: 100,
      start: UNIX - REFERENCE_EPOCH, durationSeconds: 2400, distanceMeters: 8012, calories: 612 });
    expect(store.get("activity.detail", "481944391810842725")).toBeDefined();
    expect(existsSync(path.join(fitFolder, "481944391810842725.fit"))).toBe(true);
    const cursor = store.cursor;
    expect(await importer.run()).toMatchObject({ state: "idle", added: 0 });
    expect(store.cursor).toBe(cursor);
  });

  it("asks COROS nothing in Local mode, or when not signed in", async () => {
    const local = setup({ localMode: true });
    expect(await local.importer.run()).toMatchObject({ state: "localMode", added: 0 });
    expect(local.calls).toEqual([]);
    const out = setup({ signedIn: false });
    expect(await out.importer.run()).toMatchObject({ state: "signedOut" });
    expect(out.calls).toEqual([]);
  });

  it("stops as signed out when COROS has ended the session", async () => {
    const { importer, store } = setup({ expired: true });
    expect(await importer.run()).toMatchObject({ state: "signedOut", added: 0 });
    expect(store.list("activity")).toEqual([]);
  });

  it("doesn't send an ended session's token again, until the athlete signs in anew", async () => {
    const lines: string[] = [];
    const { importer, store, calls } = setup({ expired: true, log: (line) => lines.push(line) });
    await importer.run();
    // Said once in Error logs, with what COROS answered.
    expect(lines).toEqual(["COROS import: COROS ended the Training Hub session (COROS 0101). Sign in again on Connections."]);
    const asked = calls.length;
    // The page reading the status, and the next tick, ask COROS nothing.
    expect(importer.current()).toMatchObject({ state: "signedOut" });
    expect(await importer.run()).toMatchObject({ state: "signedOut" });
    expect(calls.length).toBe(asked);
    expect(lines).toHaveLength(1);
    // A new sign-in is a new token: that one is tried.
    store.write([{ collection: "hub.session", id: "me", body: { ...SESSION, accessToken: "token-2" } }]);
    expect(importer.current().state).toBe("running");
    await importer.run();
    expect(calls.length).toBeGreaterThan(asked);
  });

  it("signs in again with the saved login when COROS ends the session, and lists again with the new one", async () => {
    const renewed: string[] = [];
    const { importer, store } = setup({ expired: true, renew: async (dead) => {
      renewed.push(dead);
      store.write([{ collection: "hub.session", id: "me", body: { ...SESSION, accessToken: "token-2" } }]);
    } });
    expect(await importer.run()).toMatchObject({ state: "idle", added: 1 });
    expect(renewed).toEqual([SESSION.accessToken]);
  });

  it("leaves a phone's copy alone, and a phone pushing the same id later updates the one activity", async () => {
    const { store, importer, calls } = setup();
    store.write([{ collection: "activity", id: "481944391810842725", body: { id: "481944391810842725", name: "From the phone", sport: "run", start: UNIX - REFERENCE_EPOCH } }]);
    expect(await importer.run()).toMatchObject({ added: 0 });
    expect(calls).not.toContain("/activity/detail/download");
    expect(store.get("activity", "481944391810842725")).toMatchObject({ name: "From the phone" });

    const fresh = setup();
    await fresh.importer.run();
    await fresh.store.handle(new Request("http://x/api/v1/me/sync", { method: "POST", headers: { Authorization: `Bearer ${fresh.store.token}` },
      body: JSON.stringify({ changes: [{ collection: "activity", id: "481944391810842725", body: { id: "481944391810842725", name: "Renamed", sport: "run", start: UNIX - REFERENCE_EPOCH } }] }) }));
    expect(fresh.store.list("activity").map((a) => a.id)).toEqual(["481944391810842725"]);
  });

  it("merges with the watch's copy of the same run, keeping COROS's id", async () => {
    const { store, importer } = setup();
    const watch = { id: `coros-${UNIX + 30}-0`, name: "Run", sport: "run", sportCode: 100, start: UNIX + 30 - REFERENCE_EPOCH, durationSeconds: 2398, averageCadence: 172 };
    store.write([{ collection: "activity", id: watch.id, body: watch }]);
    await importer.run();
    expect(store.list("activity").map((a) => a.id)).toEqual(["481944391810842725"]);
    expect(store.get("activity", "481944391810842725")).toMatchObject({ name: "Morning Run", averageCadence: 172 });
  });

  it("never brings back an activity deleted here, and leaves out a start-and-stop", async () => {
    const { store, importer } = setup({ list: [listed(), listed({ labelId: "7", startTime: UNIX + 7200, totalTime: 20, workoutTime: 20 })] });
    store.write([{ collection: "activity", id: "481944391810842725", body: { id: "481944391810842725", sport: "run" } }]);
    store.write([{ collection: "activity", id: "481944391810842725", deleted: true } as never]);
    expect(await importer.run()).toMatchObject({ added: 0 });
    expect(store.list("activity")).toEqual([]);
  });

  it("gets the FIT of a strength workout the phone sent without sets once, for the watch's sets", async () => {
    const sets = [{ startS: 0, durationS: 211, reps: 26, category: 29 }];
    const { store, importer, calls, fitFolder } = setup({ list: [listed({ sportType: 402, name: "Strength", distance: 0 })], detail: async () => ({ laps: [], sets }) });
    const id = "481944391810842725", phoneDetail = { laps: [{ n: 1, durationS: 1261 }] };
    store.write([{ collection: "activity", id, body: { id, name: "Strength", sport: "strength", sportCode: 402, start: UNIX - REFERENCE_EPOCH } }, { collection: "activity.detail", id, body: phoneDetail }]);
    await importer.run();
    expect(store.get("activity.detail", id)).toEqual({ ...phoneDetail, sets });
    expect(existsSync(path.join(fitFolder, `${id}.fit`))).toBe(true);
    const asked = calls.filter((c) => c === "/activity/detail/download").length;
    expect(asked).toBe(1);
    await importer.run();
    expect(calls.filter((c) => c === "/activity/detail/download").length).toBe(asked);
  });

  it("leaves a phone's run detail alone", async () => {
    const { store, importer, calls } = setup();
    const id = "481944391810842725";
    store.write([{ collection: "activity", id, body: { id, sport: "run", start: UNIX - REFERENCE_EPOCH } }, { collection: "activity.detail", id, body: { laps: [] } }]);
    await importer.run();
    expect(calls).not.toContain("/activity/detail/download");
  });

  it("brings the activity in without its FIT file, and fills the detail in on a later run", async () => {
    const { store, importer, state } = setup({ fit: "fail" });
    expect(await importer.run()).toMatchObject({ added: 1 });
    expect(store.get("activity", "481944391810842725")).toBeDefined();
    expect(store.get("activity.detail", "481944391810842725")).toBeUndefined();
    state.fit = "ok";
    await importer.run();
    expect(store.get("activity.detail", "481944391810842725")).toBeDefined();
  });
});

describe("the import's status", () => {
  it("runs as soon as the athlete signs in after a run found them signed out", async () => {
    const { store, importer } = setup({ signedIn: false });
    expect(await importer.run()).toMatchObject({ state: "signedOut" });
    expect(importer.current().lastRun).toBeUndefined();
    store.write([{ collection: "hub.session", id: "me", body: SESSION }]);
    expect(importer.current().state).toBe("running");
    expect(await importer.run()).toMatchObject({ state: "idle", added: 1 });
    expect(importer.current()).toMatchObject({ state: "idle", added: 1 });
  });
});

describe("checks besides the timer", () => {
  it("asks COROS again only once two minutes have passed since the last check", async () => {
    const { importer, calls, state } = setup();
    await importer.runIfStale(120_000);
    const asked = () => calls.filter((c) => c === "/activity/query").length;
    expect(asked()).toBe(1);
    state.nowMs += 60_000;
    await importer.runIfStale(120_000);
    expect(asked()).toBe(1);
    state.nowMs += 61_000;
    state.list = [listed(), listed({ labelId: "481944391810842999", startTime: UNIX + 7200 })];
    expect(await importer.runIfStale(120_000)).toMatchObject({ state: "idle", added: 1 });
    expect(asked()).toBe(2);
  });

  it("joins a check already going rather than starting a second", async () => {
    const { importer, calls } = setup();
    const [a, b] = await Promise.all([importer.run(), importer.runIfStale(120_000)]);
    expect(a).toBe(b);
    expect(calls.filter((c) => c === "/activity/query")).toHaveLength(1);
  });

  it("takes the two minutes from the page's request, and still runs at once without it", async () => {
    const { importer, calls } = setup();
    const post = (q = "") => importer.answer(new Request(`clink://app/api/desktop/coros-import${q}`, { method: "POST" }));
    await post("?ifOlderThan=120");
    await post("?ifOlderThan=120");
    expect(calls.filter((c) => c === "/activity/query")).toHaveLength(1);
    await post();
    expect(calls.filter((c) => c === "/activity/query")).toHaveLength(2);
  });
});
