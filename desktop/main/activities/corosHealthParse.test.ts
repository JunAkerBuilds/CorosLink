// COROS MCP health answers, from synthetic reports in the forms COROS answers with (CorosLink's sleep and health
// parsers were checked against live answers on 2026-09-21 and 2026-10-23; these carry its "Must not regress" rules).
import { describe, expect, it } from "vitest";
import { refSeconds } from "../watch/engine/native";
import { healthArgs, minutes, parseHealthAnswers, readReport, sleepWindow, UnsupportedTool } from "./corosHealthParse";

const ref = (y: number, mo: number, d: number, h: number, mi: number) => refSeconds(new Date(y, mo - 1, d, h, mi));

const OVERVIEW = [
  "Sleep Overview",
  "========================",
  "Note: each record below is dated by its wake-up day.",
  "",
  "2026-10-19",
  "Sleep Score: 0",
  "Sleep detail for this day is not available yet.",
  "",
  "2026-10-20",
  "Sleep Score: 62",
  "Daily Sleep: 5h 56min (incl. naps)",
  "Main Sleep (asleep): 5h 56min",
  "Main Sleep Period (incl. awake): 7h 32min",
  "Sleep metrics scope: daily",
  "Deep Sleep Ratio: 14%",
  "Light Sleep Ratio: 57%",
  "REM Ratio: 8%",
  "Awake Ratio: 21%",
  "Awake Time: 1h 36min",
  "Awake Count (>5 min): 3",
  "Main Sleep Window: 2026-10-20 00:57 - 2026-10-20 08:29",
  "Naps Total: 0 min",
].join("\n");

describe("COROS sleep overview", () => {
  it("becomes a night on the wake-up day, with stages as minutes of the time in bed", () => {
    const parsed = parseHealthAnswers([{ kind: "sleep", text: OVERVIEW }]);
    expect(Object.keys(parsed.nights)).toEqual(["2026-10-20"]);
    expect(parsed.nights["2026-10-20"]).toEqual({
      day: { year: 2026, month: 10, day: 20 },
      totalMinutes: 356, score: 62, deepMinutes: 63, lightMinutes: 258, remMinutes: 36, awakeMinutes: 96,
      bedtime: ref(2026, 10, 20, 0, 57), wakeTime: ref(2026, 10, 20, 8, 29),
    });
    expect(parsed.days["2026-10-20"]).toEqual({ day: { year: 2026, month: 10, day: 20 }, sleepMinutes: 356, sleepScore: 62 });
    expect(parsed.unread).toEqual([]);
  });

  it("leaves out a day COROS hasn't filled yet (score 0), never a night of zeros", () => {
    const parsed = parseHealthAnswers([{ kind: "sleep", text: OVERVIEW }]);
    expect(parsed.nights["2026-10-19"]).toBeUndefined();
    expect(parsed.days["2026-10-19"]).toBeUndefined();
    // No naps is no nap figure, not 0.
    expect(parsed.nights["2026-10-20"]).not.toHaveProperty("napMinutes");
  });

  it("keeps naps apart from the main sleep: a nap-only day (score -1) is no night, one nap window becomes a nap", () => {
    const text = [
      "2026-10-15",
      "Sleep Score: -1",
      "Daily Sleep: 56min (incl. naps)",
      "Naps Total (asleep): 56 min",
      "Naps Period (incl. awake): 1h 2min",
      "Nap Window: 2026-10-15 15:04 - 2026-10-15 16:06",
      "",
      "2026-10-23",
      "Sleep Score: 68",
      "Daily Sleep: 5h 30min (incl. naps)",
      "Main Sleep (asleep): 4h 12min",
      "Main Sleep Period (incl. awake): 4h 18min",
      "Main Sleep Window: 2026-10-23 00:40 - 2026-10-23 04:58",
      "Naps Total (asleep): 1h 18min",
      "Nap Window: 2026-10-23 07:34 - 2026-10-23 09:00",
      "",
      "2026-10-24",
      "Sleep Score: 70",
      "Main Sleep (asleep): 7h",
      "Naps Total (asleep): 1h 30min",
      "Nap Window: 2026-10-24 12:10 - 2026-10-24 12:40",
      "Nap Window: 2026-10-24 16:00 - 2026-10-24 17:05",
    ].join("\n");
    const { nights } = parseHealthAnswers([{ kind: "sleep", text }]);
    expect(Object.keys(nights)).toEqual(["2026-10-23", "2026-10-24"]);
    expect(nights["2026-10-23"].totalMinutes).toBe(252);
    expect(nights["2026-10-23"].napMinutes).toBe(78);
    expect(nights["2026-10-23"].naps).toEqual([{ start: ref(2026, 10, 23, 7, 34), end: ref(2026, 10, 23, 9, 0), asleepMinutes: 78 }]);
    // Two naps: the total stands, no single window does.
    expect(nights["2026-10-24"].napMinutes).toBe(90);
    expect(nights["2026-10-24"].naps).toBeUndefined();
  });

  it("reads the older wording and a bare window that starts the evening before", () => {
    const text = ["Sleep for 2026-07-21", "Sleep score: 93", "Main sleep: 6h 37min", "Sleep window: 22:58 - 05:43", "Deep: 16%"].join("\n");
    const night = parseHealthAnswers([{ kind: "sleep", text }]).nights["2026-07-21"];
    expect(night.totalMinutes).toBe(397);
    expect(night.bedtime).toBe(ref(2026, 7, 20, 22, 58));
    expect(night.wakeTime).toBe(ref(2026, 7, 21, 5, 43));
    expect(night.deepMinutes).toBe(Math.round(0.16 * 405));
  });

  it("reads a report sent as a JSON string, and an answer of records", () => {
    expect(parseHealthAnswers([{ kind: "sleep", text: JSON.stringify(OVERVIEW) }]).nights["2026-10-20"].totalMinutes).toBe(356);
    const json = JSON.stringify({ records: [{ happenDay: 20261021, sleepScore: 80, totalSleep: "7h 2min" }] });
    expect(parseHealthAnswers([{ kind: "sleep", text: json }]).nights["2026-10-21"]).toMatchObject({ score: 80, totalMinutes: 422 });
  });
});

