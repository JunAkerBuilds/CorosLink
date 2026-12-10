import { describe, expect, it } from "vitest";
import { buildEvent } from "./events";
import { escapeIcsText, foldIcsLine, generateCalDavEvent, generateIcs } from "./ics";

describe("RFC 5545 .ics generation", () => {
  it("escapes backslashes, semicolons, commas, and newlines", () => {
    expect(escapeIcsText("Tempo, 5×1km; zone 4\\5\nCool down")).toBe("Tempo\\, 5×1km\\; zone 4\\\\5\\nCool down");
  });

  it("folds lines at 75 UTF-8 octets without splitting multi-byte characters", () => {
    const emojiLine = `SUMMARY:${"🏃".repeat(30)}`;
    const folded = foldIcsLine(emojiLine);
    const parts = folded.split("\r\n");
    expect(parts.length).toBeGreaterThan(1);
    for (const part of parts) {
      expect(Buffer.byteLength(part, "utf8")).toBeLessThanOrEqual(75);
      // No replacement characters from split surrogate pairs
      expect(part.includes("\uFFFD")).toBe(false);
    }
    expect(parts.slice(1).every((p) => p.startsWith(" "))).toBe(true);
    // Unfolding recovers the exact original line
    expect(folded.replace(/\r\n /g, "")).toBe(emojiLine);
  });

  it("generates a full VCALENDAR with all-day and timed events", () => {
    const planned = buildEvent({
      key: "workout:w1:2026-06-10",
      kind: "planned",
      summary: "Threshold Intervals",
      description: "Planned Running\n10.00 km",
      category: "Running",
      allDay: true,
      start: "2026-06-10",
      end: "2026-06-11",
    });
    const completed = buildEvent({
      key: "activity:99",
      kind: "completed",
      summary: "Morning Run",
      description: "Sport: Run\nDistance: 8.50 km",
      category: "Running",
      allDay: false,
      start: "2026-06-09T06:30:00.000Z",
      end: "2026-06-09T07:15:00.000Z",
    });
    const ics = generateIcs([completed, planned], { name: "C-LINK", now: new Date("2026-06-10T12:00:00.000Z") });
    expect(ics.endsWith("\r\n")).toBe(true);
    expect(ics).toContain("BEGIN:VCALENDAR\r\n");
    expect(ics).toContain("METHOD:PUBLISH\r\n");
    expect(ics).toContain("X-WR-CALNAME:C-LINK\r\n");
    expect(ics).toContain("DTSTART;VALUE=DATE:20260610\r\n");
    expect(ics).toContain("DTEND;VALUE=DATE:20260611\r\n");
    expect(ics).toContain("DTSTART:20260609T063000Z\r\n");
    expect(ics).toContain("DTEND:20260609T071500Z\r\n");
    expect(ics).toContain(`UID:${planned.uid}\r\n`);
    expect(ics).toContain("END:VCALENDAR\r\n");
  });

  it("omits METHOD:PUBLISH for CalDAV single-event resources", () => {
    const ev = buildEvent({
      key: "gym-plan:g1",
      kind: "planned",
      summary: "Upper Body",
      description: "Planned Strength",
      category: "Strength",
      allDay: true,
      start: "2026-06-12",
      end: "2026-06-13",
    });
    const body = generateCalDavEvent(ev, new Date("2026-06-10T12:00:00.000Z"));
    expect(body).not.toContain("METHOD:PUBLISH");
    expect(body).toContain("BEGIN:VEVENT\r\n");
    expect(body).toContain("SUMMARY:Upper Body\r\n");
  });
});
