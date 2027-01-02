// CorosLink 237: "Translate for watch languages" on NOMAD. COROS's template declares Russian, Korean and Traditional
// Chinese weekdays in every layout but NOMAD's own 260, so the watch fell back to English. From the design to the .bin.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { compileWatchface } from "../compiler/compiler";
import { FIELDS } from "../compiler/fields";
import { encodePng } from "../compiler/png";
import { composeWatchfaceReplacements } from "../engine/watchfaceCompose";
import { withWatchLanguages } from "../engine/watchfaceLanguages";
import { inferStaticSeparators } from "../engine/watchfaceStudio";
import type { CorosWatchfaceDesignState } from "../types";
import { getWatchfaceTarget, watchfaceBinTarget } from "../watchfaceTargets";
import { readZip } from "../zipRead";
import { createStoreZip } from "../zipStore";
import { buildWatchfaceArchive } from "./build";
import { parseCorosWatchfaceConfig } from "./config";
import { describeTemplate, pngSize } from "./template";

const png = (width: number, height: number, shade = 180) =>
  encodePng({ width, height, data: new Uint8Array(width * height * 4).map((_, i) => [shade, 100, 20, 255][i % 4]!) });
const url = (data: Uint8Array) => `data:image/png;base64,${Buffer.from(data).toString("base64")}`;
const LATE = ["russian", "korean", "chinese_tw"];
const nomad = getWatchfaceTarget("nomad")!;

function template(): Buffer {
  const entries = [
    { name: "info.json", data: Buffer.from('{"m_app":"watchface_800x800","o_template_id":260902,"o_diy_version":1,"o_wf_ver":0}') },
    { name: "watchface_customize.png", data: Buffer.from(png(80, 80)) },
  ];
  for (const size of nomad.sizes) {
    const dir = `watchface_${size}x${size}`, k = size / 800, at = (n: number) => Math.round(n * k);
    const rect = `{${at(300)},${at(500)},${at(500)},${at(560)},hcenter|vcenter}`;
    const languages = ["english", "french", ...(size === 260 ? [] : LATE)];
    const config = ["[watchface_id]=54", "[background_icon]=background.png",
      ...languages.flatMap((l) => [`[${l}_date_week_rect]=${rect}`, `[${l}_date_week_font]=${l}_week`])];
    entries.push({ name: `${dir}/config.txt`, data: Buffer.from(config.join("\r\n") + "\r\n") }, { name: `${dir}/background.png`, data: Buffer.from(png(size, size)) });
    for (const l of languages) for (let day = 0; day < 7; day++) entries.push({ name: `${dir}/${l}_week/0${day}.png`, data: Buffer.from(png(at(200), at(60), 100 + day)) });
  }
  return createStoreZip(entries);
}

/** The words drawn, by a canvas that gives real PNGs of its size. */
const drawn = new Set<string>();
beforeAll(() => {
  vi.stubGlobal("document", { createElement: () => {
    let text = "";
    const context = {
      measureText: (text: string) => ({ width: text.length * 8, actualBoundingBoxAscent: 8, actualBoundingBoxDescent: 2, actualBoundingBoxLeft: 0, actualBoundingBoxRight: text.length * 8 }),
      fillText: (word: string) => { text += word; drawn.add(word); },
      getImageData: (_x: number, _y: number, width: number, height: number) => ({ width, height, data: new Uint8ClampedArray(width * height * 4).fill(255) }),
      createImageData: (width: number, height: number) => ({ width, height, data: new Uint8ClampedArray(width * height * 4) }),
      ...Object.fromEntries(["drawImage", "fillRect", "clearRect", "putImageData", "save", "restore", "translate", "rotate", "scale", "beginPath", "rect", "clip", "strokeText", "setTransform"].map((k) => [k, () => {}])),
    };
    const canvas = { width: 1, height: 1, getContext: () => context, toDataURL: () => url(png(canvas.width, canvas.height, [...text].reduce((sum, c) => (sum * 31 + c.codePointAt(0)!) % 251, 7))) };
    return Object.assign(context, { canvas }) && canvas;
  } });
  vi.stubGlobal("Image", class {
    naturalWidth = 1; naturalHeight = 1; width = 1; height = 1;
    onload: (() => void) | null = null;
    set src(value: string) {
      const size = pngSize(Buffer.from(value.split(",")[1]!, "base64"));
      this.naturalWidth = this.width = size.width; this.naturalHeight = this.height = size.height;
      queueMicrotask(() => this.onload?.());
    }
  });
});
afterAll(() => { vi.unstubAllGlobals(); });

