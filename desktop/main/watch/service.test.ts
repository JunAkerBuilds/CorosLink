import { EventEmitter } from "node:events";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { PassThrough, Writable } from "node:stream";
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LocalStore } from "../localStore";
import type { Sealer } from "../secrets";
import { LineDriver } from "./lineDriver";
import { HelperProblem, type HelperEvent, type WatchDriver } from "./helper";
import { diagnostics, LocalWatch, USB_ANSWER_QUIET_MS, USB_DECLINE_QUIET_MS, USB_WAIT_MS } from "./service";

it("a failed Linux connection's log line names BlueZ's reason ahead of the states", () => {
  expect(diagnostics({ site: "worker.rs:1000", operation: "connect", step: "connect", errorDomain: "btleplug", errorKind: "Other", systemError: "le-connection-abort-by-local", timedOut: false }))
    .toBe(" [operation=connect step=connect systemError=le-connection-abort-by-local errorKind=Other timedOut=false site=worker.rs:1000 errorDomain=btleplug]");
});

/** A stand-in for the CorosKit helper: answers each command from `answers`, and remembers what it was sent. */
function fakeHelper(answers: Record<string, (req: Record<string, unknown>) => unknown>) {
  const sent: Record<string, unknown>[] = [];
  const spawner = () => {
    const child = new EventEmitter() as ChildProcessWithoutNullStreams;
    const stdout = new PassThrough(), stderr = new PassThrough();
    const stdin = new Writable({
      write(chunk: Buffer, _enc, done) {
        for (const line of chunk.toString().split("\n").filter(Boolean)) {
          const req = JSON.parse(line) as Record<string, unknown>;
          sent.push(req);
          const answer = answers[String(req.cmd)];
          setImmediate(() => {
            try { stdout.write(JSON.stringify({ id: req.id, ok: true, result: answer ? answer(req) : {} }) + "\n"); }
            catch (error) { stdout.write(JSON.stringify({ id: req.id, ok: false, error: (error as Error).message }) + "\n"); }
          });
        }
        done();
      },
    });
    Object.assign(child, { stdin, stdout, stderr, kill: () => { setImmediate(() => child.emit("exit", null, "SIGTERM")); return true; } });
    return child;
  };
  return { spawner, sent };
}

// Sealing that is visibly not the plain text, so the test can tell the key was sealed.
const sealer: Sealer = {
  encrypt: async (text) => Buffer.from(`sealed:${Buffer.from(text).toString("base64")}`),
  decrypt: async (data) => ({ text: Buffer.from(data.toString().slice(7), "base64").toString(), stale: false }),
};

const KEY = JSON.stringify({ accountUserId: 1, unit: 0, dataCollectSwitch: 0, privateKeyDER: "AAAA" });
const info = { name: "COROS PACE Pro 2F1A6C", display: "PACE Pro 2F1A6C", model: "PACE Pro", firmware: "V3.2206.0", battery: 54 };
const body = (o: object) => JSON.stringify(o);
const ask = (watch: LocalWatch, route: string, json?: object) => watch.answer(new Request(`clink://app/api/desktop/watch${route}`, json ? { method: "POST", body: JSON.stringify(json) } : undefined));
const settle = () => new Promise((r) => setTimeout(r, 30));

