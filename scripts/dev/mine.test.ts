import { mkdtempSync, mkdirSync, readFileSync, existsSync, writeFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
// @ts-expect-error A plain .mjs script, without types.
import { copyProfile, folders } from "./mine.mjs";

const made: string[] = [];
afterEach(() => { for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true }); });
const temp = () => { const d = mkdtempSync(path.join(os.tmpdir(), "clink-mine-")); made.push(d); return d; };

describe("dev:mine's copy of the installed app's data", () => {
  it("copies data and secrets, leaves phones, Reach, Chromium's own and the backup behind, and never writes the source", () => {
    const from = path.join(temp(), "C-LINK"), to = path.join(temp(), "C-LINK Dev (mine)");
    mkdirSync(path.join(from, "maps"), { recursive: true });
    mkdirSync(path.join(from, "remote"), { recursive: true });
    mkdirSync(path.join(from, "Cache"), { recursive: true });
    const db = new DatabaseSync(path.join(from, "clink.db"));
    db.exec("CREATE TABLE items (id TEXT); INSERT INTO items VALUES ('run')");
    for (const [name, body] of [["cookies.bin", "sealed"], ["ai-secrets.bin", "sealed"], ["maps/mapbox-token.bin", "sealed"], ["phones.db", "x"],
      ["remote/environment-key.bin", "x"], ["Cache/data", "x"], ["keychain-asked.json", "[\"CorosLink\"]"], ["setup.json", JSON.stringify({ setupDone: true, weeklyBackup: true })]]) {
      writeFileSync(path.join(from, name), body);
    }
    copyProfile(from, to);
    db.close();

    const copied = new DatabaseSync(path.join(to, "clink.db"), { readOnly: true });
    expect(copied.prepare("SELECT id FROM items").all()).toEqual([{ id: "run" }]);
    copied.close();
    for (const kept of ["cookies.bin", "ai-secrets.bin", "maps/mapbox-token.bin"]) expect(readFileSync(path.join(to, kept), "utf8")).toBe("sealed");
    for (const left of ["phones.db", "remote", "Cache", "keychain-asked.json"]) expect(existsSync(path.join(to, left))).toBe(false);
    expect(JSON.parse(readFileSync(path.join(to, "setup.json"), "utf8"))).toEqual({ setupDone: true, weeklyBackup: false });
    expect(JSON.parse(readFileSync(path.join(from, "setup.json"), "utf8")).weeklyBackup).toBe(true);
  });

  it("refuses a folder with no data, and keeps the old copy", () => {
    const to = temp();
    writeFileSync(path.join(to, "clink.db"), "old");
    expect(() => copyProfile(temp(), to)).toThrow(/No C-LINK data/);
    expect(readFileSync(path.join(to, "clink.db"), "utf8")).toBe("old");
  });

  it("names the folders as Electron does", () => {
    expect(folders("/Users/a", "darwin", {})).toEqual({ from: "/Users/a/Library/Application Support/C-LINK", to: "/Users/a/Library/Application Support/C-LINK Dev (mine)" });
    expect(folders("/home/a", "linux", {}).to).toBe("/home/a/.config/C-LINK Dev (mine)");
  });
});