describe("COROS sleep HRV, resting heart rate and daily figures", () => {
  it("take each night's HRV average on its day, never the undated baseline or a timed sample", () => {
    const text = [
      "Sleep HRV",
      "=========",
      "2026-10-19:",
      "  HRV Avg: 0 ms",
      "2026-10-20:",
      "  HRV Avg: 83 ms — Normal",
      "  timestamp=1792454400, hrv=91",
      "Normal Range: 75 - 105 ms",
      "Baseline: 90 ms",
    ].join("\n");
    const { days } = parseHealthAnswers([{ kind: "sleepHrv", text }]);
    expect(days).toEqual({ "2026-10-20": { day: { year: 2026, month: 10, day: 20 }, hrv: 83 } });
  });

  it("keep sleep HRV and a health check's HRV apart", () => {
    // A health check answer read as resting heart rate has no resting heart rate in it: nothing is taken.
    const check = ["Health Check", "==========", "2026-10-20:", "  HRV: 54 ms", "  Heart Rate: 61 bpm", "HRV List: [1792454400=54 ms]"].join("\n");
    expect(parseHealthAnswers([{ kind: "restingHR", text: check }]).days).toEqual({});
  });

  it("read resting heart rate in each form, dropping 0 bpm", () => {
    const text = ["Resting Heart Rate", "==================", "2026-10-20: 52 bpm", "2026-10-21: No data", "2026-10-22: 0 bpm"].join("\n");
    const json = JSON.stringify([{ happenDay: "20261023", restingHr: 50 }]);
    const { days } = parseHealthAnswers([{ kind: "restingHR", text }, { kind: "restingHR", text: json }]);
    expect(Object.fromEntries(Object.entries(days).map(([k, v]) => [k, v.restingHR]))).toEqual({ "2026-10-20": 52, "2026-10-23": 50 });
  });

  it("read the daily answer: steps, active calories, exercise and stress, nothing from a day of zeros", () => {
    const text = [
      "Daily Health Data — Last 7 days | Resting HR: 50 bpm | HRV Baseline: 40 ms",
      "Note: sleep entries are dated by their wake-up day.",
      "",
      "--- 20261020 ---",
      "Steps: 8,512 | Calories: 540 kcal | Exercise: 35 min",
      "Stress: Avg 31",
      "Sleep Summary:",
      "  Total: 7h 32min | Deep: 1h 3min | Light: 4h 18min | REM: 35 min | Awake: 1h 36min",
      "  Sleep HR: Avg 58 bpm | Min 48 bpm | Max 75 bpm",
      "",
      "--- 20261021 ---",
      "Steps: 0 | Calories: 0 kcal | Exercise: 0 min",
    ].join("\n");
    const parsed = parseHealthAnswers([{ kind: "daily", text: JSON.stringify(text) }]);
    expect(parsed.days).toEqual({
      "2026-10-20": { day: { year: 2026, month: 10, day: 20 }, steps: 8512, calories: 540, exerciseMinutes: 35, stress: 31 },
    });
    expect(parsed.unread).toEqual([]);
    // With the overview's night, the summary's exact stage minutes and heart rate replace the ones worked out from shares.
    const both = parseHealthAnswers([{ kind: "sleep", text: OVERVIEW }, { kind: "daily", text }]);
    expect(both.nights["2026-10-20"]).toMatchObject({ totalMinutes: 356, deepMinutes: 63, lightMinutes: 258, remMinutes: 35, awakeMinutes: 96, averageHR: 58 });
    // Without one, the summary alone makes no night.
    expect(parsed.nights).toEqual({});
  });

  it("read the daily answer's heart rates and stress, never an average as the resting one", () => {
    const text = [
      "Daily Health Data — Last 28 days | Resting HR (current): 52 bpm | HRV Baseline: 32 ms",
      "Note: sleep entries are dated by their wake-up day.",
      "",
      "--- 20261015 ---",
      "Steps: 205 | Calories: 24 kcal | Exercise: 0 min",
      "Average Stress: 13",
      "Relaxed: No data",
      "Heart Rate: Avg 49 bpm | Min 43 bpm | Max 67 bpm",
      "Sleep Summary:",
      "  Total: 9h 54min | Deep: 1h 6min | Light: 6h 15min | REM: 2h 15min | Awake: 18 min",
      "  Sleep HR: Avg 50 bpm | Min 44 bpm | Max 64 bpm",
      "",
      "--- 20261014 ---",
      "Steps: 9,313 | Calories: 473 kcal | Exercise: 15 min",
      "Sleep Summary:",
      "  Sleep HR: Avg 51 bpm | Min 44 bpm | Max 64 bpm",
      "Average Stress: 25",
      "Heart Rate: Avg 60 bpm | Min 43 bpm | Max 103 bpm",
      "Test RHR: 47 bpm",
      "",
      "--- 20261013 ---",
      "Steps: 8,100 | Calories: 410 kcal | Exercise: 0 min",
      "Heart Rate: Avg 58 bpm | Min 44 bpm | Max 99 bpm",
    ].join("\n");
    const { days, unread } = parseHealthAnswers([{ kind: "daily", text: JSON.stringify(text) }]);
    expect(unread).toEqual([]);
    expect(days).toEqual({
      "2026-10-15": { day: { year: 2026, month: 10, day: 15 }, steps: 205, calories: 24, averageHR: 49, stress: 13 },
      "2026-10-14": { day: { year: 2026, month: 10, day: 14 }, steps: 9313, calories: 473, exerciseMinutes: 15, averageHR: 60, stress: 25, restingHR: 47 },
      "2026-10-13": { day: { year: 2026, month: 10, day: 13 }, steps: 8100, calories: 410, averageHR: 58 },
    });
    // The old tool's figure has a date, so it counts.
    const both = parseHealthAnswers([{ kind: "daily", text }, { kind: "restingHR", text: "2026-10-15: 48 bpm" }]).days;
    expect(both["2026-10-15"].restingHR).toBe(48);
  });

  it("never put the header's undated resting heart rate on a day", () => {
    // After midnight, before the next sleep: the newest day has no resting heart rate yet.
    const answer = (today: string) => ["Daily Health Data — Last 28 days | Resting HR (current): 48 bpm", "", "--- 20260102 ---", today, "", "--- 20260101 ---", "Test RHR: 65 bpm"].join("\n");
    const first = { day: { year: 2026, month: 1, day: 1 }, restingHR: 65 };
    expect(parseHealthAnswers([{ kind: "daily", text: answer("Test RHR: No data") }]).days).toEqual({ "2026-01-01": first });
    expect(parseHealthAnswers([{ kind: "daily", text: answer("Steps: 117") }]).days).toEqual({ "2026-01-01": first, "2026-01-02": { day: { year: 2026, month: 1, day: 2 }, steps: 117 } });
  });

  it("read the day's average heart rate and training load", () => {
    const avg = ["Average Heart Rate — Last 7 days", "========================", "", "2026-10-20: 66 bpm (Min: 50, Max: 92)", "2026-10-21: 0 bpm (Min: 0, Max: 0)"].join("\n");
    const load = ["Training Load Assessment", "========================", "", "2026-10-20", "Comment: Decreasing", "Short-Term Load: 6", "Long-Term Load: 46", "Load Ratio: 0.13"].join("\n");
    const { days } = parseHealthAnswers([{ kind: "avgHR", text: avg }, { kind: "load", text: load }]);
    expect(days).toEqual({ "2026-10-20": { day: { year: 2026, month: 10, day: 20 }, averageHR: 66, acuteLoad: 6, chronicLoad: 46, loadRatio: 0.13, loadComment: "Decreasing" } });
  });

  it("put every kind of one day into one body, the first answer's value standing", () => {
    const { days } = parseHealthAnswers([
      { kind: "sleep", text: OVERVIEW },
      { kind: "sleepHrv", text: "2026-10-20:\n  HRV Avg: 83 ms" },
      { kind: "restingHR", text: "2026-10-20: 52 bpm" },
      { kind: "restingHR", text: "2026-10-20: 55 bpm" },
    ]);
    expect(days["2026-10-20"]).toEqual({ day: { year: 2026, month: 10, day: 20 }, sleepMinutes: 356, sleepScore: 62, hrv: 83, restingHR: 52 });
  });
});

