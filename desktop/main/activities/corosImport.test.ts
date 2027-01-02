import { existsSync, mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseActivities } from "@/server/hub/activities";
import { TrainingHub } from "@/server/hub/client";
import { LocalStore } from "../localStore";
import { CorosImport, hubDay } from "./corosImport";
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
  /** Each list COROS was asked for, as [startDay, endDay]. */
  const queries: [string, string][] = [];
  const state = { list: options.list ?? [listed()], fit: options.fit ?? "ok", localMode: options.localMode ?? false, nowMs: (UNIX + 86_400) * 1000 };
  const fetchImpl = (async (input: URL | RequestInfo, init?: RequestInit) => {
    const url = new URL(String(input));
    calls.push(url.pathname);
    if (url.hostname === "oss.coros.com") return state.fit === "ok" ? new Response(FIT) : new Response("gone", { status: 404 });
    if (options.expired && init?.headers && new Headers(init.headers).get("accesstoken") !== "token-2") return Response.json({ result: "0101", message: "token expired" });
    if (url.pathname === "/activity/query") {
      // COROS lists only what started between the two days, on this computer's calendar.
      const from = url.searchParams.get("startDay")!, to = url.searchParams.get("endDay")!;
      queries.push([from, to]);
      const inRange = (state.list as { startTime: number }[]).filter((a) => { const day = hubDay(new Date(a.startTime * 1000)); return day >= from && day <= to; });
      return Response.json({ result: "0000", data: { dataList: inRange } });
    }
    if (url.pathname === "/activity/detail/download") return Response.json({ result: "0000", data: { fileUrl: "https://oss.coros.com/a.fit" } });
    return Response.json({ result: "9999" });
  }) as typeof fetch;
  const importer = new CorosImport({
    store: () => store, localMode: () => state.localMode, fitFolder, stateFile: path.join(folder, "coros-import.json"),
    hub: new TrainingHub(fetchImpl), fetch: fetchImpl, now: () => new Date(state.nowMs), ...(options.detail ? { detail: options.detail } : {}), ...(options.log ? { log: options.log } : {}), ...(options.renew ? { renew: options.renew } : {}),
  });
  const forward = () => queries.filter(([, to]) => to === hubDay(new Date(state.nowMs))).length;
  return { store, importer, calls, queries, forward, fitFolder, state };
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

  it("takes a name changed on COROS since the last run, and leaves every other figure as it was", async () => {
    const { store, importer, state } = setup();
    await importer.run();
    const first = store.get("activity", "481944391810842725")!;
    expect(first).toMatchObject({ name: "Morning Run" });

    // Renamed in Training Hub.
    state.list = [listed({ name: "Ski tour: Paradise Glacier" })];
    state.nowMs += 3 * 60_000;
    expect(await importer.run()).toMatchObject({ added: 0 });
    expect(store.get("activity", "481944391810842725")).toEqual({ ...first, name: "Ski tour: Paradise Glacier" });
    expect(store.list("activity")).toHaveLength(1);
  });

  it("keeps the name a phone gave its copy until COROS's own name changes", async () => {
    const { store, importer, state } = setup();
    store.write([{ collection: "activity", id: "481944391810842725", body: { id: "481944391810842725", name: "From the phone", sport: "run", start: UNIX - REFERENCE_EPOCH } }]);
    await importer.run();
    state.nowMs += 3 * 60_000;
    await importer.run();
    // COROS said "Morning Run" both times: nothing was renamed there.
    expect(store.get("activity", "481944391810842725")).toMatchObject({ name: "From the phone" });

    state.list = [listed({ name: "Tempo by the river" })];
    state.nowMs += 3 * 60_000;
    await importer.run();
    expect(store.get("activity", "481944391810842725")).toMatchObject({ name: "Tempo by the river" });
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

  it("reads a pool swim's lengths once into a detail that has none", async () => {
    const lengths = [{ startS: 0, durationS: 23.5, strokes: 18, stroke: "freestyle" }];
    const { store, importer, calls } = setup({ list: [listed({ sportType: 300, name: "Pool Swim", distance: 1000 })], detail: async () => ({ laps: [], lengths, poolM: 25 }) });
    const id = "481944391810842725", old = { laps: [{ n: 1, durationS: 1261 }] };
    store.write([{ collection: "activity", id, body: { id, name: "Pool Swim", sport: "poolSwim", sportCode: 300, start: UNIX - REFERENCE_EPOCH } }, { collection: "activity.detail", id, body: old }]);
    await importer.run();
    expect(store.get("activity.detail", id)).toEqual({ ...old, lengths, poolM: 25 });
    const asked = calls.filter((c) => c === "/activity/detail/download").length;
    expect(asked).toBe(1);
    await importer.run();
    expect(calls.filter((c) => c === "/activity/detail/download").length).toBe(asked);
  });

  it("marks a pool swim whose file has no lengths, so it isn't read again", async () => {
    const { store, importer, calls } = setup({ list: [listed({ sportType: 300, name: "Pool Swim", distance: 1000 })], detail: async () => ({ laps: [] }) });
    const id = "481944391810842725";
    store.write([{ collection: "activity", id, body: { id, name: "Pool Swim", sport: "poolSwim", sportCode: 300, start: UNIX - REFERENCE_EPOCH } }, { collection: "activity.detail", id, body: { laps: [] } }]);
    await importer.run();
    expect(store.get("activity.detail", id)).toEqual({ laps: [], lengths: [] });
    const asked = calls.filter((c) => c === "/activity/detail/download").length;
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
    const { importer, forward, state } = setup();
    await importer.runIfStale(120_000);
    const asked = forward;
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
    const { importer, forward } = setup();
    const [a, b] = await Promise.all([importer.run(), importer.runIfStale(120_000)]);
    expect(a).toBe(b);
    expect(forward()).toBe(1);
  });

  it("takes the two minutes from the page's request, and still runs at once without it", async () => {
    const { importer, forward } = setup();
    const post = (q = "") => importer.answer(new Request(`clink://app/api/desktop/coros-import${q}`, { method: "POST" }));
    await post("?ifOlderThan=120");
    await post("?ifOlderThan=120");
    expect(forward()).toBe(1);
    await post();
    expect(forward()).toBe(2);
  });
});