describe("Local mode's watch", () => {
  let dir: string;
  let store: LocalStore;
  let local = true;
  beforeEach(() => { dir = mkdtempSync(path.join(tmpdir(), "clink-watch-")); store = new LocalStore(path.join(dir, "clink.db")); local = true; });
  afterEach(() => { store.close(); rmSync(dir, { recursive: true, force: true }); });

  const make = (answers: Record<string, (req: Record<string, unknown>) => unknown>) => {
    const helper = fakeHelper({ hello: () => ({ bluetooth: "ready" }), ...answers });
    const watch = new LocalWatch(dir, { store: () => store, sealer, localMode: () => local, engine: (onEvent, onLog) => new LineDriver(helper.spawner, onEvent, onLog), log: () => undefined });
    return { watch, sent: helper.sent };
  };

  it("keeps only the watch key from the COROS sign-in, sealed", async () => {
    const { watch, sent } = make({ signIn: () => ({ key: KEY, account: "a•••@example.com" }) });
    const status = await (await ask(watch, "/signin", { email: "a@example.com", password: "secret", region: "eu" })).json() as { keySaved: boolean; account: string };
    expect(status.keySaved).toBe(true);
    expect(status.account).toBe("a•••@example.com");
    const sealed = readFileSync(path.join(dir, "watch", "key.bin"), "utf8");
    expect(sealed.startsWith("sealed:")).toBe(true);
    expect(sealed).not.toContain("AAAA");
    // Nothing kept on disk holds the password.
    expect(readFileSync(path.join(dir, "watch", "pairing.json"), "utf8")).not.toContain("secret");
    expect(sent.find((r) => r.cmd === "signIn")).toMatchObject({ region: "eu", takeOver: false });
    watch.stop();
  });

  /** A stand-in engine whose commands answer when the test says: what the pairing dialog meets on a slow Linux watch. */
  const slow = () => {
    const pending = new Map<string, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
    const logs: string[] = [];
    const driver: WatchDriver = {
      running: true,
      call: <T,>(cmd: string) => cmd === "hello" ? Promise.resolve({ bluetooth: "ready" } as T) : cmd === "signIn" ? Promise.resolve({ key: KEY, account: "a•••@example.com" } as T)
        : new Promise<T>((resolve, reject) => pending.set(cmd, { resolve: resolve as (v: unknown) => void, reject })),
      stop: () => { for (const [cmd, w] of pending) { pending.delete(cmd); w.reject(new HelperProblem("Stopped.")); } },
    };
    const watch = new LocalWatch(dir, { store: () => store, sealer, localMode: () => local, engine: () => driver, log: (line) => logs.push(line) });
    return { watch, pending, logs };
  };
  const until = async (check: () => boolean) => { for (let i = 0; i < 100 && !check(); i++) await settle(); };

  it("pairs once the dialog's search ends instead of calling the watch busy, and logs why the connection failed", async () => {
    const { watch, pending, logs } = slow();
    await ask(watch, "/signin", { email: "a@example.com", password: "x", region: "eu" });
    const scanning = ask(watch, "/scan", {});
    await until(() => pending.has("scan"));
    const pairing = ask(watch, "/pair", { name: "COROS APEX 4 46mm 1A2B3C" });
    await settle();
    expect(pending.has("connect")).toBe(false);
    pending.get("scan")!.resolve([{ name: "COROS APEX 4 46mm 1A2B3C" }]);
    await scanning;
    await until(() => pending.has("connect"));
    const detail = { site: "worker.rs:950", operation: "connect", step: "pair", timedOut: false, pairingError: "org.bluez.Error.AuthenticationFailed" };
    pending.get("connect")!.reject(new HelperProblem("Pairing with the watch failed. Check that Bluetooth is on, the watch is awake, and any pairing prompt is confirmed. BlueZ and a pairing agent must be running.", detail));
    const answer = await pairing;
    expect(((await answer.json()) as { error: { message: string } }).error.message).toMatch(/^Pairing with the watch failed/);
    // The helper's diagnostics, most telling first, ahead of the message (the error log keeps 600 characters a line).
    expect(logs).toContain("Watch connection failed [operation=connect step=pair pairingError=org.bluez.Error.AuthenticationFailed timedOut=false site=worker.rs:950]: Pairing with the watch failed. Check that Bluetooth is on, the watch is awake, and any pairing prompt is confirmed. BlueZ and a pairing agent must be running.");
    expect(logs).toContain("Watch pairing started.");
    watch.stop();
  });

  it("lets Cancel stop a connection that hangs, without logging it as a failure", async () => {
    const { watch, pending, logs } = slow();
    await ask(watch, "/signin", { email: "a@example.com", password: "x", region: "eu" });
    const pairing = ask(watch, "/pair", { name: "COROS APEX 4 46mm 1A2B3C" });
    await until(() => pending.has("connect"));
    await ask(watch, "/cancel", {});
    expect((await pairing).status).toBe(400);
    const status = (await (await ask(watch, "")).json()) as { busy: string | null; paired: unknown };
    expect(status).toMatchObject({ busy: null, paired: null });
    expect(logs.filter((l) => l.startsWith("Watch connection"))).toEqual([]);
    watch.stop();
  });

  it("notes a refused task, the watch that connected, a sync that failed, and a link that dropped", async () => {
    const { watch, pending, logs } = slow();
    await ask(watch, "/signin", { email: "a@example.com", password: "x", region: "eu" });
    const pairing = ask(watch, "/pair", { name: "COROS APEX 4 46mm 1A2B3C" });
    await until(() => pending.has("connect"));
    expect((await ask(watch, "/scan", {})).status).toBe(400);
    expect(logs).toContain("Watch search refused: connection under way.");
    pending.get("connect")!.resolve({ name: "COROS APEX 4 46mm 1A2B3C", display: "APEX 4 1A2B3C", model: "APEX 4", firmware: "V3.2208.0" });
    await pairing;
    expect(logs.find((l) => l.startsWith("Watch connected:"))).toMatch(/^Watch connected: APEX 4, firmware V3\.2208\.0, in \d+ s \(\w+\)\.$/);
    // Nothing that names the watch itself (its name ends in part of its serial number).
    expect(logs.some((l) => l.includes("1A2B3C"))).toBe(false);

    await ask(watch, "/sync", {});
    await until(() => pending.has("sync"));
    pending.get("sync")!.reject(new HelperProblem("The watch didn't answer.", { operation: "sync", elapsedMs: 30_400, timedOut: true, characteristics: 6, nested: { no: 1 } }));
    await until(() => logs.some((l) => l.startsWith("Watch sync failed")));
    expect(logs).toContain("Watch sync failed [operation=sync timedOut=true elapsed=30s characteristics=6]: The watch didn't answer.");
    watch.stop();
  });

  it("won't pair or sync outside Local mode", async () => {
    local = false;
    const { watch } = make({});
    const answer = await ask(watch, "/pair", { name: "COROS PACE Pro 2F1A6C" });
    expect(answer.status).toBe(400);
    expect(((await answer.json()) as { error: { message: string } }).error.message).toMatch(/Local mode/);
    watch.stop();
  });

  it("pairs with the saved key, then syncs what the watch read into the store as a phone would", async () => {
    const { watch, sent } = make({
      signIn: () => ({ key: KEY, account: "a•••@example.com" }),
      connect: () => info,
      sync: (req) => ({
        items: [
          { collection: "activity", id: "w1", body: body({ id: "w1", name: "Run", sport: "run" }) },
          { collection: "health.day", id: "2026-11-23", body: body({ day: { year: 2026, month: 11, day: 23 }, steps: 9000 }) },
          { collection: "watch.state", id: "me", body: body({ name: "PACE Pro 2F1A6C", via: "computer", syncedAt: 1 }) },
        ],
        applied: (req.changes as { id: string }[]).filter((c) => c.id === "goal.calories").map((c) => c.id),
        refused: (req.changes as { id: string }[]).filter((c) => c.id === "gpsMode").map((c) => c.id),
        problems: [], watch: info, workouts: 1, healthDays: 1, nights: 0,
      }),
    });
    // Waiting on the Watch page: a calorie goal the watch takes, and a mode it refuses.
    store.write([
      { collection: "watch.change", id: "goal.calories", body: { value: 650, at: 0, from: "web" } },
      { collection: "watch.change", id: "gpsMode", body: { value: "dual", at: 0, from: "web" } },
    ]);
    await ask(watch, "/signin", { email: "a@example.com", password: "x", region: "us" });
    await ask(watch, "/pair", { name: "COROS PACE Pro 2F1A6C" });
    await settle();

    // The key goes to the helper with connect, and only there.
    expect(sent.find((r) => r.cmd === "connect")).toMatchObject({ name: "COROS PACE Pro 2F1A6C", key: KEY });
    // The Watch key card's "Last used": the watch that took the key.
    const key = ((await (await ask(watch, "")).json()) as { key: { lastUsed: { watch: string; at: string } } }).key;
    expect(key.lastUsed.watch).toBe("COROS PACE Pro 2F1A6C");
    expect(sent.filter((r) => r.cmd !== "connect").some((r) => JSON.stringify(r).includes("AAAA"))).toBe(false);

    expect(store.list("activity").map((a) => a.id)).toEqual(["w1"]);
    expect(store.count("health.day")).toBe(1);
    // Both changes are done with: written, or refused and said so in watch.state.
    expect(store.list("watch.change")).toEqual([]);
    const state = store.list("watch.state")[0].body as { via: string; refused: { key: string }[] };
    expect(state.via).toBe("computer");
    expect(state.refused.map((r) => r.key)).toEqual(["gpsMode"]);

    const status = await (await ask(watch, "")).json() as { paired: { display: string }; lastSync: { newActivities: number; applied: number; refused: number } };
    expect(status.paired.display).toBe("PACE Pro 2F1A6C");
    expect(status.lastSync).toMatchObject({ newActivities: 1, applied: 1, refused: 1 });
    watch.stop();
  });

  it("keeps a change made again during the sync", async () => {
    let bumped = false;
    const { watch } = make({
      signIn: () => ({ key: KEY, account: "a" }),
      connect: () => info,
      sync: () => {
        // The athlete changes the goal again while the watch is being read.
        if (!bumped) { bumped = true; store.write([{ collection: "watch.change", id: "goal.calories", body: { value: 700, at: 1, from: "web" } }]); }
        return { items: [], applied: ["goal.calories"], refused: [], problems: [], watch: info, workouts: 0, healthDays: 0, nights: 0 };
      },
    });
    store.write([{ collection: "watch.change", id: "goal.calories", body: { value: 650, at: 0, from: "web" } }]);
    await ask(watch, "/signin", { email: "a@example.com", password: "x", region: "us" });
    await ask(watch, "/pair", { name: "COROS PACE Pro 2F1A6C" });
    await settle();
    expect(store.list("watch.change").map((c) => c.body.value)).toEqual([700]);
    watch.stop();
  });

  it("forgets the key and the pairing together", async () => {
    const { watch } = make({ signIn: () => ({ key: KEY, account: "a" }) });
    await ask(watch, "/signin", { email: "a@example.com", password: "x", region: "us" });
    await ask(watch, "/forget-key", {});
    expect(existsSync(path.join(dir, "watch", "key.bin"))).toBe(false);
    const status = await (await ask(watch, "")).json() as { keySaved: boolean; paired: unknown };
    expect(status).toMatchObject({ keySaved: false, paired: null });
    watch.stop();
  });

  it("takes only the auto-sync choices the page offers", async () => {
    const { watch } = make({});
    expect((await ask(watch, "/autosync", { minutes: 7 })).status).toBe(400);
    expect(((await (await ask(watch, "/autosync", { minutes: 15 })).json()) as { autoSyncMinutes: number }).autoSyncMinutes).toBe(15);
    expect((await ask(watch, "/autosync", { minutes: 180 })).status).toBe(400);
    watch.stop();
  });
  it("changes the watch's own settings through the helper, checking what the page sends", async () => {
    const switches = [{ key: "doNotDisturb", value: 1, values: { 0: "Off", 1: "On" }, edit: [1, 0] }];
    const { watch, sent } = make({
      signIn: () => ({ key: KEY, account: "a•••@example.com" }),
      connect: () => info,
      sync: () => ({ items: [], applied: [], refused: [], problems: [], watch: info, workouts: 0, healthDays: 0, nights: 0 }),
      settings: () => ({ switches, profile: { maxHR: 190 }, sleep: { bedtime: 1380, wake: 420 }, problems: [] }),
      setSwitch: (req) => ({ switches: [{ ...switches[0], value: req.value }] }),
      setProfile: (req) => ({ profile: { maxHR: req.maxHR } }),
      setSleep: (req) => ({ sleep: { bedtime: req.bedtime, wake: req.wake } }),
      ring: () => ({ status: 1 }),
    });
    // Not paired yet: nothing reaches the watch.
    expect((await ask(watch, "/settings")).status).toBe(400);
    await ask(watch, "/signin", { email: "a@example.com", password: "x", region: "us" });
    await ask(watch, "/pair", { name: "COROS PACE Pro 2F1A6C" });
    await settle();

    expect(((await (await ask(watch, "/settings")).json()) as { sleep: unknown }).sleep).toEqual({ bedtime: 1380, wake: 420 });
    expect(((await (await ask(watch, "/setting", { key: "doNotDisturb", value: 0 })).json()) as { switches: { value: number }[] }).switches[0].value).toBe(0);
    expect((await ask(watch, "/setting", { key: "do-not; disturb", value: 0 })).status).toBe(400);
    expect((await ask(watch, "/setting", { key: "doNotDisturb", value: 1.5 })).status).toBe(400);
    expect((await ask(watch, "/profile", { maxHR: 188, zoneType: "reserve" })).status).toBe(200);
    expect(sent.find((r) => r.cmd === "setProfile")).toMatchObject({ maxHR: 188, zoneType: "reserve" });
    expect((await ask(watch, "/profile", { maxHR: "fast" })).status).toBe(400);
    expect((await ask(watch, "/profile", { zoneType: "lactate" })).status).toBe(400);
    expect((await ask(watch, "/sleep", { bedtime: 1380, wake: 1440 })).status).toBe(400);
    expect(((await (await ask(watch, "/sleep", { bedtime: 1350, wake: 390 })).json()) as { sleep: unknown }).sleep).toEqual({ bedtime: 1350, wake: 390 });
    expect(((await (await ask(watch, "/ring", {})).json()) as { status: number }).status).toBe(1);

    // Outside Local mode the watch isn't touched.
    local = false;
    expect((await ask(watch, "/ring", {})).status).toBe(400);
    watch.stop();
  });
  it("keeps the weather place rounded, sends it with each sync, and installs faces through the helper", async () => {
    const slots = { slots: [{ slot: 0, faceId: 7 }, { slot: 1 }], shown: 0 };
    const { watch, sent } = make({
      signIn: () => ({ key: KEY, account: "a•••@example.com" }),
      connect: () => info,
      sync: () => ({ items: [], applied: [], refused: [], problems: [], watch: info, workouts: 0, healthDays: 0, nights: 0, weatherSent: true }),
      weather: () => ({ sent: true }),
      faces: () => slots,
      showFace: (req) => ({ ...slots, shown: req.slot }),
      install: (req) => {
        // The BIN reaches the helper as a file, never in the message.
        expect(readFileSync(String(req.path)).toString()).toBe("BIN");
        return { slots: [{ slot: 0, faceId: 7 }, { slot: 1, faceId: 9 }], shown: 0, installed: 1 };
      },
    });
    await ask(watch, "/signin", { email: "a@example.com", password: "x", region: "us" });
    await ask(watch, "/pair", { name: "COROS PACE Pro 2F1A6C" });
    await settle();

    expect((await ask(watch, "/weather", { place: { latitude: 120, longitude: 0, city: "Nowhere" } })).status).toBe(400);
    const status = (await (await ask(watch, "/weather", { place: { latitude: 27.71723, longitude: 85.32399, city: "Kathmandu" } })).json()) as { weather: unknown; weatherSentAt: string | null };
    expect(status.weather).toEqual({ latitude: 27.72, longitude: 85.32, city: "Kathmandu" });
    expect(status.weatherSentAt).not.toBeNull();
    expect(sent.find((r) => r.cmd === "weather")).toMatchObject({ place: { latitude: 27.72, longitude: 85.32 } });
    await ask(watch, "/sync", {});
    await settle();
    expect(sent.filter((r) => r.cmd === "sync").at(-1)).toMatchObject({ weather: { city: "Kathmandu" } });

    expect(((await (await ask(watch, "/faces")).json()) as { shown: number }).shown).toBe(0);
    expect((await ask(watch, "/faces/show", { slot: 1, faceId: -1 })).status).toBe(400);
    expect(((await (await ask(watch, "/faces/show", { slot: 0, faceId: 7 })).json()) as { shown: number }).shown).toBe(0);
    expect(watch.faceConnection()).toMatchObject({ connected: true, model: "PACE Pro" });
    const done = await watch.installFace(Buffer.from("BIN"), { slot: 1, expectedFaceId: null, replace: false });
    expect(done.installed).toBe(1);
    expect(sent.find((r) => r.cmd === "install")).toMatchObject({ slot: 1, replace: false });
    // The BIN's file is gone once the helper has it.
    expect(existsSync(String(sent.find((r) => r.cmd === "install")!.path))).toBe(false);

    local = false;
    expect(watch.faceConnection().connected).toBe(false);
    watch.stop();
  });

  it("connects again when a sync or a face install finds the link gone, but not after Disconnect", async () => {
    let emit: (e: HelperEvent) => void = () => {};
    // What the next sync or install does: the watch has walked off, or the read just fails with the link up.
    let next: "ok" | "gone" | "fails" = "ok";
    const calls: string[] = [];
    const synced = { items: [], applied: [], refused: [], problems: [], watch: info, workouts: 0, healthDays: 0, nights: 0 };
    const watch = new LocalWatch(dir, {
      store: () => store, sealer, localMode: () => true, log: () => undefined,
      engine: (onEvent) => {
        emit = onEvent;
        return {
          running: true, stop: () => {},
          call: async <T,>(cmd: string) => {
            calls.push(cmd);
            if (cmd === "sync" || cmd === "install" || cmd === "faces") {
              const now = next;
              next = "ok";
              if (now === "gone") { emit({ event: "disconnected" }); throw new Error("The watch disconnected. Keep it nearby and reconnect."); }
              if (now === "fails") throw new Error("The watch sent something unexpected.");
            }
            const answers: Record<string, unknown> = { hello: { bluetooth: "ready" }, signIn: { key: KEY, account: "a" }, connect: info, sync: synced, install: { slots: [], shown: 0, installed: 1 }, faces: { slots: [], shown: 0 } };
            return answers[cmd] as T;
          },
        };
      },
    });
    const connects = () => calls.filter((c) => c === "connect").length;
    const connected = async () => ((await (await ask(watch, "")).json()) as { connected: unknown }).connected;
    await ask(watch, "/signin", { email: "a@example.com", password: "x", region: "us" });
    await ask(watch, "/pair", { name: "COROS PACE Pro 2F1A6C" });
    await settle();
    expect(connects()).toBe(1);

    // The watch walked off since the last request: the sync connects again and reads.
    next = "gone";
    const last = await watch.sync();
    expect(last.problems).toEqual([]);
    expect(connects()).toBe(2);
    expect(await connected()).not.toBeNull();

    // The same for a face.
    next = "gone";
    expect((await watch.installFace(Buffer.from("BIN"))).installed).toBe(1);
    expect(connects()).toBe(3);

    // And for reading the slots (Studio's Send → Watch), which says the link is up only while it is.
    expect(watch.faceConnection()).toMatchObject({ connected: true, linked: true });
    next = "gone";
    expect((await watch.faces()).shown).toBe(0);
    expect(connects()).toBe(4);
    emit({ event: "disconnected" });
    expect(watch.faceConnection()).toMatchObject({ connected: true, linked: false });
    expect((await watch.faces()).shown).toBe(0);
    expect(connects()).toBe(5);

    // A failure with the link up is just a failure.
    next = "fails";
    await expect(watch.sync()).rejects.toThrow(/unexpected/);
    expect(connects()).toBe(5);
    expect(await connected()).not.toBeNull();

    // Let go from here while a sync runs (Disconnect, or Cancel): not connected again behind the athlete's back.
    next = "gone";
    const running = watch.sync();
    watch.disconnect();
    await expect(running).rejects.toThrow(/disconnected/);
    expect(connects()).toBe(5);
    expect(await connected()).toBeNull();

    // App shutdown (`stop()`) while a sync runs over an existing link must not reconnect either.
    await watch.sync();
    expect(connects()).toBe(6);
    next = "gone";
    const stopping = watch.sync();
    watch.stop();
    await expect(stopping).rejects.toThrow(/disconnected/);
    expect(connects()).toBe(6);
    expect(await connected()).toBeNull();

    // A face install that connects fresh and drops mid-install must fail instead of retrying on a second connect.
    next = "gone";
    await expect(watch.installFace(Buffer.from("BIN"))).rejects.toThrow(/disconnected/);
    expect(connects()).toBe(7);
  });

  it("asks once per USB prompt, answers through the engine, and keeps CorosLink's quiet times", async () => {
    let emit: (e: HelperEvent) => void = () => {};
    let refuse = false;
    const calls: { cmd: string; fields: Record<string, unknown> }[] = [];
    const questions: { signal: AbortSignal; answer: (allow: boolean) => void }[] = [];
    const watch = new LocalWatch(dir, {
      store: () => store, sealer, localMode: () => true, log: () => undefined,
      engine: (onEvent) => {
        emit = onEvent;
        return {
          running: true, stop: () => {},
          call: async <T,>(cmd: string, fields: Record<string, unknown> = {}) => {
            calls.push({ cmd, fields });
            const answers: Record<string, unknown> = { hello: { bluetooth: "ready" }, signIn: { key: KEY, account: "a" }, connect: info, usbAccess: { sent: true } };
            if (cmd === "usbAccess" && refuse) throw new Error("The watch didn't take the answer about USB.");
            if (!(cmd in answers)) throw new Error("not in this test");
            return answers[cmd] as T;
          },
        };
      },
      usbAccess: (signal) => new Promise<boolean>((answer) => questions.push({ signal, answer })),
    });
    const answered = () => calls.filter((c) => c.cmd === "usbAccess").map((c) => c.fields.allow);

    // Before the watch is linked here, the COROS app answers.
    emit({ event: "usbAccess", asking: true });
    expect(questions).toHaveLength(0);
    await ask(watch, "/signin", { email: "a@example.com", password: "x", region: "us" });
    await ask(watch, "/pair", { name: "COROS PACE Pro 2F1A6C" });
    await settle();

    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const start = Date.now();
      // The watch asks every 5 s: one dialog, however often it asks.
      emit({ event: "usbAccess", asking: true });
      emit({ event: "usbAccess", asking: true });
      expect(questions).toHaveLength(1);
      questions[0].answer(true);
      await settle();
      expect(answered()).toEqual([true]);
      // Ten minutes for a sync or transfer to free the link.
      expect(calls.at(-1)!.fields.until).toBe(start + USB_WAIT_MS);
      // Prompts sent before the answer arrived aren't asked about…
      emit({ event: "usbAccess", asking: true });
      expect(questions).toHaveLength(1);
      // …but a new one after the quiet time is.
      vi.setSystemTime(start + USB_ANSWER_QUIET_MS + 1);
      emit({ event: "usbAccess", asking: true });
      expect(questions).toHaveLength(2);
      questions[1].answer(false);
      await settle();
      expect(answered()).toEqual([true, false]);
      // After Don't Allow, 30 s pass before it's asked about again.
      vi.setSystemTime(start + USB_ANSWER_QUIET_MS + USB_DECLINE_QUIET_MS - 1000);
      emit({ event: "usbAccess", asking: true });
      expect(questions).toHaveLength(2);
      vi.setSystemTime(start + USB_ANSWER_QUIET_MS + USB_DECLINE_QUIET_MS + 1000);
      emit({ event: "usbAccess", asking: true });
      expect(questions).toHaveLength(3);
      // The watch stops asking (cable out, answered on the watch): the dialog goes, and nothing is sent.
      emit({ event: "usbAccess", asking: false });
      expect(questions[2].signal.aborted).toBe(true);
      questions[2].answer(true);
      await settle();
      expect(answered()).toEqual([true, false]);
      // Asked again while the link drops: withdrawn too.
      emit({ event: "usbAccess", asking: true });
      expect(questions).toHaveLength(4);
      emit({ event: "disconnected" });
      expect(questions[3].signal.aborted).toBe(true);
      // Electron closes a dialog whose signal aborts.
      questions[3].answer(false);
      await settle();

      // A watch that won't take the answer (a model it wasn't checked on) isn't asked about again until it reconnects.
      await ask(watch, "/pair", { name: "COROS PACE Pro 2F1A6C" });
      await settle();
      refuse = true;
      emit({ event: "usbAccess", asking: true });
      expect(questions).toHaveLength(5);
      questions[4].answer(true);
      await settle();
      vi.setSystemTime(Date.now() + USB_DECLINE_QUIET_MS * 10);
      emit({ event: "usbAccess", asking: true });
      expect(questions).toHaveLength(5);
      emit({ event: "disconnected" });
      await ask(watch, "/pair", { name: "COROS PACE Pro 2F1A6C" });
      await settle();
      emit({ event: "usbAccess", asking: true });
      expect(questions).toHaveLength(6);
    } finally {
      vi.useRealTimers();
      watch.stop();
    }
  });
});
