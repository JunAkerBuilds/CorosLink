// Month words over a template whose month folder has only the digits 0–9 used to copy those digits as the "words":
// January became "0", February "1"… and November and December fell back to "0", so the month never read right.
import { describe, expect, it } from "vitest";
import type { CorosWatchfaceResolutionDetails } from "../types";
import { classifyRasterSpriteFolder } from "./watchfaceRasterFolder";
import { buildDateStyleOverrides, dateMonthWordFontFamily, dateMonthWordsUseSystemFont, dateSpriteCanvasSize } from "./watchfaceStudio";

const files = (count: number, width: number, height: number) =>
  Array.from({ length: count }, (_, i) => ({ path: `watchface_800x800/font/${String(i).padStart(2, "0")}.png`, width, height }));

const tree = (kind: "digits" | "month", count: number, width: number, height: number) => ({
  directory: "watchface_800x800", width: 800, height: 800,
  config: { english_date_month_font: "font", english_date_month_rect: "{350,40,410,90}" },
  icons: [], spriteFolders: [{ folder: "font", kind, files: files(count, width, height) }],
}) as unknown as CorosWatchfaceResolutionDetails;

describe("month words", () => {
  const digits = tree("digits", 10, 30, 50);
  const labels = tree("month", 12, 90, 50);
  const words = { scale: 1, monthFormat: "labels" as const };

  it("draw in the system font where the template has only digit pictures", () => {
    expect(dateMonthWordsUseSystemFont(digits, words)).toBe(true);
    expect(dateMonthWordFontFamily(digits.spriteFolders[0], words, "", {})).toBe("system-ui");
  });

  it("keep a chosen font, and the template's own word pictures", () => {
    expect(dateMonthWordFontFamily(digits.spriteFolders[0], words, "Inter", {})).toBe("Inter");
    expect(dateMonthWordsUseSystemFont(labels, words)).toBe(false);
    expect(dateMonthWordFontFamily(labels.spriteFolders[0], words, "", {})).toBe("");
  });

  it("leave a number month alone", () => {
    expect(dateMonthWordsUseSystemFont(digits, { scale: 1, monthFormat: "digits" })).toBe(false);
    expect(dateMonthWordsUseSystemFont(digits, undefined)).toBe(false);
  });

  it("get a word-wide picture, not one digit's width, for every month", () => {
    for (const month of [0, 10, 11]) {
      expect(dateSpriteCanvasSize(digits, "dateMonth", words, month)).toMatchObject({ width: 120, height: 50 });
    }
    expect(dateSpriteCanvasSize(labels, "dateMonth", words, 10)).toMatchObject({ width: 90, height: 50 });
  });

  it("widen for full names, so NOV and November keep one letter size", () => {
    const full = dateSpriteCanvasSize(digits, "dateMonth", { ...words, labelStyle: "full" }, 10)!;
    expect(full.height).toBe(50);
    expect(full.width).toBeGreaterThan(2 * 120);
  });

  it("get a word-wide box in the editor and the export, centred where the digits were", () => {
    const details = { resolutions: [digits] } as never;
    const [override] = buildDateStyleOverrides(details, { dateMonth: words });
    expect(override?.values.english_date_month_rect).toBe("{320,40,440,90}");
  });
});

describe("PNG month sets", () => {
  const set = (names: string[]) => ({ label: "Months", sprites: names.map((name) => ({ name, relativePath: name, dataUrl: `data:${name}`, width: 60, height: 40 })) }) as never;
  const labelOf = (folder: never, label: string) => classifyRasterSpriteFolder(folder, "month").labelSprites.get(label)?.name;

  it("numbered 01–12 put each picture on its own month, so September isn't August", () => {
    const folder = set(Array.from({ length: 12 }, (_, i) => `${String(i + 1).padStart(2, "0")}.png`));
    expect(labelOf(folder, "JAN")).toBe("01.png");
    expect(labelOf(folder, "SEP")).toBe("09.png");
    expect(labelOf(folder, "DEC")).toBe("12.png");
  });

  it("numbered 00–11 the COROS way stay as they are", () => {
    const folder = set(Array.from({ length: 12 }, (_, i) => `${String(i).padStart(2, "0")}.png`));
    expect(labelOf(folder, "JAN")).toBe("00.png");
    expect(labelOf(folder, "SEP")).toBe("08.png");
    expect(labelOf(folder, "DEC")).toBe("11.png");
  });
});
