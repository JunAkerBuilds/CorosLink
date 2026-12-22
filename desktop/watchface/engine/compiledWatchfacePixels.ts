import { watchfaceHiddenStatusKeys } from "./watchfaceStatusPairs";
import type { CorosWatchfaceResolutionDetails, CorosWatchfaceTemplateAsset, CorosWatchfaceTemplateDetails } from "../types";
import { drawStudioPreview, loadStudioImage, parseConfigPos, type WatchfaceAssetLoader, type WatchfaceComplicationId, type WatchfacePreviewMode } from "./watchfaceStudio";
import { drawNativeDataPreview } from "./nativeData";
import { recoverWatchfaceDesign } from "./recoveredWatchfaceDesign";
import { applyWatchThemeToCanvas, compiledWatchTheme } from "./watchfaceThemeColor";

/** Something on the compiled face worth a look before it goes to the watch. */
export interface CompiledWatchfaceCheck {
  kind: "edge" | "overlap" | "missing" | "unloaded";
  /** Editor layer ids (an overlap within one layer lists it once). */
  layers: string[];
  /** The PNG a missing or unloaded check names, relative to the resolution folder. */
  file?: string;
}

export interface CompiledWatchfacePreview {
  dataUrl: string;
  checks: CompiledWatchfaceCheck[];
  /** Where each layer's sprites paint (alpha 8 or more), in the resolution's pixels: what the watch shows of it. */
  ink: Record<string, { x0: number; y0: number; x1: number; y1: number }>;
  width: number;
  height: number;
}

/** Half covered or more: a glyph's body, not its antialiased rim. */
const SOLID_ALPHA = 128;

/** Check alpha coverage rather than intersecting PNG boxes: transparent
 * bearings can overlap safely, while two painted pixels cannot. Within one
 * layer (a value's own digits) soft rims may meet; only solid pixels count. */
export function createCompiledPixelChecks(width: number, height: number) {
  const owners = new Int32Array(width * height);
  const alphas = new Uint8Array(width * height);
  const labels: string[] = [""];
  const found = new Map<string, CompiledWatchfaceCheck>();
  const ink: CompiledWatchfacePreview["ink"] = {};
  const add = (check: CompiledWatchfaceCheck) => {
    const key = JSON.stringify(check);
    if (!found.has(key)) found.set(key, check);
  };
  return {
    add,
    list: () => [...found.values()],
    ink: () => ink,
    sprite(label: string, image: CanvasImageSource, x: number, y: number, w: number, h: number) {
      const source = document.createElement("canvas");
      source.width = Math.max(1, Math.round(w)); source.height = Math.max(1, Math.round(h));
      const context = source.getContext("2d", { willReadFrequently: true })!;
      context.drawImage(image, 0, 0, source.width, source.height);
      const pixels = context.getImageData(0, 0, source.width, source.height).data;
      const owner = labels.push(label) - 1;
      for (let sy = 0; sy < source.height; sy++) for (let sx = 0; sx < source.width; sx++) {
        const alpha = pixels[(sy * source.width + sx) * 4 + 3]!;
        if (alpha < 8) continue;
        const px = Math.round(x) + sx, py = Math.round(y) + sy;
        const b = ink[label];
        if (!b) ink[label] = { x0: px, y0: py, x1: px + 1, y1: py + 1 };
        else { b.x0 = Math.min(b.x0, px); b.y0 = Math.min(b.y0, py); b.x1 = Math.max(b.x1, px + 1); b.y1 = Math.max(b.y1, py + 1); }
        if (px < 0 || py < 0 || px >= width || py >= height ||
            ((px + 0.5 - width / 2) / (width / 2)) ** 2 + ((py + 0.5 - height / 2) / (height / 2)) ** 2 > 1) {
          add({ kind: "edge", layers: [label] });
          continue;
        }
        const index = py * width + px;
        const previous = owners[index]!;
        const same = previous !== 0 && labels[previous] === label;
        if (previous && (!same || Math.min(alpha, alphas[index]!) >= SOLID_ALPHA)) {
          add({ kind: "overlap", layers: [...new Set([labels[previous]!, label])].sort() });
        }
        owners[index] = owner;
        // A rim over the same layer's body leaves the body there for the next digit.
        alphas[index] = same ? Math.max(alpha, alphas[index]!) : alpha;
      }
    }
  };
}

/** The caller supplies details and assets read back from the generated ZIP.
 * No editor design, font family, scaling, strokes or effects are reapplied.
 * A loader may omit PNGs the ZIP lacks; the config keys naming them become
 * checks instead of failing the preview. */
