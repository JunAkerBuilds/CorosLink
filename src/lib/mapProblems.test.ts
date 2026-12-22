import { describe, expect, it } from "vitest";
import { logMapProblems, mapErrorLine, mapServer, mapStartLine } from "./mapProblems";

// MapLibre's AJAXError, as its fetch builds it (maplibre-gl src/util/ajax.ts).
const ajax = (status: number, statusText: string, url: string) =>
  Object.assign(new Error(`AJAXError: ${statusText} (${status}): ${url}`), { status, url });

class FakeMap {
  listeners = new Map<string, Set<(event: never) => void>>();
  on(type: string, fn: (event: never) => void) { (this.listeners.get(type) ?? this.listeners.set(type, new Set()).get(type)!).add(fn); }
  off(type: string, fn: (event: never) => void) { this.listeners.get(type)?.delete(fn); }
  fire(type: string, event: unknown) { this.listeners.get(type)?.forEach((fn) => fn(event as never)); }
}

describe("map problems in the error log", () => {
  it("names the server and never keeps the address, which can hold a token", () => {
    expect(mapServer("https://api.mapbox.com/styles/v1/mapbox/standard?access_token=pk.abc123456789")).toBe("api.mapbox.com");
    expect(mapServer("clink://app/api/desktop/maps/tiles/carto/light/10/530/362", "clink://app")).toBe("/api/desktop/maps/tiles/carto/light");
    expect(mapServer("not a url")).toBe("");
  });

  it("says what failed, where, and how", () => {
    const tile = "https://tiles.openfreemap.org/planet/20261214_190122_pt/10/530/362.pbf";
    expect(mapErrorLine("Maps", { error: ajax(0, "Failed to fetch", tile), sourceId: "openmaptiles", tile: {} }))
      .toBe("Maps: tiles from tiles.openfreemap.org failed: Failed to fetch");
    expect(mapErrorLine("Activity map", { error: ajax(503, "Service Unavailable", "https://tiles.openfreemap.org/styles/bright") }))
      .toBe("Activity map: the map style from tiles.openfreemap.org answered 503 Service Unavailable");
    expect(mapErrorLine("Maps", { error: new Error("Style is not done loading") })).toBe("Maps: the map style failed: Style is not done loading");
    expect(mapStartLine("Maps", new Error("Failed to initialize WebGL"))).toBe("Maps: couldn't start the map (WebGL): Failed to initialize WebGL");
  });

  it("logs each problem once per map, skips cancelled tiles, and stops when asked", () => {
    const map = new FakeMap(), lines: string[] = [];
    const stop = logMapProblems(map, "Maps", (line) => lines.push(line));
    const failed = { error: ajax(0, "Failed to fetch", "https://tiles.openfreemap.org/planet/x/1/2/3.pbf"), tile: {} };
    map.fire("error", failed);
    map.fire("error", { ...failed, error: ajax(0, "Failed to fetch", "https://tiles.openfreemap.org/planet/x/1/2/4.pbf") });
    map.fire("error", { error: Object.assign(new Error("aborted"), { name: "AbortError" }) });
    map.fire("webglcontextlost", {});
    expect(lines).toEqual(["Maps: tiles from tiles.openfreemap.org failed: Failed to fetch", "Maps: the graphics card stopped drawing the map (WebGL context lost)"]);
    stop();
    map.fire("error", { error: new Error("later") });
    expect(lines).toHaveLength(2);
  });
});
