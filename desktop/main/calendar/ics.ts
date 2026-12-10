// RFC 5545 iCalendar (.ics) generator: used both for exporting a standalone .ics file and for
// putting individual VEVENT resources to Apple iCloud CalDAV. Pure, UTF-8 byte-safe line folding.
import type { CalendarSyncEvent } from "./events";

const MAX_OCTETS = 75;

/** Escapes RFC 5545 TEXT property values. */
export function escapeIcsText(value: string): string {
  return value
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\n/g, "\\n");
}

/**
 * Folds one RFC 5545 content line so no line exceeds 75 UTF-8 octets, never splitting a multi-byte character.
 * Continuation lines begin with a single space (counting toward the 75-octet limit).
 */
export function foldIcsLine(line: string): string {
  if (Buffer.byteLength(line, "utf8") <= MAX_OCTETS) return line;
  const out: string[] = [];
  let current = "";
  let bytes = 0;
  let limit = MAX_OCTETS;
  for (const ch of line) {
    const chBytes = Buffer.byteLength(ch, "utf8");
    if (bytes + chBytes > limit && current.length > 0) {
      out.push(current);
      current = ` ${ch}`;
      bytes = 1 + chBytes;
      limit = MAX_OCTETS;
    } else {
      current += ch;
      bytes += chBytes;
    }
  }
  if (current.length > 0) out.push(current);
  return out.join("\r\n");
}

/** Formats an ISO date ("YYYY-MM-DD") as RFC 5545 DATE ("YYYYMMDD"). */
function icsDate(day: string): string {
  return day.replace(/-/g, "");
}

/** Formats an ISO UTC timestamp ("YYYY-MM-DDTHH:MM:SS.sssZ") or Date as RFC 5545 UTC DATE-TIME ("YYYYMMDDTHHMMSSZ"). */
export function icsUtcDateTime(value: string | Date): string {
  const iso = (value instanceof Date ? value : new Date(value)).toISOString();
  return `${iso.slice(0, 4)}${iso.slice(5, 7)}${iso.slice(8, 10)}T${iso.slice(11, 13)}${iso.slice(14, 16)}${iso.slice(17, 19)}Z`;
}

function eventLines(ev: CalendarSyncEvent, stamp: string): string[] {
  const lines = [
    "BEGIN:VEVENT",
    `UID:${ev.uid}`,
    `DTSTAMP:${stamp}`,
  ];
  if (ev.allDay) {
    lines.push(`DTSTART;VALUE=DATE:${icsDate(ev.start)}`);
    lines.push(`DTEND;VALUE=DATE:${icsDate(ev.end)}`);
  } else {
    lines.push(`DTSTART:${icsUtcDateTime(ev.start)}`);
    lines.push(`DTEND:${icsUtcDateTime(ev.end)}`);
  }
  lines.push(`SUMMARY:${escapeIcsText(ev.summary)}`);
  if (ev.description) lines.push(`DESCRIPTION:${escapeIcsText(ev.description)}`);
  if (ev.category) lines.push(`CATEGORIES:${escapeIcsText(ev.category)}`);
  lines.push("STATUS:CONFIRMED");
  lines.push(`X-CLINK-KEY:${escapeIcsText(ev.key)}`);
  lines.push("END:VEVENT");
  return lines;
}

/** Generates a complete RFC 5545 VCALENDAR document containing one or more events. */
export function generateIcs(
  events: readonly CalendarSyncEvent[],
  options: { name?: string; now?: Date } = {},
): string {
  const stamp = icsUtcDateTime(options.now ?? new Date());
  const lines: string[] = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//C-LINK//Calendar Sync//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
  ];
  if (options.name) lines.push(`X-WR-CALNAME:${escapeIcsText(options.name)}`);
  for (const ev of events) {
    lines.push(...eventLines(ev, stamp));
  }
  lines.push("END:VCALENDAR");
  return `${lines.map(foldIcsLine).join("\r\n")}\r\n`;
}

/** Generates a CalDAV single-event VCALENDAR resource (no METHOD:PUBLISH, per RFC 4791 §4.1). */
export function generateCalDavEvent(ev: CalendarSyncEvent, now = new Date()): string {
  const stamp = icsUtcDateTime(now);
  const lines: string[] = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//C-LINK//Calendar Sync//EN",
    "CALSCALE:GREGORIAN",
    ...eventLines(ev, stamp),
    "END:VCALENDAR",
  ];
  return `${lines.map(foldIcsLine).join("\r\n")}\r\n`;
}
