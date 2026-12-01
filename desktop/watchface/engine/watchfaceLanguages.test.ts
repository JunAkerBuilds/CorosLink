// Watch languages, carried over from CorosLink's Send panel: one choice for the face (All, English, or a pick of the
// languages the template has tables for), English always on, and a custom weekday's style follows it at export.
import { describe, expect, it } from "vitest";
import type { CorosWatchfaceDesignState, CorosWatchfaceTemplateDetails } from "../types";
import { effectiveWatchLanguages, templateWatchLanguages, withWatchLanguages } from "./watchfaceLanguages";
import { buildTemplateWeekdayLanguageOverrides } from "./watchfaceCompose";

const details = {
  archiveId: "langs",
  resolutions: [{
    directory: "watchface_800x800", width: 800, height: 800, icons: [], spriteFolders: [],
    config: {
      english_date_week_font: "week_en", english_date_week_rect: "{1,2,3,4}",
      chinese_date_week_font: "week_zh", chinese_date_week_rect: "{9,9,9,9}",
      germany_date_week_font: "week_de", germany_date_week_rect: "{9,9,9,9}",
      control_date_week_font: "week_ctl",
    },
  }],
} as unknown as CorosWatchfaceTemplateDetails;

const design = (patch: Partial<CorosWatchfaceDesignState>) => patch as CorosWatchfaceDesignState;
const weekday = { scale: 1, translateLabels: true };

describe("watch languages", () => {
  it("offer only the languages the template has a weekday table for", () => {
    expect(templateWatchLanguages(details).sort()).toEqual(["chinese", "germany"]);
  });

  it("drop the stray \"en\" an older Pick started from", () => {
    expect(effectiveWatchLanguages(design({ watchLanguages: ["en", "chinese", "chinese_tw"] }), "all")).toEqual(["chinese", "chinese_tw"]);
  });

  it("keep a template weekday's translations until a choice is made", () => {
    expect(effectiveWatchLanguages(design({}), "all")).toBe("english");
    expect(buildTemplateWeekdayLanguageOverrides(details, design({}), [])).toEqual([]);
  });

  it("give picked languages the designed template weekday, and only those", () => {
    const [override] = buildTemplateWeekdayLanguageOverrides(details, design({ watchLanguages: ["chinese"] }), []);
    expect(override?.values).toEqual({ chinese_date_week_font: "week_en", chinese_date_week_rect: "{1,2,3,4}" });
  });

  it("reach a custom weekday's style at export", () => {
    const picked = withWatchLanguages(design({ watchLanguages: ["germany"], dateStyles: { weekday } }), "all");
    expect(picked.dateStyles?.weekday).toMatchObject({ overwriteAllLanguages: false, overwriteLanguages: ["germany"] });
    const all = withWatchLanguages(design({ watchLanguages: "all", dateStyles: { weekday: { ...weekday, overwriteLanguages: ["germany"] } } }), "english");
    expect(all.dateStyles?.weekday).toMatchObject({ overwriteAllLanguages: true, overwriteLanguages: undefined });
  });

  it("fall back to an older project's per-weekday setting, then the remembered choice", () => {
    expect(effectiveWatchLanguages(design({ dateStyles: { weekday: { ...weekday, overwriteLanguages: ["chinese"] } } }), "all")).toEqual(["chinese"]);
    expect(effectiveWatchLanguages(design({ dateStyles: { weekday } }), "english")).toBe("english");
  });
});
