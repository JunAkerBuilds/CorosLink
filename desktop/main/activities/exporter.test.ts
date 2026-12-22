import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ActivityExport, type BatchStatus, type ExportHost } from "./exporter";
import { backupName, exportActivity, recordingOf, trimRecording } from "./exportFormats";
import { sampleRunFit } from "./exportFixture";

type Body = Record<string, unknown>;
const REF = 978_307_200;
const START = 1_782_424_729 - REF;

function setup(over: Partial<ExportHost> = {}, items: Record<string, Body> = {}) {
  const folder = mkdtempSync(path.join(tmpdir(), "clink-export-"));
  const fitFolder = path.join(folder, "fit");
  mkdirSync(fitFolder, { recursive: true });
  const saved: string[] = [];
  const revealed: string[] = [];
  const store = {
    get: (c: string, id: string) => items[`${c}/${id}`],
    list: (c: string) => Object.entries(items).filter(([k]) => k.startsWith(`${c}/`)).map(([k, body]) => ({ id: k.slice(c.length + 1), body })),
  };
  const out = path.join(folder, "out");
  const exporter = new ActivityExport({
    store: () => store, fitFolder,
    saveDialog: async (name) => { saved.push(name); return path.join(folder, name); },
    folderDialog: async () => out,
    reveal: (target) => revealed.push(target),
    wait: async () => {},
    ...over,
  });
  const call = async (method: string, rest: string, body?: unknown) => {
    const response = await exporter.answer(new Request(`clink://app/api/desktop/activity-export${rest}`, { method, ...(body ? { body: JSON.stringify(body) } : {}) }));
    return { status: response.status, body: (await response.json()) as Record<string, unknown> };
  };
  const until = async (state: BatchStatus["state"]) => {
    for (let i = 0; i < 200; i++) {
      const s = (await call("GET", "/folder")).body as unknown as BatchStatus;
      if (s.state === state) return s;
      await new Promise((r) => setTimeout(r, 5));
    }
    throw new Error("never " + state);
  };
  return { folder, fitFolder, out, saved, revealed, call, until };
}

const activity = (id: string, name = "Ottawa Run", start = START): Body => ({ id, name, sport: "run", sportCode: 100, start, durationSeconds: 180, distanceMeters: 540 });
const copy: Body = { streams: { axis: "time", x: [0, 60, 120, 180], hr: [120, 130, 140, 150], speedMps: [3, 3, 3, 3] }, route: [[45.39, -75.75], [45.391, -75.751]] };

