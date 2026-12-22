// The cookies the app's server code sets (the sealed local session, COROS and intervals.icu sessions).
// On the desktop they never reach the page: they live here, in the main process, and on disk encrypted.
import { readFile, rename, writeFile } from "node:fs/promises";
import type { Sealer } from "./secrets";
import { setAsideUnreadable } from "./setAside";

interface Cookie { value: string; path: string; expires: number | null }

export class CookieJar {
  private dirty = false;
  private writing: Promise<void> = Promise.resolve();
  private warnedNoKeychain = false;

  private constructor(private readonly file: string, private readonly sealer: Sealer, private readonly cookies: Map<string, Cookie>) {}

  /**
   * The saved jar, or an empty one when there is none or it can't be decrypted on this computer. One that can't be
   * opened is kept aside and said in Error logs: every sign-in in it is gone.
   */
  static async open(file: string, sealer: Sealer): Promise<CookieJar> {
    try {
      const { text, stale } = await sealer.decrypt(await readFile(file));
      const jar = new CookieJar(file, sealer, new Map(Object.entries(JSON.parse(text) as Record<string, Cookie>)));
      if (stale) { jar.dirty = true; jar.save(); }
      return jar;
    } catch (error) {
      await setAsideUnreadable(file, "The saved sign-ins (cookies.bin)", error);
      return new CookieJar(file, sealer, new Map());
    }
  }

  private live(name: string): Cookie | undefined {
    const cookie = this.cookies.get(name);
    if (cookie && cookie.expires !== null && cookie.expires <= Date.now()) {
      this.cookies.delete(name);
      this.dirty = true;
      return undefined;
    }
    return cookie;
  }

  /** `/api/hub` matches itself and `/api/hub/...`, not a sibling `/api/hubness` (RFC 6265 path-match). */
  private static pathMatches(cookiePath: string, requestPath: string): boolean {
    if (requestPath === cookiePath) return true;
    if (!requestPath.startsWith(cookiePath) || cookiePath.endsWith("/")) return requestPath.startsWith(cookiePath);
    return requestPath[cookiePath.length] === "/";
  }

  /** A cookie the request at `path` would carry: its own path has to match on a segment boundary, as in a browser. */
  get(name: string, path: string): string | undefined {
    const cookie = this.live(name);
    return cookie && CookieJar.pathMatches(cookie.path, path) ? cookie.value : undefined;
  }

  all(path: string): { name: string; value: string }[] {
    return [...this.cookies.keys()].flatMap((name) => {
      const value = this.get(name, path);
      return value === undefined ? [] : [{ name, value }];
    });
  }

  set(name: string, value: string, options: { path?: string; maxAge?: number; expires?: Date } = {}): void {
    const expires = options.maxAge !== undefined ? Date.now() + options.maxAge * 1000 : options.expires ? options.expires.getTime() : null;
    if (value === "" || (expires !== null && expires <= Date.now())) this.cookies.delete(name);
    else this.cookies.set(name, { value, path: options.path ?? "/", expires });
    this.dirty = true;
  }

  delete(name: string): void {
    if (this.cookies.delete(name)) this.dirty = true;
  }

  /** Writes the jar when something changed, one write at a time, through a temporary file. */
  save(): Promise<void> {
    if (!this.dirty) return this.writing;
    this.dirty = false;
    const snapshot = JSON.stringify(Object.fromEntries(this.cookies));
    this.writing = this.writing.then(async () => {
      const sealed = await this.sealer.encrypt(snapshot);
      const temp = `${this.file}.tmp`;
      await writeFile(temp, sealed, { mode: 0o600 });
      await rename(temp, this.file);
    }).catch((error: unknown) => {
      if (error instanceof Error && error.name === "KeychainUnavailableError") {
        if (!this.warnedNoKeychain) {
          this.warnedNoKeychain = true;
          console.warn("No OS keychain is available: keeping session cookies in memory only.");
        }
        return;
      }
      console.error("Couldn't save the session:", error);
    });
    return this.writing;
  }
}
