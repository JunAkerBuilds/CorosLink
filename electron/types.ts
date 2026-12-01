import type { StrengthEditPreview } from "./workoutEditTypes";
export type BinaryName = "yt-dlp" | "ffmpeg";

/** User-selected measurement system for CorosLink presentation and writes. */
export type UnitSystem = "metric" | "imperial";

export interface BinaryCheck {
  name: BinaryName;
  available: boolean;
  command?: string;
  source: "bundled" | "path" | "missing";
  version?: string;
  error?: string;
}

export interface BinaryStatus {
  ytDlp: BinaryCheck;
  ffmpeg: BinaryCheck;
}

export interface DriveCandidate {
  name: string;
  rootPath: string;
  musicPath?: string;
  mapPath?: string;
  mapSizeBytes?: number;
  mapFileCount?: number;
  totalBytes?: number;
  freeBytes?: number;
  usedBytes?: number;
  reason: string;
}

export interface WatchTrack {
  name: string;
  relativePath: string;
  absolutePath: string;
  sizeBytes: number;
  modifiedAt: string;
  /** The name ends in ".MP3" or similar: the watch skips it until renamed. */
  uppercaseExtension?: boolean;
}

export type WatchModelId =
  | "pace-4-pro"
  | "pace-pro"
  | "pace-4"
  | "pace-3"
  | "pace-2"
  | "nomad"
  | "vertix"
  | "vertix-2"
  | "vertix-2s"
  | "vertix-4"
  | "apex-4"
  | "apex-2-pro"
  | "apex-2"
  | "apex-pro"
  | "apex";

export type CorosWatchfaceResolutionProfile =
  | "mip-240-260-800"
  | "amoled-466-800"
  | "amoled-416-800"
  | "amoled-390-800"
  | "other";

export type WatchConnectionSmokeOptionId =
  | "auto"
  | "none"
  | "pace-4-pro"
  | "pace-pro"
  | "pace-4"
  | "pace-3"
  | "pace-2"
  | "nomad"
  | "vertix"
  | "vertix-2"
  | "vertix-2s"
  | "vertix-4"
  | "apex-4"
  | "apex-2-pro"
  | "apex-2"
  | "apex-pro"
  | "apex"
  | "unknown-pace"
  | "installer";

export interface WatchStatus {
  connected: boolean;
  checkedAt: string;
  name?: string;
  model?: WatchModelId;
  rootPath?: string;
  musicPath?: string;
  mapPath?: string;
  mapSizeBytes?: number;
  mapFileCount?: number;
  totalBytes?: number;
  freeBytes?: number;
  usedBytes?: number;
  tracks: WatchTrack[];
  candidates: DriveCandidate[];
  /**
   * A COROS watch is on the USB bus but exposes no storage drive. Recent COROS
   * firmware keeps storage locked until the connection is approved in the COROS
   * phone app (or the watch is paired there for the first time). Only set while
   * `connected` is false.
   */
  usbAwaitingApproval?: { name: string };
  error?: string;
}

/** Account regions with their own COROS MCP server. */
export type CorosMcpRegion = "eu" | "us" | "cn";

/**
 * COROS account region, selecting the regional mobile API host. Asia-Pacific
 * accounts (India, Singapore, …) live on the Singapore host, which has no MCP server.
 */
export type CorosWatchfaceRegion = CorosMcpRegion | "sg";

/**
 * The saved COROS watch key, as the renderer may show it. The key doesn't expire;
 * it stops working when the watch is given another key.
 */
export interface CorosWatchKeySummary {
  /** Four hex digits: the checksum a watch reports for the key it stores. */
  keyId: string;
  /** The masked account ID, "•••• 1234". */
  accountId: string;
  /** The masked email, when the key was saved by this version or later. */
  accountEmail?: string;
  /** When CorosLink saved the key; missing for keys saved by 0.1.57. */
  savedAt?: number;
  /** When COROS issued the key. */
  issuedAt?: number;
  /** The last watch that accepted this key. */
  lastUsed?: { at: number; watch: string };
  /** A watch that held a different key, or rejected this one, since it was last accepted. */
  problem?: { at: number; watch: string; result: "mismatch" | "rejected"; watchKeyId?: string };
}

/** One COROS server the watch key check signed in to. No key material, no email. */
export interface CorosWatchKeyCheckServer {
  region: CorosWatchfaceRegion;
  host: string;
  signedIn: boolean;
  /** The masked account COROS signed in to, "•••• 1234". */
  accountId?: string;
  keys: Array<{ field: string; keyId?: string; accountId?: string; issuedAt?: number; error?: string }>;
  /** Field paths in COROS's answer, names only. */
  fields?: string[];
  error?: string;
}

/**
 * What the read-only watch key check found: every key COROS returns, by key ID,
 * against the key the watch reported. `report` is plain text to paste in an issue.
 */
export type CorosWatchKeyCheckResult =
  | { needsPassword: true }
  | { needsPassword?: false; watchKeyId?: string; savedKeyId?: string; watch?: string;
      match?: { region: CorosWatchfaceRegion; field: string; keyId: string };
      servers: CorosWatchKeyCheckServer[]; report: string };

/** A watch key backup export: whether a file was saved (no path, no key material). */
export interface CorosWatchKeyBackupResult { saved: boolean }

/** Whether a watch key backup file was chosen in the native dialog; its contents stay in the main process. */
export interface CorosWatchKeyBackupChoice { chosen: boolean }

/** A watch key restore: what happened, and the status (with the key's summary only). */
export interface CorosWatchKeyRestoreResult {
  outcome: "restored" | "alreadySaved" | "cancelled";
  status: CorosWatchfaceStatus;
}

/** COROS mobile-app session for catalogs, sharing, and watch authentication. */
export interface CorosWatchfaceStatus {
  authenticated: boolean;
  secureStorageAvailable: boolean;
  /** Whether an encrypted COROS account is available to create a new mobile session. */
  savedCredentialsAvailable: boolean;
  /** Account identifier only; the saved password digest never leaves the main process. */
  savedEmail?: string;
  /** Saved Bluetooth key availability, independent of cloud sign-in; key material remains private. */
  watchAuthenticationAvailable?: boolean;
  /** About the saved watch key, when one is saved and readable. Never key material. */
  watchKey?: CorosWatchKeySummary;
  watchAuthenticationError?: string;
  /** Region of the active mobile session, when signed in. */
  region?: CorosWatchfaceRegion;
  /** Best-guess region to preselect in the login form. */
  suggestedRegion: CorosWatchfaceRegion;
}

/** A source-template, on-watch, or user-created watchface catalog. */
export type CorosWatchfaceThemeCatalog = "editable" | "official" | "custom";

/** Parameters required by a COROS watchface catalog request. */
export interface CorosWatchfaceThemeListInput {
  firmwareType: string;
  language?: string;
  maxWatchFaceVersion?: number;
  /** Optional watch serial for on-watch/custom catalogs; any value works (defaults to `"x"`). */
  snCode?: string;
  /** Optional firmware model header captured from the mobile app. */
  modelVersion?: string;
  catalog?: CorosWatchfaceThemeCatalog;
}

/** The last catalog listing saved for a query, served before a refresh. */
export interface CorosWatchfaceThemeCacheEntry {
  savedAt: string;
  themes: CorosWatchfaceTheme[];
}

/** An entry returned by a COROS watchface catalog. */
export interface CorosWatchfaceTheme {
  id?: string;
  /** Original editable template used to create a custom watch face. */
  sourceTemplateId?: string;
  name: string;
  previewImageUrl?: string;
  /** The theme's downloadable package resource, when the catalog exposes one. */
  packageUrl?: string;
  firmwareType?: string;
  backgroundImageId?: number;
  watchFaceVersion?: number;
  diyVersion?: number;
  templateType?: number;
  category?: string;
}

/** Device identifiers supplied by the user for the COROS battery-history API. */
export interface CorosBatteryQueryInput {
  deviceId: string;
  firmwareType: string;
  uuid: string;
}

/** A paired watch returned by the signed-in COROS account profile. */
export interface CorosPairedDevice {
  deviceId: string;
  firmwareType: string;
  uuid: string;
  mac?: string;
  /** Optional cosmetic variant reported by the authenticated mobile profile. */
  colorType?: string;
  /** Optional official device artwork pack, accepted only when served over HTTPS. */
  imagePackUrl?: string;
  /** Profile revision returned by COROS for this paired device. */
  profileVersion?: number;
}

/** Gear categories currently exposed by COROS's mobile API. */
export type CorosGearType = 1 | 2;

/** One piece of activity gear attached to the signed-in COROS account. */
export interface CorosGear {
  /** Decimal text because COROS gear IDs exceed Number.MAX_SAFE_INTEGER. */
  gearId: string;
  /** Client-generated decimal identifier used when the gear was created. */
  clientGearUniqId?: string;
  name: string;
  brandName: string;
  type: CorosGearType;
  sportTypeList: number[];
  /** Calendar day in YYYY-MM-DD form. */
  firstUseDay: string;
  /** All distance values are normalized to metres. */
  initialDistanceMeters: number;
  lifeDistanceMeters: number;
  realDistanceMeters: number;
  notify: boolean;
  status?: number;
  usageStatus?: number;
  createdAt?: string;
  updatedAt?: string;
}

/** Sport associations supported by COROS for a gear category. */
export interface CorosGearSupportedInfo {
  type: CorosGearType;
  sportTypeList: number[];
}

export interface CorosGearCatalog {
  gear: CorosGear[];
  supportedInfo: CorosGearSupportedInfo[];
}

/** Values accepted when adding gear to a COROS account. */
export interface CorosGearSaveInput {
  brandName: string;
  type: CorosGearType;
  sportTypeList: number[];
  /** Calendar day in YYYY-MM-DD form. */
  firstUseDay: string;
  initialDistanceMeters: number;
  lifeDistanceMeters: number;
  notify: boolean;
}

/** A nearby Bluetooth device exposed by Electron's Web Bluetooth chooser. */
export interface CorosBluetoothDeviceChoice {
  deviceId: string;
  deviceName: string;
}

export interface CorosBatteryUsageDetail {
  name: string;
  percent?: number;
}

export interface CorosBatteryUsageGroup {
  name: string;
  percent?: number;
  details: CorosBatteryUsageDetail[];
}

/** A daily battery-consumption record normalized from COROS's mobile API. */
export interface CorosBatteryDay {
  date: string;
  percentAtQueryTime?: number;
  totalPercent?: number;
  groups: CorosBatteryUsageGroup[];
}

export interface CorosBatteryReport {
  alarmStatus?: number;
  updatedAt?: string;
  days: CorosBatteryDay[];
}

/** A validated archive held by the main process after the user selected it. */
export interface CorosWatchfaceArchive {
  archiveId: string;
  fileName: string;
  sizeBytes: number;
  /** Decimal text: official template IDs exceed Number.MAX_SAFE_INTEGER. */
  sourceTemplateId: string;
  diyVersion: number;
  /** Effective `o_wf_ver` declared by info.json (defaults to 0 when absent). */
  watchFaceVersion: number;
  /** Editable starter reconstructed from a compiled official face. */
  recoveredFromCompiled?: boolean;
  /** Target firmware family retained from template selection/import. */
  firmwareType?: string;
  /** Detected from resolution folders, independent of COROS's firmware ID. */
  resolutionProfile: CorosWatchfaceResolutionProfile;
  /** Portable CorosLink project metadata bundled with an editable website ZIP. */
  editableProject?: CorosWatchfaceEditableProject;
}

export interface CorosWatchfaceConversionInput {
  sourceArchiveId: string;
  watchModel: WatchModelId;
  /** Optional preselected carrier for automation/backwards compatibility. */
  targetArchiveId?: string;
  configTextEdits?: Record<string, string>;
  /**
   * False: an AMOLED destination gets no always-on layout when the source has none (the phone's
   * export, which nobody reviews). Default true: Studio creates an editable one from Current.
   */
  generateAod?: boolean;
}

export interface CorosWatchfaceConversionResult {
  archive: CorosWatchfaceArchive;
  appliedRawConfigEditCount: number;
  generatedAod: boolean;
  /** How much the design's always-on sizes grow to stay put (an AOD only the physical layout had is now composed against the 800px master); 1 when nothing moved. */
  aodDesignScale?: number;
  display: "mip" | "amoled";
}

export interface CorosWatchfaceProjectExportResult {
  /** False when the user cancelled the save dialog. */
  saved: boolean;
  /** Absolute path to the editable website ZIP, when saved. */
  filePath?: string;
  /** Set when a final face over 10 MB was compressed on the way out. */
  sizeFit?: CorosWatchfaceArchiveSizeFit;
}

/** How a final face over 10 MB was brought toward 8 MB when it was exported. */
export interface CorosWatchfaceArchiveSizeFit {
  originalBytes: number;
  bytes: number;
  /** PNGs re-encoded with every pixel unchanged. */
  losslessImages: number;
  /** PNGs reduced to a palette (or the watch's own colour levels) to get closer to 8 MB. */
  reducedImages: number;
}

export interface CorosWatchfaceArchiveExportInput {
  archiveId: string;
  name: string;
}

/** One Studio image saved as a PNG; the destination comes from the dialog. */
export interface CorosWatchfaceAssetImageSaveInput {
  /** `data:image/png;base64,…` pixels of the template image or replacement. */
  dataUrl: string;
  /** Suggested file name without the extension. */
  name: string;
}

/** A folder the user picked for a multi-watch export; the path stays in main. */
export interface CorosWatchfaceExportFolder {
  folderId: string;
  label: string;
}
export interface CorosWatchfaceArchiveFolderExportInput extends CorosWatchfaceArchiveExportInput {
  folderId: string;
}

/** A public COROS share page downloaded and registered as a Studio archive. */
export interface CorosWatchfaceShareImport {
  archive: CorosWatchfaceArchive;
  name: string;
  /** Firmware recorded by COROS for the shared face, when present. */
  firmwareType?: string;
}

export interface CommunityWatchface {
  id: string;
  slug: string;
  title: string;
  description: string;
  creatorName: string;
  creatorHandle: string | null;
  models: string[];
  tags: string[];
  publishedAt: string | null;
  previewUrl: string;
  detailUrl: string;
  downloadUrl: string;
  packageBytes: number;
  packageSha256: string;
  validatorVersion: string | null;
  /** All-time downloads, when the catalog reports them. */
  downloadCount?: number;
  /**
   * The moderated variant group this face belongs to. In the "designs" view
   * one item stands for the whole group (like a website gallery card).
   */
  group?: CommunityWatchfaceGroup;
}

export interface CommunityWatchfaceGroup {
  slug: string;
  name: string;
  /** Variants matching the current filters. */
  variantCount: number;
  creatorCount?: number;
}

export type CommunityWatchfaceSort = "newest" | "title" | "trending" | "downloads";

export interface CommunityWatchfaceCatalogQuery {
  q?: string;
  model?: string;
  style?: string;
  sort?: CommunityWatchfaceSort;
  /** "designs" collapses each variant group into one item. */
  view?: "faces" | "designs";
  /** A group slug: lists that group's variants. */
  group?: string;
  page?: number;
  pageSize?: number;
}

export interface CommunityWatchfaceCatalogPage {
  schemaVersion: 1;
  items: CommunityWatchface[];
  pagination: {
    page: number;
    pageSize: number;
    total: number;
    pageCount: number;
  };
  facets: {
    models: string[];
    styles: Array<{ value: string; label: string }>;
  };
}

export interface CommunityWatchfaceImport {
  face: CommunityWatchface;
  archive: CorosWatchfaceArchive;
}

export interface CommunityWatchfaceDownloadProgress {
  slug: string;
  stage: "downloading" | "verifying" | "opening";
  receivedBytes: number;
  totalBytes?: number;
}

export interface CommunityWatchfaceOpenRequest {
  slug: string;
  model?: string;
}

export interface CorosWatchfacePublishInput {
  archiveId: string;
  name: string;
  firmwareType: string;
  backgroundImageId: number;
  language?: string;
}

/** Existing custom face metadata used to request a fresh COROS share link. */
export interface CorosWatchfaceExistingShareInput {
  templateId: string;
  sourceTemplateId: string;
  name: string;
  firmwareType: string;
  backgroundImageId: number;
}

/** A browser-rendered 800×800 face background, kept within a selected template. */
export interface CorosWatchfaceCreatorInput {
  sourceArchiveId: string;
  backgroundDataUrl: string;
  /**
   * The design shows the template's background untouched: keep each layout's
   * own background.png byte for byte instead of `backgroundDataUrl` scaled to
   * its size. Memory-in-pixel backgrounds stay on the screen's levels, so the
   * compiler passes them through as COROS wrote them. Never set it for a face
   * whose picture is a COROS-app photo (custom/custom_bg.png): its
   * background.png files are blank and the watch build reads only those.
   */
  keepTemplateBackground?: boolean;
  /** Fully composed face preview written to the archive's root preview PNG. */
  previewDataUrl?: string;
  /** Target firmware used to validate that required device resolutions exist. */
  firmwareType?: string;
  /** Connected watch model, used when firmware identifiers change over time. */
  watchModel?: WatchModelId;
  /**
   * Convert a starter that has no 800px master (only its watch's own layout,
   * like a COROS-app DIY face) onto `firmwareType`'s watch by scaling the
   * finished build from that native layout, as recovered official faces do.
   * Only honored when the destination is a different watch than the starter's.
   */
  convertNativeLayout?: boolean;
  /** Exact `o_wf_ver` to write. Omit to preserve/auto-raise the template value. */
  watchFaceVersion?: number;
  /**
   * Experimental export-only `o_template_id` override in info.json. Decimal
   * text is used because official COROS template IDs can exceed
   * Number.MAX_SAFE_INTEGER.
   */
  templateIdOverride?: string;
  /**
   * Experimental export-only `[watchface_id]` override written to every
   * `config.txt` / `AODconfig.txt`. Accepts decimal or `0x` hex (32-bit).
   */
  watchfaceIdOverride?: string;
  /** Experimental export-only `m_name` override for template-identity tests. */
  templateNameOverride?: string;
  /**
   * Deletes every `[key]=` line whose value is blank from each `config.txt` /
   * `AODconfig.txt`. Firmware treats a declared key as feature-present even
   * when empty (an empty `control_*` group still adds a blank entry to the
   * on-watch selector), so absent lines are the only reliable "off".
   */
  stripBlankConfigKeys?: boolean;
  /**
   * Renderer-generated PNG sprites (bitmap-font digits, tinted icons and
   * weekday labels) that replace template assets of identical size.
   */
  assetReplacements?: CorosWatchfaceAssetReplacement[];
  /**
   * Layout experiments: rewrites the values of keys that already exist in a
   * template config file (element positions, rects, colors). Keys absent from
   * the original file are rejected rather than appended.
   */
  configOverrides?: CorosWatchfaceConfigOverride[];
  /**
   * Full-file replacements for existing `config.txt` / `AODconfig.txt` entries.
   * Applied as the new base text before structured `configOverrides`.
   */
  configTextReplacements?: CorosWatchfaceConfigTextFile[];
  /**
   * Raises info.json's `o_wf_ver` to at least this value. The phone-app
   * compiler only bakes weather/temperature elements into the on-watch binary
   * when the template declares a high-enough watchface version (official
   * weather-bearing faces ship `o_wf_ver:4`); a stock DIY face at version 0
   * renders those elements in the preview but drops them on the watch.
   */
  minWatchFaceVersion?: number;
}

