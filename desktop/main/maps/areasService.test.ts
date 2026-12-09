import { EventEmitter } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { PassThrough, Writable } from "node:stream";
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { quadkey, type AreasStatus, type MapsWatch, type RouteSync } from "../../maps/types";
import type { Sealer } from "../secrets";
import { LineDriver } from "../watch/lineDriver";
import { LocalWatch } from "../watch/service";
import { AreasService, trackIdFor, type RouteForSync } from "./areasService";
import { fakeCoros } from "./areas/testFakes";
import type { AreasDrive } from "./areas/usb";

type Answer = (req: Record<string, unknown>, emit: (event: Record<string, unknown>) => void) => unknown;

/** The CorosKit helper, faked: answers from `answers` (an answer may hold its reply back by returning a promise). */
function fakeHelper(answers: Record<string, Answer>) {
  const sent: Record<string, unknown>[] = [];
  const spawner = () => {
    const child = new EventEmitter() as ChildProcessWithoutNullStreams;
    const stdout = new PassThrough(), stderr = new PassThrough();
    const emit = (e: Record<string, unknown>) => stdout.write(JSON.stringify(e) + "\n");
    const stdin = new Writable({
      write(chunk: Buffer, _enc, done) {
        for (const line of chunk.toString().split("\n").filter(Boolean)) {
          const req = JSON.parse(line) as Record<string, unknown>;
          sent.push(req);
          const answer = answers[String(req.cmd)];
          void Promise.resolve().then(() => (answer ? answer(req, emit) : {})).then(
            (result) => emit({ id: req.id, ok: true, result: result ?? {} }),
            (error: Error) => emit({ id: req.id, ok: false, error: error.message }));
        }
        done();
      },
    });
    Object.assign(child, { stdin, stdout, stderr, kill: () => { setImmediate(() => child.emit("exit", null, "SIGTERM")); return true; } });
    return child;
  };
  return { spawner, sent };
}

const sealer: Sealer = {
  encrypt: async (text) => Buffer.from(`sealed:${Buffer.from(text).toString("base64")}`),
  decrypt: async (data) => ({ text: Buffer.from(data.toString().slice(7), "base64").toString(), stale: false }),
};

const info = { name: "COROS PACE Pro 2F1A6C", display: "PACE Pro 2F1A6C", model: "PACE Pro", battery: 54 };
const route = (n: number): RouteForSync => ({
  id: "r1", name: "Seawall loop", distanceM: 5000, ascentM: 20, descentM: 20, createdAt: "2026-11-24T10:00:00Z",
  points: Array.from({ length: n }, (_, i) => [49.28 + i * 1e-5, -123.12, 10 + i] as [number, number, number]),
});