export async function renderCompiledWatchfacePreview(
  details: CorosWatchfaceTemplateDetails,
  resolution: CorosWatchfaceResolutionDetails,
  mode: WatchfacePreviewMode,
  loadAssets: WatchfaceAssetLoader,
  scenario: { date?: Date; complication?: WatchfaceComplicationId; values?: Record<string, string>; chartSource?: string } = {}
): Promise<CompiledWatchfacePreview> {
  const usesAod = mode === "aod" && Object.keys(resolution.aodConfig ?? {}).length > 0;
  const config = usesAod
    ? resolution.aodConfig! : resolution.config;
  const canvas = document.createElement("canvas");
  canvas.width = resolution.width; canvas.height = resolution.height;
  // An AOD without an image stays black; it must not borrow Current's PNG.
  const backgroundValue = config.background_icon || (usesAod ? "" : "background.png");
  const backgroundPath = backgroundValue ? `${resolution.directory}/${backgroundValue.replace(/\\/g, "/")}` : "";
  let background: CorosWatchfaceTemplateAsset | undefined;
  if (backgroundPath) {
    try { [background] = await loadAssets([backgroundPath]); }
    catch (error) { if (!usesAod) throw error; }
  }
  if (!usesAod && !background) throw new Error(`The compiled archive is missing ${backgroundPath}.`);
  // Older archive descriptions omit directly referenced numbered PNGs such as
  // studio/sunset/00.png. Resolve the active config's exact paths, including
  // those in font folders, without guessing icons from folder names.
  const icons = new Map(resolution.icons.map((file) => [file.path, file]));
  const spriteFiles = new Map(resolution.spriteFolders.flatMap((folder) => folder.files).map((file) => [file.path, file]));
  const configPath = (value: string) => `${resolution.directory}/${value.replace(/\\/g, "/")}`;
  const referencedPaths = [...new Set(Object.values(config)
    .filter((value) => /\.png$/i.test(value))
    .map(configPath))]
    .filter((path) => path !== backgroundPath);
  if (background) icons.set(background.path, background);
  for (const path of referencedPaths) {
    const file = spriteFiles.get(path);
    if (!icons.has(path) && file) icons.set(path, file);
  }
  const missing = referencedPaths.filter((path) => !icons.has(path));
  if (missing.length) {
    for (const { path, width, height } of await loadAssets(missing)) {
      icons.set(path, { path, width, height });
    }
  }
  const checks = createCompiledPixelChecks(canvas.width, canvas.height);
  if (usesAod && backgroundPath && !background) {
    checks.add({ kind: "unloaded", layers: ["background"], file: backgroundPath.slice(resolution.directory.length + 1) });
  }
  // Stock templates can name PNGs they never shipped (AROUND's icon\point.png
  // and icon\cen.png). Nothing can draw them, so list them for review.
  for (const path of missing.filter((path) => !icons.has(path))) {
    checks.add({ kind: "missing", layers: [], file: path.slice(resolution.directory.length + 1) });
  }
  const ampmPos = parseConfigPos(config.am_pm_icon_pos);
  const compiledDetails = { ...details, resolutions: [{ ...resolution, config, icons: [...icons.values()] }] };
  await drawStudioPreview(canvas, background?.dataUrl ?? "", compiledDetails, {
    fontFamily: "", digitColor: "#ffffff", accentColor: "#ffffff",
    tintLabels: false, tintIcons: false, previewMode: usesAod ? "aod" : "current",
    ...(ampmPos && config.am_icon && config.pm_icon ? { ampmStyle: { enabled: true, ...ampmPos, scale: 1 } } : {}),
    // The watch draws one status state at a time; stacking them would read as an overlap.
    hiddenStatusKeys: watchfaceHiddenStatusKeys((key) => Boolean(config[key]?.trim())),
    compiledPixels: true, previewDate: scenario.date ?? new Date(2026, 8, 13, 10, 8, 36),
    previewComplication: scenario.complication, previewValues: scenario.values,
    onCompiledSprite: checks.sprite
  }, loadAssets);
  // The studio pass draws template keys only. Native data layers (min/max
  // temperature, charts, stamina…) are rebuilt from the compiled keys and
  // their exported sprites, the same way an official face is recovered.
  const { nativeData, weatherIndicator } = await recoverWatchfaceDesign(compiledDetails, loadAssets, scenario.chartSource);
  if (nativeData) await drawNativeDataPreview(canvas, resolution.width, nativeData, { values: scenario.values });
  if (weatherIndicator?.enabled) {
    const url = weatherIndicator.assets?.day?.["0"];
    if (url) {
      const image = await loadStudioImage(url);
      const x = weatherIndicator.x, y = weatherIndicator.y;
      const width = image.naturalWidth;
      const height = image.naturalHeight;
      checks.sprite("weather", image, x, y, width, height);
      canvas.getContext("2d")!.drawImage(image, x, y, width, height);
    }
  }
  // MIP firmware draws the face's reds in the theme row the face starts with.
  applyWatchThemeToCanvas(canvas, compiledWatchTheme(resolution.width, resolution.config));
  const context = canvas.getContext("2d")!;
  context.globalCompositeOperation = "destination-in";
  context.beginPath(); context.ellipse(canvas.width / 2, canvas.height / 2, canvas.width / 2, canvas.height / 2, 0, 0, Math.PI * 2); context.fill();
  return { dataUrl: canvas.toDataURL("image/png"), checks: checks.list(), ink: checks.ink(), width: canvas.width, height: canvas.height };
}