describe("COROS recovery and HRV status, for readiness", () => {
  it("reads recovery now, its level and the hours to full recovery", () => {
    const text = ["Recovery Status", "===============", "Recovery: 82%", "Level: Heavy training allowed", "Estimated Full Recovery: 9h 30min"].join("\n");
    expect(parseHealthAnswers([{ kind: "recovery", text }]).status).toEqual({ recovery: { percent: 82, status: "Heavy training allowed", fullRecoveryHours: 9.5 } });
    // As JSON, a share of 1 is a percent.
    expect(parseHealthAnswers([{ kind: "recovery", text: JSON.stringify({ recoveryPct: 0.64, fullRecoveryHours: 20 }) }]).status.recovery).toEqual({ percent: 64, fullRecoveryHours: 20 });
    expect(parseHealthAnswers([{ kind: "recovery", text: "Recovery Status\nNo recovery data available." }])).toMatchObject({ status: {}, unread: [] });
    expect(parseHealthAnswers([{ kind: "recovery", text: "Something else entirely." }]).unread).toEqual(["recovery"]);
  });

  it("keeps the latest night's HRV with COROS's baseline and normal range", () => {
    const week = (days: string[]) => ["HRV Assessment", "==============", ...days.flatMap((d, k) => [`${d}:`, `  HRV Avg: ${60 + k} ms — Normal`, "  Normal Range: 56 - 72 ms", "  Baseline: 63 ms"]),
      "Sleep HRV Time Series", "=====================", "timestamp=1792454400, timezone=-28, hrv=61 ms, status=0"].join("\n");
    const { status } = parseHealthAnswers([
      { kind: "sleepHrv", text: week(["2026-10-19", "2026-10-20"]) },
      { kind: "sleepHrv", text: week(["2026-10-12", "2026-10-13"]) },
    ]);
    expect(status.hrv).toEqual({ day: { year: 2026, month: 10, day: 20 }, average: 61, baseline: 63, rangeLow: 56, rangeHigh: 72 });
    // An undated summary gives the range when the night has none.
    const summary = ["Sleep HRV", "=========", "2026-10-20:", "  HRV Avg: 83 ms — Normal", "Normal Range: 75 - 105 ms", "Baseline: 90 ms"].join("\n");
    expect(parseHealthAnswers([{ kind: "sleepHrv", text: summary }]).status.hrv).toEqual({ day: { year: 2026, month: 10, day: 20 }, average: 83, baseline: 90, rangeLow: 75, rangeHigh: 105 });
  });
});

