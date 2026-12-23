#!/usr/bin/env node
// Rebuilds src/lib/corosWorkouts.json: the English text of COROS's own workout codes. COROS's official workouts are
// named and described by codes ("W30074" → "Cadence Drills", "W30212" → its description) that COROS's apps look up
// in their language table, and they stay codes when they're copied to an athlete's library or calendar.
// The table is Training Hub's English one (window.en_US in the file below), read as JSON, never run.
// Run from the repository: node scripts/gen-coros-workouts.mjs [a saved copy of that file]; without one it's fetched.
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const URL_EN = "https://static.coros.com/locale/coros-traininghub-v2/en-US.prod.js";
const file = process.argv[2];
const text = file ? readFileSync(file, "utf8") : await (await fetch(URL_EN)).text();

const start = text.indexOf("{"), end = text.lastIndexOf("}");
if (!text.slice(0, start).includes("en_US") || end < start) throw new Error("That isn't Training Hub's English table.");
const table = JSON.parse(text.slice(start, end + 1));

const workouts = {};
for (const code of Object.keys(table).filter((key) => /^W\d+$/.test(key)).sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)))) {
  const value = table[code];
  if (typeof value === "string" && value.trim()) workouts[code] = value.trim();
}
if (Object.keys(workouts).length < 100) throw new Error("Too few workout codes were found: is it the right file?");

const out = path.resolve(here, "../src/lib/corosWorkouts.json");
writeFileSync(out, JSON.stringify(workouts) + "\n");
console.log(`${Object.keys(workouts).length} workout texts -> ${path.relative(process.cwd(), out)}`);