export interface CorosWatchfaceConfigOverride {
  /** A config file entry of the archive, e.g. "watchface_800x800/config.txt". */
  path: string;
  values: Record<string, string>;
}

/** Raw UTF-8 body for an existing template config file path. */
export interface CorosWatchfaceConfigTextFile {
  /** Archive entry such as "watchface_416x416/AODconfig.txt". */
  path: string;
  text: string;
}

export interface CorosWatchfaceAssetReplacement {
  /** Zip entry path inside the selected template archive or a studio sprite path. */
  path: string;
  dataUrl: string;
  /** Adds a new isolated sprite instead of replacing a template entry. */
  create?: boolean;
  /** Allows a supported state-sprite replacement to change template PNG dimensions. */
  allowDimensionOverride?: boolean;
  /**
   * Studio-only, never read by the service: layer opacity, effects or strokes are baked into this
   * sprite, so the always-on cleanup keeps its plain cutoff instead of rescuing it as soft artwork.
   */
  aodKeepCutoff?: boolean;
}

/** One PNG inside a template archive, addressed by its zip entry path. */
export interface CorosWatchfaceSpriteFile {
  path: string;
  width: number;
  height: number;
}

/**
 * A numbered sprite folder inside a resolution directory. `month` folders
 * contain one label image per month; `state` folders are firmware-swapped icon
 * sets such as battery and weather, never bitmap fonts.
 */
export interface CorosWatchfaceSpriteFolder {
  /** Folder path relative to the resolution directory, e.g. "01" or "a/01". */
  folder: string;
  kind: "digits" | "week" | "month" | "state";
  /** True when the folder belongs to the always-on-display asset tree. */
  aod: boolean;
  files: CorosWatchfaceSpriteFile[];
}

export interface CorosWatchfaceResolutionDetails {
  /** Preserve the template slot's identity while deriving styled/moved details. */
  arcCutRole?: "dateSlash" | "overlay";
  /** e.g. "watchface_800x800" */
  directory: string;
  width: number;
  height: number;
  /** Raw `[key]=value` pairs from config.txt. */
  config: Record<string, string>;
  /** Raw `[key]=value` pairs from AODconfig.txt, when present. */
  aodConfig: Record<string, string>;
  spriteFolders: CorosWatchfaceSpriteFolder[];
  icons: CorosWatchfaceSpriteFile[];
}

/** Everything the renderer needs to restyle a selected template archive. */
export interface CorosWatchfaceTemplateDetails {
  archiveId: string;
  resolutions: CorosWatchfaceResolutionDetails[];
}

/** A template PNG exported to the renderer for tinting or preview. */
/** The outcome of downloading an official theme's package resource. */
export interface CorosWatchfaceThemeDownload {
  fileName: string;
  sizeBytes: number;
  /** True when the package validated as a DIY starter template archive. */
  usableAsTemplate: boolean;
  /** Set when usable: the registered archive, ready for the creator. */
  archive?: CorosWatchfaceArchive;
  /** Top-level entries when the package is a ZIP but not a starter template. */
  entries?: string[];
  /** Local copy retained so it can be inspected or shared. */
  savedPath?: string;
  message: string;
}

/** One deduplicated bitmap set from the official COROS face catalog. */
export interface CorosOfficialAsset {
  /** Content hash shared by identical sets across faces and resolutions. */
  id: string;
  category: string;
  /** Present for digit fonts: what the source face used the font for. */
  role?: string;
  width: number;
  height: number;
  frames: number;
  configKeys: string[];
  /** Purpose tags derived from the config keys (day/night, hours/minutes…). */
  tags: { id: string; label: string }[];
  /** Up to three source face names plus the total count. */
  faces: string[];
  faceCount: number;
  /** Sprite-strip preview of every frame. */
  strip: { width: number; height: number; dataUrl: string };
}

export interface CorosOfficialAssetLibraryStatus {
  firmwareType: string;
  state: "idle" | "building" | "ready" | "error";
  facesDone: number;
  facesTotal: number;
  assetCount: number;
  message?: string;
}

export interface CorosOfficialAssetQuery {
  firmwareType: string;
  category?: string;
  role?: string;
  /** Free text matched against face names, config keys and WxH. */
  query?: string;
  /** Restrict to single images or multi-frame sets. */
  frames?: "single" | "multi";
  /** Exact frame count, e.g. 10 for digit fonts, 7 for weekday labels, 12 for months. */
  frameCount?: number;
  /** Only sets a source face bound to this config key, e.g. weather_dark_icon_dir for night icons. */
  configKey?: string;
  /** Only sets carrying this purpose tag id (see officialAssetTags), e.g. "night". */
  tag?: string;
  page?: number;
  pageSize?: number;
}

export interface CorosOfficialAssetPage {
  status: CorosOfficialAssetLibraryStatus;
  categories: { id: string; label: string; count: number }[];
  roles: { id: string; label: string; count: number }[];
  /** Purpose tags present in the current category, for the sidebar. */
  tags: { id: string; label: string; count: number }[];
  total: number;
  page: number;
  pageSize: number;
  assets: CorosOfficialAsset[];
}

/** Every frame of one set as PNG data URLs, in stored order. */
export interface CorosOfficialAssetFrames {
  id: string;
  category: string;
  label: string;
  width: number;
  height: number;
  frames: string[];
}

export interface CorosWatchfaceThemeDownloadInput {
  packageUrl: string;
  /** Recover compiled official packages as local editable starter archives. */
  openInEditor?: boolean;
  /** Catalog identity, kept as text to avoid precision loss. */
  templateId?: string;
  /** Display name used for the downloaded archive, usually the theme name. */
  name?: string;
  /** Firmware family used to query the catalog that returned this template. */
  firmwareType?: string;
}

export interface CorosWatchfaceTemplateAsset extends CorosWatchfaceSpriteFile {
  dataUrl: string;
}

export interface CorosWatchfaceTemplateAssetOptions {
  /** Leave out paths the archive lacks instead of rejecting the request. */
  skipMissing?: boolean;
}

export interface CorosWatchfaceArtwork {
  dataUrl: string;
  width: number;
  height: number;
}

/**
 * An edit applied to one PNG-valued config entry. The map key is scoped to
 * either config.txt or AODconfig.txt so two entries may share a source bitmap
 * without sharing visibility or replacement state.
 */
export interface CorosWatchfaceConfigAssetOverride {
  /** Absent means the template config entry remains enabled. */
  enabled?: boolean;
  /** Battery/native canvas scale, or artwork zoom inside a fixed direct-asset canvas. */
  scale?: number;
  /** Allow supported selectable-control icons to use the imported PNG dimensions. */
  nativeSize?: boolean;
  /**
   * Fixed battery only: `scale` multiplies the artwork's own size. Absent on
   * projects whose scale was set against the template frame.
   */
  ownSize?: boolean;
  /**
   * Fixed battery only: clockwise quarter turns (0, 90, 180 or 270 degrees)
   * baked into every state PNG. The firmware has no rotation of its own; the
   * frame keeps its top-left `battery_icon_pos`, like scaling.
   */
  rotation?: number;
  /** One source PNG is resized independently for every device resolution. */
  replacement?: CorosWatchfaceArtwork;
  /** Per-state PNGs for a stateful sprite folder such as the battery indicator. */
  stateReplacements?: Record<string, CorosWatchfaceArtwork>;
}

/**
 * A user-supplied PNG font atlas. Glyphs are laid out left-to-right,
 * top-to-bottom in equally sized cells; `glyphs` maps those cells to text.
 */
export interface CorosWatchfaceRasterFont {
  /** Shared visible height and baseline, as fractions of the PNG cell height. */
  glyphLayout?: { height: number; baseline: number };
  /** Friendly name shown in the font selector and saved with the project. */
  label: string;
  /** PNG data URL for the full glyph atlas. */
  dataUrl: string;
  /** One character per atlas cell, in reading order. */
  glyphs: string;
  /** Number of equally sized cells across the atlas. */
  columns: number;
  /** Optional pre-rasterized labels such as MON, TUE, and WED. */
  labels?: Record<string, string>;
  /**
   * Optional independent PNGs keyed by their exact glyph or label (for
   * example `"7"`, `"MON"`, or `"PM"`). These take priority over the atlas,
   * so a font does not have to reuse a uniformly gridded source image.
   */
  sprites?: Record<string, string>;
  /** Native pixel dimensions for independently imported glyph/label PNGs. */
  spriteSizes?: Record<string, { width: number; height: number }>;
  /** Native pixel dimensions of the uploaded atlas image. */
  atlasSize?: { width: number; height: number };
  /** When true, use the design's selected digit colour for the atlas alpha. */
  tint: boolean;
}

/** A PNG decoded from a sprite folder by the main process. */
export interface CorosWatchfaceRasterFontSprite {
  name: string;
  relativePath: string;
  dataUrl: string;
  sizeBytes: number;
}

/** A user-selected folder of PNG digit and optional weekday sprites. */
export interface CorosWatchfaceRasterFontFolder {
  label: string;
  sprites: CorosWatchfaceRasterFontSprite[];
}