describe("COROS answers that aren't data", () => {
  it("an answer saying there's no data is empty, not unreadable", () => {
    const parsed = parseHealthAnswers([{ kind: "sleep", text: "Sleep Overview\nNo sleep records in this range." }]);
    expect(parsed).toEqual({ nights: {}, days: {}, status: {}, unread: [], refused: false });
  });

  it("an answer in an unknown form says so", () => {
    expect(parseHealthAnswers([{ kind: "daily", text: "Something else entirely." }]).unread).toEqual(["daily"]);
  });

  it("COROS's warning of too many calls is a refusal, and nothing in it is data", () => {
    const parsed = parseHealthAnswers([{ kind: "sleep", text: "Tool call anomalies detected. High risk of session context pollution. Please start a new session." }]);
    expect(parsed.refused).toBe(true);
    expect(parsed.nights).toEqual({});
  });
});

describe("Reading pieces", () => {
  it("durations, windows and reports", () => {
    expect([minutes("5h 56min"), minutes("56 min"), minutes("1h"), minutes("7:32"), minutes("soon")]).toEqual([356, 56, 60, 452, undefined]);
    expect(sleepWindow("2026-07-20 10:58:00 PM to 2026-07-21 05:43:00 AM", "2026-07-21")).toEqual({ start: new Date(2026, 6, 20, 22, 58), end: new Date(2026, 6, 21, 5, 43) });
    expect(sleepWindow("2026-10-20 08:29 - 2026-10-20 00:57", "2026-10-20")).toBeUndefined();
    const { records, prose } = readReport("Note: dated by wake-up day.\n2026-10-20\nSleep Score: 62\nNice night.");
    expect(records.map((r) => [r.date, [...r.fields]])).toEqual([["2026-10-20", [["sleepscore", ["62"]]]]]);
    expect(prose).toEqual(["Note: dated by wake-up day.", "Nice night."]);
  });
});

