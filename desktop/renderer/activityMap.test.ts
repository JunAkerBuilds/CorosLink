// The activity page's map card (src/components/activities/ActivityScreen.tsx) for a recording with a route and no
// charts: the route is drawn all the same (CorosLink 239).
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { MapCard } from "@/components/activities/ActivityScreen";

const route = Array.from({ length: 5 }, (_, i) => ({ x: i * 100, y: 50, d: i * 1_000 }));
const card = (detail: object) => renderToStaticMarkup(createElement(MapCard, { m: {
  detail: { activity: { id: "1", sport: "Run", distanceM: 4_000, start: "2026-07-01T08:00:00" }, laps: [], zones: [], streams: null, route: null, ...detail },
  origin: "sample", index: 0, setIndex: () => undefined, atM: null, atS: null, chosen: null, hue: "mint", miss: () => "missing",
} as never }));

describe("the map card", () => {
  it("draws a route whose recording has no charts, stepping along the route's own points", () => {
    const html = card({ route });
    expect(html).toContain('class="card ad-map"');
    expect(html).toContain('max="4"');
    expect(html).toContain("Distance");
    expect(html).not.toContain("missing");
  });

  it("says the map is missing only when there is no route", () => {
    expect(card({})).toBe("missing");
  });
});
