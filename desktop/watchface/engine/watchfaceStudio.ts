import { msg } from "@/lib/i18n";
import { artworkMatchesFrame, batteryIconRotation, batteryPreviewStateIndex, batteryReplacementStateCount, batteryScalesFromArtwork, batteryStateFrameSize, batteryStatesCoverTemplate } from "./watchfaceBatteryStates";
import { renderStudioControlIcon, studioControlIconPrefix, studioControlIconRelativePath, STUDIO_CONTROL_ICON_PREFIXES } from "./watchfaceControlIcons";
export { batteryPreviewStateIndex } from "./watchfaceBatteryStates";
import { drawSpritePreservingCore, placePercentGlyph, renderAlignedRasterGlyph, spaceWatchfaceGlyph, type WatchfacePercentAlign } from "./watchfaceGlyphLayout";
import { getWatchfaceTarget } from "../watchfaceTargets";
import type {
  CorosWatchfaceArtwork,
  CorosWatchfaceAssetReplacement,
  CorosWatchfaceConfigAssetOverride,
  CorosWatchfaceConfigOverride,
  CorosWatchfaceEffectBinding,
  CorosWatchfaceEffectStyle,
  CorosWatchfaceExerciseSeparatorStyle,
  CorosWatchfaceExerciseProgressStyle,
  CorosWatchfaceKcalProgressStyle,
  CorosWatchfaceStroke,
  CorosWatchfacePercentStyle,
  CorosWatchfaceRasterFont,
  CorosWatchfaceResolutionDetails,
  CorosWatchfaceSpriteFolder,
  CorosWatchfaceSpriteFile,
  CorosWatchfaceTemplateAsset,
  CorosWatchfaceTemplateDetails
} from "../types";
import {
  resolveWatchfaceLayerEffects
} from "./watchfaceEditorEffects";
import {
  renderWatchfaceCanvasDecorationsWithOpacity,
  renderWatchfaceDataUrlDecorations,
  resolveWatchfaceLayerStrokes
} from "./watchfaceEditorStrokes";
import { watchfaceLayerRequiresFixedSpriteBounds } from "./watchfaceEffectPadding";
import {
  fillWatchfaceText,
  measureWatchfaceText,
  setWatchfaceCanvasFont
} from "./watchfaceFontSnapshots";
import {
  resolveWatchfaceLayerOpacity
} from "./watchfaceLayerOpacity";

export const COROS_CONFIG_DELETE_VALUE = "__COROSLINK_DELETE_CONFIG_KEY__";

/**
 * Styling choices the studio applies to a template. Digit bitmaps are
 * re-rendered from a locally installed font; weekday labels, battery digits,
 * and icons are recolored in place so their glyph shapes stay intact.
 */
export interface WatchfaceTypography {
  /** CSS-like weight, constrained to the 100–900 font-weight scale. */
  fontWeight?: number;
  fontStyle?: "normal" | "italic";
  /** Character spacing expressed as a fraction of the rendered font size. */
  letterSpacing?: number;
  /** Optional portable PNG atlas used when no desktop font family is set. */
  rasterFont?: CorosWatchfaceRasterFont;
}

export interface WatchfaceStudioOptions extends WatchfaceTypography {
  /** Inspect already-compiled PNGs at native resolution without reprocessing alpha. */
  compiledPixels?: boolean;
  onCompiledSprite?: (layer: string, image: CanvasImageSource, x: number, y: number, width: number, height: number) => void;
  /** Optional fixed clock used by external design previews; never changes the watch clock. */
  previewDate?: Date;
  /** Representative numeric metric values, keyed by fixed/selectable metric id. */
  previewValues?: Record<string, string>;
  /** Enables firmware-faithful rendering rules for the selected display mode. */
  previewMode?: WatchfacePreviewMode;
  /** Empty string keeps the template's original digit bitmaps. */
  fontFamily: string;
  digitColor: string;
  accentColor: string;
  tintLabels: boolean;
  tintIcons: boolean;
  /** Changes only the studio preview; the watch rotates the control slot. */
  previewComplication?: WatchfaceComplicationId;
  /**
   * Editor-only isolation used while independently dragging a selectable
   * control icon. Normal previews render both the icon and its value.
   */
  previewComplicationContent?: "all" | "icon";
  /** Which barometer trend image the preview draws in the slot (the watch picks by the pressure's direction). */
  previewBarometerTrend?: "down" | "flat" | "up";
  /** Status images the preview leaves out, so a pair shows one state at a time. */
  hiddenStatusKeys?: readonly string[];
  /** Per-fixed-metric bitmap styles, isolated into their own sprite folders. */
  metricStyles?: WatchfaceMetricStyles;
  /** Representative goal completion shown for native calorie progress layers. */
  kcalProgressPreviewPercent?: number;
  /** Representative goal completion shown for the native exercise progress bar. */
  exerciseProgressPreviewPercent?: number;
  /**
   * Live calorie arc/bar styling. When present it fully drives the preview,
   * bypassing the derived config so editor tweaks (color, geometry) render
   * without rebuilding the whole details chain. Falls back to config when
   * absent (e.g. an imported face with no design state yet).
   */
  kcalProgressStyle?: CorosWatchfaceKcalProgressStyle;
  /** Live exercise arc/bar styling; see {@link kcalProgressStyle}. */
  exerciseProgressStyle?: CorosWatchfaceExerciseProgressStyle;
  /**
   * Skips drawing the progress arcs/bars in the main composite. The live editor
   * paints them on a dedicated overlay canvas instead, so color/geometry edits
   * refresh without recompositing the whole face. Export previews leave this
   * off so the arcs are baked into the final image.
   */
  deferProgressArcs?: boolean;
  /**
   * Leaves the composite transparent instead of painting the background (or
   * AOD black). The editor pairs it with `deferProgressArcs`: background and
   * arcs live on canvases underneath, so sprites such as PARTICLES's
   * `arc_cut_icon` cover the arc exactly as the firmware draws them.
   */
  transparentBackground?: boolean;
  /**
   * The native animation's still frame, drawn over the background. Absent
   * reads it from the template's `cl_animation_*` keys (exported and compiled
   * faces); the editor passes its design's frame, or null to draw none.
   */
  animationStill?: { dataUrl: string; x: number; y: number } | null;
  /** Shared bitmap style for values shown in the selectable control slot. */
  complicationStyle?: WatchfaceMetricSpriteStyle;
  /** Scales a Studio-created standalone battery folder from authoring size. */
  batteryIconResolutionScale?: number;
  /** Independent hour/minute bitmap styles. */
  timeStyles?: WatchfaceTimeStyles;
  /** Independent weekday/month/day bitmap sizing and styling. */
  dateStyles?: WatchfaceDateStyles;
  /** Colors for firmware layers without a specialized style object. */
  layerColors?: Record<string, string>;
  /** Normalized opacity keyed by editor layer id. */
  layerOpacities?: Record<string, number>;
  /** Preview-time config PNG replacements, keyed by config/aod scope. */
  configAssetOverrides?: Record<string, CorosWatchfaceConfigAssetOverride>;
  /** Selects which config tree owns direct PNG references in this preview. */
  configAssetScope?: WatchfaceConfigAssetScope;
  /** Live AM/PM indicator sprite styling, when the template supports it. */
  ampmStyle?: WatchfaceAmPmStyle;
  /** Reusable shadow styles used by the live preview. */
  effectStyles?: CorosWatchfaceEffectStyle[];
  /** Local or live-linked effects keyed by editor layer id. */
  layerEffects?: Record<string, CorosWatchfaceEffectBinding>;
  /** Ordered front-to-back stroke stacks keyed by editor layer id. */
  layerStrokes?: Record<string, CorosWatchfaceStroke[]>;
  /** Target-resolution/master-resolution ratio for 800px-authored effects. */
  effectResolutionScale?: number;
  /**
   * Target/master ratio applied to master-authored native PNG dimensions
   * (date sizes, control icons, imported digit fonts) in a device preview.
   */
  nativeSpriteResolutionScale?: number;
}

/** Converts 800px-authored effect values into the active preview canvas. */
export function watchfaceEffectRenderScale(
  canvasToResolutionScale: number,
  resolutionToMasterScale = 1
): number {
  return canvasToResolutionScale * resolutionToMasterScale;
}

export type WatchfaceAssetLoader = (
  paths: string[]
) => Promise<CorosWatchfaceTemplateAsset[]>;

/** Always-on-display sprites are dimmed to limit OLED burn-in and drain. */
export const AOD_DIM_FACTOR = 0.55;

/** Minimum authored alpha retained by the AOD-safe sprite cleanup. */
export const AOD_SAFE_ALPHA_CUTOFF = 250;
/** Lowest edge coverage eligible for one-pixel AOD smoothing. */
export const AOD_SAFE_EDGE_ALPHA_FLOOR = 8;
/** Coverage at which an always-on glyph pixel is on: half, as COROS cuts its own bitmap digits. */
export const AOD_GLYPH_ALPHA_CUTOFF = 128;

/**
 * Layers drawn from digit and letter sprites (time, date, readings, AM/PM). Their always-on pixels are cut at
 * half coverage with no edge dither, so strokes keep their weight and edges stay clean stair steps, like the
 * digits in COROS's own faces. Icons, weather and artwork keep the softer cleanup.
 */
const AOD_GLYPH_LAYERS = new Set([
  "hours", "minutes", "seconds", "autoTime", "weekday", "dateMonth", "dateDay", "ampm",
  "battery", "heartRate", "steps", "calories", "exercise", "elevation", "temperature"
]);
export const isWatchfaceAodGlyphLayer = (layerId: string | null | undefined): boolean => !!layerId && AOD_GLYPH_LAYERS.has(layerId);

const AOD_EDGE_DITHER_4X4 = [
  0, 8, 2, 10,
  12, 4, 14, 6,
  3, 11, 1, 9,
  15, 7, 13, 5
] as const;

/**
 * Removes faint compositing residue before converting the remaining AOD
 * artwork to the binary alpha that COROS firmware renders on the watch.
 * Partially covered pixels can only survive when they directly touch the
 * opaque core; ordered dithering there softens curves without reviving fills.
 */
export function sanitizeWatchfaceAodAlpha(
  pixels: Uint8ClampedArray,
  width = 0,
  height = 0,
  cutoff = AOD_SAFE_ALPHA_CUTOFF,
  options: { keepCutoff?: boolean; glyph?: boolean } = {}
): Uint8ClampedArray {
  // A plain glyph: on at half coverage, off below, nothing else. Faded or decorated glyphs (keepCutoff) don't
  // get this: their alpha isn't coverage.
  if (options.glyph && !options.keepCutoff) {
    for (let at = 3; at < pixels.length; at += 4) pixels[at] = pixels[at]! >= AOD_GLYPH_ALPHA_CUTOFF ? 255 : 0;
    return pixels;
  }
  let normalizedCutoff = Math.max(1, Math.min(255, Math.round(cutoff)));
  const pixelCount = Math.floor(pixels.length / 4);
  // A soft sprite (one resampled up from a small layout, say 260 to 800 to 416) has few nearly opaque
  // pixels, so the cutoff alone breaks its strokes into noise. When the cutoff would keep under a third
  // of its ink, it is thresholded at half its strongest alpha instead, the usual way to rebinarize a
  // resampled mask; crisp sprites keep the cutoff. Alpha alone can't tell soft artwork from a layer
  // faded by its opacity or a glow's halo, so callers that baked opacity, effects or strokes into the
  // sprite pass keepCutoff: those still drop below the cutoff, as before.
  if (!options.keepCutoff) {
    let maxAlpha = 0;
    for (let index = 0; index < pixelCount; index += 1) maxAlpha = Math.max(maxAlpha, pixels[index * 4 + 3]!);
    const half = Math.max(1, Math.round(maxAlpha / 2));
    if (half < normalizedCutoff) {
      let strong = 0;
      let ink = 0;
      for (let index = 0; index < pixelCount; index += 1) {
        const alpha = pixels[index * 4 + 3]!;
        if (alpha >= half) ink += 1;
        if (alpha >= normalizedCutoff) strong += 1;
      }
      if (ink >= 16 && strong * 3 < ink) normalizedCutoff = half;
    }
  }
  const sourceAlpha = new Uint8Array(pixelCount);
  const core = new Uint8Array(pixelCount);
  for (let index = 0; index < pixelCount; index += 1) {
    const alpha = pixels[index * 4 + 3]!;
    sourceAlpha[index] = alpha;
    core[index] = alpha >= normalizedCutoff ? 1 : 0;
    pixels[index * 4 + 3] = core[index] ? 255 : 0;
  }
  if (
    width <= 0 ||
    height <= 0 ||
    width * height !== pixelCount
  ) {
    return pixels;
  }
  const touchesCore = (x: number, y: number): boolean => {
    for (let dy = -1; dy <= 1; dy += 1) {
      for (let dx = -1; dx <= 1; dx += 1) {
        if (dx === 0 && dy === 0) continue;
        const neighborX = x + dx;
        const neighborY = y + dy;
        if (
          neighborX >= 0 &&
          neighborX < width &&
          neighborY >= 0 &&
          neighborY < height &&
          core[neighborY * width + neighborX]
        ) {
          return true;
        }
      }
    }
    return false;
  };
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = y * width + x;
      const alpha = sourceAlpha[index]!;
      if (
        core[index] ||
        alpha < AOD_SAFE_EDGE_ALPHA_FLOOR ||
        !touchesCore(x, y)
      ) {
        continue;
      }
      const ditherIndex = (y % 4) * 4 + (x % 4);
      const threshold = (AOD_EDGE_DITHER_4X4[ditherIndex]! + 0.5) * 16;
      if (alpha >= threshold) pixels[index * 4 + 3] = 255;
    }
  }
  return pixels;
}

export function dimHexColor(hex: string, factor: number): string {
  const normalized = hex.replace("#", "");
  const channel = (offset: number) =>
    Math.round(
      Number.parseInt(normalized.slice(offset, offset + 2), 16) * factor
    )
      .toString(16)
      .padStart(2, "0");
  return `#${channel(0)}${channel(2)}${channel(4)}`;
}

/**
 * Styled text is written into Studio-owned sprite folders, not over the
 * template files. Those folders may use any positive bitmap scale; the
 * archive writer still enforces PNG byte limits before export.
 */
function normalizeSpriteScale(scale: number | undefined): number {
  return Number.isFinite(scale) && scale! > 0 ? scale! : 1;
}

/**
 * Component styles override face-wide typography without affecting other
 * layers. A component's own tint color recolors its PNG font, as it recolors
 * template PNGs, even when the font keeps its colors elsewhere.
 */
export function resolveWatchfaceComponentTypography(
  typography: WatchfaceTypography,
  style:
    | {
        color?: string;
        fontWeight?: number;
        fontStyle?: "normal" | "italic";
        rasterFont?: CorosWatchfaceRasterFont;
        letterSpacing?: number;
      }
    | undefined
): WatchfaceTypography {
  const rasterFont = style?.rasterFont ?? typography.rasterFont;
  return {
    ...typography,
    fontWeight: style?.fontWeight ?? typography.fontWeight,
    fontStyle: style?.fontStyle ?? typography.fontStyle,
    rasterFont: rasterFont && tintedForComponent(rasterFont, style?.color),
    letterSpacing: style?.letterSpacing ?? typography.letterSpacing
  };
}

/** One tinted copy per font, so caches keyed by the font object keep working. */
const tintedRasterFonts = new WeakMap<CorosWatchfaceRasterFont, CorosWatchfaceRasterFont>();
/** A PNG font as a component with its own tint `color` draws it: recolored. */
function tintedForComponent(font: CorosWatchfaceRasterFont, color: string | undefined): CorosWatchfaceRasterFont {
  if (!color || font.tint) return font;
  let tinted = tintedRasterFonts.get(font);
  if (!tinted) {
    tinted = { ...font, tint: true };
    tintedRasterFonts.set(font, tinted);
  }
  return tinted;
}

/** Parses COROS config.txt / AODconfig.txt bodies into key→value maps. */
export function parseWatchfaceConfigText(text: string): Record<string, string> {
  const entries: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const match = line.match(/^\s*\[([^\]]+)\]\s*=\s*(.*?)\s*$/);
    if (match) {
      entries[match[1]!] = match[2]!;
    }
  }
  return entries;
}

/**
 * Overlays Studio raw-text edits onto template details so preview/export
 * composition sees the edited config maps.
 */
export function applyConfigTextEditsToDetails(
  details: CorosWatchfaceTemplateDetails,
  edits: Record<string, string> | undefined
): CorosWatchfaceTemplateDetails {
  if (!edits || Object.keys(edits).length === 0) {
    return details;
  }
  return {
    ...details,
    resolutions: details.resolutions.map((resolution) => {
      const configPath = `${resolution.directory}/config.txt`;
      const aodPath = `${resolution.directory}/AODconfig.txt`;
      const nextConfig = Object.prototype.hasOwnProperty.call(edits, configPath)
        ? parseWatchfaceConfigText(edits[configPath]!)
        : resolution.config;
      const nextAod = Object.prototype.hasOwnProperty.call(edits, aodPath)
        ? parseWatchfaceConfigText(edits[aodPath]!)
        : resolution.aodConfig;
      return nextConfig === resolution.config && nextAod === resolution.aodConfig
        ? resolution
        : {
            ...resolution,
            config: nextConfig,
            arcCutRole: nextConfig === resolution.config ? resolution.arcCutRole : undefined,
            aodConfig: nextAod
          };
    })
  };
}

/** Parses a firmware position value such as `{524,234}`. */
export function parseConfigPos(
  value: string | undefined
): { x: number; y: number } | null {
  const match = value?.match(/^\{\s*(-?\d+)\s*,\s*(-?\d+)\s*\}$/);
  return match ? { x: Number(match[1]), y: Number(match[2]) } : null;
}

/** Parses a firmware rect value such as `{582,538,734,587,hcenter|vcenter}`. */
export function parseConfigRect(
  value: string | undefined
): { x0: number; y0: number; x1: number; y1: number } | null {
  const match = value?.match(
    /^\{\s*(-?\d+)\s*,\s*(-?\d+)\s*,\s*(-?\d+)\s*,\s*(-?\d+)/
  );
  return match
    ? {
        x0: Number(match[1]),
        y0: Number(match[2]),
        x1: Number(match[3]),
        y1: Number(match[4])
      }
    : null;
}

export type WatchfaceConfigAssetScope = "config" | "aod";
export type WatchfacePreviewMode = "current" | "aod";

export interface WatchfaceConfigAssetReference {
  id: string;
  scope: WatchfaceConfigAssetScope;
  configKey: string;
  configPath: string;
  label: string;
  relativePath: string;
  archivePath: string;
  source: CorosWatchfaceSpriteFile | null;
}

export function watchfaceConfigAssetId(
  scope: WatchfaceConfigAssetScope,
  configKey: string
): string {
  return `${scope}:${configKey}`;
}

/** Whether this archive contains a usable always-on configuration. */
export function hasWatchfaceAod(
  details: CorosWatchfaceTemplateDetails
): boolean {
  return details.resolutions.some(
    (resolution) => Object.keys(resolution.aodConfig).length > 0
  );
}

/**
 * Presents AODconfig.txt through the normal preview renderer without mutating
 * the archive description. Resolutions without an AOD layout are omitted from
 * the device selector while the current-face tree remains unchanged.
 */
export function detailsForPreviewMode(
  details: CorosWatchfaceTemplateDetails,
  mode: WatchfacePreviewMode
): CorosWatchfaceTemplateDetails {
  if (mode === "current" || !hasWatchfaceAod(details)) return details;
  return {
    ...details,
    resolutions: details.resolutions
      .filter((resolution) => Object.keys(resolution.aodConfig).length > 0)
      .map((resolution) => ({
        ...resolution,
        arcCutRole: undefined,
        config: { ...resolution.aodConfig }
      }))
  };
}

const AMPM_CONFIG_KEYS = ["am_icon", "pm_icon", "am_pm_icon_pos"] as const;
const AMPM_ICON_RELATIVE_PATHS = new Set(["icon/am.png", "icon/pm.png"]);

function configDeclaresAmPm(config: Record<string, string>): boolean {
  return AMPM_CONFIG_KEYS.every((key) =>
    Object.prototype.hasOwnProperty.call(config, key)
  );
}

/**
 * Narrows a template to the assets referenced by one display configuration.
 * Composition uses this view so styling Current cannot overwrite a sprite
 * shared with AOD (and vice versa).
 */
export function detailsForCompositionMode(
  details: CorosWatchfaceTemplateDetails,
  mode: WatchfacePreviewMode
): CorosWatchfaceTemplateDetails {
  const projected = detailsForPreviewMode(details, mode);
  return {
    ...projected,
    resolutions: projected.resolutions.map((resolution) => {
      const references = new Set(
        Object.values(resolution.config)
          .map((value) => value?.trim().replace(/\\/g, "/").replace(/^\.\//, ""))
          .filter((value): value is string => Boolean(value))
      );
      const preservesDormantAmPmIcons = configDeclaresAmPm(resolution.config);
      return {
        ...resolution,
        spriteFolders: resolution.spriteFolders
          .filter((folder) =>
            references.has(folder.folder.replace(/\\/g, "/"))
          )
          .map((folder) =>
            mode === "aod" ? { ...folder, aod: false } : folder
          ),
        icons: resolution.icons.filter((icon) => {
          const relativePath = icon.path
            .slice(resolution.directory.length + 1)
            .replace(/\\/g, "/");
          return (
            references.has(relativePath) ||
            (
              preservesDormantAmPmIcons &&
              AMPM_ICON_RELATIVE_PATHS.has(relativePath.toLowerCase())
            )
          );
        }),
        // The selected configuration is exposed through `config`; clearing the
        // secondary map prevents generic builders from processing both modes.
        aodConfig: {}
      };
    })
  };
}

function normalizedConfigAsset(value: string | undefined): string {
  return value?.trim().replace(/\\/g, "/").replace(/^\.\//, "") ?? "";
}

function stableFolderSuffix(value: string): string {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36).slice(0, 6);
}

export interface WatchfaceModeComposition {
  assetReplacements: CorosWatchfaceAssetReplacement[];
  configOverrides: CorosWatchfaceConfigOverride[];
  minWatchFaceVersion?: number;
}

/**
 * Retargets a composition built against the virtual AOD `config` map to real
 * AODconfig.txt paths and clones every referenced bitmap into an AOD-owned
 * Studio folder. This is the isolation boundary for shared template assets.
 */
function retargetWatchfaceCompositionToOwnedMode<
  T extends WatchfaceModeComposition
>(
  modeDetails: CorosWatchfaceTemplateDetails,
  composition: T,
  mode: WatchfacePreviewMode
): T {
  const effective = applyConfigOverridesToDetails(
    modeDetails,
    composition.configOverrides
  );
  const pathOverrides: CorosWatchfaceConfigOverride[] = [];
  const replacements: CorosWatchfaceAssetReplacement[] = [];
  const folderNames = new Map<string, string>();

  for (const replacement of composition.assetReplacements) {
    const separator = replacement.path.indexOf("/");
    if (separator < 0) continue;
    const directory = replacement.path.slice(0, separator);
    const relativePath = replacement.path.slice(separator + 1);
    const resolution = effective.resolutions.find(
      (candidate) => candidate.directory === directory
    );
    if (!resolution) continue;
    const slash = relativePath.lastIndexOf("/");
    const sourceFolder = slash >= 0 ? relativePath.slice(0, slash) : "";
    const sourceFile = slash >= 0 ? relativePath.slice(slash + 1) : relativePath;
    const matchedKeys = Object.entries(resolution.config).flatMap(
      ([key, value]) => {
        const normalized = normalizedConfigAsset(value);
        // Empty deletion values are not references to the resolution root.
        // Matching them rewrote hidden positions into bogus asset paths.
        if (!normalized) return [];
        // Electron replaces these root assets with the flattened authored
        // background/preview. Cloning a tinted template bitmap here redirects
        // config.txt away from that replacement and exports a blank backdrop.
        if (mode === "current" &&
            ["background_icon", "watchface_thmb_icon"].includes(key)) return [];
        return (sourceFolder && normalized === sourceFolder) || normalized === relativePath
          ? [{ key, direct: normalized === relativePath }]
          : [];
      }
    );
    if (matchedKeys.length === 0) continue;

    const directOnly = matchedKeys.every(({ direct }) => direct);
    const folderKey = `${directory}/${
      directOnly ? relativePath : sourceFolder || relativePath
    }`;
    let targetFolder = folderNames.get(folderKey);
    if (!targetFolder) {
      const basename = (
        (directOnly ? sourceFile.replace(/\.png$/i, "") : sourceFolder.split("/").at(-1)) ||
        "asset"
      )
        .toLowerCase()
        .replace(/[^a-z0-9_-]/g, "_")
        .slice(0, 42);
      targetFolder = `studio/${mode}_${basename}_${stableFolderSuffix(folderKey)}`;
      folderNames.set(folderKey, targetFolder);
    }
    const targetFile = /^\d{2}\.png$/i.test(sourceFile)
      ? sourceFile.toLowerCase()
      : "00.png";
    replacements.push({
      ...replacement,
      path: `${directory}/${targetFolder}/${targetFile}`,
      create: true,
      allowDimensionOverride: true
    });
    pathOverrides.push({
      path: `${directory}/${mode === "aod" ? "AODconfig" : "config"}.txt`,
      values: Object.fromEntries(
        matchedKeys.map(({ key, direct }) => [
          key,
          (direct ? `${targetFolder}/${targetFile}` : targetFolder).replace(
            /\//g,
            "\\"
          )
        ])
      )
    });
  }

  return {
    ...composition,
    assetReplacements: mergeAssetReplacements(replacements),
    configOverrides: mergeConfigOverrides(
      composition.configOverrides.map((override) => ({
        ...override,
        path: mode === "aod"
          ? override.path.replace(/\/config\.txt$/i, "/AODconfig.txt")
          : override.path
      })),
      pathOverrides
    )
  };
}

export function retargetWatchfaceCompositionToAod<
  T extends WatchfaceModeComposition
>(
  aodDetails: CorosWatchfaceTemplateDetails,
  composition: T
): T {
  return retargetWatchfaceCompositionToOwnedMode(
    aodDetails,
    composition,
    "aod"
  );
}

/**
 * Current assets are also cloned when a separate AOD exists, ensuring a
 * Current edit cannot alter an original sprite still referenced by AOD.
 */
export function retargetWatchfaceCompositionToCurrent<
  T extends WatchfaceModeComposition
>(
  currentDetails: CorosWatchfaceTemplateDetails,
  composition: T
): T {
  return retargetWatchfaceCompositionToOwnedMode(
    currentDetails,
    composition,
    "current"
  );
}

function configAssetLabel(
  configKey: string,
  _scope: WatchfaceConfigAssetScope,
  arcCutRole: WatchfaceArcCutRole | null = null
): string {
  if (configKey === "arc_cut_icon" && arcCutRole === "overlay") {
    return msg("Arc cut overlay");
  }
  const special: Record<string, string> = {
    background_icon: msg("Background image"),
    watchface_thmb_icon: msg("Watch face thumbnail"),
    colon_icon: msg("Time colon"),
    control_colon_icon: msg("Control value colon"),
    control_bluetooth_off_icon: msg("Bluetooth off (control slot)"),
    control_bluetooth_on_icon: msg("Bluetooth on (control slot)"),
    control_no_disturb_on_icon: msg("Do Not Disturb (control slot)"),
    control_no_disturb_off_icon: msg("Do Not Disturb off (control slot)"),
    bluetooth_off_icon: msg("Bluetooth off indicator"),
    bluetooth_on_icon: msg("Bluetooth on indicator"),
    no_disturb_on_icon: msg("Do Not Disturb indicator"),
    no_disturb_off_icon: msg("Do Not Disturb off indicator"),
    touch_lock_icon: msg("Touch lock indicator"),
    airplane_icon: msg("Airplane mode indicator"),
    sleep_mode_icon: msg("Sleep mode indicator"),
    battery_level_percent_icon: msg("Battery % sign"),
    negative_sign_icon: msg("Negative sign"),
    control_negative_sign_icon: msg("Control negative sign"),
    arc_cut_icon: msg("Date separator"),
    time_hour_icon: msg("Analog hour hand"),
    time_minute_icon: msg("Analog minute hand"),
    time_second_icon: msg("Analog second hand"),
    time_center_polygon_icon1: msg("Analog center overlay (hour + minute)"),
    time_center_polygon_icon2: msg("Analog center overlay (topmost)")
  };
  const base = special[configKey] ?? configKey
    .replace(/_icon\d*$/i, "")
    .split("_")
    .filter(Boolean)
    .map((word) => word[0]!.toUpperCase() + word.slice(1))
    .join(" ");
  return base;
}

function pngConfigEntries(
  resolution: CorosWatchfaceResolutionDetails,
  scope: WatchfaceConfigAssetScope
): Array<[string, string]> {
  const config = scope === "aod" ? resolution.aodConfig : resolution.config;
  return Object.entries(config).filter(([, value]) => /\.png$/i.test(value.trim()));
}

/** Every direct PNG reference in config.txt and AODconfig.txt. */
export function listWatchfaceConfigAssets(
  details: CorosWatchfaceTemplateDetails,
  resolutionDirectory?: string,
  virtualControlIcons: ReadonlyArray<WatchfaceComplicationId> = [],
  includeVirtualStandaloneIcons = false
): WatchfaceConfigAssetReference[] {
  const selectedResolution = resolutionDirectory
    ? details.resolutions.find((candidate) => candidate.directory === resolutionDirectory)
    : pickPreviewResolution(details);
  if (!selectedResolution) {
    return [];
  }
  const resolutions = resolutionDirectory
    ? [selectedResolution]
    : [
        selectedResolution,
        ...details.resolutions.filter(
          (candidate) => candidate.directory !== selectedResolution.directory
        )
      ];
  const byId = new Map<string, WatchfaceConfigAssetReference>();
  for (const resolution of resolutions) {
    for (const scope of ["config", "aod"] as const) {
      for (const [configKey, rawPath] of pngConfigEntries(resolution, scope)) {
        const id = watchfaceConfigAssetId(scope, configKey);
        if (byId.has(id)) continue;
        const relativePath = rawPath.replace(/\\/g, "/").replace(/^\.\//, "");
        const archivePath = `${resolution.directory}/${relativePath}`;
        byId.set(id, {
          id,
          scope,
          configKey,
          configPath: `${resolution.directory}/${scope === "aod" ? "AODconfig" : "config"}.txt`,
          label: configAssetLabel(configKey, scope, watchfaceArcCutRole(resolution)),
          relativePath,
          archivePath,
          source: resolution.icons.find((file) => file.path === archivePath) ?? null
        });
      }
    }
  }
  for (const complicationId of virtualControlIcons) {
    if (complicationId === "battery" || complicationId === "barometer") {
      continue;
    }
    const complication = WATCHFACE_COMPLICATIONS.find(
      (candidate) => candidate.id === complicationId
    );
    if (!complication) continue;
    const configKey = `control_${complication.controlPrefix}_icon`;
    const id = watchfaceConfigAssetId("config", configKey);
    if (byId.has(id)) continue;
    const relativePath = configAssetCreatedRelativePath(id);
    byId.set(id, {
      id,
      scope: "config",
      configKey,
      configPath: `${selectedResolution.directory}/config.txt`,
      label: configAssetLabel(configKey, "config"),
      relativePath,
      archivePath: `${selectedResolution.directory}/${relativePath}`,
      source: null
    });
  }
  if (includeVirtualStandaloneIcons) {
    for (const configKey of VIRTUAL_STANDALONE_ICON_KEYS) {
      const id = watchfaceConfigAssetId("config", configKey);
      if (byId.has(id)) continue;
      const relativePath = configAssetCreatedRelativePath(id);
      byId.set(id, {
        id,
        scope: "config",
        configKey,
        configPath: `${selectedResolution.directory}/config.txt`,
        label: configAssetLabel(configKey, "config"),
        relativePath,
        archivePath: `${selectedResolution.directory}/${relativePath}`,
        source: null
      });
    }
  }
  const references = [...byId.values()];
  return references.sort((left, right) =>
    (left.scope === right.scope ? 0 : left.scope === "config" ? -1 : 1) ||
    left.label.localeCompare(right.label)
  );
}

/**
 * The template's copy of a direct PNG on its largest screen. Studio resizes
 * one imported image for every resolution, so editing this copy and importing
 * it again never upscales the hand or icon on the bigger watches.
 */
export function largestWatchfaceConfigAssetSource(
  details: CorosWatchfaceTemplateDetails,
  reference: Pick<WatchfaceConfigAssetReference, "scope" | "configKey">
): CorosWatchfaceSpriteFile | null {
  let largest: { file: CorosWatchfaceSpriteFile; screen: number } | null = null;
  for (const resolution of details.resolutions) {
    const config = reference.scope === "aod" ? resolution.aodConfig : resolution.config;
    const value = config[reference.configKey]?.trim();
    if (!value || !/\.png$/i.test(value)) continue;
    const archivePath =
      `${resolution.directory}/${value.replace(/\\/g, "/").replace(/^\.\//, "")}`;
    const file = resolution.icons.find((candidate) => candidate.path === archivePath);
    const screen = resolution.width * resolution.height;
    if (file && (!largest || screen > largest.screen)) largest = { file, screen };
  }
  return largest?.file ?? null;
}

export interface WatchfaceAnalogPreviewLayer {
  configKey:
    | "time_hour_icon"
    | "time_minute_icon"
    | "time_center_polygon_icon1"
    | "time_second_icon"
    | "time_center_polygon_icon2";
  source: CorosWatchfaceSpriteFile;
  center: { x: number; y: number };
  /** Null means a fixed center overlay; hands rotate clockwise from 12. */
  rotationDegrees: number | null;
}

/** Firmware compositing order of the analog assets, bottom to top. */
export const WATCHFACE_ANALOG_CONFIG_KEYS: ReadonlyArray<
  WatchfaceAnalogPreviewLayer["configKey"]
> = [
  "time_hour_icon",
  "time_minute_icon",
  "time_center_polygon_icon1",
  "time_second_icon",
  "time_center_polygon_icon2"
];

const ANALOG_CENTER_CONFIG_KEYS = new Set(WATCHFACE_ANALOG_CONFIG_KEYS);

/** Direct analog assets share one firmware-controlled center coordinate. */
export function analogCenterLayoutGroupId(
  configKey: string
): "analogCenter" | null {
  return ANALOG_CENTER_CONFIG_KEYS.has(
    configKey as WatchfaceAnalogPreviewLayer["configKey"]
  )
    ? "analogCenter"
    : null;
}

/**
 * Every DIY template declares the analog keys, usually blank. A blank (or
 * unparseable) `time_center_pos` means the firmware default: the screen
 * center. Studio writes that default explicitly when it adds hands.
 */
function defaultAnalogCenterPos(
  resolution: Pick<CorosWatchfaceResolutionDetails, "width" | "height">
): string {
  return `{${Math.round(resolution.width / 2)},${Math.round(resolution.height / 2)}}`;
}

/**
 * Analog PNGs rotate (or sit) around their image center, so a replacement is
 * scaled as a whole canvas. Trimming transparent padding like other direct
 * assets would move the pivot to the middle of the visible hand.
 */
function fitConfigAssetReplacement(
  configKey: string,
  dataUrl: string,
  width: number,
  height: number,
  zoom = 1
): Promise<string> {
  return analogCenterLayoutGroupId(configKey)
    ? fitWholeSpriteToCanvas(dataUrl, width, height, zoom)
    : fitVisibleSpriteToCanvas(dataUrl, width, height, zoom);
}

function directConfigSprite(
  resolution: CorosWatchfaceResolutionDetails,
  configKey: string
): CorosWatchfaceSpriteFile | null {
  const value = resolution.config[configKey]?.trim().replace(/\\/g, "/");
  if (!value) return null;
  const path = `${resolution.directory}/${value.replace(/^\.\//, "")}`;
  return resolution.icons.find((candidate) => candidate.path === path) ?? null;
}

export interface WatchfaceControlStatusPreviewLayer {
  layoutGroupId: WatchfaceControlStatusLayoutGroupId;
  configKey: (typeof CONTROL_STATUS_PREVIEW_DEFINITIONS)[number]["configKey"];
  source: CorosWatchfaceSpriteFile;
  position: { x: number; y: number };
  /** True when the position is relative to the selectable-control origin. */
  controlRelative: boolean;
}

const CONTROL_STATUS_PREVIEW_DEFINITIONS = [
  {
    layoutGroupId: "bluetoothOff",
    label: msg("Bluetooth status (control slot)"),
    configKey: "control_bluetooth_off_icon",
    positionKey: "control_bluetooth_icon_pos",
    controlRelative: true
  },
  {
    layoutGroupId: "bluetoothOff",
    label: msg("Bluetooth status (control slot)"),
    configKey: "control_bluetooth_on_icon",
    positionKey: "control_bluetooth_icon_pos",
    controlRelative: true
  },
  {
    layoutGroupId: "doNotDisturbOn",
    label: msg("Do Not Disturb status (control slot)"),
    configKey: "control_no_disturb_on_icon",
    positionKey: "control_no_disturb_icon_pos",
    controlRelative: true
  },
  {
    layoutGroupId: "doNotDisturbOn",
    label: msg("Do Not Disturb status (control slot)"),
    configKey: "control_no_disturb_off_icon",
    positionKey: "control_no_disturb_icon_pos",
    controlRelative: true
  },
  // Standalone status icons position themselves in absolute screen
  // coordinates; on/off states share one position key, so they share one
  // layout group and move together.
  {
    layoutGroupId: "bluetoothStatus",
    label: msg("Bluetooth indicator"),
    configKey: "bluetooth_off_icon",
    positionKey: "bluetooth_icon_pos",
    controlRelative: false
  },
  {
    layoutGroupId: "bluetoothStatus",
    label: msg("Bluetooth indicator"),
    configKey: "bluetooth_on_icon",
    positionKey: "bluetooth_icon_pos",
    controlRelative: false
  },
  {
    layoutGroupId: "doNotDisturbStatus",
    label: msg("Do Not Disturb indicator"),
    configKey: "no_disturb_on_icon",
    positionKey: "no_disturb_icon_pos",
    controlRelative: false
  },
  {
    layoutGroupId: "doNotDisturbStatus",
    label: msg("Do Not Disturb indicator"),
    configKey: "no_disturb_off_icon",
    positionKey: "no_disturb_icon_pos",
    controlRelative: false
  },
  // The firmware draws the airplane image at the Bluetooth indicator's position
  // while airplane mode is on, and the sleep image at the Do Not Disturb
  // indicator's position while sleep mode is on (PACE Pro 3.2008.0, 0x4cb4c4).
  // Neither has a position key of its own, so each moves with its indicator.
  {
    layoutGroupId: "bluetoothStatus",
    label: msg("Airplane mode indicator"),
    configKey: "airplane_icon",
    positionKey: "bluetooth_icon_pos",
    controlRelative: false
  },
  {
    layoutGroupId: "doNotDisturbStatus",
    label: msg("Sleep mode indicator"),
    configKey: "sleep_mode_icon",
    positionKey: "no_disturb_icon_pos",
    controlRelative: false
  },
  {
    layoutGroupId: "touchLockStatus",
    label: msg("Touch lock indicator"),
    configKey: "touch_lock_icon",
    positionKey: "touch_lock_icon_pos",
    controlRelative: false
  }
] as const;

const VIRTUAL_STANDALONE_STATUS_ICON_KEYS = [
  "bluetooth_off_icon",
  "bluetooth_on_icon",
  "no_disturb_on_icon",
  "no_disturb_off_icon",
  "airplane_icon",
  "sleep_mode_icon"
] as const;

const VIRTUAL_STANDALONE_ICON_KEYS = [
  ...VIRTUAL_STANDALONE_STATUS_ICON_KEYS,
  "negative_sign_icon"
] as const;

/** Whether a config key is a standalone status image Studio can add to a face that lacks it. */
export function isVirtualStandaloneStatusIconKey(configKey: string): boolean {
  return (VIRTUAL_STANDALONE_STATUS_ICON_KEYS as readonly string[]).includes(configKey);
}

export type WatchfaceControlStatusLayoutGroupId =
  (typeof CONTROL_STATUS_PREVIEW_DEFINITIONS)[number]["layoutGroupId"];

export function controlStatusLayoutGroupId(
  configKey: string
): WatchfaceControlStatusLayoutGroupId | null {
  return CONTROL_STATUS_PREVIEW_DEFINITIONS.find(
    (definition) => definition.configKey === configKey
  )?.layoutGroupId ?? null;
}

export function watchfaceControlStatusPosition(
  resolution: CorosWatchfaceResolutionDetails,
  configKey: string
): { position: { x: number; y: number }; controlRelative: boolean } | null {
  const definition = CONTROL_STATUS_PREVIEW_DEFINITIONS.find(
    (candidate) => candidate.configKey === configKey
  );
  if (!definition) return null;
  const configured = parseConfigPos(resolution.config[definition.positionKey]);
  if (!configured) return null;
  if (!definition.controlRelative) {
    return { position: configured, controlRelative: false };
  }
  const originKey = Object.keys(resolution.config).find((key) =>
    /^rect_control\d+_pos$/.test(key)
  );
  const origin = parseConfigPos(
    originKey ? resolution.config[originKey] : undefined
  ) ?? { x: 0, y: 0 };
  return {
    position: { x: origin.x + configured.x, y: origin.y + configured.y },
    controlRelative: true
  };
}

/**
 * Resolves condition-driven status icons. Selectable-control variants use the
 * shared control origin; standalone variants use absolute screen positions.
 * Studio shows every configured state so its assets can be reviewed, while
 * firmware still decides which state appears on the watch.
 */
export function getWatchfaceControlStatusPreviewLayers(
  resolution: CorosWatchfaceResolutionDetails
): WatchfaceControlStatusPreviewLayer[] {
  return CONTROL_STATUS_PREVIEW_DEFINITIONS.flatMap(
    ({ layoutGroupId, configKey, controlRelative }) => {
      const source = directConfigSprite(resolution, configKey);
      const statusPosition = watchfaceControlStatusPosition(
        resolution,
        configKey
      );
      return source && statusPosition
        ? [{
            layoutGroupId,
            configKey,
            source,
            position: statusPosition.position,
            controlRelative
          }]
        : [];
    }
  );
}

/**
 * Recreates the firmware's analog compositing order. The two center overlays
 * are fixed images: icon1 sits above hour/minute, while icon2 also sits above
 * the second hand.
 */
export function getWatchfaceAnalogPreviewLayers(
  resolution: CorosWatchfaceResolutionDetails,
  now: Date,
  created: {
    overrides?: Record<string, CorosWatchfaceConfigAssetOverride>;
    scope?: WatchfaceConfigAssetScope;
    /** Converts master-resolution replacement pixels to this resolution. */
    nativeScale?: number;
  } = {}
): WatchfaceAnalogPreviewLayer[] {
  const center = parseConfigPos(resolution.config.time_center_pos) ?? {
    x: resolution.width / 2,
    y: resolution.height / 2
  };
  const hourRotation =
    ((now.getHours() % 12) + now.getMinutes() / 60 + now.getSeconds() / 3600) * 30;
  const minuteRotation = (now.getMinutes() + now.getSeconds() / 60) * 6;
  const secondRotation = (now.getSeconds() + now.getMilliseconds() / 1000) * 6;
  const plan: Array<[
    WatchfaceAnalogPreviewLayer["configKey"],
    number | null
  ]> = [
    ["time_hour_icon", hourRotation],
    ["time_minute_icon", minuteRotation],
    ["time_center_polygon_icon1", null],
    ["time_second_icon", secondRotation],
    ["time_center_polygon_icon2", null]
  ];
  return plan.flatMap(([configKey, rotationDegrees]) => {
    const source =
      directConfigSprite(resolution, configKey) ??
      createdAnalogSprite(resolution, configKey, created);
    return source ? [{ configKey, source, center, rotationDegrees }] : [];
  });
}

/**
 * Hands Studio added to a template have no source PNG yet: their config value
 * points at the created file, and the replacement defines its native size.
 */
function createdAnalogSprite(
  resolution: CorosWatchfaceResolutionDetails,
  configKey: string,
  {
    overrides,
    scope = "config",
    nativeScale = 1
  }: {
    overrides?: Record<string, CorosWatchfaceConfigAssetOverride>;
    scope?: WatchfaceConfigAssetScope;
    nativeScale?: number;
  }
): (CorosWatchfaceSpriteFile & { created: true }) | null {
  const value = resolution.config[configKey]?.trim().replace(/\\/g, "/");
  const override = overrides?.[watchfaceConfigAssetId(scope, configKey)];
  const replacement = override?.replacement;
  if (!value || !replacement || override.enabled === false) return null;
  const size = configAssetCanvasSize(
    configKey,
    override,
    {
      width: Math.max(1, Math.round(replacement.width * nativeScale)),
      height: Math.max(1, Math.round(replacement.height * nativeScale))
    },
    nativeScale
  );
  return {
    path: `${resolution.directory}/${value.replace(/^\.\//, "")}`,
    width: size.width,
    height: size.height,
    created: true
  };
}

function configAssetFolder(id: string): string {
  const safe = id.toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "");
  let hash = 2166136261;
  for (const character of id) {
    hash ^= character.charCodeAt(0);
    hash = Math.imul(hash, 16777619);
  }
  return `${safe.slice(0, 52)}-${(hash >>> 0).toString(36)}`.slice(0, 64);
}

function configAssetCreatedRelativePath(id: string): string {
  return `studio/${configAssetFolder(id)}/00.png`;
}

const NATIVE_CONFIG_ICON_KEYS = new Set([
  "bluetooth_off_icon",
  "bluetooth_on_icon",
  "control_barometer_icon",
  "control_barometer_down_icon",
  "control_barometer_flat_icon",
  "control_barometer_up_icon",
  "control_bluetooth_off_icon",
  "control_bluetooth_on_icon",
  "control_elevation_icon",
  "control_exercise_icon",
  "control_floor_icon",
  "control_hr_icon",
  "control_kcal_icon",
  "control_no_disturb_off_icon",
  "control_no_disturb_on_icon",
  "control_point_icon",
  "control_step_icon",
  "control_sunrise_icon",
  "control_sunset_icon",
  "control_temperature_icon",
  "no_disturb_off_icon",
  "no_disturb_on_icon",
  "airplane_icon",
  "sleep_mode_icon"
]);

/**
 * The firmware takes an arc-cut image's size from its PNG, so a replacement
 * (a compact progress mask, a new slash) may keep its own pixel size. Unlike
 * the status icons it stays in its own created file and only uses native size
 * when asked, so an ordinary swap still fits the template box.
 */
const ARC_CUT_ICON_KEYS = new Set([
  "arc_cut_icon",
  "arc_cut_on_icon",
  "arc_cut_off_icon"
]);

/** Direct status/control icons whose firmware entries accept a resized PNG. */
export function configAssetSupportsNativeSize(configKey: string): boolean {
  // Analog PNGs have no config box at all: the firmware rotates whatever
  // canvas the file has around time_center_pos.
  return (
    NATIVE_CONFIG_ICON_KEYS.has(configKey) ||
    ARC_CUT_ICON_KEYS.has(configKey) ||
    analogCenterLayoutGroupId(configKey) !== null
  );
}

/** Whether a freshly chosen replacement starts at its own PNG size. */
export function configAssetDefaultsToNativeSize(configKey: string): boolean {
  return NATIVE_CONFIG_ICON_KEYS.has(configKey);
}

/**
 * Bluetooth and Do Not Disturb icons take their size from the PNG, so the
 * template's own image can be resized without importing one: `nativeSize`
 * with no replacement scales the template PNG by `scale`.
 */
export function configAssetCanScaleTemplateImage(configKey: string): boolean {
  return (
    (NATIVE_CONFIG_ICON_KEYS.has(configKey) &&
      controlStatusLayoutGroupId(configKey) !== null) ||
    SLOT_TYPE_ICON_KEY.test(configKey)
  );
}

/** A selectable-slot type's own icon (heart rate's, the barometer's arrows …), which can have a size of its own. */
const SLOT_TYPE_ICON_KEY =
  /^control_(?:hr|step|kcal|floor|elevation|exercise|sunrise|sunset|temperature|barometer|barometer_(?:up|down|flat))_icon$/;

/**
 * A slot type's icon size: its canvas as a multiple of the slot's icon size,
 * set on the icon alone (own size on, with its scale). 1 for any other key or
 * an icon left at the slot's size.
 */
export function slotTypeIconSize(
  configKey: string,
  override: Pick<CorosWatchfaceConfigAssetOverride, "nativeSize" | "scale"> | undefined
): number {
  return SLOT_TYPE_ICON_KEY.test(configKey) && override?.nativeSize
    ? normalizePositiveScale(override.scale)
    : 1;
}

/**
 * Existing direct icons can replace their template canvas. Standalone status
 * icons can also use native sizing when Studio creates their missing config
 * entry and PNG, while virtual selectable-control icons remain slot-sized.
 */
export function configAssetCanUseNativeSize(
  configKey: string,
  hasTemplateSource: boolean
): boolean {
  return (
    configAssetSupportsNativeSize(configKey) &&
    (hasTemplateSource ||
      analogCenterLayoutGroupId(configKey) !== null ||
      VIRTUAL_STANDALONE_STATUS_ICON_KEYS.includes(
        configKey as (typeof VIRTUAL_STANDALONE_STATUS_ICON_KEYS)[number]
      ))
  );
}

function normalizePositiveScale(scale: number | undefined): number {
  const candidate = scale ?? 1;
  return Number.isFinite(candidate) ? Math.max(0.1, candidate) : 1;
}

/**
 * The row a negative elevation is drawn on. The watch puts negative_sign_icon
 * in front of the elevation digits without centring it, so COROS's own minus
 * images are a full digit tall with the bar in the middle (7x26 beside 13x26
 * digits, bar at rows 11-15). A bare bar sat at the top of the number on the
 * watch ("-7", 2026-11-18). Temperature has its own minus keys.
 */
function negativeSignCellHeight(
  resolution: CorosWatchfaceResolutionDetails
): number | null {
  const rect = parseConfigRect(resolution.config.elevation_rect);
  if (rect && rect.y1 > rect.y0) return rect.y1 - rect.y0;
  return findSpriteFolder(resolution, resolution.config.elevation_font)?.files[0]?.height ?? null;
}

/**
 * Resolves a config asset's exported/preview canvas without mutating its
 * position. Imported replacement dimensions are authored in the master
 * resolution; `nativeScale` converts them to the target tree. A resized
 * template image scales `fallback`, which is already that tree's PNG.
 */
export function configAssetCanvasSize(
  configKey: string,
  override: CorosWatchfaceConfigAssetOverride | undefined,
  fallback: { width: number; height: number },
  nativeScale = 1
): { width: number; height: number; native: boolean } {
  if (
    override?.nativeSize &&
    !override.replacement &&
    configAssetCanScaleTemplateImage(configKey)
  ) {
    const scale = normalizePositiveScale(override.scale);
    return {
      width: Math.max(1, Math.round(fallback.width * scale)),
      height: Math.max(1, Math.round(fallback.height * scale)),
      native: true
    };
  }
  if (
    !override?.nativeSize ||
    !override.replacement ||
    !configAssetSupportsNativeSize(configKey)
  ) {
    return { ...fallback, native: false };
  }
  const scale = normalizePositiveScale(override.scale) * nativeScale;
  return {
    width: Math.max(1, Math.round(override.replacement.width * scale)),
    height: Math.max(1, Math.round(override.replacement.height * scale)),
    native: true
  };
}

/**
 * A synthesized selectable has no source PNG to define its firmware canvas.
 * Reuse the template's first positioned control icon so arbitrary imported
 * artwork is fitted to the same predictable slot instead of being interpreted
 * as full-size watch pixels.
 */
export function virtualControlIconCanvasSize(
  resolution: CorosWatchfaceResolutionDetails
): { width: number; height: number } {
  for (const [configKey, rawPath] of Object.entries(resolution.config)) {
    if (
      !/^control_[a-z0-9_]+_icon$/.test(configKey) ||
      !parseConfigPos(resolution.config[`${configKey}_pos`])
    ) {
      continue;
    }
    const path = `${resolution.directory}/${rawPath.replace(/\\/g, "/")}`;
    const source = resolution.icons.find((icon) => icon.path === path);
    if (source) {
      return { width: source.width, height: source.height };
    }
  }
  const rect = firstControlRect(resolution.config);
  const parsed = rect ? parseConfigRect(rect) : null;
  const size = Math.max(
    1,
    parsed
      ? parsed.y1 - parsed.y0
      : Math.round(Math.min(resolution.width, resolution.height) * 0.07)
  );
  return { width: size, height: size };
}

function renderBarometerTrendIcon(
  width: number,
  height: number,
  trend: BarometerTrend,
  color: string
): string {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, width);
  canvas.height = Math.max(1, height);
  const context = canvas.getContext("2d", { colorSpace: "display-p3" });
  if (!context) return canvas.toDataURL("image/png");
  const unit = Math.min(canvas.width, canvas.height);
  const centerX = canvas.width / 2;
  const centerY = canvas.height / 2;
  context.strokeStyle = color;
  context.fillStyle = color;
  context.lineWidth = Math.max(1, unit * 0.055);
  context.lineCap = "round";
  context.lineJoin = "round";

  // Match the supplied glyphs: circular gauge, upper dial, needle, and a
  // small state marker at the bottom.
  context.beginPath();
  context.arc(centerX, centerY, unit * 0.445, 0, Math.PI * 2);
  context.stroke();
  context.beginPath();
  context.arc(centerX, centerY, unit * 0.285, Math.PI, 0);
  context.stroke();

  const needleAngle = trend === "up"
    ? -Math.PI * 0.25
    : trend === "down"
      ? -Math.PI * 0.75
      : 0;
  const needleLength = unit * 0.31;
  context.beginPath();
  context.moveTo(centerX, centerY);
  context.lineTo(
    centerX + Math.cos(needleAngle) * needleLength,
    centerY + Math.sin(needleAngle) * needleLength
  );
  context.stroke();
  context.beginPath();
  context.arc(centerX, centerY, Math.max(1, unit * 0.055), 0, Math.PI * 2);
  context.fill();

  const markerY = canvas.height * 0.735;
  const markerHalf = unit * 0.08;
  context.lineWidth = Math.max(1, unit * 0.06);
  context.beginPath();
  if (trend === "flat") {
    context.moveTo(centerX - markerHalf, markerY);
    context.lineTo(centerX + markerHalf, markerY);
  } else {
    const direction = trend === "up" ? -1 : 1;
    context.moveTo(centerX, markerY + direction * markerHalf);
    context.lineTo(centerX, markerY - direction * markerHalf);
    context.moveTo(centerX, markerY + direction * markerHalf);
    context.lineTo(centerX - markerHalf, markerY);
    context.moveTo(centerX, markerY + direction * markerHalf);
    context.lineTo(centerX + markerHalf, markerY);
  }
  context.stroke();
  return canvas.toDataURL("image/png");
}

function renderBarometerIcon(
  width: number,
  height: number,
  color: string
): string {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, width);
  canvas.height = Math.max(1, height);
  const context = canvas.getContext("2d", { colorSpace: "display-p3" });
  if (!context) return canvas.toDataURL("image/png");
  const unit = Math.min(canvas.width, canvas.height);
  const centerX = canvas.width / 2;
  const centerY = canvas.height * 0.56;
  const radius = unit * 0.31;
  context.strokeStyle = color;
  context.lineWidth = Math.max(2, unit * 0.11);
  context.lineCap = "round";
  context.beginPath();
  context.arc(centerX, centerY, radius, Math.PI * 0.85, Math.PI * 2.15);
  context.stroke();
  context.beginPath();
  context.moveTo(centerX, centerY);
  context.lineTo(centerX + radius * 0.62, centerY - radius * 0.52);
  context.stroke();
  return canvas.toDataURL("image/png");
}

/** The canvas of the colon Studio draws for a selectable time: half a digit wide, a digit tall. */
function controlColonCanvasSize(
  resolution: CorosWatchfaceResolutionDetails
): { width: number; height: number } {
  const digit = controlTemperatureFontFolder(resolution)?.files[0];
  return digit
    ? { width: Math.max(3, Math.round(digit.width * 0.5)), height: digit.height }
    : virtualControlIconCanvasSize(resolution);
}

/** Two round dots, where a digit's colon sits. */
function renderControlColonIcon(width: number, height: number, color: string): string {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, width);
  canvas.height = Math.max(1, height);
  const context = canvas.getContext("2d", { colorSpace: "display-p3" });
  if (!context) return canvas.toDataURL("image/png");
  const radius = Math.max(1, Math.min(canvas.width * 0.3, canvas.height * 0.08));
  context.fillStyle = color;
  for (const at of [0.32, 0.72]) {
    context.beginPath();
    context.arc(canvas.width / 2, canvas.height * at, radius, 0, Math.PI * 2);
    context.fill();
  }
  return canvas.toDataURL("image/png");
}

function controlPointCanvasSize(
  resolution: CorosWatchfaceResolutionDetails
): { width: number; height: number } {
  const colonValue = resolution.config.control_colon_icon
    ?.trim()
    .replace(/\\/g, "/")
    .replace(/^\.\//, "");
  const colon = colonValue
    ? resolution.icons.find(
        (icon) => icon.path === `${resolution.directory}/${colonValue}`
      )
    : undefined;
  if (colon) return { width: colon.width, height: colon.height };
  const font = findSpriteFolder(
    resolution,
    resolution.config.control_barometer_font
  );
  const digit = font?.files[0];
  return digit
    ? { width: Math.max(3, Math.round(digit.width * 0.5)), height: digit.height }
    : virtualControlIconCanvasSize(resolution);
}

function renderControlPointIcon(
  width: number,
  height: number,
  color: string
): string {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, width);
  canvas.height = Math.max(1, height);
  const context = canvas.getContext("2d", { colorSpace: "display-p3" });
  if (!context) return canvas.toDataURL("image/png");
  const radius = Math.max(1, Math.min(canvas.width * 0.24, canvas.height * 0.08));
  context.fillStyle = color;
  context.beginPath();
  context.arc(canvas.width / 2, canvas.height * 0.78, radius, 0, Math.PI * 2);
  context.fill();
  return canvas.toDataURL("image/png");
}

/**
 * The picture Studio draws for a selectable-slot key that names one of its
 * own files (the barometer's icon and trend arrows, its decimal point, the
 * time colon), for showing in the inspector; null for the template's own
 * pictures and keys Studio doesn't draw.
 */
export function studioSlotPictureDataUrl(
  resolution: CorosWatchfaceResolutionDetails,
  key: string,
  color: string
): string | null {
  const relative = resolution.config[key]?.trim().replace(/\\/g, "/").replace(/^\.\//, "");
  if (!relative || resolution.icons.some((icon) => icon.path === `${resolution.directory}/${relative}`)) return null;
  const size = virtualControlIconCanvasSize(resolution);
  const trend = BAROMETER_TRENDS.find((candidate) => barometerTrendIconRelativePath(candidate) === relative);
  if (trend) return renderBarometerTrendIcon(size.width, size.height, trend, color);
  if (relative === BAROMETER_ICON_RELATIVE_PATH) return renderBarometerIcon(size.width, size.height, color);
  if (relative === BAROMETER_POINT_ICON_RELATIVE_PATH) {
    const point = controlPointCanvasSize(resolution);
    return renderControlPointIcon(point.width, point.height, color);
  }
  if (relative === CONTROL_COLON_ICON_RELATIVE_PATH) {
    const colon = controlColonCanvasSize(resolution);
    return renderControlColonIcon(colon.width, colon.height, color);
  }
  const prefix = studioControlIconPrefix(relative);
  return prefix ? renderStudioControlIcon(prefix, size.width, size.height, color) : null;
}

/** Creates assets for exactly the selected parser branch plus its decimal point. */
export function buildBarometerIconReplacements(
  details: CorosWatchfaceTemplateDetails,
  color: string,
  /** The face's picture settings: a slot icon's own size draws Studio's icon bigger or smaller. */
  overrides: Record<string, CorosWatchfaceConfigAssetOverride> = {}
): CorosWatchfaceAssetReplacement[] {
  const sized = (configKey: string, base: { width: number; height: number }) => {
    const factor = slotTypeIconSize(configKey, overrides[watchfaceConfigAssetId("config", configKey)]);
    return { width: Math.max(1, Math.round(base.width * factor)), height: Math.max(1, Math.round(base.height * factor)) };
  };
  const replacements: CorosWatchfaceAssetReplacement[] = [];
  for (const resolution of details.resolutions) {
    const size = virtualControlIconCanvasSize(resolution);
    const iconPath = resolution.config.control_barometer_icon
      ?.trim()
      .replace(/\\/g, "/")
      .replace(/^\.\//, "");
    if (iconPath === BAROMETER_ICON_RELATIVE_PATH) {
      const path = `${resolution.directory}/${iconPath}`;
      if (!resolution.icons.some((icon) => icon.path === path)) {
        replacements.push({
          path,
          dataUrl: renderBarometerIcon(sized("control_barometer_icon", size).width, sized("control_barometer_icon", size).height, color),
          create: true
        });
      }
    }
    for (const trend of BAROMETER_TRENDS) {
      const configKey = `control_barometer_${trend}_icon`;
      const relativePath = resolution.config[configKey]
        ?.trim()
        .replace(/\\/g, "/")
        .replace(/^\.\//, "");
      if (relativePath !== barometerTrendIconRelativePath(trend)) continue;
      const path = `${resolution.directory}/${relativePath}`;
      if (resolution.icons.some((icon) => icon.path === path)) continue;
      replacements.push({
        path,
        dataUrl: renderBarometerTrendIcon(
          sized(configKey, size).width,
          sized(configKey, size).height,
          trend,
          color
        ),
        create: true
      });
    }
    // The default icons Studio gives slot types without a picture.
    for (const [configKey, rawValue] of Object.entries(resolution.config)) {
      if (!/^control_[a-z]+_icon$/.test(configKey)) continue;
      const relative = rawValue.trim().replace(/\\/g, "/").replace(/^\.\//, "");
      const prefix = studioControlIconPrefix(relative);
      const path = `${resolution.directory}/${relative}`;
      if (!prefix || resolution.icons.some((icon) => icon.path === path)) continue;
      const iconCanvas = sized(configKey, size);
      replacements.push({ path, dataUrl: renderStudioControlIcon(prefix, iconCanvas.width, iconCanvas.height, color), create: true, allowDimensionOverride: true });
    }
    const colonPath = resolution.config.control_colon_icon
      ?.trim()
      .replace(/\\/g, "/")
      .replace(/^\.\//, "");
    if (colonPath === CONTROL_COLON_ICON_RELATIVE_PATH) {
      const path = `${resolution.directory}/${colonPath}`;
      if (!resolution.icons.some((icon) => icon.path === path)) {
        const colonSize = controlColonCanvasSize(resolution);
        replacements.push({
          path,
          dataUrl: renderControlColonIcon(colonSize.width, colonSize.height, color),
          create: true
        });
      }
    }
    const pointPath = resolution.config.control_point_icon
      ?.trim()
      .replace(/\\/g, "/")
      .replace(/^\.\//, "");
    if (pointPath === BAROMETER_POINT_ICON_RELATIVE_PATH) {
      const path = `${resolution.directory}/${pointPath}`;
      if (!resolution.icons.some((icon) => icon.path === path)) {
        const pointSize = controlPointCanvasSize(resolution);
        replacements.push({
          path,
          dataUrl: renderControlPointIcon(
            pointSize.width,
            pointSize.height,
            color
          ),
          create: true
        });
      }
    }
  }
  return replacements;
}

function replaceConfigAssetInPlace(configKey: string): boolean {
  return NATIVE_CONFIG_ICON_KEYS.has(configKey);
}

/**
 * Applies per-reference visibility in preview and isolated replacement paths
 * during export. A replacement never mutates another config key that happens
 * to point at the same original PNG.
 */
export function buildWatchfaceConfigAssetOverrides(
  details: CorosWatchfaceTemplateDetails,
  overrides: Record<string, CorosWatchfaceConfigAssetOverride> = {},
  includeReplacementPaths = false
): CorosWatchfaceConfigOverride[] {
  const result: CorosWatchfaceConfigOverride[] = [];
  const batteryOverride = overrides["config:battery_icon"];
  const controlBatteryOverride = overrides["config:control_battery_icon"];
  const hasCustomControlBattery = Boolean(
    controlBatteryOverride?.replacement ||
    Object.keys(controlBatteryOverride?.stateReplacements ?? {}).length > 0
  );
  const baseResolution = pickPreviewResolution(details);
  const baseConfiguredBatteryFolder = baseResolution
    ? baseResolution.config.battery_icon_dir?.replace(/\\/g, "/")
    : undefined;
  const baseBatteryFolder = baseResolution
    ? (baseConfiguredBatteryFolder
        ? baseResolution.spriteFolders.find(
            (folder) =>
              folder.kind === "state" &&
              folder.folder === baseConfiguredBatteryFolder
          )
        : undefined) ??
      baseResolution.spriteFolders.find(
        (folder) =>
          folder.kind === "state" &&
          folder.folder.replace(/^a\//, "") === "cl_battery_icon"
      ) ??
      baseResolution.spriteFolders.find(
        (folder) =>
          folder.kind === "state" &&
          folder.folder.replace(/^a\//, "") === "battery"
      )
    : undefined;
  const baseImportedBattery =
    batteryOverride?.replacement ??
    Object.values(batteryOverride?.stateReplacements ?? {})[0];
  const baseBatteryWidth =
    baseImportedBattery?.width ?? baseBatteryFolder?.files[0]?.width ?? 40;
  const baseBatteryHeight =
    baseImportedBattery?.height ?? baseBatteryFolder?.files[0]?.height ?? 40;
  const baseBatteryPosition = baseResolution
    ? {
        x: Math.max(0, Math.round(baseResolution.width * 0.5 - baseBatteryWidth / 2)),
        y: Math.max(0, Math.round(baseResolution.height * 0.82 - baseBatteryHeight / 2))
      }
    : null;
  for (const resolution of details.resolutions) {
    for (const scope of ["config", "aod"] as const) {
      const values: Record<string, string> = {};
      const scopedConfig = scope === "aod"
        ? resolution.aodConfig
        : resolution.config;
      const entries = pngConfigEntries(resolution, scope);
      if (scope === "config") {
        for (const complication of WATCHFACE_COMPLICATIONS) {
          if (
            complication.id === "battery" ||
            complication.id === "barometer"
          ) {
            continue;
          }
          const configKey = `control_${complication.controlPrefix}_icon`;
          const id = watchfaceConfigAssetId(scope, configKey);
          if (
            overrides[id]?.replacement &&
            !entries.some(([candidate]) => candidate === configKey)
          ) {
            entries.push([configKey, configAssetCreatedRelativePath(id)]);
          }
        }
        for (const configKey of VIRTUAL_STANDALONE_ICON_KEYS) {
          const id = watchfaceConfigAssetId(scope, configKey);
          if (
            overrides[id]?.replacement &&
            !entries.some(([candidate]) => candidate === configKey)
          ) {
            entries.push([configKey, configAssetCreatedRelativePath(id)]);
          }
        }
      }
      // Hands added to a digital template: the keys are declared blank (or
      // not at all), in both config.txt and AODconfig.txt.
      for (const configKey of WATCHFACE_ANALOG_CONFIG_KEYS) {
        const id = watchfaceConfigAssetId(scope, configKey);
        if (
          overrides[id]?.replacement &&
          !entries.some(([candidate]) => candidate === configKey)
        ) {
          entries.push([configKey, configAssetCreatedRelativePath(id)]);
        }
      }
      for (const [configKey] of entries) {
        // The current background is always a composed Studio PNG written back
        // to the template's original path. Artwork visibility is handled while
        // composing that PNG, never by clearing or repointing this config key.
        if (scope === "config" && configKey === "background_icon") continue;
        const id = watchfaceConfigAssetId(scope, configKey);
        const directOverride = overrides[id];
        const currentAnalogOverride =
          scope === "aod" && analogCenterLayoutGroupId(configKey)
            ? overrides[watchfaceConfigAssetId("config", configKey)]
            : undefined;
        // PACE 4 repeats its analog hands/center overlays in AODconfig.txt.
        // Existing projects only recorded the current-face checkbox, so carry
        // a disabled current analog asset into AOD unless AOD has an explicit
        // per-asset override of its own.
        const override =
          directOverride ??
          (currentAnalogOverride?.enabled === false
            ? currentAnalogOverride
            : undefined);
        if (!override) continue;
        // No picture in the template: no key, or one naming a picture Studio
        // draws itself (a default slot icon), which the designer's replaces.
        const scopedValue = scopedConfig[configKey]?.trim().replace(/\\/g, "/").replace(/^\.\//, "");
        const virtual = !scopedValue || (
          studioControlIconPrefix(scopedValue) !== null &&
          !resolution.icons.some((icon) => icon.path === `${resolution.directory}/${scopedValue}`)
        );
        if (override.enabled === false) {
          // A disabled direct asset must not leave a blank declaration behind:
          // COROS can treat key presence itself as feature presence. Delete the
          // whole config line so analog overlays and status assets are truly
          // absent from the exported watch face.
          values[configKey] = COROS_CONFIG_DELETE_VALUE;
        } else if (
          (includeReplacementPaths || virtual) &&
          override.replacement &&
          (virtual || !replaceConfigAssetInPlace(configKey))
        ) {
          values[configKey] = configAssetCreatedRelativePath(id).replace(/\//g, "\\");
          if (virtual && analogCenterLayoutGroupId(configKey)) {
            if (!parseConfigPos(scopedConfig.time_center_pos)) {
              values.time_center_pos = defaultAnalogCenterPos(resolution);
            }
          } else if (virtual) {
            const statusDefinition = CONTROL_STATUS_PREVIEW_DEFINITIONS.find(
              (definition) => definition.configKey === configKey
            );
            const positionKey =
              statusDefinition?.positionKey ??
              (configKey.startsWith("control_")
                ? `${configKey}_pos`
                : undefined);
            if (!positionKey) continue;
            if (!parseConfigPos(scopedConfig[positionKey])) {
              values[positionKey] = statusDefinition?.controlRelative === false
                ? fallbackStandaloneStatusIconPosition(
                    resolution,
                    configKey,
                    override.replacement,
                    baseResolution
                      ? resolution.width / baseResolution.width
                      : 1
                  )
                : fallbackControlIconPosition(
                    scopedConfig,
                    firstControlRect(scopedConfig) ??
                      `{0,0,${Math.max(1, override.replacement.width)},${Math.max(1, override.replacement.height)},hcenter|vcenter}`
                  );
            }
          }
        }
      }
      if (
        hasCustomControlBattery &&
        controlBatteryOverride?.enabled !== false &&
        Object.prototype.hasOwnProperty.call(
          scopedConfig,
          "control_battery_icon_dir"
        )
      ) {
        values.control_battery_icon_dir = "cl_control_battery_icon";
      }
      if (scope === "config") {
        const configuredBatteryFolder =
          resolution.config.battery_icon_dir?.replace(/\\/g, "/");
        const batteryFolder =
          (configuredBatteryFolder
            ? resolution.spriteFolders.find(
                (folder) =>
                  folder.kind === "state" &&
                  folder.folder === configuredBatteryFolder
              )
            : undefined) ??
          resolution.spriteFolders.find(
            (folder) =>
              folder.kind === "state" &&
              folder.folder.replace(/^a\//, "") === "cl_battery_icon"
          ) ??
          resolution.spriteFolders.find(
            (folder) =>
              folder.kind === "state" &&
              folder.folder.replace(/^a\//, "") === "battery"
          );
        const importedBattery =
          batteryOverride?.replacement ??
          Object.values(batteryOverride?.stateReplacements ?? {})[0];
        const controlBatteryFolder =
          resolution.config.control_battery_icon_dir?.replace(/\\/g, "/");
        const existingStudioBattery =
          batteryFolder?.folder.replace(/^a\//, "") === "cl_battery_icon";
        const batteryEnabled = batteryOverride
          ? batteryOverride.enabled !== false
          : existingStudioBattery &&
            parseConfigPos(resolution.config.battery_icon_pos) !== null;
        if (batteryEnabled && (batteryFolder || importedBattery)) {
          // A template's control battery folder belongs to the selectable
          // complication. Imported fixed-battery states must get an isolated
          // folder or the two battery elements overwrite each other.
          const configuredFolderName =
            resolution.config.battery_icon_dir?.replace(/\\/g, "/");
          const sharesControlFolder = Boolean(
            importedBattery &&
            configuredFolderName &&
            controlBatteryFolder &&
            configuredFolderName === controlBatteryFolder
          );
          const folderName =
            (sharesControlFolder ? "cl_battery_icon" : configuredFolderName) ||
            (importedBattery || existingStudioBattery
              ? "cl_battery_icon"
              : batteryFolder?.folder) ||
            "cl_battery_icon";
          if (resolution.config.battery_icon_dir !== folderName) {
            values.battery_icon_dir = folderName.replace(/\//g, "\\");
          }
          if (!parseConfigPos(resolution.config.battery_icon_pos)) {
            const ratio = baseResolution
              ? resolution.width / baseResolution.width
              : 1;
            values.battery_icon_pos = `{${Math.round((baseBatteryPosition?.x ?? 0) * ratio)},${Math.round((baseBatteryPosition?.y ?? 0) * ratio)}}`;
          }
        }
      }
      // `battery_icon_pos` is the bitmap's firmware position. Scaling changes
      // only the PNG dimensions; preserving this value keeps Studio and the
      // watch on the same coordinate instead of shifting the icon up-left.
      if (Object.keys(values).length > 0) {
        result.push({
          path: `${resolution.directory}/${scope === "aod" ? "AODconfig" : "config"}.txt`,
          values
        });
      }
    }
  }
  return result;
}

/**
 * Final archive-boundary safeguard for direct asset visibility. This repeats
 * only deletion sentinels; replaying enabled virtual assets here would restore
 * their pre-layout fallback positions after movement/origin rebasing.
 */
export function buildDisabledWatchfaceConfigAssetOverrides(
  details: CorosWatchfaceTemplateDetails,
  overrides: Record<string, CorosWatchfaceConfigAssetOverride> = {}
): CorosWatchfaceConfigOverride[] {
  return buildWatchfaceConfigAssetOverrides(details, overrides)
    .map(({ path, values }) => ({
      path,
      values: Object.fromEntries(
        Object.entries(values).filter(
          ([, value]) => value === COROS_CONFIG_DELETE_VALUE
        )
      )
    }))
    .filter(({ values }) => Object.keys(values).length > 0);
}

/** Builds native-sized created PNGs for every customized config reference. */
/**
 * The color the export's recolor passes give a template icon: Tint icons
 * paints every icon, then a complication color repaints control-slot icons.
 */
function templateIconTint(
  options: {
    tintIcons?: boolean;
    accentColor?: string;
    layerColors?: Record<string, string>;
  },
  configKey: string,
  file: CorosWatchfaceSpriteFile
): string | null {
  const complicationColor = options.layerColors?.complication;
  if (complicationColor && /^control_[a-z_]+_icon$/.test(configKey)) {
    return complicationColor;
  }
  if (!options.tintIcons || !options.accentColor) return null;
  return isAodSprite(file)
    ? dimHexColor(options.accentColor, AOD_DIM_FACTOR)
    : options.accentColor;
}

export async function buildWatchfaceConfigAssetReplacements(
  details: CorosWatchfaceTemplateDetails,
  overrides: Record<string, CorosWatchfaceConfigAssetOverride> = {},
  options: {
    loadAssets?: WatchfaceAssetLoader;
    layerOpacities?: Record<string, number>;
    effectStyles?: WatchfaceStudioOptions["effectStyles"];
    layerEffects?: WatchfaceStudioOptions["layerEffects"];
    layerStrokes?: WatchfaceStudioOptions["layerStrokes"];
    /**
     * Composed details carrying the value rects Studio synthesizes for added
     * selectables. The preview sizes a virtual control icon's slot from those
     * rects, so the export must too or the label ships at a different size.
     */
    layoutDetails?: CorosWatchfaceTemplateDetails;
    /** Face icon tint, repeated on template icons this pass resizes. */
    tintIcons?: boolean;
    accentColor?: string;
    layerColors?: Record<string, string>;
  } = {}
): Promise<CorosWatchfaceAssetReplacement[]> {
  const replacements: CorosWatchfaceAssetReplacement[] = [];
  const masterWidth = pickPreviewResolution(details)?.width;
  for (const resolution of details.resolutions) {
    const nativeScale = masterWidth ? resolution.width / masterWidth : 1;
    for (const scope of ["config", "aod"] as const) {
      const entries = pngConfigEntries(resolution, scope);
      if (scope === "config") {
        for (const complication of WATCHFACE_COMPLICATIONS) {
          if (
            complication.id === "battery" ||
            complication.id === "barometer"
          ) {
            continue;
          }
          const configKey = `control_${complication.controlPrefix}_icon`;
          const id = watchfaceConfigAssetId(scope, configKey);
          if (
            overrides[id]?.replacement &&
            !entries.some(([candidate]) => candidate === configKey)
          ) {
            entries.push([configKey, configAssetCreatedRelativePath(id)]);
          }
        }
        for (const configKey of VIRTUAL_STANDALONE_ICON_KEYS) {
          const id = watchfaceConfigAssetId(scope, configKey);
          if (
            overrides[id]?.replacement &&
            !entries.some(([candidate]) => candidate === configKey)
          ) {
            entries.push([configKey, configAssetCreatedRelativePath(id)]);
          }
        }
      }
      // Hands added to a digital template: the keys are declared blank (or
      // not at all), in both config.txt and AODconfig.txt.
      for (const configKey of WATCHFACE_ANALOG_CONFIG_KEYS) {
        const id = watchfaceConfigAssetId(scope, configKey);
        if (
          overrides[id]?.replacement &&
          !entries.some(([candidate]) => candidate === configKey)
        ) {
          entries.push([configKey, configAssetCreatedRelativePath(id)]);
        }
      }
      for (const [configKey, rawPath] of entries) {
        const id = watchfaceConfigAssetId(scope, configKey);
        const assetLayerId = `configAsset:${id}`;
        const override = overrides[id];
        const effects = resolveWatchfaceLayerEffects(options, assetLayerId);
        const strokes = resolveWatchfaceLayerStrokes(options, assetLayerId);
        const hasDecorations =
          effects.some((effect) => effect.enabled && effect.opacity > 0) ||
          strokes.some((stroke) => stroke.enabled && stroke.opacity > 0);
        const componentLayerId =
          configKey === "battery_icon"
            ? "batteryIcon"
            : configKey === "control_battery_icon"
              ? "controlBatteryIcon"
              : /^control_[a-z_]+_icon$/.test(configKey) ||
                  configKey === "control_colon_icon"
                ? "complication"
                : configKey === "arc_cut_icon" &&
                    watchfaceArcCutRole(resolution) === "overlay"
                  ? "arcCut"
                  : /^(?:colon_icon|autoalign_time_colon_icon|arc_cut_icon)$/.test(
                      configKey
                    )
                    ? "separators"
                    : undefined;
        const opacity =
          resolveWatchfaceLayerOpacity(
            options,
            assetLayerId
          ) *
          resolveWatchfaceLayerOpacity(options, componentLayerId);
        const relativePath = rawPath.replace(/\\/g, "/").replace(/^\.\//, "");
        const source = resolution.icons.find(
          (file) => file.path === `${resolution.directory}/${relativePath}`
        );
        const templateCanvas = source && !override?.replacement
          ? configAssetCanvasSize(configKey, override, source)
          : null;
        if (
          (!override?.replacement &&
            !templateCanvas?.native &&
            opacity === 1 &&
            !hasDecorations) ||
          override?.enabled === false
        ) {
          continue;
        }
        if (scope === "config" && configKey === "background_icon") continue;
        const virtual = !source && configKey.startsWith("control_");
        const sourceAsset = !override?.replacement && source && options.loadAssets
          ? (await options.loadAssets([source.path]))[0]
          : undefined;
        if (!override?.replacement && !sourceAsset) continue;
        if (!override?.replacement && source && sourceAsset) {
          // This output replaces what the recolor passes wrote to the same
          // path, so a resized icon repeats their tint before resizing.
          const sizedDataUrl = templateCanvas?.native
            ? await resizeAndTintSprite(
                sourceAsset.dataUrl,
                templateCanvas.width,
                templateCanvas.height,
                templateIconTint(options, configKey, source) ?? undefined
              )
            : sourceAsset.dataUrl;
          const dataUrl = hasDecorations
            ? (
                await renderWatchfaceDataUrlDecorations(
                  sizedDataUrl,
                  strokes,
                  effects,
                  nativeScale,
                  opacity,
                  false
                )
              ).dataUrl
            : await applyWatchfaceDataUrlOpacity(sizedDataUrl, opacity);
          replacements.push({
            path: source.path,
            dataUrl,
            ...(templateCanvas?.native ? { allowDimensionOverride: true } : {}),
            ...(hasDecorations || opacity < 1 ? { aodKeepCutoff: true } : {})
          });
          continue;
        }
        const effectiveOverride = virtual
          ? { ...override, nativeSize: false }
          : override;
        // A slot icon with a size of its own grows its canvas; the picture
        // then fills it rather than zooming inside the slot's.
        const iconSize = virtual ? slotTypeIconSize(configKey, override) : 1;
        const slotCanvas = virtual
          ? virtualControlIconCanvasSize(
              options.layoutDetails?.resolutions.find(
                (candidate) => candidate.directory === resolution.directory
              ) ?? resolution
            )
          : null;
        const virtualCanvas = slotCanvas
          ? {
              width: Math.max(1, Math.round(slotCanvas.width * iconSize)),
              height: Math.max(1, Math.round(slotCanvas.height * iconSize))
            }
          : null;
        const replacementHeight = Math.max(
          1,
          Math.round(override!.replacement!.height * nativeScale)
        );
        const signCellHeight = !source && configKey === "negative_sign_icon"
          ? negativeSignCellHeight(
              options.layoutDetails?.resolutions.find(
                (candidate) => candidate.directory === resolution.directory
              ) ?? resolution
            )
          : null;
        const canvasSize = configAssetCanvasSize(
          configKey,
          effectiveOverride,
          {
            width: source?.width ?? virtualCanvas?.width ??
              Math.max(
                1,
                Math.round(override!.replacement!.width * nativeScale)
              ),
            height: source?.height ?? virtualCanvas?.height ??
              Math.max(replacementHeight, signCellHeight ?? 0)
          },
          nativeScale
        );
        const replaceInPlace = Boolean(source) && replaceConfigAssetInPlace(configKey);
        const renderedDataUrl = canvasSize.native
          ? await resizeAndTintSprite(
              override!.replacement!.dataUrl,
              canvasSize.width,
              canvasSize.height
            )
          : await fitConfigAssetReplacement(
              configKey,
              override!.replacement!.dataUrl,
              canvasSize.width,
              canvasSize.height,
              iconSize !== 1 ? 1 : override!.scale ?? 1
            );
        const dataUrl = hasDecorations
          ? (
              await renderWatchfaceDataUrlDecorations(
                renderedDataUrl,
                strokes,
                effects,
                nativeScale,
                opacity,
                false
              )
            ).dataUrl
          : await applyWatchfaceDataUrlOpacity(renderedDataUrl, opacity);
        replacements.push({
          path: replaceInPlace
            ? source!.path
            : `${resolution.directory}/${configAssetCreatedRelativePath(id)}`,
          dataUrl,
          create: !replaceInPlace,
          ...(canvasSize.native ? { allowDimensionOverride: true } : {}),
          ...(hasDecorations || opacity < 1 ? { aodKeepCutoff: true } : {})
        });
      }
    }
    const batteryOverride = overrides["config:battery_icon"];
    if (
      (batteryOverride?.replacement || batteryOverride?.stateReplacements) &&
      batteryOverride.enabled !== false
    ) {
      const batteryFolderName =
        resolution.config.battery_icon_dir?.replace(/\\/g, "/");
      const batteryFolder =
        (batteryFolderName
          ? resolution.spriteFolders.find(
              (folder) => folder.kind === "state" && folder.folder === batteryFolderName
            )
          : undefined) ??
        resolution.spriteFolders.find(
          (folder) =>
            folder.kind === "state" &&
            folder.folder.replace(/^a\//, "") === "cl_battery_icon"
        );
      const configuredControlFolder =
        resolution.config.control_battery_icon_dir?.replace(/\\/g, "/");
      const isolateFixedBattery = Boolean(
        batteryFolderName &&
        configuredControlFolder &&
        batteryFolderName === configuredControlFolder
      );
      const fixedTargetFolder = isolateFixedBattery
        ? "cl_battery_icon"
        : batteryFolder?.folder;
      const fixedBatteryBase = pickPreviewResolution(details);
      const fixedBatteryResolutionScale = fixedBatteryBase
        ? resolution.width / fixedBatteryBase.width
        : 1;
      const fixedBatteryCoversTemplate = batteryStatesCoverTemplate(
        batteryFolder?.files.length ?? 0,
        batteryOverride.stateReplacements,
        Boolean(batteryOverride.replacement)
      );
      for (const [index, sprite] of (batteryFolder?.files ?? []).entries()) {
        const replacement =
          batteryOverride.stateReplacements?.[String(index)] ??
          batteryOverride.replacement;
        if (!replacement) continue;
        const frame = batteryStateFrameSize(
          { width: Math.max(1, sprite.width), height: Math.max(1, sprite.height) },
          replacement,
          fixedBatteryResolutionScale,
          fixedBatteryCoversTemplate,
          batteryScalesFromArtwork(batteryOverride)
        );
        replacements.push({
          path: fixedTargetFolder
            ? `${resolution.directory}/${fixedTargetFolder}/${sprite.path.split("/").at(-1)}`
            : sprite.path,
          dataUrl: await renderScaledSpriteInSlot(
            replacement.dataUrl,
            frame.width,
            frame.height,
            batteryOverride.scale ?? 1
          ),
          ...(isolateFixedBattery ? { create: true } : {}),
          allowDimensionOverride: frame.native || (batteryOverride.scale ?? 1) !== 1
        });
      }
      if (!batteryFolder) {
        const createdFolder = "cl_battery_icon";
        const baseResolution = pickPreviewResolution(details);
        const resolutionScale = baseResolution
          ? resolution.width / baseResolution.width
          : 1;
        const states = Object.entries(batteryOverride.stateReplacements ?? {})
          .filter(([key]) => /^\d+$/.test(key))
          .sort(([left], [right]) => Number(left) - Number(right));
        if (states.length === 0 && batteryOverride.replacement) {
          states.push(["0", batteryOverride.replacement]);
        }
        for (const [state, replacement] of states) {
          replacements.push({
            path: `${resolution.directory}/${createdFolder}/${String(Number(state)).padStart(2, "0")}.png`,
            dataUrl: await renderScaledSpriteInSlot(
              replacement.dataUrl,
              Math.max(1, Math.round(replacement.width * resolutionScale)),
              Math.max(1, Math.round(replacement.height * resolutionScale)),
              batteryOverride.scale ?? 1
            ),
            create: true
          });
        }
      }
    }
    const controlBatteryOverride =
      overrides["config:control_battery_icon"];
    const controlBatteryOpacity = resolveWatchfaceLayerOpacity(
      options,
      "controlBatteryIcon"
    );
    if (
      !controlBatteryOverride?.replacement &&
      Object.keys(controlBatteryOverride?.stateReplacements ?? {}).length === 0 &&
      controlBatteryOpacity < 1 &&
      options.loadAssets
    ) {
      const configuredControlFolder =
        resolution.config.control_battery_icon_dir?.replace(/\\/g, "/");
      const controlBatteryFolder = configuredControlFolder
        ? resolution.spriteFolders.find(
            (folder) =>
              folder.kind === "state" &&
              folder.folder === configuredControlFolder
          )
        : undefined;
      if (controlBatteryFolder) {
        const assets = await options.loadAssets(
          controlBatteryFolder.files.map((file) => file.path)
        );
        for (const asset of assets) {
          replacements.push({
            path: asset.path,
            dataUrl: await applyWatchfaceDataUrlOpacity(
              asset.dataUrl,
              controlBatteryOpacity
            ),
            aodKeepCutoff: true
          });
        }
      }
    }
    if (
      (controlBatteryOverride?.replacement ||
        controlBatteryOverride?.stateReplacements) &&
      controlBatteryOverride.enabled !== false
    ) {
      const configuredControlFolder =
        resolution.config.control_battery_icon_dir?.replace(/\\/g, "/");
      const controlBatteryFolder = configuredControlFolder
        ? resolution.spriteFolders.find(
            (folder) =>
              folder.kind === "state" &&
              folder.folder === configuredControlFolder
          )
        : undefined;
      const baseResolution = pickPreviewResolution(details);
      const resolutionScale = baseResolution
        ? resolution.width / baseResolution.width
        : 1;
      let states = Object.entries(
        controlBatteryOverride.stateReplacements ?? {}
      )
        .filter(([key]) => /^\d+$/.test(key))
        .sort(([left], [right]) => Number(left) - Number(right));
      if (states.length === 0 && controlBatteryOverride.replacement) {
        states = (controlBatteryFolder?.files.length
          ? controlBatteryFolder.files.map((_, index) => String(index))
          : ["0"]
        ).map((state) => [state, controlBatteryOverride.replacement!] as const);
      }
      for (const [state, replacement] of states) {
        const templateState = controlBatteryFolder?.files[Number(state)];
        const slotWidth = Math.max(
          1,
          templateState?.width ??
            Math.round(replacement.width * resolutionScale)
        );
        const slotHeight = Math.max(
          1,
          templateState?.height ??
            Math.round(replacement.height * resolutionScale)
        );
        replacements.push({
          path: `${resolution.directory}/cl_control_battery_icon/${String(Number(state)).padStart(2, "0")}.png`,
          dataUrl: await renderControlBatteryIcon(
            replacement,
            slotWidth,
            slotHeight,
            controlBatteryOverride.scale ?? 1
          ),
          create: true
        });
      }
    }
  }
  return replacements;
}

export type WatchfaceStaticSeparatorId = "colon" | "dateSlash";

export interface WatchfaceStaticSeparatorStyle {
  enabled: boolean;
  x: number;
  y: number;
  size: number;
  color: string;
  /** Optional per-separator font; falls back to the design font. */
  fontFamily?: string;
}

export type WatchfaceStaticSeparators = Record<
  WatchfaceStaticSeparatorId,
  WatchfaceStaticSeparatorStyle
>;

export type WatchfaceArcCutRole = "dateSlash" | "overlay";

/**
 * COROS 4.9.9 compiles `arc_cut_icon` as one generic status image
 * (WF_DT_ARC_CUT, a single position, optional on/off states) drawn above the
 * progress arcs and bars. The compiler has no date-separator key, so faces
 * borrow it two ways: a small slash between month and day (NOMAD, RUBY
 * HORIZON, MULTIDATA) or a mask over a progress ring or bar (PARTICLES'
 * segmented arc, COLOR PALETTE's rounded bar). Only a slash-sized image
 * centered in the date row counts as the slash.
 */
export function watchfaceArcCutRole(
  resolution: CorosWatchfaceResolutionDetails | null | undefined
): WatchfaceArcCutRole | null {
  if (!resolution) {
    return null;
  }
  const config = resolution.config;
  const pos = parseConfigPos(config["arc_cut_icon_pos"]);
  const iconValue =
    config["arc_cut_icon"] || config["arc_cut_on_icon"] || config["arc_cut_off_icon"];
  if (!pos || !iconValue) {
    return null;
  }
  if (resolution.arcCutRole) return resolution.arcCutRole;
  const iconPath = `${resolution.directory}/${iconValue.replace(/\\/g, "/")}`;
  const icon = resolution.icons.find((entry) => entry.path === iconPath);
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const [key, value] of Object.entries(config)) {
    if (!/^[a-z_]+_date_(?:month|day)_rect$/.test(key)) {
      continue;
    }
    const rect = parseConfigRect(value);
    if (rect) {
      x0 = Math.min(x0, rect.x0);
      y0 = Math.min(y0, rect.y0);
      x1 = Math.max(x1, rect.x1);
      y1 = Math.max(y1, rect.y1);
    }
  }
  if (!(x0 <= x1 && y0 <= y1)) {
    return "overlay";
  }
  const rowHeight = y1 - y0;
  const margin = Math.max(4, rowHeight / 2);
  const width = icon?.width ?? 0;
  const height = icon?.height ?? 0;
  const centerX = pos.x + width / 2;
  const centerY = pos.y + height / 2;
  const inDateRow =
    centerX >= x0 - margin &&
    centerX <= x1 + margin &&
    centerY >= y0 - margin &&
    centerY <= y1 + margin;
  // Distant month/day rows can make their union nearly the whole face. A
  // background-sized progress mask must never become a date separator.
  const slashSized = width > 0 && height > 0 &&
    width <= resolution.width * 0.1 && height <= resolution.height * 0.2;
  return inDateRow && slashSized && height <= rowHeight * 2 + margin ? "dateSlash" : "overlay";
}

/**
 * Whether the Studio date slash replaces the face's arc_cut_icon. False only
 * for a progress mask, which must survive the slash being turned on or off.
 */
export function watchfaceArcCutIsDateSlash(
  details: CorosWatchfaceTemplateDetails
): boolean {
  return watchfaceArcCutRole(pickPreviewResolution(details)) !== "overlay";
}

/** Suggested separator centers inferred from the surrounding template fields. */
export function inferStaticSeparators(
  details: CorosWatchfaceTemplateDetails,
  color = "#ffffff"
): WatchfaceStaticSeparators {
  const resolution = pickPreviewResolution(details);
  const fallbackWidth = resolution?.width ?? 800;
  const fallbackHeight = resolution?.height ?? 800;
  const fallback: WatchfaceStaticSeparators = {
    colon: {
      enabled: false,
      x: fallbackWidth / 2,
      y: fallbackHeight * 0.4,
      size: Math.round(fallbackHeight * 0.08),
      color
    },
    dateSlash: {
      enabled: false,
      x: fallbackWidth / 2,
      y: fallbackHeight * 0.3,
      size: Math.round(fallbackHeight * 0.06),
      color
    }
  };
  if (!resolution) {
    return fallback;
  }
  const config = resolution.config;
  const hourPos = parseConfigPos(config["time_hour_low_pos"]);
  const minutePos = parseConfigPos(config["time_minute_high_pos"]);
  const hourSource = findSpriteFolder(resolution, config["time_hour_low_font"]);
  const minuteSource = findSpriteFolder(resolution, config["time_minute_high_font"]);
  const hourFile = hourSource?.files[0];
  const minuteFile = minuteSource?.files[0];
  if (hourPos && minutePos && hourFile && minuteFile) {
    fallback.colon.x = Math.round(
      (hourPos.x + hourFile.width + minutePos.x) / 2
    );
    fallback.colon.y = Math.round(
      (hourPos.y + hourFile.height / 2 + minutePos.y + minuteFile.height / 2) / 2
    );
    fallback.colon.size = Math.max(hourFile.height, minuteFile.height);
  }
  const monthRect = parseConfigRect(config["english_date_month_rect"]);
  const dayRect = parseConfigRect(config["english_date_day_rect"]);
  if (monthRect && dayRect) {
    fallback.dateSlash.x = Math.round((monthRect.x1 + dayRect.x0) / 2);
    fallback.dateSlash.y = Math.round(
      (monthRect.y0 + monthRect.y1 + dayRect.y0 + dayRect.y1) / 4
    );
    fallback.dateSlash.size = Math.max(
      12,
      Math.round(Math.max(monthRect.y1 - monthRect.y0, dayRect.y1 - dayRect.y0))
    );
  }
  return fallback;
}

/** The template colon is opt-in; otherwise a hidden custom colon must stay hidden. */
export function isTemplateTimeColonEnabled(
  separators: WatchfaceStaticSeparators,
  override?: CorosWatchfaceConfigAssetOverride
): boolean {
  return !separators.colon.enabled && override?.enabled === true;
}

/**
 * True when the template's own layout puts the minutes under the hours (the
 * minutes' first digit is not right of the hours' second). On those templates
 * the watch never draws `colon_icon`, though the template lists one and the
 * preview draws it once the time is set in a row: COROS's own previews of them
 * show no colon, and a face on 14001 lost its colon on a real watch. Every
 * official template with this layout and a colon (3006–3010, 14001, 120020,
 * 120021, 120023, 120025, 140001, 140010, 150003, 250601) matches, and no
 * row template does. The Studio colon is baked into the background, so it
 * still shows.
 */
export function watchfaceTemplateStacksTime(
  details: Pick<CorosWatchfaceTemplateDetails, "resolutions">
): boolean {
  return details.resolutions.some((resolution) => {
    const hours = parseConfigPos(resolution.config.time_hour_low_pos);
    const minutes = parseConfigPos(resolution.config.time_minute_high_pos);
    return Boolean(hours && minutes && minutes.x <= hours.x);
  });
}

/** Resolves template separators independently of whether a custom one was toggled. */
export function buildStaticSeparatorOverrides(
  details: CorosWatchfaceTemplateDetails,
  separators: WatchfaceStaticSeparators,
  configAssetOverrides: Record<string, CorosWatchfaceConfigAssetOverride> = {}
): CorosWatchfaceConfigOverride[] {
  return details.resolutions.flatMap((resolution) => {
    const values: Record<string, string> = {};
    if (
      !isTemplateTimeColonEnabled(separators, configAssetOverrides["config:colon_icon"]) &&
      Object.prototype.hasOwnProperty.call(resolution.config, "colon_icon")
    ) {
      values.colon_icon = "";
    }
    // Only a face that borrows arc_cut_icon as its slash loses it; on mask
    // faces the Studio slash (baked into the background) sits alongside it.
    if (
      separators.dateSlash.enabled &&
      Object.prototype.hasOwnProperty.call(resolution.config, "arc_cut_icon") &&
      watchfaceArcCutRole(resolution) !== "overlay"
    ) {
      values.arc_cut_icon = "";
    }
    return Object.keys(values).length > 0
      ? [{ path: `${resolution.directory}/config.txt`, values }]
      : [];
  });
}

/**
 * The AM/PM indicator stays a live sprite (the firmware swaps am/pm by the
 * clock, in 12-hour mode), so unlike the static separators it cannot be baked
 * into the background. Styling instead re-points the template's am/pm config
 * keys at studio-generated sprites.
 */
export interface WatchfaceAmPmStyle {
  enabled: boolean;
  /** Top-left corner in preview-resolution coordinates (`am_pm_icon_pos`). */
  x: number;
  y: number;
  scale: number;
  /** Optional tint; absent preserves the template sprite color. */
  color?: string;
  /** Optional desktop font rasterized into the live AM and PM sprites. */
  fontFamily?: string;
  fontWeight?: number;
  fontStyle?: "normal" | "italic";
  letterSpacing?: number;
  rasterFont?: CorosWatchfaceRasterFont;
}

/** The weight, style and spacing an AM/PM font draws with. */
function amPmTypography(style: WatchfaceAmPmStyle): WatchfaceTypography {
  return { fontWeight: style.fontWeight, fontStyle: style.fontStyle, letterSpacing: style.letterSpacing };
}

/**
 * Converts the master authoring position to a device resolution for preview.
 * Export performs the same conversion while building each config override.
 */
export function scaleAmPmStyleForResolution(
  style: WatchfaceAmPmStyle,
  source: Pick<CorosWatchfaceResolutionDetails, "width" | "height">,
  target: Pick<CorosWatchfaceResolutionDetails, "width" | "height">
): WatchfaceAmPmStyle {
  if (source.width === target.width && source.height === target.height) {
    return style;
  }
  return {
    ...style,
    x: style.x * (target.width / source.width),
    y: style.y * (target.height / source.height)
  };
}

// The main process only accepts created sprites under studio/<name>/NN.png,
// so the AM icon becomes 00.png and the PM icon 01.png of one studio folder.
const AMPM_SPRITE_FILES = { am: "studio/ampm/00.png", pm: "studio/ampm/01.png" };
const AMPM_CONFIG_VALUES = { am: "studio\\ampm\\00.png", pm: "studio\\ampm\\01.png" };

function findAmPmIcons(
  resolution: CorosWatchfaceResolutionDetails,
  compiled = false,
  /** Whether the face can show AM/PM: this tree's keys, or another tree's for the 800px master. */
  declared = configDeclaresAmPm(resolution.config)
): { am: CorosWatchfaceSpriteFile; pm: CorosWatchfaceSpriteFile } | null {
  if (compiled) {
    const files = [...resolution.icons, ...resolution.spriteFolders.flatMap((folder) => folder.files)];
    const find = (key: string) => files.find((file) => file.path === `${resolution.directory}/${resolution.config[key]?.replace(/\\/g, "/")}`);
    const am = find("am_icon"), pm = find("pm_icon");
    return am && pm ? { am, pm } : null;
  }
  const lookup = (name: string) =>
    resolution.icons.find(
      (icon) =>
        icon.path.toLowerCase() ===
        `${resolution.directory}/icon/${name}`.toLowerCase()
    ) ?? null;
  const am = lookup("am.png");
  const pm = lookup("pm.png");
  if (am && pm) return { am, pm };
  // Some templates declare the AM/PM keys but ship no pictures. Studio draws
  // the labels as text there, sized to the minute digits.
  if (!declared) return null;
  const minuteHeight = findSpriteFolder(resolution, resolution.config["time_minute_low_font"])?.files[0]?.height;
  const height = Math.max(12, Math.round((minuteHeight ?? resolution.height * 0.25) * 0.3));
  const generated = (label: string): CorosWatchfaceSpriteFile => ({ path: `${AMPM_GENERATED_PATH}/${resolution.directory}/${label}`, width: Math.round(height * 1.6), height });
  return { am: generated("am"), pm: generated("pm") };
}

/** Marks AM/PM boxes Studio made up for templates without pictures; nothing is loaded from them. */
const AMPM_GENERATED_PATH = "studio-generated-ampm";
const isGeneratedAmPm = (file: CorosWatchfaceSpriteFile) => file.path.startsWith(`${AMPM_GENERATED_PATH}/`);
/** Font for generated AM/PM labels when the design picks neither a font nor a PNG font. */
const AMPM_FALLBACK_FONT = "Arial";

function resolutionSupportsAmPm(
  resolution: CorosWatchfaceResolutionDetails
): boolean {
  return (
    configDeclaresAmPm(resolution.config) && findAmPmIcons(resolution) !== null
  );
}

export interface WatchfaceAmPmCapability {
  /** The preview resolution's AM icon, for bounds and preview sizing. */
  icon: CorosWatchfaceSpriteFile;
  /** Whether the template ships with the indicator already wired up. */
  active: boolean;
  defaultPos: { x: number; y: number };
}

/** Whether the template can show an AM/PM indicator, and where to start it. */
export function getAmPmCapability(
  details: CorosWatchfaceTemplateDetails
): WatchfaceAmPmCapability | null {
  const resolution = pickPreviewResolution(details);
  // The 800px master tree may leave out keys that the watch trees declare
  // (Nixie Circuit's template 2609181 has AM/PM only at 416px).
  const declared = details.resolutions.some((tree) => configDeclaresAmPm(tree.config));
  const icons = resolution && declared ? findAmPmIcons(resolution, false, true) : null;
  if (!resolution || !icons) {
    return null;
  }
  let defaultPos = parseConfigPos(resolution.config["am_pm_icon_pos"]);
  if (!defaultPos) {
    // A watch tree that places AM/PM (Studio's own export of a face whose master leaves it out).
    const placed = details.resolutions.find((tree) => tree !== resolution && parseConfigPos(tree.config["am_pm_icon_pos"]));
    const pos = placed && parseConfigPos(placed.config["am_pm_icon_pos"]);
    if (placed && pos && placed.width > 0) {
      const scale = resolution.width / placed.width;
      defaultPos = { x: Math.round(pos.x * scale), y: Math.round(pos.y * scale) };
    }
  }
  if (!defaultPos) {
    const minutePos = parseConfigPos(resolution.config["time_minute_low_pos"]);
    const minuteFile = findSpriteFolder(
      resolution,
      resolution.config["time_minute_low_font"]
    )?.files[0];
    defaultPos =
      minutePos && minuteFile
        ? {
            x: minutePos.x + minuteFile.width + 12,
            y: Math.round(
              minutePos.y + minuteFile.height / 2 - icons.am.height / 2
            )
          }
        : {
            x: Math.round(resolution.width * 0.6),
            y: Math.round(resolution.height * 0.45)
          };
  }
  return {
    icon: icons.am,
    // Studio writes AM/PM only into trees that declare it, so its own export of a face whose master
    // leaves the keys out (Nixie) has AM/PM on in a watch tree only. A master that declares them blank
    // keeps them dormant, as before.
    active: (resolution.config["am_icon"] ?? "") !== "" ||
      (!configDeclaresAmPm(resolution.config) &&
        details.resolutions.some((tree) => (tree.config["am_icon"] ?? "").trim() !== "")),
    defaultPos
  };
}

/** Points the firmware's AM/PM keys at the studio sprites, or clears them. */
export function buildAmPmOverrides(
  details: CorosWatchfaceTemplateDetails,
  style: WatchfaceAmPmStyle
): CorosWatchfaceConfigOverride[] {
  const base = pickPreviewResolution(details);
  if (!base) {
    return [];
  }
  return details.resolutions.flatMap((resolution) => {
    if (!style.enabled) {
      // Disabling must also clear stale references in resolutions whose AM/PM
      // PNGs are missing. Only enabling the indicator requires usable sprites.
      return AMPM_CONFIG_KEYS.some((key) => Boolean(resolution.config[key]))
        ? [
            {
              path: `${resolution.directory}/config.txt`,
              values: { am_icon: "", pm_icon: "", am_pm_icon_pos: "" }
            }
          ]
        : [];
    }
    if (!resolutionSupportsAmPm(resolution)) {
      return [];
    }
    const scale = resolution.width / base.width;
    return [
      {
        path: `${resolution.directory}/config.txt`,
        values: {
          am_icon: AMPM_CONFIG_VALUES.am,
          pm_icon: AMPM_CONFIG_VALUES.pm,
          am_pm_icon_pos: `{${Math.round(style.x * scale)},${Math.round(style.y * scale)}}`
        }
      }
    ];
  });
}

/** Generates the resized and tinted AM/PM sprites as new studio entries. */
export async function buildAmPmSpriteReplacements(
  details: CorosWatchfaceTemplateDetails,
  style: WatchfaceAmPmStyle,
  loadAssets: WatchfaceAssetLoader
): Promise<CorosWatchfaceAssetReplacement[]> {
  if (!style.enabled) {
    return [];
  }
  const normalizedScale = Math.max(0.5, Math.min(2, style.scale));
  const jobs: {
    source: CorosWatchfaceSpriteFile;
    path: string;
    label: "AM" | "PM";
  }[] = [];
  for (const resolution of details.resolutions) {
    if (!resolutionSupportsAmPm(resolution)) {
      continue;
    }
    const icons = findAmPmIcons(resolution)!;
    jobs.push(
      {
        source: icons.am,
        path: `${resolution.directory}/${AMPM_SPRITE_FILES.am}`,
        label: "AM"
      },
      {
        source: icons.pm,
        path: `${resolution.directory}/${AMPM_SPRITE_FILES.pm}`,
        label: "PM"
      }
    );
  }
  const assets = style.fontFamily
    ? []
    : await loadAssets([...new Set(jobs.filter(job => !isGeneratedAmPm(job.source) && !rasterFontSupportsText(style.rasterFont, job.label)).map(job => job.source.path))]);
  const assetsByPath = new Map(assets.map((asset) => [asset.path, asset]));
  const replacements: CorosWatchfaceAssetReplacement[] = [];
  for (const job of jobs) {
    const width = Math.max(1, Math.round(job.source.width * normalizedScale));
    const height = Math.max(1, Math.round(job.source.height * normalizedScale));
    replacements.push({
      path: job.path,
      dataUrl: style.rasterFont && !style.fontFamily && rasterFontSupportsText(style.rasterFont, job.label)
        ? await renderRasterFontSprite(job.label, width, height, tintedForComponent(style.rasterFont, style.color), style.color ?? "#ffffff")
        : style.fontFamily || isGeneratedAmPm(job.source)
          ? renderDigitSprite(
            job.label,
            width,
            height,
            style.fontFamily || AMPM_FALLBACK_FONT,
            style.color ?? "#ffffff",
            amPmTypography(style)
          )
          : await resizeAndTintSprite(
            assetsByPath.get(job.source.path)?.dataUrl ?? "",
            width,
            height,
            style.color
          ),
      create: true
    });
  }
  return replacements;
}

/** Removes separators and duplicate mappings from a PNG-atlas glyph label. */
export function normalizeRasterFontGlyphs(value: string): string {
  const seen = new Set<string>();
  const glyphs: string[] = [];
  for (const glyph of value.toUpperCase()) {
    if (/\s/.test(glyph) || seen.has(glyph)) {
      continue;
    }
    seen.add(glyph);
    glyphs.push(glyph);
  }
  return glyphs.join("");
}

/** Returns whether a PNG font atlas contains every character in `text`. */
export function rasterFontSupportsText(
  rasterFont: CorosWatchfaceRasterFont | undefined,
  text: string
): boolean {
  if (!rasterFont) {
    return false;
  }
  const normalizedText = text.toUpperCase();
  if (rasterFont.sprites?.[normalizedText] || rasterFont.labels?.[normalizedText]) {
    return true;
  }
  if (!rasterFont.dataUrl) return false;
  const glyphs = new Set(normalizeRasterFontGlyphs(rasterFont.glyphs));
  return [...normalizedText].every((glyph) => glyphs.has(glyph));
}

/** A desktop family takes priority; otherwise use the atlas when it has the text. */
export function shouldRenderWatchfaceText(
  text: string,
  fontFamily: string,
  typography: WatchfaceTypography = {}
): boolean {
  return Boolean(fontFamily) || rasterFontSupportsText(typography.rasterFont, text);
}

/**
 * Renders text from a user-provided PNG atlas. The atlas is deliberately
 * preserved as a single data URL in the project so a design remains portable
 * even when its original desktop font is not installed elsewhere.
 */
export async function renderRasterFontSprite(
  text: string,
  width: number,
  height: number,
  rasterFont: CorosWatchfaceRasterFont,
  color: string,
  typography: WatchfaceTypography = {}
): Promise<string> {
  if (/^\d$/.test(text) || rasterFont.glyphLayout) {
    const aligned = await renderAlignedRasterGlyph(text, width, height, rasterFont, color);
    if (aligned) return aligned;
  }
  const glyphs = normalizeRasterFontGlyphs(rasterFont.glyphs);
  const characters = [...text.toUpperCase()];
  if (!rasterFontSupportsText(rasterFont, text) || characters.length === 0) {
    throw new Error("The uploaded PNG font does not include every requested glyph.");
  }
  const directSprite =
    rasterFont.sprites?.[text.toUpperCase()] ??
    rasterFont.labels?.[text.toUpperCase()];
  if (directSprite) {
    // A font folder contains individual glyph artwork. Fit those glyphs by
    // height, rather than independently constraining each one by width: a wide
    // "5" must not become shorter than a narrow "1" in the same font.
    return renderRasterImageSprite(
      directSprite,
      width,
      height,
      color,
      rasterFont.tint,
      characters.length === 1
    );
  }
  const directGlyphSprites = characters.map(
    (character) => rasterFont.sprites?.[character]
  );
  if (directGlyphSprites.every((sprite): sprite is string => Boolean(sprite))) {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) {
      throw new Error("Sprite rendering is unavailable in this window.");
    }
    const tracking = Math.max(-0.35, Math.min(0.25, typography.letterSpacing ?? 0));
    const gap = height * tracking;
    const glyphWidth = Math.max(
      1,
      Math.round((width - gap * Math.max(0, characters.length - 1)) / characters.length)
    );
    let x = Math.round((width - (glyphWidth * characters.length + gap * Math.max(0, characters.length - 1))) / 2);
    for (const sprite of directGlyphSprites) {
      const image = await loadStudioImage(
        await renderRasterImageSprite(sprite, glyphWidth, height, color, rasterFont.tint)
      );
      context.drawImage(image, x, 0, glyphWidth, height);
      x += Math.round(glyphWidth + gap);
    }
    return canvas.toDataURL("image/png");
  }
  if (!rasterFont.dataUrl) {
    throw new Error("The PNG font does not include an atlas for this glyph.");
  }
  const atlas = await loadStudioImage(rasterFont.dataUrl);
  const columns = Math.max(1, Math.min(glyphs.length, Math.round(rasterFont.columns)));
  const rows = Math.ceil(glyphs.length / columns);
  const cellWidth = atlas.naturalWidth / columns;
  const cellHeight = atlas.naturalHeight / rows;
  if (cellWidth <= 0 || cellHeight <= 0) {
    throw new Error("The uploaded PNG font atlas has no drawable cells.");
  }

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) {
    throw new Error("Sprite rendering is unavailable in this window.");
  }
  context.imageSmoothingEnabled = false;
  const aspect = cellWidth / cellHeight;
  const tracking = Math.max(-0.35, Math.min(0.25, typography.letterSpacing ?? 0));
  const occupiedAspect = Math.max(
    0.1,
    characters.length * aspect + Math.max(0, characters.length - 1) * tracking
  );
  const heightByWidth =
    (width * 0.94) / occupiedAspect;
  const glyphHeight = Math.max(1, Math.min(height * 0.94, heightByWidth));
  const glyphWidth = glyphHeight * aspect;
  const gap = glyphHeight * tracking;
  const totalWidth = glyphWidth * characters.length + gap * Math.max(0, characters.length - 1);
  let x = (width - totalWidth) / 2;
  const y = (height - glyphHeight) / 2;

  for (const character of characters) {
    const index = glyphs.indexOf(character);
    const sourceX = (index % columns) * cellWidth;
    const sourceY = Math.floor(index / columns) * cellHeight;
    context.drawImage(
      atlas,
      sourceX,
      sourceY,
      cellWidth,
      cellHeight,
      x,
      y,
      glyphWidth,
      glyphHeight
    );
    x += glyphWidth + gap;
  }
  if (rasterFont.tint) {
    context.globalCompositeOperation = "source-in";
    context.fillStyle = color;
    context.fillRect(0, 0, width, height);
  }
  return canvas.toDataURL("image/png");
}

/** Fits one pre-rasterized label sprite inside a watchface sprite slot. */
async function renderRasterImageSprite(
  dataUrl: string,
  width: number,
  height: number,
  color: string,
  tint: boolean,
  fitByHeight = false
): Promise<string> {
  const image = await loadStudioImage(dataUrl);
  if (
    !tint &&
    image.naturalWidth === Math.round(width) &&
    image.naturalHeight === Math.round(height)
  ) {
    return dataUrl;
  }
  const source = document.createElement("canvas");
  source.width = image.naturalWidth;
  source.height = image.naturalHeight;
  const sourceContext = source.getContext("2d", { willReadFrequently: true });
  if (!sourceContext) {
    throw new Error("Sprite rendering is unavailable in this window.");
  }
  sourceContext.drawImage(image, 0, 0);
  const pixels = sourceContext.getImageData(0, 0, source.width, source.height).data;
  let left = source.width;
  let top = source.height;
  let right = -1;
  let bottom = -1;
  for (let y = 0; y < source.height; y += 1) {
    for (let x = 0; x < source.width; x += 1) {
      if (pixels[(y * source.width + x) * 4 + 3]! < 8) continue;
      left = Math.min(left, x);
      top = Math.min(top, y);
      right = Math.max(right, x);
      bottom = Math.max(bottom, y);
    }
  }
  const sourceX = right >= left ? left : 0;
  const sourceY = bottom >= top ? top : 0;
  const sourceWidth = right >= left ? right - left + 1 : source.width;
  const sourceHeight = bottom >= top ? bottom - top + 1 : source.height;
  const heightScale = (height * 0.98) / sourceHeight;
  // A height-fitted direct PNG may be wider than the starter template's
  // digit cell. Time components normally expand that cell from the imported
  // glyph aspect ratio, but this width constraint remains the final guard
  // against clipping for every other caller and for unusually padded PNGs.
  const scale = fitByHeight
    ? Math.min(heightScale, (width * 0.98) / sourceWidth)
    : Math.min((width * 0.98) / sourceWidth, heightScale);
  const drawWidth = Math.max(1, sourceWidth * scale);
  const drawHeight = Math.max(1, sourceHeight * scale);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) {
    throw new Error("Sprite rendering is unavailable in this window.");
  }
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = "high";
  drawSpritePreservingCore(
    context,
    image,
    sourceX,
    sourceY,
    sourceWidth,
    sourceHeight,
    (width - drawWidth) / 2,
    (height - drawHeight) / 2,
    drawWidth,
    drawHeight
  );
  if (tint) {
    context.globalCompositeOperation = "source-in";
    context.fillStyle = color;
    context.fillRect(0, 0, width, height);
  }
  return canvas.toDataURL("image/png");
}

/**
 * Renders either a host-installed font or a project-local PNG font atlas.
 */
export async function renderWatchfaceTextSprite(
  text: string,
  width: number,
  height: number,
  fontFamily: string,
  color: string,
  typography: WatchfaceTypography = {},
  /** Desktop fonts only; PNG fonts always fill the canvas height. */
  exactFontSize?: number,
  /**
   * PNG fonts on a watch smaller than the master: the master's cell for this glyph. The glyph is drawn there and
   * scaled down, so it keeps the place the master gives it. Drawn afresh in the smaller cell, a set of 86 px digit
   * PNGs copied whole on the master was fitted to a baseline instead, and sat about 10 px low on a 416 px watch.
   */
  masterCell?: { width: number; height: number }
): Promise<string> {
  if (!fontFamily && typography.rasterFont && rasterFontSupportsText(typography.rasterFont, text)) {
    if (masterCell && (masterCell.width !== width || masterCell.height !== height)) {
      return resizeAndTintSprite(
        await renderRasterFontSprite(text, masterCell.width, masterCell.height, typography.rasterFont, color, typography),
        width, height);
    }
    return renderRasterFontSprite(text, width, height, typography.rasterFont, color, typography);
  }
  return renderDigitSprite(text, width, height, fontFamily, color, typography, exactFontSize);
}

/**
 * Renders text at its natural width while retaining the requested native
 * height. This is used by weekday labels so a wide font is never condensed
 * merely to fit the template's original rectangle.
 */
export async function renderNativeWatchfaceTextSprite(
  text: string,
  height: number,
  fontFamily: string,
  color: string,
  typography: WatchfaceTypography = {}
): Promise<string> {
  const targetHeight = Math.max(1, Math.round(height));
  if (
    !fontFamily &&
    typography.rasterFont &&
    rasterFontSupportsText(typography.rasterFont, text)
  ) {
    return renderNativeRasterFontSprite(
      text,
      targetHeight,
      typography.rasterFont,
      color,
      typography
    );
  }

  const measureCanvas = document.createElement("canvas");
  const measureContext = measureCanvas.getContext("2d");
  if (!measureContext) {
    throw new Error("Sprite rendering is unavailable in this window.");
  }
  const fontWeight = normalizeFontWeight(typography.fontWeight);
  const fontStyle = typography.fontStyle === "italic" ? "italic" : "normal";
  const fontSize = Math.max(5, Math.floor(targetHeight * 0.92));
  const letterSpacing = Math.max(
    -0.35,
    Math.min(0.25, typography.letterSpacing ?? 0)
  );
  const face = { family: fontFamily, size: fontSize, weight: fontWeight, style: fontStyle };
  setWatchfaceCanvasFont(
    measureContext,
    face,
    `${fontStyle} ${fontWeight} ${fontSize}px ${quoteFontFamily(fontFamily)}`
  );
  setCanvasLetterSpacing(measureContext, fontSize * letterSpacing);
  const metrics = measureWatchfaceText(measureContext, text);
  if (/^\d$/.test(text)) {
    setCanvasLetterSpacing(measureContext, 0);
    const family = [..."0123456789"].map((digit) => measureWatchfaceText(measureContext, digit));
    const cellWidth = Math.ceil(Math.max(...family.map((metric) => textInkMetrics(metric).width)) / 0.96) + 2;
    return renderDigitSprite(text, cellWidth, targetHeight, fontFamily, color, { ...typography, letterSpacing: 0 });
  }
  const padding = Math.max(1, Math.ceil(targetHeight * 0.03));
  const ink = textInkMetrics(metrics);
  const width = Math.max(1, Math.ceil(ink.width + padding * 2));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = targetHeight;
  const context = canvas.getContext("2d");
  if (!context) {
    throw new Error("Sprite rendering is unavailable in this window.");
  }
  setWatchfaceCanvasFont(
    context,
    face,
    `${fontStyle} ${fontWeight} ${fontSize}px ${quoteFontFamily(fontFamily)}`
  );
  setCanvasLetterSpacing(context, fontSize * letterSpacing);
  context.textBaseline = "alphabetic";
  context.fillStyle = color;
  const glyphHeight =
    metrics.actualBoundingBoxAscent + metrics.actualBoundingBoxDescent;
  fillWatchfaceText(
    context,
    text,
    (width - ink.width) / 2 + ink.left,
    (targetHeight - glyphHeight) / 2 + metrics.actualBoundingBoxAscent
  );
  return canvas.toDataURL("image/png");
}

async function renderNativeRasterFontSprite(
  text: string,
  height: number,
  rasterFont: CorosWatchfaceRasterFont,
  color: string,
  typography: WatchfaceTypography
): Promise<string> {
  if (/^\d$/.test(text) || rasterFont.glyphLayout) {
    const aligned = await renderAlignedRasterGlyph(text, undefined, height, rasterFont, color);
    if (aligned) return aligned;
  }
  const normalizedText = text.toUpperCase();
  const directSprite =
    rasterFont.sprites?.[normalizedText] ??
    rasterFont.labels?.[normalizedText];
  if (directSprite) {
    return renderNativeRasterImageSprite(
      directSprite,
      height,
      color,
      rasterFont.tint,
      typography.letterSpacing,
      normalizedText.length
    );
  }

  const characters = [...normalizedText];
  const directGlyphSprites = characters.map(
    (character) => rasterFont.sprites?.[character]
  );
  if (
    directGlyphSprites.length > 0 &&
    directGlyphSprites.every((sprite): sprite is string => Boolean(sprite))
  ) {
    const glyphs = await Promise.all(
      directGlyphSprites.map((sprite) =>
        renderNativeRasterImageSprite(sprite, height, color, rasterFont.tint)
      )
    );
    const images = await Promise.all(
      glyphs.map((dataUrl) => loadStudioImage(dataUrl))
    );
    const tracking = Math.max(
      -0.35,
      Math.min(0.25, typography.letterSpacing ?? 0)
    );
    const gap = Math.round(height * tracking);
    const width = Math.max(
      1,
      images.reduce((total, image) => total + image.naturalWidth, 0) +
        gap * Math.max(0, images.length - 1)
    );
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) {
      throw new Error("Sprite rendering is unavailable in this window.");
    }
    let x = 0;
    for (const image of images) {
      context.drawImage(image, x, 0);
      x += image.naturalWidth + gap;
    }
    return canvas.toDataURL("image/png");
  }

  if (!rasterFont.dataUrl) {
    throw new Error("The PNG font does not include an atlas for this label.");
  }
  const atlas = await loadStudioImage(rasterFont.dataUrl);
  const glyphs = normalizeRasterFontGlyphs(rasterFont.glyphs);
  const columns = Math.max(1, Math.min(glyphs.length, Math.round(rasterFont.columns)));
  const rows = Math.ceil(glyphs.length / columns);
  const cellWidth = atlas.naturalWidth / columns;
  const cellHeight = atlas.naturalHeight / rows;
  const glyphHeight = Math.max(1, Math.round(height * 0.94));
  const glyphWidth = Math.max(1, glyphHeight * (cellWidth / cellHeight));
  const tracking = Math.max(
    -0.35,
    Math.min(0.25, typography.letterSpacing ?? 0)
  );
  const gap = glyphHeight * tracking;
  const width = Math.max(
    1,
    Math.ceil(
      glyphWidth * characters.length +
        gap * Math.max(0, characters.length - 1)
    )
  );
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) {
    throw new Error("Sprite rendering is unavailable in this window.");
  }
  context.imageSmoothingEnabled = false;
  let x = 0;
  const y = (height - glyphHeight) / 2;
  for (const character of characters) {
    const index = glyphs.indexOf(character);
    if (index < 0) {
      throw new Error("The PNG font does not include every weekday glyph.");
    }
    context.drawImage(
      atlas,
      (index % columns) * cellWidth,
      Math.floor(index / columns) * cellHeight,
      cellWidth,
      cellHeight,
      x,
      y,
      glyphWidth,
      glyphHeight
    );
    x += glyphWidth + gap;
  }
  if (rasterFont.tint) {
    context.globalCompositeOperation = "source-in";
    context.fillStyle = color;
    context.fillRect(0, 0, width, height);
  }
  return canvas.toDataURL("image/png");
}

export async function renderNativeRasterImageSprite(
  dataUrl: string,
  height: number,
  color?: string,
  tint = false,
  letterSpacing = 0,
  expectedGlyphCount = 0
): Promise<string> {
  const image = await loadStudioImage(dataUrl);
  const source = document.createElement("canvas");
  source.width = image.naturalWidth;
  source.height = image.naturalHeight;
  const sourceContext = source.getContext("2d", { willReadFrequently: true });
  if (!sourceContext) {
    throw new Error("Sprite rendering is unavailable in this window.");
  }
  sourceContext.drawImage(image, 0, 0);
  const pixels = sourceContext.getImageData(
    0,
    0,
    source.width,
    source.height
  ).data;
  let left = source.width;
  let top = source.height;
  let right = -1;
  let bottom = -1;
  for (let y = 0; y < source.height; y += 1) {
    for (let x = 0; x < source.width; x += 1) {
      if (pixels[(y * source.width + x) * 4 + 3]! < 8) continue;
      left = Math.min(left, x);
      top = Math.min(top, y);
      right = Math.max(right, x);
      bottom = Math.max(bottom, y);
    }
  }
  const sourceX = right >= left ? left : 0;
  const sourceY = bottom >= top ? top : 0;
  const sourceWidth = right >= left ? right - left + 1 : source.width;
  const sourceHeight = bottom >= top ? bottom - top + 1 : source.height;
  const padding = Math.max(1, Math.ceil(height * 0.03));
  const drawHeight = Math.max(1, height - padding * 2);
  const scale = drawHeight / sourceHeight;
  const occupiedColumns = Array.from({ length: sourceWidth }, (_, offset) => {
    const x = sourceX + offset;
    for (let y = sourceY; y < sourceY + sourceHeight; y += 1) {
      if (pixels[(y * source.width + x) * 4 + 3]! >= 8) return true;
    }
    return false;
  });
  const glyphRuns: Array<{ x: number; width: number }> = [];
  for (let offset = 0; offset < occupiedColumns.length; offset += 1) {
    if (!occupiedColumns[offset]) continue;
    const start = offset;
    while (
      offset + 1 < occupiedColumns.length &&
      occupiedColumns[offset + 1]
    ) {
      offset += 1;
    }
    glyphRuns.push({
      x: sourceX + start,
      width: offset - start + 1
    });
  }
  const tracking = Math.max(-0.35, Math.min(0.25, letterSpacing));
  const tracksSeparateGlyphs =
    expectedGlyphCount > 1 &&
    glyphRuns.length === expectedGlyphCount &&
    Math.abs(tracking) >= 0.001;
  const scaledGlyphWidths = glyphRuns.map((run) => run.width * scale);
  const trackedGaps = glyphRuns.slice(0, -1).map((run, index) => {
    const next = glyphRuns[index + 1]!;
    const originalGap = (next.x - (run.x + run.width)) * scale;
    const minimumGap = -Math.min(
      scaledGlyphWidths[index]!,
      scaledGlyphWidths[index + 1]!
    ) * 0.7;
    return Math.max(minimumGap, originalGap + drawHeight * tracking);
  });
  const drawWidth = Math.max(
    1,
    Math.round(
      tracksSeparateGlyphs
        ? scaledGlyphWidths.reduce((total, width) => total + width, 0) +
            trackedGaps.reduce((total, gap) => total + gap, 0)
        : sourceWidth * scale
    )
  );
  const canvas = document.createElement("canvas");
  canvas.width = drawWidth + padding * 2;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) {
    throw new Error("Sprite rendering is unavailable in this window.");
  }
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = "high";
  if (tracksSeparateGlyphs) {
    let drawX = padding;
    glyphRuns.forEach((run, index) => {
      const glyphWidth = scaledGlyphWidths[index]!;
      context.drawImage(
        image,
        run.x,
        sourceY,
        run.width,
        sourceHeight,
        drawX,
        padding,
        glyphWidth,
        drawHeight
      );
      drawX += glyphWidth + (trackedGaps[index] ?? 0);
    });
  } else {
    context.drawImage(
      image,
      sourceX,
      sourceY,
      sourceWidth,
      sourceHeight,
      padding,
      padding,
      drawWidth,
      drawHeight
    );
  }
  if (tint && color) {
    context.globalCompositeOperation = "source-in";
    context.fillStyle = color;
    context.fillRect(0, 0, canvas.width, canvas.height);
  }
  return canvas.toDataURL("image/png");
}

const sharedLabelFontSizes = new Map<string, number>();

/**
 * The largest font size at which every label of a set fits `width`×`height`
 * the way {@link renderDigitSprite} fits one label, so a weekday or month set
 * shares one letter height instead of each label filling the box on its own.
 */
function sharedLabelFontSize(
  labels: readonly string[],
  width: number,
  height: number,
  fontFamily: string,
  typography: WatchfaceTypography,
  /** The largest size to try; by default the 92% of height text starts at. */
  start = Math.floor(height * 0.92)
): number {
  const weight = normalizeFontWeight(typography.fontWeight);
  const fontStyle = typography.fontStyle === "italic" ? "italic" : "normal";
  const spacing = Math.max(-0.35, Math.min(0.25, typography.letterSpacing ?? 0));
  const key = `${labels.join(",")}|${fontFamily}|${weight}|${fontStyle}|${spacing}|${width}x${height}|${start}`;
  const cached = sharedLabelFontSizes.get(key);
  if (cached !== undefined) return cached;
  const context = document.createElement("canvas").getContext("2d");
  let size = Math.floor(start);
  if (context) {
    for (; size > 4; size -= 1) {
      setWatchfaceCanvasFont(
        context,
        { family: fontFamily, size, weight, style: fontStyle },
        `${fontStyle} ${weight} ${size}px ${quoteFontFamily(fontFamily)}`
      );
      setCanvasLetterSpacing(context, size * spacing);
      const fits = labels.every((label) => {
        const metrics = measureWatchfaceText(context, label);
        return textInkMetrics(metrics).width <= width * 0.96 &&
          metrics.actualBoundingBoxAscent + metrics.actualBoundingBoxDescent <= height * 0.96;
      });
      if (fits) break;
    }
  }
  if (sharedLabelFontSizes.size >= 64) sharedLabelFontSizes.clear();
  sharedLabelFontSizes.set(key, size);
  return size;
}

/**
 * Draws one weekday, month or day sprite in a desktop font. The font already
 * sizes a whole set together (all ten digits, or every label at one shared
 * size), so this never refits each sprite's own ink to the box: that blew a
 * narrow "1" up far past a "0". The legacy zoom renders a larger cell and
 * crops it to the canvas, which keeps strokes crisp.
 */
async function renderDateFontSprite(
  text: string,
  width: number,
  height: number,
  fontFamily: string,
  color: string,
  typography: WatchfaceTypography,
  zoom = 1,
  align?: WatchfaceHorizontalAlign,
  /** The set this label belongs to (weekdays, months); digits leave it out. */
  labels?: readonly string[],
  /** An explicit font size for this tree; otherwise the set fits the cell. */
  exactFontSize?: number
): Promise<string> {
  const zoomed = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  const cellWidth = Math.max(1, Math.round(width * zoomed));
  const cellHeight = Math.max(1, Math.round(height * zoomed));
  const rendered = await renderWatchfaceTextSprite(
    text,
    cellWidth,
    cellHeight,
    fontFamily,
    color,
    typography,
    exactFontSize !== undefined && exactFontSize > 0
      ? labels && !/^\d$/.test(text)
        // The box fits the English words at this size; a longer language
        // shrinks to fit rather than clip.
        ? sharedLabelFontSize(labels, cellWidth, cellHeight, fontFamily, typography, exactFontSize * zoomed)
        : exactFontSize * zoomed
      : labels && !/^\d$/.test(text)
        ? sharedLabelFontSize(labels, cellWidth, cellHeight, fontFamily, typography)
        : undefined
  );
  return cellWidth === width && cellHeight === height
    ? rendered
    : centerSpriteOnCanvas(rendered, width, height, align);
}

async function centerSpriteOnCanvas(
  dataUrl: string,
  width: number,
  height: number,
  align?: WatchfaceHorizontalAlign
): Promise<string> {
  const image = await loadStudioImage(dataUrl);
  if (image.naturalWidth === width && image.naturalHeight === height) {
    return dataUrl;
  }
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) {
    throw new Error("Sprite rendering is unavailable in this window.");
  }
  context.drawImage(
    image,
    Math.round(horizontalAlignOffset(width, image.naturalWidth, align)),
    Math.round((height - image.naturalHeight) / 2)
  );
  return canvas.toDataURL("image/png");
}

/**
 * Slides a sprite's visible pixels to the left or right edge of its own
 * canvas without rescaling, so labels drawn centered in a fixed-size canvas
 * still start (or end) exactly at the aligned edge.
 */
async function alignVisibleSpriteInCanvas(
  dataUrl: string,
  align?: WatchfaceHorizontalAlign
): Promise<string> {
  if (align !== "left" && align !== "right") return dataUrl;
  const image = await loadStudioImage(dataUrl);
  const canvas = document.createElement("canvas");
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context || canvas.width === 0 || canvas.height === 0) return dataUrl;
  context.drawImage(image, 0, 0);
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
  let left = canvas.width;
  let right = -1;
  for (let y = 0; y < canvas.height; y += 1) {
    for (let x = 0; x < canvas.width; x += 1) {
      if (pixels[(y * canvas.width + x) * 4 + 3]! < 8) continue;
      left = Math.min(left, x);
      right = Math.max(right, x);
    }
  }
  if (right < left) return dataUrl;
  const shift = align === "left" ? -left : canvas.width - 1 - right;
  if (shift === 0) return dataUrl;
  context.clearRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, shift, 0);
  return canvas.toDataURL("image/png");
}

/** Preview counterpart of `alignVisibleSpriteInCanvas` for an already-loaded image. */
async function alignedPreviewImage(
  image: HTMLImageElement,
  align: WatchfaceHorizontalAlign
): Promise<HTMLImageElement> {
  try {
    const aligned = await alignVisibleSpriteInCanvas(image.src, align);
    return aligned === image.src ? image : await loadStudioImage(aligned);
  } catch {
    return image;
  }
}

/**
 * Renders one digit into a sprite of the template's exact pixel size. The
 * glyph is measured and centered so mixed fonts still align on the face.
 */
export function renderDigitSprite(
  text: string,
  width: number,
  height: number,
  fontFamily: string,
  color: string,
  typography: WatchfaceTypography = {},
  /** Draws at exactly this size instead of the largest size that fits. */
  exactFontSize?: number
): string {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) {
    throw new Error("Sprite rendering is unavailable in this window.");
  }

  const fontWeight = normalizeFontWeight(typography.fontWeight);
  const fontStyle = typography.fontStyle === "italic" ? "italic" : "normal";
  const letterSpacing = Math.max(-0.35, Math.min(0.25, typography.letterSpacing ?? 0));
  const numeric = /^\d$/.test(text);
  const familyMetrics = () => [..."0123456789"].map((digit) => measureWatchfaceText(context, digit));
  const exact = exactFontSize !== undefined && Number.isFinite(exactFontSize) && exactFontSize > 0;
  let fontSize = exact ? exactFontSize : Math.floor(height * 0.92);
  context.textBaseline = "alphabetic";
  context.fillStyle = color;
  if (exact) {
    setWatchfaceCanvasFont(
      context,
      { family: fontFamily, size: fontSize, weight: fontWeight, style: fontStyle },
      `${fontStyle} ${fontWeight} ${fontSize}px ${quoteFontFamily(fontFamily)}`
    );
    setCanvasLetterSpacing(context, numeric ? 0 : fontSize * letterSpacing);
  }
  for (; !exact && fontSize > 4; fontSize -= 1) {
    // Use the font's Regular face by default, matching what desktop editors
    // such as Word show when a family is chosen without applying Bold.
    setWatchfaceCanvasFont(
      context,
      { family: fontFamily, size: fontSize, weight: fontWeight, style: fontStyle },
      `${fontStyle} ${fontWeight} ${fontSize}px ${quoteFontFamily(fontFamily)}`
    );
    setCanvasLetterSpacing(context, numeric ? 0 : fontSize * letterSpacing);
    const metrics = measureWatchfaceText(context, text);
    const ink = textInkMetrics(metrics);
    const glyphHeight =
      metrics.actualBoundingBoxAscent + metrics.actualBoundingBoxDescent;
    const family = numeric ? familyMetrics() : [metrics];
    const fitWidth = Math.max(...family.map((metric) => textInkMetrics(metric).width));
    const fitHeight = Math.max(...family.map((metric) => metric.actualBoundingBoxAscent)) +
      Math.max(...family.map((metric) => metric.actualBoundingBoxDescent));
    if ((numeric ? fitWidth : ink.width) <= width * 0.96 && (numeric ? fitHeight : glyphHeight) <= height * 0.96) {
      break;
    }
  }
  const metrics = measureWatchfaceText(context, text);
  const ink = textInkMetrics(metrics);
  const family = numeric ? familyMetrics() : [metrics];
  const ascent = Math.max(...family.map((metric) => metric.actualBoundingBoxAscent));
  const descent = Math.max(...family.map((metric) => metric.actualBoundingBoxDescent));
  fillWatchfaceText(
    context,
    text,
    (width - ink.width) / 2 + ink.left,
    (height - ascent - descent) / 2 + ascent
  );
  return canvas.toDataURL("image/png");
}

/**
 * Canvas `width` is the cursor advance, not the painted glyph bounds. Italic
 * and decorative faces can overhang that advance on either side, so using it
 * to size or center a sprite clips otherwise valid pixels.
 */
function textInkMetrics(
  metrics: Pick<TextMetrics, "width" | "actualBoundingBoxLeft" | "actualBoundingBoxRight">
): {
  left: number;
  right: number;
  width: number;
} {
  const left = Number.isFinite(metrics.actualBoundingBoxLeft)
    ? metrics.actualBoundingBoxLeft
    : 0;
  const right = Number.isFinite(metrics.actualBoundingBoxRight)
    ? metrics.actualBoundingBoxRight
    : metrics.width;
  const inkWidth = left + right;
  return {
    left,
    right,
    width: Number.isFinite(inkWidth) && inkWidth > 0
      ? inkWidth
      : metrics.width
  };
}

function normalizeFontWeight(weight: number | undefined): number {
  const rounded = Math.round((weight ?? 400) / 100) * 100;
  return Math.max(100, Math.min(900, rounded));
}

/** Electron's Chromium supports canvas letter spacing; older runtimes ignore it safely. */
function setCanvasLetterSpacing(context: CanvasRenderingContext2D, pixels: number): void {
  if ("letterSpacing" in context) {
    context.letterSpacing = `${pixels}px`;
  }
}

/** Recolors a sprite while preserving its alpha silhouette. */
export async function tintSprite(
  dataUrl: string,
  width: number,
  height: number,
  color: string
): Promise<string> {
  return resizeAndTintSprite(dataUrl, width, height, color);
}

/**
 * Resized and tinted sprites, by source, size and colour. Every preview redraws
 * the template's digits in the face's colours, and each was a PNG encode; the
 * same sprite comes out the same, so it's made once. Large sources aren't kept.
 */
const tintedSpriteCache = new Map<string, Promise<string>>();
const TINTED_SPRITE_CACHE_LIMIT = 512;

/** Resizes a source bitmap and optionally recolors its non-transparent pixels. */
export function resizeAndTintSprite(
  dataUrl: string,
  width: number,
  height: number,
  color?: string
): Promise<string> {
  if (dataUrl.length > STUDIO_IMAGE_CACHE_MAX_SOURCE_LENGTH) {
    return drawResizedTintedSprite(dataUrl, width, height, color);
  }
  const key = `${width}x${height}|${color ?? ""}|${dataUrl}`;
  const cached = tintedSpriteCache.get(key);
  if (cached) return cached;
  const pending = drawResizedTintedSprite(dataUrl, width, height, color);
  tintedSpriteCache.set(key, pending);
  pending.catch(() => tintedSpriteCache.delete(key));
  while (tintedSpriteCache.size > TINTED_SPRITE_CACHE_LIMIT) {
    const oldest = tintedSpriteCache.keys().next().value;
    if (oldest === undefined) break;
    tintedSpriteCache.delete(oldest);
  }
  return pending;
}

async function drawResizedTintedSprite(
  dataUrl: string,
  width: number,
  height: number,
  color?: string
): Promise<string> {
  const image = await loadStudioImage(dataUrl);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) {
    throw new Error("Sprite tinting is unavailable in this window.");
  }
  drawSpritePreservingCore(
    context,
    image,
    0,
    0,
    image.naturalWidth,
    image.naturalHeight,
    0,
    0,
    width,
    height
  );
  if (color) {
    context.globalCompositeOperation = "source-in";
    context.fillStyle = color;
    context.fillRect(0, 0, width, height);
  }
  return canvas.toDataURL("image/png");
}

/**
 * Fits a whole image, transparent padding included, into a firmware canvas
 * with its center kept on the canvas center. Analog hands depend on this:
 * their pivot is the image center, wherever the visible pixels sit.
 */
export async function fitWholeSpriteToCanvas(
  dataUrl: string,
  width: number,
  height: number,
  zoom = 1
): Promise<string> {
  const image = await loadStudioImage(dataUrl);
  const fit =
    Math.min(width / image.naturalWidth, height / image.naturalHeight) *
    normalizePositiveScale(zoom);
  const outputWidth = image.naturalWidth * fit;
  const outputHeight = image.naturalHeight * fit;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) {
    throw new Error("Sprite fitting is unavailable in this window.");
  }
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = "high";
  context.drawImage(
    image,
    (width - outputWidth) / 2,
    (height - outputHeight) / 2,
    outputWidth,
    outputHeight
  );
  return canvas.toDataURL("image/png");
}

interface SpriteInkBounds {
  frameWidth: number;
  frameHeight: number;
  left: number;
  top: number;
  right: number;
  bottom: number;
}

const spriteInkBoundsCache = new Map<string, Promise<SpriteInkBounds | null>>();

/** Visible (alpha ≥ 8) bounds of a sprite, or null when it is blank. */
function spriteInkBounds(dataUrl: string): Promise<SpriteInkBounds | null> {
  const cached = spriteInkBoundsCache.get(dataUrl);
  if (cached) return cached;
  const pending = loadStudioImage(dataUrl).then((image) => {
    const source = document.createElement("canvas");
    source.width = image.naturalWidth;
    source.height = image.naturalHeight;
    const sourceContext = source.getContext("2d", { willReadFrequently: true });
    if (!sourceContext) {
      throw new Error("Sprite fitting is unavailable in this window.");
    }
    sourceContext.drawImage(image, 0, 0);
    const pixels = sourceContext.getImageData(0, 0, source.width, source.height).data;
    let left = source.width;
    let top = source.height;
    let right = -1;
    let bottom = -1;
    for (let y = 0; y < source.height; y += 1) {
      for (let x = 0; x < source.width; x += 1) {
        if (pixels[(y * source.width + x) * 4 + 3]! < 8) continue;
        left = Math.min(left, x);
        top = Math.min(top, y);
        right = Math.max(right, x);
        bottom = Math.max(bottom, y);
      }
    }
    return right < left || bottom < top
      ? null
      : { frameWidth: source.width, frameHeight: source.height, left, top, right, bottom };
  });
  if (dataUrl.length > STUDIO_IMAGE_CACHE_MAX_SOURCE_LENGTH) return pending;
  pending.catch(() => spriteInkBoundsCache.delete(dataUrl));
  if (spriteInkBoundsCache.size >= 256) spriteInkBoundsCache.clear();
  spriteInkBoundsCache.set(dataUrl, pending);
  return pending;
}

/**
 * Removes transparent source padding and fits the visible artwork into a
 * firmware-sized canvas without distorting its aspect ratio. Zoom may enlarge
 * the artwork beyond the canvas; the excess is intentionally clipped while
 * the exported PNG dimensions remain firmware-safe.
 */
export async function fitVisibleSpriteToCanvas(
  dataUrl: string,
  width: number,
  height: number,
  zoom = 1,
  align?: WatchfaceHorizontalAlign,
  glyphSet?: readonly string[]
): Promise<string> {
  const image = await loadStudioImage(dataUrl);
  const ink = await spriteInkBounds(dataUrl);
  if (!ink) {
    return resizeAndTintSprite(dataUrl, width, height);
  }
  const { left, top } = ink;
  const contentWidth = ink.right - left + 1;
  const contentHeight = ink.bottom - top + 1;
  const safeZoom = normalizePositiveScale(zoom);
  let fit = Math.min(width / contentWidth, height / contentHeight) * safeZoom;
  let outputY: number | undefined;
  // Fitting each digit alone blows a narrow "1" up past a wide "0". A set
  // takes the smallest fit any glyph allows in its own frame, scaled to this
  // canvas, and keeps the set's baseline when the frames share a height.
  const setInks = glyphSet
    ? (await Promise.all(glyphSet.map(spriteInkBounds))).filter(
        (entry): entry is SpriteInkBounds => entry !== null
      )
    : [];
  if (setInks.length > 0) {
    const sameFrame = setInks.every((entry) => entry.frameHeight === ink.frameHeight);
    const setTop = Math.min(top, ...setInks.map((entry) => entry.top));
    const setHeight = Math.max(ink.bottom, ...setInks.map((entry) => entry.bottom)) - setTop + 1;
    const frameScale = height / ink.frameHeight;
    fit = Math.min(
      fit,
      ...[ink, ...setInks].map((entry) => Math.min(
        (entry.frameWidth * frameScale) / (entry.right - entry.left + 1),
        (entry.frameHeight * frameScale) / (entry.bottom - entry.top + 1)
      ) * safeZoom)
    );
    if (sameFrame) {
      outputY = Math.round((height - setHeight * fit) / 2 + (top - setTop) * fit);
    }
  }
  const outputWidth = Math.max(1, Math.round(contentWidth * fit));
  const outputHeight = Math.max(1, Math.round(contentHeight * fit));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) {
    throw new Error("Sprite fitting is unavailable in this window.");
  }
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = "high";
  context.drawImage(
    image,
    left,
    top,
    contentWidth,
    contentHeight,
    Math.round(horizontalAlignOffset(width, outputWidth, align)),
    outputY ?? Math.round((height - outputHeight) / 2),
    outputWidth,
    outputHeight
  );
  return canvas.toDataURL("image/png");
}

/** Returns the exported dimensions for a scaled, aspect-preserving battery PNG. */
export function scaledBatterySpriteCanvasSize(
  sourceWidth: number,
  sourceHeight: number,
  templateWidth: number,
  templateHeight: number,
  scale = 1
): { width: number; height: number } {
  const safeScale = normalizePositiveScale(scale);
  if (safeScale === 1) return { width: templateWidth, height: templateHeight };
  const fit = Math.min(templateWidth / sourceWidth, templateHeight / sourceHeight);
  return {
    width: Math.max(1, Math.round(sourceWidth * fit * safeScale)),
    height: Math.max(1, Math.round(sourceHeight * fit * safeScale))
  };
}

/** Rotates artwork around the center of its fixed firmware sprite canvas. */
export async function rotateSpriteInCanvas(
  dataUrl: string,
  width: number,
  height: number,
  rotation = 0
): Promise<string> {
  const normalized = Number.isFinite(rotation)
    ? ((rotation % 360) + 360) % 360
    : 0;
  if (normalized === 0) return dataUrl;
  const image = await loadStudioImage(dataUrl);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  const context = canvas.getContext("2d");
  if (!context) {
    throw new Error("Sprite rotation is unavailable in this window.");
  }
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = "high";
  context.save();
  context.translate(canvas.width / 2, canvas.height / 2);
  context.rotate((normalized * Math.PI) / 180);
  context.drawImage(
    image,
    -canvas.width / 2,
    -canvas.height / 2,
    canvas.width,
    canvas.height
  );
  context.restore();
  return canvas.toDataURL("image/png");
}

/**
 * Turns a sprite clockwise by a whole number of quarter turns without
 * resampling, so pixel art stays crisp; 90 and 270 swap its width and height.
 */
export async function rotateSpriteQuarterTurns(
  dataUrl: string,
  rotation: number
): Promise<string> {
  const turn = ((Math.round(rotation / 90) % 4) + 4) % 4;
  if (turn === 0) return dataUrl;
  const image = await loadStudioImage(dataUrl);
  const width = image.naturalWidth, height = image.naturalHeight;
  const canvas = document.createElement("canvas");
  canvas.width = turn % 2 ? height : width;
  canvas.height = turn % 2 ? width : height;
  const context = canvas.getContext("2d");
  if (!context) {
    throw new Error("Sprite rotation is unavailable in this window.");
  }
  context.imageSmoothingEnabled = false;
  context.translate(canvas.width / 2, canvas.height / 2);
  context.rotate((turn * Math.PI) / 2);
  context.drawImage(image, -width / 2, -height / 2);
  return canvas.toDataURL("image/png");
}

/**
 * A control-slot battery icon keeps the slot's PNG size (one size per folder,
 * same position). Artwork of another shape is centered inside it with its
 * proportions kept rather than stretched to fill the slot.
 */
async function renderControlBatteryIcon(
  artwork: { dataUrl: string; width: number; height: number },
  slotWidth: number,
  slotHeight: number,
  scale = 1
): Promise<string> {
  if (
    normalizePositiveScale(scale) === 1 &&
    !artworkMatchesFrame({ width: slotWidth, height: slotHeight }, artwork)
  ) {
    return fitWholeSpriteToCanvas(artwork.dataUrl, slotWidth, slotHeight);
  }
  return renderScaledSpriteInSlot(artwork.dataUrl, slotWidth, slotHeight, scale);
}

/** Renders a battery-state sprite at the selected bitmap scale. */
export async function renderScaledSpriteInSlot(
  dataUrl: string,
  width: number,
  height: number,
  scale = 1
): Promise<string> {
  const image = await loadStudioImage(dataUrl);
  const { width: outputWidth, height: outputHeight } = scaledBatterySpriteCanvasSize(
    image.naturalWidth,
    image.naturalHeight,
    width,
    height,
    scale
  );
  const canvas = document.createElement("canvas");
  canvas.width = outputWidth;
  canvas.height = outputHeight;
  const context = canvas.getContext("2d");
  if (!context) {
    throw new Error("Sprite rendering is unavailable in this window.");
  }
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = "high";
  context.drawImage(
    image,
    0,
    0,
    outputWidth,
    outputHeight
  );
  return canvas.toDataURL("image/png");
}

const STUDIO_IMAGE_CACHE_LIMIT = 96;
const STUDIO_IMAGE_CACHE_MAX_SOURCE_LENGTH = 256_000;
const studioImageCache = new Map<string, Promise<HTMLImageElement>>();

/**
 * The composited background is a full-face PNG that overflows the shared LRU's
 * size cap, so it would otherwise be decoded from scratch on every preview pass.
 * A single-slot cache reuses the decoded bitmap while the source is unchanged
 * (e.g. every frame of a color-picker drag), where only overlays are moving.
 */
let lastPreviewBackground: {
  dataUrl: string;
  image: Promise<HTMLImageElement>;
} | null = null;
function loadPreviewBackground(dataUrl: string | HTMLCanvasElement): Promise<CanvasImageSource> {
  // A background already drawn on a canvas is used as it is.
  if (typeof dataUrl !== "string") return Promise.resolve(dataUrl);
  if (lastPreviewBackground?.dataUrl === dataUrl) {
    return lastPreviewBackground.image;
  }
  const image = loadStudioImage(dataUrl, false);
  lastPreviewBackground = { dataUrl, image };
  void image.catch(() => {
    if (lastPreviewBackground?.image === image) lastPreviewBackground = null;
  });
  return image;
}

export function loadStudioImage(
  dataUrl: string,
  cache = true
): Promise<HTMLImageElement> {
  const cacheable = cache && dataUrl.length <= STUDIO_IMAGE_CACHE_MAX_SOURCE_LENGTH;
  const cached = cacheable ? studioImageCache.get(dataUrl) : undefined;
  if (cached) {
    // Refresh insertion order so frequently reused template sprites stay hot.
    studioImageCache.delete(dataUrl);
    studioImageCache.set(dataUrl, cached);
    return cached;
  }
  const pending = new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("A studio image failed to load."));
    image.src = dataUrl;
  });
  if (cacheable) {
    studioImageCache.set(dataUrl, pending);
    while (studioImageCache.size > STUDIO_IMAGE_CACHE_LIMIT) {
      const oldest = studioImageCache.keys().next().value;
      if (oldest === undefined) break;
      studioImageCache.delete(oldest);
    }
    void pending.catch(() => {
      if (studioImageCache.get(dataUrl) === pending) {
        studioImageCache.delete(dataUrl);
      }
    });
  }
  return pending;
}

/** Multiplies every PNG pixel's alpha while preserving its native dimensions. */
export async function applyWatchfaceDataUrlOpacity(
  dataUrl: string,
  opacity: number
): Promise<string> {
  const normalizedOpacity = Math.max(0, Math.min(1, opacity));
  if (normalizedOpacity === 1) return dataUrl;
  const image = await loadStudioImage(dataUrl, false);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, image.naturalWidth);
  canvas.height = Math.max(1, image.naturalHeight);
  const context = canvas.getContext("2d", { colorSpace: "display-p3" });
  if (!context) return dataUrl;
  context.globalAlpha = normalizedOpacity;
  context.drawImage(image, 0, 0);
  return canvas.toDataURL("image/png");
}

/** Hard-edged glyph coverage, without the edge dithering used for AOD. */
export function solidifyWatchfaceFontAlpha(pixels: Uint8ClampedArray): void {
  for (let index = 0; index < pixels.length; index += 4) {
    if (pixels[index + 3]! >= 128) pixels[index + 3] = 255;
    else pixels.fill(0, index, index + 4);
  }
}

/** Apply only after the final resize/effect pass, which can reintroduce alpha. */
export async function renderWatchfaceSolidFontSprite(dataUrl: string): Promise<string> {
  const image = await loadStudioImage(dataUrl, false);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, image.naturalWidth);
  canvas.height = Math.max(1, image.naturalHeight);
  const context = canvas.getContext("2d", {
    colorSpace: "display-p3",
    willReadFrequently: true
  });
  if (!context) throw new Error("Could not render solid watch-face glyphs.");
  context.drawImage(image, 0, 0);
  const imageData = context.getImageData(0, 0, canvas.width, canvas.height);
  solidifyWatchfaceFontAlpha(imageData.data);
  context.putImageData(imageData, 0, 0);
  return canvas.toDataURL("image/png");
}

/** Produces the exact binary-alpha PNG used by AOD preview and export. */
export async function renderWatchfaceAodSafeSprite(
  dataUrl: string,
  /** The sprite carries baked layer opacity, effects or strokes (see sanitizeWatchfaceAodAlpha). */
  keepCutoff = false,
  /** A digit or letter sprite: cut at half coverage (see isWatchfaceAodGlyphLayer). */
  glyph = false
): Promise<string> {
  const image = await loadStudioImage(dataUrl, false);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, image.naturalWidth);
  canvas.height = Math.max(1, image.naturalHeight);
  const context = canvas.getContext("2d", {
    colorSpace: "display-p3",
    willReadFrequently: true
  });
  if (!context) return dataUrl;
  context.drawImage(image, 0, 0);
  const imageData = context.getImageData(0, 0, canvas.width, canvas.height);
  sanitizeWatchfaceAodAlpha(imageData.data, canvas.width, canvas.height, undefined, { keepCutoff, glyph });
  context.putImageData(imageData, 0, 0);
  return canvas.toDataURL("image/png");
}

const MAX_ARTWORK_DIMENSION = 1400;

/**
 * Caps imported artwork at 1400px on its longest side so project files stay
 * small. Runs in the renderer because Chromium's decode honors the source
 * ICC profile, and uses a wide-gamut canvas so P3 colors survive the resize.
 */
export async function downscaleArtwork(
  artwork: CorosWatchfaceArtwork
): Promise<CorosWatchfaceArtwork> {
  const largest = Math.max(artwork.width, artwork.height);
  if (largest <= MAX_ARTWORK_DIMENSION) {
    return artwork;
  }
  const image = await loadStudioImage(artwork.dataUrl);
  const scale = MAX_ARTWORK_DIMENSION / largest;
  const width = Math.max(1, Math.round(artwork.width * scale));
  const height = Math.max(1, Math.round(artwork.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d", { colorSpace: "display-p3" });
  if (!context) {
    return artwork;
  }
  context.imageSmoothingQuality = "high";
  context.drawImage(image, 0, 0, width, height);
  return { dataUrl: canvas.toDataURL("image/png"), width, height };
}

/** Re-encodes imported JPEG or WebP artwork as PNG; PNGs pass through. */
export async function artworkPngDataUrl(dataUrl: string): Promise<string> {
  if (dataUrl.startsWith("data:image/png;base64,")) return dataUrl;
  const image = await loadStudioImage(dataUrl, false);
  const canvas = document.createElement("canvas");
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const context = canvas.getContext("2d", { colorSpace: "display-p3" });
  if (!context) throw new Error("This image could not be converted to PNG.");
  context.drawImage(image, 0, 0);
  return canvas.toDataURL("image/png");
}

function isAodSprite(file: CorosWatchfaceSpriteFile): boolean {
  return /\/a\//.test(file.path);
}

function quoteFontFamily(fontFamily: string): string {
  return /[^a-zA-Z0-9-]/.test(fontFamily) ? `"${fontFamily}"` : fontFamily;
}

/**
 * Produces every sprite replacement the selected style implies, across all
 * resolutions and the AOD tree. Untouched template entries are left alone.
 */
export async function buildStudioReplacements(
  details: CorosWatchfaceTemplateDetails,
  options: WatchfaceStudioOptions,
  loadAssets: WatchfaceAssetLoader
): Promise<CorosWatchfaceAssetReplacement[]> {
  const replacements: CorosWatchfaceAssetReplacement[] = [];
  const tintJobs: { file: CorosWatchfaceSpriteFile; color: string }[] = [];
  const labelColor = options.digitColor;

  for (const resolution of details.resolutions) {
    for (const folder of resolution.spriteFolders) {
      if (
        folder.kind === "digits" &&
        shouldRenderWatchfaceText("0123456789", options.fontFamily, options)
      ) {
        const color = folder.aod
          ? dimHexColor(options.digitColor, AOD_DIM_FACTOR)
          : options.digitColor;
        for (const [digit, file] of folder.files.entries()) {
          replacements.push({
            path: file.path,
            dataUrl: await renderWatchfaceTextSprite(
              String(digit),
              file.width,
              file.height,
              options.fontFamily,
              color,
              options
            )
          });
        }
        // The fixed battery's "%" is a separate image; draw it in the same font.
        const percent = batteryPercentFile(resolution);
        const firstDigit = folder.files[0];
        if (
          percent && firstDigit &&
          findSpriteFolder(resolution, resolution.config.battery_level_font)?.folder === folder.folder &&
          shouldRenderWatchfaceText("%", options.fontFamily, options)
        ) {
          replacements.push({
            path: percent.path,
            dataUrl: await renderPercentGlyph(percent, firstDigit, options.fontFamily, color, options),
            allowDimensionOverride: true
          });
        }
      } else if (folder.kind === "week") {
        const color = folder.aod
          ? dimHexColor(labelColor, AOD_DIM_FACTOR)
          : labelColor;
        for (const [index, file] of folder.files.entries()) {
          const label = WEEKDAY_LABELS[index] ?? "DAY";
          if (rasterFontSupportsText(options.rasterFont, label)) {
            replacements.push({
              path: file.path,
              dataUrl: await renderRasterFontSprite(
                label,
                file.width,
                file.height,
                options.rasterFont!,
                color,
                options
              )
            });
          } else if (options.tintLabels) {
            tintJobs.push({ file, color });
          }
        }
      } else if (folder.kind === "month") {
        const color = folder.aod
          ? dimHexColor(labelColor, AOD_DIM_FACTOR)
          : labelColor;
        for (const [index, file] of folder.files.entries()) {
          const label =
            corosMonthLabelForSpriteIndex(index) ?? String(index);
          if (shouldRenderWatchfaceText(label, options.fontFamily, options)) {
            replacements.push({
              path: file.path,
              dataUrl: await renderWatchfaceTextSprite(
                label,
                file.width,
                file.height,
                options.fontFamily,
                color,
                options
              )
            });
          } else if (options.tintLabels) {
            tintJobs.push({ file, color });
          }
        }
      }
    }
    if (options.tintIcons) {
      for (const icon of resolution.icons) {
        const color = isAodSprite(icon)
          ? dimHexColor(options.accentColor, AOD_DIM_FACTOR)
          : options.accentColor;
        tintJobs.push({ file: icon, color });
      }
    }
  }

  if (tintJobs.length > 0) {
    const assets = await loadAssets([
      ...new Set(tintJobs.map((job) => job.file.path))
    ]);
    const assetsByPath = new Map(assets.map((asset) => [asset.path, asset]));
    for (const job of tintJobs) {
      const asset = assetsByPath.get(job.file.path);
      if (!asset) {
        continue;
      }
      replacements.push({
        path: asset.path,
        dataUrl: await tintSprite(
          asset.dataUrl,
          asset.width,
          asset.height,
          job.color
        )
      });
    }
  }
  return replacements;
}

export interface WatchfaceLayoutOffset {
  dx: number;
  dy: number;
}

export interface WatchfaceLayoutGroup {
  id: string;
  label: string;
  patterns: RegExp[];
}

export type WatchfaceMetricId =
  | "battery"
  | "heartRate"
  | "steps"
  | "calories"
  | "exercise"
  | "elevation"
  | "temperature";

export interface WatchfaceMetricSpriteStyle {
  /** Export this component with solid glyph pixels after resizing and effects. */
  solidAlpha?: boolean;
  /** Absent preserves the template’s horizontal number alignment. */
  align?: "left" | "center" | "right";
  /** Absent preserves the template sprite color. */
  color?: string;
  /** Scale relative to the source template digit sprites. */
  scale: number;
  /**
   * Fixed metrics only: font size in master-resolution pixels. A desktop font
   * renders at exactly this size in a cell sized to its own digits; PNG digits
   * use it as their height and keep their proportions. Replaces `scale`.
   */
  fontSize?: number;
  /** Clockwise rotation applied inside each firmware sprite canvas. */
  rotation?: number;
  /** Optional per-layer font; falls back to the design font. */
  fontFamily?: string;
  /** Font weight for this component only; falls back to the design weight. */
  fontWeight?: number;
  /** Font style for this component only; falls back to the design style. */
  fontStyle?: "normal" | "italic";
  /** Sprite spacing for this component only; falls back to the design value. */
  letterSpacing?: number;
  /** A PNG set scoped to this component rather than the shared face font. */
  rasterFont?: CorosWatchfaceRasterFont;
  /** Preserve natural glyph width instead of fitting the template digit cell. */
  nativeSize?: boolean;
  /** Battery only: the "%" picture after the number. */
  percent?: WatchfacePercentStyle;
}

/** The battery's "%" look; see {@link CorosWatchfacePercentStyle}. */
export type WatchfacePercentStyle = CorosWatchfacePercentStyle;

/** A "%" size kept to what still reads on the watch. */
export const percentSize = (style?: WatchfacePercentStyle): number =>
  Math.max(0.3, Math.min(1.5, style?.size ?? 1));

export type WatchfaceMetricStyles = Partial<
  Record<WatchfaceMetricId, WatchfaceMetricSpriteStyle>
>;

export type WatchfaceTimePartId = "hours" | "minutes" | "seconds" | "autoTime";

export type WatchfaceTimeStyles = Partial<
  Record<WatchfaceTimePartId, WatchfaceMetricSpriteStyle>
>;

export type WatchfaceDatePartId = "weekday" | "dateMonth" | "dateDay";

export type WatchfaceHorizontalAlign = "left" | "center" | "right";

/** Horizontal alignment the firmware reads from a rect's flags; center by default. */
function configRectHorizontalAlign(value: string | undefined): WatchfaceHorizontalAlign {
  const flags = value?.match(/,([^,}]*)}\s*$/)?.[1].split("|").map((flag) => flag.trim()) ?? [];
  if (flags.includes("left")) return "left";
  if (flags.includes("right")) return "right";
  return "center";
}

/** Left padding that places content of `contentWidth` in `width` for an alignment. */
function horizontalAlignOffset(
  width: number,
  contentWidth: number,
  align?: WatchfaceHorizontalAlign
): number {
  if (align === "left") return 0;
  if (align === "right") return width - contentWidth;
  return (width - contentWidth) / 2;
}

export interface WatchfaceDateSpriteStyle {
  /** Export this component with solid glyph pixels after resizing and effects. */
  solidAlpha?: boolean;
  /** Legacy artwork zoom used by projects saved before exact dimensions. */
  scale: number;
  /**
   * Desktop fonts only: the font size in master pixels. The editor writes the
   * matching exact width/height (dateSizeForFontSize) beside it, and the text
   * draws at exactly this size inside that box.
   */
  fontSize?: number;
  /** Desktop-font words only: TUE/OCT (default), Tue/Oct, or Tuesday/October. */
  labelStyle?: WatchfaceDateLabelStyle;
  /**
   * Desktop-font words only: watch languages picked in Send get the names in
   * their own language instead of copies of the English ones.
   */
  translateLabels?: boolean;
  /** Clockwise rotation applied inside each firmware sprite canvas. */
  rotation?: number;
  /** Exact PNG canvas dimensions; omitted to use an imported PNG's native size. */
  width?: number;
  height?: number;
  /** Imported PNG dimensions preserve their proportions unless unlocked. */
  aspectLocked?: boolean;
  /** Use the custom weekday labels for every watch language. Defaults to false. */
  overwriteAllLanguages?: boolean;
  /** Additional language prefixes to replace when all languages is off. */
  overwriteLanguages?: string[];
  /** Date-month rendering mode; absent preserves the starter's format. */
  monthFormat?: "digits" | "labels";
  /** Absent preserves the template’s horizontal alignment. */
  align?: WatchfaceHorizontalAlign;
  /** Optional per-layer font; falls back to the design font. */
  fontFamily?: string;
  color?: string;
  /** Font weight for this component only; falls back to the design weight. */
  fontWeight?: number;
  /** Font style for this component only; falls back to the design style. */
  fontStyle?: "normal" | "italic";
  /** Sprite spacing for this component only; falls back to the design value. */
  letterSpacing?: number;
  /** A PNG set scoped to this date layer rather than the shared face font. */
  rasterFont?: CorosWatchfaceRasterFont;
  /** Legacy weekday/date-day natural-width mode. */
  nativeSize?: boolean;
}

export type WatchfaceDateStyles = Partial<
  Record<WatchfaceDatePartId, WatchfaceDateSpriteStyle>
>;

/**
 * Removes state introduced by choosing a rasterized date font. Returning
 * `undefined` is significant: an absent style lets the original template PNG
 * bypass resizing and transparent-padding normalization entirely.
 */
export function removeWatchfaceDateFontOverride(
  style: WatchfaceDateSpriteStyle | undefined
): WatchfaceDateSpriteStyle | undefined {
  if (!style) return undefined;
  const {
    fontFamily: _fontFamily,
    fontWeight: _fontWeight,
    fontStyle: _fontStyle,
    rasterFont: _rasterFont,
    nativeSize: _nativeSize,
    letterSpacing: _letterSpacing,
    monthFormat: _monthFormat,
    labelStyle: _labelStyle,
    translateLabels: _translateLabels,
    fontSize,
    ...sized
  } = style;
  // A box written for a font size belongs to that font, not the template art.
  const remaining: typeof sized = { ...sized };
  if (fontSize !== undefined) {
    delete remaining.width;
    delete remaining.height;
    delete remaining.aspectLocked;
  }
  const hasIndependentEdits =
    remaining.overwriteAllLanguages !== undefined ||
    remaining.overwriteLanguages !== undefined ||
    remaining.scale !== 1 ||
    remaining.color !== undefined ||
    remaining.align !== undefined ||
    remaining.rotation !== undefined ||
    remaining.width !== undefined ||
    remaining.height !== undefined;
  return hasIndependentEdits ? remaining : undefined;
}

interface WatchfaceDatePartDefinition {
  id: WatchfaceDatePartId;
  rectKey: string;
  fontKey: string;
  studioFolder: string;
  kind: "digits" | "week";
}

export const WATCHFACE_DATE_PARTS: WatchfaceDatePartDefinition[] = [
  {
    id: "weekday",
    rectKey: "english_date_week_rect",
    fontKey: "english_date_week_font",
    studioFolder: "cl_weekday",
    kind: "week"
  },
  {
    id: "dateMonth",
    rectKey: "english_date_month_rect",
    fontKey: "english_date_month_font",
    studioFolder: "cl_date_month",
    kind: "digits"
  },
  {
    id: "dateDay",
    rectKey: "english_date_day_rect",
    fontKey: "english_date_day_font",
    studioFolder: "cl_date_day",
    kind: "digits"
  }
];

/** Returns the stored native size of an imported PNG glyph or atlas cell. */
export function rasterFontNativeSpriteSize(
  rasterFont: CorosWatchfaceRasterFont | undefined,
  text: string
): { width: number; height: number } | null {
  if (!rasterFont) return null;
  const normalizedText = text.toUpperCase();
  if (/^\d$/.test(normalizedText) && rasterFont.spriteSizes?.[normalizedText]) {
    const sizes = Object.entries(rasterFont.spriteSizes).filter(([key]) => /^\d$/.test(key)).map(([, size]) => size);
    return { width: Math.max(...sizes.map((size) => size.width)), height: Math.max(...sizes.map((size) => size.height)) };
  }
  const direct = rasterFont.spriteSizes?.[normalizedText];
  if (direct?.width && direct.height) {
    return { width: direct.width, height: direct.height };
  }
  const atlas = rasterFont.atlasSize;
  const glyphs = normalizeRasterFontGlyphs(rasterFont.glyphs);
  if (!atlas || normalizedText.length !== 1 || !glyphs.includes(normalizedText)) {
    return null;
  }
  const columns = Math.max(1, Math.min(glyphs.length, Math.round(rasterFont.columns)));
  const rows = Math.max(1, Math.ceil(glyphs.length / columns));
  return {
    width: Math.max(1, Math.round(atlas.width / columns)),
    height: Math.max(1, Math.round(atlas.height / rows))
  };
}

/**
 * Resolves a time digit's firmware PNG canvas. Direct PNG fonts retain their
 * authored aspect ratio at the selected height, widening narrow starter
 * cells instead of cropping or vertically shrinking wide numerals.
 *
 * All ten digits share the widest imported aspect so the high/low slot
 * geometry remains stable as the displayed time changes.
 */
export function timeSpriteCanvasSize(
  file: Pick<CorosWatchfaceSpriteFile, "width" | "height">,
  style: WatchfaceMetricSpriteStyle | undefined,
  typography: WatchfaceTypography = {},
  /**
   * The family the digits draw with and this tree's master scale; a font
   * size measures that font (see {@link fixedMetricDigitCanvas}).
   */
  font: { family?: string; nativeScale?: number } = {}
): { width: number; height: number; fontSize?: number } {
  const fontSize = styleFontSize(style);
  if (fontSize !== undefined) {
    const family = font.family ?? style?.fontFamily ?? "";
    const resolved = resolveWatchfaceComponentTypography(typography, style);
    return fixedMetricDigitCanvas(
      file,
      style,
      fontSize,
      shouldRenderWatchfaceText("0", family, resolved) ? family : "",
      resolved,
      font.nativeScale ?? 1
    );
  }
  const scale = normalizeSpriteScale(style?.scale);
  const width = Math.max(1, Math.round(file.width * scale));
  const height = Math.max(1, Math.round(file.height * scale));
  const rasterFont = style?.rasterFont ?? typography.rasterFont;
  if (!rasterFont) {
    return { width, height };
  }
  const importedSizes = Array.from({ length: 10 }, (_, digit) =>
    rasterFontNativeSpriteSize(rasterFont, String(digit))
  ).filter((size): size is NonNullable<typeof size> =>
    Boolean(size?.width && size.height)
  );
  if (importedSizes.length === 0) {
    return { width, height };
  }
  const widestAspect = Math.max(
    ...importedSizes.map((size) => size.width / size.height)
  );
  return {
    width: Math.max(width, Math.ceil(height * widestAspect)),
    height
  };
}

function dateMonthUsesLabels(
  source: Pick<CorosWatchfaceSpriteFolder, "kind"> | null | undefined,
  style: WatchfaceDateSpriteStyle | undefined
): boolean {
  return style?.monthFormat === "labels" ||
    (style?.monthFormat !== "digits" && source?.kind === "month");
}

/**
 * Month words over a template that has only digit pictures for the month:
 * there are no letters to copy, so they draw in the system font unless a font
 * or a PNG set with letters is chosen. Copying the digits made January "0",
 * February "1"… and November and December "0" again.
 */
export function dateMonthWordsLackPictures(
  source: Pick<CorosWatchfaceSpriteFolder, "kind"> | null | undefined,
  style: WatchfaceDateSpriteStyle | undefined
): boolean {
  return dateMonthUsesLabels(source, style) && source?.kind !== "month";
}

const MONTH_WORDS_SYSTEM_FONT = "system-ui";

/**
 * How many picture heights the longest English month takes in the system
 * font: about 0.8 a capital, 0.6 a lowercase letter. NOV is 2.4.
 */
function monthWordsWidthRatio(labelStyle: WatchfaceDateLabelStyle | undefined): number {
  return Math.max(...watchfaceDateLabels("month", labelStyle).map((word) =>
    [...word].reduce((sum, letter) => sum + (letter === letter.toUpperCase() ? 8 : 6), 0))) / 10;
}

/** The family month words draw with: the chosen one, else the system font where the template has no word pictures. */
export function dateMonthWordFontFamily(
  source: Pick<CorosWatchfaceSpriteFolder, "kind"> | null | undefined,
  style: WatchfaceDateSpriteStyle | undefined,
  family: string,
  typography: WatchfaceTypography
): string {
  if (family || !dateMonthWordsLackPictures(source, style)) return family;
  return WATCHFACE_MONTH_LABELS.every((label) => rasterFontSupportsText(typography.rasterFont, label))
    ? family
    : MONTH_WORDS_SYSTEM_FONT;
}

/**
 * Resolves the actual exported canvas size for one weekday/month/day PNG.
 * Entered and imported dimensions are authored in the master resolution;
 * `nativeScale` (target width / master width) converts them to this tree.
 */
export function dateSpriteCanvasSize(
  resolution: CorosWatchfaceResolutionDetails,
  partId: WatchfaceDatePartId,
  style: WatchfaceDateSpriteStyle | undefined,
  value = 0,
  nativeScale = 1
): { width: number; height: number; native: boolean } | null {
  const part = WATCHFACE_DATE_PARTS.find((candidate) => candidate.id === partId);
  const source = part
    ? findSpriteFolder(resolution, resolution.config[part.fontKey])
    : null;
  const file = source?.files[value] ?? source?.files[0];
  if (!part || !file) return null;
  const spriteText = partId === "weekday"
    ? WEEKDAY_LABELS[value] ?? String(value)
    : partId === "dateMonth" && dateMonthUsesLabels(source, style)
      ? corosMonthLabelForSpriteIndex(value) ?? String(value)
      : String(value);
  const imported = rasterFontNativeSpriteSize(style?.rasterFont, spriteText);
  const toTargetSize = (size: number) =>
    Math.max(1, Math.round(size * nativeScale));
  const requestedWidth = style?.width;
  const requestedHeight = style?.height;
  const exactWidth = typeof requestedWidth === "number" &&
      Number.isFinite(requestedWidth) && requestedWidth > 0
    ? toTargetSize(requestedWidth)
    : imported
      ? toTargetSize(imported.width)
      : undefined;
  const exactHeight = typeof requestedHeight === "number" &&
      Number.isFinite(requestedHeight) && requestedHeight > 0
    ? toTargetSize(requestedHeight)
    : imported
      ? toTargetSize(imported.height)
      : undefined;
  // A digit picture is one glyph wide; the words need room for the longest
  // month in the chosen style, so NOV and November keep one letter size.
  const fallbackWidth = partId === "dateMonth" && dateMonthWordsLackPictures(source, style)
    ? Math.max(file.width, Math.ceil(file.height * monthWordsWidthRatio(style?.labelStyle)))
    : file.width;
  return {
    width: exactWidth ?? fallbackWidth,
    height: exactHeight ?? file.height,
    native: exactWidth !== undefined || exactHeight !== undefined
  };
}

const WEEKDAY_LABELS = ["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"];
export const WATCHFACE_MONTH_LABELS = [
  "JAN", "FEB", "MAR", "APR", "MAY", "JUN",
  "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"
];

/** Whether a month draws words: chosen in Studio, or the template's labels. */
export function dateMonthShowsLabels(
  resolution: CorosWatchfaceResolutionDetails,
  style: WatchfaceDateSpriteStyle | undefined
): boolean {
  const part = WATCHFACE_DATE_PARTS.find((candidate) => candidate.id === "dateMonth");
  return dateMonthUsesLabels(part ? findSpriteFolder(resolution, resolution.config[part.fontKey]) : null, style);
}

/** Whether month words draw in the system font because the template has only digit pictures for the month. */
export function dateMonthWordsUseSystemFont(
  resolution: CorosWatchfaceResolutionDetails,
  style: WatchfaceDateSpriteStyle | undefined
): boolean {
  const part = WATCHFACE_DATE_PARTS.find((candidate) => candidate.id === "dateMonth");
  return dateMonthWordsLackPictures(part ? findSpriteFolder(resolution, resolution.config[part.fontKey]) : null, style);
}

export type WatchfaceDateLabelStyle = "upper" | "title" | "full";

/** BCP 47 locales for the watch's per-language date tables. */
const WATCH_LANGUAGE_LOCALES: Record<string, string> = {
  english: "en-US",
  chinese: "zh-CN",
  chinese_tw: "zh-TW",
  germany: "de-DE",
  spanish: "es-ES",
  french: "fr-FR",
  japanese: "ja-JP",
  thai: "th-TH",
  polish: "pl-PL",
  portugal: "pt-PT",
  italian: "it-IT",
  korean: "ko-KR",
  russian: "ru-RU"
};

/**
 * The weekday (Monday-first, like the firmware's frames) or month
 * (January-first) names a desktop font draws, in one watch language and
 * letter style. English short capitals are the template labels.
 */
export function watchfaceDateLabels(
  kind: "week" | "month",
  labelStyle: WatchfaceDateLabelStyle = "upper",
  language = "english"
): string[] {
  if (language === "english" && labelStyle === "upper") {
    return [...(kind === "week" ? WEEKDAY_LABELS : WATCHFACE_MONTH_LABELS)];
  }
  const locale = WATCH_LANGUAGE_LOCALES[language] ?? "en-US";
  const width = labelStyle === "full" ? "long" : "short";
  // pt-PT's short weekdays are whole words ("segunda"); Brazil's are SEG, TER.
  const formatLocale = language === "portugal" && kind === "week" && width === "short" ? "pt-BR" : locale;
  const format = new Intl.DateTimeFormat(
    formatLocale,
    kind === "week" ? { weekday: width, timeZone: "UTC" } : { month: width, timeZone: "UTC" }
  );
  return Array.from({ length: kind === "week" ? 7 : 12 }, (_, index) => {
    // 1 January 2024 was a Monday.
    const formatted = format.format(
      kind === "week" ? Date.UTC(2024, 0, 1 + index) : Date.UTC(2024, index, 15)
    );
    // Drop an abbreviation's final dot ("lun."), but Thai keeps its "ก.ย.".
    const label = language === "thai" ? formatted : formatted.replace(/\.$/, "");
    return labelStyle === "upper"
      ? label.toLocaleUpperCase(locale)
      : label.charAt(0).toLocaleUpperCase(locale) + label.slice(1);
  });
}

/** The words a date part draws, or null when it draws digits. */
function dateLabelSet(
  partId: WatchfaceDatePartId,
  monthLabels: boolean,
  labelStyle?: WatchfaceDateLabelStyle
): readonly string[] | null {
  return partId === "weekday"
    ? watchfaceDateLabels("week", labelStyle)
    : partId === "dateMonth" && monthLabels
      ? watchfaceDateLabels("month", labelStyle)
      : null;
}

/**
 * The font size a date part draws at, in master pixels, when a desktop font
 * draws it; null otherwise. Mirrors buildDateSpriteComposition: an exact box
 * fits the whole set inside it, natural width draws at 92% of the target
 * height, and otherwise the set fits the template cell times the old zoom.
 */
export function dateFontSize(
  resolution: CorosWatchfaceResolutionDetails,
  partId: WatchfaceDatePartId,
  style: WatchfaceDateSpriteStyle | undefined,
  fontFamily: string,
  typography: WatchfaceTypography = {}
): number | null {
  if (!fontFamily) return null;
  const explicit = styleFontSize(style);
  if (explicit !== undefined) return explicit;
  const part = WATCHFACE_DATE_PARTS.find((candidate) => candidate.id === partId);
  const source = part ? findSpriteFolder(resolution, resolution.config[part.fontKey]) : null;
  const labels = dateLabelSet(partId, partId === "dateMonth" && dateMonthUsesLabels(source, style), style?.labelStyle);
  const sizes = Array.from({ length: labels?.length ?? 10 }, (_, value) =>
    dateSpriteCanvasSize(resolution, partId, style, value)
  ).filter((size): size is NonNullable<typeof size> => Boolean(size));
  if (sizes.length === 0) return null;
  const width = Math.max(...sizes.map((size) => size.width));
  const height = Math.max(...sizes.map((size) => size.height));
  const exact = sizes.some((size) => size.native);
  const resolved = resolveWatchfaceComponentTypography(typography, style);
  const zoom = exact ? 1 : normalizeSpriteScale(style?.scale);
  if (
    !exact &&
    (partId === "weekday" || partId === "dateDay") &&
    (style?.nativeSize ?? Boolean(style?.fontFamily || style?.rasterFont))
  ) {
    return Math.max(5, Math.floor(height * zoom * 0.92));
  }
  const box = { width: Math.max(1, Math.round(width * zoom)), height: Math.max(1, Math.round(height * zoom)) };
  return labels
    ? sharedLabelFontSize(labels, box.width, box.height, fontFamily, resolved)
    : fixedMetricCurrentFontSize(box, { scale: 1 }, undefined, fontFamily, resolved);
}

/**
 * The exact box (master pixels) that draws a date part's whole set at
 * `fontSize` in a desktop font, with the same margins as a fixed metric's
 * digit cell. Writing it as the part's width/height makes the export draw
 * that size; day and digit-month rects hold two of these boxes.
 */
export function dateSizeForFontSize(
  partId: WatchfaceDatePartId,
  monthLabels: boolean,
  fontSize: number,
  fontFamily: string,
  typography: WatchfaceTypography = {},
  labelStyle?: WatchfaceDateLabelStyle
): { width: number; height: number } {
  const labels = dateLabelSet(partId, monthLabels, labelStyle);
  if (!labels) {
    const cell = fixedMetricDigitCanvas({ width: 1, height: 1 }, undefined, fontSize, fontFamily, typography);
    return { width: cell.width, height: cell.height };
  }
  const context = typeof document === "undefined" ? null : document.createElement("canvas").getContext("2d");
  if (!context) return { width: Math.round(fontSize * 2), height: Math.round(fontSize) };
  const weight = normalizeFontWeight(typography.fontWeight);
  const fontStyle = typography.fontStyle === "italic" ? "italic" : "normal";
  setWatchfaceCanvasFont(
    context,
    { family: fontFamily, size: fontSize, weight, style: fontStyle },
    `${fontStyle} ${weight} ${fontSize}px ${quoteFontFamily(fontFamily)}`
  );
  setCanvasLetterSpacing(context, fontSize * Math.max(-0.35, Math.min(0.25, typography.letterSpacing ?? 0)));
  const metrics = labels.map((label) => measureWatchfaceText(context, label));
  const inkWidth = Math.max(...metrics.map((metric) => textInkMetrics(metric).width));
  const inkHeight = Math.max(...metrics.map((metric) => metric.actualBoundingBoxAscent + metric.actualBoundingBoxDescent));
  return {
    width: Math.max(1, Math.ceil(inkWidth / 0.96) + 2),
    height: Math.max(1, Math.ceil(inkHeight / 0.96) + 2)
  };
}

/**
 * COROS label-month folders are JAN-first: 00=JAN through 11=DEC (frame =
 * month - 1, confirmed on a PACE Pro). They are only drawn as labels when the
 * month rect is a point; see finalizeWatchfaceDeviceLayout.
 */
export function corosMonthSpriteIndex(calendarMonthIndex: number): number {
  return ((Math.trunc(calendarMonthIndex) % 12) + 12) % 12;
}

/** Returns the calendar label stored at one COROS month-sprite file index. */
export function corosMonthLabelForSpriteIndex(
  spriteIndex: number
): string | null {
  const normalized = ((Math.trunc(spriteIndex) % 12) + 12) % 12;
  return WATCHFACE_MONTH_LABELS[normalized] ?? null;
}

/** COROS weekday sprites are indexed Monday=0 through Sunday=6. */
export function corosWeekdayIndex(jsDay: number): number {
  return (jsDay + 6) % 7;
}

interface WatchfaceTimePartDefinition {
  id: WatchfaceTimePartId;
  label: string;
  digits: {
    slot: "high" | "low";
    posKey: string;
    fontKey: string;
  }[];
}

export const WATCHFACE_TIME_PARTS: WatchfaceTimePartDefinition[] = [
  {
    id: "hours",
    label: msg("Hours"),
    digits: [
      { slot: "high", posKey: "time_hour_high_pos", fontKey: "time_hour_high_font" },
      { slot: "low", posKey: "time_hour_low_pos", fontKey: "time_hour_low_font" }
    ]
  },
  {
    id: "minutes",
    label: msg("Minutes"),
    digits: [
      { slot: "high", posKey: "time_minute_high_pos", fontKey: "time_minute_high_font" },
      { slot: "low", posKey: "time_minute_low_pos", fontKey: "time_minute_low_font" }
    ]
  },
  {
    id: "seconds",
    label: msg("Seconds"),
    digits: [
      { slot: "high", posKey: "time_second_high_pos", fontKey: "time_second_high_font" },
      { slot: "low", posKey: "time_second_low_pos", fontKey: "time_second_low_font" }
    ]
  }
];

export type WatchfaceComplicationId =
  | "heartRate"
  | "steps"
  | "calories"
  | "floors"
  | "elevation"
  | "barometer"
  | "exercise"
  | "sunrise"
  | "sunset"
  | "battery"
  | "temperature"
  | "date";

interface WatchfaceFixedMetricDefinition {
  id: WatchfaceMetricId;
  label: string;
  rectKey: string;
  /** Metrics such as Exercise split their value across multiple rectangles. */
  valueParts?: ReadonlyArray<{
    rectKey: string;
    sampleValue: string;
    maxDigits: number;
  }>;
  fontKey?: string;
  fontColorKey?: string;
  controlPrefix: string;
  sampleValue: string;
  maxDigits: number;
  center: { x: number; y: number };
}

export interface WatchfaceComplicationDefinition {
  id: WatchfaceComplicationId;
  label: string;
  controlPrefix: string;
  sampleValue: string;
  /** Controls such as sunrise use separate hour and minute rectangles. */
  valueParts?: ReadonlyArray<{
    rectSuffix: "hour" | "minute" | "integer" | "decimal";
    sampleValue: string;
  }>;
}

export const WATCHFACE_FIXED_METRICS: WatchfaceFixedMetricDefinition[] = [
  {
    id: "battery",
    label: msg("Battery data"),
    rectKey: "battery_level_rect",
    fontKey: "battery_level_font",
    fontColorKey: "battery_level_font_color",
    controlPrefix: "battery",
    sampleValue: "82",
    maxDigits: 3,
    center: { x: 0.5, y: 0.9 }
  },
  {
    id: "heartRate",
    label: msg("Heart rate"),
    // `heartreate` is the spelling used by COROS's source templates.
    rectKey: "heartreate_level_rect",
    fontKey: "heartreate_level_font",
    controlPrefix: "hr",
    sampleValue: "96",
    maxDigits: 3,
    center: { x: 0.25, y: 0.76 }
  },
  {
    id: "steps",
    label: msg("Steps"),
    rectKey: "step_rect",
    fontKey: "step_font",
    controlPrefix: "step",
    sampleValue: "8420",
    maxDigits: 5,
    center: { x: 0.73, y: 0.76 }
  },
  {
    id: "calories",
    label: msg("Calories"),
    rectKey: "kcal_rect",
    fontKey: "kcal_font",
    controlPrefix: "kcal",
    sampleValue: "534",
    maxDigits: 5,
    center: { x: 0.25, y: 0.86 }
  },
  {
    id: "exercise",
    label: msg("Exercise"),
    rectKey: "exercise_hour_rect",
    valueParts: [
      { rectKey: "exercise_hour_rect", sampleValue: "1", maxDigits: 2 },
      { rectKey: "exercise_minute_rect", sampleValue: "24", maxDigits: 2 }
    ],
    fontKey: "exercise_font",
    controlPrefix: "exercise",
    sampleValue: "1:24",
    maxDigits: 4,
    center: { x: 0.5, y: 0.8 }
  },
  {
    id: "elevation",
    label: msg("Elevation"),
    rectKey: "elevation_rect",
    fontKey: "elevation_font",
    controlPrefix: "elevation",
    sampleValue: "1284",
    maxDigits: 5,
    center: { x: 0.73, y: 0.86 }
  },
  {
    id: "temperature",
    label: msg("Temperature (watch sensor)"),
    rectKey: "temperature_rect",
    fontKey: "temperature_font",
    fontColorKey: "temperature_font_color",
    controlPrefix: "temperature",
    sampleValue: "18",
    maxDigits: 3,
    center: { x: 0.5, y: 0.7 }
  }
];

const METRIC_STUDIO_FOLDERS: Record<WatchfaceMetricId, string> = {
  battery: "cl_battery",
  heartRate: "cl_hr",
  steps: "cl_steps",
  calories: "cl_kcal",
  exercise: "cl_exercise",
  elevation: "cl_elev",
  temperature: "cl_ftemp"
};

/**
 * Experiment from July 2026, off since 2026-10-22. On a watch, weather and
 * the fixed temperature went missing while elements backed by the template's
 * own files rendered, so this flag tested whether COROS drops folders a face
 * adds: fixed temperature reused the template's digit folder with a firmware
 * tint instead of generated `cl_ftemp` sprites. Studio-made folders have
 * since rendered for every other metric (`cl_hr`, `cl_steps`, native
 * fields), so temperature draws its own sprites again and takes a font,
 * weight and Font size like them. Setting it true goes back to the template
 * digits: its size control then only scales the rect, and the editor hides
 * its font controls.
 */
export const TEMPERATURE_FONT_COMPAT = false;

function timeStudioFolder(
  part: WatchfaceTimePartId,
  slot: "high" | "low"
): string {
  if (part === "autoTime") return "cl_auto_time";
  const prefix = part === "hours" ? "h" : part === "minutes" ? "m" : "s";
  return `cl_${prefix}${slot === "high" ? "h" : "l"}`;
}

/** True when firmware lays out the complete HH:MM value inside one rectangle. */
export function hasAutoAlignedTime(
  resolution: CorosWatchfaceResolutionDetails
): boolean {
  return (
    resolution.config.watchface_time_format?.trim() === "1" &&
    parseConfigRect(resolution.config.autoalign_time_rect) !== null &&
    Boolean(resolution.config.autoalign_time_font?.trim())
  );
}

/**
 * Converts firmware's shared auto-aligned HH:MM block into the four position
 * keys used by normal digital faces. The original font and colon artwork are
 * reused, so conversion changes layout behavior without changing appearance.
 */
export function buildSeparateTimeOverrides(
  details: CorosWatchfaceTemplateDetails,
  enabled: boolean
): CorosWatchfaceConfigOverride[] {
  if (!enabled) return [];
  const overrides: CorosWatchfaceConfigOverride[] = [];
  for (const resolution of details.resolutions) {
    if (!hasAutoAlignedTime(resolution)) continue;
    const rect = parseConfigRect(resolution.config.autoalign_time_rect);
    const font = resolution.config.autoalign_time_font?.trim();
    const source = findSpriteFolder(resolution, font);
    const sample = source?.files[0];
    if (!rect || !font || !sample) continue;

    const colonValue = resolution.config.autoalign_time_colon_icon?.trim();
    const colon = colonValue
      ? resolution.icons.find(
          (icon) =>
            icon.path ===
            `${resolution.directory}/${colonValue.replace(/\\/g, "/")}`
        )
      : undefined;
    const colonWidth = colon?.width ?? 0;
    const totalWidth = sample.width * 4 + colonWidth;
    const x = Math.round((rect.x0 + rect.x1 - totalWidth) / 2);
    const y = Math.round((rect.y0 + rect.y1 - sample.height) / 2);
    const values: Record<string, string> = {
      watchface_time_format: "0",
      time_hour_high_pos: `{${x},${y}}`,
      time_hour_high_font: font,
      time_hour_low_pos: `{${x + sample.width},${y}}`,
      time_hour_low_font: font,
      time_minute_high_pos: `{${x + sample.width * 2 + colonWidth},${y}}`,
      time_minute_high_font: font,
      time_minute_low_pos: `{${x + sample.width * 3 + colonWidth},${y}}`,
      time_minute_low_font: font
    };
    if (colonValue) values.colon_icon = colonValue;
    overrides.push({ path: `${resolution.directory}/config.txt`, values });
  }
  return overrides;
}

/** Design flags that ask Studio to add a date part the template lacks. */
export const ADDED_DATE_PART_FLAGS = {
  weekday: "addWeekday",
  dateMonth: "addDateMonth",
  dateDay: "addDateDay"
} as const satisfies Record<WatchfaceDatePartId, string>;

export type WatchfaceAddedDatePartFlags = Partial<
  Record<(typeof ADDED_DATE_PART_FLAGS)[WatchfaceDatePartId], boolean>
>;

/** Font used for added weekday labels when the design names none. */
export const ADDED_WEEKDAY_FALLBACK_FONT = "Arial";

/** True when the template lays out this date part in any watch language. */
export function templateHasDatePart(
  resolution: CorosWatchfaceResolutionDetails,
  partId: WatchfaceDatePartId
): boolean {
  const group = WATCHFACE_LAYOUT_GROUPS.find((candidate) => candidate.id === partId);
  return Boolean(group && layoutGroupKeys(resolution, group).length > 0);
}

/**
 * The digit folder an added date part draws from: the template's own date
 * digits first, then the small metric fonts that official faces share with
 * their dates, then the time digits.
 */
function addedDateDigitFolder(
  resolution: CorosWatchfaceResolutionDetails
): (PreviewDigitSource & { configValue: string }) | null {
  const config = resolution.config;
  for (const key of [
    "english_date_day_font",
    "english_date_month_font",
    "battery_level_font",
    "step_font",
    "heartreate_level_font",
    "kcal_font",
    "elevation_font",
    "control_step_font",
    "time_hour_high_font",
    "time_minute_low_font",
    "autoalign_time_font"
  ]) {
    const folder = findSpriteFolder(resolution, config[key]);
    // Keep the template's own spelling (often `recovered\group-05`).
    if (folder?.kind === "digits" && folder.files.length >= 10) {
      return { ...folder, configValue: config[key]!.trim() };
    }
  }
  const folder = resolution.spriteFolders.find(
    (candidate) =>
      candidate.kind === "digits" && !candidate.aod && candidate.files.length >= 10
  );
  return folder
    ? { folder: folder.folder, kind: folder.kind, files: folder.files, configValue: folder.folder }
    : null;
}

/** Whether Studio can add this date part to a template that lacks it. */
export function canAddDatePart(
  resolution: CorosWatchfaceResolutionDetails,
  partId: WatchfaceDatePartId
): boolean {
  return !templateHasDatePart(resolution, partId) &&
    addedDateDigitFolder(resolution) !== null;
}

/**
 * Adds weekday, month and day to templates that draw none, so every face can
 * carry the full calendar. Month and day reuse a template digit folder at its
 * native size. Weekday has no label artwork to borrow: it points at the same
 * digit folder only for its canvas size and is always rendered from a font
 * (see `resolveAddedDateStyles`), exporting into its own studio folder.
 *
 * Added parts sit next to a date part the template already has; otherwise
 * they stack below the time (above it when the time sits low on the face).
 */
export function buildAddedDateOverrides(
  details: CorosWatchfaceTemplateDetails,
  flags: WatchfaceAddedDatePartFlags
): CorosWatchfaceConfigOverride[] {
  const requested = WATCHFACE_DATE_PARTS.filter(
    (part) => flags[ADDED_DATE_PART_FLAGS[part.id]] === true
  );
  if (requested.length === 0) return [];
  const overrides: CorosWatchfaceConfigOverride[] = [];
  for (const resolution of details.resolutions) {
    const parts = requested.filter((part) => canAddDatePart(resolution, part.id));
    const folder = addedDateDigitFolder(resolution);
    const sample = folder?.files[0];
    if (parts.length === 0 || !folder || !sample) continue;
    const config = resolution.config;
    const gap = Math.max(2, Math.round(sample.width / 2));
    const width = (part: WatchfaceDatePartDefinition) =>
      sample.width * (part.kind === "week" ? 3 : 2);
    // COROS dials are round: pull a rect toward the center until its corners
    // are on screen, then keep it inside the canvas.
    const dialX = resolution.width / 2;
    const dialY = resolution.height / 2;
    const dialRadius = Math.min(resolution.width, resolution.height) / 2 - 2;
    const rectValue = (x0: number, y0: number, w: number, h: number) => {
      let x = x0;
      let y = y0;
      for (let step = 0; step <= 20; step += 1) {
        const t = step / 20;
        const cx = x0 + w / 2 + (dialX - x0 - w / 2) * t;
        const cy = y0 + h / 2 + (dialY - y0 - h / 2) * t;
        const onDial = [[-1, -1], [1, -1], [-1, 1], [1, 1]].every(
          ([sx, sy]) =>
            Math.hypot(cx + (sx! * w) / 2 - dialX, cy + (sy! * h) / 2 - dialY) <= dialRadius
        );
        x = cx - w / 2;
        y = cy - h / 2;
        if (onDial) break;
      }
      x = Math.round(Math.max(0, Math.min(resolution.width - w, x)));
      y = Math.round(Math.max(0, Math.min(resolution.height - h, y)));
      return `{${x},${y},${x + Math.round(w)},${y + Math.round(h)},hcenter|vcenter}`;
    };
    const values: Record<string, string> = {};
    const place = (part: WatchfaceDatePartDefinition, value: string) => {
      values[part.rectKey] = value;
      values[part.fontKey] = folder.configValue;
    };
    const month = WATCHFACE_DATE_PARTS[1]!;
    const day = WATCHFACE_DATE_PARTS[2]!;
    const monthRect = parseConfigRect(config[month.rectKey]);
    const dayRect = parseConfigRect(config[day.rectKey]);
    const remaining = new Set(parts);

    // Complete a half-present month/day pair on the template's own row.
    if (remaining.has(day) && monthRect) {
      const h = monthRect.y1 - monthRect.y0;
      place(day, rectValue(monthRect.x1 + gap, monthRect.y0, width(day), h));
      remaining.delete(day);
    }
    if (remaining.has(month) && dayRect) {
      const h = dayRect.y1 - dayRect.y0;
      place(month, rectValue(dayRect.x0 - gap - width(month), dayRect.y0, width(month), h));
      remaining.delete(month);
    }
    const rowGap = Math.max(2, Math.round(sample.height / 4));
    const rowWidth = (row: WatchfaceDatePartDefinition[]) =>
      row.reduce((sum, part) => sum + width(part), 0) + gap * (row.length - 1);
    const placeRow = (row: WatchfaceDatePartDefinition[], x: number, y: number) => {
      for (const part of row) {
        place(part, rectValue(x, y, width(part), sample.height));
        x += width(part) + gap;
      }
    };

    // The template's own date row anchors the rest: beside it on the side
    // facing the dial center when it sits off-center, otherwise below it.
    const weekRect = parseConfigRect(config[WATCHFACE_DATE_PARTS[0]!.rectKey]);
    const templateDate = [weekRect, monthRect, dayRect].filter(
      (rect): rect is NonNullable<typeof rect> => rect !== null
    );
    if (remaining.size > 0 && templateDate.length > 0) {
      const box = {
        x0: Math.min(...templateDate.map((rect) => rect.x0)),
        y0: Math.min(...templateDate.map((rect) => rect.y0)),
        x1: Math.max(...templateDate.map((rect) => rect.x1)),
        y1: Math.max(...templateDate.map((rect) => rect.y1))
      };
      const row = [...remaining];
      const span = rowWidth(row);
      const offset = (box.x0 + box.x1) / 2 - dialX;
      const rowY = (box.y0 + box.y1) / 2 - sample.height / 2;
      if (offset > resolution.width * 0.08) {
        placeRow(row, box.x0 - gap - span, rowY);
      } else if (offset < -resolution.width * 0.08) {
        placeRow(row, box.x1 + gap, rowY);
      } else {
        const below = box.y1 + rowGap + sample.height <= resolution.height * 0.9;
        placeRow(
          row,
          (box.x0 + box.x1) / 2 - span / 2,
          below ? box.y1 + rowGap : box.y0 - rowGap - sample.height
        );
      }
      remaining.clear();
    }

    if (remaining.size > 0) {
      // No date on the face yet: stack below the time, or above it when the
      // time sits low. Weekday gets its own row; month and day share one.
      const timeBoxes = (
        [
          ["time_hour_high_pos", "time_hour_high_font"],
          ["time_hour_low_pos", "time_hour_low_font"],
          ["time_minute_high_pos", "time_minute_high_font"],
          ["time_minute_low_pos", "time_minute_low_font"]
        ] as const
      ).flatMap(([posKey, fontKey]) => {
        const pos = parseConfigPos(config[posKey]);
        const file = findSpriteFolder(resolution, config[fontKey])?.files[0];
        return pos && file
          ? [{ x0: pos.x, y0: pos.y, x1: pos.x + file.width, y1: pos.y + file.height }]
          : [];
      });
      const autoTime = hasAutoAlignedTime(resolution)
        ? parseConfigRect(config.autoalign_time_rect)
        : null;
      if (autoTime) timeBoxes.push(autoTime);
      const anchor = timeBoxes.length > 0
        ? {
            centerX: (Math.min(...timeBoxes.map((box) => box.x0)) +
              Math.max(...timeBoxes.map((box) => box.x1))) / 2,
            top: Math.min(...timeBoxes.map((box) => box.y0)),
            bottom: Math.max(...timeBoxes.map((box) => box.y1))
          }
        : {
            centerX: dialX,
            top: resolution.height * 0.62,
            bottom: resolution.height * 0.62
          };
      const rows = [
        [...remaining].filter((part) => part.kind === "week"),
        [...remaining].filter((part) => part.kind === "digits")
      ].filter((row) => row.length > 0);
      const stackHeight = rows.length * (sample.height + rowGap);
      const below = anchor.bottom + stackHeight <= resolution.height * 0.9;
      let y = below ? anchor.bottom + rowGap : anchor.top - stackHeight;
      for (const row of rows) {
        placeRow(row, anchor.centerX - rowWidth(row) / 2, y);
        y += sample.height + rowGap;
      }
    }
    overrides.push({ path: `${resolution.directory}/config.txt`, values });
  }
  return overrides;
}

/**
 * Keeps an added weekday rendered from a font. Its config points at digit
 * sprites purely for sizing, so a style without a usable font would draw (and
 * export) digits as weekday labels.
 */
export function resolveAddedDateStyles(
  styles: WatchfaceDateStyles,
  flags: WatchfaceAddedDatePartFlags,
  designFontFamily: string | undefined
): WatchfaceDateStyles {
  if (flags.addWeekday !== true) return styles;
  const weekday = styles.weekday;
  if (weekday?.fontFamily || rasterFontSupportsText(weekday?.rasterFont, "MON")) {
    return styles;
  }
  return {
    ...styles,
    weekday: {
      scale: 1,
      ...weekday,
      fontFamily: designFontFamily || ADDED_WEEKDAY_FALLBACK_FONT,
      nativeSize: weekday?.nativeSize ?? true
    }
  };
}

/** True when the template itself declares at least one seconds digit. */
export function templateHasSeconds(
  resolution: CorosWatchfaceResolutionDetails
): boolean {
  return ["time_second_high_pos", "time_second_low_pos"].some((key) =>
    Boolean(resolution.config[key]?.trim())
  );
}

/**
 * Adds seconds to templates that ship none by reusing the minute digit folder
 * (or the auto-aligned time font), so no new artwork is required. The pair is
 * centered under the minutes; its center stays put when the Seconds style is
 * scaled, so the default 50% style lands just below the time.
 */
export function buildAddedSecondsOverrides(
  details: CorosWatchfaceTemplateDetails,
  enabled: boolean
): CorosWatchfaceConfigOverride[] {
  if (!enabled) return [];
  const overrides: CorosWatchfaceConfigOverride[] = [];
  for (const resolution of details.resolutions) {
    if (templateHasSeconds(resolution)) continue;
    const config = resolution.config;
    let font: string | undefined;
    let box: { x0: number; y0: number; x1: number; y1: number } | null = null;
    const minuteHigh = parseConfigPos(config.time_minute_high_pos);
    const minuteLow = parseConfigPos(config.time_minute_low_pos);
    const minuteFont = config.time_minute_low_font?.trim() || config.time_minute_high_font?.trim();
    const minuteSample = findSpriteFolder(resolution, minuteFont)?.files[0];
    if (minuteLow && minuteFont && minuteSample) {
      font = minuteFont;
      const left = minuteHigh ?? minuteLow;
      box = {
        x0: Math.min(left.x, minuteLow.x),
        y0: Math.min(left.y, minuteLow.y),
        x1: minuteLow.x + minuteSample.width,
        y1: Math.max(left.y, minuteLow.y) + minuteSample.height
      };
    } else if (hasAutoAlignedTime(resolution)) {
      font = config.autoalign_time_font?.trim();
      box = parseConfigRect(config.autoalign_time_rect);
    }
    const sample = findSpriteFolder(resolution, font)?.files[0];
    if (!font || !box || !sample) continue;
    const centerX = Math.round((box.x0 + box.x1) / 2);
    const centerY = Math.round(
      Math.min(resolution.height - sample.height * 0.3, box.y1 + sample.height * 0.3)
    );
    const x = centerX - sample.width;
    const y = Math.round(centerY - sample.height / 2);
    overrides.push({
      path: `${resolution.directory}/config.txt`,
      values: {
        time_second_high_pos: `{${x},${y}}`,
        time_second_high_font: font,
        time_second_low_pos: `{${x + sample.width},${y}}`,
        time_second_low_font: font
      }
    });
  }
  return overrides;
}

export const WATCHFACE_COMPLICATIONS: WatchfaceComplicationDefinition[] = [
  { id: "heartRate", label: msg("Heart rate"), controlPrefix: "hr", sampleValue: "96" },
  { id: "steps", label: msg("Steps"), controlPrefix: "step", sampleValue: "8420" },
  { id: "calories", label: msg("Calories"), controlPrefix: "kcal", sampleValue: "534" },
  { id: "floors", label: msg("Floors"), controlPrefix: "floor", sampleValue: "12" },
  { id: "elevation", label: msg("Elevation"), controlPrefix: "elevation", sampleValue: "1284" },
  {
    id: "barometer",
    label: msg("Barometer"),
    controlPrefix: "barometer",
    sampleValue: "1013.2",
    valueParts: [
      { rectSuffix: "integer", sampleValue: "1013" },
      { rectSuffix: "decimal", sampleValue: "2" }
    ]
  },
  {
    id: "exercise",
    label: msg("Exercise"),
    controlPrefix: "exercise",
    sampleValue: "1:24",
    valueParts: [
      { rectSuffix: "hour", sampleValue: "1" },
      { rectSuffix: "minute", sampleValue: "24" }
    ]
  },
  {
    id: "sunrise",
    label: msg("Sunrise"),
    controlPrefix: "sunrise",
    sampleValue: "6:30",
    valueParts: [
      { rectSuffix: "hour", sampleValue: "6" },
      { rectSuffix: "minute", sampleValue: "30" }
    ]
  },
  {
    id: "sunset",
    label: msg("Sunset"),
    controlPrefix: "sunset",
    sampleValue: "19:45",
    valueParts: [
      { rectSuffix: "hour", sampleValue: "19" },
      { rectSuffix: "minute", sampleValue: "45" }
    ]
  },
  { id: "battery", label: msg("Battery"), controlPrefix: "battery", sampleValue: "82" },
  { id: "temperature", label: msg("Temperature (watch sensor)"), controlPrefix: "temperature", sampleValue: "18" }
];

/**
 * Official faces such as MAX offer the date (day number over a weekday label)
 * as one of the selectable slot's choices, through control_<language>_date_*
 * keys. Studio cannot synthesize it, so it is a choice only on faces that
 * already declare it, and it is kept out of WATCHFACE_COMPLICATIONS (the
 * choices Studio can add). The prefix makes the generic control_<prefix>_font
 * and control_<prefix>_rect lookups resolve to the day-number keys.
 */
export const CONTROL_DATE_COMPLICATION: WatchfaceComplicationDefinition = {
  id: "date",
  label: msg("Date"),
  controlPrefix: "english_date_day",
  sampleValue: "27"
};

/** Every control_<language>_date_{day,week,month}_{rect,font} declaration. */
const CONTROL_DATE_KEY_PATTERN = /^control_[a-z_]+_date_(day|week|month)_(rect|font)$/;

export type WatchfaceMetricChanges = Partial<Record<WatchfaceMetricId, boolean>>;

export interface WatchfaceMetricCapability {
  id: WatchfaceMetricId;
  label: string;
  active: boolean;
}

function fixedMetricValueParts(
  metric: WatchfaceFixedMetricDefinition
): ReadonlyArray<{ rectKey: string; sampleValue: string; maxDigits: number }> {
  return metric.valueParts ?? [{
    rectKey: metric.rectKey,
    sampleValue: metric.sampleValue,
    maxDigits: metric.maxDigits
  }];
}

/** All fixed metrics the editor can add, and whether each is already active. */
export function getFixedMetricCapabilities(
  details: CorosWatchfaceTemplateDetails
): WatchfaceMetricCapability[] {
  const resolution = pickPreviewResolution(details);
  if (!resolution) {
    return [];
  }
  return WATCHFACE_FIXED_METRICS.map((metric) => {
    const parts = fixedMetricValueParts(metric);
    return {
      id: metric.id,
      label: metric.label,
      active: parts.every(
        (part) => parseConfigRect(resolution.config[part.rectKey]) !== null
      )
    };
  });
}

/**
 * Places Studio's independent Exercise separator between the fixed hour and
 * minute rectangles. Templates without Exercise receive the same center and
 * glyph height that buildMetricOverrides uses when the metric is enabled.
 */
export function inferExerciseSeparatorStyle(
  details: CorosWatchfaceTemplateDetails,
  color = "#ffffff"
): CorosWatchfaceExerciseSeparatorStyle {
  const resolution = pickPreviewResolution(details);
  if (!resolution) {
    return {
      enabled: true,
      x: 400,
      y: 640,
      size: 64,
      scale: 1,
      color,
      artwork: null
    };
  }
  const hourRect = parseConfigRect(resolution.config.exercise_hour_rect);
  const minuteRect = parseConfigRect(resolution.config.exercise_minute_rect);
  const exerciseMetric = WATCHFACE_FIXED_METRICS.find(
    (metric) => metric.id === "exercise"
  )!;
  const sample = metricFontFolder(resolution, exerciseMetric)?.files[0];
  return {
    enabled: true,
    x: hourRect && minuteRect
      ? (hourRect.x1 + minuteRect.x0) / 2
      : Math.round(resolution.width * exerciseMetric.center.x),
    y: hourRect && minuteRect
      ? (hourRect.y0 + hourRect.y1 + minuteRect.y0 + minuteRect.y1) / 4
      : Math.round(resolution.height * exerciseMetric.center.y),
    size: Math.max(
      1,
      hourRect && minuteRect
        ? Math.max(hourRect.y1 - hourRect.y0, minuteRect.y1 - minuteRect.y0)
        : sample?.height ?? Math.round(Math.min(resolution.width, resolution.height) * 0.08)
    ),
    scale: 1,
    color,
    artwork: null
  };
}

function complicationRectKeys(
  complication: WatchfaceComplicationDefinition
): string[] {
  if (complication.id === "battery") {
    return ["control_battery_level_rect"];
  }
  return complication.valueParts
    ? complication.valueParts.map(
        ({ rectSuffix }) =>
          `control_${complication.controlPrefix}_${rectSuffix}_rect`
      )
    : [`control_${complication.controlPrefix}_rect`];
}

function complicationFontKey(
  complication: WatchfaceComplicationDefinition
): string {
  return complication.id === "battery"
    ? "control_battery_level_font"
    : `control_${complication.controlPrefix}_font`;
}

// Configs are never changed in place (overrides make new objects), so what a
// config holds is worked out once per object. Both lookups below run thousands
// of times per edit on a busy face and walk every key each time.
const usableControlSlotCache = new WeakMap<Record<string, string>, boolean>();
function hasUsableControlSlot(config: Record<string, string>): boolean {
  const cached = usableControlSlotCache.get(config);
  if (cached !== undefined) return cached;
  const usable = Object.entries(config).some(
    ([key, value]) =>
      /^rect_control\d+_pos$/.test(key) && parseConfigPos(value) !== null
  );
  usableControlSlotCache.set(config, usable);
  return usable;
}

export type WatchfaceBarometerMode = "static" | "directional";

const BAROMETER_TRENDS = ["down", "flat", "up"] as const;
type BarometerTrend = (typeof BAROMETER_TRENDS)[number];
const BAROMETER_STATIC_KEYS = [
  "control_barometer_icon",
  "control_barometer_rect"
] as const;
/** Mirrors the parser's mutually exclusive static vs directional branches. */
export function barometerDisplayModeForConfig(
  config: Record<string, string>
): WatchfaceBarometerMode {
  return Boolean(config.control_barometer_icon?.trim()) ||
    parseConfigRect(config.control_barometer_rect) !== null
    ? "static"
    : "directional";
}

function hasBarometerConfiguration(
  config: Record<string, string>,
  mode = barometerDisplayModeForConfig(config)
): boolean {
  const common =
    parseConfigPos(config.control_barometer_icon_pos) !== null &&
    Boolean(config.control_barometer_font?.trim()) &&
    Boolean(config.control_point_icon?.trim());
  return common && (mode === "static"
    ? Boolean(config.control_barometer_icon?.trim()) &&
      parseConfigRect(config.control_barometer_rect) !== null
    : BAROMETER_TRENDS.every((trend) =>
        Boolean(config[`control_barometer_${trend}_icon`]?.trim())
      ) &&
      parseConfigRect(config.control_barometer_integer_rect) !== null &&
      parseConfigRect(config.control_barometer_decimal_rect) !== null);
}

function resolutionHasControlComplication(
  resolution: CorosWatchfaceResolutionDetails,
  complication: WatchfaceComplicationDefinition
): boolean {
  if (complication.id === "barometer") {
    return hasUsableControlSlot(resolution.config) &&
      hasBarometerConfiguration(resolution.config);
  }
  return (
    hasUsableControlSlot(resolution.config) &&
    complicationRectKeys(complication).every(
      (key) => parseConfigRect(resolution.config[key]) !== null
    ) &&
    Boolean(resolution.config[complicationFontKey(complication)])
  );
}

/** Complication choices currently implemented by the effective config. */
export function getAvailableComplications(
  details: CorosWatchfaceTemplateDetails
): WatchfaceComplicationDefinition[] {
  const resolution = pickPreviewResolution(details);
  if (!resolution) {
    return [];
  }
  return [CONTROL_DATE_COMPLICATION, ...WATCHFACE_COMPLICATIONS].filter(
    (complication) =>
      resolutionHasControlComplication(resolution, complication) &&
      Boolean(
        findSpriteFolder(
          resolution,
          resolution.config[complicationFontKey(complication)]
        )
      )
  );
}

/** Whether the imported current-face config already implements one choice. */
export function hasControlComplication(
  details: CorosWatchfaceTemplateDetails,
  id: WatchfaceComplicationId
): boolean {
  const resolution = pickPreviewResolution(details);
  const complication = [CONTROL_DATE_COMPLICATION, ...WATCHFACE_COMPLICATIONS].find(
    (candidate) => candidate.id === id
  );
  return Boolean(
    resolution &&
      complication &&
      resolutionHasControlComplication(resolution, complication)
  );
}

interface ControlComplicationSelection {
  controlComplicationEnabled?: Record<string, boolean>;
  controlBarometerMode?: WatchfaceBarometerMode;
  controlBatteryEnabled?: boolean;
  controlSunriseEnabled?: boolean;
  controlSunsetEnabled?: boolean;
  controlFloorEnabled?: boolean;
  controlTemperatureEnabled?: boolean;
}

/**
 * The selectable-slot choices the editor lists in the current face: every
 * choice Studio can add, led by the date when the face declares it (the
 * official preview shows the date there, so it is also the default).
 */
export function watchfaceComplicationChoices(
  details: CorosWatchfaceTemplateDetails
): WatchfaceComplicationDefinition[] {
  // Studio doesn't add the barometer: it's a choice only where the template
  // already has one.
  const choices = hasControlComplication(details, "barometer")
    ? WATCHFACE_COMPLICATIONS
    : WATCHFACE_COMPLICATIONS.filter((complication) => complication.id !== "barometer");
  return hasControlComplication(details, "date")
    ? [CONTROL_DATE_COMPLICATION, ...choices]
    : choices;
}

function legacyControlComplicationSetting(
  design: ControlComplicationSelection,
  id: WatchfaceComplicationId
): boolean | undefined {
  switch (id) {
    case "battery":
      return design.controlBatteryEnabled;
    case "sunrise":
      return design.controlSunriseEnabled;
    case "sunset":
      return design.controlSunsetEnabled;
    case "floors":
      return design.controlFloorEnabled;
    case "temperature":
      return design.controlTemperatureEnabled;
    default:
      return undefined;
  }
}

/**
 * Resolves the primary selectable toggle. New per-component state wins, old
 * saved-project flags remain compatible, and otherwise the imported config is
 * the default: configured choices on, missing choices off.
 */
export function isControlComplicationEnabled(
  details: CorosWatchfaceTemplateDetails,
  design: ControlComplicationSelection,
  id: WatchfaceComplicationId
): boolean {
  const configured = design.controlComplicationEnabled?.[id];
  if (configured !== undefined) {
    return configured;
  }
  const legacy = legacyControlComplicationSetting(design, id);
  return legacy ?? hasControlComplication(details, id);
}

/** Whether the current-face config actually declares Battery as a selector choice. */
export function hasControlBattery(
  details: CorosWatchfaceTemplateDetails
): boolean {
  return hasControlComplication(details, "battery");
}

/**
 * Removes control-battery from the firmware selector without affecting the
 * fixed icon on the main face. Official faces omit every battery key from
 * their AOD, so the fixed battery keys are dropped from AODconfig.txt too.
 * The low-power battery icon (battery_icon_lowpower) is tied to the selectable
 * battery, so it is dropped from the current face as well when control-battery
 * is disabled. PACE Pro W332 firmware also keeps the blank Battery selector
 * entry while the shared control-slot Bluetooth or Do Not Disturb declarations
 * remain, so those coupled keys must be removed from both configs too.
 */
export function buildControlBatteryVisibilityOverrides(
  details: CorosWatchfaceTemplateDetails,
  enabled: boolean | undefined
): CorosWatchfaceConfigOverride[] {
  if (enabled ?? hasControlBattery(details)) return [];
  return details.resolutions.flatMap((resolution) =>
    [
      { fileName: "config.txt", config: resolution.config },
      { fileName: "AODconfig.txt", config: resolution.aodConfig }
    ].flatMap(({ fileName, config }) => {
      const values = Object.fromEntries(
        Object.keys(config)
          .filter(
            (key) =>
              key.startsWith("control_battery_") ||
              key.startsWith("control_bluetooth_") ||
              key.startsWith("control_no_disturb_") ||
              key === "battery_icon_lowpower" ||
              (fileName === "AODconfig.txt" && key.startsWith("battery_"))
          )
          .map((key) => [key, COROS_CONFIG_DELETE_VALUE])
      );
      return Object.keys(values).length > 0
        ? [{ path: `${resolution.directory}/${fileName}`, values }]
        : [];
    })
  );
}

/**
 * Removes selectable complications (Sunrise/Sunset/Floors/Temperature) from
 * the firmware selector entirely by deleting every control_<prefix>_ key from
 * both the current-face and AOD configs. Temperature exclusion additionally
 * requires the compose pipeline to skip its control-slot synthesis, which can
 * append keys the template never declared.
 */
export function buildControlComplicationVisibilityOverrides(
  details: CorosWatchfaceTemplateDetails,
  design: {
    controlSunriseEnabled?: boolean;
    controlSunsetEnabled?: boolean;
    controlFloorEnabled?: boolean;
    controlTemperatureEnabled?: boolean;
  }
): CorosWatchfaceConfigOverride[] {
  const disabledPrefixes = [
    ...(design.controlSunriseEnabled === false ? ["control_sunrise_"] : []),
    ...(design.controlSunsetEnabled === false ? ["control_sunset_"] : []),
    ...(design.controlFloorEnabled === false ? ["control_floor_"] : []),
    ...(design.controlTemperatureEnabled === false
      ? ["control_temperature_"]
      : [])
  ];
  if (disabledPrefixes.length === 0) return [];
  return details.resolutions.flatMap((resolution) =>
    [
      { fileName: "config.txt", config: resolution.config },
      { fileName: "AODconfig.txt", config: resolution.aodConfig }
    ].flatMap(({ fileName, config }) => {
      const values = Object.fromEntries(
        Object.keys(config)
          .filter((key) =>
            disabledPrefixes.some((prefix) => key.startsWith(prefix))
          )
          .map((key) => [key, COROS_CONFIG_DELETE_VALUE])
      );
      return Object.keys(values).length > 0
        ? [{ path: `${resolution.directory}/${fileName}`, values }]
        : [];
    })
  );
}

const COMPLICATION_ICON_NAMES: Record<WatchfaceComplicationId, string[]> = {
  heartRate: ["hr.png", "heart_rate.png", "heartrate.png"],
  steps: ["step.png", "steps.png"],
  calories: ["kcal.png", "calorie.png", "calories.png"],
  floors: ["floor.png", "floors.png"],
  elevation: ["elevation.png", "altitude.png"],
  barometer: [],
  exercise: ["exercise.png", "workout.png", "sport.png"],
  sunrise: ["sunrise.png"],
  sunset: ["sunset.png"],
  battery: ["battery.png"],
  date: [],
  temperature: ["temperature.png", "temp.png"]
};

function barometerTrendIconRelativePath(trend: BarometerTrend): string {
  return `icon/coroslink_barometer_${trend}.png`;
}

const BAROMETER_ICON_RELATIVE_PATH = "icon/coroslink_barometer.png";
const BAROMETER_POINT_ICON_RELATIVE_PATH =
  "icon/coroslink_control_point.png";
/** The colon Studio gives a time it adds to the selectable slot (sunrise, sunset, exercise). */
const CONTROL_COLON_ICON_RELATIVE_PATH = "icon/coroslink_control_colon.png";

function firstControlRect(config: Record<string, string>): string | undefined {
  return Object.entries(config).find(
    ([key, value]) =>
      /^control_[a-z0-9_]+_rect$/.test(key) &&
      parseConfigRect(value) !== null
  )?.[1];
}

/**
 * Pressure needs four integer digits plus a decimal digit. Prefer the widest
 * existing selectable value slot and ignore stale barometer rectangles from
 * earlier experiments, which may be too narrow to fit even one glyph.
 */
function widestNonBarometerControlRect(
  config: Record<string, string>
): string | undefined {
  return Object.entries(config)
    .filter(
      ([key, value]) =>
        /^control_[a-z0-9_]+_rect$/.test(key) &&
        !key.startsWith("control_barometer_") &&
        parseConfigRect(value) !== null
    )
    .sort((left, right) => {
      const leftRect = parseConfigRect(left[1])!;
      const rightRect = parseConfigRect(right[1])!;
      return (rightRect.x1 - rightRect.x0) - (leftRect.x1 - leftRect.x0);
    })[0]?.[1];
}

function fallbackControlRect(
  resolution: CorosWatchfaceResolutionDetails,
  config: Record<string, string>,
  aod: boolean
): string {
  const existing = firstControlRect(config);
  if (existing) {
    return existing;
  }
  const digitFolder = resolution.spriteFolders.find(
    (folder) => folder.kind === "digits" && folder.aod === aod
  ) ?? resolution.spriteFolders.find((folder) => folder.kind === "digits");
  const height = Math.max(
    1,
    digitFolder?.files[0]?.height ?? Math.round(resolution.height * 0.07)
  );
  const width = Math.max(height * 4, Math.round(resolution.width * 0.25));
  const x0 = Math.round((resolution.width - width) / 2);
  const y0 = Math.round(resolution.height * 0.72);
  return `{${x0},${y0},${x0 + width},${y0 + height},hcenter|vcenter}`;
}

/**
 * Splits the slot's box into a value's two parts sized for its digits: the
 * leading part `leading` digits wide, a half-digit gap for the colon or point,
 * then the trailing part, starting at the box's left or past the icon. Each
 * part holds its digits against the separator. Null when the box can't be read.
 */
function splitControlRectForDigits(
  value: string,
  digitWidth: number,
  leading: number,
  trailing: number,
  /** Where the value starts; past the icon when the icon sits in the box. */
  startX?: number
): { hour: string; minute: string } | null {
  const parsed = parseConfigRect(value);
  if (!parsed || !(digitWidth > 0)) return null;
  const rect = { ...parsed, x0: Math.max(parsed.x0, Math.round(startX ?? parsed.x0)) };
  const suffix =
    value.match(
      /^\{\s*-?\d+\s*,\s*-?\d+\s*,\s*-?\d+\s*,\s*-?\d+\s*((?:,[^}]*)?)\}$/
    )?.[1] || ",hcenter|vcenter";
  const gap = Math.max(2, Math.round(digitWidth * 0.5));
  const leadEnd = rect.x0 + Math.round(digitWidth * leading);
  const trailStart = leadEnd + gap;
  return {
    hour: alignConfigRectValue(`{${rect.x0},${rect.y0},${leadEnd},${rect.y1}${suffix}}`, "right"),
    minute: alignConfigRectValue(`{${trailStart},${rect.y0},${trailStart + Math.round(digitWidth * trailing)},${rect.y1}${suffix}}`, "left")
  };
}

function splitControlRect(
  value: string,
  leadingRatio = 0.5
): { hour: string; minute: string } | null {
  const rect = parseConfigRect(value);
  if (!rect) {
    return null;
  }
  const gap = Math.max(1, Math.round((rect.x1 - rect.x0) * 0.04));
  const middle = Math.round(
    rect.x0 + (rect.x1 - rect.x0) * leadingRatio
  );
  const suffix =
    value.match(
      /^\{\s*-?\d+\s*,\s*-?\d+\s*,\s*-?\d+\s*,\s*-?\d+\s*((?:,[^}]*)?)\}$/
    )?.[1] || ",hcenter|vcenter";
  // Each half holds its digits against the separator (6:30, 1013.2), not in
  // its own middle, which left them adrift either side of the colon or point.
  return {
    hour: alignConfigRectValue(`{${rect.x0},${rect.y0},${middle - gap},${rect.y1}${suffix}}`, "right"),
    minute: alignConfigRectValue(`{${middle + gap},${rect.y0},${rect.x1},${rect.y1}${suffix}}`, "left")
  };
}

/** The widest digit of the slot's font (0 when it has none). */
function controlDigitWidth(
  resolution: CorosWatchfaceResolutionDetails,
  config: Record<string, string>,
  fontKey: string
): number {
  const files = findSpriteFolder(resolution, config[fontKey])?.files.slice(0, 10) ?? [];
  return files.length ? Math.max(...files.map((file) => file.width)) : 0;
}

function fallbackControlFont(
  resolution: CorosWatchfaceResolutionDetails,
  config: Record<string, string>,
  aod: boolean
): string | undefined {
  const configured = Object.entries(config).find(
    ([key, value]) =>
      /^control_[a-z0-9_]+_font$/.test(key) &&
      Boolean(findSpriteFolder(resolution, value))
  )?.[1];
  if (configured) {
    return configured;
  }
  return (
    resolution.spriteFolders.find(
      (folder) => folder.kind === "digits" && folder.aod === aod
    ) ?? resolution.spriteFolders.find((folder) => folder.kind === "digits")
  )?.folder.replace(/\//g, "\\");
}

function fallbackBarometerControlRect(
  resolution: CorosWatchfaceResolutionDetails,
  config: Record<string, string>,
  aod: boolean
): string {
  const candidate = widestNonBarometerControlRect(config) ??
    fallbackControlRect(resolution, config, aod);
  const rect = parseConfigRect(candidate);
  if (!rect) return candidate;
  const fontPath = config.control_barometer_font ||
    fallbackControlFont(resolution, config, aod);
  const digit = findSpriteFolder(resolution, fontPath)?.files[0];
  if (!digit) return candidate;

  // 1013.2 needs five digits and a point-sized gap. Expanding around the
  // imported slot center avoids emitting rectangles narrower than the glyphs.
  const minimumWidth = digit.width * 5 +
    Math.max(1, Math.round(digit.width * 0.45));
  const currentWidth = rect.x1 - rect.x0;
  if (currentWidth >= minimumWidth) return candidate;
  const center = (rect.x0 + rect.x1) / 2;
  const x0 = Math.round(center - minimumWidth / 2);
  const suffix =
    candidate.match(
      /^\{\s*-?\d+\s*,\s*-?\d+\s*,\s*-?\d+\s*,\s*-?\d+\s*((?:,[^}]*)?)\}$/
    )?.[1] || ",hcenter|vcenter";
  return `{${x0},${rect.y0},${x0 + minimumWidth},${rect.y1}${suffix}}`;
}

function fallbackControlIconPosition(
  config: Record<string, string>,
  rectValue: string
): string {
  const existing = Object.entries(config).find(
    ([key, value]) =>
      /^control_[a-z0-9_]+_icon_pos$/.test(key) &&
      parseConfigPos(value) !== null
  )?.[1];
  if (existing) {
    return existing;
  }
  const rect = parseConfigRect(rectValue);
  return rect ? `{${rect.x0},${rect.y0}}` : "{0,0}";
}

function fallbackStandaloneStatusIconPosition(
  resolution: CorosWatchfaceResolutionDetails,
  configKey: string,
  replacement: { width: number; height: number },
  nativeScale: number
): string {
  const width = Math.max(1, Math.round(replacement.width * nativeScale));
  const margin = Math.max(0, Math.round(Math.min(
    resolution.width,
    resolution.height
  ) * 0.08));
  const x = configKey.startsWith("no_disturb_") || configKey === "sleep_mode_icon"
    ? Math.max(0, resolution.width - margin - width)
    : margin;
  return `{${x},${margin}}`;
}

function complicationIconPath(
  resolution: CorosWatchfaceResolutionDetails,
  complication: WatchfaceComplicationDefinition
): string | undefined {
  const names = COMPLICATION_ICON_NAMES[complication.id];
  const icon = resolution.icons.find((candidate) =>
    names.includes(candidate.path.split("/").at(-1)?.toLowerCase() ?? "")
  );
  return icon?.path
    .replace(`${resolution.directory}/`, "")
    .replace(/\//g, "\\");
}

/**
 * Where a value Studio lays out starts: at least a gap past the right of
 * its icon when the icon is to its left, else the box's left.
 */
function controlValueStart(
  resolution: CorosWatchfaceResolutionDetails,
  config: Record<string, string>,
  complication: WatchfaceComplicationDefinition,
  baseRect: string
): number | undefined {
  const rect = parseConfigRect(baseRect);
  if (!rect) return undefined;
  const iconKey = `control_${complication.controlPrefix}_icon`;
  const iconPos = parseConfigPos(config[`${iconKey}_pos`]) ??
    parseConfigPos(fallbackControlIconPosition(config, baseRect));
  const iconValue = (config[iconKey] || complicationIconPath(resolution, complication))
    ?.replace(/\\/g, "/").replace(/^\.\//, "");
  const iconFile = iconValue
    ? resolution.icons.find((icon) => icon.path === `${resolution.directory}/${iconValue}`)
    : undefined;
  // Studio's own icons (the barometer's, and the defaults it gives other types)
  // are drawn at the slot's icon size.
  const iconWidth = iconFile?.width ??
    (complication.id === "barometer" || iconValue ? virtualControlIconCanvasSize(resolution).width : 0);
  if (!iconPos || iconWidth <= 0) return undefined;
  // An icon to the right of the value leaves its start alone. One to the left
  // (in the box, or just before it at another choice's icon place) keeps the
  // value about a third of the icon's width clear of it.
  if (iconPos.x >= rect.x1) return undefined;
  return Math.max(rect.x0, iconPos.x + iconWidth + Math.max(4, Math.round(iconWidth * 0.35)));
}

function addMissingControlComplication(
  resolution: CorosWatchfaceResolutionDetails,
  config: Record<string, string>,
  complication: WatchfaceComplicationDefinition,
  _barometerMode: WatchfaceBarometerMode | undefined,
  aod: boolean
): Record<string, string> {
  const values: Record<string, string> = {};
  // A time (hours and minutes) needs the colon (also where the template
  // has the time's own rects but no colon) between them; the watch draws
  // none unless the face names one.
  if (
    complication.valueParts?.some((part) => part.rectSuffix === "hour") &&
    !config.control_colon_icon?.trim()
  ) {
    values.control_colon_icon = CONTROL_COLON_ICON_RELATIVE_PATH.replace(/\//g, "\\");
  }
  // A type with no picture of its own gets Studio's (hiding it leaves the value
  // alone again). Where the template already places the value, the icon goes
  // where the slot's other icons sit, else just left of the value.
  const studioIconKey = `control_${complication.controlPrefix}_icon`;
  if (
    (STUDIO_CONTROL_ICON_PREFIXES as readonly string[]).includes(complication.controlPrefix) &&
    !config[studioIconKey]?.trim() &&
    !complicationIconPath(resolution, complication)
  ) {
    values[studioIconKey] = studioControlIconRelativePath(complication.controlPrefix).replace(/\//g, "\\");
    const firstRect = parseConfigRect(config[complicationRectKeys(complication)[0] ?? ""]);
    if (firstRect && !parseConfigPos(config[`${studioIconKey}_pos`])) {
      const otherIcon = Object.entries(config).find(
        ([key, value]) => /^control_[a-z0-9_]+_icon_pos$/.test(key) && parseConfigPos(value) !== null
      )?.[1];
      const size = virtualControlIconCanvasSize(resolution);
      values[`${studioIconKey}_pos`] = otherIcon ?? `{${Math.round(firstRect.x0 - size.width - Math.max(4, size.width * 0.35))},${Math.round((firstRect.y0 + firstRect.y1 - size.height) / 2)}}`;
    }
  }
  if (
    complication.id !== "barometer" &&
    hasUsableControlSlot(config) &&
    Boolean(config[complicationFontKey(complication)]) &&
    complicationRectKeys(complication).every(
      (key) => parseConfigRect(config[key]) !== null
    )
  ) {
    return values;
  }
  if (!hasUsableControlSlot(config)) {
    values.rect_control1_pos = "{0,0}";
  }

  const baseRect = complication.id === "barometer"
    ? fallbackBarometerControlRect(resolution, config, aod)
    : fallbackControlRect(resolution, config, aod);
  const fontKey = complicationFontKey(complication);
  if (!config[fontKey]) {
    const font = fallbackControlFont(resolution, config, aod);
    if (font) {
      values[fontKey] = font;
    }
  }
  const fontColorKey = `${fontKey}_color`;
  if (!Object.prototype.hasOwnProperty.call(config, fontColorKey)) {
    values[fontColorKey] = "";
  }

  const iconPositionKey = `control_${complication.controlPrefix}_icon_pos`;
  const iconKey = `control_${complication.controlPrefix}_icon`;
  // The value starts past its icon, which sits at the box's top left.
  const valueStart = controlValueStart(resolution, { ...config, ...values }, complication, baseRect);
  if (complication.id === "barometer") {
    // COROS's compiler fails on the static branch (one icon and one rectangle), so
    // only the directional branch is ever written; a static template is converted.
    for (const key of BAROMETER_STATIC_KEYS) {
      if (Object.prototype.hasOwnProperty.call(config, key)) {
        values[key] = COROS_CONFIG_DELETE_VALUE;
      }
    }
    if (
      parseConfigRect(config.control_barometer_integer_rect) === null ||
      parseConfigRect(config.control_barometer_decimal_rect) === null
    ) {
      // Four digits (1013), the point, one decimal.
      const splitRect = splitControlRectForDigits(baseRect, controlDigitWidth(resolution, { ...config, ...values }, fontKey), 4, 1, valueStart) ??
        splitControlRect(baseRect, 0.78) ?? {
        hour: baseRect,
        minute: baseRect
      };
      values.control_barometer_integer_rect = splitRect.hour;
      values.control_barometer_decimal_rect = splitRect.minute;
    }
    for (const trend of BAROMETER_TRENDS) {
      const trendKey = `control_barometer_${trend}_icon`;
      if (!config[trendKey]) {
        values[trendKey] = barometerTrendIconRelativePath(trend).replace(
          /\//g,
          "\\"
        );
      }
    }
    if (!config.control_point_icon?.trim()) {
      values.control_point_icon = BAROMETER_POINT_ICON_RELATIVE_PATH.replace(
        /\//g,
        "\\"
      );
    }
    if (!parseConfigPos(config[iconPositionKey])) {
      values[iconPositionKey] = fallbackControlIconPosition(config, baseRect);
    }
    return values;
  }

  const rectKeys = complicationRectKeys(complication);
  // Two digits each side of the colon (19:45).
  const splitRect = complication.valueParts
    ? splitControlRectForDigits(baseRect, controlDigitWidth(resolution, { ...config, ...values }, fontKey), 2, 2, valueStart) ??
      splitControlRect(baseRect, 0.5)
    : null;
  for (const [index, key] of rectKeys.entries()) {
    if (parseConfigRect(config[key])) {
      continue;
    }
    values[key] =
      splitRect && index === 0
        ? splitRect.hour
        : splitRect && index === 1
          ? splitRect.minute
          : baseRect;
  }

  const iconPath = complicationIconPath(resolution, complication);
  if (complication.id === "battery") {
    const directoryKey = "control_battery_icon_dir";
    if (!config[directoryKey]) {
      const batteryFolder = resolution.spriteFolders.find(
        (folder) =>
          folder.kind === "state" &&
          /(^|\\)(control_)?battery$/i.test(
            folder.folder.replace(/\//g, "\\")
          )
      );
      if (batteryFolder) {
        values[directoryKey] = batteryFolder.folder.replace(/\//g, "\\");
      }
    }
  } else if (!config[iconKey] && iconPath) {
    values[iconKey] = iconPath;
  }
  if (
    (config[iconKey] || values[iconKey] || iconPath || complication.id === "battery") &&
    !parseConfigPos(config[iconPositionKey]) &&
    !values[iconPositionKey]
  ) {
    values[iconPositionKey] = fallbackControlIconPosition(config, baseRect);
  }

  if (
    complication.id === "temperature" &&
    !config.control_temperature_negative_sign_icon &&
    config.control_negative_sign_icon
  ) {
    values.control_temperature_negative_sign_icon =
      config.control_negative_sign_icon;
  }
  return values;
}

/**
 * Produces the complete selectable-control lifecycle for every supported
 * component: missing enabled choices are synthesized, while disabled choices
 * have every related declaration deleted from current and AOD configs.
 */
export function buildControlComplicationConfigurationOverrides(
  details: CorosWatchfaceTemplateDetails,
  design: ControlComplicationSelection
): CorosWatchfaceConfigOverride[] {
  return details.resolutions.flatMap((resolution) =>
    [
      { fileName: "config.txt", config: resolution.config, aod: false },
      { fileName: "AODconfig.txt", config: resolution.aodConfig, aod: true }
    ].flatMap(({ fileName, config, aod }) => {
      const canAdd =
        !aod ||
        hasUsableControlSlot(config);
      const values: Record<string, string> = {};
      for (const complication of watchfaceComplicationChoices(details)) {
        const enabled = isControlComplicationEnabled(
          details,
          design,
          complication.id
        );
        if (complication.id === "date") {
          // Never synthesized; disabling drops every language's date keys.
          if (!enabled) {
            for (const key of Object.keys(config)) {
              if (CONTROL_DATE_KEY_PATTERN.test(key)) {
                values[key] = COROS_CONFIG_DELETE_VALUE;
              }
            }
          }
          continue;
        }
        if (enabled && canAdd) {
          Object.assign(
            values,
            addMissingControlComplication(
              resolution,
              { ...config, ...values },
              complication,
              design.controlBarometerMode,
              aod
            )
          );
          continue;
        }
        if (enabled) {
          continue;
        }
        const prefix = `control_${complication.controlPrefix}_`;
        for (const key of Object.keys(config)) {
          if (key.startsWith(prefix)) {
            values[key] = COROS_CONFIG_DELETE_VALUE;
          }
        }
        if (
          complication.id === "barometer" &&
          config.control_point_icon
            ?.trim()
            .replace(/\\/g, "/")
            .replace(/^\.\//, "") === BAROMETER_POINT_ICON_RELATIVE_PATH
        ) {
          values.control_point_icon = COROS_CONFIG_DELETE_VALUE;
        }
        if (complication.id === "battery") {
          for (const key of Object.keys(config)) {
            if (
              key.startsWith("control_bluetooth_") ||
              key.startsWith("control_no_disturb_") ||
              key === "battery_icon_lowpower" ||
              (aod && key.startsWith("battery_"))
            ) {
              values[key] = COROS_CONFIG_DELETE_VALUE;
            }
          }
        }
      }
      return Object.keys(values).length > 0
        ? [{ path: `${resolution.directory}/${fileName}`, values }]
        : [];
    })
  );
}

/** Reasserts disabled-component deletion after later asset/style overrides. */
export function buildDisabledControlComplicationOverrides(
  details: CorosWatchfaceTemplateDetails,
  design: ControlComplicationSelection
): CorosWatchfaceConfigOverride[] {
  return buildControlComplicationConfigurationOverrides(details, design)
    .map(({ path, values }) => ({
      path,
      values: Object.fromEntries(
        Object.entries(values).filter(
          ([, value]) => value === COROS_CONFIG_DELETE_VALUE
        )
      )
    }))
    .filter(({ values }) => Object.keys(values).length > 0);
}

/** Moves selectable-control icons independently from their value rectangles. */
export function buildControlIconPositionOverrides(
  details: CorosWatchfaceTemplateDetails,
  offsets: Record<string, { dx: number; dy: number }>
): CorosWatchfaceConfigOverride[] {
  const base = pickPreviewResolution(details);
  if (!base) {
    return [];
  }
  return details.resolutions.flatMap((resolution) => {
    const scale = resolution.width / base.width;
    const values: Record<string, string> = {};
    for (const complication of WATCHFACE_COMPLICATIONS) {
      const offset = offsets[complication.id];
      if (!offset) {
        continue;
      }
      const key = `control_${complication.controlPrefix}_icon_pos`;
      const position = parseConfigPos(resolution.config[key]);
      if (!position) {
        continue;
      }
      const dx = Math.round(offset.dx * scale);
      const dy = Math.round(offset.dy * scale);
      values[key] = `{${position.x + dx},${position.y + dy}}`;
    }
    return Object.keys(values).length > 0
      ? [{ path: `${resolution.directory}/config.txt`, values }]
      : [];
  });
}

/**
 * Every `control_*` child coordinate is relative to `rect_controlN_pos`, and
 * stock templates keep both the origin and children non-negative. Layout or
 * icon drags can make either side negative, which is unproven on-watch (COROS's
 * pipeline may clamp or drop the whole control). This rewrites the merged
 * export overrides so the origin and children share the offset safely:
 * absolute screen positions are unchanged while both stay non-negative
 * whenever the control itself remains within the screen's positive space.
 */
export function rebaseNegativeControlChildren(
  details: CorosWatchfaceTemplateDetails,
  overrides: CorosWatchfaceConfigOverride[]
): CorosWatchfaceConfigOverride[] {
  const rebaseGroups: CorosWatchfaceConfigOverride[] = [];
  for (const resolution of details.resolutions) {
    const path = `${resolution.directory}/config.txt`;
    const overridden = overrides.find((entry) => entry.path === path)?.values;
    const effective: Record<string, string> = {
      ...resolution.config,
      ...(overridden ?? {})
    };
    const originKey = Object.keys(effective).find((key) =>
      /^rect_control\d+_pos$/.test(key)
    );
    const origin = parseConfigPos(originKey ? effective[originKey] : undefined);
    if (!originKey || !origin) {
      continue;
    }
    const childKeys = Object.keys(effective).filter(
      (key) =>
        /^control_[a-z0-9_]+_(icon_pos|rect)$/.test(key) &&
        offsetConfigValue(effective[key]!, 0, 0) !== null
    );
    let minX = Number.POSITIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    for (const key of childKeys) {
      const pos = parseConfigPos(effective[key]);
      const rect = pos ? null : parseConfigRect(effective[key]);
      const x = pos?.x ?? rect?.x0;
      const y = pos?.y ?? rect?.y0;
      if (x === undefined || y === undefined) {
        continue;
      }
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
    }
    if (!Number.isFinite(minX) || !Number.isFinite(minY)) {
      continue;
    }

    const safeOrigin = (originValue: number, minimumChild: number): number => {
      const minimumAbsolute = originValue + minimumChild;
      // When the absolute control is already partly off-screen, preserving its
      // position and making both values non-negative is mathematically
      // impossible. Preserve the position and retain the non-negative child.
      if (minimumAbsolute < 0) {
        return minimumAbsolute;
      }
      return Math.min(Math.max(originValue, 0), minimumAbsolute);
    };
    const originX = safeOrigin(origin.x, minX);
    const originY = safeOrigin(origin.y, minY);
    const shiftX = origin.x - originX;
    const shiftY = origin.y - originY;
    if (shiftX === 0 && shiftY === 0) {
      continue;
    }
    const values: Record<string, string> = {
      [originKey]: `{${originX},${originY}}`
    };
    for (const key of childKeys) {
      const shifted = offsetConfigValue(effective[key]!, shiftX, shiftY);
      if (shifted !== null) {
        values[key] = shifted;
      }
    }
    rebaseGroups.push({ path, values });
  }
  return rebaseGroups.length > 0
    ? mergeConfigOverrides(overrides, rebaseGroups)
    : overrides;
}

function controlTemperatureFontFolder(
  resolution: CorosWatchfaceResolutionDetails
): PreviewDigitSource | null {
  for (const key of [
    "control_temperature_font",
    "control_step_font",
    "time_second_high_font",
    "time_hour_high_font"
  ]) {
    const folder = findSpriteFolder(resolution, resolution.config[key]);
    if (folder) {
      return folder;
    }
  }
  const folder = resolution.spriteFolders.find(
    (candidate) => candidate.kind === "digits" && !candidate.aod
  );
  return folder
    ? { folder: folder.folder, kind: folder.kind, files: folder.files }
    : null;
}

/** Configures temperature for the selectable control slot, not the fixed block. */
export function buildControlTemperatureOverrides(
  details: CorosWatchfaceTemplateDetails,
  style: WatchfaceMetricSpriteStyle,
  useStudioFolder = false
): CorosWatchfaceConfigOverride[] {
  return details.resolutions.flatMap((resolution) => {
    const hasControlSlot = hasUsableControlSlot(resolution.config);
    const source = controlTemperatureFontFolder(resolution);
    if (!hasControlSlot || !source) {
      return [];
    }
    const ratio = resolution.width / 416;
    const defaultRect = resolution.config.control_step_rect ||
      `{${Math.round(35 * ratio)},0,${Math.round(145 * ratio)},${Math.round(35 * ratio)},hcenter|vcenter}`;
    const baseRect = resolution.config.control_temperature_rect || defaultRect;
    const values: Record<string, string> = {
      control_temperature_rect:
        scaleConfigRectValue(baseRect, style.scale) ?? defaultRect,
      control_temperature_font: useStudioFolder ? "cl_ctemp" : source.folder
    };
    if (style.color) {
      values.control_temperature_font_color = configHexColor(style.color);
    }
    const negative = resolution.config.control_negative_sign_icon ||
      resolution.icons.find((icon) => /negative/i.test(icon.path))?.path
        .slice(`${resolution.directory}/`.length)
        .replace(/\//g, "\\");
    if (negative) {
      values.control_negative_sign_icon = negative;
      if (
        Object.prototype.hasOwnProperty.call(
          resolution.config,
          "control_temperature_negative_sign_icon"
        )
      ) {
        values.control_temperature_negative_sign_icon = negative;
      }
    }
    const temperatureIcon = resolution.config.control_temperature_icon ||
      resolution.icons.find((icon) => /(?:temperature|temp)/i.test(icon.path))?.path
        .slice(`${resolution.directory}/`.length)
        .replace(/\//g, "\\");
    if (temperatureIcon) {
      values.control_temperature_icon = temperatureIcon;
      values.control_temperature_icon_pos =
        resolution.config.control_temperature_icon_pos ||
        `{${Math.round(5 * ratio)},${Math.round(4 * ratio)}}`;
    }
    return [{ path: `${resolution.directory}/config.txt`, values }];
  });
}

/** Generates the ten selectable-temperature digits in an isolated folder. */
export async function buildControlTemperatureSpriteReplacements(
  details: CorosWatchfaceTemplateDetails,
  style: WatchfaceMetricSpriteStyle,
  fontFamily: string,
  loadAssets: WatchfaceAssetLoader,
  typography: WatchfaceTypography = {},
  /**
   * The temperature's own Tint color, the only color that recolors a PNG font
   * that keeps its own colors. An unstyled temperature still draws in the
   * digit color (`style.color`), but leaves such a font as it is, as in the preview.
   */
  tintColor?: string
): Promise<CorosWatchfaceAssetReplacement[]> {
  const jobs: Array<{
    source: CorosWatchfaceSpriteFile;
    path: string;
    digit: number;
    width: number;
    height: number;
    create: boolean;
  }> = [];
  for (const resolution of details.resolutions) {
    const source = controlTemperatureFontFolder(resolution);
    if (!source) continue;
    const scale = normalizeSpriteScale(style.scale);
    source.files.slice(0, 10).forEach((file, digit) => {
      const path = `${resolution.directory}/cl_ctemp/${String(digit).padStart(2, "0")}.png`;
      jobs.push({
        source: file,
        path,
        digit,
        width: Math.max(1, Math.round(file.width * scale)),
        height: Math.max(1, Math.round(file.height * scale)),
        create: !resolution.spriteFolders.some((folder) =>
          folder.files.some((candidate) => candidate.path === path)
        )
      });
    });
  }
  const selectedFont = style.fontFamily ?? fontFamily;
  const spriteTypography = resolveWatchfaceComponentTypography(typography, { ...style, color: tintColor });
  const rasterized = shouldRenderWatchfaceText("0123456789", selectedFont, spriteTypography);
  const assets = rasterized
    ? []
    : await loadAssets([...new Set(jobs.map((job) => job.source.path))]);
  const byPath = new Map(assets.map((asset) => [asset.path, asset]));
  return Promise.all(jobs.map(async (job) => {
    const rendered = rasterized
      ? await renderWatchfaceTextSprite(
          String(job.digit), job.width, job.height, selectedFont,
          style.color ?? "#ffffff", spriteTypography
        )
      : await resizeAndTintSprite(
          byPath.get(job.source.path)?.dataUrl ?? "",
          job.width,
          job.height,
          style.color
        );
    return {
      path: job.path,
      create: job.create,
      dataUrl: await spaceWatchfaceGlyph(await rotateSpriteInCanvas(
        rendered, job.width, job.height, style.rotation
      ), spriteTypography.letterSpacing)
    };
  }));
}

/** Applies one isolated digit style to every implemented selectable value. */
export function buildSelectableMetricStyleOverrides(
  details: CorosWatchfaceTemplateDetails,
  style: WatchfaceMetricSpriteStyle,
  useStudioFolder = false
): CorosWatchfaceConfigOverride[] {
  const masterWidth = pickPreviewResolution(details)?.width;
  return details.resolutions.flatMap((resolution) => {
    const nativeScale = masterWidth ? resolution.width / masterWidth : 1;
    const values: Record<string, string> = {};
    for (const complication of WATCHFACE_COMPLICATIONS) {
      const rectKeys = complication.id === "battery"
        ? ["control_battery_level_rect"]
        : complication.valueParts
          ? complication.valueParts.map(
              ({ rectSuffix }) =>
                `control_${complication.controlPrefix}_${rectSuffix}_rect`
            )
          : [`control_${complication.controlPrefix}_rect`];
      const implementedRects = rectKeys.flatMap((key) => {
        const value = resolution.config[key];
        return value && parseConfigRect(value) ? [{ key, value }] : [];
      });
      if (implementedRects.length === 0) continue;
      const fontKey = complication.id === "battery"
        ? "control_battery_level_font"
        : `control_${complication.controlPrefix}_font`;
      const source = findSpriteFolder(resolution, resolution.config[fontKey]) ??
        controlTemperatureFontFolder(resolution);
      if (!source) continue;
      for (const rect of implementedRects) {
        if (style.nativeSize) {
          const parsed = parseConfigRect(rect.value);
          const sourceWidth = Math.max(
            1,
            ...source.files.slice(0, 10).map((file) => file.width)
          );
          const sourceHeight = Math.max(
            1,
            ...source.files.slice(0, 10).map((file) => file.height)
          );
          const importedSizes = Array.from({ length: 10 }, (_, digit) =>
            rasterFontNativeSpriteSize(style.rasterFont, String(digit))
          ).filter((size): size is NonNullable<typeof size> => Boolean(size));
          const scale = normalizeSpriteScale(style.scale);
          // Imported glyph PNGs are master-authored; template folders are
          // already sized for this tree.
          const nativeWidth = Math.max(
            1,
            Math.round(
              (importedSizes.length > 0
                ? Math.max(...importedSizes.map((size) => size.width)) *
                  nativeScale
                : sourceWidth) * scale
            )
          );
          const nativeHeight = Math.max(
            1,
            Math.round(
              (importedSizes.length > 0
                ? Math.max(...importedSizes.map((size) => size.height)) *
                  nativeScale
                : sourceHeight) * scale
            )
          );
          const glyphCount = parsed
            ? Math.max(1, Math.round((parsed.x1 - parsed.x0) / sourceWidth))
            : 1;
          values[rect.key] =
            resizeConfigRectToCanvas(
              rect.value,
              nativeWidth * glyphCount,
              nativeHeight
            ) ?? rect.value;
        } else {
          values[rect.key] =
            scaleConfigRectValue(rect.value, style.scale) ?? rect.value;
        }
      }
      // A value over several rects (sunrise's hours and minutes) moves as one,
      // so the gap between them grows and shrinks with the digits.
      const grouped: Record<string, string> = {};
      if (implementedRects.length > 1) {
        const sizes = implementedRects.map((rect) => {
          const sized = parseConfigRect(values[rect.key] ?? "");
          return sized ? { width: sized.x1 - sized.x0, height: sized.y1 - sized.y0 } : null;
        });
        const first = parseConfigRect(implementedRects[0]!.value);
        const spread = first && sizes[0]
          ? sizes[0].height / Math.max(1, first.y1 - first.y0)
          : 1;
        placeConfigRectGroup(
          implementedRects.map((rect) => rect.value), sizes, { x: spread, y: spread },
          controlValueAnchor(resolution.config, complication.controlPrefix, implementedRects.map((rect) => rect.value))
        )
          .forEach((value, index) => { if (value) grouped[implementedRects[index]!.key] = value; });
      }
      Object.assign(values, grouped);
      // A value split over rects keeps each part against its separator, so
      // the slot's alignment only moves a single-rect value.
      if (implementedRects.length === 1) {
        values[implementedRects[0]!.key] = alignConfigRectValue(values[implementedRects[0]!.key]!, style.align);
      }
      values[fontKey] = useStudioFolder ? "cl_control" : source.folder;
      if (style.color) values[`${fontKey}_color`] = configHexColor(style.color);
    }
    return Object.keys(values).length > 0
      ? [{ path: `${resolution.directory}/config.txt`, values }]
      : [];
  });
}

export interface WatchfaceSelectableMetricSpriteComposition {
  replacements: CorosWatchfaceAssetReplacement[];
  /** Native-size value rectangles, centered on the template positions. */
  configOverrides: CorosWatchfaceConfigOverride[];
}

/**
 * The selectable slot's colon (sunrise, sunset and exercise times), drawn to
 * match its digits: the digits' height, and with a font their font, weight,
 * style and colour; with the template's PNG digits, the template colon at the
 * digits' scale. Null when there's nothing to draw it from.
 */
export async function renderSelectableColonSprite(
  colon: Pick<CorosWatchfaceSpriteFile, "width" | "height"> | null,
  colonDataUrl: string | undefined,
  digit: Pick<CorosWatchfaceSpriteFile, "width" | "height">,
  style: WatchfaceMetricSpriteStyle,
  fontFamily: string,
  typography: WatchfaceTypography,
  color: string,
  nativeScale = 1,
  /** ":" for a time, "." for the barometer's decimal point. */
  separator: ":" | "." = ":"
): Promise<{ dataUrl: string; width: number; height: number } | null> {
  const scale = normalizeSpriteScale(style.scale);
  const imported = style.nativeSize ? rasterFontNativeSpriteSize(style.rasterFont, "0") : undefined;
  const height = Math.max(1, Math.round((imported?.height ? imported.height * nativeScale : digit.height) * scale));
  const font = style.fontFamily ?? fontFamily;
  const glyphTypography = resolveWatchfaceComponentTypography(typography, style);
  if (shouldRenderWatchfaceText(separator, font, glyphTypography)) {
    const dataUrl = await renderNativeWatchfaceTextSprite(separator, height, font, style.color ?? color, glyphTypography);
    const image = await loadStudioImage(dataUrl);
    return { dataUrl, width: image.naturalWidth, height: image.naturalHeight };
  }
  if (!colon || !colonDataUrl) {
    // No picture to scale (Studio added the colon): the dots, a digit tall.
    const width = Math.max(3, Math.round(digit.width * 0.5 * scale));
    const draw = separator === "." ? renderControlPointIcon : renderControlColonIcon;
    return { dataUrl: draw(width, height, style.color ?? color), width, height };
  }
  const width = Math.max(1, Math.round(colon.width * scale));
  const colonHeight = Math.max(1, Math.round(colon.height * scale));
  return { dataUrl: await resizeAndTintSprite(colonDataUrl, width, colonHeight, style.color), width, height: colonHeight };
}

/** The selectable colon and decimal point redrawn to match the styled digits, in every tree that has them. */
async function buildSelectableColonReplacements(
  details: CorosWatchfaceTemplateDetails,
  style: WatchfaceMetricSpriteStyle,
  fontFamily: string,
  typography: WatchfaceTypography,
  loadAssets: WatchfaceAssetLoader
): Promise<{ replacements: CorosWatchfaceAssetReplacement[]; configOverrides: CorosWatchfaceConfigOverride[] }> {
  const masterWidth = pickPreviewResolution(details)?.width;
  const replacements: CorosWatchfaceAssetReplacement[] = [];
  const configOverrides: CorosWatchfaceConfigOverride[] = [];
  for (const resolution of details.resolutions) {
    const values: Record<string, string> = {};
    for (const [configKey, separator, fallbackPath] of [
      ["control_colon_icon", ":", CONTROL_COLON_ICON_RELATIVE_PATH],
      ["control_point_icon", ".", BAROMETER_POINT_ICON_RELATIVE_PATH]
    ] as const) {
      const colonValue = resolution.config[configKey]?.trim().replace(/\\/g, "/").replace(/^\.\//, "");
      const colon = colonValue ? resolution.icons.find((icon) => icon.path === `${resolution.directory}/${colonValue}`) ?? null : null;
      const digit = controlTemperatureFontFolder(resolution)?.files[0];
      if (!colonValue || !digit) continue;
      const textColon = shouldRenderWatchfaceText(
        separator, style.fontFamily ?? fontFamily, resolveWatchfaceComponentTypography(typography, style)
      );
      const colonDataUrl = textColon || !colon ? undefined : (await loadAssets([colon.path]))[0]?.dataUrl;
      const drawn = await renderSelectableColonSprite(
        colon, colonDataUrl, digit, style, fontFamily, typography, "#ffffff",
        masterWidth ? resolution.width / masterWidth : 1, separator
      );
      if (drawn) {
        // Stock templates can name a separator PNG they never shipped; write created sprites to Studio's own path.
        const relativePath = colon || colonValue === fallbackPath ? colonValue : fallbackPath;
        if (relativePath !== colonValue) values[configKey] = relativePath.replace(/\//g, "\\");
        replacements.push({
          path: `${resolution.directory}/${relativePath}`,
          dataUrl: drawn.dataUrl,
          create: !colon,
          allowDimensionOverride: true
        });
      }
    }
    if (Object.keys(values).length > 0) {
      configOverrides.push({ path: `${resolution.directory}/config.txt`, values });
    }
  }
  return { replacements, configOverrides };
}

/**
 * Generates the shared ten-digit folder used by selectable control values and
 * expands their rectangles when natural-width rendering is enabled.
 */
export async function buildSelectableMetricSpriteComposition(
  details: CorosWatchfaceTemplateDetails,
  style: WatchfaceMetricSpriteStyle,
  fontFamily: string,
  loadAssets: WatchfaceAssetLoader,
  typography: WatchfaceTypography = {}
): Promise<WatchfaceSelectableMetricSpriteComposition> {
  const jobs: Array<{
    source: CorosWatchfaceSpriteFile;
    path: string;
    digit: number;
    width: number;
    height: number;
    targetHeight: number;
    groupKey: string;
    create: boolean;
  }> = [];
  const masterWidth = pickPreviewResolution(details)?.width;
  for (const resolution of details.resolutions) {
    const source = controlTemperatureFontFolder(resolution);
    if (!source) continue;
    const nativeScale = masterWidth ? resolution.width / masterWidth : 1;
    const scale = normalizeSpriteScale(style.scale);
    source.files.slice(0, 10).forEach((file, digit) => {
      const path = `${resolution.directory}/cl_control/${String(digit).padStart(2, "0")}.png`;
      const importedSize = rasterFontNativeSpriteSize(
        style.rasterFont,
        String(digit)
      );
      jobs.push({
        source: file,
        path,
        digit,
        width: Math.max(1, Math.round(file.width * scale)),
        height: Math.max(1, Math.round(file.height * scale)),
        targetHeight: Math.max(
          1,
          Math.round(
            (importedSize
              ? importedSize.height * nativeScale
              : file.height) * scale
          )
        ),
        groupKey: resolution.directory,
        create: !resolution.spriteFolders.some((folder) =>
          folder.files.some((candidate) => candidate.path === path)
        )
      });
    });
  }
  const selectedFont = style.fontFamily ?? fontFamily;
  const spriteTypography = resolveWatchfaceComponentTypography(typography, style);
  const rasterized = shouldRenderWatchfaceText(
    "0123456789",
    selectedFont,
    spriteTypography
  );
  const assets = rasterized
    ? []
    : await loadAssets([...new Set(jobs.map((job) => job.source.path))]);
  const byPath = new Map(assets.map((asset) => [asset.path, asset]));
  if (!style.nativeSize) {
    const [digits, colons] = await Promise.all([
      Promise.all(jobs.map(async (job) => {
        const rendered = rasterized
          ? await renderWatchfaceTextSprite(
              String(job.digit), job.width, job.height, selectedFont,
              style.color ?? "#ffffff", spriteTypography
            )
          : await resizeAndTintSprite(
              byPath.get(job.source.path)?.dataUrl ?? "",
              job.width,
              job.height,
              style.color
            );
        return {
          path: job.path,
          create: job.create,
          dataUrl: await spaceWatchfaceGlyph(await rotateSpriteInCanvas(
            rendered, job.width, job.height, style.rotation
          ), spriteTypography.letterSpacing)
        };
      })),
      buildSelectableColonReplacements(details, style, fontFamily, typography, loadAssets)
    ]);
    return {
      replacements: [...digits, ...colons.replacements],
      configOverrides: colons.configOverrides
    };
  }

  const nativeGroups = new Map<
    string,
    Array<{ job: (typeof jobs)[number]; dataUrl: string; width: number; height: number }>
  >();
  for (const job of jobs) {
    const sourceDataUrl = byPath.get(job.source.path)?.dataUrl;
    if (!rasterized && !sourceDataUrl) continue;
    const unspacedDataUrl = rasterized
      ? await renderNativeWatchfaceTextSprite(
          String(job.digit),
          job.targetHeight,
          selectedFont,
          style.color ?? "#ffffff",
          spriteTypography
        )
      : await renderNativeRasterImageSprite(
          sourceDataUrl!,
          job.targetHeight,
          style.color,
          Boolean(style.color)
        );
    const dataUrl = await spaceWatchfaceGlyph(unspacedDataUrl, spriteTypography.letterSpacing);
    const image = await loadStudioImage(dataUrl);
    const group = nativeGroups.get(job.groupKey) ?? [];
    group.push({
      job,
      dataUrl,
      width: image.naturalWidth,
      height: image.naturalHeight
    });
    nativeGroups.set(job.groupKey, group);
  }

  const replacements: CorosWatchfaceAssetReplacement[] = [];
  const configOverrides: CorosWatchfaceConfigOverride[] = [];
  for (const [directory, group] of nativeGroups) {
    const width = Math.max(...group.map((entry) => entry.width));
    const height = Math.max(...group.map((entry) => entry.height));
    for (const entry of group) {
      const centered = await centerSpriteOnCanvas(
        entry.dataUrl,
        width,
        height
      );
      replacements.push({
        path: entry.job.path,
        dataUrl: await rotateSpriteInCanvas(
          centered,
          width,
          height,
          style.rotation
        ),
        create: entry.job.create,
        allowDimensionOverride: true
      });
    }
    const resolution = details.resolutions.find(
      (candidate) => candidate.directory === directory
    );
    const source = resolution ? controlTemperatureFontFolder(resolution) : null;
    if (!resolution || !source) continue;
    const values: Record<string, string> = {};
    for (const complication of WATCHFACE_COMPLICATIONS) {
      const fontKey = complication.id === "battery"
        ? "control_battery_level_font"
        : `control_${complication.controlPrefix}_font`;
      const complicationSource =
        findSpriteFolder(resolution, resolution.config[fontKey]) ?? source;
      const sourceWidth = Math.max(
        1,
        ...complicationSource.files.slice(0, 10).map((file) => file.width)
      );
      const rectKeys = complication.id === "battery"
        ? ["control_battery_level_rect"]
        : complication.valueParts
          ? complication.valueParts.map(
              ({ rectSuffix }) =>
                `control_${complication.controlPrefix}_${rectSuffix}_rect`
            )
          : [`control_${complication.controlPrefix}_rect`];
      for (const rectKey of rectKeys) {
        const rectValue = resolution.config[rectKey];
        const rect = parseConfigRect(rectValue);
        if (!rectValue || !rect) continue;
        const glyphCount = Math.max(
          1,
          Math.round((rect.x1 - rect.x0) / sourceWidth)
        );
        const resized = resizeConfigRectToCanvas(
          rectValue,
          width * glyphCount,
          height
        );
        if (resized) values[rectKey] = resized;
      }
    }
    if (Object.keys(values).length > 0) {
      configOverrides.push({
        path: `${resolution.directory}/config.txt`,
        values
      });
    }
  }
  const colons = await buildSelectableColonReplacements(details, style, fontFamily, typography, loadAssets);
  replacements.push(...colons.replacements);
  return { replacements, configOverrides: mergeConfigOverrides(configOverrides, colons.configOverrides) };
}

/** Generates only selectable-control sprites for callers that do not need geometry. */
export async function buildSelectableMetricSpriteReplacements(
  details: CorosWatchfaceTemplateDetails,
  style: WatchfaceMetricSpriteStyle,
  fontFamily: string,
  loadAssets: WatchfaceAssetLoader,
  typography: WatchfaceTypography = {}
): Promise<CorosWatchfaceAssetReplacement[]> {
  return (
    await buildSelectableMetricSpriteComposition(
      details,
      style,
      fontFamily,
      loadAssets,
      typography
    )
  ).replacements;
}

function metricFontFolder(
  resolution: CorosWatchfaceResolutionDetails,
  metric: WatchfaceFixedMetricDefinition
): PreviewDigitSource | null {
  const candidates = [
    metric.fontKey ? resolution.config[metric.fontKey] : undefined,
    resolution.config[`control_${metric.controlPrefix}_font`],
    resolution.config["control_step_font"],
    resolution.config["time_second_high_font"],
    resolution.config["time_hour_high_font"]
  ];
  for (const candidate of candidates) {
    const folder = findSpriteFolder(resolution, candidate);
    if (folder) {
      return folder;
    }
  }
  const folder = resolution.spriteFolders.find(
    (candidate) => candidate.kind === "digits" && !candidate.aod
  );
  return folder
    ? { folder: folder.folder, kind: folder.kind, files: folder.files }
    : null;
}

/** The unscaled digit cell a fixed metric is built from (its own font, else a borrowed template folder). */
export function watchfaceFixedMetricDigitSize(
  resolution: CorosWatchfaceResolutionDetails,
  metricId: WatchfaceMetricId
): { width: number; height: number } | null {
  const metric = WATCHFACE_FIXED_METRICS.find((candidate) => candidate.id === metricId);
  const sample = metric ? metricFontFolder(resolution, metric)?.files[0] : undefined;
  return sample ? { width: sample.width, height: sample.height } : null;
}

/** The template digit cell a time part draws from: the largest of its slots. */
export function watchfaceTimeDigitSize(
  resolution: CorosWatchfaceResolutionDetails,
  partId: WatchfaceTimePartId
): { width: number; height: number } | null {
  const fontKeys = partId === "autoTime"
    ? ["autoalign_time_font"]
    : WATCHFACE_TIME_PARTS.find((part) => part.id === partId)?.digits.map((digit) => digit.fontKey) ?? [];
  const files = fontKeys.flatMap((key) =>
    findSpriteFolder(resolution, resolution.config[key])?.files.slice(0, 10) ?? []
  );
  return files.length > 0
    ? { width: Math.max(...files.map((file) => file.width)), height: Math.max(...files.map((file) => file.height)) }
    : null;
}

/**
 * Selectable values have no font-size setting of their own: at natural width
 * they draw every digit at one target height (`cell` or an imported PNG's
 * height, times `scale`), and a desktop font's size there is 92% of it (see
 * {@link renderNativeWatchfaceTextSprite}). These two translate between that
 * and a font size, so the inspector can offer the same Font size field as
 * every other number. `cell` is the master selectable digit cell.
 */
export function selectableMetricFontSize(
  cell: { width: number; height: number },
  style: WatchfaceMetricSpriteStyle | undefined,
  fontFamily: string,
  typography: WatchfaceTypography = {}
): number {
  const scale = normalizeSpriteScale(style?.scale);
  if (!style?.nativeSize) {
    return fixedMetricCurrentFontSize(cell, style, undefined, fontFamily, typography);
  }
  if (fontFamily) return Math.max(5, Math.floor(Math.round(cell.height * scale) * 0.92));
  return Math.round(selectableImportedHeight(style, cell) * scale);
}

export function selectableMetricStyleForFontSize(
  cell: { width: number; height: number },
  style: WatchfaceMetricSpriteStyle | undefined,
  fontFamily: string,
  fontSize: number
): { nativeSize: true; scale: number } {
  const targetHeight = fontFamily ? Math.ceil(fontSize / 0.92) : fontSize;
  const base = fontFamily ? cell.height : selectableImportedHeight(style, cell);
  return { nativeSize: true, scale: Math.max(0.01, Math.round((targetHeight / Math.max(1, base)) * 10000) / 10000) };
}

function selectableImportedHeight(
  style: WatchfaceMetricSpriteStyle | undefined,
  cell: { height: number }
): number {
  const heights = Array.from({ length: 10 }, (_, digit) =>
    rasterFontNativeSpriteSize(style?.rasterFont, String(digit))?.height ?? 0
  );
  return Math.max(...heights) || cell.height;
}

/** The digit cell every selectable value is drawn in. */
export function watchfaceSelectableDigitSize(
  resolution: CorosWatchfaceResolutionDetails
): { width: number; height: number } | null {
  const files = controlTemperatureFontFolder(resolution)?.files.slice(0, 10) ?? [];
  return files.length > 0
    ? { width: Math.max(...files.map((file) => file.width)), height: Math.max(...files.map((file) => file.height)) }
    : null;
}

/**
 * A fixed metric's font size, when it has a usable one. Compat temperature
 * keeps the template's own digits, so a font size could only resize its rect.
 */
export function fixedMetricFontSize(
  metricId: WatchfaceMetricId,
  style: Pick<WatchfaceMetricSpriteStyle, "fontSize"> | undefined
): number | undefined {
  if (metricId === "temperature" && TEMPERATURE_FONT_COMPAT) return undefined;
  return styleFontSize(style);
}

/** A style's font size in master pixels, when it has a usable one. */
export function styleFontSize(
  style: { fontSize?: number } | undefined
): number | undefined {
  const size = style?.fontSize;
  return typeof size === "number" && Number.isFinite(size) && size > 0 ? size : undefined;
}

/**
 * How much a time part grows its template cells: by `scale`, or with a font
 * size by the new digit height over the template's. Slot positions, gaps and
 * tracking spread by this, as they always did by `scale`.
 */
function timeStyleScale(
  style: WatchfaceMetricSpriteStyle | undefined,
  file: Pick<CorosWatchfaceSpriteFile, "height">,
  canvas: { height: number }
): number {
  return styleFontSize(style) !== undefined
    ? canvas.height / Math.max(1, file.height)
    : normalizeSpriteScale(style?.scale);
}

let digitMeasureContext: CanvasRenderingContext2D | null = null;
const fittedDigitFontSizes = new Map<string, number>();

/** Ink box shared by the ten digits of a desktop font at one size. */
function measureDigitInkBox(
  fontFamily: string,
  fontSize: number,
  typography: WatchfaceTypography
): { width: number; height: number } | null {
  if (typeof document === "undefined") return null;
  digitMeasureContext ??= document.createElement("canvas").getContext("2d");
  const context = digitMeasureContext;
  if (!context) return null;
  const weight = normalizeFontWeight(typography.fontWeight);
  const fontStyle = typography.fontStyle === "italic" ? "italic" : "normal";
  setWatchfaceCanvasFont(
    context,
    { family: fontFamily, size: fontSize, weight, style: fontStyle },
    `${fontStyle} ${weight} ${fontSize}px ${quoteFontFamily(fontFamily)}`
  );
  const metrics = [..."0123456789"].map((digit) => measureWatchfaceText(context, digit));
  const width = Math.max(...metrics.map((metric) => textInkMetrics(metric).width));
  const height =
    Math.max(...metrics.map((metric) => metric.actualBoundingBoxAscent)) +
    Math.max(...metrics.map((metric) => metric.actualBoundingBoxDescent));
  return width > 0 && height > 0 ? { width, height } : null;
}

/**
 * The font size a fixed metric draws at, in master pixels: its own, or the
 * size {@link renderDigitSprite} fits into the scaled template cell. PNG digits
 * (no `fontFamily`) report their height. Shown before the user picks a size.
 */
export function fixedMetricCurrentFontSize(
  cell: Pick<CorosWatchfaceSpriteFile, "width" | "height">,
  style: WatchfaceMetricSpriteStyle | undefined,
  fontSize: number | undefined,
  fontFamily: string,
  typography: WatchfaceTypography = {}
): number {
  if (fontSize !== undefined) return fontSize;
  const scale = normalizeSpriteScale(style?.scale);
  const width = Math.max(1, Math.round(cell.width * scale));
  const height = Math.max(1, Math.round(cell.height * scale));
  if (!fontFamily) return height;
  const key = `${fontFamily}|${normalizeFontWeight(typography.fontWeight)}|${typography.fontStyle ?? "normal"}|${width}x${height}`;
  const cached = fittedDigitFontSizes.get(key);
  if (cached !== undefined) return cached;
  let size = Math.floor(height * 0.92);
  for (; size > 4; size -= 1) {
    const ink = measureDigitInkBox(fontFamily, size, typography);
    if (!ink || (ink.width <= width * 0.96 && ink.height <= height * 0.96)) break;
  }
  if (fittedDigitFontSizes.size >= 64) fittedDigitFontSizes.clear();
  fittedDigitFontSizes.set(key, size);
  return size;
}

/**
 * COROS keeps a value's "%" as its own image (`battery_level_percent_icon`)
 * beside the digit font, so a font change must redraw it too or it keeps the
 * template's lettering. The glyph takes the digits' cell height and font size
 * and its own inked width; PNG fonts and fonts that cannot be measured keep
 * the template image's proportions.
 */
export function percentGlyphCanvas(
  percent: Pick<CorosWatchfaceSpriteFile, "width" | "height">,
  digitCell: { width: number; height: number; fontSize?: number },
  fontFamily: string,
  typography: WatchfaceTypography = {}
): { width: number; height: number; fontSize?: number } {
  const height = Math.max(1, Math.round(digitCell.height));
  if (fontFamily && typeof document !== "undefined") {
    const fontSize = digitCell.fontSize ??
      fixedMetricCurrentFontSize(digitCell, undefined, undefined, fontFamily, typography);
    digitMeasureContext ??= document.createElement("canvas").getContext("2d");
    const context = digitMeasureContext;
    if (context) {
      const weight = normalizeFontWeight(typography.fontWeight);
      const fontStyle = typography.fontStyle === "italic" ? "italic" : "normal";
      setWatchfaceCanvasFont(
        context,
        { family: fontFamily, size: fontSize, weight, style: fontStyle },
        `${fontStyle} ${weight} ${fontSize}px ${quoteFontFamily(fontFamily)}`
      );
      const ink = textInkMetrics(measureWatchfaceText(context, "%"));
      if (ink.width > 0) {
        return { width: Math.max(1, Math.ceil(ink.width / 0.96) + 2), height, fontSize };
      }
    }
  }
  const raster = fontFamily ? null : rasterFontNativeSpriteSize(typography.rasterFont, "%");
  const aspect = raster?.width && raster.height
    ? raster.width / raster.height
    : percent.width / Math.max(1, percent.height);
  return { width: Math.max(1, Math.round(height * aspect)), height };
}

/** Draws the "%" image in the digits' font; see {@link percentGlyphCanvas}. */
export async function renderPercentGlyph(
  percent: Pick<CorosWatchfaceSpriteFile, "width" | "height">,
  digitCell: { width: number; height: number; fontSize?: number },
  fontFamily: string,
  color: string,
  typography: WatchfaceTypography = {}
): Promise<string> {
  const canvas = percentGlyphCanvas(percent, digitCell, fontFamily, typography);
  const rendered = await renderWatchfaceTextSprite(
    "%", canvas.width, canvas.height, fontFamily, color, typography, canvas.fontSize
  );
  return spaceWatchfaceGlyph(rendered, typography.letterSpacing);
}

/** The template's fixed-battery "%" image, when it has one. */
function batteryPercentFile(
  resolution: CorosWatchfaceResolutionDetails
): CorosWatchfaceSpriteFile | undefined {
  const value = resolution.config.battery_level_percent_icon?.replace(/\\/g, "/").replace(/^\.\//, "");
  return value
    ? resolution.icons.find((file) => file.path === `${resolution.directory}/${value}`)
    : undefined;
}

/**
 * The digit canvas a fixed metric exports in one resolution tree. Without a
 * font size it is the template cell times `scale`. With one, a desktop font
 * draws at exactly that size in a cell measured from its own digits (the
 * margin {@link renderDigitSprite} keeps, plus a pixel), so a wide face is no longer
 * squeezed into the template's cell. PNG digits take the size as their height
 * and keep their proportions. `fontSize` is master-authored; `nativeScale`
 * (target width / master width) converts it to this tree.
 */
export function fixedMetricDigitCanvas(
  file: Pick<CorosWatchfaceSpriteFile, "width" | "height">,
  style: WatchfaceMetricSpriteStyle | undefined,
  fontSize: number | undefined,
  fontFamily: string,
  typography: WatchfaceTypography = {},
  nativeScale = 1
): { width: number; height: number; fontSize?: number } {
  if (fontSize === undefined) {
    const scale = normalizeSpriteScale(style?.scale);
    return {
      width: Math.max(1, Math.round(file.width * scale)),
      height: Math.max(1, Math.round(file.height * scale))
    };
  }
  const k = nativeScale > 0 ? nativeScale : 1;
  const size = fontSize * k;
  const ink = fontFamily ? measureDigitInkBox(fontFamily, size, typography) : null;
  if (ink) {
    // Antialiased overshoot on round digits lands about a pixel outside the
    // measured box, so keep one spare pixel on every side.
    const cell = (box: { width: number; height: number }) => ({
      width: Math.max(1, Math.ceil(box.width / 0.96) + 2),
      height: Math.max(1, Math.ceil(box.height / 0.96) + 2)
    });
    const master = k === 1 ? null : measureDigitInkBox(fontFamily, fontSize, typography);
    if (!master) return { ...cell(ink), fontSize: size };
    // The watch steps each digit by its PNG's width, and Studio draws the master cell scaled down. A cell measured
    // afresh at the watch's size keeps a whole spare pixel and rounds up there, so every digit would step 1–2 px
    // wider than the preview. The master cell scaled instead, never narrower than the glyph itself.
    const own = cell(master);
    return {
      width: Math.max(Math.ceil(ink.width), Math.round(own.width * k), 1),
      height: Math.max(Math.ceil(ink.height), Math.round(own.height * k), 1),
      fontSize: size
    };
  }
  const height = Math.max(1, Math.round(size));
  const rasterAspects = fontFamily
    ? []
    : Array.from({ length: 10 }, (_, digit) =>
        rasterFontNativeSpriteSize(typography.rasterFont, String(digit))
      ).flatMap((cell) => (cell?.width && cell.height ? [cell.width / cell.height] : []));
  const aspect = rasterAspects.length > 0
    ? Math.max(...rasterAspects)
    : file.width / Math.max(1, file.height);
  return { width: Math.max(1, Math.round(height * aspect)), height };
}

/**
 * How far a font size stretches a metric's value rect: each axis follows the
 * new digit canvas against the template's widest/tallest digit, so the rect
 * keeps its digit count and the template's padding around them.
 */
function fixedMetricRectFactors(
  files: readonly Pick<CorosWatchfaceSpriteFile, "width" | "height">[],
  canvas: { width: number; height: number }
): { x: number; y: number } {
  const digits = files.slice(0, 10);
  const cellWidth = Math.max(1, ...digits.map((file) => file.width));
  const cellHeight = Math.max(1, ...digits.map((file) => file.height));
  return { x: canvas.width / cellWidth, y: canvas.height / cellHeight };
}

function configHexColor(color: string): string {
  return `0x${color.replace(/^#/, "").toUpperCase()}`;
}

export interface ParsedKcalProgressArc {
  centerX: number;
  centerY: number;
  radiusX: number;
  radiusY: number;
  startAngle: number;
  endAngle: number;
  strokeWidth: number;
  background: boolean;
}

/** Parses COROS's eight-field WFArc primitive. */
export function parseKcalProgressArc(
  value: string | undefined
): ParsedKcalProgressArc | null {
  const match = value?.match(
    /^\{\s*(-?\d+)\s*,\s*(-?\d+)\s*,\s*(-?\d+)\s*,\s*(-?\d+)\s*,\s*(-?\d+)\s*,\s*(-?\d+)\s*,\s*(-?\d+)\s*,\s*(-?\d+)\s*\}$/
  );
  return match
    ? {
        centerX: Number(match[1]),
        centerY: Number(match[2]),
        radiusX: Number(match[3]),
        radiusY: Number(match[4]),
        startAngle: Number(match[5]),
        endAngle: Number(match[6]),
        strokeWidth: Number(match[7]),
        background: Number(match[8]) === 1
      }
    : null;
}

/**
 * Converts a COROS config color (0xRRGGBB, a number, so starters also carry
 * short forms such as 0x00000) to #rrggbb. Other strings pass through.
 */
export function corosConfigColorToCss(value: string): string {
  const match = value.trim().match(/^0x([0-9a-f]{1,6})$/i);
  return match ? `#${match[1]!.padStart(6, "0").toLowerCase()}` : value;
}

function configColor(value: string | undefined, fallback: string): string {
  const color = value === undefined ? "" : corosConfigColorToCss(value);
  return /^#[0-9a-f]{6}$/.test(color) ? color : fallback;
}

function rectProgressDirection(value: string | undefined): CorosWatchfaceKcalProgressStyle["rect"]["direction"] {
  const alignment = value?.slice(value.lastIndexOf(",") + 1).toLowerCase() ?? "";
  if (alignment.includes("bottom")) return "bottom";
  if (alignment.includes("top")) return "top";
  if (alignment.includes("right")) return "right";
  return "left";
}

/** Sensible full-face defaults, expressed in the selected resolution's pixels. */
export function defaultKcalProgressStyle(
  width: number,
  height: number,
  color = "#51e0b5"
): CorosWatchfaceKcalProgressStyle {
  const unit = Math.min(width, height);
  return {
    referenceWidth: width,
    referenceHeight: height,
    arcEnabled: false,
    rectEnabled: false,
    arcColor: color,
    rectColor: color,
    previewPercent: 63,
    arc: {
      centerX: Math.round(width / 2),
      centerY: Math.round(height / 2),
      radiusX: Math.round(unit * 0.445),
      radiusY: Math.round(unit * 0.445),
      startAngle: -135,
      endAngle: 135,
      strokeWidth: Math.max(1, Math.round(unit * 0.024)),
      background: false
    },
    rect: {
      x0: Math.round(width * 0.26),
      y0: Math.round(height * 0.918),
      x1: Math.round(width * 0.74),
      y1: Math.round(height * 0.947),
      direction: "left"
    }
  };
}

/** Uses imported native values when present, otherwise returns inactive defaults. */
export function kcalProgressStyleForResolution(
  resolution: CorosWatchfaceResolutionDetails,
  style?: CorosWatchfaceKcalProgressStyle
): CorosWatchfaceKcalProgressStyle {
  if (style) {
    return {
      ...style,
      referenceWidth: style.referenceWidth ?? resolution.width,
      referenceHeight: style.referenceHeight ?? resolution.height
    };
  }
  const arc = parseKcalProgressArc(resolution.config.kcal_progress_arc);
  const rect = parseConfigRect(resolution.config.kcal_progress_rect);
  const fallback = defaultKcalProgressStyle(
    resolution.width,
    resolution.height,
    "#51e0b5"
  );
  return {
    ...fallback,
    arcEnabled: Boolean(arc),
    rectEnabled: Boolean(rect),
    arcColor: configColor(
      resolution.config.kcal_progress_arc_color,
      fallback.arcColor
    ),
    rectColor: configColor(
      resolution.config.kcal_progress_color,
      fallback.rectColor
    ),
    ...(arc ? { arc } : {}),
    ...(rect
      ? {
          rect: {
            ...rect,
            direction: rectProgressDirection(resolution.config.kcal_progress_rect)
          }
        }
      : {})
  };
}

function rectProgressAlignment(
  direction: CorosWatchfaceKcalProgressStyle["rect"]["direction"]
): string {
  if (direction === "right") return "right|vcenter";
  if (direction === "top") return "hcenter|top";
  if (direction === "bottom") return "hcenter|bottom";
  return "left|vcenter";
}

/** Emits native calorie arc/bar keys for every resolution in the active mode. */
export function buildKcalProgressOverrides(
  details: CorosWatchfaceTemplateDetails,
  style: CorosWatchfaceKcalProgressStyle | undefined
): CorosWatchfaceConfigOverride[] {
  if (!style) return [];
  const source = pickPreviewResolution(details);
  if (!source) return [];
  return details.resolutions.map((resolution) => {
    const referenceWidth = Math.max(1, style.referenceWidth ?? source.width);
    const referenceHeight = Math.max(1, style.referenceHeight ?? source.height);
    const scaleX = resolution.width / referenceWidth;
    const scaleY = resolution.height / referenceHeight;
    const strokeScale = Math.min(scaleX, scaleY);
    const arc = style.arc;
    const rect = style.rect;
    const values: Record<string, string> = style.arcEnabled
      ? {
          kcal_progress_arc: `{${Math.round(arc.centerX * scaleX)},${Math.round(arc.centerY * scaleY)},${Math.max(1, Math.round(arc.radiusX * scaleX))},${Math.max(1, Math.round(arc.radiusY * scaleY))},${Math.round(arc.startAngle)},${Math.round(arc.endAngle)},${Math.max(1, Math.round(arc.strokeWidth * strokeScale))},${arc.background ? 1 : 0}}`,
          kcal_progress_arc_color: configHexColor(style.arcColor)
        }
      : {
          kcal_progress_arc: COROS_CONFIG_DELETE_VALUE,
          kcal_progress_arc_color: COROS_CONFIG_DELETE_VALUE
        };
    Object.assign(
      values,
      style.rectEnabled
        ? {
            kcal_progress_rect: `{${Math.round(rect.x0 * scaleX)},${Math.round(rect.y0 * scaleY)},${Math.round(rect.x1 * scaleX)},${Math.round(rect.y1 * scaleY)},${rectProgressAlignment(rect.direction)}}`,
            kcal_progress_color: configHexColor(style.rectColor)
          }
        : {
            kcal_progress_rect: COROS_CONFIG_DELETE_VALUE,
            kcal_progress_color: COROS_CONFIG_DELETE_VALUE
          }
    );
    return { path: `${resolution.directory}/config.txt`, values };
  });
}

/** Sensible exercise-goal defaults, expressed in the selected resolution's pixels. */
export function defaultExerciseProgressStyle(
  width: number,
  height: number,
  color = "#51e0b5"
): CorosWatchfaceExerciseProgressStyle {
  const unit = Math.min(width, height);
  return {
    referenceWidth: width,
    referenceHeight: height,
    enabled: false,
    arcEnabled: false,
    color,
    previewPercent: 63,
    arc: {
      centerX: Math.round(width / 2),
      centerY: Math.round(height / 2),
      radiusX: Math.round(unit * 0.4),
      radiusY: Math.round(unit * 0.4),
      startAngle: -135,
      endAngle: 135,
      strokeWidth: Math.max(1, Math.round(unit * 0.024)),
      background: false
    },
    rect: {
      x0: Math.round(width * 0.26),
      y0: Math.round(height * 0.875),
      x1: Math.round(width * 0.74),
      y1: Math.round(height * 0.904),
      direction: "left"
    }
  };
}

/** Uses an imported native exercise bar when present, otherwise inactive defaults. */
export function exerciseProgressStyleForResolution(
  resolution: CorosWatchfaceResolutionDetails,
  style?: CorosWatchfaceExerciseProgressStyle
): CorosWatchfaceExerciseProgressStyle {
  const fallback = defaultExerciseProgressStyle(
    resolution.width,
    resolution.height
  );
  if (style) {
    return {
      ...fallback,
      ...style,
      referenceWidth: style.referenceWidth ?? resolution.width,
      referenceHeight: style.referenceHeight ?? resolution.height,
      arcEnabled: style.arcEnabled ?? false,
      arc: { ...fallback.arc, ...(style.arc ?? {}) },
      rect: { ...fallback.rect, ...style.rect }
    };
  }
  const arc = parseKcalProgressArc(resolution.config.exercise_progress_arc);
  const rect = parseConfigRect(resolution.config.exercise_progress_rect);
  return {
    ...fallback,
    arcEnabled: Boolean(arc),
    enabled: Boolean(rect),
    color: configColor(
      resolution.config.exercise_progress_arc_color ??
        resolution.config.exercise_progress_color,
      fallback.color
    ),
    ...(arc ? { arc } : {}),
    ...(rect
      ? {
          rect: {
            ...rect,
            direction: rectProgressDirection(
              resolution.config.exercise_progress_rect
            )
          }
        }
      : {})
  };
}

/** Emits native exercise progress keys for every resolution in the active mode. */
export function buildExerciseProgressOverrides(
  details: CorosWatchfaceTemplateDetails,
  style: CorosWatchfaceExerciseProgressStyle | undefined
): CorosWatchfaceConfigOverride[] {
  if (!style) return [];
  const source = pickPreviewResolution(details);
  if (!source) return [];
  const normalized = exerciseProgressStyleForResolution(source, style);
  const referenceWidth = Math.max(1, normalized.referenceWidth ?? source.width);
  const referenceHeight = Math.max(1, normalized.referenceHeight ?? source.height);
  return details.resolutions.map((resolution) => {
    const scaleX = resolution.width / referenceWidth;
    const scaleY = resolution.height / referenceHeight;
    const strokeScale = Math.min(scaleX, scaleY);
    const arc = normalized.arc;
    const rect = normalized.rect;
    const values: Record<string, string> = normalized.arcEnabled
      ? {
          exercise_progress_arc: `{${Math.round(arc.centerX * scaleX)},${Math.round(arc.centerY * scaleY)},${Math.max(1, Math.round(arc.radiusX * scaleX))},${Math.max(1, Math.round(arc.radiusY * scaleY))},${Math.round(arc.startAngle)},${Math.round(arc.endAngle)},${Math.max(1, Math.round(arc.strokeWidth * strokeScale))},${arc.background ? 1 : 0}}`,
          exercise_progress_arc_color: configHexColor(normalized.color)
        }
      : {
          exercise_progress_arc: COROS_CONFIG_DELETE_VALUE,
          exercise_progress_arc_color: COROS_CONFIG_DELETE_VALUE
        };
    Object.assign(values, normalized.enabled
      ? {
          exercise_progress_rect: `{${Math.round(rect.x0 * scaleX)},${Math.round(rect.y0 * scaleY)},${Math.round(rect.x1 * scaleX)},${Math.round(rect.y1 * scaleY)},${rectProgressAlignment(rect.direction)}}`,
          exercise_progress_color: configHexColor(normalized.color)
        }
      : {
          exercise_progress_rect: COROS_CONFIG_DELETE_VALUE,
          exercise_progress_color: COROS_CONFIG_DELETE_VALUE
        });
    return { path: `${resolution.directory}/config.txt`, values };
  });
}

/** Activates or removes fixed live metrics in every template resolution. */
export function buildMetricOverrides(
  details: CorosWatchfaceTemplateDetails,
  changes: WatchfaceMetricChanges
): CorosWatchfaceConfigOverride[] {
  const overrides: CorosWatchfaceConfigOverride[] = [];
  for (const resolution of details.resolutions) {
    const values: Record<string, string> = {};
    for (const metric of WATCHFACE_FIXED_METRICS) {
      const enabled = changes[metric.id];
      const parts = fixedMetricValueParts(metric);
      if (
        metric.id === "temperature" &&
        enabled === undefined &&
        parseConfigRect(resolution.config.temperature_rect)
      ) {
        const font = metricFontFolder(resolution, metric);
        // Compat mode ignores a configured folder that may not exist in the
        // template (e.g. a baked `cl_ftemp` from an earlier round trip);
        // metricFontFolder only returns folders present in the archive.
        values.temperature_font = TEMPERATURE_FONT_COMPAT
          ? font?.folder ?? "13x19"
          : resolution.config.temperature_font || font?.folder || "13x19";
        if (
          !resolution.config.temperature_negative_sign_icon &&
          Object.prototype.hasOwnProperty.call(
            resolution.config,
            "temperature_negative_sign_icon"
          )
        ) {
          values.temperature_negative_sign_icon = "icon\\negative.png";
        }
        continue;
      }
      if (enabled === undefined) {
        continue;
      }
      if (!enabled) {
        for (const part of parts) {
          if (
            Object.prototype.hasOwnProperty.call(
              resolution.config,
              part.rectKey
            )
          ) {
            values[part.rectKey] = "";
          }
        }
        if (
          metric.fontKey &&
          Object.prototype.hasOwnProperty.call(resolution.config, metric.fontKey)
        ) {
          values[metric.fontKey] = "";
        }
        continue;
      }
      if (metric.id === "temperature") {
        const reference = { width: 416, x0: 34, y0: 312, x1: 164, y1: 356 };
        const ratio = resolution.width / reference.width;
        values[metric.rectKey] = `{${Math.round(reference.x0 * ratio)},${Math.round(reference.y0 * ratio)},${Math.round(reference.x1 * ratio)},${Math.round(reference.y1 * ratio)},hcenter|vcenter}`;
        const font = metricFontFolder(resolution, metric);
        values.temperature_font = font?.folder ?? "13x19";
        if (Object.prototype.hasOwnProperty.call(resolution.config, "temperature_negative_sign_icon")) {
          values.temperature_negative_sign_icon = "icon\\negative.png";
        }
        continue;
      }
      const font = metricFontFolder(resolution, metric);
      const sample = font?.files[0];
      if (!font || !sample) {
        continue;
      }
      const gap = parts.length > 1 ? Math.max(1, Math.round(sample.width / 2)) : 0;
      const rectWidths = parts.map((part) => sample.width * part.maxDigits);
      const totalWidth =
        rectWidths.reduce((sum, width) => sum + width, 0) +
        gap * (parts.length - 1);
      const rectHeight = sample.height;
      const centerX = Math.round(resolution.width * metric.center.x);
      const centerY = Math.round(resolution.height * metric.center.y);
      let x0 = Math.max(0, Math.round(centerX - totalWidth / 2));
      const y0 = Math.max(0, Math.round(centerY - rectHeight / 2));
      const y1 = Math.min(resolution.height, y0 + rectHeight);
      for (const [index, part] of parts.entries()) {
        const x1 = Math.min(resolution.width, x0 + rectWidths[index]!);
        values[part.rectKey] = `{${x0},${y0},${x1},${y1},hcenter|vcenter}`;
        x0 = x1 + gap;
      }
      if (metric.fontKey) {
        values[metric.fontKey] = font.folder;
      }
    }
    if (Object.keys(values).length > 0) {
      overrides.push({ path: `${resolution.directory}/config.txt`, values });
    }
  }
  return overrides;
}

/** Changes horizontal alignment without moving the value box or changing vertical flags. */
export function alignConfigRectValue(value: string, align?: "left" | "center" | "right"): string {
  if (!align || !parseConfigRect(value)) return value;
  const match = value.match(/^(\{\s*-?\d+\s*,\s*-?\d+\s*,\s*-?\d+\s*,\s*-?\d+\s*)(?:,([^}]*))?\}$/);
  if (!match) return value;
  const flags = (match[2] ?? "vcenter").split("|").map((flag) => flag.trim())
    .filter((flag) => flag && !["left", "right", "hcenter"].includes(flag));
  return `${match[1]},${[align === "center" ? "hcenter" : align, ...flags].join("|")}}`;
}

/** Returns the first glyph's position for a changing numeric value. */
export function numberStartX(rect: { x0: number; x1: number }, width: number, configValue?: string): number {
  const flags = configValue?.match(/,([^,}]*)}\s*$/)?.[1].split("|").map((flag) => flag.trim()) ?? [];
  if (flags.includes("left")) return rect.x0;
  if (flags.includes("right")) return rect.x1 - width;
  return (rect.x0 + rect.x1 - width) / 2;
}

/** Scales a firmware rect around its center while preserving alignment flags. */
export function scaleConfigRectValue(value: string, scale: number): string | null {
  const match = value.match(
    /^\{\s*(-?\d+)\s*,\s*(-?\d+)\s*,\s*(-?\d+)\s*,\s*(-?\d+)\s*((?:,[^}]*)?)\}$/
  );
  if (!match) {
    return null;
  }
  const x0 = Number(match[1]);
  const y0 = Number(match[2]);
  const x1 = Number(match[3]);
  const y1 = Number(match[4]);
  const normalizedScale = normalizeSpriteScale(scale);
  const centerX = (x0 + x1) / 2;
  const centerY = (y0 + y1) / 2;
  const width = Math.max(1, Math.round((x1 - x0) * normalizedScale));
  const height = Math.max(1, Math.round((y1 - y0) * normalizedScale));
  const nextX0 = Math.round(centerX - width / 2);
  const nextY0 = Math.round(centerY - height / 2);
  return `{${nextX0},${nextY0},${nextX0 + width},${nextY0 + height}${match[5]}}`;
}

/**
 * Scales firmware rects that show one value together, around the center of
 * the box they span: each rect's size and its distance from that center grow
 * by the same factor per axis. Unparseable values come back null.
 */
export function scaleConfigRectGroup(
  values: readonly string[],
  factor: { x: number; y: number }
): (string | null)[] {
  const pattern = /^\{\s*(-?\d+)\s*,\s*(-?\d+)\s*,\s*(-?\d+)\s*,\s*(-?\d+)\s*((?:,[^}]*)?)\}$/;
  const parsed = values.map((value) => {
    const match = value.match(pattern);
    return match
      ? { x0: Number(match[1]), y0: Number(match[2]), x1: Number(match[3]), y1: Number(match[4]), rest: match[5] }
      : null;
  });
  const shown = parsed.filter((rect) => rect !== null);
  if (shown.length === 0) return values.map(() => null);
  const centerX = (Math.min(...shown.map((r) => r.x0)) + Math.max(...shown.map((r) => r.x1))) / 2;
  const centerY = (Math.min(...shown.map((r) => r.y0)) + Math.max(...shown.map((r) => r.y1))) / 2;
  return parsed.map((rect) => {
    if (!rect) return null;
    const width = Math.max(1, Math.round((rect.x1 - rect.x0) * factor.x));
    const height = Math.max(1, Math.round((rect.y1 - rect.y0) * factor.y));
    const x0 = Math.round(centerX + ((rect.x0 + rect.x1) / 2 - centerX) * factor.x - width / 2);
    const y0 = Math.round(centerY + ((rect.y0 + rect.y1) / 2 - centerY) * factor.y - height / 2);
    return `{${x0},${y0},${x0 + width},${y0 + height}${rect.rest}}`;
  });
}

/**
 * The point a selectable value grows from: its icon's top left (where the
 * icon itself grows from) when the icon is beside it, so value and icon scale
 * as one and the value never runs over the icon. Null for the middle.
 */
function controlValueAnchor(
  config: Record<string, string>,
  controlPrefix: string,
  values: readonly string[]
): { x: number; y: number } | null {
  const icon = parseConfigPos(config[`control_${controlPrefix}_icon_pos`]);
  const rects = values.map((value) => parseConfigRect(value)).filter((rect) => rect !== null);
  if (!icon || rects.length === 0) return null;
  const left = Math.min(...rects.map((r) => r.x0));
  const right = Math.max(...rects.map((r) => r.x1));
  return icon.x < right && icon.x <= left + 1 ? icon : null;
}

/**
 * Gives rects that show one value together new sizes, and moves each one's
 * center away from (or toward) the center of the box they span by `spread`,
 * so the gaps between them change with the digits. Unparseable values and
 * missing sizes come back null.
 */
export function placeConfigRectGroup(
  values: readonly string[],
  sizes: readonly ({ width: number; height: number } | null)[],
  spread: { x: number; y: number },
  /** The point that stays put (e.g. the icon's corner); default the middle of the rects. */
  anchor?: { x: number; y: number } | null
): (string | null)[] {
  const rects = values.map((value) => parseConfigRect(value));
  const shown = rects.filter((rect) => rect !== null);
  if (shown.length === 0) return values.map(() => null);
  const centerX = anchor?.x ??
    (Math.min(...shown.map((r) => r.x0)) + Math.max(...shown.map((r) => r.x1))) / 2;
  const centerY = anchor?.y ??
    (Math.min(...shown.map((r) => r.y0)) + Math.max(...shown.map((r) => r.y1))) / 2;
  return rects.map((rect, index) => {
    const size = sizes[index];
    if (!rect || !size) return null;
    const rest = values[index]!.match(/^\{\s*-?\d+\s*,\s*-?\d+\s*,\s*-?\d+\s*,\s*-?\d+\s*((?:,[^}]*)?)\}$/)?.[1] ?? "";
    const width = Math.max(1, Math.round(size.width));
    const height = Math.max(1, Math.round(size.height));
    const x0 = Math.round(centerX + ((rect.x0 + rect.x1) / 2 - centerX) * spread.x - width / 2);
    const y0 = Math.round(centerY + ((rect.y0 + rect.y1) / 2 - centerY) * spread.y - height / 2);
    return `{${x0},${y0},${x0 + width},${y0 + height}${rest}}`;
  });
}

/** Resizes a firmware rect around its center to exact native pixel dimensions. */
export function resizeConfigRectValue(
  value: string,
  width: number,
  height: number
): string | null {
  const match = value.match(
    /^\{\s*(-?\d+)\s*,\s*(-?\d+)\s*,\s*(-?\d+)\s*,\s*(-?\d+)\s*((?:,[^}]*)?)\}$/
  );
  if (!match) return null;
  const centerX = (Number(match[1]) + Number(match[3])) / 2;
  const centerY = (Number(match[2]) + Number(match[4])) / 2;
  const nextWidth = Math.max(1, Math.round(width));
  const nextHeight = Math.max(1, Math.round(height));
  const x0 = Math.round(centerX - nextWidth / 2);
  const y0 = Math.round(centerY - nextHeight / 2);
  return `{${x0},${y0},${x0 + nextWidth},${y0 + nextHeight}${match[5]}}`;
}

/**
 * Config changes for per-metric sprite sizes. Export mode also points each
 * metric at its dedicated generated bitmap folder.
 */
export function buildMetricStyleOverrides(
  details: CorosWatchfaceTemplateDetails,
  styles: WatchfaceMetricStyles,
  useStudioFolders = false,
  /** Face font and typography; a font size measures the metric's own font. */
  fontFamily = "",
  typography: WatchfaceTypography = {}
): CorosWatchfaceConfigOverride[] {
  const overrides: CorosWatchfaceConfigOverride[] = [];
  const masterWidth = pickPreviewResolution(details)?.width;
  for (const resolution of details.resolutions) {
    const values: Record<string, string> = {};
    const nativeScale = masterWidth ? resolution.width / masterWidth : 1;
    for (const metric of WATCHFACE_FIXED_METRICS) {
      const style = styles[metric.id];
      const parts = fixedMetricValueParts(metric);
      const fontSize = fixedMetricFontSize(metric.id, style);
      const sourceFiles = fontSize !== undefined
        ? metricFontFolder(resolution, metric)?.files ?? []
        : [];
      const factors = fontSize !== undefined && sourceFiles.length > 0
        ? fixedMetricRectFactors(
            sourceFiles,
            fixedMetricDigitCanvas(
              {
                width: Math.max(...sourceFiles.slice(0, 10).map((file) => file.width)),
                height: Math.max(...sourceFiles.slice(0, 10).map((file) => file.height))
              },
              style,
              fontSize,
              style?.fontFamily ?? fontFamily,
              resolveWatchfaceComponentTypography(typography, style),
              nativeScale
            )
          )
        : null;
      // A value split over several rects (Exercise's hours and minutes) grows
      // as one: around the rects' shared center, so the gap between them
      // grows with the digits instead of staying fixed.
      const rects = !style
        ? []
        : parts.length > 1
          ? scaleConfigRectGroup(
              parts.map((part) => resolution.config[part.rectKey] ?? ""),
              factors ?? { x: normalizeSpriteScale(style.scale), y: normalizeSpriteScale(style.scale) }
            )
          : parts.map((part) => {
              const value = resolution.config[part.rectKey] ?? "";
              const rect = factors ? parseConfigRect(value) : null;
              return rect && factors
                ? resizeConfigRectToCanvas(
                    value,
                    (rect.x1 - rect.x0) * factors.x,
                    (rect.y1 - rect.y0) * factors.y
                  )
                : scaleConfigRectValue(value, style.scale);
            });
      if (
        !style ||
        rects.some((rect) => !rect) ||
        !metricFontFolder(resolution, metric)
      ) {
        continue;
      }
      for (const [index, part] of parts.entries()) {
        values[part.rectKey] = alignConfigRectValue(rects[index]!, style.align);
      }
      if (useStudioFolders && metric.fontKey) {
        values[metric.fontKey] =
          metric.id === "temperature" && TEMPERATURE_FONT_COMPAT
            ? metricFontFolder(resolution, metric)!.folder
            : METRIC_STUDIO_FOLDERS[metric.id];
      }
      if (metric.fontColorKey && style.color) {
        // Generated digit sprites are pre-colored, so a firmware tint would
        // recolor them twice. In compat mode temperature reuses the
        // template's own digits and needs the tint.
        values[metric.fontColorKey] =
          metric.id === "temperature" && !TEMPERATURE_FONT_COMPAT
            ? ""
            : configHexColor(style.color);
      }
    }
    if (Object.keys(values).length > 0) {
      overrides.push({ path: `${resolution.directory}/config.txt`, values });
    }
  }
  return overrides;
}

/** Generates an isolated ten-digit bitmap folder for every customized metric. */
export async function buildMetricSpriteReplacements(
  details: CorosWatchfaceTemplateDetails,
  styles: WatchfaceMetricStyles,
  fontFamily: string,
  loadAssets: WatchfaceAssetLoader,
  typography: WatchfaceTypography = {}
): Promise<CorosWatchfaceAssetReplacement[]> {
  const jobs: {
    source: CorosWatchfaceSpriteFile;
    path: string;
    digit: number;
    width: number;
    height: number;
    color?: string;
    rotation?: number;
    fontFamily: string;
    fontSize?: number;
    typography: WatchfaceTypography;
    rasterized: boolean;
    create: boolean;
    /** Draws this text instead of `digit` (the battery's "%"). */
    text?: string;
    allowDimensionOverride?: boolean;
    /** The "%": gap and height it sits at inside a digit-tall canvas. */
    percentPlace?: { cellHeight: number; gap: number; align?: WatchfacePercentAlign };
    /** PNG digits on a smaller watch: the master's cell (renderWatchfaceTextSprite). */
    masterCell?: { width: number; height: number };
  }[] = [];
  const masterWidth = pickPreviewResolution(details)?.width;
  for (const resolution of details.resolutions) {
    const nativeScale = masterWidth ? resolution.width / masterWidth : 1;
    for (const metric of WATCHFACE_FIXED_METRICS) {
      if (metric.id === "temperature" && TEMPERATURE_FONT_COMPAT) {
        continue;
      }
      const style = styles[metric.id];
      const rect = fixedMetricValueParts(metric)
        .map((part) => parseConfigRect(resolution.config[part.rectKey]))
        .find((candidate) => candidate !== null);
      const source = style ? metricFontFolder(resolution, metric) : null;
      if (!style || !rect || !source) {
        continue;
      }
      const metricFontFamily = style.fontFamily ?? fontFamily;
      const metricTypography = resolveWatchfaceComponentTypography(typography, style);
      const fontSize = fixedMetricFontSize(metric.id, style);
      source.files.slice(0, 10).forEach((file, digit) => {
        const path = `${resolution.directory}/${METRIC_STUDIO_FOLDERS[metric.id]}/${String(digit).padStart(2, "0")}.png`;
        const existsInTemplate = resolution.spriteFolders.some((folder) =>
          folder.files.some((candidate) => candidate.path === path)
        );
        const rasterized = shouldRenderWatchfaceText(
          String(digit),
          metricFontFamily,
          metricTypography
        );
        const canvas = fixedMetricDigitCanvas(
          file,
          style,
          fontSize,
          rasterized ? metricFontFamily : "",
          metricTypography,
          nativeScale
        );
        const masterCell = rasterized && !metricFontFamily && fontSize !== undefined && nativeScale !== 1
          ? fixedMetricDigitCanvas(file, style, fontSize, "", metricTypography, 1)
          : undefined;
        jobs.push({
          source: file,
          path,
          digit,
          width: canvas.width,
          height: canvas.height,
          color: style.color,
          rotation: style.rotation,
          fontFamily: metricFontFamily,
          fontSize: canvas.fontSize,
          typography: metricTypography,
          rasterized,
          create: !existsInTemplate,
          ...(masterCell ? { masterCell } : {})
        });
      });
      // The battery's "%" is its own template image: redraw it in the digits'
      // font, size and color, or it keeps the template lettering on the watch.
      const percent = metric.id === "battery" ? batteryPercentFile(resolution) : undefined;
      const firstDigit = source.files[0];
      if (percent && firstDigit) {
        const rasterized =
          shouldRenderWatchfaceText("0", metricFontFamily, metricTypography) &&
          shouldRenderWatchfaceText("%", metricFontFamily, metricTypography);
        const digitCell = fixedMetricDigitCanvas(
          firstDigit, style, fontSize, rasterized ? metricFontFamily : "", metricTypography, nativeScale
        );
        // A PNG "%" scales with the digits it sits beside, then by its own size.
        const look = style.percent;
        const size = percentSize(look);
        const glyphCell = size === 1 ? digitCell : {
          width: Math.max(1, Math.round(digitCell.width * size)),
          height: Math.max(1, Math.round(digitCell.height * size)),
          ...(digitCell.fontSize !== undefined ? { fontSize: digitCell.fontSize * size } : {})
        };
        const pngScale = digitCell.height * size / Math.max(1, firstDigit.height);
        const canvas = rasterized
          ? percentGlyphCanvas(percent, glyphCell, metricFontFamily, metricTypography)
          : {
              width: Math.max(1, Math.round(percent.width * pngScale)),
              height: Math.max(1, Math.round(percent.height * pngScale)),
              fontSize: undefined
            };
        jobs.push({
          source: percent,
          path: percent.path,
          digit: 0,
          text: "%",
          width: canvas.width,
          height: canvas.height,
          color: look?.color ?? style.color,
          rotation: style.rotation,
          fontFamily: metricFontFamily,
          fontSize: canvas.fontSize,
          typography: metricTypography,
          rasterized,
          create: false,
          allowDimensionOverride: true,
          ...(look?.gap || look?.align || size < 1
            ? { percentPlace: { cellHeight: digitCell.height, gap: (look?.gap ?? 0) * nativeScale, align: look?.align } }
            : {})
        });
      }
    }
  }
  const sourceAssets = await loadAssets([
    ...new Set(
      jobs.filter((job) => !job.rasterized).map((job) => job.source.path)
    )
  ]);
  const assetsByPath = new Map(sourceAssets.map((asset) => [asset.path, asset]));
  const replacements: CorosWatchfaceAssetReplacement[] = [];
  for (const job of jobs) {
    const rendered = job.rasterized
      ? await renderWatchfaceTextSprite(
          job.text ?? String(job.digit),
          job.width,
          job.height,
          job.fontFamily,
          job.color ??
            ("digitColor" in typography && typeof typography.digitColor === "string"
              ? typography.digitColor
              : "#ffffff"),
          job.typography,
          job.fontSize,
          job.masterCell
        )
      : await resizeAndTintSprite(
          assetsByPath.get(job.source.path)?.dataUrl ?? "",
          job.width,
          job.height,
          job.color
        );
    const dataUrl = await rotateSpriteInCanvas(
      rendered,
      job.width,
      job.height,
      job.rotation
    );
    const spaced = await spaceWatchfaceGlyph(dataUrl, job.typography.letterSpacing);
    replacements.push({
      path: job.path,
      dataUrl: job.percentPlace
        ? await placePercentGlyph(spaced, job.percentPlace.cellHeight, job.percentPlace.gap, job.percentPlace.align)
        : spaced,
      create: job.create,
      ...(job.allowDimensionOverride ? { allowDimensionOverride: true } : {})
    });
  }
  return replacements;
}

/** Resizes time-part positions around each two-digit group's own center. */
export function buildTimeStyleOverrides(
  details: CorosWatchfaceTemplateDetails,
  styles: WatchfaceTimeStyles,
  useStudioFolders = false,
  /** Face typography; `fontFamily` lets a font size measure the face font. */
  typography: WatchfaceTypography & { fontFamily?: string } = {}
): CorosWatchfaceConfigOverride[] {
  const overrides: CorosWatchfaceConfigOverride[] = [];
  const masterWidth = pickPreviewResolution(details)?.width;
  for (const resolution of details.resolutions) {
    const values: Record<string, string> = {};
    const nativeScale = masterWidth ? resolution.width / masterWidth : 1;
    const autoStyle = styles.autoTime;
    if (autoStyle && hasAutoAlignedTime(resolution)) {
      const autoFiles = findSpriteFolder(resolution, resolution.config.autoalign_time_font)?.files ?? [];
      const autoRect = parseConfigRect(resolution.config.autoalign_time_rect);
      // A font size resizes the box by the new digit cell, like a fixed metric.
      const factors = styleFontSize(autoStyle) !== undefined && autoFiles.length > 0 && autoRect
        ? fixedMetricRectFactors(
            autoFiles,
            timeSpriteCanvasSize(
              {
                width: Math.max(...autoFiles.slice(0, 10).map((file) => file.width)),
                height: Math.max(...autoFiles.slice(0, 10).map((file) => file.height))
              },
              autoStyle,
              typography,
              { family: autoStyle.fontFamily ?? typography.fontFamily ?? "", nativeScale }
            )
          )
        : null;
      const rect = factors && autoRect
        ? resizeConfigRectToCanvas(
            resolution.config.autoalign_time_rect ?? "",
            (autoRect.x1 - autoRect.x0) * factors.x,
            (autoRect.y1 - autoRect.y0) * factors.y
          )
        : scaleConfigRectValue(
            resolution.config.autoalign_time_rect ?? "",
            autoStyle.scale
          );
      if (rect) values.autoalign_time_rect = rect;
      if (useStudioFolders) {
        values.autoalign_time_font = timeStudioFolder("autoTime", "high");
      }
    }
    for (const part of WATCHFACE_TIME_PARTS) {
      const style = styles[part.id];
      if (!style) {
        continue;
      }
      // Templates may declare only one slot (seconds is often low-only, e.g.
      // an animated `time_second_low_font`). Requiring both slots left the
      // config on the template folder, so Studio sprites were dropped on export.
      const declared = part.digits.filter((digit) =>
        Boolean(resolution.config[digit.posKey]?.trim() && resolution.config[digit.fontKey]?.trim())
      );
      const planned = declared.flatMap((digit) => {
        const pos = parseConfigPos(resolution.config[digit.posKey]);
        const source = findSpriteFolder(resolution, resolution.config[digit.fontKey]);
        const sample = source?.files[0];
        return pos && source && sample
          ? [{
              digit,
              pos,
              source,
              sample,
              size: timeSpriteCanvasSize(sample, style, typography, {
                family: style.fontFamily ?? typography.fontFamily ?? "",
                nativeScale
              })
            }]
          : [];
      });
      if (planned.length === 0 || planned.length !== declared.length) {
        continue;
      }
      const x0 = Math.min(...planned.map((item) => item.pos.x));
      const y0 = Math.min(...planned.map((item) => item.pos.y));
      const x1 = Math.max(...planned.map((item) => item.pos.x + item.sample.width));
      const y1 = Math.max(...planned.map((item) => item.pos.y + item.sample.height));
      const centerX = (x0 + x1) / 2;
      const centerY = (y0 + y1) / 2;
      const normalizedScale = timeStyleScale(style, planned[0]!.sample, planned[0]!.size);
      const baseGap = planned[1]
        ? planned[1].pos.x - (planned[0]!.pos.x + planned[0]!.sample.width)
        : 0;
      const targetGap = baseGap * normalizedScale;
      const targetWidth =
        planned.reduce((sum, item) => sum + item.size.width, 0) +
        targetGap * (planned.length - 1);
      let targetX = centerX - targetWidth / 2;
      for (const item of planned) {
        const x = Math.round(targetX);
        const y = Math.round(
          centerY +
            (item.pos.y + item.sample.height / 2 - centerY) *
              normalizedScale -
            item.size.height / 2
        );
        values[item.digit.posKey] = `{${x},${y}}`;
        targetX += item.size.width + targetGap;
        if (useStudioFolders) {
          values[item.digit.fontKey] = timeStudioFolder(
            part.id,
            item.digit.slot
          );
        }
      }
    }
    if (Object.keys(values).length > 0) {
      overrides.push({ path: `${resolution.directory}/config.txt`, values });
    }
  }
  return overrides;
}

/**
 * The firmware positions each time digit independently, so canvas text
 * tracking alone cannot alter their gap. Move the high and low slots away
 * from (or toward) each other to make the editor's digit-spacing setting real
 * both in preview and in the final archive.
 */
export function timeTrackingOffset(part: string | undefined, slot: string | undefined, height: number, tracking: number): number {
  const gap = Math.round(height * Math.max(-0.35, Math.min(0.25, tracking)));
  if (part === "hours") return slot === "high" ? -gap : 0;
  if (part === "minutes") return slot === "low" ? gap : 0;
  return Math.round(gap / 2) * (slot === "high" ? -1 : slot === "low" ? 1 : 0);
}

export function buildTimeTrackingOverrides(
  details: CorosWatchfaceTemplateDetails,
  letterSpacing: number,
  styles: WatchfaceTimeStyles = {},
  /** Face typography, so a font size measures the same cell as the preview. */
  typography: WatchfaceTypography & { fontFamily?: string } = {}
): CorosWatchfaceConfigOverride[] {
  const overrides: CorosWatchfaceConfigOverride[] = [];
  const masterWidth = pickPreviewResolution(details)?.width;
  for (const resolution of details.resolutions) {
    const values: Record<string, string> = {};
    const nativeScale = masterWidth ? resolution.width / masterWidth : 1;
    for (const part of WATCHFACE_TIME_PARTS) {
      const partSpacing = Math.max(
        -0.35,
        Math.min(0.25, styles[part.id]?.letterSpacing ?? letterSpacing)
      );
      if (Math.abs(partSpacing) < 0.001) {
        continue;
      }
      const partStyle = styles[part.id];
      for (const digit of part.digits) {
        const position = parseConfigPos(resolution.config[digit.posKey]);
        const sample = findSpriteFolder(
          resolution,
          resolution.config[digit.fontKey]
        )?.files[0];
        if (!position || !sample) {
          continue;
        }
        const height = styleFontSize(partStyle) !== undefined
          ? timeSpriteCanvasSize(sample, partStyle, typography, {
              family: partStyle?.fontFamily ?? typography.fontFamily ?? "",
              nativeScale
            }).height
          : sample.height * normalizeSpriteScale(partStyle?.scale);
        const offset = timeTrackingOffset(part.id, digit.slot, height, partSpacing);
        values[digit.posKey] = `{${position.x + offset},${position.y}}`;
      }
    }
    if (Object.keys(values).length > 0) {
      overrides.push({ path: `${resolution.directory}/config.txt`, values });
    }
  }
  return overrides;
}

/** Generates isolated high/low digit folders for customized time parts. */
export async function buildTimeSpriteReplacements(
  details: CorosWatchfaceTemplateDetails,
  styles: WatchfaceTimeStyles,
  fontFamily: string,
  loadAssets: WatchfaceAssetLoader,
  typography: WatchfaceTypography = {}
): Promise<CorosWatchfaceAssetReplacement[]> {
  const jobs: {
    source: CorosWatchfaceSpriteFile;
    path: string;
    digit: number;
    width: number;
    height: number;
    contentWidth: number;
    contentHeight: number;
    tracking?: number;
    color?: string;
    rotation?: number;
    fontFamily: string;
    fontSize?: number;
    typography: WatchfaceTypography;
    rasterized: boolean;
  }[] = [];
  const masterWidth = pickPreviewResolution(details)?.width;
  for (const resolution of details.resolutions) {
    const nativeScale = masterWidth ? resolution.width / masterWidth : 1;
    const autoStyle = styles.autoTime;
    const autoSource = autoStyle && hasAutoAlignedTime(resolution)
      ? findSpriteFolder(resolution, resolution.config.autoalign_time_font)
      : null;
    if (autoStyle && autoSource) {
      const partFontFamily = autoStyle.fontFamily ?? fontFamily;
      const partTypography = resolveWatchfaceComponentTypography(typography, autoStyle);
      autoSource.files.slice(0, 10).forEach((file, value) => {
        const canvasSize = timeSpriteCanvasSize(
          file,
          autoStyle,
          partTypography,
          { family: partFontFamily, nativeScale }
        );
        const contentScale = timeStyleScale(autoStyle, file, canvasSize);
        jobs.push({
          source: file,
          path: `${resolution.directory}/${timeStudioFolder("autoTime", "high")}/${String(value).padStart(2, "0")}.png`,
          digit: value,
          tracking: partTypography.letterSpacing,
          width: canvasSize.width,
          height: canvasSize.height,
          contentWidth: Math.max(1, Math.round(file.width * contentScale)),
          contentHeight: Math.max(1, Math.round(file.height * contentScale)),
          color: autoStyle.color,
          rotation: autoStyle.rotation,
          fontFamily: partFontFamily,
          fontSize: canvasSize.fontSize,
          typography: partTypography,
          rasterized: shouldRenderWatchfaceText(
            String(value),
            partFontFamily,
            partTypography
          )
        });
      });
    }
    for (const part of WATCHFACE_TIME_PARTS) {
      const style = styles[part.id];
      if (!style) {
        continue;
      }
      const partFontFamily = style.fontFamily ?? fontFamily;
      const partTypography = resolveWatchfaceComponentTypography(typography, style);
      for (const digit of part.digits) {
        const source = findSpriteFolder(resolution, resolution.config[digit.fontKey]);
        if (!source) {
          continue;
        }
        source.files.slice(0, 10).forEach((file, value) => {
          const canvasSize = timeSpriteCanvasSize(
            file,
            style,
            partTypography,
            { family: partFontFamily, nativeScale }
          );
          const contentScale = timeStyleScale(style, file, canvasSize);
          jobs.push({
            source: file,
            path: `${resolution.directory}/${timeStudioFolder(part.id, digit.slot)}/${String(value).padStart(2, "0")}.png`,
            digit: value,
            width: canvasSize.width,
            height: canvasSize.height,
            contentWidth: Math.max(1, Math.round(file.width * contentScale)),
            contentHeight: Math.max(1, Math.round(file.height * contentScale)),
            color: style.color,
            rotation: style.rotation,
            fontFamily: partFontFamily,
            fontSize: canvasSize.fontSize,
            typography: partTypography,
            rasterized: shouldRenderWatchfaceText(
              String(value),
              partFontFamily,
              partTypography
            )
          });
        });
      }
    }
  }
  const sourceAssets = await loadAssets([
    ...new Set(
      jobs.filter((job) => !job.rasterized).map((job) => job.source.path)
    )
  ]);
  const assetsByPath = new Map(sourceAssets.map((asset) => [asset.path, asset]));
  const replacements: CorosWatchfaceAssetReplacement[] = [];
  for (const job of jobs) {
    const rendered = job.rasterized
      ? await renderWatchfaceTextSprite(
          String(job.digit),
          job.width,
          job.height,
          job.fontFamily,
          job.color ??
            ("digitColor" in typography && typeof typography.digitColor === "string"
              ? typography.digitColor
              : "#ffffff"),
          job.typography,
          job.fontSize
        )
      : await centerSpriteOnCanvas(
          await resizeAndTintSprite(
            assetsByPath.get(job.source.path)?.dataUrl ?? "",
            job.contentWidth,
            job.contentHeight,
            job.color
          ),
          job.width,
          job.height
        );
    const dataUrl = await rotateSpriteInCanvas(
      rendered,
      job.width,
      job.height,
      job.rotation
    );
    replacements.push({ path: job.path, dataUrl: await spaceWatchfaceGlyph(dataUrl, job.tracking), create: true });
  }
  return replacements;
}

/**
 * An aligned date keeps at least the template's box, centered where it was,
 * so alignment moves the text inside the box rather than the box itself.
 */
function alignedDateRectWidth(
  rectValue: string | undefined,
  contentWidth: number,
  align?: WatchfaceHorizontalAlign
): number {
  const rect = align ? parseConfigRect(rectValue) : null;
  return rect ? Math.max(contentWidth, rect.x1 - rect.x0) : contentWidth;
}

function datePartIdForRectKey(rectKey: string): WatchfaceDatePartId | undefined {
  // Translated tables (french_date_week_rect, …) follow the English part.
  return WATCHFACE_DATE_PARTS.find((part) =>
    rectKey.endsWith(part.rectKey.replace(/^english/, ""))
  )?.id;
}

/** Isolates date sprite folders and follows exact PNG dimensions when present. */
export function buildDateStyleOverrides(
  details: CorosWatchfaceTemplateDetails,
  styles: WatchfaceDateStyles,
  useStudioFolders = false
): CorosWatchfaceConfigOverride[] {
  const overrides: CorosWatchfaceConfigOverride[] = [];
  const masterWidth = pickPreviewResolution(details)?.width;
  for (const resolution of details.resolutions) {
    const nativeScale = masterWidth ? resolution.width / masterWidth : 1;
    const values: Record<string, string> = {};
    for (const part of WATCHFACE_DATE_PARTS) {
      const style = styles[part.id];
      const source = findSpriteFolder(resolution, resolution.config[part.fontKey]);
      if (!style || !source) {
        continue;
      }
      const monthLabels = part.id === "dateMonth" && dateMonthUsesLabels(source, style);
      const sizes = Array.from(
        { length: part.kind === "week" ? 7 : monthLabels ? 12 : 10 },
        (_, value) =>
          dateSpriteCanvasSize(resolution, part.id, style, value, nativeScale)
      ).filter((size): size is NonNullable<typeof size> => Boolean(size));
      // Month words drawn over digit-only pictures are a word wide; the
      // template's box was sized for digits.
      const followsNativeSize = sizes.some((size) => size.native) ||
        (part.id === "dateMonth" && dateMonthWordsLackPictures(source, style));
      const rectGlyphCount =
        part.id === "dateDay" || (part.id === "dateMonth" && !monthLabels)
          ? 2
          : 1;
      const rect = followsNativeSize
        ? resizeConfigRectValue(
            resolution.config[part.rectKey] ?? "",
            alignedDateRectWidth(
              resolution.config[part.rectKey],
              Math.max(...sizes.map((size) => size.width)) * rectGlyphCount,
              style.align
            ),
            Math.max(...sizes.map((size) => size.height))
          )
        : resolution.config[part.rectKey];
      if (!rect) continue;
      values[part.rectKey] = alignConfigRectValue(rect, style.align);
      if (style.color) {
        const colorKey = part.fontKey.replace(/_font$/, "_font_color");
        if (
          Object.prototype.hasOwnProperty.call(resolution.config, colorKey)
        ) {
          values[colorKey] = configHexColor(style.color);
        }
      }
      if (useStudioFolders) {
        values[part.fontKey] = part.studioFolder;
      }
    }
    if (Object.keys(values).length > 0) {
      overrides.push({ path: `${resolution.directory}/config.txt`, values });
    }
  }
  return overrides;
}

export interface WatchfaceDateSpriteComposition {
  replacements: CorosWatchfaceAssetReplacement[];
  /** Native-size date rectangles, centered on the template position. */
  configOverrides: CorosWatchfaceConfigOverride[];
}

/** Resizes a firmware rectangle around its center without clamping to the face. */
export function resizeConfigRectToCanvas(
  value: string,
  width: number,
  height: number
): string | null {
  const match = value.match(
    /^\{\s*(-?\d+)\s*,\s*(-?\d+)\s*,\s*(-?\d+)\s*,\s*(-?\d+)\s*((?:,[^}]*)?)\}$/
  );
  if (!match) {
    return null;
  }
  const centerX = (Number(match[1]) + Number(match[3])) / 2;
  const centerY = (Number(match[2]) + Number(match[4])) / 2;
  const normalizedWidth = Math.max(1, Math.round(width));
  const normalizedHeight = Math.max(1, Math.round(height));
  const x0 = Math.round(centerX - normalizedWidth / 2);
  const y0 = Math.round(centerY - normalizedHeight / 2);
  return `{${x0},${y0},${x0 + normalizedWidth},${y0 + normalizedHeight}${match[5]}}`;
}

/**
 * The watch languages whose weekday and month tables get translated words:
 * one choice for both, the one picked in Send. withWatchLanguages writes it
 * onto a custom weekday's style, which the weekday copies also follow
 * (applyWeekdayLanguageOverrides); a face without one keeps the project's.
 */
function dateWordLanguages(
  styles: WatchfaceDateStyles,
  watchLanguages: "all" | "english" | string[] | undefined
): "all" | "english" | string[] {
  const weekday = styles.weekday;
  if (!weekday) return watchLanguages ?? "all";
  return weekday.overwriteAllLanguages ? "all" : weekday.overwriteLanguages ?? [];
}

/** Generates isolated date sprites and any native-size date rectangles. */
export async function buildDateSpriteComposition(
  details: CorosWatchfaceTemplateDetails,
  styles: WatchfaceDateStyles,
  options: Pick<
    WatchfaceStudioOptions,
    "fontFamily" | "digitColor" | "tintLabels" | "fontWeight" | "fontStyle" | "letterSpacing" | "rasterFont"
  > & {
    /** The project's watch languages, for a face without a custom weekday (see dateWordLanguages). */
    watchLanguages?: "all" | "english" | string[];
  },
  loadAssets: WatchfaceAssetLoader
): Promise<WatchfaceDateSpriteComposition> {
  const jobs: {
    source: CorosWatchfaceSpriteFile;
    path: string;
    value: number;
    width: number;
    height: number;
    kind: "digits" | "week" | "month";
    text: string;
    fontFamily: string;
    /** This tree's explicit font size, for a desktop font. */
    fontSize?: number;
    typography: WatchfaceTypography;
    rasterized: boolean;
    color?: string;
    rotation?: number;
    /** Places variable-width labels inside their shared frame canvas. */
    align?: WatchfaceHorizontalAlign;
    zoom: number;
    exactCanvas: boolean;
    nativeSize: boolean;
    configPath: string;
    groupKey: string;
    rectKey: string;
    rectValue: string;
    rectGlyphCount: number;
    create: boolean;
    /** The word set this label belongs to, when a desktop font draws words. */
    labels?: string[];
  }[] = [];
  // Translated word tables, by `${directory}|${language}`, and their config.
  const translatedWeekdays = new Set<string>();
  const languageOverrides: CorosWatchfaceConfigOverride[] = [];
  const styledDateRects = buildDateStyleOverrides(details, styles, true);
  const masterWidth = pickPreviewResolution(details)?.width;
  for (const resolution of details.resolutions) {
    const nativeScale = masterWidth ? resolution.width / masterWidth : 1;
    for (const part of WATCHFACE_DATE_PARTS) {
      const style = styles[part.id];
      const source = style
        ? findSpriteFolder(resolution, resolution.config[part.fontKey])
        : null;
      if (!style || !source) {
        continue;
      }
      const partTypography = resolveWatchfaceComponentTypography(options, style);
      const partFontFamily = part.id === "dateMonth"
        ? dateMonthWordFontFamily(source, style, style.fontFamily ?? options.fontFamily, partTypography)
        : style.fontFamily ?? options.fontFamily;
      const normalizedScale = normalizeSpriteScale(style.scale);
      const monthLabels = part.id === "dateMonth" && dateMonthUsesLabels(source, style);
      const limit = part.kind === "week" ? 7 : monthLabels ? 12 : 10;
      // A desktop font spells its own words in the chosen letter style; PNG
      // label sets keep the template's English capitals as glyph keys.
      const wordKind = partFontFamily && (part.kind === "week" || monthLabels)
        ? (part.kind === "week" ? "week" : "month")
        : null;
      const words = wordKind ? watchfaceDateLabels(wordKind, style.labelStyle) : undefined;
      const firstJob = jobs.length;
      Array.from({ length: limit }, (_, value) => ({
        value,
        file: source.files[value] ?? source.files[0]
      })).forEach(({ file, value }) => {
        if (!file) return;
        const path = `${resolution.directory}/${part.studioFolder}/${String(value).padStart(2, "0")}.png`;
        const existsInTemplate = resolution.spriteFolders.some((folder) =>
          folder.files.some((candidate) => candidate.path === path)
        );
        const canvasSize = dateSpriteCanvasSize(
          resolution,
          part.id,
          style,
          value,
          nativeScale
        );
        jobs.push({
          source: file,
          path,
          value,
          width: canvasSize?.width ?? file.width,
          height: canvasSize?.height ?? file.height,
          kind: monthLabels ? "month" : part.kind,
          text: words?.[value] ?? (monthLabels
            ? corosMonthLabelForSpriteIndex(value) ?? String(value)
            : part.kind === "week"
              ? WEEKDAY_LABELS[value] ?? String(value)
              : String(value)),
          labels: words,
          fontFamily: partFontFamily,
          fontSize: partFontFamily && styleFontSize(style) !== undefined
            ? styleFontSize(style)! * nativeScale
            : undefined,
          typography: partTypography,
          rasterized: shouldRenderWatchfaceText(
            monthLabels
              ? corosMonthLabelForSpriteIndex(value) ?? String(value)
              : part.kind === "week"
                ? WEEKDAY_LABELS[value] ?? String(value)
                : String(value),
            partFontFamily,
            partTypography
          ),
          color: style.color,
          rotation: style.rotation,
          align: part.kind === "week" || monthLabels ? style.align : undefined,
          zoom: normalizedScale,
          exactCanvas: canvasSize?.native ?? false,
          nativeSize:
            !canvasSize?.native &&
            (part.id === "weekday" || part.id === "dateDay") &&
            (style.nativeSize ??
              Boolean(style.fontFamily || style.rasterFont)),
          configPath: `${resolution.directory}/config.txt`,
          groupKey: `${resolution.directory}/config.txt|${part.rectKey}`,
          rectKey: part.rectKey,
          rectValue: resolution.config[part.rectKey]!,
          rectGlyphCount: part.id === "dateDay" ? 2 : 1,
          create: !existsInTemplate
        });
      });
      if (!wordKind || !style.translateLabels) continue;
      // Each watch language the template declares gets its own word table.
      const tableField = part.rectKey.replace(/^english_date_|_rect$/g, "");
      const chosen = dateWordLanguages(styles, options.watchLanguages);
      const englishJobs = jobs.slice(firstJob);
      const styledRect = styledDateRects
        .filter((override) => override.path === `${resolution.directory}/config.txt`)
        .reduce<string | undefined>((value, override) => override.values[part.rectKey] ?? value, undefined) ??
        resolution.config[part.rectKey];
      for (const key of Object.keys(resolution.config)) {
        const language = new RegExp(`^([a-z_]+)_date_${tableField}_font$`).exec(key)?.[1];
        if (!language || language === "english" || language.startsWith("control_") || !WATCH_LANGUAGE_LOCALES[language]) continue;
        if (chosen !== "all" && (chosen === "english" || !chosen.includes(language))) continue;
        const rectKey = `${language}_date_${tableField}_rect`;
        // The exporter rejects keys a template never declared.
        if (!(rectKey in resolution.config)) continue;
        const localized = watchfaceDateLabels(wordKind, style.labelStyle, language);
        const folder = `${part.studioFolder}_${language}`;
        for (const job of englishJobs) {
          jobs.push({
            ...job,
            path: `${resolution.directory}/${folder}/${String(job.value).padStart(2, "0")}.png`,
            text: localized[job.value] ?? job.text,
            labels: localized,
            groupKey: `${job.configPath}|${rectKey}`,
            rectKey,
            create: true
          });
        }
        const colorKey = `${language}_date_${tableField}_font_color`;
        languageOverrides.push({
          path: `${resolution.directory}/config.txt`,
          values: {
            [`${language}_date_${tableField}_font`]: folder,
            ...(colorKey in resolution.config ? { [colorKey]: "" } : {}),
            // Natural-width tables size their own rect below.
            ...(englishJobs.some((job) => job.nativeSize) || !styledRect
              ? {}
              : { [rectKey]: styledRect })
          }
        });
        if (wordKind === "week") translatedWeekdays.add(`${resolution.directory}|${language}`);
      }
    }
  }
  const assets = await loadAssets([
    ...new Set(
      jobs.filter((job) => !job.rasterized).map((job) => job.source.path)
    )
  ]);
  const assetsByPath = new Map(assets.map((asset) => [asset.path, asset]));
  // Template digit art is fitted as a set, like the preview.
  const digitSets = new Map<string, string[]>();
  for (const job of jobs) {
    if (job.kind !== "digits" || job.rasterized) continue;
    const dataUrl = assetsByPath.get(job.source.path)?.dataUrl;
    if (!dataUrl) continue;
    const set = digitSets.get(job.groupKey) ?? [];
    set.push(dataUrl);
    digitSets.set(job.groupKey, set);
  }
  const replacements: CorosWatchfaceAssetReplacement[] = [];
  const nativeGroups = new Map<
    string,
    Array<{
      job: (typeof jobs)[number];
      dataUrl: string;
      width: number;
      height: number;
    }>
  >();
  for (const job of jobs) {
    const asset = assetsByPath.get(job.source.path);
    if (!asset && !job.rasterized) {
      continue;
    }
    if (job.nativeSize) {
      const targetHeight = Math.max(1, Math.round(job.height * job.zoom));
      const unspacedDataUrl = job.rasterized
        ? await renderNativeWatchfaceTextSprite(
            job.text,
            targetHeight,
            job.fontFamily,
            job.color ?? options.digitColor,
            job.typography
          )
        : await renderNativeRasterImageSprite(
            asset!.dataUrl,
            targetHeight,
            job.color ??
              (job.kind === "week" && options.tintLabels
                ? options.digitColor
                : undefined),
            Boolean(
              job.color ||
                (job.kind === "week" && options.tintLabels)
            ),
            job.kind === "week" ? job.typography.letterSpacing : 0,
            job.kind === "week" ? job.text.length : 0
          );
      const dataUrl = /^\d$/.test(job.text) ? await spaceWatchfaceGlyph(unspacedDataUrl, job.typography.letterSpacing) : unspacedDataUrl;
      const image = await loadStudioImage(dataUrl);
      const group = nativeGroups.get(job.groupKey) ?? [];
      group.push({
        job,
        dataUrl,
        width: image.naturalWidth,
        height: image.naturalHeight
      });
      nativeGroups.set(job.groupKey, group);
      continue;
    }
    // A desktop font sizes the whole set itself; see renderDateFontSprite.
    if (job.rasterized && job.fontFamily) {
      const fontDataUrl = await renderDateFontSprite(
        job.text,
        job.width,
        job.height,
        job.fontFamily,
        job.color ?? options.digitColor,
        job.typography,
        job.exactCanvas ? 1 : job.zoom,
        job.align,
        job.labels ?? (job.kind === "week" ? WEEKDAY_LABELS : job.kind === "month" ? WATCHFACE_MONTH_LABELS : undefined),
        job.fontSize
      );
      const dataUrl = await rotateSpriteInCanvas(
        await alignVisibleSpriteInCanvas(fontDataUrl, job.align),
        job.width,
        job.height,
        job.rotation
      );
      replacements.push({
        path: job.path,
        dataUrl: /^\d$/.test(job.text) ? await spaceWatchfaceGlyph(dataUrl, job.typography.letterSpacing) : dataUrl,
        create: job.create,
        ...(job.exactCanvas ? { allowDimensionOverride: true } : {})
      });
      continue;
    }
    const baseDataUrl = job.rasterized
      ? await renderWatchfaceTextSprite(
          job.text,
          job.width,
          job.height,
          job.fontFamily,
          job.color ?? options.digitColor,
          job.typography
        )
      : job.kind === "week" &&
          Math.abs(job.typography.letterSpacing ?? 0) >= 0.001
        ? await renderNativeRasterImageSprite(
            asset!.dataUrl,
            job.height,
            job.color ??
              (options.tintLabels ? options.digitColor : undefined),
            Boolean(job.color || options.tintLabels),
            job.typography.letterSpacing,
            job.text.length
          )
        : job.kind === "digits" && !job.exactCanvas
          ? await resizeAndTintSprite(
              await fitVisibleSpriteToCanvas(
                asset!.dataUrl,
                job.width,
                job.height,
                job.zoom,
                job.align,
                digitSets.get(job.groupKey)
              ),
              job.width,
              job.height,
              job.color
            )
        : await resizeAndTintSprite(
            asset!.dataUrl,
            job.width,
            job.height,
            job.color ??
              (job.kind !== "digits" && options.tintLabels
                ? options.digitColor
                : undefined)
          );
    const fittedDataUrl = job.kind === "digits" && !job.rasterized && !job.exactCanvas
      ? baseDataUrl
      : job.exactCanvas
      ? job.kind === "week" &&
          Math.abs(job.typography.letterSpacing ?? 0) >= 0.001
        ? await fitVisibleSpriteToCanvas(
            baseDataUrl,
            job.width,
            job.height,
            1,
            job.align
          )
        : baseDataUrl
      : await fitVisibleSpriteToCanvas(
          baseDataUrl,
          job.width,
          job.height,
          job.zoom,
          job.align
        );
    const dataUrl = await rotateSpriteInCanvas(
      await alignVisibleSpriteInCanvas(fittedDataUrl, job.align),
      job.width,
      job.height,
      job.rotation
    );
    replacements.push({
      path: job.path,
      dataUrl: /^\d$/.test(job.text) ? await spaceWatchfaceGlyph(dataUrl, job.typography.letterSpacing) : dataUrl,
      create: job.create,
      ...(job.exactCanvas ? { allowDimensionOverride: true } : {})
    });
  }

  const configOverrides: CorosWatchfaceConfigOverride[] = [];
  for (const group of nativeGroups.values()) {
    const width = Math.max(...group.map((entry) => entry.width));
    const height = Math.max(...group.map((entry) => entry.height));
    for (const entry of group) {
      const centered = await alignVisibleSpriteInCanvas(
        await centerSpriteOnCanvas(entry.dataUrl, width, height, entry.job.align),
        entry.job.align
      );
      replacements.push({
        path: entry.job.path,
        dataUrl: await rotateSpriteInCanvas(
          centered,
          width,
          height,
          entry.job.rotation
        ),
        create: entry.job.create,
        allowDimensionOverride: true
      });
    }
    const first = group[0]!;
    const align = styles[datePartIdForRectKey(first.job.rectKey)!]?.align;
    const rect = resizeConfigRectToCanvas(
      first.job.rectValue,
      alignedDateRectWidth(first.job.rectValue, width * first.job.rectGlyphCount, align),
      height
    );
    if (rect) {
      configOverrides.push({
        path: first.job.configPath,
        values: { [first.job.rectKey]: alignConfigRectValue(rect, align) }
      });
    }
  }
  return applyWeekdayLanguageOverrides(
    details,
    styles,
    { replacements, configOverrides: [...configOverrides, ...languageOverrides] },
    translatedWeekdays
  );
}

/** Copy the composed weekday into firmware-native locale folders only when opted in. */
export function applyWeekdayLanguageOverrides(
  details: CorosWatchfaceTemplateDetails,
  styles: WatchfaceDateStyles,
  composition: WatchfaceDateSpriteComposition,
  /** `${directory}|${language}` tables that already got translated words. */
  translated: ReadonlySet<string> = new Set()
): WatchfaceDateSpriteComposition {
  const allLanguages = styles.weekday?.overwriteAllLanguages === true;
  const selected = new Set(styles.weekday?.overwriteLanguages ?? []);
  if (!allLanguages && selected.size === 0) return composition;
  selected.add("english");
  const replacements = new Map(composition.replacements.map((asset) => [asset.path, asset]));
  const configOverrides = [...composition.configOverrides];
  const styledRects = buildDateStyleOverrides(details, styles, true);
  for (const resolution of details.resolutions) {
    const path = `${resolution.directory}/config.txt`;
    const rect = [...styledRects, ...composition.configOverrides]
      .filter((override) => override.path === path)
      .reduce((value, override) => override.values.english_date_week_rect ?? value,
        resolution.config.english_date_week_rect);
    const weekdays = Array.from({ length: 7 }, (_, index) =>
      replacements.get(`${resolution.directory}/cl_weekday/${String(index).padStart(2, "0")}.png`));
    if (!rect || weekdays.some((asset) => !asset)) continue;
    const values: Record<string, string> = {};
    for (const [fontKey, font] of Object.entries(resolution.config)) {
      if (!fontKey.endsWith("_date_week_font") || fontKey.startsWith("control_")) continue;
      const language = fontKey.replace(/_date_week_font$/, "");
      if (!allLanguages && !selected.has(language)) continue;
      if (translated.has(`${resolution.directory}|${language}`)) continue;
      const folder = findSpriteFolder(resolution, font);
      if (!folder || folder.files.length < 7) continue;
      // Avoid modifying an unselected language that shares this font folder.
      const sharedWithUnselected = !allLanguages && Object.entries(resolution.config).some(
        ([key, value]) => key.endsWith("_date_week_font") && value === font &&
          !selected.has(key.replace(/_date_week_font$/, ""))
      );
      const targetFont = sharedWithUnselected ? `cl_weekday_${language}` : font;
      weekdays.forEach((asset, index) => {
        const target = folder.files[index]!;
        const targetPath = sharedWithUnselected
          ? `${resolution.directory}/${targetFont}/${String(index).padStart(2, "0")}.png`
          : target.path;
        replacements.set(targetPath, {
          path: targetPath, dataUrl: asset!.dataUrl, allowDimensionOverride: true,
          ...(sharedWithUnselected ? { create: true } : {})
        });
      });
      values[fontKey] = targetFont;
      values[fontKey.replace(/_font$/, "_rect")] = rect;
      // The composed PNG already contains its color.
      const colorKey = `${fontKey}_color`;
      if (colorKey in resolution.config) values[colorKey] = "";
    }
    if (Object.keys(values).length) configOverrides.push({ path, values });
  }
  return { replacements: [...replacements.values()], configOverrides };
}

/** Applies config overrides to a details copy for live previewing. */
export function applyConfigOverridesToDetails(
  details: CorosWatchfaceTemplateDetails,
  overrides: CorosWatchfaceConfigOverride[]
): CorosWatchfaceTemplateDetails {
  const byPath = new Map(overrides.map((entry) => [entry.path, entry.values]));
  const applyValues = (
    config: Record<string, string>,
    values: Record<string, string>
  ) => {
    const next = { ...config };
    for (const [key, value] of Object.entries(values)) {
      if (value === COROS_CONFIG_DELETE_VALUE) {
        delete next[key];
      } else {
        next[key] = value;
      }
    }
    return next;
  };
  return {
    ...details,
    resolutions: details.resolutions.map((resolution) => {
      const values = byPath.get(`${resolution.directory}/config.txt`);
      const aodValues = byPath.get(`${resolution.directory}/AODconfig.txt`);
      return values || aodValues
        ? {
            ...resolution,
            arcCutRole: watchfaceArcCutRole(resolution) ?? undefined,
            ...(values
              ? { config: applyValues(resolution.config, values) }
              : {}),
            ...(aodValues
              ? { aodConfig: applyValues(resolution.aodConfig, aodValues) }
              : {})
          }
        : resolution;
    })
  };
}

/** Combines independent config edits into one entry per config file. */
export function mergeConfigOverrides(
  ...groups: CorosWatchfaceConfigOverride[][]
): CorosWatchfaceConfigOverride[] {
  const merged = new Map<string, Record<string, string>>();
  for (const group of groups) {
    for (const override of group) {
      merged.set(override.path, {
        ...(merged.get(override.path) ?? {}),
        ...override.values
      });
    }
  }
  return [...merged].map(([path, values]) => ({ path, values }));
}

/**
 * Coalesces sprite jobs that target the same archive path. Later groups win,
 * allowing component-specific styling to override a global font/tint pass.
 */
export function mergeAssetReplacements(
  ...groups: CorosWatchfaceAssetReplacement[][]
): CorosWatchfaceAssetReplacement[] {
  const merged = new Map<string, CorosWatchfaceAssetReplacement>();
  for (const group of groups) {
    for (const replacement of group) {
      merged.set(replacement.path, replacement);
    }
  }
  return [...merged.values()];
}

/**
 * Movable element groups, matched against the template's own config keys.
 * Positions (`{x,y}`) and rects (`{x0,y0,x1,y1,align}`) are both shiftable.
 */
export const WATCHFACE_LAYOUT_GROUPS: WatchfaceLayoutGroup[] = [
  {
    id: "autoTime",
    label: msg("Time"),
    patterns: [/^autoalign_time_rect$/]
  },
  {
    id: "hours",
    label: msg("Hour digits"),
    patterns: [/^time_hour_(high|low)_pos$/]
  },
  {
    id: "minutes",
    label: msg("Minute digits"),
    patterns: [/^time_minute_(high|low)_pos$/]
  },
  {
    id: "seconds",
    label: msg("Seconds"),
    patterns: [/^time_second_(high|low)_pos$/]
  },
  {
    id: "analogCenter",
    label: msg("Analog center"),
    // Every analog hand and center overlay rotates or draws around this one
    // shared firmware coordinate; none of those PNG keys has its own position.
    patterns: [/^time_center_pos$/]
  },
  {
    id: "weekday",
    label: msg("Weekday"),
    // control_<language>_date_* rects belong to the selectable slot and are
    // relative to its origin, so they are not fixed date layers.
    patterns: [/^(?!control_)[a-z_]+_date_week_rect$/]
  },
  {
    id: "dateMonth",
    label: msg("Date month"),
    patterns: [/^(?!control_)[a-z_]+_date_month_rect$/]
  },
  {
    id: "dateDay",
    label: msg("Date day"),
    patterns: [/^(?!control_)[a-z_]+_date_day_rect$/]
  },
  {
    id: "separators",
    label: msg("Time & date separators"),
    patterns: [/^arc_cut_icon_pos$/]
  },
  {
    // The same key when the face uses arc_cut_icon as a progress mask rather
    // than its date slash; layoutGroupKeys routes it to exactly one group.
    id: "arcCut",
    label: msg("Arc cut overlay"),
    patterns: [/^arc_cut_icon_pos$/]
  },
  {
    id: "battery",
    label: msg("Battery data"),
    patterns: [/^battery_level_rect$/]
  },
  {
    id: "batteryIcon",
    label: msg("Battery icon"),
    patterns: [/^battery_icon_pos$/]
  },
  {
    id: "complication",
    label: msg("Data chosen on watch"),
    // Child control positions are relative to this origin. Moving both the
    // origin and every child would apply the offset twice on the watch.
    patterns: [/^rect_control\d+_pos$/]
  },
  ...[
    ...new Map(
      CONTROL_STATUS_PREVIEW_DEFINITIONS.map((definition) => [
        definition.layoutGroupId,
        definition
      ])
    ).values()
  ].map(({ layoutGroupId, label, positionKey }) => ({
    id: layoutGroupId,
    label,
    patterns: [new RegExp(`^${positionKey}$`)]
  })),
  {
    id: "heartRate",
    label: msg("Heart rate"),
    patterns: [/^heartreate_level_rect$/]
  },
  {
    id: "steps",
    label: msg("Steps"),
    patterns: [/^step_rect$/]
  },
  {
    id: "calories",
    label: msg("Calories"),
    patterns: [/^kcal_rect$/]
  },
  {
    id: "exercise",
    label: msg("Exercise"),
    patterns: [/^exercise_(hour|minute)_rect$/]
  },
  {
    id: "elevation",
    label: msg("Elevation"),
    patterns: [/^elevation_rect$/]
  },
  {
    id: "temperature",
    label: msg("Temperature (watch sensor)"),
    patterns: [/^temperature_rect$/]
  }
];

/** Shifts a `{x,y}` or `{x0,y0,x1,y1,…}` config value, keeping other syntax. */
export function offsetConfigValue(
  value: string,
  dx: number,
  dy: number
): string | null {
  const pos = value.match(/^\{\s*(-?\d+)\s*,\s*(-?\d+)\s*\}$/);
  if (pos) {
    return `{${Number(pos[1]) + dx},${Number(pos[2]) + dy}}`;
  }
  const rect = value.match(
    /^\{\s*(-?\d+)\s*,\s*(-?\d+)\s*,\s*(-?\d+)\s*,\s*(-?\d+)\s*((?:,[^}]*)?)\}$/
  );
  if (rect) {
    return `{${Number(rect[1]) + dx},${Number(rect[2]) + dy},${Number(rect[3]) + dx},${Number(rect[4]) + dy}${rect[5]}}`;
  }
  return null;
}

/** The config keys of one resolution that a layout group would move. */
export function layoutGroupKeys(
  resolution: CorosWatchfaceResolutionDetails,
  group: WatchfaceLayoutGroup
): string[] {
  const autoAligned = hasAutoAlignedTime(resolution);
  if (
    (group.id === "autoTime" && !autoAligned) ||
    ((group.id === "hours" || group.id === "minutes") && autoAligned)
  ) {
    return [];
  }
  if (group.id === "separators" || group.id === "arcCut") {
    const overlay = watchfaceArcCutRole(resolution) === "overlay";
    if (overlay !== (group.id === "arcCut")) {
      return [];
    }
  }
  let byGroup = layoutGroupKeysCache.get(resolution.config);
  if (!byGroup) layoutGroupKeysCache.set(resolution.config, (byGroup = new Map()));
  let keys = byGroup.get(group);
  if (!keys) {
    keys = Object.keys(resolution.config).filter(
      (key) =>
        group.patterns.some((pattern) => pattern.test(key)) &&
        offsetConfigValue(resolution.config[key]!, 0, 0) !== null
    );
    byGroup.set(group, keys);
  }
  // A copy: callers may change what they get.
  return [...keys];
}
/** layoutGroupKeys' walk over a config, once per config object and group (see hasUsableControlSlot). */
const layoutGroupKeysCache = new WeakMap<Record<string, string>, Map<WatchfaceLayoutGroup, string[]>>();

/**
 * Another language's month or day box that is English's in the template. The exporter copies English's final box onto
 * it (mirrorEnglishDateOverrides in archive/config.ts), size and alignment included; moving it here as well would
 * stop that, and a watch in that language would draw the moved but unstyled box.
 */
function followsEnglishDateBox(config: Record<string, string>, key: string): boolean {
  const m = /^((?!control_)[a-z_]+)_date_(month|day)_rect$/.exec(key);
  return !!m && m[1] !== "english" && config[key] === config[`english_date_${m[2]}_rect`];
}

/**
 * Turns per-group pixel offsets (in the largest resolution's coordinates)
 * into config.txt overrides for every resolution, scaled proportionally.
 * The AOD layout is intentionally left untouched.
 */
export function buildLayoutOverrides(
  details: CorosWatchfaceTemplateDetails,
  offsets: Record<string, WatchfaceLayoutOffset>,
  /** The template before Studio's styling: which language date boxes are English's (followsEnglishDateBox). */
  template: CorosWatchfaceTemplateDetails = details
): CorosWatchfaceConfigOverride[] {
  const base = pickPreviewResolution(details);
  if (!base) {
    return [];
  }
  const overrides: CorosWatchfaceConfigOverride[] = [];
  for (const resolution of details.resolutions) {
    const scale = resolution.width / base.width;
    const values: Record<string, string> = {};
    for (const group of WATCHFACE_LAYOUT_GROUPS) {
      const offset = offsets[group.id];
      if (!offset || (offset.dx === 0 && offset.dy === 0)) {
        continue;
      }
      const dx = Math.round(offset.dx * scale);
      const dy = Math.round(offset.dy * scale);
      if (dx === 0 && dy === 0) {
        continue;
      }
      for (const key of layoutGroupKeys(resolution, group)) {
        const own = template.resolutions.find((r) => r.directory === resolution.directory)?.config ?? resolution.config;
        if (followsEnglishDateBox(own, key)) continue;
        const shifted = offsetConfigValue(resolution.config[key]!, dx, dy);
        if (shifted !== null) {
          values[key] = shifted;
        }
      }
    }
    if (Object.keys(values).length > 0) {
      overrides.push({ path: `${resolution.directory}/config.txt`, values });
    }
  }
  return overrides;
}

/** Hides firmware-backed editor layers by clearing their position/rect keys. */
export function buildLayerVisibilityOverrides(
  details: CorosWatchfaceTemplateDetails,
  visibility: Record<string, boolean>
): CorosWatchfaceConfigOverride[] {
  const overrides: CorosWatchfaceConfigOverride[] = [];
  for (const resolution of details.resolutions) {
    const values: Record<string, string> = {};
    for (const group of WATCHFACE_LAYOUT_GROUPS) {
      if (visibility[group.id] !== false) {
        continue;
      }
      for (const key of layoutGroupKeys(resolution, group)) {
        values[key] = "";
      }
      if (group.id === "separators" || group.id === "arcCut") {
        const overlay = watchfaceArcCutRole(resolution) === "overlay";
        const keys = group.id === "arcCut"
          ? overlay ? ["arc_cut_icon", "arc_cut_on_icon", "arc_cut_off_icon"] : []
          : overlay ? ["colon_icon"] : ["colon_icon", "arc_cut_icon"];
        for (const key of keys) {
          if (Object.prototype.hasOwnProperty.call(resolution.config, key)) {
            values[key] = "";
          }
        }
      }
      // The fixed battery icon and static temperature are fully removed (their
      // keys deleted, not left blank) so the exported config matches official
      // faces, which simply omit these entries when the element is absent.
      // Nothing else re-emits these keys, so the deletion sticks through merge.
      if (group.id === "batteryIcon") {
        for (const key of ["battery_icon_pos", "battery_icon_dir"]) {
          if (Object.prototype.hasOwnProperty.call(resolution.config, key)) {
            values[key] = COROS_CONFIG_DELETE_VALUE;
          }
        }
      }
      if (group.id === "temperature") {
        for (const key of [
          "temperature_rect",
          "temperature_font",
          "temperature_font_color",
          "temperature_negative_sign_icon"
        ]) {
          if (Object.prototype.hasOwnProperty.call(resolution.config, key)) {
            values[key] = COROS_CONFIG_DELETE_VALUE;
          }
        }
      }
    }
    if (Object.keys(values).length > 0) {
      overrides.push({ path: `${resolution.directory}/config.txt`, values });
    }
  }
  return overrides;
}

/** Applies color fields supported directly by COROS firmware config entries. */
export function buildLayerColorOverrides(
  details: CorosWatchfaceTemplateDetails,
  colors: Record<string, string>
): CorosWatchfaceConfigOverride[] {
  const colorKeys: Record<string, RegExp[]> = {
    autoTime: [/^autoalign_time_font_color$/],
    hours: [/^time_hour_(high|low)_font_color$/],
    minutes: [/^time_minute_(high|low)_font_color$/],
    seconds: [/^time_second_(high|low)_font_color$/],
    weekday: [/^[a-z_]+_date_week_font_color$/],
    dateMonth: [/^[a-z_]+_date_month_font_color$/],
    dateDay: [/^[a-z_]+_date_day_font_color$/],
    battery: [/^battery_level_font_color$/],
    complication: [/^control_[a-z_]+_font_color$/]
  };
  const overrides: CorosWatchfaceConfigOverride[] = [];
  for (const resolution of details.resolutions) {
    const values: Record<string, string> = {};
    for (const [layerId, patterns] of Object.entries(colorKeys)) {
      const color = colors[layerId];
      if (!color) {
        continue;
      }
      for (const key of Object.keys(resolution.config)) {
        if (patterns.some((pattern) => pattern.test(key))) {
          values[key] = configHexColor(color);
        }
      }
    }
    if (Object.keys(values).length > 0) {
      overrides.push({ path: `${resolution.directory}/config.txt`, values });
    }
  }
  return overrides;
}

/** Tints icon-backed layers whose firmware config has no direct color field. */
export async function buildLayerColorSpriteReplacements(
  details: CorosWatchfaceTemplateDetails,
  colors: Record<string, string>,
  loadAssets: WatchfaceAssetLoader,
  layerOpacities: Record<string, number> = {}
): Promise<CorosWatchfaceAssetReplacement[]> {
  const opacitySource = { layerOpacities };
  const jobs = new Map<
    string,
    { file: CorosWatchfaceSpriteFile; color?: string; layerId: string }
  >();
  for (const resolution of details.resolutions) {
    const addIcon = (
      layerId: string,
      value: string | undefined,
      color: string | undefined
    ) => {
      if (
        !value ||
        (!color && resolveWatchfaceLayerOpacity(opacitySource, layerId) === 1)
      ) {
        return;
      }
      const path = `${resolution.directory}/${value.replace(/\\/g, "/")}`;
      const file = resolution.icons.find((entry) => entry.path === path);
      if (file) {
        jobs.set(file.path, { file, color, layerId });
      }
    };
    addIcon("separators", resolution.config["colon_icon"], colors.separators);
    addIcon(
      "separators",
      resolution.config["autoalign_time_colon_icon"],
      colors.separators
    );
    if (watchfaceArcCutRole(resolution) === "overlay") {
      addIcon("arcCut", resolution.config["arc_cut_icon"], colors.arcCut);
    } else {
      addIcon("separators", resolution.config["arc_cut_icon"], colors.separators);
    }
    if (
      colors.complication ||
      resolveWatchfaceLayerOpacity(opacitySource, "complication") < 1
    ) {
      for (const [key, value] of Object.entries(resolution.config)) {
        if (/^control_[a-z_]+_icon$/.test(key)) {
          addIcon("complication", value, colors.complication);
        }
      }
    }
  }
  const assets = await loadAssets([...jobs.keys()]);
  const assetsByPath = new Map(assets.map((asset) => [asset.path, asset]));
  const replacements: CorosWatchfaceAssetReplacement[] = [];
  for (const [path, job] of jobs) {
    const asset = assetsByPath.get(path);
    if (!asset) {
      continue;
    }
    const renderedDataUrl = job.color
      ? await tintSprite(
          asset.dataUrl,
          job.file.width,
          job.file.height,
          job.color
        )
      : asset.dataUrl;
    const opacity = resolveWatchfaceLayerOpacity(opacitySource, job.layerId);
    replacements.push({
      path,
      dataUrl: await applyWatchfaceDataUrlOpacity(renderedDataUrl, opacity),
      ...(opacity < 1 ? { aodKeepCutoff: true } : {})
    });
  }
  return replacements;
}

export interface WatchfaceLayoutGroupBounds {
  id: string;
  label: string;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/**
 * Visual styling that changes position-backed layout geometry without changing
 * the source folder metadata stored on the imported template.
 */
export interface WatchfaceLayoutGeometryOptions {
  configAssetOverrides?: Record<string, CorosWatchfaceConfigAssetOverride>;
  timeStyles?: WatchfaceTimeStyles;
  /** Face-wide tracking used when a time part has no component override. */
  letterSpacing?: number;
  /** Face-wide PNG font used when a time part has no component override. */
  rasterFont?: CorosWatchfaceRasterFont;
  /** Face font and face, so a time font size measures the drawn digits. */
  fontFamily?: string;
  fontWeight?: number;
  fontStyle?: "normal" | "italic";
}

export interface WatchfaceLayoutOffsetLimits {
  minDx: number;
  maxDx: number;
  minDy: number;
  maxDy: number;
}

/**
 * The screen region each movable group occupies, in resolution coordinates.
 * Rect keys carry their own box; position keys are extended by the sprite
 * size they reference (digit font folder or icon file).
 */
export function computeLayoutGroupBounds(
  resolution: CorosWatchfaceResolutionDetails,
  geometry: WatchfaceLayoutGeometryOptions = {}
): WatchfaceLayoutGroupBounds[] {
  const bounds: WatchfaceLayoutGroupBounds[] = [];
  for (const group of WATCHFACE_LAYOUT_GROUPS) {
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    const controlStatusDefinition =
      CONTROL_STATUS_PREVIEW_DEFINITIONS.find(
        (definition) => definition.layoutGroupId === group.id
      );
    if (controlStatusDefinition) {
      // On/off states share a position key, so a group may own several
      // preview layers; the hit-test box covers all of them.
      const groupLayers = getWatchfaceControlStatusPreviewLayers(
        resolution
      )
        .filter((candidate) => candidate.layoutGroupId === group.id)
        .map((layer) => ({
          position: layer.position,
          size: configAssetCanvasSize(
            layer.configKey,
            geometry.configAssetOverrides?.[
              watchfaceConfigAssetId("config", layer.configKey)
            ],
            layer.source
          )
        }));
      if (groupLayers.length > 0) {
        bounds.push({
          id: group.id,
          label: group.label,
          x0: Math.min(...groupLayers.map((layer) => layer.position.x)),
          y0: Math.min(...groupLayers.map((layer) => layer.position.y)),
          x1: Math.max(
            ...groupLayers.map((layer) => layer.position.x + layer.size.width)
          ),
          y1: Math.max(
            ...groupLayers.map((layer) => layer.position.y + layer.size.height)
          )
        });
      }
      continue;
    }
    if (group.id === "analogCenter") {
      const analogLayers = getWatchfaceAnalogPreviewLayers(
        resolution,
        new Date(0),
        { overrides: geometry.configAssetOverrides }
      );
      if (analogLayers.length > 0) {
        bounds.push({
          id: group.id,
          label: group.label,
          x0: Math.min(
            ...analogLayers.map(
              (layer) => layer.center.x - layer.source.width / 2
            )
          ),
          y0: Math.min(
            ...analogLayers.map(
              (layer) => layer.center.y - layer.source.height / 2
            )
          ),
          x1: Math.max(
            ...analogLayers.map(
              (layer) => layer.center.x + layer.source.width / 2
            )
          ),
          y1: Math.max(
            ...analogLayers.map(
              (layer) => layer.center.y + layer.source.height / 2
            )
          )
        });
      }
      continue;
    }
    if (group.id === "complication") {
      const originKey = Object.keys(resolution.config).find((key) =>
        /^rect_control\d+_pos$/.test(key)
      );
      const origin = parseConfigPos(originKey ? resolution.config[originKey] : undefined);
      if (origin) {
        for (const [key, value] of Object.entries(resolution.config)) {
          if (/^control_[a-z_]+_rect$/.test(key)) {
            const rect = parseConfigRect(value);
            if (rect) {
              x0 = Math.min(x0, origin.x + rect.x0);
              y0 = Math.min(y0, origin.y + rect.y0);
              x1 = Math.max(x1, origin.x + rect.x1);
              y1 = Math.max(y1, origin.y + rect.y1);
            }
          } else if (/^control_[a-z_]+_icon_pos$/.test(key)) {
            const pos = parseConfigPos(value);
            if (pos) {
              const size = spriteSizeForPosKey(resolution, key);
              x0 = Math.min(x0, origin.x + pos.x);
              y0 = Math.min(y0, origin.y + pos.y);
              x1 = Math.max(x1, origin.x + pos.x + size.width);
              y1 = Math.max(y1, origin.y + pos.y + size.height);
            }
          }
        }
      }
      if (x0 < x1 && y0 < y1) {
        bounds.push({ id: group.id, label: group.label, x0, y0, x1, y1 });
      }
      continue;
    }
    for (const key of layoutGroupKeys(resolution, group)) {
      const value = resolution.config[key]!;
      const rect = parseConfigRect(value);
      if (rect) {
        if (
          group.id === "dateMonth" &&
          rect.x0 === rect.x1 &&
          rect.y0 === rect.y1
        ) {
          const source = findSpriteFolder(
            resolution,
            resolution.config.english_date_month_font
          );
          if (source?.kind === "month" && source.files.length > 0) {
            const width = Math.max(...source.files.map((file) => file.width));
            const height = Math.max(...source.files.map((file) => file.height));
            x0 = Math.min(x0, rect.x0 - width / 2);
            y0 = Math.min(y0, rect.y0 - height / 2);
            x1 = Math.max(x1, rect.x0 + width / 2);
            y1 = Math.max(y1, rect.y0 + height / 2);
            continue;
          }
        }
        x0 = Math.min(x0, rect.x0);
        y0 = Math.min(y0, rect.y0);
        x1 = Math.max(x1, rect.x1);
        y1 = Math.max(y1, rect.y1);
        continue;
      }
      const pos = parseConfigPos(value);
      if (pos) {
        const templateSize = spriteSizeForPosKey(resolution, key);
        const sourceSize = key === "arc_cut_icon_pos"
          ? configAssetCanvasSize("arc_cut_icon", geometry.configAssetOverrides?.["config:arc_cut_icon"], templateSize)
          : templateSize;
        const timeStyle =
          group.id === "hours" ||
          group.id === "minutes" ||
          group.id === "seconds"
            ? geometry.timeStyles?.[group.id]
            : undefined;
        const effectiveTimeStyle = timeStyle ??
          (geometry.rasterFont
            ? { scale: 1, rasterFont: geometry.rasterFont }
            : undefined);
        const timeScale = timeStyle
          ? normalizeSpriteScale(timeStyle.scale)
          : 1;
        const size = effectiveTimeStyle
          ? timeSpriteCanvasSize(sourceSize, effectiveTimeStyle, geometry, {
              family: effectiveTimeStyle.fontFamily ?? geometry.fontFamily ?? ""
            })
          : {
              width: Math.max(1, Math.round(sourceSize.width * timeScale)),
              height: Math.max(1, Math.round(sourceSize.height * timeScale))
            };
        // Preview tracking is applied at draw time rather than written into the
        // live config. Mirror that horizontal offset here so hit testing,
        // selection outlines, snapping, and edge limits follow the glyphs.
        const tracking = Math.max(
          -0.35,
          Math.min(
            0.25,
            timeStyle?.letterSpacing ?? geometry.letterSpacing ?? 0
          )
        );
        const trackingOffset = timeTrackingOffset(group.id,
          key.includes("_high_") ? "high" : key.includes("_low_") ? "low" : undefined,
          size.height, tracking);
        const drawX = pos.x + trackingOffset;
        x0 = Math.min(x0, drawX);
        y0 = Math.min(y0, pos.y);
        x1 = Math.max(x1, drawX + size.width);
        y1 = Math.max(y1, pos.y + size.height);
      }
    }
    if (x0 < x1 && y0 < y1) {
      bounds.push({ id: group.id, label: group.label, x0, y0, x1, y1 });
    }
  }
  return bounds;
}

/**
 * Per-element movement limits that let a component touch every screen edge
 * while keeping its complete bounding box on the face.
 */
export function computeLayoutOffsetLimits(
  resolution: CorosWatchfaceResolutionDetails,
  geometry: WatchfaceLayoutGeometryOptions = {}
): Record<string, WatchfaceLayoutOffsetLimits> {
  return Object.fromEntries(
    computeLayoutGroupBounds(resolution, geometry).map((box) => [
      box.id,
      box.id === "analogCenter"
        ? (() => {
            // Analog artwork is intentionally allowed to clip at the screen
            // edge. Clamp its shared pivot, not a full-height hand/overlay,
            // otherwise a 224×800 center PNG could never move vertically.
            const center = parseConfigPos(resolution.config.time_center_pos) ?? {
              x: resolution.width / 2,
              y: resolution.height / 2
            };
            return {
              minDx: -center.x,
              maxDx: resolution.width - center.x,
              minDy: -center.y,
              maxDy: resolution.height - center.y
            };
          })()
        : {
            minDx: -box.x0,
            maxDx: resolution.width - box.x1,
            minDy: -box.y0,
            maxDy: resolution.height - box.y1
          }
    ])
  );
}

function spriteSizeForPosKey(
  resolution: CorosWatchfaceResolutionDetails,
  posKey: string
): { width: number; height: number } {
  if (posKey.endsWith("_icon_pos")) {
    const iconValue = resolution.config[posKey.replace(/_pos$/, "")];
    if (iconValue) {
      const iconPath = `${resolution.directory}/${iconValue.replace(/\\/g, "/")}`;
      const icon = resolution.icons.find((entry) => entry.path === iconPath);
      if (icon) {
        return { width: icon.width, height: icon.height };
      }
    }
    const iconDir = resolution.config[posKey.replace(/_pos$/, "_dir")]
      ?.replace(/\\/g, "/");
    const state = iconDir
      ? resolution.spriteFolders.find(
          (folder) => folder.kind === "state" && folder.folder === iconDir
        )?.files[0]
      : undefined;
    if (state) {
      return { width: state.width, height: state.height };
    }
  } else {
    const fontValue = resolution.config[posKey.replace(/_pos$/, "_font")];
    const folder = fontValue
      ? resolution.spriteFolders.find(
          (candidate) => candidate.folder === fontValue.replace(/\\/g, "/")
        )
      : undefined;
    const file = folder?.files[0];
    if (file) {
      return { width: file.width, height: file.height };
    }
  }
  return { width: 40, height: 40 };
}

/** Applies layout offsets to a copy of the details, for the live preview. */
export function applyLayoutToDetails(
  details: CorosWatchfaceTemplateDetails,
  offsets: Record<string, WatchfaceLayoutOffset>
): CorosWatchfaceTemplateDetails {
  const overrides = buildLayoutOverrides(details, offsets);
  if (overrides.length === 0) {
    return details;
  }
  const overridesByPath = new Map(
    overrides.map((override) => [override.path, override.values])
  );
  return {
    ...details,
    resolutions: details.resolutions.map((resolution) => {
      const values = overridesByPath.get(`${resolution.directory}/config.txt`);
      return values
        ? { ...resolution, arcCutRole: watchfaceArcCutRole(resolution) ?? undefined, config: { ...resolution.config, ...values } }
        : resolution;
    })
  };
}

/** The master resolution used for authoring and proportional config changes. */
export function pickPreviewResolution(
  details: CorosWatchfaceTemplateDetails
): CorosWatchfaceResolutionDetails | null {
  return (
    [...details.resolutions].sort((left, right) => right.width - left.width)[0] ??
    null
  );
}

/**
 * The physical watch tree used for a device preview. COROS MIP bundles can
 * contain 240, 260, 280 and 800px trees for several watches; APEX-style
 * 240/260/800 bundles default to the 46 mm 260px target. The user can still
 * switch to any other tree in Studio.
 */
export function pickWatchPreviewResolution(
  details: CorosWatchfaceTemplateDetails,
  modelOrFirmware?: string
): CorosWatchfaceResolutionDetails | null {
  const resolutions = [...details.resolutions];
  const target = getWatchfaceTarget(modelOrFirmware);
  const native = target && resolutions.find(resolution => resolution.width === target.previewSize);
  if (native) return native;
  const widths = new Set(resolutions.map((resolution) => resolution.width));
  if (widths.has(240) && widths.has(260) && widths.has(800)) {
    return resolutions.find((resolution) => resolution.width === 260) ?? null;
  }
  const deviceResolutions = resolutions.filter(
    (resolution) => resolution.width < 800 && resolution.height < 800
  );
  return (
    deviceResolutions.sort((left, right) => right.width - left.width)[0] ??
    pickPreviewResolution(details)
  );
}

/**
 * The tree Studio's watch preview opens on: the 800px master when the bundle
 * has one, so edits start at full resolution. Bundles without a master fall
 * back to the physical watch tree.
 */
export function pickEditorPreviewResolution(
  details: CorosWatchfaceTemplateDetails,
  modelOrFirmware?: string
): CorosWatchfaceResolutionDetails | null {
  return (
    details.resolutions.find((resolution) => resolution.width === 800) ??
    pickWatchPreviewResolution(details, modelOrFirmware)
  );
}

/** Restricts rendering helpers to one native device config without mutating it. */
export function detailsForPreviewResolution(
  details: CorosWatchfaceTemplateDetails,
  directory: string
): CorosWatchfaceTemplateDetails {
  const resolution = details.resolutions.find(
    (candidate) => candidate.directory === directory
  );
  return resolution ? { ...details, resolutions: [resolution] } : details;
}

/** Template artwork candidates, ordered from the on-watch image to previews. */
export function getTemplateBackgroundAssetPaths(
  details: CorosWatchfaceTemplateDetails
): string[] {
  const resolution = pickPreviewResolution(details);
  return [
    // COROS's custom-background picker keeps the chosen photo here (pointed
    // to by custom/custom.pb) and leaves each layout's background.png blank,
    // so faces shared from the COROS app opened without their picture. It is
    // also the image the watch shows.
    "custom/custom_bg.png",
    ...(resolution
      ? [
          `${resolution.directory}/background.png`,
          `${resolution.directory}/watchface_customize.png`
        ]
      : []),
    "watchface_customize.png"
  ];
}

interface PreviewDigitSource {
  folder: string;
  kind: CorosWatchfaceSpriteFolder["kind"];
  files: CorosWatchfaceSpriteFile[];
}

function findSpriteFolder(
  resolution: CorosWatchfaceResolutionDetails,
  folderName: string | undefined
): PreviewDigitSource | null {
  if (!folderName) {
    return null;
  }
  const normalized = folderName.replace(/\\/g, "/");
  const folder = resolution.spriteFolders.find(
    (candidate) => candidate.folder === normalized
  );
  return folder
    ? { folder: folder.folder, kind: folder.kind, files: folder.files }
    : null;
}

/** Whether the archive pipeline can apply bitmap rotation to this layer. */
export function supportsWatchfaceSpriteRotation(layerId: string): boolean {
  // Compatibility mode deliberately keeps the template's fixed-temperature
  // folder unchanged, so rotating it in preview would promise an export that
  // cannot be produced.
  return layerId !== "temperature" || !TEMPERATURE_FONT_COMPAT;
}

/** Resolves rotation separately from effects so non-font layer assets stay put. */
export function resolveWatchfaceSpriteRotation(
  options: WatchfaceStudioOptions,
  layerId: string | undefined,
  rotateSprite = true
): number {
  if (
    !layerId ||
    !rotateSprite ||
    !supportsWatchfaceSpriteRotation(layerId)
  ) {
    return 0;
  }
  return (
    options.timeStyles?.[layerId as WatchfaceTimePartId]?.rotation ??
    options.metricStyles?.[layerId as WatchfaceMetricId]?.rotation ??
    options.dateStyles?.[layerId as WatchfaceDatePartId]?.rotation ??
    (layerId === "complication"
      ? options.complicationStyle?.rotation
      : undefined) ??
    0
  );
}

function drawStudioLayerImage(
  context: CanvasRenderingContext2D,
  image: CanvasImageSource,
  x: number,
  y: number,
  width: number,
  height: number,
  previewScale: number,
  options: WatchfaceStudioOptions,
  layerId?: string,
  rotateSprite = true,
  additionalOpacityLayerId?: string
): void {
  if (options.compiledPixels) options.onCompiledSprite?.(layerId ?? "sprite", image, x, y, width, height);
  const renderAodSafeAlpha = (
    source: CanvasImageSource,
    alpha = 1,
    // Effects or strokes are drawn into source (see sanitizeWatchfaceAodAlpha).
    decorated = false
  ): CanvasImageSource => {
    if (options.previewMode !== "aod" || options.compiledPixels) return source;
    const sized = source as {
      naturalWidth?: number;
      naturalHeight?: number;
      videoWidth?: number;
      videoHeight?: number;
      width?: number;
      height?: number;
    };
    const sourceWidth =
      sized.naturalWidth ?? sized.videoWidth ?? sized.width;
    const sourceHeight =
      sized.naturalHeight ?? sized.videoHeight ?? sized.height;
    if (
      typeof sourceWidth !== "number" ||
      typeof sourceHeight !== "number" ||
      sourceWidth <= 0 ||
      sourceHeight <= 0
    ) {
      return source;
    }
    const mask = document.createElement("canvas");
    mask.width = Math.max(1, Math.round(sourceWidth));
    mask.height = Math.max(1, Math.round(sourceHeight));
    const maskContext = mask.getContext("2d", {
      colorSpace: "display-p3",
      willReadFrequently: true
    });
    if (!maskContext) return source;
    try {
      maskContext.globalAlpha = Math.max(0, Math.min(1, alpha));
      maskContext.drawImage(source, 0, 0, mask.width, mask.height);
      maskContext.globalAlpha = 1;
      const imageData = maskContext.getImageData(
        0,
        0,
        mask.width,
        mask.height
      );
      sanitizeWatchfaceAodAlpha(imageData.data, mask.width, mask.height, undefined, {
        keepCutoff: decorated || alpha < 1,
        glyph: isWatchfaceAodGlyphLayer(layerId)
      });
      maskContext.putImageData(imageData, 0, 0);
      return mask;
    } catch {
      return source;
    }
  };
  const opacity =
    resolveWatchfaceLayerOpacity(options, layerId) *
    resolveWatchfaceLayerOpacity(options, additionalOpacityLayerId);
  const drawLayer = (
    source: CanvasImageSource,
    drawX: number,
    drawY: number,
    drawWidth?: number,
    drawHeight?: number,
    alpha = 1
  ) => {
    context.save();
    context.globalAlpha *= alpha;
    if (drawWidth === undefined || drawHeight === undefined) {
      context.drawImage(source, drawX, drawY);
    } else {
      context.drawImage(source, drawX, drawY, drawWidth, drawHeight);
    }
    context.restore();
  };
  const rotation = resolveWatchfaceSpriteRotation(
    options,
    layerId,
    rotateSprite
  );
  const effects = layerId
    ? resolveWatchfaceLayerEffects(options, layerId)
    : [];
  const strokes = layerId
    ? resolveWatchfaceLayerStrokes(options, layerId)
    : [];
  if (effects.length === 0 && strokes.length === 0 && !rotation) {
    if (options.previewMode === "aod") {
      drawLayer(renderAodSafeAlpha(image, opacity), x, y, width, height);
    } else {
      drawLayer(image, x, y, width, height, opacity);
    }
    return;
  }
  const source = document.createElement("canvas");
  source.width = Math.max(1, Math.ceil(width));
  source.height = Math.max(1, Math.ceil(height));
  const sourceContext = source.getContext("2d", { colorSpace: "display-p3" });
  if (!sourceContext) {
    if (options.previewMode === "aod") {
      drawLayer(renderAodSafeAlpha(image, opacity), x, y, width, height);
    } else {
      drawLayer(image, x, y, width, height, opacity);
    }
    return;
  }
  sourceContext.imageSmoothingEnabled = true;
  sourceContext.imageSmoothingQuality = "high";
  if (rotation) {
    sourceContext.save();
    sourceContext.translate(source.width / 2, source.height / 2);
    sourceContext.rotate((rotation * Math.PI) / 180);
    sourceContext.drawImage(
      image,
      -source.width / 2,
      -source.height / 2,
      source.width,
      source.height
    );
    sourceContext.restore();
  } else {
    sourceContext.drawImage(image, 0, 0, width, height);
  }
  if (effects.length === 0 && strokes.length === 0) {
    if (options.previewMode === "aod") {
      drawLayer(renderAodSafeAlpha(source, opacity), x, y, width, height);
    } else {
      drawLayer(source, x, y, width, height, opacity);
    }
    return;
  }
  const rendered = renderWatchfaceCanvasDecorationsWithOpacity(
    source,
    strokes,
    effects,
    opacity,
    watchfaceEffectRenderScale(
      previewScale,
      options.effectResolutionScale ?? 1
    ),
    !watchfaceLayerRequiresFixedSpriteBounds(layerId)
  );
  drawLayer(
    renderAodSafeAlpha(rendered.canvas, 1, true),
    x - rendered.padding.left,
    y - rendered.padding.top
  );
}

/**
 * Scales an authored arc into a target resolution's config string, mirroring
 * {@link buildKcalProgressOverrides} so the live preview matches the export.
 */
function scaleArcConfigValue(
  arc: ParsedKcalProgressArc,
  referenceWidth: number,
  referenceHeight: number,
  targetWidth: number,
  targetHeight: number
): string {
  const scaleX = targetWidth / Math.max(1, referenceWidth);
  const scaleY = targetHeight / Math.max(1, referenceHeight);
  const strokeScale = Math.min(scaleX, scaleY);
  return `{${Math.round(arc.centerX * scaleX)},${Math.round(arc.centerY * scaleY)},${Math.max(1, Math.round(arc.radiusX * scaleX))},${Math.max(1, Math.round(arc.radiusY * scaleY))},${Math.round(arc.startAngle)},${Math.round(arc.endAngle)},${Math.max(1, Math.round(arc.strokeWidth * strokeScale))},${arc.background ? 1 : 0}}`;
}

/** Scales an authored progress bar into a target resolution's config string. */
function scaleRectConfigValue(
  rect: CorosWatchfaceKcalProgressStyle["rect"],
  referenceWidth: number,
  referenceHeight: number,
  targetWidth: number,
  targetHeight: number
): string {
  const scaleX = targetWidth / Math.max(1, referenceWidth);
  const scaleY = targetHeight / Math.max(1, referenceHeight);
  return `{${Math.round(rect.x0 * scaleX)},${Math.round(rect.y0 * scaleY)},${Math.round(rect.x1 * scaleX)},${Math.round(rect.y1 * scaleY)},${rectProgressAlignment(rect.direction)}}`;
}

/**
 * Draws the calorie/exercise progress arcs and bars onto a context. Shared by
 * the main composite and the editor's live overlay so both stay pixel-identical.
 * When a resolved design style is present it fully owns the layer (scaled here,
 * not through the details rebuild); imported faces fall back to derived config.
 */
export function renderWatchfaceProgressLayers(
  context: CanvasRenderingContext2D,
  canvasWidth: number,
  resolution: CorosWatchfaceResolutionDetails,
  options: Pick<
    WatchfaceStudioOptions,
    | "kcalProgressStyle"
    | "exerciseProgressStyle"
    | "kcalProgressPreviewPercent"
    | "exerciseProgressPreviewPercent"
    | "accentColor"
  >
): void {
  const scale = canvasWidth / resolution.width;
  const config = resolution.config;
  const percent = Math.max(
    0,
    Math.min(100, options.kcalProgressPreviewPercent ?? 63)
  );
  const kcalStyle = options.kcalProgressStyle
    ? kcalProgressStyleForResolution(resolution, options.kcalProgressStyle)
    : undefined;
  const exerciseStyle = options.exerciseProgressStyle
    ? exerciseProgressStyleForResolution(resolution, options.exerciseProgressStyle)
    : undefined;
  const styleRefWidth = (style: { referenceWidth?: number }) =>
    style.referenceWidth ?? resolution.width;
  const styleRefHeight = (style: { referenceHeight?: number }) =>
    style.referenceHeight ?? resolution.height;
  const drawProgressArc = (
    arcValue: string | undefined,
    colorValue: string | undefined,
    previewPercent: number
  ) => {
    const arc = parseKcalProgressArc(arcValue);
    if (!arc || arc.radiusX <= 0 || arc.radiusY <= 0 || arc.strokeWidth <= 0) {
      return;
    }
    const span = Math.max(-360, Math.min(360, arc.endAngle - arc.startAngle));
    const fraction = Math.max(0, Math.min(100, previewPercent)) / 100;
    const current = arc.startAngle + span * fraction;
    // COROS WFArc measures 0° at 3 o'clock but with +angle counter-clockwise
    // (screen Y points up). The canvas has Y down (+angle clockwise), so we
    // reflect vertically: negate the angles and invert the sweep direction.
    // Without this the arc renders mirrored top-to-bottom versus the watch.
    const start = arc.background ? current : arc.startAngle;
    const end = arc.background ? arc.endAngle : current;
    context.save();
    context.strokeStyle = configColor(colorValue, options.accentColor);
    context.lineWidth = Math.max(1, arc.strokeWidth * scale);
    context.beginPath();
    context.ellipse(
      arc.centerX * scale,
      arc.centerY * scale,
      arc.radiusX * scale,
      arc.radiusY * scale,
      0,
      (-start * Math.PI) / 180,
      (-end * Math.PI) / 180,
      !(span < 0)
    );
    context.stroke();
    context.restore();
  };
  drawProgressArc(
    kcalStyle
      ? kcalStyle.arcEnabled
        ? scaleArcConfigValue(
            kcalStyle.arc,
            styleRefWidth(kcalStyle),
            styleRefHeight(kcalStyle),
            resolution.width,
            resolution.height
          )
        : undefined
      : config.kcal_progress_arc,
    kcalStyle ? configHexColor(kcalStyle.arcColor) : config.kcal_progress_arc_color,
    percent
  );
  drawProgressArc(
    exerciseStyle
      ? exerciseStyle.arcEnabled
        ? scaleArcConfigValue(
            exerciseStyle.arc,
            styleRefWidth(exerciseStyle),
            styleRefHeight(exerciseStyle),
            resolution.width,
            resolution.height
          )
        : undefined
      : config.exercise_progress_arc,
    exerciseStyle
      ? configHexColor(exerciseStyle.color)
      : config.exercise_progress_arc_color ?? config.exercise_progress_color,
    options.exerciseProgressPreviewPercent ?? 63
  );
  const drawProgressRect = (
    rectValue: string | undefined,
    colorValue: string | undefined,
    previewPercent: number
  ) => {
    const progressRect = parseConfigRect(rectValue);
    if (!progressRect) return;
    const fraction = Math.max(0, Math.min(100, previewPercent)) / 100;
    const width = Math.max(0, progressRect.x1 - progressRect.x0);
    const height = Math.max(0, progressRect.y1 - progressRect.y0);
    const direction = rectProgressDirection(rectValue);
    let x = progressRect.x0;
    let y = progressRect.y0;
    let fillWidth = width;
    let fillHeight = height;
    if (direction === "right") {
      fillWidth = width * fraction;
      x = progressRect.x1 - fillWidth;
    } else if (direction === "top") {
      fillHeight = height * fraction;
    } else if (direction === "bottom") {
      fillHeight = height * fraction;
      y = progressRect.y1 - fillHeight;
    } else {
      fillWidth = width * fraction;
    }
    context.save();
    context.fillStyle = configColor(colorValue, options.accentColor);
    context.fillRect(x * scale, y * scale, fillWidth * scale, fillHeight * scale);
    context.restore();
  };
  drawProgressRect(
    kcalStyle
      ? kcalStyle.rectEnabled
        ? scaleRectConfigValue(
            kcalStyle.rect,
            styleRefWidth(kcalStyle),
            styleRefHeight(kcalStyle),
            resolution.width,
            resolution.height
          )
        : undefined
      : config.kcal_progress_rect,
    kcalStyle ? configHexColor(kcalStyle.rectColor) : config.kcal_progress_color,
    percent
  );
  drawProgressRect(
    exerciseStyle
      ? exerciseStyle.enabled
        ? scaleRectConfigValue(
            exerciseStyle.rect,
            styleRefWidth(exerciseStyle),
            styleRefHeight(exerciseStyle),
            resolution.width,
            resolution.height
          )
        : undefined
      : config.exercise_progress_rect,
    exerciseStyle ? configHexColor(exerciseStyle.color) : config.exercise_progress_color,
    options.exerciseProgressPreviewPercent ?? 63
  );
}

/**
 * Draws a live preview of the face: the canvas background plus the actual
 * sprites the watch will render, placed with the template's own layout keys.
 */
/** First frame of `cl_animation_dir` (watchfaceAnimation.ts) at `cl_animation_pos`. */
async function drawTemplateAnimationStill(
  context: CanvasRenderingContext2D,
  scale: number,
  resolution: NonNullable<ReturnType<typeof pickPreviewResolution>>,
  options: WatchfaceStudioOptions,
  loadAssets: WatchfaceAssetLoader
): Promise<void> {
  if (options.animationStill === null) return;
  if (options.animationStill) {
    const image = await loadStudioImage(options.animationStill.dataUrl);
    context.drawImage(image, options.animationStill.x * scale, options.animationStill.y * scale, image.naturalWidth * scale, image.naturalHeight * scale);
    return;
  }
  const relative = resolution.config.cl_animation_dir?.replace(/\\/g, "/").replace(/^\.\//, "").replace(/\/+$/, "");
  if (!relative) return;
  const prefix = `${resolution.directory}/${relative}/`;
  const first = [...resolution.icons, ...resolution.spriteFolders.flatMap((folder) => folder.files)]
    .map((file) => file.path)
    .filter((path) => path.startsWith(prefix) && !path.slice(prefix.length).includes("/") && /\.png$/i.test(path))
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))[0];
  if (!first) return;
  const asset = (await loadAssets([first]))[0];
  if (!asset?.dataUrl) return;
  const image = await loadStudioImage(asset.dataUrl);
  const position = parseConfigPos(resolution.config.cl_animation_pos) ?? { x: 0, y: 0 };
  const x = position.x * scale, y = position.y * scale;
  const width = image.naturalWidth * scale, height = image.naturalHeight * scale;
  context.drawImage(image, x, y, width, height);
  if (options.compiledPixels) options.onCompiledSprite?.("animation", image, x, y, width, height);
}

export async function drawStudioPreview(
  canvas: HTMLCanvasElement,
  /** The background as a PNG data URL, or already drawn on a canvas. */
  backgroundDataUrl: string | HTMLCanvasElement,
  details: CorosWatchfaceTemplateDetails,
  options: WatchfaceStudioOptions,
  loadAssets: WatchfaceAssetLoader
): Promise<void> {
  const resolution = pickPreviewResolution(details);
  // Match the wide-gamut background canvas; an sRGB preview canvas would
  // clamp P3 artwork colors and render them darker than the source image.
  const context = canvas.getContext("2d", { colorSpace: "display-p3" });
  if (!resolution || !context) {
    return;
  }
  const scale = canvas.width / resolution.width;
  context.clearRect(0, 0, canvas.width, canvas.height);
  // AOD uses a black fill beneath its bitmap, even when bg_color is set.
  // CorosLink exports the background slot used by official AOD layouts.
  if (options.transparentBackground) {
    // Painted by the editor's own background canvas beneath the arc overlay.
  } else if (options.previewMode === "aod") {
    context.fillStyle = "#000000";
    context.fillRect(0, 0, canvas.width, canvas.height);
    if (backgroundDataUrl) {
      const position = options.compiledPixels ? parseConfigPos(resolution.config.background_icon_pos) : null;
      context.drawImage(
        await loadPreviewBackground(backgroundDataUrl),
        (position?.x ?? 0) * scale,
        (position?.y ?? 0) * scale,
        canvas.width,
        canvas.height
      );
    }
  } else {
    context.drawImage(
      await loadPreviewBackground(backgroundDataUrl),
      0,
      0,
      canvas.width,
      canvas.height
    );
    // A still of the native sprite animation (its first frame), over the
    // background and under time and data, as the firmware layers it. The
    // editor plays it on its own canvas instead (transparentBackground).
    await drawTemplateAnimationStill(context, scale, resolution, options, loadAssets);
  }

  const config = resolution.config;
  if (!options.deferProgressArcs) {
    renderWatchfaceProgressLayers(context, canvas.width, resolution, options);
  }
  const now = options.previewDate && Number.isFinite(options.previewDate.getTime())
    ? options.previewDate : new Date();
  const weekdayIndex = corosWeekdayIndex(now.getDay());
  const hour = String(now.getHours()).padStart(2, "0");
  const minute = String(now.getMinutes()).padStart(2, "0");
  const second = String(now.getSeconds()).padStart(2, "0");

  const wantedSprites = new Map<string, { color: string | null }>();
  const digitPlan: {
    pos: { x: number; y: number } | null;
    source: PreviewDigitSource | null;
    digit: number;
    partId?: WatchfaceTimePartId;
    slot?: "high" | "low";
    componentId: string;
  }[] = [];
  const timeKeys: [string, string, string, WatchfaceTimePartId][] = [
    ["time_hour_high_pos", "time_hour_high_font", hour[0]!, "hours"],
    ["time_hour_low_pos", "time_hour_low_font", hour[1]!, "hours"],
    ["time_minute_high_pos", "time_minute_high_font", minute[0]!, "minutes"],
    ["time_minute_low_pos", "time_minute_low_font", minute[1]!, "minutes"]
  ];
  const autoAlignedTime = hasAutoAlignedTime(resolution);
  if (!autoAlignedTime) {
    for (const [posKey, fontKey, digitText, partId] of timeKeys) {
      const source = findSpriteFolder(resolution, config[fontKey]);
      digitPlan.push({
        pos: parseConfigPos(config[posKey]),
        source,
        digit: Number(digitText),
        partId,
        slot: posKey.includes("_high_") ? "high" : "low",
        componentId: partId
      });
    }
  }
  for (const [posKey, fontKey, digitText, slot] of [
    ["time_second_high_pos", "time_second_high_font", second[0]!, "high"],
    ["time_second_low_pos", "time_second_low_font", second[1]!, "low"]
  ] as const) {
    digitPlan.push({
      pos: parseConfigPos(config[posKey]),
      source: findSpriteFolder(resolution, config[fontKey]),
      digit: Number(digitText),
      partId: "seconds",
      slot,
      componentId: "seconds"
    });
  }
  const colonValue = !autoAlignedTime
    ? config["colon_icon"]?.replace(/\\/g, "/")
    : undefined;
  const colonPath = colonValue ? `${resolution.directory}/${colonValue}` : null;
  const colonFile = colonPath
    ? resolution.icons.find((icon) => icon.path === colonPath) ?? null
    : null;
  const separatorIconColor = options.layerColors?.separators ??
    (options.tintIcons ? options.accentColor : null);
  if (colonFile) {
    wantedSprites.set(colonFile.path, {
      color: separatorIconColor
    });
  }
  const arcCutValue = config["arc_cut_icon"]?.replace(/\\/g, "/");
  const arcCutPath = arcCutValue
    ? `${resolution.directory}/${arcCutValue}`
    : null;
  const arcCutFile = arcCutPath
    ? resolution.icons.find((icon) => icon.path === arcCutPath) ?? null
    : null;
  const arcCutPos = parseConfigPos(config["arc_cut_icon_pos"]);
  // A progress mask has to match the background it cuts into, so it only
  // takes its own tint, never the face-wide accent.
  const arcCutOverlay = watchfaceArcCutRole(resolution) === "overlay";
  const arcCutLayerId = arcCutOverlay ? "arcCut" : "separators";
  const arcCutColor = arcCutOverlay
    ? options.layerColors?.arcCut ?? null
    : separatorIconColor;
  if (arcCutFile) {
    wantedSprites.set(arcCutFile.path, {
      color: arcCutColor
    });
  }
  const analogLayers = getWatchfaceAnalogPreviewLayers(resolution, now, {
    overrides: options.configAssetOverrides,
    scope: options.configAssetScope,
    nativeScale: options.nativeSpriteResolutionScale
  });
  const analogIconColor = options.tintIcons ? options.accentColor : null;
  for (const layer of analogLayers) {
    // Created hands draw from their replacement; there is no file to load.
    if ("created" in layer.source) continue;
    wantedSprites.set(layer.source.path, { color: analogIconColor });
  }

  const ampmIcons = options.ampmStyle?.enabled ? findAmPmIcons(resolution, options.compiledPixels, true) : null;
  const ampmFile = ampmIcons
    ? now.getHours() < 12
      ? ampmIcons.am
      : ampmIcons.pm
    : null;
  if (ampmFile && !isGeneratedAmPm(ampmFile) && !wantedSprites.has(ampmFile.path)) {
    wantedSprites.set(ampmFile.path, { color: null });
  }

  // Weekday label: sprite order inside week folders is firmware-defined, so
  // the preview simply shows one representative label sprite.
  const weekSource = findSpriteFolder(
    resolution,
    config["english_date_week_font"]
  );
  const weekRect = parseConfigRect(config["english_date_week_rect"]);
  const weekFile = weekSource?.files[weekdayIndex] ?? weekSource?.files[0];
  const weekColor =
    options.dateStyles?.weekday?.color ??
    options.layerColors?.weekday ??
    (options.tintLabels ? options.digitColor : null);
  if (weekFile) {
    wantedSprites.set(weekFile.path, { color: weekColor });
  }

  // COROS supports a second month format: one 00.png–11.png image per month.
  const monthSource = findSpriteFolder(
    resolution,
    config["english_date_month_font"]
  );
  const monthUsesLabels = dateMonthUsesLabels(
    monthSource,
    options.dateStyles?.dateMonth
  );
  const monthIndex = now.getMonth();
  const monthSpriteIndex = corosMonthSpriteIndex(monthIndex);
  const monthRect = monthUsesLabels
    ? parseConfigRect(config["english_date_month_rect"])
    : null;
  const monthFile = monthUsesLabels
    ? monthSource?.kind === "month"
      ? monthSource.files[monthSpriteIndex] ?? monthSource.files[0]
      : monthSource?.files[0]
    : null;
  const monthColor = options.dateStyles?.dateMonth?.color ??
    options.layerColors?.dateMonth ??
    (options.tintLabels ? options.digitColor : null);
  if (monthFile) {
    wantedSprites.set(monthFile.path, { color: monthColor });
  }

  const batteryOverride = options.configAssetOverrides?.["config:battery_icon"];
  const batteryFolderName = config.battery_icon_dir?.replace(/\\/g, "/");
  const batteryFolder =
    (batteryFolderName
      ? resolution.spriteFolders.find(
          (folder) => folder.kind === "state" && folder.folder === batteryFolderName
        )
      : undefined) ?? null;
  // COROS twelve-frame sets reserve index 0 for charging and 11 for full.
  const batteryFileIndex = batteryFolder
    ? batteryPreviewStateIndex(batteryFolder.files.length, options.previewValues?.battery === undefined ? undefined : Number(options.previewValues.battery))
    : batteryPreviewStateIndex(batteryReplacementStateCount(batteryOverride?.stateReplacements), options.previewValues?.battery === undefined ? undefined : Number(options.previewValues.battery));
  const batteryReplacement =
    batteryOverride?.stateReplacements?.[String(batteryFileIndex)] ??
    batteryOverride?.replacement;
  const batteryFile = batteryFolder?.files[batteryFileIndex] ??
    (batteryReplacement
      ? {
          path: "",
          width: batteryReplacement.width,
          height: batteryReplacement.height
        }
      : null);
  const batteryRect = parseConfigRect(config["battery_level_rect"]);
  const batteryIconPos = parseConfigPos(config.battery_icon_pos) ??
    (batteryFile && batteryRect
      ? {
          x: Math.max(0, batteryRect.x0 - batteryFile.width - Math.round(resolution.width * 0.012)),
          y: batteryRect.y0 + Math.round((batteryRect.y1 - batteryRect.y0 - batteryFile.height) / 2)
        }
      : null);
  if (batteryFile && batteryFolder) {
    wantedSprites.set(batteryFile.path, { color: null });
  }
  const controlBatteryOverride =
    options.configAssetOverrides?.["config:control_battery_icon"];
  const controlBatteryFolderName =
    config.control_battery_icon_dir?.replace(/\\/g, "/");
  const controlBatteryFolder =
    (controlBatteryFolderName
      ? resolution.spriteFolders.find(
          (folder) =>
            folder.kind === "state" &&
            folder.folder === controlBatteryFolderName
        )
      : undefined) ??
    resolution.spriteFolders.find(
      (folder) =>
        folder.kind === "state" &&
        folder.folder.replace(/^a\//, "") === "battery"
    ) ??
    null;
  const controlBatteryFileIndex = controlBatteryFolder
    ? batteryPreviewStateIndex(controlBatteryFolder.files.length, options.previewValues?.battery === undefined ? undefined : Number(options.previewValues.battery))
    : batteryPreviewStateIndex(batteryReplacementStateCount(controlBatteryOverride?.stateReplacements), options.previewValues?.battery === undefined ? undefined : Number(options.previewValues.battery));
  const controlBatteryReplacement =
    controlBatteryOverride?.stateReplacements?.[
      String(controlBatteryFileIndex)
    ] ??
    controlBatteryOverride?.replacement;
  const controlBatteryFile =
    controlBatteryFolder?.files[controlBatteryFileIndex] ??
    (controlBatteryReplacement
      ? {
          path: "",
          width: controlBatteryReplacement.width,
          height: controlBatteryReplacement.height
        }
      : null);
  if (controlBatteryFile && controlBatteryFolder) {
    wantedSprites.set(controlBatteryFile.path, { color: null });
  }

  const controlStatusLayers =
    getWatchfaceControlStatusPreviewLayers(resolution);
  const controlStatusIconColor =
    options.layerColors?.complication ??
    (options.tintIcons ? options.accentColor : null);
  for (const layer of controlStatusLayers) {
    wantedSprites.set(layer.source.path, { color: controlStatusIconColor });
  }

  const availableComplications = getAvailableComplications(details);
  const complication =
    availableComplications.find((item) => item.id === options.previewComplication) ??
    availableComplications[0] ??
    null;
  const complicationPrefix = complication?.controlPrefix;
  const controlOriginKey = Object.keys(config).find((key) =>
    /^rect_control\d+_pos$/.test(key)
  );
  const controlOrigin = parseConfigPos(
    controlOriginKey ? config[controlOriginKey] : undefined
  ) ?? { x: 0, y: 0 };
  const usesStaticBarometer = complication?.id === "barometer" &&
    parseConfigRect(config.control_barometer_rect) !== null;
  const relativeComplicationRects = complicationPrefix && complication
    ? (usesStaticBarometer
        ? [{ rectSuffix: null, sampleValue: complication.sampleValue }]
        : complication.valueParts ?? [{ rectSuffix: null, sampleValue: complication.sampleValue }])
        .flatMap(({ rectSuffix, sampleValue }, partIndex) => {
          const key = complication.id === "battery"
            ? "control_battery_level_rect"
            : rectSuffix
              ? `control_${complicationPrefix}_${rectSuffix}_rect`
              : `control_${complicationPrefix}_rect`;
          const rect = parseConfigRect(config[key]);
          const provided = options.previewValues?.[complication.id] ??
            (complication.id === "date" ? String(now.getDate()) : undefined);
          const previewValue = provided === undefined ? sampleValue
            : rectSuffix ? provided.split(/[:.]/)[partIndex] ?? sampleValue : provided;
          return rect ? [{ rect, sampleValue: previewValue, configValue: config[key] }] : [];
        })
    : [];
  const relativeComplicationRect = relativeComplicationRects[0]?.rect ?? null;
  const complicationSource = complicationPrefix
    ? findSpriteFolder(
        resolution,
        complication?.id === "battery"
          ? config.control_battery_level_font
          : config[`control_${complicationPrefix}_font`]
      )
    : null;
  const complicationIconValue = complicationPrefix
    ? complication?.id === "battery"
      ? undefined
      : complication?.id === "barometer"
        ? (config.control_barometer_icon || config[`control_barometer_${options.previewBarometerTrend ?? "flat"}_icon`])
            ?.replace(/\\/g, "/")
        : config[`control_${complicationPrefix}_icon`]?.replace(/\\/g, "/")
    : undefined;
  const complicationIconPath = complicationIconValue
    ? `${resolution.directory}/${complicationIconValue}`
    : null;
  const complicationIcon = complicationIconPath
    ? resolution.icons.find((icon) => icon.path === complicationIconPath) ?? null
    : complication?.id === "battery"
      ? controlBatteryFile
      : null;
  const complicationIconKey =
    complicationPrefix && complication?.id !== "battery"
      ? complication?.id === "barometer"
        ? config.control_barometer_icon
          ? "control_barometer_icon"
          : `control_barometer_${options.previewBarometerTrend ?? "flat"}_icon`
        : `control_${complicationPrefix}_icon`
      : "";
  const virtualComplicationIconOverride =
    complicationIconKey && !complicationIcon
      ? options.configAssetOverrides?.[
          watchfaceConfigAssetId("config", complicationIconKey)
        ]
      : undefined;
  const configuredComplicationIconPos = complicationPrefix
    ? parseConfigPos(
        config[`control_${complicationPrefix}_icon_pos`]
      )
    : null;
  const relativeComplicationIconPos = configuredComplicationIconPos ??
    (complication?.id === "battery" && relativeComplicationRect
      ? {
          x: Math.max(0, relativeComplicationRect.x0 - Math.round(resolution.width * 0.05)),
          y: relativeComplicationRect.y0
        }
      : null);
  const complicationIconPos = relativeComplicationIconPos
    ? {
        x: relativeComplicationIconPos.x + controlOrigin.x,
        y: relativeComplicationIconPos.y + controlOrigin.y
      }
    : null;
  if (complicationIcon) {
    const complicationIconColor = options.layerColors?.complication ??
      (options.tintIcons ? options.accentColor : null);
    wantedSprites.set(complicationIcon.path, {
      color: complicationIconColor
    });
  }
  // The date choice pairs its day number with a weekday label table
  // (Monday-first, like the fixed weekday) in its own slot-relative rect.
  const controlWeekRect = complication?.id === "date"
    ? parseConfigRect(config.control_english_date_week_rect)
    : null;
  const controlWeekSource = controlWeekRect
    ? findSpriteFolder(resolution, config.control_english_date_week_font)
    : null;
  const controlWeekFile = controlWeekSource?.files[weekdayIndex] ??
    controlWeekSource?.files[0] ?? null;
  if (controlWeekFile && options.previewComplicationContent !== "icon") {
    wantedSprites.set(controlWeekFile.path, {
      color: options.layerColors?.complication ??
        (options.tintLabels ? options.digitColor : null)
    });
  }
  const controlColonValue = config.control_colon_icon?.replace(/\\/g, "/");
  const controlColonPath = controlColonValue
    ? `${resolution.directory}/${controlColonValue}`
    : null;
  const controlColonFile = controlColonPath
    ? resolution.icons.find((icon) => icon.path === controlColonPath) ?? null
    : null;
  const controlPointValue = config.control_point_icon?.replace(/\\/g, "/");
  const controlPointPath = controlPointValue
    ? `${resolution.directory}/${controlPointValue}`
    : null;
  const controlPointFile = controlPointPath
    ? resolution.icons.find((icon) => icon.path === controlPointPath) ?? null
    : null;
  const controlValueSeparatorFile = complication?.id === "barometer"
    ? controlPointFile
    : controlColonFile;
  if (
    controlValueSeparatorFile &&
    (relativeComplicationRects.length > 1 || usesStaticBarometer)
  ) {
    wantedSprites.set(controlValueSeparatorFile.path, {
      color: options.layerColors?.complication ??
        (options.tintIcons ? options.accentColor : null)
    });
  }

  const numberPlans: {
    rect: { x0: number; y0: number; x1: number; y1: number };
    configValue?: string;
    source: PreviewDigitSource;
    value: string;
    metricId?: WatchfaceMetricId;
    datePartId?: WatchfaceDatePartId;
    timePartId?: WatchfaceTimePartId;
    componentId?: string;
    separator?: {
      configKey: string;
      file: CorosWatchfaceSpriteFile;
      index?: number;
    };
    suffix?: { configKey: string; file: CorosWatchfaceSpriteFile };
  }[] = [];
  if (autoAlignedTime) {
    const rect = parseConfigRect(config.autoalign_time_rect);
    const source = findSpriteFolder(resolution, config.autoalign_time_font);
    const separatorValue = config.autoalign_time_colon_icon?.replace(/\\/g, "/");
    const separatorPath = separatorValue
      ? `${resolution.directory}/${separatorValue}`
      : null;
    const separatorFile = separatorPath
      ? resolution.icons.find((icon) => icon.path === separatorPath) ?? null
      : null;
    if (rect && source) {
      numberPlans.push({
        rect,
        source,
        value: `${hour}${minute}`,
        configValue: config.autoalign_time_rect,
        timePartId: "autoTime",
        componentId: "autoTime",
        ...(separatorFile
          ? { separator: { configKey: "autoalign_time_colon_icon", file: separatorFile } }
          : {})
      });
      if (separatorFile) {
        wantedSprites.set(separatorFile.path, { color: separatorIconColor });
      }
    }
  }
  if (
    complication &&
    complicationSource &&
    options.previewComplicationContent !== "icon"
  ) {
    for (const part of relativeComplicationRects) {
      numberPlans.push({
        rect: {
          x0: part.rect.x0 + controlOrigin.x,
          y0: part.rect.y0 + controlOrigin.y,
          x1: part.rect.x1 + controlOrigin.x,
          y1: part.rect.y1 + controlOrigin.y
        },
        configValue: part.configValue,
        source: complicationSource,
        value: usesStaticBarometer
          ? part.sampleValue.replace(/\D/g, "")
          : part.sampleValue,
        componentId: "complication",
        ...(usesStaticBarometer && controlPointFile
          ? {
              separator: {
                configKey: "control_point_icon",
                file: controlPointFile,
                index: 4
              }
            }
          : {})
      });
    }
  }
  const batterySource = findSpriteFolder(
    resolution,
    config["battery_level_font"]
  );
  if (batteryRect && batterySource) {
    const percentPath = config.battery_level_percent_icon?.replace(/\\/g, "/").replace(/^\.\//, "");
    const percentFile = percentPath
      ? resolution.icons.find(file => file.path === `${resolution.directory}/${percentPath}`) : undefined;
    if (percentFile) wantedSprites.set(percentFile.path, { color: null });
    numberPlans.push({
      rect: batteryRect,
      configValue: config.battery_level_rect,
      source: batterySource,
      value: options.previewValues?.battery ?? "82",
      metricId: "battery",
      componentId: "battery",
      ...(percentFile ? { suffix: { configKey: "battery_level_percent_icon", file: percentFile } } : {})
    });
  }
  // The watch draws month and day like any other number, without a leading
  // zero: the 2nd shows "2", not "02".
  const dateFields: [string, string, string, WatchfaceDatePartId][] = [
    [
      "english_date_month_rect",
      "english_date_month_font",
      String(now.getMonth() + 1),
      "dateMonth"
    ],
    [
      "english_date_day_rect",
      "english_date_day_font",
      String(now.getDate()),
      "dateDay"
    ]
  ];
  for (const [rectKey, fontKey, value, datePartId] of dateFields) {
    const rect = parseConfigRect(config[rectKey]);
    const source = findSpriteFolder(resolution, config[fontKey]);
    if (
      datePartId === "dateMonth" &&
      dateMonthUsesLabels(source, options.dateStyles?.dateMonth)
    ) {
      continue;
    }
    if (rect && source) {
      numberPlans.push({ rect, configValue: config[rectKey], source, value, datePartId });
    }
  }
  for (const metric of WATCHFACE_FIXED_METRICS) {
    if (metric.id === "battery") continue; // Already planned above with its preview value.
    const source = metricFontFolder(resolution, metric);
    if (!source) continue;
    for (const [partIndex, part] of fixedMetricValueParts(metric).entries()) {
      const rect = parseConfigRect(config[part.rectKey]);
      if (rect) {
        numberPlans.push({
          rect,
          source,
          value: options.previewValues?.[metric.id]?.split(/[:.]/)[partIndex] ?? part.sampleValue,
          configValue: config[part.rectKey],
          metricId: metric.id
        });
      }
    }
  }

  // Digits come from the chosen font, or from the template bitmaps otherwise.
  const digitSprites = new Map<string, HTMLImageElement>();
  for (const planned of digitPlan) {
    const file = planned.source?.files[planned.digit];
    const fontFamily =
      (planned.partId
        ? options.timeStyles?.[planned.partId]?.fontFamily
        : undefined) ?? options.fontFamily;
    if (file && !shouldRenderWatchfaceText(String(planned.digit), fontFamily, options)) {
      wantedSprites.set(file.path, { color: null });
    }
  }
  for (const plan of numberPlans) {
    const fontFamily = plan.timePartId
      ? options.timeStyles?.[plan.timePartId]?.fontFamily ?? options.fontFamily
      : plan.datePartId
      ? options.dateStyles?.[plan.datePartId]?.fontFamily ?? options.fontFamily
      : plan.metricId
        ? options.metricStyles?.[plan.metricId]?.fontFamily ?? options.fontFamily
        : options.fontFamily;
    if (shouldRenderWatchfaceText(plan.value, fontFamily, options)) {
      continue;
    }
    for (const digit of plan.value) {
      const file = plan.source.files[Number(digit)];
      if (file) {
        wantedSprites.set(file.path, { color: null });
      }
    }
    // Styled date digits are sized as a set; see dateDigitSet below.
    if (plan.datePartId && options.dateStyles?.[plan.datePartId]) {
      for (const file of plan.source.files.slice(0, 10)) {
        if (!wantedSprites.has(file.path)) wantedSprites.set(file.path, { color: null });
      }
    }
  }

  const loaded = new Map<string, HTMLImageElement>();
  const loadedAssets = new Map<string, CorosWatchfaceTemplateAsset>();
  if (wantedSprites.size > 0) {
    const assets = await loadAssets([...wantedSprites.keys()]);
    for (const asset of assets) {
      loadedAssets.set(asset.path, asset);
      const tintColor = wantedSprites.get(asset.path)?.color ?? null;
      const dataUrl = tintColor
        ? await tintSprite(asset.dataUrl, asset.width, asset.height, tintColor)
        : asset.dataUrl;
      loaded.set(asset.path, await loadStudioImage(dataUrl));
    }
  }
  const configuredAssetImages = new Map<string, HTMLImageElement>();
  const configuredAssetImage = async (
    configKey: string,
    file: CorosWatchfaceSpriteFile,
    color: string | null = null
  ): Promise<HTMLImageElement | undefined> => {
    const scopedAssetId = watchfaceConfigAssetId(
      options.configAssetScope ?? "config",
      configKey
    );
    const override = options.configAssetOverrides?.[scopedAssetId];
    const assetOpacity = resolveWatchfaceLayerOpacity(
      options,
      `configAsset:${scopedAssetId}`
    );
    const assetLayerId = `configAsset:${scopedAssetId}`;
    const assetEffects = resolveWatchfaceLayerEffects(options, assetLayerId);
    const assetStrokes = resolveWatchfaceLayerStrokes(options, assetLayerId);
    const replacement = override?.replacement;
    const artworkZoom = replacement ? override?.scale ?? 1 : 1;
    const canvasSize = configAssetCanvasSize(
      configKey,
      override,
      { width: file.width, height: file.height },
      options.nativeSpriteResolutionScale ?? 1
    );
    const cacheKey = `${configKey}|${color ?? "original"}|${artworkZoom}|${canvasSize.width}x${canvasSize.height}|${canvasSize.native}|${assetOpacity}`;
    const cached = configuredAssetImages.get(cacheKey);
    if (cached) return cached;
    const sourceDataUrl = replacement?.dataUrl ?? loadedAssets.get(file.path)?.dataUrl;
    if (!sourceDataUrl) return loaded.get(file.path);
    const opaqueDataUrl = replacement
      ? canvasSize.native
        ? await resizeAndTintSprite(
            sourceDataUrl,
            canvasSize.width,
            canvasSize.height
          )
        : await fitConfigAssetReplacement(
            configKey,
            sourceDataUrl,
            canvasSize.width,
            canvasSize.height,
            artworkZoom
          )
      : await resizeAndTintSprite(
          sourceDataUrl,
          canvasSize.width,
          canvasSize.height,
          color ?? undefined
        );
    const hasAssetDecorations =
      assetEffects.some((effect) => effect.enabled && effect.opacity > 0) ||
      assetStrokes.some((stroke) => stroke.enabled && stroke.opacity > 0);
    const renderedDataUrl = hasAssetDecorations
      ? (
          await renderWatchfaceDataUrlDecorations(
            opaqueDataUrl,
            assetStrokes,
            assetEffects,
            options.nativeSpriteResolutionScale ?? 1,
            assetOpacity,
            false
          )
        ).dataUrl
      : await applyWatchfaceDataUrlOpacity(opaqueDataUrl, assetOpacity);
    // Analog hands and fixed caption overlays bypass drawStudioLayerImage.
    // Apply the export's alpha cleanup here, after sizing and decorations,
    // so their thin edges don't look smoother in the editor than in AOD.
    const aodOverlay = options.previewMode === "aod" &&
      !options.compiledPixels && analogCenterLayoutGroupId(configKey);
    const image = await loadStudioImage(aodOverlay
      ? await renderWatchfaceAodSafeSprite(renderedDataUrl, hasAssetDecorations || assetOpacity < 1)
      : renderedDataUrl);
    configuredAssetImages.set(cacheKey, image);
    return image;
  };

  if (shouldRenderWatchfaceText("0123456789", options.fontFamily, options)) {
    for (const planned of digitPlan) {
      const file = planned.source?.files[planned.digit];
      if (file) {
        const dataUrl = await renderWatchfaceTextSprite(
          String(planned.digit),
          file.width,
          file.height,
          options.fontFamily,
          options.digitColor,
          options
        );
        digitSprites.set(file.path, await loadStudioImage(dataUrl));
      }
    }
    for (const plan of numberPlans) {
      for (const digit of plan.value) {
        const file = plan.source.files[Number(digit)];
        if (!file || digitSprites.has(file.path)) {
          continue;
        }
        const dataUrl = await renderWatchfaceTextSprite(
          digit,
          file.width,
          file.height,
          options.fontFamily,
          options.digitColor,
          options
        );
        digitSprites.set(file.path, await loadStudioImage(dataUrl));
      }
    }
  }

  const styledTimeGlyphs = new Map<string, HTMLImageElement>();
  for (const planned of digitPlan) {
    const file = planned.source?.files[planned.digit];
    if (!file || !planned.pos) {
      continue;
    }
    const timeStyle = planned.partId
      ? options.timeStyles?.[planned.partId]
      : undefined;
    const componentColor = options.layerColors?.[planned.componentId];
    const timeFontFamily = timeStyle?.fontFamily ?? options.fontFamily;
    const timeTypography = resolveWatchfaceComponentTypography(options, timeStyle);
    const timeColor = timeStyle?.color ?? componentColor ?? options.digitColor;
    const canvasSize = timeSpriteCanvasSize(
      file,
      timeStyle,
      timeTypography,
      { family: timeFontFamily, nativeScale: options.nativeSpriteResolutionScale ?? 1 }
    );
    const width = canvasSize.width;
    const height = canvasSize.height;
    const tracking = Math.max(
      -0.35,
      Math.min(0.25, timeTypography.letterSpacing ?? 0)
    );
    const trackingOffset = timeTrackingOffset(planned.partId, planned.slot, height, tracking);
    const rasterizedTime = shouldRenderWatchfaceText(
      String(planned.digit),
      timeFontFamily,
      timeTypography
    );
    let image = digitSprites.get(file.path) ?? loaded.get(file.path);
    if (timeStyle || componentColor || rasterizedTime) {
      const cacheKey = `${file.path}|${timeFontFamily}|${timeColor}|${width}x${height}|${timeTypography.fontWeight ?? 400}|${timeTypography.fontStyle ?? "normal"}|${timeTypography.letterSpacing ?? 0}|${canvasSize.fontSize ?? ""}`;
      image = styledTimeGlyphs.get(cacheKey);
      if (!image) {
        if (rasterizedTime) {
          image = await loadStudioImage(
            await renderWatchfaceTextSprite(
              String(planned.digit),
              width,
              height,
              timeFontFamily,
              timeColor,
              timeTypography,
              canvasSize.fontSize
            )
          );
        } else if (loadedAssets.get(file.path)?.dataUrl) {
          const contentScale = timeStyleScale(timeStyle, file, canvasSize);
          image = await loadStudioImage(
            await centerSpriteOnCanvas(
              await resizeAndTintSprite(
                loadedAssets.get(file.path)!.dataUrl,
                Math.max(1, Math.round(file.width * contentScale)),
                Math.max(1, Math.round(file.height * contentScale)),
                timeStyle?.color || componentColor
                  ? timeColor
                  : undefined
              ),
              width,
              height
            )
          );
        } else {
          image = loaded.get(file.path);
        }
        if (image) {
          styledTimeGlyphs.set(cacheKey, image);
        }
      }
    }
    if (image) {
      drawStudioLayerImage(
        context,
        image,
        (planned.pos.x + trackingOffset) * scale,
        planned.pos.y * scale,
        width * scale,
        height * scale,
        scale,
        options,
        planned.partId ?? planned.componentId
      );
    }
  }

  if (colonFile && !autoAlignedTime) {
    const hourLow = digitPlan[1];
    const minuteHigh = digitPlan[2];
    const hourLowFile = hourLow?.source?.files[hourLow.digit];
    const minuteHighFile = minuteHigh?.source?.files[minuteHigh.digit];
    const image = await configuredAssetImage("colon_icon", colonFile, separatorIconColor);
    if (
      image &&
      hourLow?.pos &&
      minuteHigh?.pos &&
      hourLowFile &&
      minuteHighFile
    ) {
      const hourStyle = options.timeStyles?.hours;
      const minuteStyle = options.timeStyles?.minutes;
      const hourSize = timeSpriteCanvasSize(
        hourLowFile,
        hourStyle,
        resolveWatchfaceComponentTypography(options, hourStyle),
        { family: hourStyle?.fontFamily ?? options.fontFamily, nativeScale: options.nativeSpriteResolutionScale ?? 1 }
      );
      const minuteSize = timeSpriteCanvasSize(
        minuteHighFile,
        minuteStyle,
        resolveWatchfaceComponentTypography(options, minuteStyle),
        { family: minuteStyle?.fontFamily ?? options.fontFamily, nativeScale: options.nativeSpriteResolutionScale ?? 1 }
      );
      const hourWidth = hourSize.width;
      const hourHeight = hourSize.height;
      const minuteHeight = minuteSize.height;
      const hourCenterY = hourLow.pos.y + hourHeight / 2;
      const minuteCenterY = minuteHigh.pos.y + minuteHeight / 2;
      const gapCenterX =
        (hourLow.pos.x + hourWidth + minuteHigh.pos.x) / 2;
      const gapCenterY = (hourCenterY + minuteCenterY) / 2;
      drawStudioLayerImage(
        context,
        image,
        (gapCenterX - image.naturalWidth / 2) * scale,
        (gapCenterY - image.naturalHeight / 2) * scale,
        image.naturalWidth * scale,
        image.naturalHeight * scale,
        scale,
        options,
        "separators",
        false
      );
    }
  }

  if (arcCutFile && arcCutPos) {
    const image = await configuredAssetImage("arc_cut_icon", arcCutFile, arcCutColor);
    if (image) {
      drawStudioLayerImage(
        context,
        image,
        arcCutPos.x * scale,
        arcCutPos.y * scale,
        image.naturalWidth * scale,
        image.naturalHeight * scale,
        scale,
        options,
        arcCutLayerId,
        false
      );
    }
  }

  if (batteryFile && batteryIconPos) {
    const batteryIconScale = batteryOverride?.scale ?? 1;
    const createdBatteryScale = batteryFolder
      ? 1
      : options.batteryIconResolutionScale ?? 1;
    const batteryFrame = batteryReplacement
      ? batteryFolder
        ? batteryStateFrameSize(
            batteryFile,
            batteryReplacement,
            options.batteryIconResolutionScale ?? 1,
            batteryStatesCoverTemplate(
              batteryFolder.files.length,
              batteryOverride?.stateReplacements,
              Boolean(batteryOverride?.replacement)
            ),
            batteryScalesFromArtwork(batteryOverride)
          )
        : {
            width: Math.max(1, Math.round(batteryFile.width * createdBatteryScale)),
            height: Math.max(1, Math.round(batteryFile.height * createdBatteryScale))
          }
      : null;
    const image = batteryReplacement && batteryFrame
      ? await loadStudioImage(
          await renderScaledSpriteInSlot(
            batteryReplacement.dataUrl,
            batteryFrame.width,
            batteryFrame.height,
            batteryIconScale
          )
        )
      : await configuredAssetImage("battery_icon", batteryFile);
    // Matches the export, which bakes the quarter turn into each state PNG.
    const batteryRotation = batteryIconRotation(batteryOverride);
    const rotatedBattery = image && batteryRotation !== 0
      ? await (async () => {
          const flat = document.createElement("canvas");
          flat.width = image.naturalWidth;
          flat.height = image.naturalHeight;
          flat.getContext("2d")?.drawImage(image, 0, 0);
          return loadStudioImage(await rotateSpriteQuarterTurns(flat.toDataURL("image/png"), batteryRotation));
        })()
      : image;
    if (rotatedBattery) {
      const image = rotatedBattery;
      drawStudioLayerImage(
        context,
        image,
        batteryIconPos.x * scale,
        batteryIconPos.y * scale,
        image.naturalWidth * scale,
        image.naturalHeight * scale,
        scale,
        options,
        "batteryIcon"
      );
    }
  }

  if (weekFile && weekRect) {
    const weekStyle = options.dateStyles?.weekday;
    const weekFontFamily = weekStyle?.fontFamily ?? options.fontFamily;
    const weekTypography = resolveWatchfaceComponentTypography(options, weekStyle);
    // A desktop font spells the weekday in the chosen letter style.
    const weekWords = weekFontFamily ? watchfaceDateLabels("week", weekStyle?.labelStyle) : WEEKDAY_LABELS;
    const weekLabel = weekWords[weekdayIndex] ?? "DAY";
    let image = loaded.get(weekFile.path);
    const weekScale = normalizeSpriteScale(weekStyle?.scale);
    const weekCanvas = dateSpriteCanvasSize(
      resolution,
      "weekday",
      weekStyle,
      weekdayIndex,
      options.nativeSpriteResolutionScale ?? 1
    );
    const weekWidth = weekCanvas?.width ?? weekFile.width;
    const weekHeight = weekCanvas?.height ?? weekFile.height;
    const nativeWeekday = Boolean(
      !weekCanvas?.native &&
      weekStyle &&
        (weekStyle.nativeSize ??
          Boolean(weekStyle.fontFamily || weekStyle.rasterFont))
    );
    let renderedWeekWidth = weekWidth;
    let renderedWeekHeight = weekHeight;
    if (
      nativeWeekday &&
      shouldRenderWatchfaceText(
        WEEKDAY_LABELS[weekdayIndex] ?? "DAY",
        weekFontFamily,
        weekTypography
      )
    ) {
      image = await loadStudioImage(
        await renderNativeWatchfaceTextSprite(
          weekLabel,
          weekHeight * weekScale,
          weekFontFamily,
          weekColor ?? options.digitColor,
          weekTypography
        )
      );
      renderedWeekWidth = image.naturalWidth;
      renderedWeekHeight = image.naturalHeight;
    } else if (
      nativeWeekday &&
      loadedAssets.get(weekFile.path)?.dataUrl
    ) {
      image = await loadStudioImage(
        await renderNativeRasterImageSprite(
          loadedAssets.get(weekFile.path)!.dataUrl,
          weekHeight * weekScale,
          weekStyle?.color ??
            (options.tintLabels ? options.digitColor : undefined),
          Boolean(weekStyle?.color || options.tintLabels),
          weekTypography.letterSpacing,
          (WEEKDAY_LABELS[weekdayIndex] ?? "DAY").length
        )
      );
      renderedWeekWidth = image.naturalWidth;
      renderedWeekHeight = image.naturalHeight;
    } else if (weekFontFamily) {
      image = await loadStudioImage(
        await renderDateFontSprite(
          weekLabel,
          weekWidth,
          weekHeight,
          weekFontFamily,
          weekColor ?? options.digitColor,
          weekTypography,
          weekCanvas?.native ? 1 : weekScale,
          weekStyle?.align,
          weekWords,
          styleFontSize(weekStyle) !== undefined
            ? styleFontSize(weekStyle)! * (options.nativeSpriteResolutionScale ?? 1)
            : undefined
        )
      );
    } else if (shouldRenderWatchfaceText(WEEKDAY_LABELS[weekdayIndex] ?? "DAY", weekFontFamily, weekTypography)) {
      const rendered = await renderWatchfaceTextSprite(
        WEEKDAY_LABELS[weekdayIndex] ?? "DAY",
        weekWidth,
        weekHeight,
        weekFontFamily,
        weekColor ?? options.digitColor,
        weekTypography
      );
      image = await loadStudioImage(
        weekCanvas?.native
          ? rendered
          : await fitVisibleSpriteToCanvas(
              rendered,
              weekWidth,
              weekHeight,
              weekScale,
              weekStyle?.align
            )
      );
    } else if (weekStyle && loadedAssets.get(weekFile.path)?.dataUrl) {
      const sourceDataUrl = loadedAssets.get(weekFile.path)!.dataUrl;
      const spacedDataUrl = Math.abs(weekTypography.letterSpacing ?? 0) >= 0.001
        ? await renderNativeRasterImageSprite(
            sourceDataUrl,
            weekHeight,
            weekStyle.color ??
              (options.tintLabels ? options.digitColor : undefined),
            Boolean(weekStyle.color || options.tintLabels),
            weekTypography.letterSpacing,
            (WEEKDAY_LABELS[weekdayIndex] ?? "DAY").length
          )
        : await resizeAndTintSprite(
            sourceDataUrl,
            weekWidth,
            weekHeight,
            weekStyle.color ??
              (options.tintLabels ? options.digitColor : undefined)
          );
      image = await loadStudioImage(
        weekCanvas?.native
          ? await fitVisibleSpriteToCanvas(
              spacedDataUrl,
              weekWidth,
              weekHeight,
              1,
              weekStyle?.align
            )
          : await fitVisibleSpriteToCanvas(
              spacedDataUrl,
              weekWidth,
              weekHeight,
              weekScale,
              weekStyle?.align
            )
      );
    }
    if (image && weekStyle?.align) {
      image = await alignedPreviewImage(image, weekStyle.align);
    }
    if (image) {
      const left = (weekRect.x0 + horizontalAlignOffset(weekRect.x1 - weekRect.x0, renderedWeekWidth, configRectHorizontalAlign(config["english_date_week_rect"]))) * scale;
      const centerY = ((weekRect.y0 + weekRect.y1) / 2) * scale;
      drawStudioLayerImage(
        context,
        image,
        left,
        centerY - (renderedWeekHeight * scale) / 2,
        renderedWeekWidth * scale,
        renderedWeekHeight * scale,
        scale,
        options,
        "weekday"
      );
    }
  }

  if (monthFile && monthRect) {
    const monthStyle = options.dateStyles?.dateMonth;
    const monthTypography = resolveWatchfaceComponentTypography(options, monthStyle);
    const monthFontFamily = dateMonthWordFontFamily(monthSource, monthStyle,
      monthStyle?.fontFamily ?? options.fontFamily, monthTypography);
    const label = WATCHFACE_MONTH_LABELS[monthIndex] ?? String(monthIndex + 1);
    const canvasSize = dateSpriteCanvasSize(
      resolution,
      "dateMonth",
      monthStyle,
      monthSpriteIndex,
      options.nativeSpriteResolutionScale ?? 1
    );
    const width = canvasSize?.width ?? monthFile.width;
    const height = canvasSize?.height ?? monthFile.height;
    let image = loaded.get(monthFile.path);
    if (monthStyle && monthFontFamily) {
      const monthWords = watchfaceDateLabels("month", monthStyle.labelStyle);
      image = await loadStudioImage(
        await renderDateFontSprite(
          monthWords[monthIndex] ?? label,
          width,
          height,
          monthFontFamily,
          monthColor ?? options.digitColor,
          monthTypography,
          canvasSize?.native ? 1 : monthStyle.scale,
          monthStyle.align,
          monthWords,
          styleFontSize(monthStyle) !== undefined
            ? styleFontSize(monthStyle)! * (options.nativeSpriteResolutionScale ?? 1)
            : undefined
        )
      );
    } else if (shouldRenderWatchfaceText(label, monthFontFamily, monthTypography)) {
      const rendered = await renderWatchfaceTextSprite(
        label,
        width,
        height,
        monthFontFamily,
        monthColor ?? options.digitColor,
        monthTypography
      );
      image = await loadStudioImage(
        monthStyle && !canvasSize?.native
          ? await fitVisibleSpriteToCanvas(
              rendered,
              width,
              height,
              monthStyle.scale,
              monthStyle.align
            )
          : rendered
      );
    } else if (monthStyle && loadedAssets.get(monthFile.path)?.dataUrl) {
      const sourceDataUrl = loadedAssets.get(monthFile.path)!.dataUrl;
      image = await loadStudioImage(
        canvasSize?.native
          ? await resizeAndTintSprite(
              sourceDataUrl,
              width,
              height,
              monthStyle.color ??
                (options.tintLabels ? options.digitColor : undefined)
            )
          : await fitVisibleSpriteToCanvas(
              await resizeAndTintSprite(
                sourceDataUrl,
                width,
                height,
                monthStyle.color ??
                  (options.tintLabels ? options.digitColor : undefined)
              ),
              width,
              height,
              monthStyle.scale,
              monthStyle.align
            )
      );
    }
    if (image && monthStyle?.align) {
      image = await alignedPreviewImage(image, monthStyle.align);
    }
    if (image) {
      const left = (monthRect.x0 + horizontalAlignOffset(monthRect.x1 - monthRect.x0, width, configRectHorizontalAlign(config["english_date_month_rect"]))) * scale;
      const centerY = ((monthRect.y0 + monthRect.y1) / 2) * scale;
      drawStudioLayerImage(
        context,
        image,
        left,
        centerY - (height * scale) / 2,
        width * scale,
        height * scale,
        scale,
        options,
        "dateMonth"
      );
    }
  }

  for (const layer of controlStatusLayers) {
    if (options.hiddenStatusKeys?.includes(layer.configKey)) continue;
    if (
      options.previewComplicationContent === "icon" &&
      layer.controlRelative
    ) {
      continue;
    }
    const image = await configuredAssetImage(
      layer.configKey,
      layer.source,
      controlStatusIconColor
    );
    if (!image) continue;
    drawStudioLayerImage(
      context,
      image,
      layer.position.x * scale,
      layer.position.y * scale,
      image.naturalWidth * scale,
      image.naturalHeight * scale,
      scale,
      options,
      // Control-slot icons follow the complication's effects; standalone
      // status icons carry their own layout-group identity.
      layer.controlRelative ? "complication" : layer.layoutGroupId,
      false
    );
  }
  for (const definition of CONTROL_STATUS_PREVIEW_DEFINITIONS) {
    if (options.hiddenStatusKeys?.includes(definition.configKey)) continue;
    if (
      controlStatusLayers.some(
        (layer) => layer.configKey === definition.configKey
      )
    ) {
      continue;
    }
    const id = watchfaceConfigAssetId("config", definition.configKey);
    const override = options.configAssetOverrides?.[id];
    const replacement = override?.replacement;
    const statusPosition = watchfaceControlStatusPosition(
      resolution,
      definition.configKey
    );
    if (
      !replacement ||
      override.enabled === false ||
      !statusPosition ||
      (options.previewComplicationContent === "icon" &&
        statusPosition.controlRelative)
    ) {
      continue;
    }
    const fallback = statusPosition.controlRelative
      ? virtualControlIconCanvasSize(resolution)
      : {
          width: Math.max(
            1,
            Math.round(
              replacement.width *
                (options.nativeSpriteResolutionScale ?? 1)
            )
          ),
          height: Math.max(
            1,
            Math.round(
              replacement.height *
                (options.nativeSpriteResolutionScale ?? 1)
            )
          )
        };
    const canvasSize = configAssetCanvasSize(
      definition.configKey,
      override,
      fallback,
      options.nativeSpriteResolutionScale ?? 1
    );
    const rendered = canvasSize.native
      ? await resizeAndTintSprite(
          replacement.dataUrl,
          canvasSize.width,
          canvasSize.height
        )
      : await fitVisibleSpriteToCanvas(
          replacement.dataUrl,
          canvasSize.width,
          canvasSize.height,
          override.scale ?? 1
        );
    const image = await loadStudioImage(
      await applyWatchfaceDataUrlOpacity(
        rendered,
        resolveWatchfaceLayerOpacity(options, `configAsset:${id}`)
      )
    );
    drawStudioLayerImage(
      context,
      image,
      statusPosition.position.x * scale,
      statusPosition.position.y * scale,
      image.naturalWidth * scale,
      image.naturalHeight * scale,
      scale,
      options,
      statusPosition.controlRelative
        ? "complication"
        : definition.layoutGroupId,
      false
    );
  }

  if (
    controlWeekRect &&
    controlWeekFile &&
    options.previewComplicationContent !== "icon"
  ) {
    const image = loaded.get(controlWeekFile.path);
    if (image) {
      const rectWidth = controlWeekRect.x1 - controlWeekRect.x0;
      const x = controlOrigin.x + controlWeekRect.x0 + horizontalAlignOffset(
        rectWidth,
        controlWeekFile.width,
        configRectHorizontalAlign(config.control_english_date_week_rect)
      );
      const y = controlOrigin.y +
        (controlWeekRect.y0 + controlWeekRect.y1 - controlWeekFile.height) / 2;
      drawStudioLayerImage(
        context,
        image,
        x * scale,
        y * scale,
        controlWeekFile.width * scale,
        controlWeekFile.height * scale,
        scale,
        options,
        "complication",
        false
      );
    }
  }
  if (complicationIcon && complicationIconPos) {
    const image =
      complication?.id === "battery" && controlBatteryReplacement
        ? await loadStudioImage(
            await renderControlBatteryIcon(
              controlBatteryReplacement,
              complicationIcon.width,
              complicationIcon.height,
              controlBatteryOverride?.scale ?? 1
            )
          )
        : complicationIconKey
      ? await configuredAssetImage(
          complicationIconKey,
          complicationIcon,
          options.layerColors?.complication ??
            (options.tintIcons ? options.accentColor : null)
        )
      : loaded.get(complicationIcon.path);
    if (image) {
      drawStudioLayerImage(
        context,
        image,
        complicationIconPos.x * scale,
        complicationIconPos.y * scale,
        image.naturalWidth * scale,
        image.naturalHeight * scale,
        scale,
        options,
        "complication",
        false,
        complication?.id === "battery" ? "controlBatteryIcon" : undefined
      );
    }
  } else if (
    virtualComplicationIconOverride?.replacement &&
    virtualComplicationIconOverride.enabled !== false &&
    complicationIconPos
  ) {
    // The icon's own size grows the slot's icon canvas (export does the same).
    const ownSize = slotTypeIconSize(complicationIconKey, virtualComplicationIconOverride);
    const slotCanvas = virtualControlIconCanvasSize(resolution);
    const fallback = {
      width: Math.max(1, Math.round(slotCanvas.width * ownSize)),
      height: Math.max(1, Math.round(slotCanvas.height * ownSize))
    };
    const canvasSize = configAssetCanvasSize(
      complicationIconKey,
      { ...virtualComplicationIconOverride, nativeSize: false },
      fallback,
      options.nativeSpriteResolutionScale ?? 1
    );
    const image = await loadStudioImage(
      canvasSize.native
        ? await resizeAndTintSprite(
            virtualComplicationIconOverride.replacement.dataUrl,
            canvasSize.width,
            canvasSize.height
          )
        : await fitVisibleSpriteToCanvas(
            virtualComplicationIconOverride.replacement.dataUrl,
            canvasSize.width,
            canvasSize.height,
            ownSize !== 1 ? 1 : virtualComplicationIconOverride.scale ?? 1
          )
    );
    drawStudioLayerImage(
      context,
      image,
      complicationIconPos.x * scale,
      complicationIconPos.y * scale,
      image.naturalWidth * scale,
      image.naturalHeight * scale,
      scale,
      options,
      "complication",
      false,
      complication?.id === "battery" ? "controlBatteryIcon" : undefined
    );
  } else if (!options.compiledPixels && complication?.id === "barometer" && complicationIconPos) {
    const slotCanvas = virtualControlIconCanvasSize(resolution);
    const ownSize = slotTypeIconSize(
      complicationIconKey,
      options.configAssetOverrides?.[watchfaceConfigAssetId("config", complicationIconKey)]
    );
    const fallback = {
      width: Math.max(1, Math.round(slotCanvas.width * ownSize)),
      height: Math.max(1, Math.round(slotCanvas.height * ownSize))
    };
    const image = await loadStudioImage(
      config.control_barometer_icon
        ? renderBarometerIcon(
            fallback.width,
            fallback.height,
            options.layerColors?.complication ?? options.digitColor
          )
        : renderBarometerTrendIcon(
            fallback.width,
            fallback.height,
            options.previewBarometerTrend ?? "flat",
            options.layerColors?.complication ?? options.digitColor
          )
    );
    drawStudioLayerImage(
      context,
      image,
      complicationIconPos.x * scale,
      complicationIconPos.y * scale,
      image.naturalWidth * scale,
      image.naturalHeight * scale,
      scale,
      options,
      "complication",
      false
    );
  } else if (
    !options.compiledPixels &&
    complicationIconPos &&
    complicationPrefix &&
    studioControlIconPrefix(complicationIconValue ?? "")
  ) {
    // A default icon Studio gives a type without a picture, at its own size.
    const slotCanvas = virtualControlIconCanvasSize(resolution);
    const ownSize = slotTypeIconSize(
      complicationIconKey,
      options.configAssetOverrides?.[watchfaceConfigAssetId("config", complicationIconKey)]
    );
    const fallback = {
      width: Math.max(1, Math.round(slotCanvas.width * ownSize)),
      height: Math.max(1, Math.round(slotCanvas.height * ownSize))
    };
    const image = await loadStudioImage(
      renderStudioControlIcon(
        studioControlIconPrefix(complicationIconValue ?? "")!,
        fallback.width,
        fallback.height,
        options.layerColors?.complication ?? (options.tintIcons ? options.accentColor : options.digitColor)
      )
    );
    drawStudioLayerImage(
      context,
      image,
      complicationIconPos.x * scale,
      complicationIconPos.y * scale,
      image.naturalWidth * scale,
      image.naturalHeight * scale,
      scale,
      options,
      "complication",
      false
    );
  } else if (!options.compiledPixels && complication?.id === "battery" && complicationIconPos) {
    // Some watches offer Battery as a firmware control even though the source
    // template contains no battery control PNG. Draw a preview-only glyph so
    // the editor still represents the on-watch selector without exporting an
    // invented asset or unsupported config key.
    const sharedIconValue = config.control_step_icon?.replace(/\\/g, "/");
    const sharedIcon = sharedIconValue
      ? resolution.icons.find(
          (icon) => icon.path === `${resolution.directory}/${sharedIconValue}`
        )
      : null;
    const width = sharedIcon?.width ?? Math.max(22, Math.round(resolution.width * 0.045));
    const height = sharedIcon?.height ?? Math.max(14, Math.round(width * 0.58));
    const x = complicationIconPos.x * scale;
    const y = complicationIconPos.y * scale;
    const w = width * scale;
    const h = height * scale;
    const terminalWidth = Math.max(2, w * 0.1);
    const terminalHeight = h * 0.38;
    const stroke = Math.max(1.5, h * 0.1);
    const color = options.layerColors?.complication ?? options.digitColor;
    context.save();
    context.globalAlpha *=
      resolveWatchfaceLayerOpacity(options, "complication") *
      resolveWatchfaceLayerOpacity(options, "controlBatteryIcon");
    context.strokeStyle = color;
    context.fillStyle = color;
    context.lineWidth = stroke;
    context.strokeRect(x + stroke / 2, y + stroke / 2, w - terminalWidth - stroke, h - stroke);
    context.fillRect(
      x + w - terminalWidth,
      y + (h - terminalHeight) / 2,
      terminalWidth,
      terminalHeight
    );
    context.fillRect(
      x + stroke * 1.6,
      y + stroke * 1.6,
      Math.max(1, (w - terminalWidth - stroke * 3.2) * 0.82),
      Math.max(1, h - stroke * 3.2)
    );
    context.restore();
  }

  const styledMetricGlyphs = new Map<string, HTMLImageElement>();
  for (const plan of numberPlans) {
    const metricStyle = plan.metricId
      ? options.metricStyles?.[plan.metricId]
      : undefined;
    const dateStyle = plan.datePartId
      ? options.dateStyles?.[plan.datePartId]
      : undefined;
    const timeStyle = plan.timePartId
      ? options.timeStyles?.[plan.timePartId]
      : undefined;
    const complicationStyle = plan.componentId === "complication"
      ? options.complicationStyle
      : undefined;
    const componentColor = plan.componentId
      ? options.layerColors?.[plan.componentId]
      : undefined;
    const glyphFontFamily =
      timeStyle?.fontFamily ?? metricStyle?.fontFamily ?? dateStyle?.fontFamily ?? complicationStyle?.fontFamily ?? options.fontFamily;
    const glyphTypography = resolveWatchfaceComponentTypography(
      options,
      timeStyle ?? metricStyle ?? dateStyle ?? complicationStyle
    );
    const glyphs: {
      file: CorosWatchfaceSpriteFile;
      image: HTMLImageElement;
    }[] = [];
    // The digit cell (before letter spacing) a font-drawn "%" sizes from.
    let percentCell: { width: number; height: number; fontSize?: number } | undefined;
    for (const digit of plan.value) {
      const file = plan.source.files[Number(digit)];
      if (!file) {
        continue;
      }
      if (!timeStyle && !metricStyle && !dateStyle && !complicationStyle && !componentColor) {
        percentCell ??= { width: file.width, height: file.height };
        const image = digitSprites.get(file.path) ?? loaded.get(file.path);
        if (image) {
          glyphs.push({ file, image });
        }
        continue;
      }
      const glyphScale = Math.max(
        0.5,
        Math.min(2, timeStyle?.scale ?? metricStyle?.scale ?? complicationStyle?.scale ?? 1)
      );
      const dateCanvas = plan.datePartId
        ? dateSpriteCanvasSize(
            resolution,
            plan.datePartId,
            dateStyle,
            Number(digit),
            options.nativeSpriteResolutionScale ?? 1
          )
        : null;
      const nativeDateDay =
        !dateCanvas?.native &&
        plan.datePartId === "dateDay" &&
        Boolean(
          dateStyle &&
            (dateStyle.nativeSize ??
              Boolean(dateStyle.fontFamily || dateStyle.rasterFont))
        );
      const nativeComplication = Boolean(complicationStyle?.nativeSize);
      const nativeGlyph = nativeDateDay || nativeComplication;
      const importedComplicationHeight = nativeComplication
        ? rasterFontNativeSpriteSize(complicationStyle?.rasterFont, digit)
            ?.height
        : undefined;
      const nativeTargetHeight = Math.max(
        1,
        Math.round(
          (importedComplicationHeight !== undefined
            ? importedComplicationHeight *
              (options.nativeSpriteResolutionScale ?? 1)
            : file.height) * glyphScale
        )
      );
      const timeCanvas = timeStyle
        ? timeSpriteCanvasSize(file, timeStyle, glyphTypography, {
            family: glyphFontFamily,
            nativeScale: options.nativeSpriteResolutionScale ?? 1
          })
        : null;
      const metricFontSize = plan.metricId && !timeStyle
        ? fixedMetricFontSize(plan.metricId, metricStyle)
        : undefined;
      const metricCanvas = metricFontSize !== undefined
        ? fixedMetricDigitCanvas(
            file,
            metricStyle,
            metricFontSize,
            shouldRenderWatchfaceText(digit, glyphFontFamily, glyphTypography)
              ? glyphFontFamily
              : "",
            glyphTypography,
            options.nativeSpriteResolutionScale ?? 1
          )
        : null;
      // PNG digits on a smaller tree are the master's cell scaled, as the export draws them.
      const metricMasterCell = metricFontSize !== undefined && (options.nativeSpriteResolutionScale ?? 1) !== 1 &&
        !glyphFontFamily && !!glyphTypography.rasterFont
        ? fixedMetricDigitCanvas(file, metricStyle, metricFontSize, "", glyphTypography, 1)
        : undefined;
      let styledFile = {
        ...file,
        width:
          dateCanvas?.width ??
          timeCanvas?.width ??
          metricCanvas?.width ??
          Math.max(1, Math.round(file.width * glyphScale)),
        height:
          dateCanvas?.height ??
          timeCanvas?.height ??
          metricCanvas?.height ??
          Math.max(1, Math.round(file.height * glyphScale))
      };
      percentCell ??= { width: styledFile.width, height: styledFile.height, fontSize: metricCanvas?.fontSize };
      const glyphColor =
        timeStyle?.color ??
        metricStyle?.color ??
        dateStyle?.color ??
        complicationStyle?.color ??
        componentColor ??
        options.digitColor;
      const dateDigitSet = dateStyle
        ? plan.source.files
            .slice(0, 10)
            .map((candidate) => loadedAssets.get(candidate.path)?.dataUrl)
            .filter((candidate): candidate is string => Boolean(candidate))
        : undefined;
      const cacheKey = `${file.path}|${glyphFontFamily}|${glyphColor}|${styledFile.width}x${styledFile.height}|${glyphTypography.fontWeight ?? 400}|${glyphTypography.fontStyle ?? "normal"}|${glyphTypography.letterSpacing ?? 0}|${dateCanvas?.native ?? false}|${nativeGlyph ? "native" : "bounded"}|${metricCanvas?.fontSize ?? timeCanvas?.fontSize ?? dateStyle?.fontSize ?? ""}`;
      let image = styledMetricGlyphs.get(cacheKey);
      if (!image) {
        if (
          nativeGlyph &&
          shouldRenderWatchfaceText(digit, glyphFontFamily, glyphTypography)
        ) {
          image = await loadStudioImage(
            await renderNativeWatchfaceTextSprite(
              digit,
              nativeTargetHeight,
              glyphFontFamily,
              glyphColor,
              glyphTypography
            )
          );
        } else if (
          nativeGlyph &&
          loadedAssets.get(file.path)?.dataUrl
        ) {
          image = await loadStudioImage(
            await renderNativeRasterImageSprite(
              loadedAssets.get(file.path)!.dataUrl,
              nativeTargetHeight,
              glyphColor,
              Boolean(dateStyle?.color || complicationStyle?.color)
            )
          );
        } else if (dateStyle && glyphFontFamily) {
          // Matches the export: the font sizes all ten digits together.
          image = await loadStudioImage(
            await renderDateFontSprite(
              digit,
              styledFile.width,
              styledFile.height,
              glyphFontFamily,
              glyphColor,
              glyphTypography,
              dateCanvas?.native ? 1 : dateStyle.scale,
              undefined,
              undefined,
              styleFontSize(dateStyle) !== undefined
                ? styleFontSize(dateStyle)! * (options.nativeSpriteResolutionScale ?? 1)
                : undefined
            )
          );
        } else if (shouldRenderWatchfaceText(digit, glyphFontFamily, glyphTypography)) {
          const rendered = await renderWatchfaceTextSprite(
            digit,
            styledFile.width,
            styledFile.height,
            glyphFontFamily,
            glyphColor,
            glyphTypography,
            metricCanvas?.fontSize ?? timeCanvas?.fontSize,
            metricMasterCell
          );
          image = await loadStudioImage(
            dateStyle && !dateCanvas?.native
              ? await fitVisibleSpriteToCanvas(
                  rendered,
                  styledFile.width,
                  styledFile.height,
                  dateStyle.scale
                )
              : rendered
          );
        } else if (timeStyle?.color || metricStyle?.color || dateStyle?.color || complicationStyle?.color || componentColor) {
          const sourceDataUrl = loadedAssets.get(file.path)?.dataUrl ?? "";
          image = await loadStudioImage(
            await resizeAndTintSprite(
              dateStyle && !dateCanvas?.native
                ? await fitVisibleSpriteToCanvas(
                    sourceDataUrl,
                    styledFile.width,
                    styledFile.height,
                    dateStyle.scale,
                    undefined,
                    dateDigitSet
                  )
                : sourceDataUrl,
              styledFile.width,
              styledFile.height,
              glyphColor
            )
          );
        } else if (dateStyle && loadedAssets.get(file.path)?.dataUrl) {
          const sourceDataUrl = loadedAssets.get(file.path)!.dataUrl;
          image = await loadStudioImage(
            dateCanvas?.native
              ? await resizeAndTintSprite(
                  sourceDataUrl,
                  styledFile.width,
                  styledFile.height
                )
              : await fitVisibleSpriteToCanvas(
                  sourceDataUrl,
                  styledFile.width,
                  styledFile.height,
                  dateStyle.scale,
                  undefined,
                  dateDigitSet
                )
          );
        } else {
          image = loaded.get(file.path);
        }
        if (image) {
          if (Math.abs(glyphTypography.letterSpacing ?? 0) >= 0.001) {
            const cell = document.createElement("canvas");
            cell.width = nativeGlyph ? image.naturalWidth : styledFile.width;
            cell.height = nativeGlyph ? image.naturalHeight : styledFile.height;
            cell.getContext("2d")!.drawImage(image, 0, 0, cell.width, cell.height);
            image = await loadStudioImage(await spaceWatchfaceGlyph(cell.toDataURL("image/png"), glyphTypography.letterSpacing));
          }
          styledMetricGlyphs.set(cacheKey, image);
        }
      }
      if (image) {
        if (nativeGlyph || Math.abs(glyphTypography.letterSpacing ?? 0) >= 0.001) {
          styledFile = {
            ...file,
            width: image.naturalWidth,
            height: image.naturalHeight
          };
        }
        glyphs.push({ file: styledFile, image });
      }
    }
    if (glyphs.length === 0) {
      continue;
    }
    const separatorImage = plan.separator
      ? await configuredAssetImage(
          plan.separator.configKey,
          plan.separator.file,
          separatorIconColor
        )
      : undefined;
    const separatorWidth = separatorImage ? separatorImage.naturalWidth : 0;
    const totalWidth = glyphs.reduce((sum, glyph) => sum + glyph.file.width, 0) + separatorWidth;
    const centerY = (plan.rect.y0 + plan.rect.y1) / 2;
    let x = numberStartX(plan.rect, totalWidth, plan.configValue);
    const layerId = plan.timePartId ?? plan.metricId ?? plan.datePartId ?? plan.componentId;
    // The watch does not crop a value to its rectangle: official SATISFY sets
    // 23px date rects for two 13px digits and an HH:MM rect narrower than its
    // glyph cells, and draws them whole. The compiled preview draws every
    // glyph too, so the edge and overlap checks see what the watch paints.
    const glyphY = (height: number) => {
      const flags = plan.configValue?.split(/[,|}]/) ?? [];
      if (flags.includes("bottom")) return plan.rect.y1 - height;
      if (flags.includes("top")) return plan.rect.y0;
      return centerY - height / 2;
    };
    for (const [index, glyph] of glyphs.entries()) {
      if (
        index === (plan.separator?.index ?? 2) &&
        separatorImage &&
        plan.separator
      ) {
        drawStudioLayerImage(
          context,
          separatorImage,
          x * scale,
          (centerY - separatorImage.naturalHeight / 2) * scale,
          separatorImage.naturalWidth * scale,
          separatorImage.naturalHeight * scale,
          scale,
          options,
          layerId,
          false
        );
        x += separatorImage.naturalWidth;
      }
      drawStudioLayerImage(
        context,
        glyph.image,
        x * scale,
        Math.round(glyphY(glyph.file.height)) * scale,
        glyph.file.width * scale,
        glyph.file.height * scale,
        scale,
        options,
        layerId
      );
      x += glyph.file.width;
    }
    // COROS stores the percent image separately from the numeric rectangle.
    // Keep it attached to the value.
    // With a font on the digits the export redraws the battery "%" in it
    // (unless the image was replaced), so the preview does too.
    const suffixInFont = Boolean(
      plan.suffix && plan.metricId === "battery" && percentCell &&
        !options.configAssetOverrides?.[
          watchfaceConfigAssetId(options.configAssetScope ?? "config", plan.suffix.configKey)
        ] &&
        shouldRenderWatchfaceText("0", glyphFontFamily, glyphTypography) &&
        shouldRenderWatchfaceText("%", glyphFontFamily, glyphTypography)
    );
    let suffixImage: HTMLImageElement | undefined;
    // The "%" look (battery): its own colour, size, gap and height, baked into
    // the picture the way the export bakes them (buildMetricSpriteReplacements).
    // A picture of the user's own replaces it as it is, like the export does.
    const percentReplaced = Boolean(plan.suffix && options.configAssetOverrides?.[
      watchfaceConfigAssetId(options.configAssetScope ?? "config", plan.suffix.configKey)
    ]);
    const percentLook = plan.metricId === "battery" && !percentReplaced ? metricStyle?.percent : undefined;
    const percentScale = percentSize(percentLook);
    const percentPlaced = Boolean(percentLook?.gap || percentLook?.align || percentScale < 1);
    if (plan.suffix && suffixInFont && percentCell) {
      const color = percentLook?.color ?? metricStyle?.color ?? componentColor ?? options.digitColor;
      const cell = percentScale === 1 ? percentCell : {
        width: Math.max(1, Math.round(percentCell.width * percentScale)),
        height: Math.max(1, Math.round(percentCell.height * percentScale)),
        ...(percentCell.fontSize !== undefined ? { fontSize: percentCell.fontSize * percentScale } : {})
      };
      const key = `%|${plan.suffix.file.path}|${glyphFontFamily}|${color}|${cell.width}x${cell.height}|${cell.fontSize ?? ""}|${glyphTypography.fontWeight ?? 400}|${glyphTypography.fontStyle ?? "normal"}|${glyphTypography.letterSpacing ?? 0}|${percentLook?.gap ?? 0}|${percentLook?.align ?? ""}|${percentCell.height}`;
      suffixImage = styledMetricGlyphs.get(key);
      if (!suffixImage) {
        const drawn = await renderPercentGlyph(plan.suffix.file, cell, glyphFontFamily, color, glyphTypography);
        suffixImage = await loadStudioImage(percentPlaced
          ? await placePercentGlyph(drawn, percentCell.height, percentLook?.gap ?? 0, percentLook?.align)
          : drawn);
        styledMetricGlyphs.set(key, suffixImage);
      }
    } else if (plan.suffix) {
      suffixImage = await configuredAssetImage(plan.suffix.configKey, plan.suffix.file,
        percentLook?.color ?? componentColor ?? metricStyle?.color ?? (options.tintLabels ? options.digitColor : null));
      if (suffixImage && (percentPlaced || percentScale !== 1)) {
        const cellHeight = percentCell?.height ?? suffixImage.naturalHeight;
        const sized = document.createElement("canvas");
        sized.width = Math.max(1, Math.round(suffixImage.naturalWidth * percentScale));
        sized.height = Math.max(1, Math.round(suffixImage.naturalHeight * percentScale));
        sized.getContext("2d")!.drawImage(suffixImage, 0, 0, sized.width, sized.height);
        const key = `%png|${suffixImage.src.length}|${suffixImage.src.slice(-48)}|${percentScale}|${percentLook?.gap ?? 0}|${percentLook?.align ?? ""}|${cellHeight}`;
        const cached = styledMetricGlyphs.get(key);
        suffixImage = cached ?? await loadStudioImage(
          await placePercentGlyph(sized.toDataURL("image/png"), Math.max(cellHeight, sized.height), percentLook?.gap ?? 0, percentLook?.align)
        );
        if (!cached) styledMetricGlyphs.set(key, suffixImage);
      }
    }
    if (suffixImage) drawStudioLayerImage(
      context, suffixImage, x * scale, Math.round(glyphY(suffixImage.naturalHeight)) * scale,
      suffixImage.naturalWidth * scale, suffixImage.naturalHeight * scale, scale, options, layerId
    );
  }

  if (
    options.previewComplicationContent !== "icon" &&
    relativeComplicationRects.length > 1
  ) {
    const first = relativeComplicationRects[0]!.rect;
    const second = relativeComplicationRects[1]!.rect;
    const separatorColor = options.layerColors?.complication ??
      (options.tintIcons ? options.accentColor : options.digitColor);
    // A styled slot draws its colon to match its digits (as the export does).
    const styledColon = options.complicationStyle && complicationSource?.files[0] &&
      (complication?.id !== "barometer" || config.control_point_icon)
      ? await renderSelectableColonSprite(
          controlValueSeparatorFile,
          controlValueSeparatorFile ? loadedAssets.get(controlValueSeparatorFile.path)?.dataUrl : undefined,
          complicationSource.files[0],
          options.complicationStyle,
          options.fontFamily,
          options,
          separatorColor,
          options.nativeSpriteResolutionScale ?? 1,
          complication?.id === "barometer" ? "." : ":"
        )
      : null;
    const image = styledColon
      ? await loadStudioImage(styledColon.dataUrl)
      : controlValueSeparatorFile
      ? await configuredAssetImage(
          complication?.id === "barometer"
            ? "control_point_icon"
            : "control_colon_icon",
          controlValueSeparatorFile,
          separatorColor
        )
      : !options.compiledPixels && complication?.id !== "barometer" && config.control_colon_icon
        ? await loadStudioImage(
            renderControlColonIcon(
              controlColonCanvasSize(resolution).width,
              controlColonCanvasSize(resolution).height,
              separatorColor
            )
          )
      : !options.compiledPixels && complication?.id === "barometer" && config.control_point_icon
        ? await loadStudioImage(
            renderControlPointIcon(
              controlPointCanvasSize(resolution).width,
              controlPointCanvasSize(resolution).height,
              separatorColor
            )
          )
        : null;
    if (image) {
      const centerX = controlOrigin.x + (first.x1 + second.x0) / 2;
      const centerY = controlOrigin.y +
        (first.y0 + first.y1 + second.y0 + second.y1) / 4;
      drawStudioLayerImage(
        context,
        image,
        (centerX - image.naturalWidth / 2) * scale,
        (centerY - image.naturalHeight / 2) * scale,
        image.naturalWidth * scale,
        image.naturalHeight * scale,
        scale,
        options,
        "complication",
        false
      );
    }
  }

  // AM/PM indicator: shows whichever sprite matches the preview time, styled
  // the same way the export will restyle the studio copies.
  const ampmStyle = options.ampmStyle;
  if (ampmStyle?.enabled && ampmFile) {
    const ampmScale = Math.max(0.5, Math.min(2, ampmStyle.scale));
    const width = Math.max(1, Math.round(ampmFile.width * ampmScale));
    const height = Math.max(1, Math.round(ampmFile.height * ampmScale));
    const sourceDataUrl = loadedAssets.get(ampmFile.path)?.dataUrl;
    const generated = isGeneratedAmPm(ampmFile);
    if (sourceDataUrl || generated || ampmStyle.fontFamily || ampmStyle.rasterFont) {
      const label = now.getHours() < 12 ? "AM" : "PM";
      const dataUrl = ampmStyle.rasterFont && !ampmStyle.fontFamily && rasterFontSupportsText(ampmStyle.rasterFont, label)
        ? await renderRasterFontSprite(label, width, height, tintedForComponent(ampmStyle.rasterFont, ampmStyle.color), ampmStyle.color ?? options.digitColor)
        : ampmStyle.fontFamily || generated
          ? renderDigitSprite(
            label,
            width,
            height,
            ampmStyle.fontFamily || AMPM_FALLBACK_FONT,
            ampmStyle.color ?? options.digitColor,
            amPmTypography(ampmStyle)
          )
          : await resizeAndTintSprite(
            sourceDataUrl!,
            width,
            height,
            ampmStyle.color
          );
      drawStudioLayerImage(
        context,
        await loadStudioImage(dataUrl),
        ampmStyle.x * scale,
        ampmStyle.y * scale,
        width * scale,
        height * scale,
        scale,
        options,
        "ampm",
        false
      );
    }
  }

  // Analog artwork uses a centered coordinate system instead of top-left
  // positions. Keep this last so the firmware's hand/center-overlay stack is
  // represented above the digital face content as it is on the watch.
  for (const layer of analogLayers) {
    const image = await configuredAssetImage(
      layer.configKey,
      layer.source,
      analogIconColor
    );
    if (!image) continue;
    const width = image.naturalWidth * scale;
    const height = image.naturalHeight * scale;
    context.save();
    if (options.previewMode !== "aod") {
      context.globalAlpha *= resolveWatchfaceLayerOpacity(
        options,
        `configAsset:${watchfaceConfigAssetId(
          options.configAssetScope ?? "config",
          layer.configKey
        )}`
      );
    }
    context.translate(layer.center.x * scale, layer.center.y * scale);
    if (layer.rotationDegrees !== null) {
      context.rotate((layer.rotationDegrees * Math.PI) / 180);
    }
    context.drawImage(image, -width / 2, -height / 2, width, height);
    context.restore();
  }
}