describe("activity export", () => {
  it("saves the FIT file this computer keeps, as it is, named after the activity", async () => {
    const s = setup({}, { "activity/coros-1-0": activity("coros-1-0") });
    const fit = sampleRunFit();
    writeFileSync(path.join(s.fitFolder, "coros-1-0.fit"), fit);
    const offer = await s.call("GET", "?id=coros-1-0");
    expect(offer.body).toMatchObject({ formats: ["fit", "gpx", "tcx", "kml", "csv"], source: "fit" });
    const r = await s.call("POST", "/save", { id: "coros-1-0", format: "fit" });
    expect(r.body).toMatchObject({ saved: true, file: "Ottawa Run.fit", source: "fit" });
    expect(new Uint8Array(readFileSync(path.join(s.folder, "Ottawa Run.fit")))).toEqual(fit);
    await s.call("POST", "/reveal");
    expect(s.revealed).toEqual([path.join(s.folder, "Ottawa Run.fit")]);
  });

  it("fetches COROS's original when there's no file here, and keeps it", async () => {
    const asked: string[] = [];
    const fit = sampleRunFit();
    const s = setup({
      canAskCoros: () => true,
      originalFile: async (id, sport, type) => { asked.push(`${id}/${sport}/${type}`); return fit; },
    }, { "activity/478466469567430758": activity("478466469567430758"), "activity.detail/478466469567430758": copy });
    expect((await s.call("GET", "?id=478466469567430758")).body).toMatchObject({ source: "coros" });
    const r = await s.call("POST", "/save", { id: "478466469567430758", format: "csv" });
    expect(r.body).toMatchObject({ saved: true, source: "coros" });
    expect(asked).toEqual(["478466469567430758/100/4"]);
    expect(existsSync(path.join(s.fitFolder, "478466469567430758.fit"))).toBe(true);
    // Kept: the next export doesn't ask COROS again.
    await s.call("POST", "/save", { id: "478466469567430758", format: "gpx" });
    expect(asked).toHaveLength(1);
  });

  it("falls back to C-LINK's copy and says so", async () => {
    const s = setup({ canAskCoros: () => false }, { "activity/478466469567430758": activity("478466469567430758"), "activity.detail/478466469567430758": copy });
    expect((await s.call("GET", "?id=478466469567430758")).body).toMatchObject({ formats: ["fit", "gpx", "tcx", "kml", "csv"], source: "copy" });
    const r = await s.call("POST", "/save", { id: "478466469567430758", format: "tcx" });
    expect(r.body).toMatchObject({ saved: true, source: "copy" });
  });

  it("says why there's no file, before any dialog", async () => {
    const s = setup({}, { "activity/a": activity("a"), "activity.detail/a": { streams: { axis: "time", x: [0, 1], hr: [100, 101] } } });
    const gpx = await s.call("POST", "/save", { id: "a", format: "gpx" });
    expect(gpx.status).toBe(422);
    expect(String((gpx.body.error as { message: string }).message)).toContain("GPS");
    const none = await s.call("POST", "/save", { id: "b", format: "fit" });
    expect(none.status).toBe(404);
    expect((await s.call("POST", "/save", { id: "a", format: "pdf" })).status).toBe(400);
    expect(s.saved).toEqual([]);
  });

  it("saves the latest activity's FIT for Coach settings", async () => {
    const s = setup({}, { "activity/old": activity("old", "Old", START - 1000), "activity/new": activity("new", "New", START) });
    writeFileSync(path.join(s.fitFolder, "new.fit"), sampleRunFit());
    writeFileSync(path.join(s.fitFolder, "old.fit"), sampleRunFit());
    expect((await s.call("POST", "/save", { id: "latest", format: "fit" })).body).toMatchObject({ saved: true, file: "New.fit" });
  });

  // CorosLink's backup (replacement-checklist §15): YYYY-MM-DD_<name>_<id>.<ext>, files already there skipped, 250 ms
  // between COROS downloads, progress and Stop.
  it("exports many into a folder, skipping files already there", async () => {
    const waits: number[] = [];
    const items = { "activity/a": activity("a", "One"), "activity/b": activity("b", "Two"), "activity/c": activity("c", "Three"), "activity.detail/c": copy };
    const s = setup({ wait: async (ms) => { waits.push(ms); } }, items);
    writeFileSync(path.join(s.fitFolder, "a.fit"), sampleRunFit());
    mkdirSync(s.out, { recursive: true });
    const bName = backupName(exportActivity("b", items["activity/b"])!, "gpx");
    writeFileSync(path.join(s.out, bName), "already");
    expect((await s.call("POST", "/folder", { ids: ["a", "b", "c", "missing"], format: "gpx" })).body).toMatchObject({ state: "running", total: 4 });
    const done = await s.until("done");
    expect(done).toMatchObject({ total: 4, done: 4, written: 2, skipped: 1, missing: 1, fromCopy: 1 });
    expect(readdirSync(s.out).sort()).toEqual([bName, backupName(exportActivity("a", items["activity/a"])!, "gpx"), backupName(exportActivity("c", items["activity/c"])!, "gpx")].sort());
    expect(readFileSync(path.join(s.out, bName), "utf8")).toBe("already");
    // Nothing came from COROS, so nothing waited.
    expect(waits).toEqual([]);
  });

  it("waits 250 ms between COROS downloads and stops when asked", async () => {
    const waits: number[] = [];
    let release: () => void = () => {};
    const s = setup({
      canAskCoros: () => true,
      originalFile: async () => sampleRunFit(),
      wait: (ms) => { waits.push(ms); return new Promise((r) => { release = r; }); },
    }, { "activity/1": activity("1", "One"), "activity/2": activity("2", "Two"), "activity/3": activity("3", "Three") });
    await s.call("POST", "/folder", { ids: ["1", "2", "3"], format: "fit" });
    for (let i = 0; i < 100 && waits.length === 0; i++) await new Promise((r) => setTimeout(r, 5));
    expect(waits).toEqual([250]);
    await s.call("DELETE", "/folder");
    release();
    const stopped = await s.until("stopped");
    expect(stopped.written).toBe(1);
  });

  it("saves COROS's own CSV as it comes, only when COROS can be asked", async () => {
    const coros = new TextEncoder().encode("Split,Time,Distance\r\n1,4:58,1.00\r\n");
    const asked: number[] = [];
    let signedIn = true;
    const items = { "activity/478466469567430758": activity("478466469567430758"), "activity.detail/478466469567430758": copy };
    const s = setup({ canAskCoros: () => signedIn, originalFile: async (_id, _sport, type) => { asked.push(type); return coros; } }, items);
    expect(((await s.call("GET", "?id=478466469567430758")).body.formats as string[])).toContain("coros-csv");
    const r = await s.call("POST", "/save", { id: "478466469567430758", format: "coros-csv" });
    expect(r.body).toMatchObject({ saved: true, file: "Ottawa Run.csv", source: "coros" });
    expect(asked).toEqual([0]);
    expect(new Uint8Array(readFileSync(path.join(s.folder, "Ottawa Run.csv")))).toEqual(coros);
    // In a folder, beside C-LINK's CSV of the same activity.
    expect(backupName(exportActivity("1", items["activity/478466469567430758"])!, "coros-csv")).toMatch(/_1_coros\.csv$/);
    signedIn = false;
    expect(((await s.call("GET", "?id=478466469567430758")).body.formats as string[])).not.toContain("coros-csv");
    const no = await s.call("POST", "/save", { id: "478466469567430758", format: "coros-csv" });
    expect(no.status).toBe(422);
    // A watch activity COROS doesn't know by this id never offers it.
    const w = setup({ canAskCoros: () => true, originalFile: async () => coros }, { "activity/coros-1-0": activity("coros-1-0") });
    writeFileSync(path.join(w.fitFolder, "coros-1-0.fit"), new Uint8Array(0));
    expect(((await w.call("GET", "?id=coros-1-0")).body.formats as string[])).not.toContain("coros-csv");
  });

  it("exports only the kept part of a trimmed activity, in every format, from the FIT file and from the copy", async () => {
    const trim = { axis: "time", from: 0.5, to: 1 };
    const whole = setup({}, { "activity/A": activity("A"), "activity.detail/A": copy });
    const cut = setup({}, { "activity/A": activity("A"), "activity.detail/A": copy, "activity.trim/A": trim });
    const rows = async (s: typeof whole, format: string) => {
      const file = String((await s.call("POST", "/save", { id: "A", format })).body.file);
      return readFileSync(path.join(s.folder, file));
    };
    const times = (csv: Buffer) => csv.toString().trim().split("\r\n").slice(1).map((l) => l.split(",")[0]);
    expect(times(await rows(cut, "csv"))[0] > times(await rows(whole, "csv"))[0]).toBe(true);
    for (const s of [whole, cut]) writeFileSync(path.join(s.fitFolder, "A.fit"), sampleRunFit());
    const all = times(await rows(whole, "csv")), kept = times(await rows(cut, "csv"));
    expect(kept.length).toBeLessThan(all.length * 0.6);
    expect(all.slice(-kept.length)).toEqual(kept);
    // The FIT is made again from the kept part: the file here holds the whole recording, start point and all.
    const fit = recordingOf({ kind: "fit", fit: new Uint8Array(await rows(cut, "fit")) }, exportActivity("A", activity("A"))!)!;
    expect(fit.samples).toHaveLength(kept.length);
    expect(fit.start).toBe(Date.parse(kept[0]) / 1000);
    const first = (await rows(whole, "gpx")).toString().match(/<trkpt [^>]*>/)![0];
    expect((await rows(cut, "gpx")).toString()).not.toContain(first);
  });

  it("leaves COROS's own CSV, which is the whole recording, out for a trimmed activity", async () => {
    const id = "478466469567430758";
    const s = setup({ canAskCoros: () => true, originalFile: async () => new Uint8Array([1]) }, { [`activity/${id}`]: activity(id), [`activity.detail/${id}`]: copy, [`activity.trim/${id}`]: { axis: "time", from: 0.5, to: 1 } });
    expect((await s.call("GET", `?id=${id}`)).body.formats).not.toContain("coros-csv");
    expect((await s.call("POST", "/save", { id, format: "coros-csv" })).status).toBe(422);
  });
});

describe("trimming a recording for export", () => {
  it("closes a middle cut up and keeps nothing from inside it", () => {
    const samples = Array.from({ length: 101 }, (_, i) => ({ elapsed: i, distance: i * 3, latitude: 45 + i / 1000, longitude: -75 }));
    const out = trimRecording({ samples, laps: [{ start: 0, seconds: 50, meters: 150 }, { start: 50, seconds: 50, meters: 150 }], track: [], start: 1000, full: true },
      { axis: "distance", from: 0.1, to: 0.9, cut: { from: 0.4, to: 0.6 } })!;
    expect(out.start).toBe(1010);
    expect(out.samples[0]).toMatchObject({ elapsed: 0, distance: 0 });
    expect(out.samples.every((s, i, all) => i === 0 || s.elapsed > all[i - 1].elapsed)).toBe(true);
    expect(out.samples.at(-1)!.distance).toBeCloseTo(180, 5);
    expect(out.track.some((p) => p.latitude < 45.0095 || p.latitude > 45.0905 || (p.latitude > 45.0405 && p.latitude < 45.0595))).toBe(false);
    expect(out.laps.map((l) => l.seconds)).toEqual([30, 30]);
  });
});
