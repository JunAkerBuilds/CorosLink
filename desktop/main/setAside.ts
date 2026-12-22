// A sealed file that didn't open, kept rather than written over (secrets.ts, cookieJar.ts, ai/vault.ts).
import { existsSync } from "node:fs";
import { rename } from "node:fs/promises";
import path from "node:path";

/**
 * A sealed file that is there but didn't open (the keychain refused it, or it was sealed on another computer), before
 * a fresh one is written in its place: kept beside it as `<name>.unreadable` and said in Error logs, where it used to go
 * without a word. A file that isn't there is only a first run. A copy kept before is never written over: the next
 * one is named by its time (`<name>.<time>.unreadable`).
 */
export async function setAsideUnreadable(file: string, what: string, error: unknown): Promise<void> {
  if ((error as NodeJS.ErrnoException | null)?.code === "ENOENT") return;
  if (error instanceof Error && error.name === "KeychainUnavailableError") {
    console.warn(`${what} couldn't be opened because no OS keychain is available; keeping existing file untouched.`);
    return;
  }
  const aside = existsSync(`${file}.unreadable`) ? `${file}.${Date.now()}.unreadable` : `${file}.unreadable`;
  try { await rename(file, aside); } catch { return; }
  console.error(`${what} couldn't be opened (${error instanceof Error ? error.message.slice(0, 200) : "unknown"}). C-LINK started it again and kept the old one as ${path.basename(aside)}.`);
}
