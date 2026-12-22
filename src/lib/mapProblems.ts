// Why a map drew no background, for Settings → Error logs. A map that fails says nothing on screen past its first
// style, so without these lines a report of an empty map came with an empty log. The lines go out through
// console.error, which the desktop's window already keeps in the log (desktop/main/main.ts, area "screen").
// Only the server's name is kept, never the whole address: Mapbox puts the token in it.

/** What MapLibre and Mapbox GL hand an "error" listener: an AJAX error carries the status and the address. */
export interface MapErrorEvent { error?: unknown; sourceId?: string; tile?: unknown }

/** Where a request went, without its query or tile numbers: the host, or the path for the app's own tile routes. */
export function mapServer(url: string, here = typeof location === "undefined" ? "" : location.origin): string {
  try {
    const u = new URL(url, here || undefined);
    // Compared by scheme and host: a custom scheme's origin (clink://app) reads "null".
    const home = here ? new URL(here) : null;
    if (home && u.protocol === home.protocol && u.host === home.host) return u.pathname.replace(/(\/\d+){3}(@\dx)?(\.\w+)?$/, "");
    return u.host || u.protocol.replace(/:$/, "");
  } catch {
    return "";
  }
}

/** One line for the error log about a map error: what failed, from which server, and how. */
export function mapErrorLine(map: string, event: MapErrorEvent): string {
  const error = (event.error ?? {}) as { message?: unknown; status?: unknown; url?: unknown; name?: unknown };
  const server = typeof error.url === "string" ? mapServer(error.url) : "";
  const what = event.tile ? "tiles" : event.sourceId ? `the ${event.sourceId} source` : "the map style";
  const status = typeof error.status === "number" ? error.status : null;
  // A request that never got an answer is status 0, with the browser's reason (Failed to fetch, CSP) in the message.
  const message = typeof error.message === "string" ? error.message.replace(/^AJAXError:\s*/, "").replace(/\s*\(\d+\):\s*\S+$/, "") : "";
  const how = status ? `answered ${status}${message ? ` ${message}` : ""}` : message ? `failed: ${message}` : "failed";
  return `${map}: ${what}${server ? ` from ${server}` : ""} ${how}`;
}

/** A MapLibre or Mapbox GL map: both overload on/off past what one signature can name, so this takes any of them. */
interface Listens { on(...args: never[]): unknown; off(...args: never[]): unknown }
type Subscribe = (type: string, listener: (event: never) => void) => unknown;

/**
 * Logs a map's errors and a lost drawing context, each line once while the map lives (a dead server fails every
 * tile). Returns what stops it.
 */
export function logMapProblems(map: Listens, name: string, log: (line: string) => void = (line) => console.error(line)): () => void {
  const said = new Set<string>();
  const once = (line: string) => { if (!said.has(line)) { said.add(line); log(line); } };
  const failed = (event: MapErrorEvent) => {
    if ((event.error as { name?: unknown } | undefined)?.name === "AbortError") return; // a tile no longer needed
    once(mapErrorLine(name, event));
  };
  const lost = () => once(`${name}: the graphics card stopped drawing the map (WebGL context lost)`);
  const on = (map.on as Subscribe).bind(map), off = (map.off as Subscribe).bind(map);
  on("error", failed);
  on("webglcontextlost", lost);
  return () => { off("error", failed); off("webglcontextlost", lost); };
}

/** The line for a map that couldn't be made at all, most often because WebGL is off or the GPU was refused. */
export const mapStartLine = (name: string, error: unknown) =>
  `${name}: couldn't start the map (WebGL): ${error instanceof Error ? error.message : String(error)}`;
