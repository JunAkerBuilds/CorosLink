// Read live items under a single SQLite snapshot. The on-disk body is already canonical JSON.
// Stream it through gzip with backpressure and publish the file only once the output is complete.
import { randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import { rename, unlink } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { pipeline } from "node:stream/promises";
import { createGzip } from "node:zlib";
import type { Seed } from "./localStore";
import { FORMAT, MAX_UNPACKED } from "./backup";

export interface BackupJob { database: string; target: string; createdAt: string }

export async function weeklyBackup({ database, target, createdAt, snapshot }: BackupJob & { snapshot?: Seed[] }, limit = MAX_UNPACKED): Promise<void> {
  const temp = target + "." + randomUUID() + ".tmp";
  const db = snapshot ? null : new DatabaseSync(database, { readOnly: true });
  function* chunks() {
    const header = JSON.stringify({ format: FORMAT, version: 1, createdAt }).slice(0, -1) + ',"items":[';
    let size = Buffer.byteLength(header) + 2, first = true;
    yield header;
    const rows = db
      ? db.prepare("SELECT collection, id, body FROM items WHERE deleted = 0 AND body IS NOT NULL ORDER BY collection, id").iterate()
      : (snapshot ?? []).map((item) => ({ ...item, body: JSON.stringify(item.body) }));
    for (const row of rows) {
      const item = (first ? "" : ",") + '{"collection":' + JSON.stringify(row.collection)
        + ',"id":' + JSON.stringify(row.id) + ',"body":' + String(row.body) + "}";
      first = false;
      size += Buffer.byteLength(item);
      if (size > limit) throw new Error("Weekly backup exceeds the restore limit");
      yield item;
    }
    yield "]}";
  }
  try {
    db?.exec("PRAGMA busy_timeout = 5000");
    await pipeline(chunks(), createGzip(), createWriteStream(temp, { flags: "wx", mode: 0o600 }));
    await rename(temp, target);
  } catch (error) {
    await unlink(temp).catch(() => {});
    throw error;
  } finally {
    db?.close();
  }
}
