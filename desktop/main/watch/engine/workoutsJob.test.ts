// A sync's workouts in their worker: the built worker gives what the same work gives in this thread, and one that
// fails, stops, sticks or outlives the watch's link marks nothing as sent.
import { build } from "esbuild";
import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { describe as describeWatch } from "./engine";
import { Kept } from "./kept";
import { sync } from "./sync";
import { fakeSession, FakeWatch } from "./watchData.fake";
import { readWorkouts, workoutsInWorker, type MakeWorkouts } from "./workoutsJob";

const root = path.resolve(import.meta.dirname, "../../../..");
const fixture = (name: string) => readFileSync(path.join(import.meta.dirname, "fixtures", name));
const folder = () => mkdtempSync(path.join(tmpdir(), "clink-workouts-"));
const ID = "coros-1767247200-0";
let built = "";

/** A stand-in worker script. */
function script(code: string): string {
  const file = path.join(folder(), "worker.cjs");
  writeFileSync(file, `const { parentPort } = require("node:worker_threads");\n${code}`);
  return file;
}

beforeAll(async () => {
  built = path.join(folder(), "watchWorkouts.cjs");
  // As scripts/build-main.mjs builds it.
  await build({
    entryPoints: [path.join(import.meta.dirname, "workoutsWorker.ts")], outfile: built, bundle: true, platform: "node", format: "cjs",
    target: "node22", external: ["electron"], tsconfig: path.join(root, "tsconfig.json"), logLevel: "silent", minify: true, keepNames: true,
  });
});

describe("workouts in a worker", () => {
  for (const name of ["sport-record-synthetic", "sport-record-gear"]) {
    it(`makes the same items and FIT files as this thread for ${name}`, async () => {
      const here = folder(), there = folder();
      const file = fixture(`${name}.bin`);
      const expected = readWorkouts({ file, folder: here, thresholdHR: 160 });
      expect(expected.items.length).toBeGreaterThan(0);
      expect(await workoutsInWorker(built)({ file, folder: there, thresholdHR: 160 })).toEqual(expected);
      const fits = readdirSync(path.join(here, "fit"));
      expect(fits.length).toBe(expected.count);
      expect(readdirSync(path.join(there, "fit"))).toEqual(fits);
      for (const f of fits) expect(readFileSync(path.join(there, "fit", f)).equals(readFileSync(path.join(here, "fit", f)))).toBe(true);
    });
  }

  it("leaves out details already sent, and gives nothing for a file that isn't one", async () => {
    const at = folder();
    new Kept(at).saveDetails(new Set([ID]));
    const again = await workoutsInWorker(built)({ file: fixture("sport-record-synthetic.bin"), folder: at });
    expect(again).toEqual({ items: [], count: 1, details: [ID] });
    expect(await workoutsInWorker(built)({ file: new Uint8Array(4096), folder: at })).toEqual({ items: [], count: 0, details: [ID] });
  });

  it("works in this thread when the worker isn't built", async () => {
    const made = await workoutsInWorker(path.join(folder(), "none.cjs"))({ file: fixture("sport-record-synthetic.bin"), folder: folder() });
    expect(made.details).toEqual([ID]);
  });

  it("fails when the worker throws, stops, or says nothing in time", async () => {
    const request = { file: new Uint8Array(0), folder: folder() };
    await expect(workoutsInWorker(script(`parentPort.on("message", () => { throw new Error("broken"); });`))(request)).rejects.toThrow("broken");
    await expect(workoutsInWorker(script(`parentPort.on("message", () => process.exit(0));`))(request)).rejects.toThrow("stopped");
    await expect(workoutsInWorker(script(`parentPort.on("message", () => { for (;;); });`), 200)(request)).rejects.toThrow("too long");
  });

  it("gives each workout its own time, so a long history isn't cut off", async () => {
    const slow = script(`parentPort.on("message", () => {
      let n = 0;
      const timer = setInterval(() => {
        if (++n < 10) return parentPort.postMessage({ workout: true });
        clearInterval(timer);
        parentPort.postMessage({ result: { items: [], count: 10, details: [] } });
      }, 200);
    });`);
    expect((await workoutsInWorker(slow, 1_500)({ file: new Uint8Array(0), folder: folder() })).count).toBe(10);
  });

  it("ends the worker once the watch is gone", async () => {
    const at = folder();
    const late = path.join(at, "late");
    const endless = script(`parentPort.on("message", () => {
      setInterval(() => parentPort.postMessage({ workout: true }), 20);
      setTimeout(() => require("node:fs").writeFileSync(${JSON.stringify(late)}, ""), 700);
    });`);
    let connected = true;
    setTimeout(() => { connected = false; }, 100);
    await expect(workoutsInWorker(endless)({ file: new Uint8Array(0), folder: at }, () => connected)).rejects.toThrow(/disconnected/);
    await new Promise((r) => setTimeout(r, 900));
    expect(existsSync(late)).toBe(false);
  });
});

describe("a sync with its workouts in a worker", () => {
  function setup() {
    const watch = new FakeWatch();
    watch.dailyHistory = fixture("health-daily-1.bin");
    watch.sportRecordFile = fixture("sport-record-synthetic.bin");
    const { session } = fakeSession(watch);
    const kept = new Kept(folder());
    const run = (makeWorkouts: MakeWorkouts) => sync(
      { session, info: () => watch.info, isConnected: () => watch.isConnected, describe: describeWatch, emit: () => {}, makeWorkouts },
      { kept, changes: [], weather: null },
    );
    return { watch, kept, run };
  }
  const details = (r: { items: { collection: string; id: string }[] }) => r.items.filter((i) => i.collection === "activity.detail").map((i) => i.id);

  it("hands back the workouts and notes their details as sent", async () => {
    const { kept, run } = setup();
    const result = await run(workoutsInWorker(built));
    expect(result.problems).toEqual([]);
    expect(result.workouts).toBe(1);
    expect(details(result)).toEqual([ID]);
    expect(kept.details()).toEqual(new Set([ID]));
    expect(details(await run(workoutsInWorker(built)))).toEqual([]);
  });

  it("reports a failed worker, hands back the rest, and sends the details next time", async () => {
    const { kept, run } = setup();
    const result = await run(workoutsInWorker(script(`parentPort.on("message", () => { throw new Error("broken"); });`)));
    expect(result.problems).toEqual(["workouts: broken"]);
    expect(result.workouts).toBe(0);
    expect(result.items.some((i) => i.collection === "health.day")).toBe(true);
    expect(result.items.at(-1)?.collection).toBe("watch.state");
    expect(kept.details()).toEqual(new Set());
    expect(details(await run(workoutsInWorker(built)))).toEqual([ID]);
  });

  it("fails when the watch goes while they are made, and sends the details next time", async () => {
    const { watch, kept, run } = setup();
    await expect(run(async (request) => {
      const made = await workoutsInWorker(built)(request);
      watch.isConnected = false;
      return made;
    })).rejects.toThrow(/disconnected/);
    expect(kept.details()).toEqual(new Set());
    watch.isConnected = true;
    expect(details(await run(workoutsInWorker(built)))).toEqual([ID]);
  });
});
