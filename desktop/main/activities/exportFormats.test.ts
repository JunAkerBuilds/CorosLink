import { describe, expect, it } from "vitest";
import { writeFit } from "../watch/engine/fitWriter";
import { recordingFromFit } from "../watch/engine/activityRecording";
import {
  backupName, exportActivity, exportBytes, formatsFor, recordingFromCopy, recordingOf, RECORD_COLUMNS, safeName, suggestedName, toRecordsCsv, trimRecording,
  type ExportActivity,
} from "./exportFormats";
import { sampleRunFit, START } from "./exportFixture";

const run: ExportActivity = { id: "481944391810842725", name: "Ottawa Run", sport: "run", sportCode: 100, start: START, durationS: 180, distanceM: 540, avgHr: 135, maxHr: 149 };
const text = (b: Uint8Array | null) => new TextDecoder().decode(b ?? new Uint8Array());

describe("activity export formats", () => {
  it("reads the store's activity, its start in seconds since 2001", () => {
    const a = exportActivity("1", { name: "  Ottawa Run ", sport: "run", sportCode: 100, start: 804117529, durationSeconds: 1442, distanceMeters: 3250, averageHR: 142 });
    expect(a).toMatchObject({ name: "Ottawa Run", start: 804117529 + 978_307_200, durationS: 1442, distanceM: 3250, avgHr: 142 });
    expect(exportActivity("2", { name: "x" })).toBeNull();
  });

  it("exports a FIT file this computer has byte for byte", () => {
    const fit = sampleRunFit();
    expect(exportBytes("fit", { kind: "fit", fit }, run)).toBe(fit);
  });

  it("offers every format for a recording with a track, and no GPX or KML without one", () => {
    const fit = sampleRunFit();
    expect(formatsFor(recordingOf({ kind: "fit", fit }, run))).toEqual(["fit", "gpx", "tcx", "kml", "csv"]);
    const indoor = recordingFromCopy({ streams: { axis: "time", x: [0, 1, 2], hr: [100, 101, 102] } }, run);
    expect(formatsFor(indoor)).toEqual(["fit", "tcx", "csv"]);
    expect(exportBytes("gpx", { kind: "copy", detail: { streams: { axis: "time", x: [0, 1, 2] } } }, run)).toBeNull();
    expect(formatsFor(null)).toEqual([]);
  });

  it("writes every sample's biometrics to the CSV, with UTC times and steps a minute", () => {
    const r = recordingOf({ kind: "fit", fit: sampleRunFit() }, run)!;
    const lines = toRecordsCsv(r, run).split("\r\n");
    expect(lines[0]).toBe(RECORD_COLUMNS.join(","));
    expect(lines).toHaveLength(181 + 2);
    const first = lines[1].split(",");
    const col = (name: (typeof RECORD_COLUMNS)[number]) => first[RECORD_COLUMNS.indexOf(name)];
    expect(col("timestamp_utc")).toBe(new Date(START * 1000).toISOString().replace(".000Z", "Z"));
    expect(col("heart_rate_bpm")).toBe("120");
    expect(col("cadence_spm")).toBe("170");
    expect(col("power_w")).toBe("240");
    expect(col("stride_length_mm")).toBe("1060");
    expect(col("ground_contact_ms")).toBe("240");
    expect(col("vertical_oscillation_mm")).toBe("82");
    expect(Number(col("pace_s_per_km"))).toBeCloseTo(333.333, 2);
    expect(Number(col("latitude"))).toBeCloseTo(45.3963, 5);
    // The file carries a byte-order mark for spreadsheet apps.
    expect(exportBytes("csv", { kind: "fit", fit: sampleRunFit() }, run)![0]).toBe(0xef);
  });

  it("writes GPX, TCX and KML that carry the track, times and heart rate", () => {
    const source = { kind: "fit" as const, fit: sampleRunFit() };
    const gpx = text(exportBytes("gpx", source, run));
    expect(gpx).toContain("<gpx version=\"1.1\" creator=\"C-LINK\"");
    expect(gpx.match(/<trkpt /g)).toHaveLength(181);
    expect(gpx).toContain("<gpxtpx:hr>120</gpxtpx:hr>");
    const tcx = text(exportBytes("tcx", source, run));
    expect(tcx).toContain('<Activity Sport="Running">');
    expect(tcx).toContain("<ns3:RunCadence>85</ns3:RunCadence>");
    expect(tcx).toContain("<ns3:Watts>240</ns3:Watts>");
    expect(tcx.match(/<Trackpoint>/g)).toHaveLength(181);
    const kml = text(exportBytes("kml", source, run));
    expect(kml).toContain("<coordinates>-75.7516,45.3963,63 ");
  });

  it("escapes the activity's name in XML", () => {
    const named = { ...run, name: 'Tom & Jerry <"run">' };
    expect(text(exportBytes("gpx", { kind: "fit", fit: sampleRunFit() }, named))).toContain("Tom &amp; Jerry &lt;&quot;run&quot;&gt;");
  });

  it("makes a FIT file from C-LINK's copy that reads back", () => {
    const detail = {
      laps: [{ n: 1, distanceM: 1000, durationS: 400, avgHr: 137, maxHr: 154, cadence: 146 }],
      streams: { axis: "distance", x: [0, 500, 1000], speedMps: [2.5, 2.5, 2.5], hr: [120, 130, 140], cadence: [160, 162, 164], powerW: [200, 210, 220] },
      route: [[45.39, -75.75], [45.391, -75.751]],
    };
    const copy = { ...run, durationS: 400 };
    const fit = exportBytes("fit", { kind: "copy", detail }, copy)!;
    const back = recordingFromFit(fit)!;
    expect(back.samples.map((s) => s.heartRate)).toEqual([120, 130, 140]);
    // The copy's times come from its speed, scaled to the activity's duration.
    expect(back.samples.map((s) => s.elapsed)).toEqual([0, 200, 400]);
    // Both feet's steps in the copy, one foot's in FIT.
    expect(back.samples[0].cadence).toBe(80);
    expect(back.laps).toHaveLength(1);
    // The copy's route has no times: it goes to GPX as an untimed track, never onto samples.
    const gpx = text(exportBytes("gpx", { kind: "copy", detail }, copy));
    expect(gpx.match(/<trkpt /g)).toHaveLength(2);
    expect(gpx).not.toMatch(/<trkpt[^>]*>[^<]*<time>/);
  });

  it("uses a valid timer if the elapsed clock is corrupt and keeps a rest only after the cut", () => {
    const timerS = [0, 60, 90, 180];
    const r = recordingFromCopy({ streams: { axis: "distance", x: [0, 270, 270, 540], timerS, elapsedS: [0, 60] } }, run)!;
    expect(r.samples.map((s) => s.elapsed)).toEqual(timerS);
    const head = trimRecording(r, { axis: "distance", from: 0, to: 0.5 })!;
    const tail = trimRecording(r, { axis: "distance", from: 0.5, to: 1 })!;
    expect(head.samples.map((s) => s.timer)).toEqual([0, 60]);
    expect(tail.samples.map((s) => s.timer)).toEqual([0, 30, 120]);
  });

  it("keeps elapsed timestamps and timer laps separate in regenerated files", () => {
    const elapsedS = [0, 80, 230, 320, 400], timerS = [0, 80, 170, 260, 340];
    const detail = {
      streams: { axis: "distance", x: [0, 250, 500, 750, 1000], elapsedS, timerS },
      laps: [1, 2].map((n) => ({ n, distanceM: 500, durationS: 170 })),
    };
    const source = { kind: "copy" as const, detail };
    const a = { ...run, durationS: 340, distanceM: 1000 };
    const r = recordingFromCopy(detail, a)!;
    expect(r.laps[1].start).toBe(230);
    const trimmed = trimRecording(r, { axis: "distance", from: 0.25, to: 1 })!;
    expect(trimmed.laps[0]).toMatchObject({ start: 0, seconds: 90, elapsed: 150 });
    expect(trimmed.samples.at(-1)).toMatchObject({ timer: 260, elapsed: 320 });
    const stamp = new Date((START + 230) * 1000).toISOString().replace(".000Z", "Z");
    expect(text(exportBytes("csv", source, a))).toContain(stamp);
    expect(text(exportBytes("tcx", source, a))).toContain(`<Lap StartTime="${stamp}">`);
    const back = recordingFromFit(exportBytes("fit", source, a)!)!;
    expect(back.samples.map((s) => s.elapsed)).toEqual(elapsedS);
    expect(back.samples.map((s) => s.timer)).toEqual(timerS);
    expect(back.laps[0]).toMatchObject({ start: 0, seconds: 170, elapsed: 230 });
  });

  it("leaves trailing samples after the timed workout at the finish", () => {
    // The timer event comes at the end of the file, five seconds after the last lap finished.
    const back = recordingFromFit(writeFit({
      watchActivityId: "test", sportType: 100, deviceSportType: 100, startTs: START, endTs: START + 185,
      elapsedSec: 185, timerSec: 180, distanceM: 540, calories: 0, ascentM: 0, descentM: 0, dynamics: {},
      activeWindows: [{ lower: START, upper: START + 185 }],
      laps: [{ index: 0, startTs: START, elapsedSec: 180, timerSec: 180, distanceM: 540, calories: 0, ascentM: 0, descentM: 0, dynamics: {} }],
      samples: [0, 90, 180, 185].map((t) => ({ ts: START + t, dist: Math.min(540, 3 * t) })),
    }))!;
    expect(back.samples.map((s) => s.timer)).toEqual([0, 90, 180, 180]);
  });

  // CorosLink's "Must not regress" (replacement-checklist §15): names at most 120 characters; a folder export names
  // each file YYYY-MM-DD_<name>_<activityId>.<ext>.
  it("keeps names safe and at most 120 characters", () => {
    expect(safeName('a/b\\c:d*e?f"g<h>i|j')).toBe("a b c d e f g h i j");
    expect(Array.from(safeName("🏃".repeat(200)))).toHaveLength(120);
    expect(safeName("Run. . ")).toBe("Run");
    expect(safeName("CON")).toBe("CON_");
    expect(suggestedName({ ...run, name: "x".repeat(300) }, "fit")).toBe(`${"x".repeat(120)}.fit`);
    expect(suggestedName({ ...run, name: "///" }, "gpx")).toBe(`activity-${run.id}.gpx`);
  });

  it("names folder exports by day, name and id", () => {
    const local = new Date(START * 1000);
    const day = `${local.getFullYear()}-${String(local.getMonth() + 1).padStart(2, "0")}-${String(local.getDate()).padStart(2, "0")}`;
    expect(backupName(run, "tcx")).toBe(`${day}_Ottawa Run_${run.id}.tcx`);
  });
});
