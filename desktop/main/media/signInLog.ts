// What a music sign-in page did, for Error logs: each page it loaded, a load that failed, a page that crashed, and one
// that keeps reloading. Only the site's name and a code are written: never an address, which can carry the athlete's
// email or a sign-in code.
type Log = (line: string) => void;

/** The same page starting to load this many times within RELOAD_WITHIN_MS is said to keep reloading. */
export const RELOADS = 4;
export const RELOAD_WITHIN_MS = 30_000;
/** Chromium's ERR_ABORTED: another load took this one's place, or the window closed. */
const ABORTED = -3;

const parse = (url: string): URL | null => { try { return new URL(url); } catch { return null; } };
/** Google's sign-in and consent pages, on any of its country sites. */
export const isGoogleAccountPage = (url: string): boolean => /^(accounts|consent)\.google\.(com|[a-z]{2}|com?\.[a-z]{2})$/.test(parse(url)?.hostname ?? "");

export class SignInLog {
  /** When each page (site and path, kept in memory only) started to load lately. */
  private readonly starts = new Map<string, number[]>();
  private readonly said = new Set<string>();

  /** `watches`: the addresses to write about; YouTube's own pages in the app's window aren't a sign-in. */
  constructor(private readonly name: string, private readonly log: Log, private readonly watches: (url: string) => boolean = () => true, private readonly now: () => number = Date.now) {}

  private site(url: string): string | null {
    const u = parse(url);
    return u && /^https?:$/.test(u.protocol) && this.watches(url) ? u.hostname : null;
  }

  /** Counted as loads start, so a page whose loads are cut off each time counts too. */
  started(url: string): void {
    const site = this.site(url);
    if (!site) return;
    const page = site + parse(url)!.pathname, now = this.now();
    const lately = [...(this.starts.get(page) ?? []).filter((at) => now - at < RELOAD_WITHIN_MS), now];
    this.starts.set(page, lately);
    if (lately.length < RELOADS || this.said.has(page)) return;
    this.said.add(page);
    this.log(`Sign-in page (${this.name}): ${site} keeps reloading (${lately.length} loads in ${Math.round((now - lately[0]) / 1000)} s)`);
  }

  loaded(url: string, status: number): void {
    const site = this.site(url);
    if (site) this.log(`Sign-in page (${this.name}): ${site} loaded (HTTP ${status})`);
  }

  failed(url: string, code: number, name: string): void {
    const site = this.site(url);
    if (site && code !== ABORTED) this.log(`Sign-in page (${this.name}): ${site} didn't load (${/^[A-Z_]+$/.test(name) ? name : "error"} ${code})`);
  }

  gone(url: string, reason: string): void {
    const site = this.site(url);
    if (site && reason !== "clean-exit") this.log(`Sign-in page (${this.name}): ${site} stopped working (${reason})`);
  }

  closed(): void { this.log(`Sign-in page (${this.name}): closed before the sign-in finished`); }
}

/** Follows a page's own loads (not its frames'). */
export function followSignIn(wc: Electron.WebContents, log: SignInLog): void {
  wc.on("did-start-navigation", (d) => { if (d.isMainFrame && !d.isSameDocument) log.started(d.url); });
  wc.on("did-navigate", (_e, url, status) => log.loaded(url, status));
  wc.on("did-fail-load", (_e, code, name, url, isMainFrame) => { if (isMainFrame) log.failed(url, code, name); });
  wc.on("render-process-gone", (_e, d) => log.gone(wc.isDestroyed() ? "" : wc.getURL(), d.reason));
}
