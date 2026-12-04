#!/usr/bin/env node
// Rebuilds src/data/sync/gymExercises.json, the exercises the set editor offers, from the phone's own library, so a
// set corrected here names the same exercise a phone would. Run from the repository: node scripts/gen-gym-exercises.mjs
// [path to C-LINK's CorosKit/Sources/CorosKit/Training]. Its order is the library's: each family's standard exercise
// comes first, which is how the editor tells it (a set of the standard one is the watch's own naming).
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const training = process.argv[2] ?? path.resolve(here, "../../C-LINK/CorosKit/Sources/CorosKit/Training");

// The FIT families in their order (StrengthExercise's raw values are FIT's exercise_category).
const sets = readFileSync(path.join(training, "StrengthSets.swift"), "utf8");
const cases = /enum StrengthExercise: Int[^{]*\{\s*case ([^}]*?)\n\n/s.exec(sets)?.[1];
if (!cases) throw new Error("StrengthExercise's cases weren't found");
const families = cases.replace(/= 0/, "").split(",").map((c) => c.trim()).filter(Boolean);

const library = readFileSync(path.join(training, "GymExercise.swift"), "utf8");
const found = /\.init\(id: "([^"]+)", name: "((?:[^"\\]|\\.)*)", equipment: \.(\w+),(?: kind: \.(\w+),)? family: \.(\w+)/g;
const exercises = [];
for (const [, id, name, equipment, kind, family] of library.matchAll(found)) {
  const f = families.indexOf(family);
  if (f < 0) throw new Error(`${id}: unknown family ${family}`);
  exercises.push({ i: id, n: name.replace(/\\"/g, '"'), e: equipment, f, ...(kind === "bodyweightReps" ? { k: "b" } : kind === "duration" ? { k: "d" } : {}) });
}
if (new Set(exercises.map((e) => e.i)).size !== exercises.length) throw new Error("An exercise id is there twice");

const out = path.resolve(here, "../src/data/sync/gymExercises.json");
writeFileSync(out, JSON.stringify(exercises) + "\n");
console.log(`${families.length} families, ${exercises.length} exercises -> ${path.relative(process.cwd(), out)}`);