describe("Asking COROS", () => {
  const from = new Date(2026, 9, 14), to = new Date(2026, 9, 20);
  it("sends only the properties a tool lists, in its date form", () => {
    const overview = { name: "querySleepOverview", inputSchema: { properties: {
      startDate: { type: "string", description: "Optional start date in yyyyMMdd format; dates are wake-up days" },
      endDate: { type: "string", description: "Optional end date in yyyyMMdd format" },
      days: { type: "integer" },
    }, required: [] } };
    expect(healthArgs(overview, from, to, "Europe/Berlin")).toEqual({ startDate: "20261014", endDate: "20261020" });
    expect(healthArgs({ name: "a", inputSchema: { properties: { startDate: { type: "string" }, endDate: { type: "string" }, timezone: { type: "string" } } } }, from, to, "Europe/Berlin"))
      .toEqual({ startDate: "2026-10-14", endDate: "2026-10-20", timezone: "Europe/Berlin" });
    expect(healthArgs({ name: "b", inputSchema: { properties: { startDay: { type: "integer" }, endDay: { type: "integer" } } } }, from, to, "UTC"))
      .toEqual({ startDay: 20261014, endDay: 20261020 });
    expect(healthArgs({ name: "c", inputSchema: { properties: { days: { type: "integer" } } } }, from, to, "UTC")).toEqual({ days: 7 });
    expect(healthArgs({ name: "d" }, from, to, "UTC")).toEqual({});
  });

  it("refuses a tool that wants something it can't fill, rather than guessing", () => {
    expect(() => healthArgs({ name: "e", inputSchema: { properties: { metric: { type: "string" } }, required: ["metric"] } }, from, to, "UTC")).toThrow(UnsupportedTool);
    expect(() => healthArgs({ name: "f", inputSchema: { properties: { days: { type: "integer", enum: [1, 30] } } } }, from, to, "UTC")).toThrow(UnsupportedTool);
  });
});