async function built(patch: Partial<CorosWatchfaceDesignState>) {
  const starter = template();
  const files = new Map(readZip(starter).map((e) => [e.path, e.read()]));
  const details = describeTemplate(starter, "late");
  const design = withWatchLanguages({
    staticSeparators: inferStaticSeparators(details),
    digitColor: "#ffffff", accentColor: "#ffffff", tintLabels: false, tintIcons: false, metricChanges: {}, layoutOffsets: {}, layerVisibility: {}, ...patch,
  } as unknown as CorosWatchfaceDesignState, "english");
  const composed = await composeWatchfaceReplacements(details, design,
    async (paths) => paths.map((path) => ({ path, ...pngSize(files.get(path)!), dataUrl: url(files.get(path)!) })));
  const archive = buildWatchfaceArchive(starter, {
    backgroundDataUrl: url(png(800, 800)), previewDataUrl: url(png(800, 800)),
    assetReplacements: composed.assetReplacements.map(({ path, dataUrl, create, allowDimensionOverride }) => ({ path, dataUrl, create, allowDimensionOverride })),
    configOverrides: composed.configOverrides,
  });
  const entries = new Map(readZip(archive).map((e) => [e.path, e.read()]));
  const { bin } = compileWatchface(entries, { faceId: 1, target: watchfaceBinTarget(nomad) });
  return {
    entries, config: parseCorosWatchfaceConfig(entries.get("watchface_260x260/config.txt")!.toString("utf8")),
    weekday: (language: string) => bin.readUInt32LE((FIELDS as Record<string, readonly unknown[]>)[`${language}_date_week_font`]![1] as number),
  };
}
const words = { scale: 1, fontFamily: "Fixture Sans", translateLabels: true };

describe("weekday tables the watch's own layout leaves out", () => {
  it("are written for every language of the template, down to the .bin", async () => {
    drawn.clear();
    const face = await built({ watchLanguages: "all", dateStyles: { weekday: words } });
    for (const language of ["english", "french", ...LATE]) expect(face.weekday(language), language).toBeGreaterThan(0);
    expect(new Set(["english", "french", ...LATE].map(face.weekday)).size).toBe(5);
    expect(face.config.russian_date_week_font).toBe("cl_weekday_russian");
    expect(face.config.russian_date_week_rect).toMatch(/^\{\d+,\d+,\d+,\d+/);
    expect([...drawn].some((w) => /[А-Я]/.test(w))).toBe(true);
  });

  it("are written for the picked languages only", async () => {
    const face = await built({ watchLanguages: ["russian"], dateStyles: { weekday: words } });
    expect(face.weekday("russian")).toBeGreaterThan(0);
    expect(face.weekday("korean")).toBe(0);
    expect(face.config.korean_date_week_font).toBeUndefined();
  });

  it("stay hidden with the weekday", async () => {
    const face = await built({ watchLanguages: "all", dateStyles: { weekday: words }, layerVisibility: { weekday: false } });
    expect([face.config.english_date_week_rect, face.config.french_date_week_rect, face.config.russian_date_week_rect]).toEqual(["", "", ""]);
  });
});

describe("a custom weekday shown in every language", () => {
  it("is the composed one, English included, and leaves the template's folders alone", async () => {
    const face = await built({ watchLanguages: "all", dateStyles: { weekday: { ...words, translateLabels: false } } });
    expect([face.config.english_date_week_font, face.config.french_date_week_font]).toEqual(["cl_weekday", "cl_weekday"]);
    expect(face.config.french_date_week_rect).toBe(face.config.english_date_week_rect);
    expect(face.entries.has("watchface_260x260/cl_weekday/00.png")).toBe(true);
    expect(face.weekday("english")).toBeGreaterThan(0);
  });
});