describe("activities already here without a detail", () => {
  const DAY = 86_400;
  // As the move from CorosLink leaves them: COROS's id, the summary, no detail, no FIT file.
  const moved = (n: number, daysAgo: (i: number) => number) => Array.from({ length: n }, (_, i) => ({
    collection: "activity", id: `7000${i}`, body: { id: `7000${i}`, name: "Run", sport: "run", sportCode: 100, start: UNIX - REFERENCE_EPOCH - daysAgo(i) * DAY, durationSeconds: 1800, distanceMeters: 5000 },
  }));

  it("get their FIT file from COROS, newest first, 50 a run, however old", async () => {
    const lines: string[] = [];
    const { store, importer, fitFolder, state, calls } = setup({ list: [], log: (line) => lines.push(line) });
    store.write(moved(60, (i) => 5 + i * 30));
    expect(await importer.run()).toMatchObject({ state: "idle", added: 0 });
    expect(store.versions("activity.detail")).toHaveLength(50);
    expect(store.get("activity.detail", "70000")).toBeDefined();
    expect(store.get("activity.detail", "700059")).toBeUndefined();
    expect(existsSync(path.join(fitFolder, "70000.fit"))).toBe(true);
    expect(lines).toContain("COROS import: details brought in for 50 activities already here");
    state.nowMs += 3 * 60_000;
    await importer.run();
    expect(store.versions("activity.detail")).toHaveLength(60);
    // Nothing left: COROS isn't asked for a file again.
    state.nowMs += 3 * 60_000;
    await importer.run();
    expect(calls.filter((c) => c === "/activity/detail/download")).toHaveLength(60);
  });

  it("leaves one COROS has no file for alone after three tries, and a watch's own or a deleted one always", async () => {
    const { store, importer, calls, state } = setup({ list: [], fit: "fail" });
    store.write([...moved(1, () => 400), { collection: "activity", id: "coros-1-100", body: { id: "coros-1-100", sport: "run", sportCode: 100, start: 1 } }, ...moved(2, () => 500).slice(1)]);
    store.write([{ collection: "activity", id: "70001", deleted: true }]);
    const asked = () => calls.filter((c) => c === "/activity/detail/download").length;
    for (let i = 0; i < 5; i++) { state.nowMs += 30 * 60_000; await importer.run(); }
    expect(asked()).toBe(3);
    expect(store.get("activity.detail", "70000")).toBeUndefined();
    // A month on COROS is asked once more.
    state.fit = "ok";
    state.nowMs += 31 * DAY * 1000;
    await importer.run();
    expect(store.get("activity.detail", "70000")).toBeDefined();
  });
});

