// Moved from CorosLink scripts/test-watchface-simulation.mjs (c2ff5110), paths pointed at desktop/watchface.
import assert from "node:assert/strict";
// CorosLink loaded these through Vite; Vitest already does.
const loadWatchfaceTestModules = (paths) => Promise.all(paths.map((p) => import(/* @vite-ignore */ p)));

const [simulation, studio] = await loadWatchfaceTestModules(["../engine/watchfaceSimulation", "../engine/watchfaceStudio"]);
const { advanceSimulationDateTime: advance, parseWatchfacePreviewScenario: parse, patchWatchfaceSimulation: patch, createWatchfaceSimulation: create, activeSimulationScenario: active } = simulation;
assert.equal(advance("2026-12-31T23:59:59", 1), "2027-01-01T00:00:00");
assert.equal(advance("2028-02-28T23:59:59", 1), "2028-02-29T00:00:00");
assert.equal(advance("2028-02-29T23:59:59", 1), "2028-03-01T00:00:00");
assert.equal(advance("2027-02-28T23:59:59", 1), "2027-03-01T00:00:00");
assert.equal(advance("2100-02-28T23:59:59", 1), "2100-03-01T00:00:00");
assert.equal(advance("9999-12-31T23:59:59", 86400), "9999-12-31T23:59:59");
// Month steps: short months, 30-day months, and backwards over leap February.
assert.equal(advance("2026-01-31T23:59:59", 1), "2026-02-01T00:00:00");
assert.equal(advance("2026-04-30T23:59:59", 1), "2026-05-01T00:00:00");
assert.equal(advance("2026-09-30T23:59:59", 1), "2026-10-01T00:00:00");
assert.equal(advance("2028-03-01T00:00:00", -1), "2028-02-29T23:59:59");
assert.equal(advance("2026-03-01T00:00:00", -1), "2026-02-28T23:59:59");
for (const dateTime of ["2027-02-29T12:00:00", "2026-04-31T12:00:00", "2026-12-31T24:00:00", "bad", "1899-01-01T12:00:00"]) assert.throws(() => parse({ dateTime }));
assert.equal(parse({ dateTime: "2028-02-29T12:30:00Z" }).dateTime, simulation.simulationDateTime(new Date("2028-02-29T12:30:00Z")));
const state = patch(create(), { enabled: true, playing: true, speed: 60, dateTime: "2028-02-29T23:59:59", values: { battery: "0", weather_temp: "-18", sleep_hrv_level: "7" }, weather: { condition: 40, night: true }, chartHistory: [0, 0.5, 1], chartProgress: 0.75 });
assert.equal(state.chartProgress, 0.75);
assert.equal(active(state).chartProgress, 0.75);
assert.throws(() => patch(state, { chartProgress: 1.5 }));
assert.equal(active(state).values.battery, "0");
assert.equal(simulation.simulationStudioOptions(active(state)).previewDate.getDay(), new Date(2028, 1, 29).getDay());
assert.equal(patch(state, { enabled: false }).playing, false);
assert.equal(active(patch(state, { enabled: false })), undefined);
assert.deepEqual(patch(state, { values: {} }).values, {}, "Values can be reset without a design mutation");
for (const value of [{ speed: 3 }, { enabled: "yes" }, { playing: 1 }, { values: { battery: "101" } }, { values: { battery: "-1" } }, { values: { battery: "" } }, { values: { battery: 1 } }, { weather: { condition: 41, night: true } }, { chartHistory: [0] }, { chartHistory: [0, NaN] }]) assert.throws(() => patch(state, value));
assert.equal(studio.batteryPreviewStateIndex(12), 9);
assert.equal(studio.batteryPreviewStateIndex(12, 0), 1);
assert.equal(studio.batteryPreviewStateIndex(12, 50), 6);
assert.equal(studio.batteryPreviewStateIndex(12, 100), 11, "Full battery selects the final COROS level, not the 80% frame");
for (let percent = 0; percent <= 100; percent++) {
  assert.equal(studio.batteryPreviewStateIndex(12, percent), 1 + Math.floor(percent / 10), `COROS level at ${percent}%`);
}
for (const [percent, expected] of [[-1, 1], [9.99, 1], [10, 2], [99.99, 10], [101, 11], [NaN, 9], [Infinity, 9]]) {
  assert.equal(studio.batteryPreviewStateIndex(12, percent), expected);
}
assert.equal(studio.batteryPreviewStateIndex(1, 100), 0);
assert.equal(studio.batteryPreviewStateIndex(5, 100), 4);
assert.equal(simulation.simulationPreset("yearEnd", state, new Date(2026, 8, 16)).dateTime, "2026-12-31T23:59:58");
assert.equal(simulation.simulationPreset("lowBattery", state).values.battery, "5");
assert.equal(simulation.simulationPreset("leapDay", state).playing, false);

