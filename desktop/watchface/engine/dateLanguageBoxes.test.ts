import { describe, expect, it } from "vitest";
import { applyCorosWatchfaceConfigOverrides, parseCorosWatchfaceConfig } from "../archive/config";
import { buildLayoutOverrides } from "./watchfaceStudio";
import type { CorosWatchfaceTemplateDetails } from "../types";

// A user's APEX 4 face: the day moved, then made bigger and right-aligned. On a watch set to Chinese the day was drawn
// from the moved but unstyled box, 20 px to the right, under the 日 painted beside it.
const TEMPLATE = [
  "[english_date_day_rect]={189,194,210,216,left|vcenter}",
  "[english_date_day_font]=40x40",
  "[chinese_date_day_rect]={189,194,210,216,left|vcenter}",
  "[chinese_date_day_font]=40x40",
  "[germany_date_day_rect]={10,10,30,30,left|vcenter}",
  "[germany_date_day_font]=40x40",
].join("\n");
const resolution = (size: number) => ({ directory: `watchface_${size}x${size}`, width: size, height: size, config: parseCorosWatchfaceConfig(TEMPLATE), aodConfig: {}, icons: [], spriteFolders: [] });
const details = { resolutions: [resolution(800), resolution(260)] } as unknown as CorosWatchfaceTemplateDetails;

// Export moves the layout after styling, so English's box is already the restyled one there.
const restyled = (styled?: string) => (styled
  ? { resolutions: details.resolutions.map((r) => ({ ...r, config: { ...r.config, english_date_day_rect: styled } })) } as unknown as CorosWatchfaceTemplateDetails
  : details);
const exported = (styled?: string) => {
  const moved = buildLayoutOverrides(restyled(styled), { dateDay: { dx: -400, dy: -160 } }, details).find((o) => o.path === "watchface_260x260/config.txt")!.values;
  return parseCorosWatchfaceConfig(applyCorosWatchfaceConfigOverrides(TEMPLATE, { ...moved, ...(styled ? { english_date_day_rect: styled } : {}) }));
};

describe("the date in every watch language", () => {
  it("draws a moved and restyled day from English's box in a language that shared it", () => {
    const out = exported("{54,131,116,180,right|vcenter}");
    expect(out.chinese_date_day_rect).toBe("{54,131,116,180,right|vcenter}");
    // A language with a box of its own is moved with the rest.
    expect(out.germany_date_day_rect).toBe("{-120,-42,-100,-22,left|vcenter}");
  });

  it("moves a shared box with English's when the day is only moved", () => {
    const out = exported();
    expect(out.chinese_date_day_rect).toBe(out.english_date_day_rect);
    expect(out.english_date_day_rect).toBe("{59,142,80,164,left|vcenter}");
  });
});