describe("Maps: the watch, routes and map areas", () => {
  let dir: string;
  let local = true;
  let usb: { root: string; free: number; model?: string } | null = null;
  let routes: Record<string, RouteForSync> = {};
  const watches: LocalWatch[] = [];

  beforeEach(async () => {
    dir = mkdtempSync(path.join(tmpdir(), "clink-maps-"));
    local = true; usb = null; routes = { r1: route(3) };
    // A paired watch with a saved key, as the Watch page leaves it.
    mkdirSync(path.join(dir, "watch"), { recursive: true });
    writeFileSync(path.join(dir, "watch", "pairing.json"), JSON.stringify({ paired: { name: info.name, display: info.display, model: "PACE Pro", pairedAt: "2026-11-01T00:00:00Z" }, autoSyncHours: 0 }));
    writeFileSync(path.join(dir, "watch", "key.bin"), await sealer.encrypt("{}"));
  });
  afterEach(() => { for (const w of watches.splice(0)) w.stop(); rmSync(dir, { recursive: true, force: true }); });

  const drive: AreasDrive = {
    status: async () => (usb ? { connected: true, model: usb.model ?? "PACE Pro", volume: "COROS PACE PRO", totalBytes: 32e9, freeBytes: usb.free, mapBytes: 0 } : { connected: false }),
    root: async () => usb?.root ?? null,
  };

  const make = (answers: Record<string, Answer>, opts: { watch?: boolean; drive?: AreasDrive; fetch?: typeof fetch } = {}) => {
    const helper = fakeHelper({ hello: () => ({ bluetooth: "ready" }), connect: () => info, ...answers });
    const watch = new LocalWatch(dir, { store: () => null, sealer, localMode: () => local, engine: (onEvent, onLog) => new LineDriver(helper.spawner, onEvent, onLog), log: () => undefined });
    watches.push(watch);
    const coros = fakeCoros();
    const service = new AreasService({
      folder: path.join(dir, "maps"), watch: () => (opts.watch === false ? null : watch), drive: () => opts.drive ?? drive,
      route: async (id) => routes[id] ?? null, fetch: opts.fetch ?? coros.fetcher,
    });
    const ask = async <T>(method: string, sub: string, body?: object) => {
      const answer = await service.answer(new Request(`clink://app/api/desktop/maps${sub}`, { method, ...(body ? { body: JSON.stringify(body) } : {}) }), sub);
      return { status: answer!.status, body: (await answer!.json()) as T };
    };
    return { service, watch, ask, sent: helper.sent, coros };
  };

  it("answers only its own paths", async () => {
    const { service } = make({});
    expect(await service.answer(new Request("clink://app/api/desktop/maps/routes"), "/routes")).toBeNull();
    expect(await service.answer(new Request("clink://app/api/desktop/maps/packages"), "/packages")).toBeNull();
  });

  it("describes the watch: map version and areas per model, the COROS model code", async () => {
    const { ask } = make({});
    const watch = (await ask<MapsWatch>("GET", "/watch")).body;
    // Paired in Local mode is enough: the link connects when a send needs it.
    expect(watch).toMatchObject({ name: "PACE Pro", model: "W332", linked: true, connected: false, usb: false, mapVersion: 5, areasTested: true, areas: true });
  });

  it("sends a route with every point, skips one the watch has, and knows it's on the watch", async () => {
    let held = false;
    const { ask, service, sent } = make({
      syncRoute: (req, emit) => {
        const file = JSON.parse(readFileSync(String(req.path), "utf8")) as { points: unknown[]; elevations: number[] };
        expect(file.points).toHaveLength(3);
        expect(file.elevations).toEqual([10, 11, 12]);
        emit({ event: "progress", step: "route", phase: "sending", percent: 50 });
        const already = held;
        held = true;
        return { already, slot: 0, trackId: trackIdFor("r1"), crc: 0xbeef, name: "Seawall loop", pointCount: 3, bytes: 2000,
          inventory: { capacity: 30, full: false, routes: [{ slot: 0, trackId: trackIdFor("r1"), crc: 0xbeef }] } };
      },
      routes: () => ({ capacity: 30, full: false, routes: [{ slot: 0, trackId: trackIdFor("r1"), crc: 0xbeef }, { slot: 1, trackId: "00000000000000aa", crc: 1 }] }),
    });
    expect((await ask<RouteSync>("POST", "/routes/r1/sync")).body.state).toBe("connecting");
    await vi.waitFor(async () => expect((await ask<RouteSync>("GET", "/sync")).body).toMatchObject({ state: "done", already: false, percent: 100 }), { timeout: 3000 });
    expect(service.onWatch("r1")).toBe(true);
    expect(service.onWatch("other")).toBe(false);
    await ask("POST", "/routes/r1/sync");
    await vi.waitFor(async () => expect((await ask<RouteSync>("GET", "/sync")).body).toMatchObject({ state: "done", already: true }), { timeout: 3000 });
    const listed = (await ask<{ routes: { id: string; name: string }[] }>("GET", "/watch/routes")).body.routes;
    expect(listed).toEqual([{ id: trackIdFor("r1"), name: "Seawall loop", crc: 0xbeef }, { id: "00000000000000aa", name: "Route on the watch", crc: 1 }]);
    expect(sent.filter((r) => r.cmd === "connect")).toHaveLength(1);
  });

  it("keeps routes between 2 and 40,000 points, without asking the watch", async () => {
    const { ask, sent } = make({});
    for (const n of [1, 40_001]) {
      routes.r1 = route(n);
      const answer = await ask<{ error: { message: string } }>("POST", "/routes/r1/sync");
      expect(answer.status).toBe(400);
      expect(answer.body.error.message).toMatch(/2 and 40,000/);
    }
    expect(sent.some((r) => r.cmd === "syncRoute")).toBe(false);
    expect((await ask("POST", "/routes/missing/sync")).status).toBe(404);
  });

  it("says plainly when the route library is full", async () => {
    const { ask } = make({ syncRoute: () => { throw new Error("The watch's route library is full (30 routes). Remove a route on your watch, then send this one again."); } });
    await ask("POST", "/routes/r1/sync");
    await vi.waitFor(async () => expect((await ask<RouteSync>("GET", "/sync")).body).toMatchObject({ state: "failed", message: expect.stringMatching(/library is full/) }), { timeout: 3000 });
  });

  it("cancels a route transfer", async () => {
    let finish: (() => void) | null = null;
    const { ask, sent } = make({
      syncRoute: () => new Promise((_, reject) => { finish = () => reject(new Error("Route sync cancelled.")); }),
      cancel: () => { finish?.(); return { cancelled: true }; },
    });
    await ask("POST", "/routes/r1/sync");
    await vi.waitFor(() => expect(finish).not.toBeNull(), { timeout: 3000 });
    await ask("POST", "/sync/cancel");
    expect(sent.some((r) => r.cmd === "cancel")).toBe(true);
    await vi.waitFor(async () => expect((await ask<RouteSync>("GET", "/sync")).body.state).toBe("cancelled"), { timeout: 3000 });
  });

  it("doesn't send routes over USB", async () => {
    local = false;
    usb = { root: path.join(dir, "usb"), free: 1e9 };
    const { ask } = make({});
    const answer = await ask<{ error: { message: string } }>("POST", "/routes/r1/sync");
    expect(answer.status).toBe(400);
    expect(answer.body.error.message).toMatch(/Bluetooth, not its USB cable/);
  });

  it("refuses to remove a Wi-Fi task without a real id, and explains 0x1A", async () => {
    const { ask, sent } = make({ mapRemove: () => { throw new Error("Unplug the watch's USB cable, then cancel the download again."); } });
    for (const taskId of ["", "ÿ".repeat(8), "abc", 42]) {
      const answer = await ask<{ error: { message: string } }>("POST", "/areas/cancel", { taskId });
      expect(answer.status).toBe(400);
      expect(answer.body.error.message).toMatch(/Choose a download/);
    }
    expect(sent.some((r) => r.cmd === "mapRemove")).toBe(false);
    const refused = await ask<{ error: { message: string } }>("POST", "/areas/cancel", { taskId: "Ab3_-xyz" });
    expect(refused.body.error.message).toMatch(/USB cable/);
    expect(sent.find((r) => r.cmd === "mapRemove")).toMatchObject({ taskId: "Ab3_-xyz" });
  });

  it("starts a Wi-Fi download only when the watch is ready, and labels its task", async () => {
    let ready = false;
    const { ask, sent } = make({
      mapReady: () => (ready ? { ready: true, flags: 0, reasons: [] } : { ready: false, flags: 4, reasons: ["Unplug the watch's USB cable."] }),
      mapStart: () => ({ tasks: [] }),
      mapTasks: () => ({ tasks: [{ id: "Ab3_-xyz", state: "queued", status: 2, downloadedBytes: 0, totalBytes: 3000, errorCode: 0 }] }),
    });
    const preview = (await ask<{ id: string; sizeBytes: number }>("POST", "/areas/preview", { tiles: [{ x: 20, y: 43 }, { x: 21, y: 43 }] })).body;
    expect(preview.sizeBytes).toBe(3000);
    const blocked = await ask<{ error: { message: string } }>("POST", "/areas/start", { previewId: preview.id, label: "Vancouver", via: "wifi" });
    expect(blocked.status).toBe(409);
    expect(blocked.body.error.message).toMatch(/USB cable/);
    ready = true;
    const status = (await ask<AreasStatus>("POST", "/areas/start", { previewId: preview.id, label: "Vancouver", via: "wifi" })).body;
    expect(sent.find((r) => r.cmd === "mapStart")).toMatchObject({ taskId: "Ab3_-xyz" });
    expect(status.tasks).toEqual([{ id: "Ab3_-xyz", state: "queued", downloadedBytes: 0, totalBytes: 3000, errorCode: 0, label: "Vancouver" }]);
    expect(status.history[0]).toMatchObject({ label: "Vancouver", via: "wifi", fileCount: 4 });
    // The preview was used up.
    expect((await ask("POST", "/areas/start", { previewId: preview.id, via: "wifi" })).status).toBe(400);
  });

  it("copies areas over USB to the watch's own map folder, then takes them off again", async () => {
    const root = path.join(dir, "usb");
    mkdirSync(path.join(root, "map"), { recursive: true });
    usb = { root, free: 1e9 };
    const { ask } = make({}, { watch: false });
    const preview = (await ask<{ id: string; neededBytes: number }>("POST", "/areas/preview", { tiles: [{ x: 20, y: 43 }] })).body;
    expect(preview.neededBytes).toBe(1500);
    await ask("POST", "/areas/start", { previewId: preview.id, label: "Home", via: "usb" });
    await vi.waitFor(async () => expect((await ask<AreasStatus>("GET", "/areas")).body.copy?.state).not.toBe("copying"), { timeout: 10_000 });
    const status = (await ask<AreasStatus>("GET", "/areas")).body;
    expect(status.copy).toMatchObject({ state: "done", copiedBytes: 1500, filesDone: 2 });
    expect(status.history[0]).toMatchObject({ label: "Home", via: "usb" });
    const again = (await ask<{ neededBytes: number }>("POST", "/areas/preview", { tiles: [{ x: 20, y: 43 }] })).body;
    expect(again.neededBytes).toBe(0);
    await ask("DELETE", `/areas/history/${status.history[0].id}`);
    expect((await ask<{ neededBytes: number }>("POST", "/areas/preview", { tiles: [{ x: 20, y: 43 }] })).body.neededBytes).toBe(1500);
    expect((await ask<AreasStatus>("GET", "/areas")).body.history).toEqual([]);
  });

  it("downloads areas with no watch connected, for a picked model, then copies them when the watch is plugged in", async () => {
    local = false;
    const qk = quadkey({ x: 20, y: 43 });
    const fileIn = (folder: string, layer: "VSM" | "VCM") => path.join(folder, layer, qk.slice(0, 3), `${layer === "VSM" ? "S" : "C"}${qk}V01.t`);
    const cache = path.join(dir, "maps", "area-cache");
    const { ask, coros } = make({}, { watch: false });
    // No watch, none seen before, none picked: nothing to size the areas for.
    const none = await ask<{ error: { code: string } }>("POST", "/areas/preview", { tiles: [{ x: 20, y: 43 }] });
    expect(none.body.error.code).toBe("noWatch");
    expect((await ask<AreasStatus>("GET", "/areas")).body.pickable).toEqual(expect.arrayContaining(["PACE Pro", "APEX 4", "APEX 4 42mm"]));
    expect((await ask<AreasStatus>("GET", "/areas")).body.pickable).not.toContain("PACE 3");
    // VERTIX 4 can be picked too: its areas are asked for its own model, and COROS Maps matches v6 for it.
    expect((await ask<AreasStatus>("GET", "/areas")).body.pickable).toContain("VERTIX 4");
    expect((await ask<{ watch: string }>("POST", "/areas/preview", { tiles: [{ x: 20, y: 43 }], watch: "VERTIX 4" })).body.watch).toBe("VERTIX 4");
    expect(coros.calls.find((c) => c.body?.action === "check")?.body).toMatchObject({ deviceModel: "W706" });
    expect((await ask<{ mapVersion: number }>("GET", "/watch/last")).body.mapVersion).toBe(6);
    expect((await ask("POST", "/areas/preview", { tiles: [{ x: 20, y: 43 }], watch: "PACE 3" })).status).toBe(400);

    const preview = (await ask<{ id: string; watch: string; sizeBytes: number; neededBytes?: number }>("POST", "/areas/preview", { tiles: [{ x: 20, y: 43 }], watch: "PACE Pro" })).body;
    expect(preview).toMatchObject({ watch: "PACE Pro", sizeBytes: 1500 });
    expect(preview.neededBytes).toBeUndefined();
    expect(coros.calls.filter((c) => c.body?.action === "check").at(-1)?.body).toMatchObject({ deviceModel: "W332" });
    // The pick is remembered, so the next preview needs no name.
    expect((await ask<{ name: string; mapVersion: number }>("GET", "/watch/last")).body).toMatchObject({ name: "PACE Pro", model: "W332", mapVersion: 5 });
    expect((await ask("POST", "/areas/preview", { tiles: [{ x: 21, y: 43 }] })).status).toBe(200);

    // USB with nothing plugged in is still refused; "computer" downloads.
    expect((await ask<{ error: { code: string } }>("POST", "/areas/start", { previewId: preview.id, label: "Home", via: "usb" })).body.error.code).toBe("noUsb");
    await ask("POST", "/areas/start", { previewId: preview.id, label: "Home", via: "computer" });
    await vi.waitFor(async () => expect((await ask<AreasStatus>("GET", "/areas")).body.download?.state).toBe("done"), { timeout: 10_000 });
    let status = (await ask<AreasStatus>("GET", "/areas")).body;
    expect(status.download).toMatchObject({ copiedBytes: 1500, filesDone: 2 });
    expect(status.saved).toMatchObject([{ label: "Home", fileCount: 2, sizeBytes: 1500 }]);
    expect(status.history).toEqual([]);
    expect(readFileSync(fileIn(cache, "VSM"))).toHaveLength(1000);
    const saved = status.saved[0].id;
    expect((await ask<{ error: { code: string } }>("POST", `/areas/saved/${saved}/copy`)).body.error.code).toBe("noUsb");

    // The watch is plugged in: copied from this computer, nothing fetched again.
    const root = path.join(dir, "usb");
    mkdirSync(path.join(root, "map"), { recursive: true });
    usb = { root, free: 1e9 };
    const fetched = coros.calls.length;
    await ask("POST", `/areas/saved/${saved}/copy`);
    await vi.waitFor(async () => expect((await ask<AreasStatus>("GET", "/areas")).body.copy?.state).toBe("done"), { timeout: 10_000 });
    status = (await ask<AreasStatus>("GET", "/areas")).body;
    expect(coros.calls.slice(fetched).some((c) => c.url.includes("/osm/"))).toBe(false);
    expect(readFileSync(fileIn(path.join(root, "map"), "VCM"))).toHaveLength(500);
    expect(status.history[0]).toMatchObject({ label: "Home", via: "usb" });
    // It stays on this computer until it's deleted there.
    expect(status.saved).toHaveLength(1);
    expect((await ask<AreasStatus>("DELETE", `/areas/saved/${saved}`)).body.saved).toEqual([]);
    expect(existsSync(fileIn(cache, "VSM"))).toBe(false);
    expect(existsSync(fileIn(path.join(root, "map"), "VSM"))).toBe(true);
  });

  it("downloads for a paired watch whose model was never kept: read from its name, else picked", async () => {
    local = false;
    const pair = (paired: object) => writeFileSync(path.join(dir, "watch", "pairing.json"), JSON.stringify({ paired: { ...paired, pairedAt: "2026-11-01T00:00:00Z" }, autoSyncHours: 0 }));
    // Paired without a model (adopted from the phone, or an older pairing): the name still says which watch it is.
    pair({ name: "COROS NOMAD 81D0", display: "NOMAD" });
    let { ask, coros } = make({});
    expect((await ask<MapsWatch>("GET", "/watch")).body).toMatchObject({ name: "NOMAD", model: "W942", linked: false });
    const preview = (await ask<{ id: string; watch: string }>("POST", "/areas/preview", { tiles: [{ x: 20, y: 43 }] })).body;
    expect(preview.watch).toBe("NOMAD");
    expect(coros.calls.find((c) => c.body?.action === "check")?.body).toMatchObject({ deviceModel: "W942" });
    await ask("POST", "/areas/start", { previewId: preview.id, label: "Home", via: "computer" });
    await vi.waitFor(async () => expect((await ask<AreasStatus>("GET", "/areas")).body.download?.state).toBe("done"), { timeout: 10_000 });

    // A name that says nothing: the model is picked, as with no watch at all.
    rmSync(path.join(dir, "maps"), { recursive: true, force: true });
    pair({ name: "My watch", display: "My watch" });
    ({ ask, coros } = make({}));
    expect((await ask<MapsWatch>("GET", "/watch")).body.model).toBeUndefined();
    expect((await ask<{ error: { code: string } }>("POST", "/areas/preview", { tiles: [{ x: 20, y: 43 }] })).body.error.code).toBe("noWatch");
    expect((await ask<{ watch: string }>("POST", "/areas/preview", { tiles: [{ x: 20, y: 43 }], watch: "PACE Pro" })).body.watch).toBe("PACE Pro");
    expect(coros.calls.filter((c) => c.body?.action === "check").at(-1)?.body).toMatchObject({ deviceModel: "W332" });
  });

  it("downloads for the watch last seen when it's unplugged, and stops when asked", async () => {
    local = false;
    usb = { root: path.join(dir, "usb"), free: 1e9 };
    mkdirSync(path.join(usb.root, "map"), { recursive: true });
    const coros = fakeCoros();
    let releaseFile!: () => void;
    let fileStarted!: () => void;
    const fileWaiting = new Promise<void>((r) => { fileStarted = r; });
    const gatedFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("/osm/")) {
        fileStarted();
        await new Promise<void>((resolve, reject) => {
          releaseFile = resolve;
          init?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), { once: true });
        });
      }
      return coros.fetcher(input, init);
    };
    const { ask } = make({}, { watch: false, fetch: gatedFetch });
    expect((await ask<MapsWatch>("GET", "/watch")).body).toMatchObject({ usb: true, model: "W332" });
    usb = null;
    expect((await ask("GET", "/watch")).body).toBeNull();
    expect((await ask<AreasStatus>("GET", "/areas")).body.lastWatch).toMatchObject({ name: "PACE Pro", model: "W332" });
    const preview = (await ask<{ id: string; watch: string }>("POST", "/areas/preview", { tiles: [{ x: 20, y: 43 }] })).body;
    expect(preview.watch).toBe("PACE Pro");
    await ask("POST", "/areas/start", { previewId: preview.id, label: "Home", via: "computer" });
    await fileWaiting;
    // One job at a time: another start is refused with 409 while downloading.
    const secondPreview = (await ask<{ id: string }>("POST", "/areas/preview", { tiles: [{ x: 21, y: 43 }] })).body;
    expect((await ask<{ error: { code: string } }>("POST", "/areas/start", { previewId: secondPreview.id, label: "Away", via: "computer" })).status).toBe(409);
    const stopped = await ask<AreasStatus>("POST", "/areas/cancel", {});
    expect(stopped.status).toBe(200);
    releaseFile?.();
    await vi.waitFor(async () => expect((await ask<AreasStatus>("GET", "/areas")).body.download?.state).toBe("cancelled"), { timeout: 10_000 });
    expect((await ask<AreasStatus>("GET", "/areas")).body.saved).toEqual([]);
  });

  it("remembers a picked watch immediately, computes mapVersion from normalized names, and ignores noMaps watches", async () => {
    local = false;
    const { ask } = make({}, { watch: false });
    expect((await ask<{ name: string; model: string; mapVersion: number }>("PUT", "/watch/last", { watch: "VERTIX 4" })).body).toEqual({
      name: "VERTIX 4", model: "W706", mapVersion: 6,
    });
    // Connecting a watch without offline maps does not clobber the remembered map-capable watch.
    usb = { root: path.join(dir, "usb"), free: 1e9, model: "PACE 3" };
    expect((await ask<MapsWatch>("GET", "/watch")).body).toMatchObject({ areas: false, areasWhyNot: "noMaps" });
    usb = null;
    expect((await ask<{ name: string; model: string; mapVersion: number }>("GET", "/watch/last")).body).toEqual({
      name: "VERTIX 4", model: "W706", mapVersion: 6,
    });
    // A raw hardware code saved in history.json still resolves to its model's map version.
    writeFileSync(path.join(dir, "maps", "history.json"), JSON.stringify({ watch: { name: "W706", model: "W706" }, areas: [], routes: [], saved: [] }));
    const fresh = make({}, { watch: false });
    expect((await fresh.ask<{ name: string; model: string; mapVersion: number }>("GET", "/watch/last")).body).toEqual({
      name: "VERTIX 4", model: "W706", mapVersion: 6,
    });
  });

  it("lets a watch map areas weren't tried on ask COROS for them, packed for its own model", async () => {
    writeFileSync(path.join(dir, "watch", "pairing.json"), JSON.stringify({ paired: { name: "COROS VERTIX 2 1234", display: "VERTIX 2", model: "VERTIX 2", pairedAt: "x" }, autoSyncHours: 0 }));
    const { ask } = make({});
    expect((await ask<MapsWatch>("GET", "/watch")).body).toMatchObject({ mapVersion: 4, areasTested: false, areas: true, model: "B19" });
    const answer = await ask<{ error?: unknown; fileCount?: number }>("POST", "/areas/preview", { tiles: [{ x: 1, y: 1 }] });
    expect(answer.body.error).toBeUndefined();
    expect(answer.status).toBe(200);
  });

  it("refuses map areas on a watch with no offline maps", async () => {
    writeFileSync(path.join(dir, "watch", "pairing.json"), JSON.stringify({ paired: { name: "COROS PACE 3 1234", display: "PACE 3", model: "PACE 3", pairedAt: "x" }, autoSyncHours: 0 }));
    const { ask } = make({});
    expect((await ask<MapsWatch>("GET", "/watch")).body).toMatchObject({ areas: false });
    const answer = await ask<{ error: { message: string } }>("POST", "/areas/preview", { tiles: [{ x: 1, y: 1 }] });
    expect(answer.body.error.message).toMatch(/PACE 3 doesn't show offline maps/);
  });

  it("refuses a second copy while one is still starting, and records the plugged-in watch's model", async () => {
    local = false;
    const root = path.join(dir, "usb");
    mkdirSync(path.join(root, "map"), { recursive: true });
    let holdRoot = false;
    let releaseRoot!: () => void;
    const slowDrive: AreasDrive = {
      status: async () => (usb ? { connected: true, model: usb.model ?? "APEX 4", volume: "COROS APEX 4", totalBytes: 32e9, freeBytes: usb.free, mapBytes: 0 } : { connected: false }),
      root: async () => {
        if (holdRoot) await new Promise<void>((r) => { releaseRoot = r; });
        return usb?.root ?? null;
      },
    };
    const { ask } = make({}, { watch: false, drive: slowDrive });
    const preview = (await ask<{ id: string }>("POST", "/areas/preview", { tiles: [{ x: 20, y: 43 }], watch: "PACE Pro" })).body;
    await ask("POST", "/areas/start", { previewId: preview.id, label: "Home", via: "computer" });
    await vi.waitFor(async () => expect((await ask<AreasStatus>("GET", "/areas")).body.download?.state).toBe("done"), { timeout: 10_000 });
    const saved = (await ask<AreasStatus>("GET", "/areas")).body.saved[0].id;

    usb = { root, free: 1e9, model: "APEX 4" };
    holdRoot = true;
    const first = ask<AreasStatus>("POST", `/areas/saved/${saved}/copy`);
    await vi.waitFor(() => expect(releaseRoot).toBeDefined());
    const second = await ask<{ error: { code: string } }>("POST", `/areas/saved/${saved}/copy`);
    expect(second.status).toBe(409);
    expect(second.body.error.code).toBe("busy");
    holdRoot = false;
    releaseRoot();
    expect((await first).status).toBe(200);
    await vi.waitFor(async () => expect((await ask<AreasStatus>("GET", "/areas")).body.copy?.state).toBe("done"), { timeout: 10_000 });
    const history = JSON.parse(readFileSync(path.join(dir, "maps", "history.json"), "utf8")) as { areas: { model: string }[] };
    expect(history.areas[0].model).toBe("W541");
  });

  it("serializes deleting a saved download against starting a new download or copy", async () => {
    local = false;
    const { ask } = make({}, { watch: false });
    const p1 = (await ask<{ id: string }>("POST", "/areas/preview", { tiles: [{ x: 20, y: 43 }], watch: "PACE Pro" })).body;
    await ask("POST", "/areas/start", { previewId: p1.id, label: "One", via: "computer" });
    await vi.waitFor(async () => expect((await ask<AreasStatus>("GET", "/areas")).body.download?.state).toBe("done"), { timeout: 10_000 });
    const p2 = (await ask<{ id: string }>("POST", "/areas/preview", { tiles: [{ x: 20, y: 43 }], watch: "PACE Pro" })).body;
    await ask("POST", "/areas/start", { previewId: p2.id, label: "Two", via: "computer" });
    await vi.waitFor(async () => expect((await ask<AreasStatus>("GET", "/areas")).body.saved).toHaveLength(2), { timeout: 10_000 });
    const [first, second] = (await ask<AreasStatus>("GET", "/areas")).body.saved;

    // Concurrent deletes of overlapping saved downloads serialize instead of racing on shared files.
    const [a, b] = await Promise.all([
      ask<{ error?: { code: string } }>("DELETE", `/areas/saved/${first.id}`),
      ask<{ error?: { code: string } }>("DELETE", `/areas/saved/${second.id}`),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    const remaining = (await ask<AreasStatus>("GET", "/areas")).body.saved;
    expect(remaining).toHaveLength(1);
    const qk = quadkey({ x: 20, y: 43 });
    const fileIn = (base: string, layer: "VSM" | "VCM") => path.join(base, layer, qk.slice(0, 3), `${layer === "VSM" ? "S" : "C"}${qk}V01.t`);
    const cache = path.join(dir, "maps", "area-cache");
    expect(existsSync(fileIn(cache, "VSM"))).toBe(true);
    expect((await ask<AreasStatus>("DELETE", `/areas/saved/${remaining[0].id}`)).status).toBe(200);
    expect(existsSync(fileIn(cache, "VSM"))).toBe(false);
  });

  it("marks a download failed instead of rejecting if writing history throws", async () => {
    local = false;
    const { service, ask } = make({}, { watch: false });
    const preview = (await ask<{ id: string }>("POST", "/areas/preview", { tiles: [{ x: 20, y: 43 }], watch: "PACE Pro" })).body;
    const history = (service as unknown as { history: { addSaved: () => void } }).history;
    vi.spyOn(history, "addSaved").mockImplementation(() => { throw new Error("Disk full"); });
    await ask("POST", "/areas/start", { previewId: preview.id, label: "Home", via: "computer" });
    await vi.waitFor(async () => expect((await ask<AreasStatus>("GET", "/areas")).body.download?.state).toBe("failed"), { timeout: 10_000 });
    expect((await ask<AreasStatus>("GET", "/areas")).body.download?.message).toBe("Disk full");
  });
});