// Widest values: Wednesday in September with a two-digit day, and the widest samples for every preset field.
assert.equal(simulation.simulationPreset("wide", state, new Date(2026, 0, 1)).dateTime, "2026-09-30T20:58:58");
for (let year = 2020; year <= 2035; year++) {
  const wide = simulation.simulationPreset("wide", state, new Date(year, 4, 17));
  const date = simulation.parseSimulationDateTime(wide.dateTime);
  assert.equal(date.getMonth(), 8, `September is the longest month (${year})`);
  assert.equal(date.getDay(), 3, `Wednesday is the longest weekday (${year})`);
  assert.ok(date.getDate() >= 24 && date.getDate() <= 30, `two-digit day (${year})`);
  assert.equal(wide.dateTime.slice(11, 19), "20:58:58");
  assert.deepEqual(
    { battery: wide.values.battery, steps: wide.values.steps, calories: wide.values.calories, kcal: wide.values.kcal, elevation: wide.values.elevation, heartRate: wide.values.heartRate, exercise: wide.values.exercise, weather_temp: wide.values.weather_temp, temperature: wide.values.temperature, week_tl: wide.values.week_tl },
    { battery: "100", steps: "88888", calories: "8888", kcal: "8888", elevation: "8888", heartRate: "188", exercise: "88:58", weather_temp: "-18", temperature: "-18", week_tl: "8888" },
  );
}

// Real-time playback advances once per full second and carries the milliseconds between 100 ms ticks.
for (const [speed, expected, remainder] of [[1, 0, 100], [60, 6, 0], [3600, 360, 0], [86400, 8640, 0]]) {
  const tick = simulation.simulationClockTick(0, speed, 100);
  assert.equal(tick.seconds, expected, `speed ${speed} over 100 ms`);
  assert.equal(tick.carryMs, remainder);
}
let carryMs = 0, played = "2026-09-30T23:59:58";
let advanced = 0;
for (let tick = 1; tick <= 20; tick++) {
  const step = simulation.simulationClockTick(carryMs, 1, 100);
  carryMs = step.carryMs;
  if (step.seconds > 0) { played = advance(played, step.seconds); advanced += step.seconds; }
  assert.equal(advanced, Math.floor(tick / 10), `real time after ${tick} ticks`);
}
assert.equal(played, "2026-10-01T00:00:00", "real time crosses a month boundary after two seconds");
console.log("Simulation passed: calendar rollovers, leap years, month steps, real time, widest date, boundaries, validation, state isolation and battery artwork selection.");

assert.ok(!simulation.WATCHFACE_SIMULATION_CAPABILITIES.values.includes("date_year"), "the year is driven by dateTime, not a manual sample");
assert.throws(() => parse({ values: { date_year: "1999" } }), /date_year/);
assert.ok(["lunar_year", "lunar_month", "lunar_day"].every(id => !simulation.WATCHFACE_SIMULATION_CAPABILITIES.values.includes(id)), "the lunar date is driven by dateTime too");
assert.throws(() => parse({ values: { lunar_day: "3" } }), /follow the calendar/);
