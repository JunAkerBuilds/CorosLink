#!/usr/bin/env node
// Rebuilds desktop/main/watch/engine/corosExercises.json: the English names of COROS's built-in exercise library
// codes ("T1226" → "Reverse Lunge"), which a planned strength workout on the watch names its exercises by and the watch
// translates itself. Run from the repository: node scripts/gen-coros-exercises.mjs [path to CorosLink's
// electron/corosExerciseNameMap.ts, built from COROS's exercise catalogue].
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const source = process.argv[2] ?? path.resolve(here, "../../CorosLink/electron/corosExerciseNameMap.ts");

const names = {};
for (const [, code, name] of readFileSync(source, "utf8").matchAll(/^\s*([TS]\d{3,9}): "((?:[^"\\]|\\.)*)",?$/gm)) {
  if (names[code]) throw new Error(`${code} is there twice`);
  names[code] = name.replace(/\\"/g, '"');
}
if (Object.keys(names).length < 100) throw new Error("Too few exercises were found: is it the right file?");

const out = path.resolve(here, "../desktop/main/watch/engine/corosExercises.json");
writeFileSync(out, JSON.stringify(names) + "\n");
console.log(`${Object.keys(names).length} exercises -> ${path.relative(process.cwd(), out)}`);
