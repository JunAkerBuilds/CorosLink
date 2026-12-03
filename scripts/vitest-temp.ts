// Vitest global setup: each test run gets one temp folder of its own and deletes it when the run ends.
// Tests (and the code they run) make their folders with mkdtempSync(path.join(tmpdir(), "clink-…-")) and mostly leave
// them; pointing TMPDIR (TMP/TEMP on Windows) into the run's folder sends all of it there, workers and the tools they
// start included, so a run leaves nothing in the computer's temp folder.
import { mkdtempSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const PREFIX = "clink-vt-";
const STALE_MS = 24 * 60 * 60 * 1000;
const VARS = ["TMPDIR", "TMP", "TEMP"] as const;

export default function setup() {
  const base = tmpdir();
  sweepStale(base);
  const dir = mkdtempSync(path.join(base, PREFIX));
  const before = VARS.map((name) => process.env[name]);
  for (const name of VARS) process.env[name] = dir;
  return () => {
    VARS.forEach((name, i) => {
      if (before[i] === undefined) delete process.env[name];
      else process.env[name] = before[i];
    });
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  };
}

// A run that was killed never reached its teardown. Its folder goes once it is a day old: newer ones may belong to a
// run still going in another checkout.
function sweepStale(base: string) {
  for (const name of readdirSync(base)) {
    if (!name.startsWith(PREFIX)) continue;
    const dir = path.join(base, name);
    try {
      if (Date.now() - statSync(dir).mtimeMs > STALE_MS) rmSync(dir, { recursive: true, force: true });
    } catch {
      // Gone already, or not ours to remove.
    }
  }
}