export interface CorosWatchfaceSpriteCrop {
  /** Normalized source coordinates in the inclusive 0..1 image space. */
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface CorosWatchfaceTransformOrigin {
  /** Normalized horizontal pivot, where 0.5 is the visual center. */
  x: number;
  /** Normalized vertical pivot, where 0.5 is the visual center. */
  y: number;
}

export interface CorosWatchfaceShadowEffect {
  id: string;
  kind: "outer-shadow" | "inner-shadow";
  enabled: boolean;
  color: string;
  /** Normalized 0..1 alpha multiplied with the shadow color. */
  opacity: number;
  /** Blur radius in 800px master watch-face pixels. */
  blur: number;
  /** Positive values expand the mask; negative values contract it. */
  spread: number;
  /** Offset distance in 800px master watch-face pixels. */
  distance: number;
  /** Clockwise degrees from the positive X axis. */
  angle: number;
}

export interface CorosWatchfaceEffectStyle {
  id: string;
  name: string;
  effects: CorosWatchfaceShadowEffect[];
}

export type CorosWatchfaceEffectBinding =
  | { kind: "local"; effects: CorosWatchfaceShadowEffect[] }
  | { kind: "style"; styleId: string };

export type CorosWatchfaceStrokePaint =
  | {
      kind: "solid";
      color: string;
    }
  | {
      kind: "linear-gradient";
      from: string;
      to: string;
      /** Clockwise degrees from the positive X axis. */
      angle: number;
    };

export interface CorosWatchfaceStroke {
  id: string;
  enabled: boolean;
  paint: CorosWatchfaceStrokePaint;
  /** Normalized 0..1 alpha applied to the stroke paint. */
  opacity: number;
  position: "inside" | "center" | "outside";
  /** Width in the Studio's 800px master watch-face space. */
  weight: number;
}

export interface CorosWatchfaceEditorGroup {
  id: string;
  name: string;
  /** Flat editor-layer ids. Groups are flattened during watch export. */
  layerIds: string[];
}

export interface CorosWatchfaceEditorGuide {
  id: string;
  axis: "x" | "y";
  /** Position in the editor's largest preview-resolution coordinate space. */
  position: number;
}

export interface CorosWatchfaceDesignSprite {
  id: string;
  /** User-facing layer name. Absent keeps the legacy “Imported sprite” label. */
  name?: string;
  dataUrl: string;
  sourceWidth: number;
  sourceHeight: number;
  width: number;
  height: number;
  x: number;
  y: number;
  scale: number;
  rotation: number;
  /** Absent means fully opaque for legacy projects. */
  opacity?: number;
  flipX?: boolean;
  flipY?: boolean;
  /** Skew angles are clamped to -80..80 degrees by the editor. */
  skewX?: number;
  skewY?: number;
  /** Imported images preserve proportions unless explicitly unlocked. */
  aspectLocked?: boolean;
  /** Normalized source crop. Absent means the complete source image. */
  crop?: CorosWatchfaceSpriteCrop;
  /** Normalized pivot for rotation and skew. */
  origin?: CorosWatchfaceTransformOrigin;
  /** Absent means visible for projects saved before layer toggles. */
  visible?: boolean;
  /** Optional monochrome tint while preserving the imported image alpha. */
  tintColor?: string | null;
}

/** A two-stop linear gradient fill, angle in degrees clockwise from +x. */
export interface CorosWatchfaceGradientFill {
  from: string;
  to: string;
  angle: number;
}

/** Base fields shared by every freeform background shape (in 800px space). */
interface CorosWatchfaceBackgroundElementBase {
  id: string;
  x: number;
  y: number;
  rotation: number;
  /** Absent means visible for projects saved before group visibility controls. */
  visible?: boolean;
  /** Absent means fully opaque for legacy projects. */
  opacity?: number;
}

export interface CorosWatchfaceBackgroundRect extends CorosWatchfaceBackgroundElementBase {
  kind: "rect";
  width: number;
  height: number;
  /** When true, editing width or height preserves the shape's proportions. */
  aspectLocked?: boolean;
  cornerRadius: number;
  fill: string;
  gradient?: CorosWatchfaceGradientFill;
  strokeColor?: string;
  strokeWidth?: number;
}

export interface CorosWatchfaceBackgroundEllipse extends CorosWatchfaceBackgroundElementBase {
  kind: "ellipse";
  width: number;
  height: number;
  /** When true, editing width or height preserves the shape's proportions. */
  aspectLocked?: boolean;
  fill: string;
  gradient?: CorosWatchfaceGradientFill;
  strokeColor?: string;
  strokeWidth?: number;
}

export interface CorosWatchfaceBackgroundLine extends CorosWatchfaceBackgroundElementBase {
  kind: "line";
  /** End point relative to (x, y). */
  dx: number;
  dy: number;
  color: string;
  strokeWidth: number;
}

export interface CorosWatchfaceBackgroundText extends CorosWatchfaceBackgroundElementBase {
  kind: "text";
  text: string;
  fontFamily: string;
  fontSize: number;
  color: string;
  weight: number;
  fontStyle?: "normal" | "italic";
  align: "left" | "center" | "right";
}

export type CorosWatchfaceBackgroundElement =
  | CorosWatchfaceBackgroundRect
  | CorosWatchfaceBackgroundEllipse
  | CorosWatchfaceBackgroundLine
  | CorosWatchfaceBackgroundText;

/** Firmware-drawn calorie goal progress. */
export interface CorosWatchfaceKcalProgressStyle {
  /** Resolution whose pixel coordinate system the stored geometry uses. */
  referenceWidth?: number;
  referenceHeight?: number;
  arcEnabled: boolean;
  rectEnabled: boolean;
  arcColor: string;
  rectColor: string;
  /** Editor-only sample used by the live preview; the watch supplies the real percentage. */
  previewPercent: number;
  arc: {
    centerX: number;
    centerY: number;
    radiusX: number;
    radiusY: number;
    startAngle: number;
    endAngle: number;
    strokeWidth: number;
    /** COROS flag: draw the uncompleted portion instead of the completed portion. */
    background: boolean;
  };
  rect: {
    x0: number;
    y0: number;
    x1: number;
    y1: number;
    direction: "left" | "right" | "top" | "bottom";
  };
}

/** Firmware-drawn exercise-goal progress arc/bar. */
export interface CorosWatchfaceExerciseProgressStyle {
  /** Resolution whose pixel coordinate system the stored geometry uses. */
  referenceWidth?: number;
  referenceHeight?: number;
  /** Keeps the legacy serialized name for the rectangular progress bar. */
  enabled: boolean;
  arcEnabled: boolean;
  color: string;
  /** Editor-only sample used by the live preview; the watch supplies the real percentage. */
  previewPercent: number;
  arc: {
    centerX: number;
    centerY: number;
    radiusX: number;
    radiusY: number;
    startAngle: number;
    endAngle: number;
    strokeWidth: number;
    /** COROS flag: draw the uncompleted portion instead of the completed portion. */
    background: boolean;
  };
  rect: {
    x0: number;
    y0: number;
    x1: number;
    y1: number;
    direction: "left" | "right" | "top" | "bottom";
  };
}

/** Studio-owned fixed-Exercise separator baked into the background artwork. */
export interface CorosWatchfaceExerciseSeparatorStyle {
  enabled: boolean;
  /** Base center in the active mode's authoring resolution. */
  x: number;
  y: number;
  /** Authored glyph/PNG height before applying scale. */
  size: number;
  scale: number;
  color: string;
  /** The generated glyph's weight and style; absent draws it bold (700). */
  fontWeight?: number;
  fontStyle?: "normal" | "italic";
  /** Optional independent PNG; absent renders a generated colon glyph. */
  artwork?: CorosWatchfaceArtwork | null;
}

/** Authored native 4.9.9 data layer, in master-preview pixels. */
export type CorosWatchfaceNativeAssetRole = "digits" | "icon" | "states" | "unit" | "symbols" | "progress" | "decimal" | "background" | "mask" | "noDataMask" | "separator";
export type CorosWatchfaceNativePart = "value" | Exclude<CorosWatchfaceNativeAssetRole, "digits"> | "plot";
export interface CorosWatchfaceNativePartStyle {
  enabled?: boolean;
  /** Offset from the layer origin, before its scale. */
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  color?: string;
  fontFamily?: string;
  /** Override the layer's weight, style and spacing for this component's text. */
  fontWeight?: number;
  fontStyle?: "normal" | "italic";
  letterSpacing?: number;
  /** Preserve a recovered glyph's width independently of its value rectangle. */
  digitWidth?: number;
  align?: "left" | "center" | "right";
}

export interface CorosWatchfaceNativeDataStyle {
  enabled: boolean;
  x: number;
  y: number;
  scale: number;
  color: string;
  fontFamily?: string;
  fontWeight?: number;
  fontStyle?: "normal" | "italic";
  /** Space between the characters inside one sprite, in em; digits are spaced by digitWidth. */
  letterSpacing?: number;
  /** Chart data-field prefix; not a verified selector for the watch's plotted history. */
  chartSource?: string;
  /**
   * Chart only: template readouts taken off their page ("Make fixed" moved
   * them to an always-shown field). Export deletes their config keys.
   */
  removedReadouts?: string[];
  /**
   * Chart only: the face's other readouts, by chart source, each where it sits
   * on the face. The layer edits one readout at a time (chartSource) and swaps
   * another in when it is picked; the graph parts stay with the layer.
   */
  readouts?: Record<string, CorosWatchfaceNativeDataStyle>;
  /** State-table size when recovered artwork defines fewer frames than the catalog default. */
  stateCount?: number;
  chartWidth?: number;
  chartHeight?: number;
  previewValue?: string;
  parts?: Partial<Record<CorosWatchfaceNativePart, CorosWatchfaceNativePartStyle>>;
  /** Optional text for individual generated sprites. PNG overrides take precedence. */
  assetTexts?: Partial<Record<CorosWatchfaceNativeAssetRole, Record<string, string>>>;
  assets?: Partial<Record<CorosWatchfaceNativeAssetRole, Record<string, string>>>;
  /** Glyph images (template digits, signs, units) a chosen font draws instead; the template font restores them. */
  fontReplacedAssets?: Partial<Record<CorosWatchfaceNativeAssetRole, Record<string, string>>>;
  chartStyle?: {
    lineWidth?: number;
    upperColor?: string;
    lowerColor?: string;
    selectedBarColor?: string;
    unselectedBarColor?: string;
    barWidth?: number;
    barGap?: number;
    /** Ignored: the watch picks bars or a line by chart group, and the preview follows it. Older projects still carry it. */
    previewType?: "curve" | "bars";
  };
}

/** One glyph of a {@link CorosWatchfaceFontSnapshot}, in pixels at its `size`. */
export interface CorosWatchfaceFontSnapshotGlyph {
  /** Cursor advance, as canvas `measureText().width` reports it. */
  advance: number;
  /** Ink extents around the pen position on the alphabetic baseline. */
  left: number;
  right: number;
  ascent: number;
  descent: number;
  /** The glyph's image rectangle inside the snapshot atlas. */
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Rendered glyph images plus canvas metrics for one desktop font face. A
 * project carries these so it renders and exports the same way on a computer
 * that does not have the font installed. Only the glyph pictures travel, never
 * the font file itself.
 */
export interface CorosWatchfaceFontSnapshot {
  family: string;
  weight: number;
  style: "normal" | "italic";
  /** Font size, in pixels, the glyphs were rendered at. */
  size: number;
  /** Transparent space around each glyph's ink inside its atlas rectangle. */
  padding: number;
  /** Font-wide ascent and descent, in pixels at `size`. */
  fontAscent: number;
  fontDescent: number;
  /** Distance from each canvas text baseline down to the alphabetic one. */
  baselines: Record<string, number>;
  /** Pair adjustments in pixels at `size`, keyed by both characters ("AV"). */
  kerning?: Record<string, number>;
  /** White-on-transparent PNG atlas holding every glyph image. */
  dataUrl: string;
  glyphs: Record<string, CorosWatchfaceFontSnapshotGlyph>;
}

export interface CorosWatchfaceAnimation {
  enabled: boolean;
  x: number;
  y: number;
  /** Frame size in preview-resolution pixels; every frame has it. */
  width: number;
  height: number;
  /** PNG data URLs in playback order, all one size. */
  frames: string[];
  /** Milliseconds each frame stays up, one per frame (1–65535). */
  delays: number[];
}

export interface CorosWatchfaceDesignState {
  version: 1;
  /**
   * Glyph snapshots of the desktop fonts this design names, written when the
   * project is saved or exported. The editor keeps these outside its live
   * design state; see `watchfaceFontSnapshots.ts`.
   */
  fontSnapshots?: CorosWatchfaceFontSnapshot[];
  /**
   * Independent visual state for alternate firmware display modes. Current
   * display fields remain at the top level for backwards compatibility.
   */
  modeDesigns?: {
    aod?: CorosWatchfaceModeDesignState;
  };
  /** Exact archive `o_wf_ver`; absent keeps automatic compatibility behavior. */
  archiveWatchFaceVersion?: number;
  /** Deletes blank `[key]=` config lines from built archives (see creator input). */
  stripBlankConfigKeys?: boolean;
  /**
   * Watch languages that get the custom weekday labels, chosen in the Export
   * panel: "all", "english", or extra language prefixes. Absent uses the
   * legacy weekday style fields, then the user's remembered preference.
   */
  watchLanguages?: "all" | "english" | string[];
  /**
   * Studio raw-text edits for template `config.txt` / `AODconfig.txt` paths.
   * Keys are archive-relative paths; values are full UTF-8 file bodies.
   */
  configTextEdits?: Record<string, string>;
  /**
   * MIP theme row (0–13) the face starts with: firmware recolors the face's
   * reds with it (`watchface_default_theme_color`). Absent keeps the template's.
   */
  watchThemeColor?: number;
  /** Solid base colour painted behind artwork and freeform background elements. */
  backgroundColor?: string;
  accentColor: string;
  artwork: CorosWatchfaceArtwork | null;
  /** Whether the source artwork is painted into the composed background. */
  artworkVisible?: boolean;
  zoom: number;
  fontFamily: string;
  /** Optional portable PNG glyph atlas, used when no local font is selected. */
  rasterFont?: CorosWatchfaceRasterFont;
  /** Typography settings for rasterized digit and date sprites. */
  fontWeight?: number;
  fontStyle?: "normal" | "italic";
  /** Character spacing as a fraction of the font size (for example 0.04). */
  letterSpacing?: number;
  digitColor: string;
  tintLabels: boolean;
  tintIcons: boolean;
  previewComplication: string;
  nativeData?: Record<string, CorosWatchfaceNativeDataStyle>;
  /**
   * Chart pages the design keeps on the watch with nothing visible ("hidden")
   * or takes off ("removed"), by NATIVE_CHART_PAGES id. Covers pages a
   * template declares without a Studio chart layer (templateChartPages.ts).
   */
  chartPageModes?: Partial<Record<string, "hidden" | "removed">>;
  /** Pages the chart's own Delete set to "removed"; Put back on the chart restores only these. */
  chartPagesRemovedWithChart?: string[];
  metricChanges: Record<string, boolean>;
  metricStyles: Record<string, { solidAlpha?: boolean; align?: "left" | "center" | "right"; color?: string; scale: number; fontSize?: number; rotation?: number; fontFamily?: string; fontWeight?: number; fontStyle?: "normal" | "italic"; letterSpacing?: number; rasterFont?: CorosWatchfaceRasterFont }>;
  /** Optional native calorie goal arc/bar configuration. */
  kcalProgress?: CorosWatchfaceKcalProgressStyle;
  /** Optional native exercise-goal bar configuration. */
  exerciseProgress?: CorosWatchfaceExerciseProgressStyle;
  /** Independent fixed-Exercise colon flattened into Current/AOD artwork. */
  exerciseSeparator?: CorosWatchfaceExerciseSeparatorStyle;
  /** Shared digit style for every value shown in the selectable control slot. */
  selectableMetricStyle?: {
    /** Export solid glyph pixels after all resizing and effects. */
    solidAlpha?: boolean;
    align?: "left" | "center" | "right";
    color?: string;
    scale: number;
    /** Clockwise rotation applied inside each firmware sprite canvas. */
    rotation?: number;
    fontFamily?: string;
    fontWeight?: number;
    fontStyle?: "normal" | "italic";
    letterSpacing?: number;
    rasterFont?: CorosWatchfaceRasterFont;
    /** Preserve each selectable digit's natural width and expand value rectangles. */
    nativeSize?: boolean;
  };
  /**
   * Per-component selectable-control state. Missing entries inherit whether
   * the imported template already declares that component.
   */
  controlComplicationEnabled?: Record<string, boolean>;
  /** Selects one mutually exclusive native barometer parser branch. */
  controlBarometerMode?: "static" | "directional";
  /** False removes the Battery choice from the firmware-selectable control slot. */
  controlBatteryEnabled?: boolean;
  /** False removes the Sunrise choice from the firmware-selectable control slot. */
  controlSunriseEnabled?: boolean;
  /** False removes the Sunset choice from the firmware-selectable control slot. */
  controlSunsetEnabled?: boolean;
  /** False removes the Floors choice from the firmware-selectable control slot. */
  controlFloorEnabled?: boolean;
  /** False removes the Temperature choice from the firmware-selectable control slot. */
  controlTemperatureEnabled?: boolean;
  /** Per selectable-control icon offsets, independent from the slot origin/value. */
  controlIconOffsets?: Record<string, { dx: number; dy: number }>;
  /** Converts firmware auto-aligned HH:MM into four independently positioned digits. */
  separateAutoTime?: boolean;
  /**
   * Adds seconds digits to a template that declares none, reusing its minute
   * digit sprites. Ignored when the template already ships seconds.
   */
  addSeconds?: boolean;
  /**
   * Add weekday/month/day to a template that lays out none of its own. Month
   * and day reuse a template digit folder; weekday is rendered from a font.
   * Ignored for parts the template already ships.
   */
  addWeekday?: boolean;
  addDateMonth?: boolean;
  addDateDay?: boolean;
  timeStyles: Record<string, { solidAlpha?: boolean; color?: string; scale: number; fontSize?: number; rotation?: number; fontFamily?: string; fontWeight?: number; fontStyle?: "normal" | "italic"; letterSpacing?: number; rasterFont?: CorosWatchfaceRasterFont }>;
  /** Weekday/month/day sizing; absent in projects saved before resizing. */
  dateStyles?: Record<
    string,
    {
      /** Export solid glyph pixels after all resizing and effects. */
      solidAlpha?: boolean;
      scale: number;
      /** Desktop fonts: font size in master pixels, drawn inside width/height. */
      fontSize?: number;
      /** Desktop-font words: TUE/OCT (default), Tue/Oct or Tuesday/October. */
      labelStyle?: "upper" | "title" | "full";
      /** Desktop-font words: translate them for the watch languages picked in Send. */
      translateLabels?: boolean;
      /** Clockwise rotation applied inside each firmware sprite canvas. */
      rotation?: number;
      /** Exact exported PNG dimensions when set. */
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
      /** Absent preserves the template's horizontal alignment. */
      align?: "left" | "center" | "right";
      fontFamily?: string;
      color?: string;
      fontWeight?: number;
      fontStyle?: "normal" | "italic";
      letterSpacing?: number;
      rasterFont?: CorosWatchfaceRasterFont;
      /** Legacy weekday/date-day natural-width mode. */
      nativeSize?: boolean;
    }
  >;
  staticSeparators: Record<
    "colon" | "dateSlash",
    {
      enabled: boolean;
      x: number;
      y: number;
      size: number;
      color: string;
      fontFamily?: string;
      /** Absent draws the glyph bold (700). */
      fontWeight?: number;
      fontStyle?: "normal" | "italic";
    }
  >;
  /** AM/PM indicator styling; absent in projects saved before the feature. */
  ampmIndicator?: {
    enabled: boolean;
    x: number;
    y: number;
    scale: number;
    /** Optional tint; absent preserves the template sprite color. */
    color?: string;
    fontFamily?: string;
    fontWeight?: number;
    fontStyle?: "normal" | "italic";
    letterSpacing?: number;
    rasterFont?: CorosWatchfaceRasterFont;
  };
  /**
   * Native sprite animation the watch plays on its own (header 0x312): ordered
   * PNG frames drawn over the background, before time and data. Coordinates and
   * frame sizes are in the preview resolution. Absent leaves the template's
   * `cl_animation_*` keys untouched; the always-on layout never animates.
   */
  animation?: CorosWatchfaceAnimation;
  /** Dynamic 41-state weather icon; absent in older projects. */
  weatherIndicator?: {
    enabled: boolean;
    x: number;
    y: number;
    scale: number;
    /** Optional tint applied to all weather states. */
    color?: string;
    /** Native current temperature above the weather icon; defaults to enabled. */
    temperatureEnabled?: boolean;
    /** Optional numbered PNG overrides; missing states retain bundled SIMPLE assets. */
    assets?: Partial<Record<"day" | "night" | "digits" | "symbols" | "units", Record<string, string>>>;
  };
  layoutOffsets: Record<string, { dx: number; dy: number }>;
  /**
   * Editor layer ids whose positions should change together. The ids are kept
   * at editor level so firmware-backed layers and freeform artwork can share a
   * link group without changing the exported watch-face format.
   */
  linkedLayerGroups?: string[][];
  /** Persistent flat groups used by the modern editor. */
  editorGroups?: CorosWatchfaceEditorGroup[];
  /** Project-specific ruler guides in preview coordinates. */
  editorGuides?: CorosWatchfaceEditorGuide[];
  /**
   * Editor layer ids whose positions are protected from drag, nudge, and
   * inspector position edits. This is an editor-only setting and does not
   * alter the exported watch-face format.
   */
  lockedLayerIds?: string[];
  /**
   * Firmware-backed editor layers the user deleted. They are turned off and
   * left out of the Layers list until re-added from the Add menu. Editor-only.
   */
  removedLayerIds?: string[];
  /** Reusable, live-linked visual-effect styles. */
  effectStyles?: CorosWatchfaceEffectStyle[];
  /** Effects keyed by editor layer id, or by `aod:<id>` for always-on assets. */
  layerEffects?: Record<string, CorosWatchfaceEffectBinding>;
  /** Ordered front-to-back stroke stacks keyed by editor layer id. */
  layerStrokes?: Record<string, CorosWatchfaceStroke[]>;
  /** Visibility overrides for firmware-backed editor layers. */
  layerVisibility?: Record<string, boolean>;
  /** Normalized 0..1 opacity keyed by editor layer id. */
  layerOpacities?: Record<string, number>;
  /** Per-layer colors for firmware components without specialized styles. */
  layerColors?: Record<string, string>;
  /** Per-config PNG visibility and isolated replacement choices. */
  configAssetOverrides?: Record<string, CorosWatchfaceConfigAssetOverride>;
  designSprites: CorosWatchfaceDesignSprite[];
  /**
   * Imported-image and freeform-element ids in bottom-to-top paint order.
   * Absent preserves the legacy order: shapes first, imported images above.
   */
  artworkLayerOrder?: string[];
  /**
   * Freeform vector shapes baked into the background PNG (800px space).
   * Absent in projects saved before the background design canvas.
   */
  backgroundElements?: CorosWatchfaceBackgroundElement[];
}

/**
 * Visual/editor state that can diverge between Current and Always-on without
 * duplicating archive-wide settings or raw config text.
 */
export type CorosWatchfaceModeDesignState = Partial<
  Pick<
    CorosWatchfaceDesignState,
    | "backgroundColor"
    | "accentColor"
    | "artwork"
    | "artworkVisible"
    | "zoom"
    | "fontFamily"
    | "rasterFont"
    | "fontWeight"
    | "fontStyle"
    | "letterSpacing"
    | "digitColor"
    | "tintLabels"
    | "tintIcons"
    | "previewComplication"
    | "metricChanges"
    | "metricStyles"
    | "kcalProgress"
    | "exerciseProgress"
    | "exerciseSeparator"
    | "selectableMetricStyle"
    | "controlComplicationEnabled"
    | "controlBarometerMode"
    | "controlIconOffsets"
    | "separateAutoTime"
    | "addSeconds"
    | "addWeekday"
    | "addDateMonth"
    | "addDateDay"
    | "timeStyles"
    | "dateStyles"
    | "staticSeparators"
    | "ampmIndicator"
    | "weatherIndicator"
    | "nativeData"
    | "layoutOffsets"
    | "linkedLayerGroups"
    | "editorGroups"
    | "editorGuides"
    | "lockedLayerIds"
    | "removedLayerIds"
    | "effectStyles"
    | "layerEffects"
    | "layerStrokes"
    | "layerVisibility"
    | "layerOpacities"
    | "layerColors"
    | "configAssetOverrides"
    | "designSprites"
    | "artworkLayerOrder"
    | "backgroundElements"
  >
> & {
  /** Whether Studio must emit a flattened background for this mode. */
  backgroundEdited?: boolean;
};

export interface CorosWatchfaceProjectSummary {
  projectId: string;
  name: string;
  updatedAt: string;
  /** Decimal text: official template IDs exceed Number.MAX_SAFE_INTEGER. */
  sourceTemplateId: string;
  /** Firmware family the project's starter template was selected for. */
  firmwareType?: string;
  /** Cached dashboard thumbnail, generated when the project was last saved. */
  previewDataUrl?: string;
  /** When the stored thumbnail was written; set when previews are not inlined. */
  previewUpdatedAt?: string;
}

export interface CorosWatchfaceProjectListOptions {
  /** Inline every stored thumbnail as a data URL (default true). */
  includePreviews?: boolean;
}

export interface CorosWatchfaceProjectSaveInput {
  projectId?: string;
  name: string;
  sourceArchiveId: string;
  firmwareType?: string;
  design: CorosWatchfaceDesignState;
  /** Small rendered preview used by the projects dashboard. */
  previewDataUrl?: string;
}

export interface CorosWatchfaceEditableProject {
  name: string;
  design: CorosWatchfaceDesignState;
  /**
   * The starter is a finished face no one has edited in Studio yet (C-LINK on a
   * phone exports these): open it as Studio opens any face, reading its own
   * background, separators and data sprites, rather than starting from `design`.
   */
  openAsTemplate?: boolean;
}

export interface CorosWatchfaceProjectExportInput
  extends CorosWatchfaceEditableProject {
  sourceArchiveId: string;
  firmwareType?: string;
  /** Current rendered face used by websites as the package thumbnail. */
  previewDataUrl: string;
  /** The face's native animation as the website plays it over `previewDataUrl`. */
  previewAnimation?: CorosWatchfacePreviewAnimation;
}

/**
 * A native sprite animation (header 0x312) laid out for the website, which plays it the
 * way Studio's preview does: `under`, then the current frame, then `over`. Frames are the
 * ones the target watch plays (on memory-in-pixel watches, its colors and the frames that
 * fit 64 KB). Written to the project manifest as `previewAnimation`; CorosLink-web reads
 * it when it publishes the face.
 */
export interface CorosWatchfacePreviewAnimation {
  version: 1;
  /** Edge, in pixels, of preview.png, `under` and `over`, which all line up. */
  size: number;
  /** Where every frame is drawn, in those pixels. */
  x: number;
  y: number;
  width: number;
  height: number;
  /** Milliseconds each frame shows, one per frame. */
  delays: number[];
  /** PNG data URLs, in playing order, all the same size. */
  frames: string[];
  /** PNG data URL: the face under the animation (its background). */
  under: string;
  /** PNG data URL: the face over the animation, transparent where the animation shows. */
  over: string;
  /** The model the frames were fitted for (WatchfaceTarget.model). */
  watch?: string;
}

export interface CorosWatchfaceProject extends CorosWatchfaceProjectSummary {
  archive: CorosWatchfaceArchive;
  design: CorosWatchfaceDesignState;
}

/** The official COROS hand-off link and an offline QR image for opening it. */
export interface CorosWatchfaceShareLink {
  url: string;
  qrDataUrl: string;
  expiresAt: string;
  previewImageUrl?: string;
}

export interface LocalTrack {
  id: string;
  url: string;
  title: string;
  filePath: string;
  sizeBytes: number;
  createdAt: string;
  transferredAt?: string;
}

export interface DownloadAudioResult {
  tracks: LocalTrack[];
  output: string[];
  warnings?: string[];
}

export type DownloadJobStatus =
  | "queued"
  | "downloading"
  | "completed"
  | "failed"
  | "cancelled";

export type DownloadActivityPhase =
  | "starting"
  | "downloading"
  | "converting"
  | "between_tracks"
  | "completed"
  | "failed";

export interface DownloadProgressUpdate {
  trackProgress?: number;
  trackIndex?: number;
  trackTotal?: number;
  currentTrackTitle?: string;
  phase?: DownloadActivityPhase;
  activity?: string;
  completedTrackIncrement?: number;
}

export interface DownloadJob {
  id: string;
  url: string;
  title: string;
  status: DownloadJobStatus;
  progress: number;
  error?: string;
  tracks: LocalTrack[];
  createdAt: string;
  updatedAt: string;
  entryType?: "video" | "playlist" | "search" | "audio";
  query?: string;
  fileBaseName?: string;
  phase?: DownloadActivityPhase;
  trackIndex?: number;
  trackTotal?: number;
  currentTrackTitle?: string;
  trackProgress?: number;
  activity?: string;
  completedTrackCount?: number;
  warning?: string;
}

export type DownloadQueueItem =
  | {
      url: string;
      title?: string;
    }
  | {
      source: "search";
      query: string;
      title: string;
      sourceUrl: string;
      fileBaseName?: string;
    }
  | {
      /** A directly downloadable public audio asset, such as a podcast RSS enclosure. */
      source: "audio";
      audioUrl: string;
      title: string;
      fileBaseName?: string;
    };

/** Live progress for a combined playlist download (many tracks → one MP3). */
export interface CombinedDownloadProgress {
  /** What the operation is currently doing. */
  phase: "downloading" | "merging" | "completed";
  /** 1-based index of the track currently downloading. */
  index: number;
  /** Total tracks being combined. */
  total: number;
  /** Display title of the track currently downloading. */
  title: string;
  /** 0..1 progress of the current track download. */
  trackProgress: number;
  /** The track was already present from an earlier interrupted attempt. */
  reused?: boolean;
}

/**
 * A progress update tagged with the id of the combined download it belongs to,
 * so concurrent combines (e.g. one per service) stay isolated in the UI.
 */
export interface CombinedDownloadProgressEvent extends CombinedDownloadProgress {
  id: string;
}

export interface CombinedDownloadResult {
  /** The merged MP3, registered in the local cache. */
  track: LocalTrack;
  /** Number of source tracks that were successfully downloaded and merged. */
  downloadedCount: number;
  /** Number of tracks restored from a previous attempt's cache. */
  reusedCount: number;
  /** Number of source tracks requested. */
  totalCount: number;
  warnings?: string[];
}

export type YouTubeHistoryEntryType =
  | "video"
  | "playlist"
  | "search"
  | "youtube";

export interface YouTubeHistoryEntry {
  url: string;
  title: string;
  entryType: YouTubeHistoryEntryType;
  visits: number;
  lastVisitedAt: string;
  downloadedAt?: string;
}

export interface YouTubeMusicStatus {
  configured: boolean;
  pythonAvailable: boolean;
  ytmusicapiAvailable: boolean;
  authenticated: boolean;
  authMethod?: "headers" | "oauth";
  authUpdatedAt?: string;
  syncedAt?: string;
  songCount: number;
  albumCount: number;
  playlistCount: number;
  dependencyError?: string;
}

export interface YouTubeMusicConfig {
  clientId: string;
  clientSecret: string;
}

export interface YouTubeMusicSong {
  id: string;
  videoId?: string;
  songTitle: string;
  albumTitle?: string;
  artistName?: string;
  videoUrl?: string;
  thumbnailUrl?: string;
}

export interface YouTubeMusicAlbum {
  id: string;
  browseId?: string;
  playlistId?: string;
  albumTitle: string;
  artistName?: string;
  year?: string;
  thumbnailUrl?: string;
  songCount: number;
  songs: YouTubeMusicSong[];
}

export interface YouTubeMusicPlaylist {
  id: string;
  playlistId?: string;
  title: string;
  description?: string;
  thumbnailUrl?: string;
  songCount: number;
  songs: YouTubeMusicSong[];
}

export interface YouTubeMusicLibrary {
  albums: YouTubeMusicAlbum[];
  songs: YouTubeMusicSong[];
  playlists: YouTubeMusicPlaylist[];
  syncedAt?: string;
}

/**
 * Result pushed to the renderer when the embedded YouTube Music sign-in captures
 * credentials: the refreshed status on success, or a message if the ytmusicapi
 * setup failed (e.g. Python/ytmusicapi missing).
 */
export type YouTubeMusicAuthCapture =
  | { status: YouTubeMusicStatus; error?: undefined }
  | { status?: undefined; error: string };

export interface YouTubeMusicSyncResult extends YouTubeMusicLibrary {
  status: YouTubeMusicStatus;
}

export interface AppleMusicStatus {
  authenticated: boolean;
  hasUserToken: boolean;
  authUpdatedAt?: string;
}

export interface AppleMusicTrack {
  id: string;
  title: string;
  artistName?: string;
  albumName?: string;
  durationMs?: number;
  trackNumber?: number;
  isrc?: string;
  artworkUrl?: string;
  catalogUrl?: string;
}

export interface AppleMusicPlaylist {
  id: string;
  kind: "catalog" | "library";
  name: string;
  description?: string;
  curatorName?: string;
  lastModifiedAt?: string;
  artworkUrl?: string;
  url?: string;
  trackCount: number;
  tracks: AppleMusicTrack[];
}

/** A show returned by Apple's public podcast catalogue. */
export interface ApplePodcastShow {
  /** Apple Podcasts collection id, serialized so it is safe across IPC. */
  id: string;
  /** Two-letter storefront used to resolve this show. */
  storefront: string;
  title: string;
  authorName?: string;
  description?: string;
  artworkUrl?: string;
  genre?: string;
  episodeCount?: number;
  /** Canonical Apple Podcasts show URL, when Apple supplies one. */
  applePodcastsUrl?: string;
  /** Public RSS feed URL. Absent for feedless or restricted shows. */
  feedUrl?: string;
}

/** A publicly downloadable audio enclosure from a podcast RSS feed. */
export interface ApplePodcastEpisode {
  /** Stable RSS GUID when present, otherwise the enclosure URL. */
  id: string;
  title: string;
  description?: string;
  publishedAt?: string;
  durationSeconds?: number;
  episodeNumber?: number;
  seasonNumber?: number;
  artworkUrl?: string;
  audioUrl: string;
  mimeType?: string;
  sizeBytes?: number;
}

export interface ApplePodcastShowDetail extends ApplePodcastShow {
  episodes: ApplePodcastEpisode[];
  /** Total valid public RSS episodes currently available from this feed. */
  totalEpisodeCount: number;
  /** Whether another page of older episodes can be loaded in this session. */
  hasMoreEpisodes: boolean;
}

export interface TransferResult {
  copiedTrack: WatchTrack;
  watch: WatchStatus;
}

/**
 * Streamed progress for a single track being copied to the watch. Emitted from
 * the main process while `watch:transferLocalTrack` runs so the renderer can
 * show live progress instead of freezing on a synchronous copy.
 */
export interface WatchTransferProgress {
  /** Download id of the track currently transferring. */
  id: string;
  /** File name of the track currently transferring. */
  name: string;
  copiedBytes: number;
  totalBytes: number;
  /** 0..1 progress of the current file. */
  progress: number;
}

export type CorosMapType = "landscape" | "topo";

export interface CorosMapPackage {
  id: string;
  region: string;
  parent: string;
  title: string;
  type: CorosMapType;
  sizeBytes: number;
  link: string;
  downloadUrl: string;
  version: string;
  bundleVersion?: string;
  updatedAt?: string;
}

export interface CorosMapManifest {
  version: string;
  bundleVersion?: string;
  updatedAt?: string;
  totalSizeBytes?: number;
  packages: CorosMapPackage[];
}

export type CorosMapDownloadStatus =
  | "queued"
  | "downloading"
  | "cached"
  | "failed"
  | "cancelled";

export interface CorosMapDownloadJob {
  id: string;
  packageId: string;
  title: string;
  region: string;
  type: CorosMapType;
  downloadUrl: string;
  sizeBytes: number;
  status: CorosMapDownloadStatus;
  progress: number;
  receivedBytes: number;
  filePath?: string;
  error?: string;
  createdAt: string;
  updatedAt: string;
}

export interface CachedCorosMapPackage {
  packageId: string;
  title: string;
  region: string;
  parent: string;
  type: CorosMapType;
  sizeBytes: number;
  downloadUrl: string;
  filePath: string;
  extractedPath?: string;
  downloadedAt: string;
}

export interface CorosMapLocalSelection {
  sourcePath: string;
  mapPath: string;
  sizeBytes: number;
  fileCount: number;
}

export interface CorosMapInstallResult extends CorosMapLocalSelection {
  installedPath: string;
  watch: WatchStatus;
}

export type CorosMapInstallPhase =
  | "preparing"
  | "downloading"
  | "copying"
  | "completed"
  | "failed"
  | "cancelled";

export interface CorosMapInstallProgress {
  active: boolean;
  phase: CorosMapInstallPhase;
  label: string;
  sourcePath?: string;
  installedPath?: string;
  copiedBytes: number;
  totalBytes: number;
  copiedFiles: number;
  totalFiles: number;
  progress: number;
  error?: string;
  updatedAt: string;
}

export type RouteMode = "loop" | "point-to-point";
export type RouteSurfacePreference = "road" | "mixed" | "trail";
export type RouteElevationPreference = "any" | "flatter" | "hilly";
export type RouteActivityType =
  | "walking"
  | "running"
  | "hiking"
  | "cycling-road"
  | "cycling-mountain";

/**
 * Which routing/geocoding backend the Route Studio uses.
 * - `keyless` (default): BRouter + Nominatim, no signup required.
 * - `ors`: OpenRouteService, requires a saved API key (power users).
 */
export type RouteBackend = "keyless" | "ors";

export interface RouteBuilderConfig {
  /** Optional CARTO basemap key, independent of the routing backend. */
  cartoApiKey?: string;
  /** Optional OpenRouteService key; only used when `backend` is `ors`. */
  openRouteServiceApiKey: string;
  /** Selected routing backend. Absent is treated as `keyless`. */
  backend?: RouteBackend;
}

/** A single map waypoint the draw tool routes through. */
export interface RouteWaypoint {
  lat: number;
  lon: number;
}

/**
 * Request for the interactive draw tool. `snap` routes each leg along real
 * roads/trails (BRouter); otherwise legs are straight lines.
 */
export interface RouteWaypointRequest {
  waypoints: RouteWaypoint[];
  activityType: RouteActivityType;
  snap: boolean;
  /** Absent uses the sport's default (road for runs/rides, trail for hikes/MTB). */
  surfacePreference?: RouteSurfacePreference;
  elevationPreference?: RouteElevationPreference;
}

/** How a route's way was classified for the athlete-facing breakdown. */
export type RouteWayType =
  | "path"
  | "trail"
  | "sidewalk"
  | "cycleway"
  | "quietStreet"
  | "busyRoad"
  | "serviceRoad"
  | "parkingLot"
  | "steps"
  | "other";

export type RouteSurfaceType = "paved" | "gravel" | "natural" | "unknown";

/**
 * Which engine produced the geometry: CorosLink's athlete profile, BRouter's
 * stock profile (fallback when the athlete profile could not be used),
 * straight freehand legs, or a third-party/imported source.
 */
export type RouteProfileSource = "athlete" | "standard" | "freehand" | "external";

/** Komoot-style quality breakdown derived from the router's per-segment tags. */
export interface RouteInsights {
  /** Metres per way type; types absent from the route are omitted. */
  wayTypes: Partial<Record<RouteWayType, number>>;
  /** Metres per surface class; types absent from the route are omitted. */
  surfaces: Partial<Record<RouteSurfaceType, number>>;
  /** Metres of the route that run over a section already covered. */
  retracedMeters: number;
  profile: RouteProfileSource;
}

/** Geometry + stats for a routed path, without any persistence. */
export interface RouteGeometry {
  points: TrainingHubTrackPoint[];
  distanceMeters: number;
  durationSeconds?: number;
  ascentMeters?: number;
  descentMeters?: number;
  insights?: RouteInsights;
}

/** Payload used to persist a finished drawn route. */
export interface DrawnRoutePayload {
  name?: string;
  waypoints: RouteWaypoint[];
  points: TrainingHubTrackPoint[];
  distanceMeters: number;
  durationSeconds?: number;
  ascentMeters?: number;
  descentMeters?: number;
  activityType: RouteActivityType;
  /** True when the path returns to its start (a loop). */
  closed: boolean;
  snap: boolean;
  surfacePreference?: RouteSurfacePreference;
  elevationPreference?: RouteElevationPreference;
  insights?: RouteInsights;
  /** Controls user-facing generated route names only. */
  unitSystem?: UnitSystem;
}

export interface RouteApiKeyValidation {
  status: "valid" | "invalid" | "quota" | "error" | "empty";
  message: string;
}

export interface ActivityPaceBaseline {
  /** Typical (median) pace in seconds per kilometre for a sport. */
  secondsPerKm: number;
  /** Number of stored activities the pace was derived from. */
  sampleSize: number;
}

/** Personal pace baselines keyed by route activity type (only sports with data). */
export type ActivityPaceBaselines = Partial<
  Record<RouteActivityType, ActivityPaceBaseline>
>;

export interface RouteShareSession {
  /** Full LAN URL the QR encodes; the phone fetches the GPX from here. */
  url: string;
  /** PNG data URL of the QR code for the share URL. */
  qrDataUrl: string;
  fileName: string;
  /** LAN IP the GPX is served from (shown for troubleshooting). */
  lanAddress: string;
  /** ISO timestamp when the share link auto-expires. */
  expiresAt: string;
}

export interface RouteGeocodeResult {
  label: string;
  lat: number;
  lon: number;
  city?: string;
  country?: string;
}

export interface GenerateRouteRequest {
  startLocation: string;
  destinationLocation?: string;
  distanceKm: number;
  mode: RouteMode;
  activityType: RouteActivityType;
  surfacePreference: RouteSurfacePreference;
  avoidHighways: boolean;
  elevationPreference: RouteElevationPreference;
  /** Controls user-facing route names and validation messages only. */
  unitSystem: UnitSystem;
  /**
   * Optional nudge used only for loop routes. Changing it produces a different
   * loop for the same inputs (powers the "Regenerate" control). Absent keeps the
   * deterministic default behaviour.
   */
  variationSeed?: number;
}

export interface GeneratedRoute {
  id: string;
  name: string;
  createdAt: string;
  startLocation: string;
  destinationLocation?: string;
  distanceMeters: number;
  durationSeconds?: number;
  ascentMeters?: number;
  descentMeters?: number;
  mode: RouteMode;
  activityType: RouteActivityType;
  surfacePreference: RouteSurfacePreference;
  avoidHighways: boolean;
  elevationPreference: RouteElevationPreference;
  points: TrainingHubTrackPoint[];
  /** Way-type/surface breakdown; absent for imported and pre-0.1.53 routes. */
  insights?: RouteInsights;
  bounds?: {
    minLat: number;
    maxLat: number;
    minLon: number;
    maxLon: number;
  };
  gpxPath?: string;
}

/** What Generate returns: the saved route plus unsaved loops to choose from. */
export interface GeneratedRouteResult extends GeneratedRoute {
  /**
   * Distinct runner-up loops, best first (keyless loops only). Picking one
   * replaces the saved route's geometry via replaceGeneratedRouteGeometry.
   */
  alternatives?: RouteGeometry[];
}

export interface GpxImportFailure {
  fileName: string;
  message: string;
}

/** Metadata for the saved-route drawer; geometry is fetched only for preview. */
export type GeneratedRouteSummary = Pick<GeneratedRoute,
  "id" | "name" | "createdAt" | "distanceMeters" | "mode" | "activityType"
>;

export interface GeneratedRoutePage {
  routes: GeneratedRouteSummary[];
  total: number;
  offset: number;
  pageSize: number;
}

export interface GpxImportSummary {
  routes: GeneratedRoute[];
  failures: GpxImportFailure[];
}

export interface SpotifyConfig {
  clientId: string;
  redirectUri: string;
}

export interface SpotifyStatus {
  configured: boolean;
  authenticated: boolean;
  redirectUri: string;
  displayName?: string;
  userId?: string;
  followedPlaylistsUnlocked: boolean;
  tokenExpiresAt?: string;
}

export interface SpotifyPlaylist {
  id: string;
  name: string;
  ownerId: string;
  ownerName: string;
  collaborative: boolean;
  public: boolean | null;
  totalTracks: number;
  snapshotId: string;
  syncable: boolean;
  description?: string;
  artworkUrl?: string;
  url?: string;
}

export interface SpotifyPlaylistTrack {
  spotifyTrackId: string;
  artistName: string;
  trackName: string;
  albumName?: string;
  durationMs?: number;
  addedAt?: string;
  filename: string;
  query: string;
  artworkUrl?: string;
}

export type SpotifySyncTrackStatus =
  | "queued"
  | "downloading"
  | "done"
  | "failed";

export interface SpotifySyncTrack {
  playlistId: string;
  spotifyTrackId: string;
  artistName: string;
  trackName: string;
  query: string;
  filename: string;
  status: SpotifySyncTrackStatus;
  localDownloadId?: string;
  filePath?: string;
  error?: string;
  updatedAt: string;
}

export interface SpotifySyncUpdate extends SpotifySyncTrack {}

export interface SpotifySyncResult {
  playlistId: string;
  tracks: SpotifySyncTrack[];
  completed: number;
  failed: number;
}

export interface TrainingHubStatus {
  /** True when training data can be shown: a COROS session, or local data in Local-Only Mode. */
  authenticated: boolean;
  /** "local" in Local-Only Mode (set by the renderer); absent means the COROS cloud. */
  dataSource?: "cloud" | "local";
  userId?: string;
  regionId?: string;
  baseUrl?: string;
  rememberCredentials?: boolean;
  email?: string;
  /** Signed out because COROS stopped accepting the session and CorosLink couldn't renew it. */
  sessionExpired?: boolean;
  /** Signing in again needs the code COROS emails (two-step verification). */
  reloginNeedsCode?: boolean;
}

// Result of a login/reconnect attempt. When the COROS account has two-factor
// authentication enabled, the first step returns `twoFactorRequired: true`
// (with the code already emailed) and the caller must complete the flow via
// `verifyTrainingHubTwoFactor(code)`.
export interface TrainingHubLoginResult {
  twoFactorRequired: boolean;
  status: TrainingHubStatus;
  // Account (email) awaiting a 2FA code — used by the UI copy while verifying.
  email?: string;
}

// COROS `/activity/detail/download` file-type codes. Verified against the live
// teamapi.coros.com endpoint: 0=CSV, 1=GPX, 2=KML, 3=TCX, 4=FIT (5/6 are rejected).
export type TrainingHubActivityFileType = 0 | 1 | 2 | 3 | 4;

export interface TrainingHubExportFormat {
  fileType: TrainingHubActivityFileType;
  /** Short label shown in the UI, e.g. "GPX". */
  label: string;
  /** Lower-case file extension without a leading dot, e.g. "gpx". */
  extension: string;
  /** One-line hint describing what the format is good for. */
  description: string;
}

// Ordered for the export menu: the everyday formats first, raw data last.
export const TRAINING_HUB_EXPORT_FORMATS: readonly TrainingHubExportFormat[] = [
  {
    fileType: 4,
    label: "FIT",
    extension: "fit",
    description: "Original COROS activity file"
  },
  {
    fileType: 1,
    label: "GPX",
    extension: "gpx",
    description: "GPS track for GPX Studio, Plotaroute, sharing"
  },
  {
    fileType: 3,
    label: "TCX",
    extension: "tcx",
    description: "Training Center XML with heart rate & laps"
  },
  {
    fileType: 2,
    label: "KML",
    extension: "kml",
    description: "Route for Google Earth"
  },
  {
    fileType: 0,
    label: "CSV",
    extension: "csv",
    description: "Raw data points as a spreadsheet"
  }
];

/** Activities kept on this computer (Local-Only Mode) export as their FIT file, or GPX made from it (localSync/activitySource.ts). */
export const LOCAL_ACTIVITY_EXPORT_FILE_TYPES: readonly TrainingHubActivityFileType[] = [4, 1];

export interface TrainingHubExportResult {
  /** False when the user cancelled the save dialog. */
  saved: boolean;
  /** Absolute path the file was written to, when saved. */
  filePath?: string;
  /** Activity metadata for convenience messages after a save dialog closes. */
  activityId?: string;
  activityName?: string;
  activityStartTime?: number;
  fileType?: TrainingHubActivityFileType;
  formatLabel?: string;
}

export type ActivityBackupState =
  | "listing"
  | "downloading"
  | "done"
  | "cancelled"
  | "error";

/** Live progress for a bulk activity backup run. */
// ----- Local FIT index -----

export type FitIndexSyncState =
  | "listing"
  | "indexing"
  | "done"
  | "cancelled"
  | "error";

export interface FitIndexProgress {
  state: FitIndexSyncState;
  /** Activities considered for this run (0 while listing). */
  total: number;
  /** Files downloaded and indexed during this run. */
  completed: number;
  /** Already indexed before this run. */
  skipped: number;
  failed: number;
  currentName?: string;
  error?: string;
}

export interface FitIndexStatus {
  /** Activities with a parsed summary in the local index. */
  indexed: number;
  /** Bytes used by cached .fit files. */
  cacheBytes: number;
  cacheDir: string;
  syncing: boolean;
  progress: FitIndexProgress | null;
  lastSyncAt?: string;
}

export interface FitIndexSyncOptions {
  /** Only activities that started within this many days; omit for everything. */
  sinceDays?: number;
}

/** Optional narrowing for a bulk backup; every field left out matches all. */
export interface ActivityBackupFilters {
  /** Sport family ids from ACTIVITY_BACKUP_SPORT_GROUPS. */
  sportGroups?: string[];
  /** Inclusive local start day, YYYY-MM-DD. */
  startDay?: string;
  /** Inclusive local end day, YYYY-MM-DD. */
  endDay?: string;
  minDistanceMeters?: number;
  maxDistanceMeters?: number;
  minDurationSeconds?: number;
  maxDurationSeconds?: number;
}

/** What a backup with the given filters would download. */
export interface ActivityBackupPreview {
  /** Activities on the account. */
  total: number;
  /** Activities matching every filter. */
  matched: number;
  distanceMeters: number;
  durationSeconds: number;
  /** Per sport family, matching every filter except activity type. */
  groupCounts: Record<string, number>;
}

export interface ActivityBackupProgress {
  state: ActivityBackupState;
  /** True when the run was narrowed by ActivityBackupFilters. */
  filtered?: boolean;
  /** Activities on the account (or date window) before filters (0 while listing). */
  scanned?: number;
  folder: string;
  fileType: TrainingHubActivityFileType;
  formatLabel: string;
  /** Activities to back up after filters (0 while listing). */
  total: number;
  /** Files downloaded during this run. */
  completed: number;
  /** Activities skipped because the file already exists in the folder. */
  skipped: number;
  failed: number;
  /** Name of the activity currently downloading. */
  currentName?: string;
  error?: string;
}

export interface TrainingHubActivity {
  activityId: string;
  name?: string;
  sportType: number;
  sportName?: string;
  startTime?: number;
  endTime?: number;
  /** Elapsed seconds including pauses (list `totalTime`). */
  duration?: number;
  /**
   * Seconds the timer ran, excluding pauses (list `workoutTime`). COROS
   * derives avg pace/speed from this; read it via activityMovingSeconds().
   */
  movingTime?: number;
  distance?: number;
  avgHr?: number;
  maxHr?: number;
  calories?: number;
  trainingLoad?: number;
  elevationGain?: number;
  /** The athlete's own note on the activity in COROS (cached from its detail). */
  note?: string;
}

export interface RpeDistributionBucket {
  /** RPE level 1..5. */
  level: number;
  /** Number of rated sessions at this level. */
  frequency: number;
  /** Sum of session sRPE (Foster CR10 × duration minutes) at this level. */
  srpe: number;
  /** Sum of duration seconds at this level. */
  timeSeconds: number;
}

export interface RpeDistribution {
  /** Exactly 5 buckets, level 1..5, always present (zeros allowed). */
  buckets: RpeDistributionBucket[];
  coverage: {
    /** Activities with feel_type in 1..5 within the window. */
    rated: number;
    /** All activities within the window (rated + unrated). */
    total: number;
  };
}

export interface TrainingHubDailyMetric {
  happenDay: string;
  trainingLoad?: number;
  /** Foster session-RPE load (AU) for the day, from cached activity feelType. */
  rpeLoad?: number;
  rhr?: number;
  avgSleepHrv?: number;
  sleepHrvBase?: number;
  tiredRateNew?: number;
  tiredRateStateNew?: number;
  trainingLoadRatio?: number;
  staminaLevel?: number;
  /** Running VO2max; COROS fills it in only on days with a run. */
  vo2max?: number;
  /** Cycling VO2max, absent until COROS has a reading from a ride. */
  cycleVo2max?: number;
  distance?: number;
  duration?: number;
  /** Local-Only Mode, from the watch: when it counts you as fully recovered (Unix seconds), as of the day's last activity. */
  recoveredAt?: number;
  /** Local-Only Mode, from the watch: Base Fitness and Load Impact (training-load points), fatigue (%). */
  baseFitness?: number;
  loadImpact?: number;
  fatigue?: number;
}

export interface TrainingHubDailyMetrics {
  dayList: TrainingHubDailyMetric[];
  weekList: Record<string, unknown>[];
  raw?: Record<string, unknown>;
}

export interface TrainingHubSportStatistic {
  sportType?: number;
  sportName?: string;
  distance?: number;
  duration?: number;
  count?: number;
  trainingLoad?: number;
}

export interface TrainingHubZoneDistributionEntry {
  index: number;
  ratio?: number;
  value?: number;
}

export interface TrainingHubZoneDistributions {
  hrTrainingLoad: TrainingHubZoneDistributionEntry[];
  hrDistance: TrainingHubZoneDistributionEntry[];
  hrTime: TrainingHubZoneDistributionEntry[];
  distanceFrequency: TrainingHubZoneDistributionEntry[];
  distanceTrainingLoad: TrainingHubZoneDistributionEntry[];
  distanceTime: TrainingHubZoneDistributionEntry[];
}

export interface TrainingHubAnalytics {
  dayList: TrainingHubDailyMetric[];
  weekList: Record<string, unknown>[];
  sportStatistics: TrainingHubSportStatistic[];
  zoneDistributions: TrainingHubZoneDistributions;
  rpeDistribution: RpeDistribution;
  raw?: Record<string, unknown>;
}

export interface TrainingHubRaceScore {
  distance?: number;
  distanceLabel?: string;
  predictSeconds?: number;
  avgPace?: number;
  score?: number;
  raw?: Record<string, unknown>;
}

export interface TrainingHubRacePredictor {
  staminaLevel?: number;
  recoveryPct?: number;
  aerobicEnduranceScore?: number;
  lactateThresholdCapacityScore?: number;
  anaerobicEnduranceScore?: number;
  anaerobicCapacityScore?: number;
  lthr?: number;
  ltsp?: number;
  runScoreList: TrainingHubRaceScore[];
  raw?: Record<string, unknown>;
}

/** A swim stroke as the watch detected it; "mixed" is a lap of several. */
export type TrainingHubSwimStroke = "freestyle" | "backstroke" | "breaststroke" | "butterfly" | "drill" | "mixed" | "medley";

export interface TrainingHubActivityLap {
  index: number;
  distance?: number;
  duration?: number;
  avgHr?: number;
  maxHr?: number;
  pace?: number;
  elevationGain?: number;
  /** Watts. COROS sends 0 for "not recorded", which parses as undefined. */
  avgPower?: number;
  maxPower?: number;
  /** Steps per minute on foot, revolutions per minute on a bike. */
  avgCadence?: number;
  maxCadence?: number;
  /** Swims: a rest between intervals (an idle length in the lengths view). */
  rest?: boolean;
  stroke?: TrainingHubSwimStroke;
  strokes?: number;
  /** Strokes per minute. */
  strokeRate?: number;
  swolf?: number;
  /** Pool lengths swum in the lap. */
  lengths?: number;
  /** Seconds per 100 m, rests inside the lap left out. */
  swimPace?: number;
  /** The workout step the lap was, when the activity followed a workout. */
  step?: TrainingHubLapStep;
  /** Training load the lap added, as the watch worked it out. */
  trainingLoad?: number;
  /** Rests: how far heart rate fell, bpm (the rest's highest minus its last). */
  hrDrop?: number;
  /** The watch's automatic rest detection made this rest. */
  autoRest?: boolean;
}

/** A lap's workout step: its name, its round in a repeat, and what it asked for. */
export interface TrainingHubLapStep {
  name?: string;
  /** The repeat the step is in, and the lap's round of it. */
  group?: string;
  round?: number;
  rounds?: number;
  /** Seconds, metres or bpm ("hrBelow": until heart rate falls under it). */
  target?: { kind: "time" | "distance" | "hrBelow"; value: number };
  /** The stroke the step asked for. */
  stroke?: TrainingHubSwimStroke;
  /** The range the step asked to stay in: pace s/km (low is the faster), speed m/s, heart rate bpm, power W, cadence spm. */
  range?: { kind: "pace" | "speed" | "heartRate" | "power" | "cadence"; low: number; high: number };
  /** What kind of step it was in the plan. */
  kind?: "warmup" | "work" | "recovery" | "cooldown";
}

/** The workout an activity followed on the watch. */
export interface TrainingHubActivityWorkout {
  name?: string;
  /** It came from the training calendar. */
  scheduled: boolean;
  /** Metres the workout's distance steps add up to, repeats included. */
  plannedDistance?: number;
  /** Seconds its timed steps add up to, repeats included and rests left out. */
  plannedTime?: number;
}

/** A swim's totals as the watch recorded them. */
export interface TrainingHubSwimSummary {
  /** Metres; pool swims only. */
  poolLength?: number;
  /** The pool's own unit: a pool's distances read in it, whatever the app's units. */
  poolLengthUnit?: "m" | "yd";
  /** Lengths swum (rests not counted). */
  lengths?: number;
  /** Seconds spent swimming lengths: moving time without the rests. */
  swimTime?: number;
  strokes?: number;
  /** Strokes per minute. */
  avgStrokeRate?: number;
  maxStrokeRate?: number;
  avgSwolf?: number;
  bestSwolf?: number;
  /** Metres per stroke. */
  strokeDistance?: number;
  /** Seconds per 100 m, rests left out. */
  avgPace?: number;
  bestPace?: number;
  /** °C. */
  waterTemperature?: number;
}

/**
 * One way of slicing an activity, from the detail payload's lapList. COROS
 * sends several at once (verified on live runs, rides and workouts):
 * type 2 = the laps the watch recorded (auto-lap, manual or workout steps),
 * 10/11/12 = 1/5/10 km splits, -1 = the whole activity as one row.
 */
export interface TrainingHubActivityLapGroup {
  /** "lengths": a pool swim's lengths, rests included. */
  kind: "laps" | "split" | "whole" | "lengths";
  /** Split length in metres; split groups only. */
  splitDistance?: number;
  laps: TrainingHubActivityLap[];
  /** Zero-based positions COROS marks as the fastest (fastLapIndexList). */
  fastestLaps: number[];
}

export interface TrainingHubTrackPoint {
  lat?: number;
  lon?: number;
  elevation?: number;
  distance?: number;
}

export interface TrainingHubActivityTrack {
  points: TrainingHubTrackPoint[];
}

export interface TrainingHubActivitySeriesPoint {
  distance?: number;
  hr?: number;
  /** Seconds per km, swims included (the coach shows a swim's per 100 m). */
  pace?: number;
  power?: number;
  cadence?: number;
}

export interface StrengthSet {
  reps: number;
  weightKg: number;
  workSec: number;
  restSec: number;
  calories: number;
  /** Original set classification when supplied by an external strength log. */
  type?: StrengthSetType;
  /** Rating of perceived exertion, on Hevy's 1–10 scale. */
  rpe?: number;
}

export type StrengthSetType = "normal" | "warmup" | "dropset" | "failure";

export type StrengthSource = "coros" | "hevy" | "strava" | "combined";

export type StrengthDataSource = StrengthSource;

export interface StrengthSourceIds {
  coros?: string;
  hevy?: string;
  strava?: string;
}

/**
 * What Strava adds to a gym session. Its public API has no read access to the
 * Exercises tab, so a Strava session carries notes and effort, never sets.
 */
export interface StravaSessionDetails {
  activityId: string;
  /** Strava brand rules require data to link back with "View on Strava". */
  url: string;
  /** Strava `sport_type`, for example `WeightTraining` or `Crossfit`. */
  sportType: string;
  description?: string;
  /** Strava Relative Effort (`suffer_score`). */
  relativeEffort?: number;
  /** Strava's 1–10 perceived exertion, when the athlete rated the session. */
  perceivedExertion?: number;
  deviceName?: string;
  /** False until the activity's detail payload has been read. */
  detailLoaded: boolean;
}

export interface StrengthExercise {
  nameKey: string;   // "T####"/"S####" library code, or a custom name
  rawName?: string;  // payload name, used to resolve custom exercises
  /** Provider exercise/template identity, when one exists. */
  externalId?: string;
  /** Provider exercise classification (for example, `weight_reps`). */
  exerciseType?: string;
  /** Hevy muscle metadata, used only when name-based resolution has no match. */
  primaryMuscleGroup?: string;
  secondaryMuscleGroups?: string[];
  sets: number;
  totalReps: number;
  entries: StrengthSet[];
}

export interface StrengthSummary {
  sets: number;
  totalReps: number;
  totalWeightKg: number;
  exercises: number;
  calories: number;
  durationSec: number;
  avgHr?: number;
  maxHr?: number;
  trainingLoad?: number;
  aerobicEffect?: number;
  anaerobicEffect?: number;
}

export interface StrengthDetail {
  summary: StrengthSummary;
  exercises: StrengthExercise[];
}

/** One completed strength activity plus its cached set-by-set breakdown. */
export interface StrengthSession {
  activityId: string;
  /** Absent on legacy cached rows, which are implicitly COROS sessions. */
  source?: StrengthSource;
  sourceIds?: StrengthSourceIds;
  sportType: number;
  name?: string;
  sportName?: string;
  /** Epoch seconds. */
  startTime?: number;
  duration?: number;
  calories?: number;
  avgHr?: number;
  maxHr?: number;
  trainingLoad?: number;
  /** Present when the session came from, or was matched to, a Strava activity. */
  strava?: StravaSessionDetails;
  detail: StrengthDetail;
}

export interface StrengthHistory {
  sessions: StrengthSession[];
  /** Strength activities in the window whose breakdown is not cached yet. */
  pending: number;
  /** Breakdowns fetched from COROS during this call. */
  fetched: number;
  /** Window length in days that produced this history. */
  days: number;
  /** Source selection used to produce this history. */
  source?: StrengthDataSource;
  pendingBySource?: Partial<Record<Exclude<StrengthSource, "combined">, number>>;
  fetchedBySource?: Partial<Record<Exclude<StrengthSource, "combined">, number>>;
  /** Non-fatal provider errors; cached sessions remain usable. */
  warnings?: string[];
  /** Informational provider notes that are not failures (a deferred backlog). */
  notices?: string[];
}

export interface StrengthHistoryRequest {
  days?: number;
  force?: boolean;
  source?: StrengthDataSource;
}

export interface HevyStatus {
  connected: boolean;
  userId?: string;
  displayName?: string;
  profileUrl?: string;
  lastSyncedAt?: string;
  includeWarmups: boolean;
}

export interface HevySettingsInput {
  includeWarmups: boolean;
}

export interface StravaStatus {
  /** Client ID and secret from the athlete's own Strava API application are saved. */
  configured: boolean;
  clientId?: string;
  connected: boolean;
  /** A browser sign-in is waiting for Strava's redirect. */
  connecting: boolean;
  athleteId?: string;
  displayName?: string;
  profileUrl?: string;
  /** True when the athlete granted `activity:read_all` ("Only You" activities). */
  canReadPrivate: boolean;
  lastSyncedAt?: string;
}

export interface StravaConfigInput {
  clientId: string;
  /** Blank keeps the saved secret. */
  clientSecret?: string;
}

/** Heart rate after the workout ended, measured by the watch (Local-Only Mode, from its daily history). */
export interface TrainingHubHeartRateRecovery {
  /** bpm one second after the workout ended. */
  startBpm: number;
  /** bpm 60 and 120 seconds after the workout ended. */
  oneMinuteBpm: number;
  twoMinuteBpm: number;
  /** How far heart rate fell in those times (startBpm − later value). */
  dropOneMinute: number;
  dropTwoMinutes: number;
  /** bpm once a second; sample i is i + 1 seconds after the workout ended; 0 means no reading. */
  samples: number[];
}

/** The watch's own training analysis of a workout (Local-Only Mode, from the activity file). */
export interface TrainingHubTrainingEffect {
  /** 0–5.9, as the COROS app shows it. */
  aerobic?: number;
  anaerobic?: number;
  /** 1 Easy, 2 Base, 3 Tempo, 4 Threshold, 5 VO2 Max, 6 Anaerobic. */
  focus?: number;
  aerobicLoad?: number;
  anaerobicLoad?: number;
  /** Training load of the 7 days up to this workout, and the watch's recommended range for it. */
  sevenDayLoad?: number;
  recommendedLoadMin?: number;
  recommendedLoadMax?: number;
}

/** Running-dynamics averages measured by the watch. */
export interface TrainingHubRunningDynamics {
  groundTimeMs?: number;
  verticalOscillationMm?: number;
  /** Percent. */
  verticalRatio?: number;
  stepLengthMm?: number;
}

export interface TrainingHubActivityDetail {
  activityId?: string;
  name?: string;
  sportType?: number;
  sportName?: string;
  startTime?: number;
  /** Elapsed seconds including pauses (COROS `totalTime`). */
  duration?: number;
  /**
   * Seconds the timer ran, excluding pauses (COROS `workoutTime`). COROS
   * computes avg pace/speed from this; lap durations are moving time too.
   */
  movingTime?: number;
  distance?: number;
  avgHr?: number;
  maxHr?: number;
  calories?: number;
  elevationGain?: number;
  trainingLoad?: number;
  avgPower?: number;
  maxPower?: number;
  normalizedPower?: number;
  avgCadence?: number;
  maxCadence?: number;
  /** The athlete's own note on the activity in COROS (`sportFeelInfo.sportNote`). */
  note?: string;
  laps: TrainingHubActivityLap[];
  /**
   * The lap table's alternative groupings, ordered laps → splits → whole.
   * Empty when COROS sends fewer than two distinct ones.
   */
  lapGroups?: TrainingHubActivityLapGroup[];
  track?: TrainingHubActivityTrack;
  /**
   * The detail had no GPS track and the GPX fallback got no answer (network,
   * timeout), so the missing track is not final and must not be cached.
   */
  trackFetchFailed?: boolean;
  series?: TrainingHubActivitySeriesPoint[];
  strength?: StrengthDetail;
  heartRateRecovery?: TrainingHubHeartRateRecovery;
  trainingEffect?: TrainingHubTrainingEffect;
  runningDynamics?: TrainingHubRunningDynamics;
  swim?: TrainingHubSwimSummary;
  /** The workout followed on the watch. */
  workout?: TrainingHubActivityWorkout;
  minHr?: number;
  /** °C. */
  avgTemperature?: number;
  raw: Record<string, unknown>;
}

export interface TrainingHubScheduledExercise {
  intensity?: WorkoutIntensityInput;
  restSeconds?: number;
  groupId?: string;
  id?: string;
  isGroup?: boolean;
  name: string;
  sets?: number;
  reps?: number;
  weight?: number;
  targetType?: number;
  targetLabel?: string;
}

export interface TrainingHubSportType {
  sportType: number;
  sportName: string;
}

export interface TrainingHubUpcomingWorkout {
  /** Schedule identity, so other views can open this occurrence in the calendar. */
  planId?: string;
  idInPlan?: string;
  happenDay: string;
  name: string;
  volume?: string;
  trainingLoad?: number;
  sportType?: number;
  sortNo?: number;
  exercises?: TrainingHubScheduledExercise[];
}

export interface TrainingHubThresholdZone {
  index: number;
  hr?: number;
  pace?: number;
  ratio?: number;
}

export interface TrainingHubPersonalRecord {
  type: number;
  label: string;
  name?: string;
  distance?: number;
  duration?: number;
  avgPace?: number;
  happenDay?: string;
  activityId?: string;
  /** Raw COROS record `type` before alias resolution (used when deduping). */
  apiType?: number;
}

export interface TrainingHubPersonalRecordGroup {
  type: number;
  label: string;
  records: TrainingHubPersonalRecord[];
}

export interface TrainingHubSleepHrvReading {
  happenDay: string;
  avgSleepHrv?: number;
  sleepHrvBase?: number;
}

export interface TrainingHubSleepHrvSummary {
  happenDay?: string;
  avgSleepHrv?: number;
  sleepHrvBase?: number;
  remainWearDays?: number;
  recentReadings: TrainingHubSleepHrvReading[];
}

export interface TrainingHubSleepRecord {
  happenDay: string;
  kind?: "main" | "nap";
  completeness?: "complete" | "partial";
  partialReason?: string;
  totalMinutes?: number;
  score?: number;
  deepMinutes?: number;
  lightMinutes?: number;
  remMinutes?: number;
  awakeMinutes?: number;
  deepPercent?: number;
  lightPercent?: number;
  remPercent?: number;
  awakePercent?: number;
  awakeCountOverFiveMinutes?: number;
  windowMinutes?: number;
  napMinutes?: number;
  napStart?: string;
  napEnd?: string;
  avgHr?: number;
  sleepStart?: string;
  sleepEnd?: string;
}

export interface TrainingHubSleepSummary {
  latest?: TrainingHubSleepRecord;
  records: TrainingHubSleepRecord[];
  mcpConnected: boolean;
}

export interface TrainingHubDailyHealthRecord {
  happenDay: string;
  steps?: number;
  calories?: number;
}

export interface TrainingHubDailyHealthSummary {
  latest?: TrainingHubDailyHealthRecord;
  records: TrainingHubDailyHealthRecord[];
  mcpConnected: boolean;
}

export interface TrainingHubDashboard {
  racePredictor: TrainingHubRacePredictor;
  rhr?: number;
  recoveryPct?: number;
  recoveryState?: number;
  fullRecoveryHours?: number;
  fitnessMaxHr?: number;
  runningLevelHr?: number;
  lthrZones: TrainingHubThresholdZone[];
  ltspZones: TrainingHubThresholdZone[];
  personalRecords: TrainingHubPersonalRecordGroup[];
  sleepHrv?: TrainingHubSleepHrvSummary;
  sportDataCount?: number;
  raw?: Record<string, unknown>;
}

export type AppUpdateStatus =
  | "idle"
  | "checking"
  | "available"
  | "not-available"
  | "downloading"
  | "downloaded"
  | "error";

export interface AppUpdateSnapshot {
  supported: boolean;
  currentVersion: string;
  status: AppUpdateStatus;
  availableVersion?: string;
  downloadPercent?: number;
  releaseNotes?: string;
  error?: string;
  /** macOS ad-hoc builds cannot self-install; user must open the release asset. */
  installMethod?: "restart" | "manual";
  manualInstallUrl?: string;
  /** When false, the app does not check for updates automatically on startup. */
  autoCheck: boolean;
  /** When false, available updates are not downloaded until the user asks. */
  autoDownload: boolean;
  /**
   * Which releases this install follows: "clink" (the C-LINK beta prereleases) on macOS, Windows and Linux
   * since 0.1.86; "legacy" (normal CorosLink releases) only where C-LINK doesn't ship.
   */
  track: AppUpdateTrack;
  /** The one-time "CorosLink is now C-LINK" notice was seen. */
  clinkOfferAnswered: boolean;
}

export type AppUpdateTrack = "legacy" | "clink";

export interface AppStorageLocation {
  id: string;
  label: string;
  description: string;
  path: string;
  kind: "directory" | "file";
  exists: boolean;
  /** Null when the location does not exist or its size could not be read. */
  sizeBytes: number | null;
}

export interface AppInfo {
  version: string;
  electronVersion: string;
  chromeVersion: string;
  nodeVersion: string;
  platform: string;
  arch: string;
  userDataPath: string;
  storageLocations: AppStorageLocation[];
}

// ----- Training Coach chatbot -----

export type ChatRole = "user" | "assistant";

export interface ChatMessage {
  role: ChatRole;
  content: string;
  /** Files the athlete attached to this message, as the transcript records them. */
  files?: ChatFileAttachment[];
  /** The athlete's answer to one of Coach's questions, part of the request that led to it. */
  answersPrompt?: boolean;
  /**
   * Pixels for the model: attached images and page renders of documents with
   * no text layer. Filled from the attachment store just before a request.
   */
  images?: ChatMessageImage[];
}

export interface ChatMessageImage {
  /** Names the image for the model, such as "plan.pdf, page 2". */
  label: string;
  mimeType: "image/jpeg" | "image/png";
  base64: string;
}

/**
 * A file attached to a Coach message. The transcript keeps only this summary;
 * the bytes stay in the desktop's attachment store under the conversation.
 */
export interface ChatFileAttachment {
  id: string;
  name: string;
  /** Images reach the model as pixels; documents as their text, or page images when they have none. */
  kind: "image" | "document";
  /** The original file's type. */
  mimeType: string;
  sizeBytes: number;
  pageCount?: number;
  /** Characters of document text the model reads. */
  textChars?: number;
  /** The text was cut to fit the model's context. */
  truncated?: boolean;
  /** Pages sent as images, for a document without a text layer. */
  pageImages?: number;
  width?: number;
  height?: number;
}

/** A file the Coach window prepared, sent once with the message it belongs to. */
export interface CoachFileUpload {
  name: string;
  mimeType: string;
  kind: "image" | "document";
  /** The file as the athlete picked it, kept so it can be opened again. */
  original: Uint8Array;
  /** A document's text, already extracted. */
  text?: string;
  pageCount?: number;
  truncated?: boolean;
  /** What the model sees as pixels: the downscaled image, or page renders. */
  images?: CoachFileUploadImage[];
}

export interface CoachFileUploadImage {
  mimeType: "image/jpeg" | "image/png";
  data: Uint8Array;
  width: number;
  height: number;
}

/** Optional assistant attribution metadata stored with a message. */
export interface PersistedChatSource {
  snapshotIncluded: boolean;
  mcpEnabled: boolean;
  mcpUsed: boolean;
  mcpTools: string[];
  mcpError?: string;
}

/**
 * Context that rides along with a user message: the model reads `content`
 * after the message text, while the transcript only shows a chip with `label`.
 */
export interface ChatMessageAttachment {
  kind: "chart";
  label: string;
  content: string;
}

export interface PersistedChatMessageEntry {
  kind: "message";
  role: ChatRole;
  content: string;
  attachment?: ChatMessageAttachment;
  files?: ChatFileAttachment[];
  source?: PersistedChatSource;
  /** Display-safe provider reasoning summary, never raw chain-of-thought. */
  reasoningSummary?: string;
}

export interface CoachInputChoice {
  id: string;
  label: string;
  description?: string;
  /** Text sent back to Coach when the athlete selects this choice. */
  response: string;
}

export interface CoachInputPrompt {
  promptId: string;
  question: string;
  choices: CoachInputChoice[];
  allowCustom: boolean;
  /** Athlete response retained as model context without a separate chat bubble. */
  answer?: string;
  selectedChoiceId?: string;
  answeredAt?: number;
}

export type ChatProvider =
  | "chatgpt"
  | "claude-code"
  | "gemini-cli"
  | "antigravity"
  | "opencode"
  | "openrouter"
  | "local";

export type ClaudeCodeConnectionState =
  | "not-installed"
  | "sign-in-required"
  | "connecting"
  | "connected"
  | "connection-failed"
  | "usage-limit-reached";

export interface ClaudeCodePermissions {
  recentActivities: boolean;
  trainingMetrics: boolean;
  upcomingWorkouts: boolean;
  sleepData: boolean;
  fullActivityFiles: boolean;
}

export interface ClaudeCodeConfig {
  /** Optional user-selected path. CorosLink never reads Claude credential files. */
  executablePath?: string;
  /** Model alias (e.g. "opus", "sonnet", "haiku") or full id. Empty = account default. */
  model?: string;
  /** Reasoning effort (low…max). Empty = the model's default. */
  effort?: string;
  lastConnectionStatus?: ClaudeCodeConnectionState;
  lastCheckedAt?: string;
  permissions: ClaudeCodePermissions;
}

export interface ClaudeCodeStatus {
  state: ClaudeCodeConnectionState;
  installed: boolean;
  authenticated: boolean;
  executablePath?: string;
  version?: string;
  authMethod?: string;
  subscriptionType?: string;
  checkedAt: string;
  message: string;
}

export interface ClaudeCodeConnectionTest {
  ok: boolean;
  status: ClaudeCodeStatus;
  message: string;
}

export type GeminiCliConnectionState = ClaudeCodeConnectionState;

export interface GeminiCliConfig {
  /** Optional user-selected path. CorosLink never reads Gemini credential files. */
  executablePath?: string;
  /** Model alias (e.g. "pro", "flash") or full id. Empty = the CLI's own default. */
  model?: string;
  lastConnectionStatus?: GeminiCliConnectionState;
  lastCheckedAt?: string;
}

export interface GeminiCliStatus {
  state: GeminiCliConnectionState;
  installed: boolean;
  authenticated: boolean;
  executablePath?: string;
  version?: string;
  /** The CLI's selected sign-in, e.g. "oauth-personal" or "gemini-api-key". */
  authMethod?: string;
  checkedAt: string;
  message: string;
}

export interface GeminiCliConnectionTest {
  ok: boolean;
  status: GeminiCliStatus;
  message: string;
}

export type OpencodeConnectionState = ClaudeCodeConnectionState;

export interface OpencodeConfig {
  /** Optional user-selected path. CorosLink never reads OpenCode's credential files. */
  executablePath?: string;
  /** "provider/model" as OpenCode lists it. Empty = OpenCode's own default. */
  model?: string;
  /** Reasoning effort. Empty = the model's default. */
  effort?: string;
  lastConnectionStatus?: OpencodeConnectionState;
  lastCheckedAt?: string;
}

export interface OpencodeStatus {
  state: OpencodeConnectionState;
  installed: boolean;
  /** OpenCode has at least one model to offer. */
  authenticated: boolean;
  executablePath?: string;
  version?: string;
  /** How many models OpenCode offers, once a session has listed them. */
  modelCount?: number;
  checkedAt: string;
  message: string;
}

export interface OpencodeConnectionTest {
  ok: boolean;
  status: OpencodeStatus;
  message: string;
}

export type AntigravityConnectionState =
  | ClaudeCodeConnectionState
  | "installing"
  | "unsupported";

export interface AntigravityConfig {
  /** A model id from the account's list. Empty = the account default. */
  model?: string;
  /** Reasoning effort. Empty = the model's default. */
  effort?: string;
  lastConnectionStatus?: AntigravityConnectionState;
  lastCheckedAt?: string;
}

export interface AntigravityInstallProgress {
  phase: "downloading" | "extracting";
  receivedBytes: number;
  totalBytes: number;
}

export interface AntigravityStatus {
  state: AntigravityConnectionState;
  /** The runtime is downloaded and verified. */
  installed: boolean;
  authenticated: boolean;
  /** The pinned runtime release. */
  version?: string;
  /** The runtime download's size for this computer. */
  downloadBytes?: number;
  install?: AntigravityInstallProgress;
  /** Google's sign-in page while a sign-in waits, to reopen if the browser tab was closed. */
  signInUrl?: string;
  checkedAt: string;
  message: string;
}

export interface AntigravityConnectionTest {
  ok: boolean;
  status: AntigravityStatus;
  message: string;
}

export interface LocalChatConfig {
  /** OpenAI-compatible API base URL, normalized to end in /v1. */
  baseUrl: string;
  /** Model id as listed by the local server, e.g. llama3.2 or qwen3:8b. */
  model: string;
  /** True when an encrypted API key is stored; token material is never returned. */
  hasApiKey: boolean;
  /** Optional token used only when saving/testing settings; never returned by get. */
  apiKey?: string;
  /** Set true when saving to remove any stored local API key. */
  clearApiKey?: boolean;
  /** Attach COROS MCP tools when the local endpoint accepts OpenAI-style tools. */
  toolsEnabled: boolean;
}

export interface ChatGptConfig {
  /** Optional model id. Empty uses the best model available to the account. */
  model?: string;
  /** Reasoning effort the model should use. Empty = the model's default. */
  effort?: string;
}

export interface OpenRouterConfig {
  /** OpenRouter model slug, such as openrouter/auto or anthropic/claude-sonnet-4. */
  model: string;
  /** True when an encrypted API key is stored; token material is never returned. */
  hasApiKey: boolean;
  /** Optional token used only when saving/testing settings; never returned by get. */
  apiKey?: string;
  /** Set true when saving to remove the stored OpenRouter API key. */
  clearApiKey?: boolean;
}

export interface OpenRouterModelOption {
  id: string;
  name: string;
}

export interface OpenRouterConnectionTest {
  ok: boolean;
  message: string;
  models: OpenRouterModelOption[];
  /** Masked label returned by OpenRouter; never contains the full key. */
  keyLabel?: string;
}

/** Hard cap on custom coach instructions so a pasted document cannot crowd out the coach prompt. */
export const MAX_CUSTOM_COACH_INSTRUCTIONS = 4000;

export interface ChatSettings {
  provider: ChatProvider;
  chatgpt: ChatGptConfig;
  claudeCode: ClaudeCodeConfig;
  geminiCli: GeminiCliConfig;
  antigravity: AntigravityConfig;
  opencode: OpencodeConfig;
  openRouter: OpenRouterConfig;
  local: LocalChatConfig;
  sidebarOpen?: boolean;
  /** When true, show activity/fitness/HR chart cards in the transcript. Default false. */
  visualizationsEnabled?: boolean;
  /** Free-form athlete preferences appended to the coach system prompt. */
  customInstructions?: string;
}

export interface ChatSessionSummary {
  id: string;
  provider: ChatProvider;
  title: string;
  preview: string;
  updatedAt: string;
  createdAt: string;
  messageCount: number;
}

export interface LocalChatConnectionTest {
  ok: boolean;
  message: string;
  normalizedBaseUrl?: string;
  models?: string[];
}

export type LocalChatServerKind = "ollama" | "lmstudio";

export interface LocalChatServerCandidate {
  kind: LocalChatServerKind;
  label: string;
  baseUrl: string;
  ok: boolean;
  models: string[];
  message?: string;
}

export interface LocalChatDiscovery {
  servers: LocalChatServerCandidate[];
}

/** Sign-in state surfaced to the renderer; never includes token material. */
export interface ChatAuthStatus {
  signedIn: boolean;
  /** From the id_token, for display in the header when signed in. */
  email?: string;
  /** Access-token expiry (unix seconds), for debugging/telemetry only. */
  expiresAt?: number;
}

/**
 * OAuth token blob persisted encrypted via safeStorage. Mirrors the Codex
 * "Sign in with ChatGPT" token set. Kept in the main process only.
 */
export interface StoredChatToken {
  access_token: string;
  refresh_token: string;
  id_token?: string;
  /** ChatGPT account id from the id_token's OpenAI auth claim. */
  account_id?: string;
  email?: string;
  /** Unix seconds: now + expires_in at the time of issue/refresh. */
  expires_at: number;
  token_type: string;
}

// ----- COROS MCP (Model Context Protocol) connection -----

export interface CorosMcpTool {
  name: string;
  description?: string;
  inputSchema: Record<string, unknown>;
}

export interface CorosMcpStatus {
  /** A live MCP client session is open. */
  connected: boolean;
  /** OAuth tokens are stored (can reconnect without a browser). */
  authorized: boolean;
  /** Tools discovered from the server. */
  tools: CorosMcpTool[];
}

/** The COROS account CorosLink is signed in with, reused to connect COROS MCP. */
export interface CorosMcpAccount {
  /** Saved account email, filled in on COROS's sign-in page. */
  email?: string;
  /** Region of the Training Hub or Watch Faces session; picks the MCP server. */
  region?: CorosMcpRegion;
}

// ----- Configurable MCP server registry -----

export type McpTransport = "streamable-http";
export type McpAuthType = "oauth" | "bearer" | "none";

export interface McpServerConfig {
  id: string;
  name: string;
  url: string;
  transport: McpTransport;
  authType: McpAuthType;
  scope?: string;
  enabled: boolean;
  /**
   * Built-in (COROS): id immutable, URL limited to COROS's regional endpoints;
   * can be disabled or removed.
   */
  builtin: boolean;
  sortOrder: number;
}

export interface McpServerInput {
  id?: string;
  name: string;
  url: string;
  transport?: McpTransport;
  authType?: McpAuthType;
  scope?: string | null;
  enabled?: boolean;
}

export interface McpServerStatus {
  id: string;
  name: string;
  enabled: boolean;
  connected: boolean;
  /** Auth is satisfied (OAuth tokens stored, or bearer set, or authType none). */
  authenticated: boolean;
  toolCount: number;
  error?: string;
}

// Streaming chat is push-based: `chat:send` kicks off the request and the
// assistant text arrives via these main->renderer events, correlated by
// requestId. Renderers must not await `chat:send` for content.
export interface ChatStreamStart {
  requestId: string;
}

export interface ChatStreamToken {
  requestId: string;
  delta: string;
}

export interface ChatStreamDone {
  requestId: string;
  fullText: string;
  finishReason?: string;
}

export interface ChatStreamError {
  requestId: string;
  message: string;
  /** True when the failure is an expired/invalid session (drop to login gate). */
  authError?: boolean;
}

/**
 * What a turn is doing before the model writes, so a slow first reply (a
 * provider CLI starting, tools connecting) never looks stalled: checking the
 * provider's sign-in, connecting tools, reading training data, then waiting
 * on the model.
 */
export type ChatTurnStage = "provider" | "tools" | "context" | "model";

/**
 * Diagnostic signal about where the answer's data is coming from: the static
 * training snapshot injected into `instructions`, and/or live COROS MCP tool
 * calls the model makes mid-stream.
 */
export type ChatStreamInfo =
  | { requestId: string; kind: "workoutEdit"; preview: StrengthEditPreview }
  | { requestId: string; kind: "corosAction"; preview: CoachCorosActionPreview }
  | { requestId: string; kind: "coachReview"; preview: import("./coachReviewTypes").CoachReviewPreview }
  | { requestId: string; kind: "athleteMemory"; notice: import("./athleteMemoryModel").AthleteMemoryNotice }
  | {
      requestId: string;
      kind: "context";
      /** True when real COROS activity/metrics were injected as a snapshot. */
      snapshotIncluded: boolean;
      /** True when the COROS MCP tool was attached to the request. */
      mcpEnabled: boolean;
    }
  | {
      requestId: string;
      kind: "mcp";
      /** The MCP tool name, when known. */
      tool?: string;
      /** Raw event type, e.g. "response.mcp_call.completed". */
      status: string;
      message?: string;
    }
  | {
      requestId: string;
      kind: "thinking";
      /** Incremental display-safe reasoning/thinking summary from the provider. */
      delta: string;
    }
  | {
      requestId: string;
      kind: "stage";
      stage: ChatTurnStage;
    }
  | {
      requestId: string;
      kind: "planDraft";
      draft: PlanDraftPreview;
    }
  | {
      requestId: string;
      kind: "workoutDelete";
      preview: WorkoutDeletePreview;
    }
  | {
      requestId: string;
      kind: "activityVisual";
      preview: ActivityVisualPreview;
    }
  | {
      requestId: string;
      kind: "fitnessTrend";
      preview: FitnessTrendPreview;
    }
  | {
      requestId: string;
      kind: "hrZoneSummary";
      preview: HrZonePreview;
    }
  | {
      requestId: string;
      kind: "coachChart";
      preview: CoachChartPreview;
    }
  | {
      requestId: string;
      kind: "coachPrompt";
      prompt: CoachInputPrompt;
    };

// ----- Training plan upload (AI coach) -----

export type TrainingLibrarySyncState =
  | "local"
  | "synced"
  | "pending"
  | "conflicted"
  | "failed"
  | "stale";

export type TrainingPlanSource =
  | "coros"
  | "local"
  | "template"
  | "coach";

export type TrainingPlanDifficulty =
  | "beginner"
  | "intermediate"
  | "advanced"
  | "custom";

export type TrainingPlanDestination =
  | "workoutLibrary"
  | "calendar"
  | "localPlan"
  | "nativePlan"
  | "localTemplate"
  | "nativePlanAndCalendar";

export type TrainingPlanEntryKind = "workout" | "rest" | "note";

export interface TrainingPlanPhase {
  id: string;
  name: string;
  startWeek: number;
  endWeek: number;
  kind?: "base" | "build" | "peak" | "taper" | "recovery" | "custom";
}

export interface TrainingPlanEntry {
  id: string;
  kind: TrainingPlanEntryKind;
  weekIndex: number;
  /** Zero-based day within the plan week; undefined places the entry in the holding area. */
  dayIndex?: number;
  sortOrder: number;
  title?: string;
  workout?: PlanWorkoutEntryInput;
  programId?: string;
  remotePlanProgramId?: string;
  /**
   * The full COROS workout (exercises included) this entry came from in a
   * COROS plan. Its `programId` exists only inside that plan, so a copy of the
   * plan schedules this instead. Editing the workout drops it.
   */
  corosProgram?: Record<string, unknown>;
  plannedDurationSeconds?: number;
  plannedDistanceMeters?: number;
  plannedTrainingLoad?: number;
  plannedStrengthSets?: number;
  notes?: string;
}

export interface TrainingPlanGenerationRequest {
  goal: string;
  sports: WorkoutSport[];
  difficulty: TrainingPlanDifficulty;
  weeks: number;
  sessionsPerWeek: number;
  /** ISO date for Day 1 of Week 1. */
  startDate: string;
  /** Monday = 0 through Sunday = 6. */
  availableDayIndexes: number[];
  maxSessionMinutes?: number;
  constraints?: string;
}

export interface TrainingPlanCalendarOccurrence {
  planEntryId: string;
  happenDay: string;
  schedulePlanId: string;
  scheduleIdInPlan: string;
  planProgramId: string;
  pbVersion?: number;
  createdAt: string;
  removedAt?: string;
}

export interface TrainingPlanCalendarFailure {
  planEntryId: string;
  happenDay: string;
  message: string;
  /** True when COROS may have accepted the write but its identity could not be verified. */
  writeMayHaveSucceeded?: boolean;
}

export interface TrainingPlanCalendarInstall {
  id: string;
  startDate: string;
  /** First calendar day written; plan workouts dated earlier were skipped. Absent on older installs (= startDate). */
  fromDate?: string;
  planRevision: string;
  state: "active" | "partial" | "removed";
  lastOperation?: "install" | "remove";
  occurrences: TrainingPlanCalendarOccurrence[];
  failures: TrainingPlanCalendarFailure[];
  createdAt: string;
  updatedAt: string;
}

export interface TrainingPlanDocument {
  id: string;
  remoteId?: string;
  name: string;
  description: string;
  goal: string;
  difficulty: TrainingPlanDifficulty;
  notes: string;
  source: TrainingPlanSource;
  sportMix: WorkoutSport[];
  weekCount: number;
  startDate?: string;
  phases: TrainingPlanPhase[];
  entries: TrainingPlanEntry[];
  calendarInstalls?: TrainingPlanCalendarInstall[];
  tags: string[];
  collectionId?: string;
  favorite: boolean;
  archived: boolean;
  syncState: TrainingLibrarySyncState;
  remoteVersion?: number;
  remoteUpdatedAt?: number;
  lastSyncedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface TrainingPlanCalendarPreviewEntry {
  planEntryId: string;
  name: string;
  happenDay: string;
  sport?: WorkoutSport;
  schedulePlanId?: string;
  scheduleIdInPlan?: string;
  planProgramId?: string;
  pbVersion?: number;
}

export interface TrainingPlanCalendarConflict {
  happenDay: string;
  existing: Array<{
    name: string;
    schedulePlanId: string;
    scheduleIdInPlan: string;
  }>;
}

export interface TrainingPlanCalendarPreview {
  previewId: string;
  operation: "install" | "remove";
  planId: string;
  planName: string;
  planRevision: string;
  startDate: string;
  /** Install only: plan workouts dated before this day stay off the calendar. */
  fromDate?: string;
  entries: TrainingPlanCalendarPreviewEntry[];
  /** Install only: plan workouts dated before fromDate, listed so the preview shows the plan kept its days. */
  skipped?: TrainingPlanCalendarPreviewEntry[];
  conflicts: TrainingPlanCalendarConflict[];
  blockers: string[];
  expiresAt: string;
}

export interface TrainingPlanCalendarMutationResult {
  plan: TrainingPlanDocument;
  scheduledCount: number;
  removedCount: number;
  failures: TrainingPlanCalendarFailure[];
}

export interface TrainingCollection {
  id: string;
  name: string;
  description?: string;
  color?: string;
  createdAt: string;
  updatedAt: string;
}

export interface TrainingWorkoutMetadata {
  programId: string;
  favorite: boolean;
  tags: string[];
  collectionId?: string;
  source: "coros" | "local" | "activity" | "coach";
  syncState: TrainingLibrarySyncState;
  lastUsedAt?: string;
  lastSyncedAt?: string;
  cachedVersion?: string;
}

export interface TrainingLibraryWorkout extends TrainingHubLibraryWorkout {
  favorite: boolean;
  tags: string[];
  collectionId?: string;
  source: TrainingWorkoutMetadata["source"];
  syncState: TrainingLibrarySyncState;
  lastUsedAt?: string;
  lastSyncedAt?: string;
  usedByPlanIds: string[];
  scheduledCount: number;
}

export interface NativeCorosPlanSummary {
  remoteId: string;
  name: string;
  overview: string;
  totalDay: number;
  minWeeks?: number;
  maxWeeks?: number;
  startDay?: string;
  endDay?: string;
  executeStatus?: number;
  inSchedule?: boolean;
  workoutCount: number;
  sportTypes: number[];
  trainingLoad?: number;
  durationSeconds?: number;
  distanceMeters?: number;
  version?: number;
  updateTimestamp?: number;
  syncState: TrainingLibrarySyncState;
  lastSyncedAt?: string;
}

export interface NativeCorosPlanEntity {
  /** Stable occurrence ID supplied by COROS. Distinct from the reusable idInPlan. */
  id?: string;
  idInPlan: string;
  planProgramId?: string;
  happenDay?: string;
  dayNo?: number;
  sortNo?: number;
  sortNoInPlan?: number;
  sortNoInSchedule?: number;
  status?: number;
}

export interface NativeCorosPlanProgram {
  id?: string;
  idInPlan?: string;
  planProgramId?: string;
  name: string;
  overview?: string;
  sportType?: number;
  planDistance?: number;
  planDuration?: number;
  planTrainingLoad?: number;
  planSets?: number;
  exercises?: TrainingHubScheduledExercise[];
}

export interface NativeCorosPlanDetail extends NativeCorosPlanSummary {
  entities: NativeCorosPlanEntity[];
  programs: NativeCorosPlanProgram[];
  weekStages: Array<{
    weekNo: number;
    stage?: number | string;
    planDistance?: number;
    planDuration?: number;
    planTrainingLoad?: number;
  }>;
  /** Lossless payload retained only at the remote adapter boundary. */
  rawPayload: Record<string, unknown>;
}

export interface TrainingPlanWriteCapabilities {
  create: boolean;
  update: boolean;
  duplicate: boolean;
  delete: boolean;
  activate: boolean;
  removeActive: boolean;
  reason?: string;
  verifiedAt?: string;
}

export interface LocalTrainingPlanDeleteResult {
  /** Plan-owned workouts removed from the COROS calendar before the delete. */
  removedCalendarWorkouts: number;
}

/** A native plan running on the calendar: its own instance ID, linked to the library plan by originId. */
export interface ActiveNativeTrainingPlanInstance {
  id: string;
  originId: string;
  startDay?: string;
}

export interface CorosTrainingPlanDeleteResult {
  remoteId: string;
  /** Active calendar instances ended (their upcoming workouts removed) before the delete. */
  endedCalendarPlans: number;
}

export interface TrainingActivityMatch {
  id: string;
  planId?: string;
  planEntryId?: string;
  schedulePlanId: string;
  scheduleIdInPlan: string;
  activityId?: string;
  happenDay: string;
  status:
    | "completed"
    | "partial"
    | "missed"
    | "skipped"
    | "rescheduled"
    | "upcoming";
  confidence?: number;
  manual: boolean;
  plannedDurationSeconds?: number;
  completedDurationSeconds?: number;
  plannedDistanceMeters?: number;
  completedDistanceMeters?: number;
  plannedTrainingLoad?: number;
  completedTrainingLoad?: number;
  updatedAt: string;
}

export interface TrainingLibrarySnapshot {
  workouts: TrainingLibraryWorkout[];
  plans: TrainingPlanDocument[];
  nativePlans: NativeCorosPlanSummary[];
  collections: TrainingCollection[];
  matches: TrainingActivityMatch[];
  cachedAt: string;
  stale: boolean;
  offline: boolean;
  partialFailures: string[];
  nativePlanWrites: TrainingPlanWriteCapabilities;
  /** Library plan remoteId → its active calendar instance. Missing when COROS couldn't be asked. */
  nativePlansOnCalendar?: Record<string, { startDay?: string }>;
}

export interface WorkoutMetadataPatch {
  favorite?: boolean;
  tags?: string[];
  collectionId?: string | null;
  source?: TrainingWorkoutMetadata["source"];
  lastUsedAt?: string;
}

export interface TrainingPlanMetadataPatch {
  favorite?: boolean;
  tags?: string[];
  collectionId?: string | null;
  archived?: boolean;
}

export interface TrainingLibraryDeleteRequest {
  programIds: string[];
  confirmed: boolean;
}

export interface TrainingTrendPoint {
  date: string;
  label: string;
  trainingLoad?: number;
  rpeLoad?: number;
  avgSleepHrv?: number;
  sleepHrvBase?: number;
  rhr?: number;
  sleepMinutes?: number;
  sleepScore?: number;
  trainingLoadRatio?: number;
  staminaLevel?: number;
  vo2max?: number;
  cycleVo2max?: number;
  /** Daily totals from COROS MCP daily health. */
  steps?: number;
  calories?: number;
}

// ----- Coach charts (AI-authored, declarative) -----

/** Daily metric a chart series can bind to; CorosLink resolves the values. */
export type CoachChartMetricKey =
  | "trainingLoad"
  | "rpeLoad"
  | "avgSleepHrv"
  | "sleepHrvBase"
  | "rhr"
  | "sleepScore"
  | "sleepMinutes"
  | "trainingLoadRatio"
  | "staminaLevel"
  | "vo2max"
  | "steps"
  | "calories";

/**
 * Timestamped COROS health readings, averaged per hour over the last 1–7
 * days. A chart binds either daily or intraday metrics, never both.
 */
export type CoachChartIntradayKey =
  | "stress"
  | "heartRate"
  | "spo2"
  | "respiratoryRate";

export type CoachChartSeriesMetric = CoachChartMetricKey | CoachChartIntradayKey;

/** Current-state values a tile can show that have no series behind them. */
export type CoachChartTileOnlyKey = "recoveryPct";
export type CoachChartTileMetric = CoachChartSeriesMetric | CoachChartTileOnlyKey;
export type CoachChartTileStat = "latest" | "avg" | "min" | "max" | "sum";

export type CoachChartWindowKind = "daily" | "intraday" | "static";

/**
 * live: every series and tile is bound, so a pinned copy regenerates itself.
 * partial: bound parts refresh; inline values stay as first rendered.
 * snapshot: nothing is bound, so a pinned copy never changes.
 */
export type CoachChartFreshness = "live" | "partial" | "snapshot";

export type CoachChartSeriesKind = "line" | "area" | "bar";
export type CoachChartAxis = "left" | "right";
export type CoachChartColor =
  | "load"
  | "hrv"
  | "sleep"
  | "rpe"
  | "gold"
  | "blue"
  | "accent"
  | "muted";

export interface CoachChartSeriesSpec {
  label: string;
  kind?: CoachChartSeriesKind;
  axis?: CoachChartAxis;
  color?: CoachChartColor;
  dashed?: boolean;
  /** Bind to a daily or intraday metric over the chart window; resolved by CorosLink. */
  metric?: CoachChartSeriesMetric;
  /** Inline values aligned with the x axis; null marks a gap. */
  values?: (number | null)[];
}

export interface CoachChartRangeSpec {
  /** Start label or date (YYYY-MM-DD / YYYYMMDD), inclusive. */
  from: string;
  /** End label or date, inclusive. */
  to: string;
  label?: string;
}

export interface CoachChartTileSpec {
  label: string;
  /** Static text; required unless `metric` is set. */
  value?: string;
  caption?: string;
  /** Bind the value to a metric so pinned copies refresh it. */
  metric?: CoachChartTileMetric;
  /** How the chart window reduces to one number. Default latest. */
  stat?: CoachChartTileStat;
  /** Unit suffix for bound values; each metric has a sensible default. */
  unit?: string;
}

/** Tile as drawn: bound tiles carry the value CorosLink resolved. */
export interface CoachChartResolvedTile extends CoachChartTileSpec {
  value: string;
}

/** What the model sends to render_chart. */
export interface CoachChartSpec {
  title: string;
  subtitle?: string;
  /** Window for bound metrics: 7–90 days (default 30) for daily, 1–7 (default 1) for intraday. */
  days?: number;
  /** X-axis labels for inline-only charts. Ignored when a series is bound. */
  labels?: string[];
  series: CoachChartSeriesSpec[];
  ranges?: CoachChartRangeSpec[];
  tiles?: CoachChartTileSpec[];
  leftAxisLabel?: string;
  rightAxisLabel?: string;
  note?: string;
}

export interface CoachChartResolvedSeries {
  key: string;
  label: string;
  kind: CoachChartSeriesKind;
  axis: CoachChartAxis;
  color: CoachChartColor;
  dashed: boolean;
  metric?: CoachChartSeriesMetric;
  values: (number | null)[];
}

export interface CoachChartResolvedRange {
  fromIndex: number;
  toIndex: number;
  label?: string;
}

/** Fully resolved chart the renderer can draw without further lookups. */
export interface CoachChartPreview {
  previewId: string;
  spec: CoachChartSpec;
  labels: string[];
  /** YYYYMMDD per point when the x axis is a date window. */
  dates?: string[];
  /** ISO hour start per point when the x axis is intraday. */
  times?: string[];
  series: CoachChartResolvedSeries[];
  ranges: CoachChartResolvedRange[];
  tiles: CoachChartResolvedTile[];
  resolvedAt: string;
  /** True when at least one series or tile is bound and can be refreshed. */
  live: boolean;
  freshness: CoachChartFreshness;
  /** Window the bound parts were resolved over; a refresh re-runs the same window ending now. */
  window: { kind: CoachChartWindowKind; days: number };
}

export interface PinnedCoachChart {
  id: string;
  preview: CoachChartPreview;
  pinnedAt: string;
  /** Set when a newer rendering replaced this pin in place. */
  updatedAt?: string;
}

export interface PinCoachChartResult {
  pinned: PinnedCoachChart;
  /** True when an existing pin with the same title was replaced instead of adding a second one. */
  replaced: boolean;
}

export interface ActivityVisualLapPoint {
  index: number;
  avgHr?: number;
  maxHr?: number;
  distance?: number;
  duration?: number;
  pace?: number;
}

export interface ActivityVisualHrSection {
  chartKind: "series" | "laps";
  series?: TrainingHubActivitySeriesPoint[];
  laps?: ActivityVisualLapPoint[];
}

export interface ActivityVisualPreview {
  previewId: string;
  activityId: string;
  sportType?: number;
  name?: string;
  startTime?: string;
  avgHr?: number;
  maxHr?: number;
  sections: {
    hr?: ActivityVisualHrSection;
    pace?: { series: TrainingHubActivitySeriesPoint[] };
    power?: { series: TrainingHubActivitySeriesPoint[] };
    elevation?: { points: TrainingHubTrackPoint[] };
    laps?: ActivityVisualLapPoint[];
  };
}

/** @deprecated Legacy persisted shape — migrated to ActivityVisualPreview */
export interface ActivityHrTrendLapPoint {
  index: number;
  avgHr?: number;
  maxHr?: number;
  distance?: number;
}

/** @deprecated Legacy persisted shape — migrated to ActivityVisualPreview */
export interface ActivityHrTrendPreview {
  previewId: string;
  activityId: string;
  name?: string;
  startTime?: string;
  avgHr?: number;
  maxHr?: number;
  chartKind: "series" | "laps";
  series?: TrainingHubActivitySeriesPoint[];
  laps?: ActivityHrTrendLapPoint[];
}

export interface FitnessTrendPreview {
  previewId: string;
  trendPoints: TrainingTrendPoint[];
}

export interface HrZoneEntry {
  index: number;
  label: string;
  percent: number;
  value: number;
}

export interface HrZonePreview {
  previewId: string;
  metric: "time" | "distance" | "trainingLoad";
  zones: HrZoneEntry[];
  lthrZones: TrainingHubThresholdZone[];
}

export interface PlanDraftPreviewEntry {
  key: string;
  name: string;
  sport?: WorkoutSport;
  scheduleDate?: string;
  volume?: string;
  saveToLibrary: boolean;
  workoutType: string;
  stepsSummary?: string;
  /** Canonical workout input used to reformat previews when units change. */
  source?: PlanWorkoutEntryInput;
}

export interface PlanDraftPreview {
  draftId: string;
  /** Distinguishes a multi-workout plan from a reusable one-off workout. */
  artifactType?: "plan" | "workout";
  name: string;
  summary: string;
  entries: PlanDraftPreviewEntry[];
  conflicts: string[];
  warnings: string[];
  uploadedAt?: number;
  uploadResult?: {
    workoutsScheduled: number;
    workoutsCreated: number;
    destination?: TrainingPlanDestination;
    localPlanId?: string;
    groupedPlanCreated?: boolean;
  };
}

export interface PlanWorkoutEntryInput {
  key: string;
  name: string;
  description?: string;
  /** Structured-workout sport. Omitted legacy drafts are treated as Run. */
  sport?: WorkoutSport;
  sport_options?: WorkoutSportOptions;
  steps?: RunWorkoutStepInput[];
  distance_km?: number;
  schedule_date?: string;
  sort_no?: number;
  save_to_library?: boolean;
}

export type WorkoutSport =
  | "run"
  | "trailRun"
  | "bike"
  | "swim"
  | "strength"
  | "xcSki"
  | "indoorClimb"
  | "bouldering"
  | "hyrox";

export type WorkoutHeartRateBasis = "maxHr" | "reserve" | "lthr";
export type WorkoutHeartRatePreset =
  | "recovery"
  | "warmUp"
  | "fatBurn"
  | "aerobicEndurance"
  | "aerobicPower"
  | "threshold"
  | "anaerobicEndurance"
  | "anaerobicPower"
  | "anaerobic";
export type WorkoutPacePreset =
  | "recovery"
  | "aerobicEndurance"
  | "aerobicPower"
  | "threshold"
  | "anaerobicEndurance"
  | "anaerobicPower";
export type WorkoutFtpPreset =
  | "recovery"
  | "aerobicEndurance"
  | "aerobicPower"
  | "threshold"
  | "anaerobicEndurance"
  | "anaerobicPower"
  | "sprint";
export type WorkoutRunningPowerPreset =
  | "easy"
  | "moderate"
  | "threshold"
  | "interval"
  | "repetition";
export type WorkoutSwimStroke =
  | "freestyle"
  | "breaststroke"
  | "backstroke"
  | "butterfly"
  | "mix"
  | "individualMedley"
  | "drills"
  | "notSet";
export type WorkoutClimbSystem =
  | "yds"
  | "french"
  | "uiaa"
  | "ewbank"
  | "vScale"
  | "font";

type WorkoutPercentPresetOrRange<TPreset extends string> =
  | { preset: TPreset; lowPercent?: never; highPercent?: never }
  | { preset?: never; lowPercent: number; highPercent: number };

export type WorkoutIntensityInput =
  | { type: "none" }
  | { type: "heartRate"; lowBpm: number; highBpm: number }
  | ({ type: "heartRatePercent"; basis: WorkoutHeartRateBasis; zoneId?: number } &
      WorkoutPercentPresetOrRange<WorkoutHeartRatePreset>)
  | {
      type: "pace";
      lowSecondsPerKm: number;
      highSecondsPerKm: number;
      displayUnit: "km" | "mi";
    }
  | {
      type: "effortPace";
      lowSecondsPerKm: number;
      highSecondsPerKm: number;
      displayUnit: "km" | "mi";
    }
  | ({ type: "thresholdPacePercent"; zoneId?: number } &
      WorkoutPercentPresetOrRange<WorkoutPacePreset>)
  | ({ type: "effortPacePercent"; zoneId?: number } &
      WorkoutPercentPresetOrRange<WorkoutPacePreset>)
  | ({ type: "ftpPercent"; zoneId?: number } &
      WorkoutPercentPresetOrRange<WorkoutFtpPreset>)
  | {
      type: "power";
      lowWatts: number;
      highWatts: number;
      preset?: never;
      zoneId?: never;
    }
  | {
      type: "power";
      preset: WorkoutRunningPowerPreset;
      zoneId?: number;
      lowWatts?: never;
      highWatts?: never;
    }
  | { type: "speed"; low: number; high: number; unit: "km/h" | "mph" }
  | { type: "cadence"; low: number; high: number; unit: "spm" | "rpm" }
  | { type: "swimStroke"; stroke: WorkoutSwimStroke }
  | { type: "weight"; mode: "bodyweight" }
  | { type: "weight"; mode: "weight"; value: number; unit: "kg" | "lb" }
  | { type: "rpe"; value: number }
  | {
      type: "climbGrade";
      system: WorkoutClimbSystem;
      relativeToOnsight: number;
      absoluteGrade?: never;
    }
  | {
      type: "climbGrade";
      system: WorkoutClimbSystem;
      absoluteGrade: string;
      relativeToOnsight?: never;
    }
  /** @deprecated Read compatibility for editor drafts created before typed HR bases. */
  | {
      type: "lthrPercent";
      lowPercent: number;
      highPercent: number;
      zoneId?: number;
    };

export interface WorkoutSportOptions {
  poolLength?: { value: number; unit: "m" | "yd" };
  gradingSystem?: WorkoutClimbSystem;
}

export type RunWorkoutCreateStepKind =
  | "warmup"
  | "training"
  | "rest"
  | "cooldown"
  | "interval"
  | "sendOff";

export type RunWorkoutCreateTargetType =
  | "time"
  | "distance"
  | "load"
  | "hrRecovery"
  | "open"
  | "reps"
  | "elevationGain"
  | "routes";

export interface RunWorkoutCreateStep {
  kind: RunWorkoutCreateStepKind;
  name?: string;
  target_type?: RunWorkoutCreateTargetType;
  target_distance_meters?: number;
  target_duration_seconds?: number;
  target_load?: number;
  target_hr_recovery_bpm?: number;
  target_reps?: number;
  target_elevation_gain_meters?: number;
  target_routes?: number;
  /** Send-off window used by Pool Swim package intervals. */
  send_off_seconds?: number;
  /** Typed intensity is authoritative. Legacy raw fields remain read-compatible. */
  intensity?: WorkoutIntensityInput;
  /** COROS strength/HYROX exercise identity or uniquely resolvable name. */
  exercise_id?: string;
  exercise_name?: string;
  exercise_kind?: number;
  pace?: string;
  intensity_type?: number;
  intensity_value?: number;
  intensity_value_extend?: number;
  intensity_display_unit?: number;
  intensity_multiplier?: number;
  intensity_custom?: number;
  hr_type?: number;
  is_intensity_percent?: boolean;
  intensity_percent?: number;
  intensity_percent_extend?: number;
  rest_type?: number;
  rest_value?: number;
  sets?: number;
  overview?: string;
  target_value?: number;
  target_display_unit?: number;
}

export interface RunWorkoutCreateRepeatGroup {
  repeat: number;
  name?: string;
  steps: RunWorkoutCreateStep[];
  rest_type?: number;
  rest_value?: number;
  overview?: string;
}

export type RunWorkoutStepInput =
  | RunWorkoutCreateStep
  | RunWorkoutCreateRepeatGroup;

export type WorkoutCreateStep = RunWorkoutCreateStep;

export interface CorosTrainingPlanDraftInput {
  name: string;
  workouts: PlanWorkoutEntryInput[];
}

export interface UploadPlanResultEntry {
  key: string;
  name: string;
  date?: string;
  programId?: string;
  scheduled: boolean;
  savedToLibrary: boolean;
}

export interface UploadPlanResult {
  planName: string;
  workoutsCreated: number;
  workoutsScheduled: number;
  entries: UploadPlanResultEntry[];
  destination?: TrainingPlanDestination;
  localPlanId?: string;
  nativePlanId?: string;
  groupedPlanCreated?: boolean;
  remoteWrites?: string[];
}

export interface TrainingHubScheduledWorkoutEntry {
  /** Calendar presentation saved locally for this scheduled occurrence. */
  calendarEvent?: import("./calendarSyncTypes").CalendarWorkoutEvent;
  planId: string;
  idInPlan: string;
  planProgramId: string;
  happenDay: string;
  name: string;
  programId?: string;
  sportType?: number;
  sortNo?: number;
  volume?: string;
  trainingLoad?: number;
  exercises?: TrainingHubScheduledExercise[];
  /** The workout's description as its coach wrote it (the program's `overview`), when it has one. */
  description?: string;
  /** Raw program payload from schedule/query — required to re-add the workout when rescheduling. */
  rawProgram?: Record<string, unknown>;
  /**
   * The activity COROS itself credited to this workout (`entity.sportData`).
   * COROS only links one when the workout was started from the plan; it never
   * pairs a freestyle activity, and neither does CorosLink.
   */
  corosActivity?: {
    activityId?: string;
    /** Epoch seconds, for when `labelId` is missing. */
    startTime?: number;
    /** `entity.completeRate`, 1 = 100% of plan. */
    completeRate?: number;
  };
}

/** A plan↔activity link the user made in CorosLink (local only — COROS has no API for it). */
export interface ManualActivityLink {
  planId: string;
  idInPlan: string;
  happenDay: string;
  /** Undefined = the user said no activity belongs to this workout. */
  activityId?: string;
}

export interface TrainingHubLibraryWorkout {
  id: string;
  name: string;
  sportType?: number;
  volume?: string;
  trainingLoad?: number;
  createTimestamp?: number;
}

export interface WorkoutExerciseOption {
  id: string;
  name: string;
  exerciseKind?: number;
  thumbnailUrl?: string;
  media?: WorkoutExerciseMedia[];
}

export interface WorkoutExerciseMedia {
  coverUrl?: string;
  videoUrl?: string;
}

export type WorkoutEditRef =
  | {
      kind: "scheduled";
      happenDay: string;
      planId: string;
      idInPlan: string;
      planProgramId: string;
    }
  | { kind: "library"; programId: string };

export type RunWorkoutEditorStepKind =
  | "warmup"
  | "training"
  | "rest"
  | "cooldown"
  | "sendOff";

export type RunWorkoutEditorTarget =
  | { type: "time"; seconds: number }
  | { type: "distance"; meters: number }
  | { type: "load"; load: number }
  | { type: "hrRecovery"; bpm: number }
  | { type: "open" }
  | { type: "reps"; count: number }
  | { type: "elevationGain"; meters: number }
  | { type: "routes"; count: number };

export type RunWorkoutEditorIntensity = WorkoutIntensityInput;

export interface RunWorkoutEditorStep {
  id: string;
  sourceExerciseId?: string;
  nodeType: "step";
  kind: RunWorkoutEditorStepKind;
  name: string;
  target: RunWorkoutEditorTarget;
  intensity: RunWorkoutEditorIntensity;
  exerciseId?: string;
  exerciseName?: string;
  exerciseKind?: number;
  /** Number of sets for a standalone Strength exercise. */
  sets?: number;
  /** COROS recovery mode used between sets. Strength uses timed rest (1). */
  restType?: number;
  /** Recovery duration between sets, in seconds. */
  restValue?: number;
  /** Optional per-step instructions. COROS localization keys are not exposed here. */
  overview?: string;
  sendOffSeconds?: number;
  editable: boolean;
  unsupportedReason?: string;
}

export interface RunWorkoutEditorRepeatGroup {
  id: string;
  sourceExerciseId?: string;
  nodeType: "repeat";
  name: string;
  repeat: number;
  steps: RunWorkoutEditorStep[];
  editable: boolean;
  unsupportedReason?: string;
}

export type RunWorkoutEditorNode =
  | RunWorkoutEditorStep
  | RunWorkoutEditorRepeatGroup;

export interface RunWorkoutEditorDraft {
  name: string;
  overview: string;
  sportType: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;
  sport: WorkoutSport;
  sportOptions?: WorkoutSportOptions;
  nodes: RunWorkoutEditorNode[];
}

export interface WorkoutZone {
  index: number;
  id: number;
  key: string;
  label: string;
  lowPercent: number;
  highPercent: number;
  lowBpm?: number;
  highBpm?: number;
}

/** @deprecated Use WorkoutZone. */
export type WorkoutLthrZone = WorkoutZone;

export interface WorkoutEditorContext {
  distanceUnit: "metric" | "imperial";
  paceUnit: "km" | "mi";
  lthrBpm?: number;
  maxHr?: number;
  restingHr?: number;
  thresholdPaceSecondsPerKm?: number;
  ftp?: number;
  criticalPower?: number;
  zones: Partial<Record<
    "maxHr" | "reserve" | "lthr" | "thresholdPace" | "ftp" | "runningPower",
    WorkoutZone[]
  >>;
  lthrZones: WorkoutLthrZone[];
  defaultPoolLength: { value: number; unit: "m" | "yd" };
  climbSystems: Partial<Record<"indoorClimb" | "bouldering", WorkoutClimbSystem>>;
}

export interface WorkoutEditorDocument {
  ref: WorkoutEditRef;
  revision: string;
  draft: RunWorkoutEditorDraft;
  context: WorkoutEditorContext;
  canEdit: boolean;
  unsupportedReason?: string;
}

export interface WorkoutEditPreview {
  durationSeconds?: number;
  distanceMeters?: number;
  trainingLoad?: number;
  baseFitness?: number;
  loadImpact?: number;
  intensityTrendPercent?: number;
}

export interface WorkoutEditSaveResult {
  verified: boolean;
  warning?: string;
  document: WorkoutEditorDocument;
}

export interface DeleteWorkoutResult {
  removedFromSchedule: boolean;
  removedFromLibrary: boolean;
  workoutName?: string;
  scheduleDate?: string;
  programId?: string;
  message: string;
}

/** One line of a reschedule card: a move when newScheduleDate is set, otherwise a removal. */
export interface WorkoutRescheduleChange {
  workoutName: string;
  /** YYYY-MM-DD */
  scheduleDate: string;
  newScheduleDate?: string;
}

export interface WorkoutDeletePreview {
  requestId: string;
  /** Absent on delete cards. A move re-adds the workout on newScheduleDate, then removes the original. */
  action?: "delete" | "move";
  target: "scheduled" | "library" | "both";
  workoutName?: string;
  scheduleDate?: string;
  programId?: string;
  /** Move only: the day the workout goes to (YYYY-MM-DD). */
  newScheduleDate?: string;
  /** Move only: the workout on newScheduleDate that trades places with this one. */
  swapWorkoutName?: string;
  /** reschedule_workouts: every workout the card changes, in the order they run. */
  changes?: WorkoutRescheduleChange[];
  summary: string;
  /** Absent on cards staged before approvals were shared across devices: pending. */
  state?: "pending" | "deleted" | "moved" | "failed";
  /** COROS's result, or why the delete failed. */
  message?: string;
}

/** One step of a COROS workout as the Coach proposed it, already formatted for display. */
export interface CoachCorosActionStep {
  kind: "warmup" | "training" | "recovery" | "cooldown";
  label: string;
  target: string;
  intensity?: string;
  /** Bar magnitude: meters for distance targets, seconds for time targets. */
  magnitude?: number;
  magnitudeType?: "distance" | "time";
}

export type CoachCorosActionStructure =
  | CoachCorosActionStep
  | { repeats: number; steps: CoachCorosActionStep[] };

/** A workout inside a staged COROS action, for the detailed card. */
export interface CoachCorosActionWorkout {
  name: string;
  description?: string;
  sport?: WorkoutSport;
  sportLabel: string;
  /** Zero-based day offset inside a training plan. */
  dayNo?: number;
  steps: CoachCorosActionStructure[];
}

export interface CoachCorosActionPreview {
  requestId: string;
  title: string;
  summary: string;
  destination: "Workout Library" | "Calendar" | "Training Plan";
  date?: string;
  details: string[];
  createdAt: number;
  state: "pending" | "saving" | "saved" | "uncertain";
  message?: string;
  /** Sport of the first workout in the request, for the Coach creations list icon. */
  sport?: WorkoutSport;
  /** Structured workouts behind `details`, for the detailed card (absent on older entries). */
  workouts?: CoachCorosActionWorkout[];
}

/** Persisted coach timeline entry (messages plus inline action cards). */
export type PersistedChatEntry =
  | { kind: "workoutEdit"; preview: StrengthEditPreview }
  | { kind: "corosAction"; preview: CoachCorosActionPreview }
  | { kind: "coachReview"; preview: import("./coachReviewTypes").CoachReviewPreview }
  | { kind: "athleteMemory"; notice: import("./athleteMemoryModel").AthleteMemoryNotice }
  | PersistedChatMessageEntry
  | { kind: "coachPrompt"; prompt: CoachInputPrompt }
  | { kind: "planDraft"; draft: PlanDraftPreview }
  | { kind: "workoutDelete"; preview: WorkoutDeletePreview }
  | { kind: "activityVisual"; preview: ActivityVisualPreview }
  | { kind: "activityHrTrend"; preview: ActivityHrTrendPreview }
  | { kind: "fitnessTrend"; preview: FitnessTrendPreview }
  | { kind: "hrZoneSummary"; preview: HrZonePreview }
  | { kind: "coachChart"; preview: CoachChartPreview };

export interface IntervalsStatus {
  connected: boolean;
  athleteId?: string;
}

export interface IntervalsActivity {
  intervalsId: string;
  name: string;
  startEpochMs: number;
  movingSec: number;
  distanceM: number;
  type: string;
  fileExt: "fit" | "tcx" | "unknown";
}

export interface IntervalsActivityWithStatus extends IntervalsActivity {
  onCoros: boolean;
}

export interface ManualActivityInput {
  sport: "run" | "bike" | "other";
  startTimeIso: string;
  durationSec: number;
  distanceM: number;
  calories?: number;
  avgHr?: number;
}

export type AudiobookStatus = "converting" | "ready" | "failed";

export type AudiobookSplitMode = "minutes" | "chapters";

export interface AudiobookSplitOptions {
  mode: AudiobookSplitMode;
  /** Part length for "minutes", and the fallback when a book has no chapters. */
  minutes: number;
}

export interface AudiobookPart {
  /** 1-based position; parts must reach the watch in this order. */
  index: number;
  /** File name, shared by the local copy and the copy on the watch. */
  name: string;
  sizeBytes: number;
  durationSeconds: number;
  /** Source chapter title when the book was split by chapter. */
  chapterTitle?: string;
  /** Whether a file with this name is currently in the watch Music folder. */
  onWatch: boolean;
}

export interface Audiobook {
  id: string;
  title: string;
  author?: string;
  sourcePaths: string[];
  createdAt: string;
  status: AudiobookStatus;
  error?: string;
  split: AudiobookSplitOptions;
  /** Set when the requested split could not be used, e.g. no chapters found. */
  splitNote?: string;
  durationSeconds: number;
  sizeBytes: number;
  parts: AudiobookPart[];
  /**
   * First part still to play (1-based). Parts before it were listened to:
   * they were removed from the watch and are not sent again.
   */
  resumePart: number;
  /** Where a downloaded book came from; absent for imported files. */
  source?: AudiobookSource;
}

/** A chapter as the conversion would see it, before anything is converted. */
export interface AudiobookDraftChapter {
  title?: string;
  startSeconds: number;
  durationSeconds: number;
}

/**
 * Files chosen for import, read but not converted. The paths stay in the main
 * process; the renderer confirms a draft by id with the split it wants.
 */
export interface AudiobookDraft {
  id: string;
  title: string;
  author?: string;
  durationSeconds: number;
  fileCount: number;
  /** Where chapter cuts come from: the file's chapter marks, one per joined file, or nowhere. */
  chapterSource: "marks" | "files" | "none";
  chapters: AudiobookDraftChapter[];
}

export interface AudiobookSource {
  /** A LibriVox recording, or one podcast episode split into parts. */
  kind: "librivox" | "podcast";
  identifier: string;
  pageUrl: string;
  coverUrl?: string;
}

/** A public-domain LibriVox recording, as listed or searched. */
export interface FreeAudiobook {
  /** Internet Archive identifier of the recording. */
  identifier: string;
  title: string;
  author?: string;
  language?: string;
  runtimeSeconds?: number;
  downloads?: number;
  coverUrl: string;
  pageUrl: string;
}

export interface FreeAudiobookSection {
  name: string;
  title: string;
  url: string;
  sizeBytes?: number;
  durationSeconds?: number;
  sha1?: string;
}

export interface FreeAudiobookDetail extends FreeAudiobook {
  description?: string;
  sections: FreeAudiobookSection[];
  totalBytes: number;
}

export interface AudiobookProgress {
  id: string;
  phase: "downloading" | "converting" | "transferring";
  /** 0..1 progress across the whole book. */
  progress: number;
  message: string;
}

export interface AudiobookTransferResult {
  copied: number;
  skipped: number;
  watch: WatchStatus;
}

export interface AudiobookContinueResult {
  book: Audiobook;
  /** Earlier parts removed from the watch. */
  removed: number;
  watch: WatchStatus;
}