describe("older history", () => {
  const DAY = 86_400;
  // One run a week for `weeks` weeks, the newest `fromDaysAgo` days before the import's clock.
  const weekly = (weeks: number, fromDaysAgo: number, now: number) =>
    Array.from({ length: weeks }, (_, i) => listed({ labelId: `9000${i}`, startTime: now - (fromDaysAgo + i * 7) * DAY }));

  it("goes back past the first 30 days until two empty years, newest first, 50 a run", async () => {
    const now = UNIX + DAY;
    // Recent run, then 120 weekly runs going back from 40 days ago (about 2.4 years), then nothing.
    const list = [listed(), ...weekly(120, 40, now)];
    const { store, importer, state } = setup({ list });
    const first = await importer.run();
    expect(first).toMatchObject({ state: "idle", added: 50, history: "filling" });
    // The newest of the old ones came first.
    expect(store.get("activity", "90000")).toBeDefined();
    expect(store.get("activity", "900048")).toBeDefined();
    expect(store.get("activity", "900049")).toBeUndefined();
    let runs = 1, status = first;
    while (status.history === "filling" && runs < 20) { state.nowMs += 3 * 60_000; status = await importer.run(); runs++; }
    expect(status.history).toBe("done");
    expect(store.list("activity").map((a) => a.id).sort()).toEqual(list.map((a) => a.labelId).sort());
    expect(store.get("activity.detail", "9000119")).toBeDefined();
  });

  it("picks up where it stopped after a restart, and asks nothing once it is all in", async () => {
    const now = UNIX + DAY;
    const list = [listed(), ...weekly(60, 40, now)];
    const { importer, store, state, queries, fitFolder } = setup({ list });
    await importer.run();
    // A new importer on the same state file carries on.
    const again = new CorosImport({ store: () => store, localMode: () => false, fitFolder, stateFile: (importer as unknown as { host: { stateFile: string } }).host.stateFile,
      hub: (importer as unknown as { hub: TrainingHub }).hub, fetch: (importer as unknown as { fetchImpl: typeof fetch }).fetchImpl, now: () => new Date(state.nowMs) });
    expect(again.current().history).toBe("filling");
    let status = await again.run();
    for (let i = 0; i < 10 && status.history === "filling"; i++) status = await again.run();
    expect(status.history).toBe("done");
    expect(store.list("activity")).toHaveLength(61);
    const asked = queries.length;
    await again.run();
    // Only the usual list of the last days.
    expect(queries.length).toBe(asked + 1);
  });

  // CorosLink 239: a run uploaded to COROS late keeps its old date, and nothing looked at old dates again.
  const caughtUp = async (over: Parameters<typeof setup>[0] = {}) => {
    const made = setup({ list: [listed(), listed({ labelId: "90001", startTime: UNIX - 60 * DAY })], ...over });
    let status = await made.importer.run();
    for (let i = 0; i < 20 && status.history === "filling"; i++) status = await made.importer.run();
    expect(status.history).toBe("done");
    // Uploaded now: one from four months ago, one from before a gap of years.
    made.state.list = [...made.state.list, listed({ labelId: "90002", startTime: UNIX - 120 * DAY }), listed({ labelId: "90003", startTime: UNIX - 3000 * DAY })];
    return made;
  };

  it("finds activities uploaded late with old dates within a week, whatever the gap", async () => {
    const { importer, store, state } = await caughtUp();
    state.nowMs += 6 * DAY * 1000;
    await importer.run();
    expect(store.get("activity", "90002")).toBeUndefined();
    state.nowMs += DAY * 1000;
    // The history still reads as in while it is gone through again.
    expect(await importer.run()).toMatchObject({ added: 1, history: "done" });
    expect(store.get("activity", "90002")).toBeDefined();
    for (let i = 0; i < 10; i++) await importer.run();
    expect(store.get("activity", "90003")).toBeDefined();
  });

  it("looks for them at once on Sync now, and stops once it has gone all the way back", async () => {
    const { importer, store, queries } = await caughtUp();
    const press = () => importer.answer(new Request("http://x/api/desktop/coros-import", { method: "POST" }));
    expect(await (await press()).json()).toMatchObject({ state: "idle", added: 1 });
    expect(store.get("activity", "90002")).toBeDefined();
    for (let i = 0; i < 10; i++) await importer.run();
    expect(store.get("activity", "90003")).toBeDefined();
    const asked = queries.length;
    await importer.run();
    expect(queries.length).toBe(asked + 1);
  });

  it("doesn't bring back one deleted here when it goes through the history again", async () => {
    const { importer, store } = await caughtUp();
    store.write([{ collection: "activity", id: "90001", deleted: true } as never]);
    await importer.runAsked();
    expect(store.get("activity", "90001")).toBeUndefined();
  });
});

it("batches consecutive imports and rechecks each recording after network delays", async () => {
  const list = [1, 2, 3, 4].map((n) => listed({ labelId: "7788" + n, startTime: UNIX + n * 3600 }));
  let count = 0;
  const { importer, store } = setup({ list, detail: async () => {
    if (++count === 2) store.write([{ collection: "activity", id: "77881", body: { id: "77881", name: "Phone", sport: "run" } }]);
    return { laps: [{ durationS: 600 }] };
  } });
  const sizes: number[] = [];
  store.onWrite((items) => sizes.push(items.filter((c) => c.collection === "activity").length));
  expect(await importer.run()).toMatchObject({ state: "idle", added: 3 });
  expect(store.get("activity", "77881")?.name).toBe("Phone");
  expect(store.list("activity")).toHaveLength(4);
  expect(sizes.some((n) => n > 1)).toBe(true);
  store.close();
});
