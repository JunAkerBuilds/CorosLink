import { NATIVE_DATA_CONFIG_KEYS } from "./watchfaceNativeCatalog";
import crypto from "node:crypto";
import { annotateDiagnosticRequest } from "./diagnosticsLog";
import fs from "node:fs";
import path from "node:path";
import { app, nativeImage, safeStorage } from "electron";
import { deleteSettings, getSetting, setSetting } from "./database";
import {
  clearStoredCorosCredentials,
  getStoredCorosCredentials,
  hashCorosPassword,
  storeCorosCredentials
} from "./corosCredentialStore";
import { createStoreZip } from "./zipStore";
import { imageDimensions } from "./watchfaceAutomationAssets";
import {
  decodeProtobufGeneric,
  decodeWeatherMessage,
  decodeWeatherStruct,
  summarizeForecast,
  type WeatherForecastSummary,
  type WeatherStructReport
} from "./corosWeatherDecode";
import { ARCHIVE_FIT_TRIGGER_BYTES, fitWatchfaceArchiveSize } from "./watchfaceArchiveFit";
import { recoverCompiledCorosWatchface } from "./corosCompiledWatchface";
import { parseCorosFaceMagic } from "./corosBinLayout";
import { fitGeneratedWatchfaceFontRects } from "./watchfaceExportFontBounds";
import { finalizeWatchfaceDeviceLayout, restoreWatchfaceDateLayout } from "./watchfaceDeviceLayout";
import { convertWatchfaceEntries, type WatchfaceConversionEntry, prepareRecoveredWatchfaceExport, normalizeConversionPath, RETAINED_AOD_CONFIG } from "./watchfaceArchiveConversion";
import { standardizeWatchfacePackage } from "./watchfaceDistribution";
import { getWatchfaceTarget, watchfaceTargetsForMagic, type WatchfaceTarget } from "./watchfaceTargets";
import { WATCHFACE_TEMPLATE_SNAPSHOT } from "./watchfaceCatalogSnapshot";
import {
  COROS_BLE_LOGIN_KEY_SETTING, COROS_BLE_IMPORTED_KEY_SETTING, COROS_WATCH_KEY_CHECK_SETTING, corosBleLoginKeyId, decodeCorosBleLoginKey,
  findCorosLoginKeys, maskCorosEmail, readWatchKeyCheck, sameCorosBleLoginKey, summarizeCorosBleLoginKey, type CorosBleLoginKey
} from "./corosBleLoginKey";
import { formatWatchKeyCheckReport } from "./corosWatchKeyCheckReport";
import { openWatchKeyBackup, sealWatchKeyBackup } from "./corosWatchKeyBackup";
import type {
  CorosWatchfaceArchive,
  CorosWatchfaceArchiveSizeFit,
  CorosWatchfaceConversionInput,
  CorosWatchfaceConversionResult,
  CorosWatchfaceArtwork,
  CorosWatchfaceAssetReplacement,
  CorosWatchfaceConfigOverride,
  CorosWatchfaceConfigTextFile,
  CorosWatchfaceCreatorInput,
  CorosWatchfaceExistingShareInput,
  CorosWatchfacePublishInput,
  CorosWatchfaceProject,
  CorosWatchfaceProjectExportInput,
  CorosWatchfacePreviewAnimation,
  CorosWatchfaceProjectSaveInput,
  CorosWatchfaceProjectListOptions,
  CorosWatchfaceProjectSummary,
  CorosWatchfaceRegion,
  CorosWatchfaceResolutionDetails,
  CorosWatchfaceShareImport,
  CorosWatchfaceShareLink,
  CorosWatchfaceSpriteFile,
  CorosWatchfaceSpriteFolder,
  CorosWatchfaceStatus,
  CorosWatchKeySummary,
  CorosWatchKeyCheckResult,
  CorosWatchKeyCheckServer,
  CorosWatchfaceTemplateAsset,
  CorosWatchfaceTemplateAssetOptions,
  CorosWatchfaceTemplateDetails,
  CorosWatchfaceTheme,
  CorosWatchfaceThemeCatalog,
  CorosWatchfaceThemeDownload,
  CorosWatchfaceThemeDownloadInput,
  CorosWatchfaceThemeCacheEntry,
  CorosWatchfaceThemeListInput,
  CorosBatteryQueryInput,
  CorosBatteryReport,
  CorosBatteryUsageDetail,
  CorosBatteryUsageGroup,
  CorosBatteryDay,
  CorosGear,
  CorosGearCatalog,
  CorosGearSaveInput,
  CorosGearSupportedInfo,
  CorosGearType,
  CorosPairedDevice,
  WatchModelId
} from "./types";
import { qrCodeDataUrl } from "./qrCode";

// COROS accounts are region-bound: a mobile session is only valid on the host
// its account was registered on. Hitting the wrong host returns "Account is not
// registered", so the region is chosen at login and persisted with the session.
const MOBILE_API_BASE_URLS: Record<CorosWatchfaceRegion, string> = {
  eu: "https://apieu.coros.com/coros",
  us: "https://api.coros.com/coros",
  cn: "https://apicn.coros.com/coros",
  // Asia-Pacific accounts (India, Singapore, …). Their watch key comes from here:
  // another host may sign them in but hands out a key the watch doesn't hold.
  sg: "https://apisg.coros.com/coros"
};
const MOBILE_API_HOSTNAMES: Record<CorosWatchfaceRegion, string> = {
  eu: "apieu.coros.com",
  us: "api.coros.com",
  cn: "apicn.coros.com",
  sg: "apisg.coros.com"
};
const DEFAULT_WATCHFACE_REGION: CorosWatchfaceRegion = "us";
const COROS_CONFIG_DELETE_VALUE = "__COROSLINK_DELETE_CONFIG_KEY__";

function normalizeWatchfaceRegion(value: unknown): CorosWatchfaceRegion {
  return value === "eu" || value === "us" || value === "cn" || value === "sg"
    ? value
    : DEFAULT_WATCHFACE_REGION;
}

function mobileApiBaseUrl(region: CorosWatchfaceRegion | undefined): string {
  return MOBILE_API_BASE_URLS[region ?? DEFAULT_WATCHFACE_REGION];
}

// Countries whose COROS accounts are usually on the Asia-Pacific (Singapore) host.
const ASIA_PACIFIC_COUNTRIES = new Set([
  "IN", "BD", "LK", "NP", "PK", "SG", "MY", "TH", "ID", "PH", "VN", "KH", "MM", "LA", "BN"
]);

/** Best-guess region for the login form, from the Training Hub session or locale. */
function suggestWatchfaceRegion(): CorosWatchfaceRegion {
  const trainingHubBaseUrl = getSetting("trainingHub.baseUrl") ?? "";
  if (trainingHubBaseUrl.includes("teameuapi")) {
    return "eu";
  }
  if (trainingHubBaseUrl.includes("teamcnapi")) {
    return "cn";
  }
  if (trainingHubBaseUrl.includes("teamsgapi")) {
    return "sg";
  }
  if (trainingHubBaseUrl.includes("teamapi")) {
    return "us";
  }
  const country =
    Intl.DateTimeFormat().resolvedOptions().locale.match(/[-_]([A-Z]{2})\b/)?.[1] ?? "";
  if (["CN", "HK", "MO", "TW"].includes(country)) {
    return "cn";
  }
  if (ASIA_PACIFIC_COUNTRIES.has(country)) {
    return "sg";
  }
  if (country && !["US", "CA", "MX"].includes(country)) {
    return "eu";
  }
  return DEFAULT_WATCHFACE_REGION;
}
const MOBILE_APP_KEY = "3475792298363620";
const MOBILE_LOGIN_IV = "weloop3_2015_03#";
const MOBILE_VERSION_CODE = "407081000";
const MOBILE_APP_VERSION = 1125929972137984;
const MOBILE_USER_SETTING_SCOPE = "CAEQARgBIAEoATABOAFAAQ==";
const API_SUCCESS = "0000";
const MAX_OFFICIAL_ARCHIVE_BYTES = 25 * 1024 * 1024;
// COROS answers 9021 "The file size exceeds limit" above this. Measured
// 2026-10-26: 10,485,760 bytes saved, one byte more was refused.
const MAX_COROS_UPLOAD_BYTES = 10 * 1024 * 1024;
const MAX_ARCHIVE_BYTES = 100 * 1024 * 1024;
const MAX_INFO_BYTES = 1024 * 1024;
const MAX_SHARE_PAGE_BYTES = 1024 * 1024;
const MAX_ARTWORK_BYTES = 10 * 1024 * 1024;
const MAX_PROJECT_BYTES = 60 * 1024 * 1024;
/** The website's animation layers (see CorosWatchfacePreviewAnimation), on top of the design. */
const MAX_PREVIEW_ANIMATION_BYTES = 16 * 1024 * 1024;
const MAX_PROJECT_MANIFEST_BYTES = MAX_PROJECT_BYTES + MAX_PREVIEW_ANIMATION_BYTES + 64 * 1024;
const MAX_PROJECT_PACKAGE_BYTES = 100 * 1024 * 1024;
const MAX_PROJECT_PACKAGE_EXPANDED_BYTES = 130 * 1024 * 1024;
const MAX_PROJECT_PACKAGE_FILES = 100;
const MAX_ARCHIVE_EXPANDED_BYTES = 200 * 1024 * 1024;
// Styled faces retain the template assets alongside separate Current/AOD
// sprite sets at each resolution. Bound their count independently of bytes.
const MAX_ARCHIVE_FILES = 15_000;
const MAX_ARCHIVE_ENTRY_BYTES = 5 * 1024 * 1024;
const CREATOR_CANVAS_SIZE = 800;
// Current + AOD data layers, fonts and weather sprites across four resolutions.
const MAX_SPRITE_REPLACEMENTS = 4096;
const MAX_SPRITE_BYTES = 2 * 1024 * 1024;
const MAX_TEMPLATE_ASSET_BYTES = 5 * 1024 * 1024;
const MAX_TOTAL_SPRITE_BYTES = 20 * 1024 * 1024;
const MAX_TEMPLATE_ASSET_REQUESTS = 800;
const MAX_CONFIG_OVERRIDE_FILES = 8;
const MAX_CONFIG_OVERRIDE_KEYS = 512;
const MAX_CONFIG_TEXT_REPLACEMENTS = 8;
const PROJECT_PREVIEW_FILE_NAME = "preview.png";
// Small per-project sidecar so listing never re-parses multi-MB manifests.
const PROJECT_SUMMARY_FILE_NAME = "summary.json";
const PROJECT_LIST_CONCURRENCY = 4;
const THEME_CATALOG_CACHE_DIRECTORY = "watchface-catalog-cache";
const THEME_PACKAGE_CACHE_DIRECTORY = "watchface-package-cache";
const MAX_CACHED_THEME_PACKAGES = 150;
const CONFIG_TEXT_PATH_PATTERN = /^watchface_\d{3,4}x\d{3,4}\/(?:AOD)?config\.txt$/i;
const CONFIG_KEY_PATTERN = /^[a-z0-9_]{1,64}$/i;
const CREATED_STUDIO_SPRITE_PATTERN =
  /^watchface_(\d{3,4})x\1\/(?:studio\/[a-z0-9_-]{1,64}|cl_[a-z0-9_]{1,32}|weather2?)\/\d{2}\.png$/i;
// Only these namespaces belong to CorosLink. Official assets (including
// weather) may have firmware references outside the editable layout configs.
const OWNED_STUDIO_SPRITE_PATTERN =
  /^watchface_(\d{3,4})x\1\/(?:studio\/[a-z0-9_-]{1,64}|cl_[a-z0-9_]{1,32})\/\d{2}\.png$/i;
const CREATOR_ARTWORK_ENTRY_PATTERN =
  /^(?:watchface_customize\.png|watchface_\d{3,4}x\d{3,4}\/(?:background|watchface_customize|thmb)\.png)$/i;
// Values stay on one printable-ASCII line, matching the firmware's own syntax.
const CONFIG_VALUE_PATTERN = /^[\x20-\x7e]{0,160}$/;

// A small country → mobile-country-code map keeps the Android DomainRegion
// shape sensible outside the default US locale. The API accepts the region
// object as a hint; account routing still happens server-side.
const MOBILE_COUNTRY_MCC: Record<string, string> = {
  AU: "505",
  CA: "302",
  CN: "460",
  DE: "262",
  ES: "214",
  FR: "208",
  GB: "234",
  IT: "222",
  JP: "440",
  KR: "450",
  NZ: "530",
  US: "310"
};

const SETTINGS = {
  installId: "watchfaces.mobileInstallId",
  session: "watchfaces.mobileSession"
} as const;

interface StoredMobileSession {
  accessToken: string;
  /** Kept as text because COROS user IDs exceed Number.MAX_SAFE_INTEGER. */
  userId?: string;
  /** Regional mobile host the session was created on. */
  region?: CorosWatchfaceRegion;
}

interface MobileApiEnvelope<T> {
  result?: string;
  apiCode?: string;
  message?: string;
  data?: T;
}

interface ArchiveInfo {
  o_template_id?: number | string;
  o_diy_version?: number | string;
  o_wf_ver?: number | string;
  coroslinkRecovery?: { partial?: boolean };
}

interface SelectedArchive extends CorosWatchfaceArchive {
  path: string;
  modifiedMs: number;
  resolutionDirectories: string[];
}

interface CorosLinkWatchfaceProjectManifest {
  format: "coroslink-watchface-project";
  version: 1;
  name: string;
  sourceTemplateId: string;
  firmwareType?: string;
  design: CorosWatchfaceProjectExportInput["design"];
  /** See CorosWatchfaceEditableProject.openAsTemplate. `design` stays for versions without it. */
  openAsTemplate?: boolean;
  /** For the website only; the app ignores it when it opens the project. */
  previewAnimation?: CorosWatchfacePreviewAnimation;
  /** For the website only: who exported it and the SHA-256 of each file beside the manifest. */
  exportedBy?: { app: string; version?: string; sha256: Record<string, string> };
}

/**
 * Who wrote an exported project, and the SHA-256 of each file beside its manifest, as every C-LINK
 * and CorosLink export writes it. The face gallery checks the hashes, so a project re-zipped or
 * edited after export (a shrunk preview.png, say) is turned away. Not a signature: it works offline.
 */
export function projectExportStamp(files: Array<{ name: string; data: Buffer }>, version?: string) {
  return {
    app: "CorosLink",
    ...(version ? { version } : {}),
    sha256: Object.fromEntries(files.map((file) => [file.name, crypto.createHash("sha256").update(file.data).digest("hex")]))
  };
}

interface CorosLinkWatchfaceProjectPackage {
  manifest: CorosLinkWatchfaceProjectManifest;
  starterArchive: Buffer;
  preview?: Buffer;
}

interface UnzipperFile {
  path: string;
  type: "Directory" | "File" | string;
  size?: number;
  uncompressedSize?: number;
  buffer: () => Promise<Buffer>;
}

interface UnzipperModule {
  Open: {
    buffer: (bytes: Buffer) => Promise<{ files: UnzipperFile[] }>;
    file: (zipPath: string) => Promise<{ files: UnzipperFile[] }>;
  };
}

const selectedArchives = new Map<string, SelectedArchive>();
// Package URLs seen in the most recent source-template catalog. Downloads are
// limited to these so the renderer can never request an arbitrary URL.
const knownThemePackageUrls = new Set<string>();
let inMemorySession: StoredMobileSession | null = null;
let watchAuthenticationError: string | undefined;
let mobileLoginRevision = 0;
/** The saved watch account key and the legacy imported one. */
const WATCH_KEY_SETTINGS = [COROS_BLE_LOGIN_KEY_SETTING, COROS_BLE_IMPORTED_KEY_SETTING];

/**
 * The Android client obfuscates each login field before sending it. This is a
 * compatibility detail of its public app client, not a substitute for TLS.
 */
export function encryptMobileLoginField(value: string): string {
  const key = Buffer.from(MOBILE_APP_KEY, "utf8");
  const clear = Buffer.from(value, "utf8");
  const obfuscated = Buffer.from(clear);

  for (let index = 0; index < obfuscated.length; index += 1) {
    obfuscated[index] ^= key[index % key.length]!;
  }

  const cipher = crypto.createCipheriv(
    "aes-128-cbc",
    key,
    Buffer.from(MOBILE_LOGIN_IV, "utf8")
  );
  return Buffer.concat([cipher.update(obfuscated), cipher.final()]).toString(
    "base64"
  );
}

/** The last summary, by the encrypted key and check record it was made from. */
let watchKeySummaryCache: { saved: string; check: string | undefined; summary: CorosWatchKeySummary | undefined } | undefined;

/** What Connection details shows about the saved key; no key material leaves this function. */
async function savedWatchKeySummary(): Promise<CorosWatchKeySummary | undefined> {
  const saved = getSetting(COROS_BLE_LOGIN_KEY_SETTING);
  if (!saved || !(await safeStorage.isAsyncEncryptionAvailable())) return undefined;
  const check = getSetting(COROS_WATCH_KEY_CHECK_SETTING);
  if (watchKeySummaryCache?.saved === saved && watchKeySummaryCache.check === check) return watchKeySummaryCache.summary;
  let summary: CorosWatchKeySummary | undefined;
  try {
    summary = summarizeCorosBleLoginKey(JSON.parse(await decryptSecret(saved)) as CorosBleLoginKey, check);
  } catch {
    summary = undefined;
  }
  watchKeySummaryCache = { saved, check, summary };
  return summary;
}

/** Whether OS secure storage was available when last asked. */
let secureStorageAvailableAtLastCheck: boolean | undefined;

/**
 * Decrypts the saved mobile session so the synchronous readers below answer
 * from memory. Called once at startup; sign-in and sign-out keep it current.
 */
export async function loadCorosWatchfaceSession(): Promise<void> {
  secureStorageAvailableAtLastCheck = await safeStorage.isAsyncEncryptionAvailable();
  await readStoredSession();
}

/**
 * The parts of the status that need no decrypting, for synchronous readers
 * (diagnostics, the COROS MCP account). Needs loadCorosWatchfaceSession first.
 */
export function peekCorosWatchfaceSession(): Pick<CorosWatchfaceStatus, "authenticated" | "region" | "watchAuthenticationError"> & { secureStorageAvailable?: boolean } {
  return {
    authenticated: Boolean(inMemorySession),
    region: inMemorySession?.region,
    watchAuthenticationError,
    secureStorageAvailable: secureStorageAvailableAtLastCheck
  };
}

/** A watch key is saved (only ever with OS secure storage); nothing is decrypted. */
export function hasSavedCorosWatchKey(): boolean {
  return Boolean(getSetting(COROS_BLE_LOGIN_KEY_SETTING));
}

export async function getCorosWatchfaceStatus(): Promise<CorosWatchfaceStatus> {
  const session = await readStoredSession();
  const credentials = await getStoredCorosCredentials();
  const watchKey = await savedWatchKeySummary();
  const secureStorageAvailable = await safeStorage.isAsyncEncryptionAvailable();
  secureStorageAvailableAtLastCheck = secureStorageAvailable;
  return {
    authenticated: Boolean(session),
    secureStorageAvailable,
    savedCredentialsAvailable: Boolean(credentials),
    savedEmail: credentials?.account,
    watchAuthenticationAvailable: Boolean(secureStorageAvailable && getSetting(COROS_BLE_LOGIN_KEY_SETTING)),
    ...(watchKey ? { watchKey } : {}),
    watchAuthenticationError,
    region: session?.region,
    suggestedRegion: session?.region ?? suggestWatchfaceRegion()
  };
}

export async function loginCorosWatchfaces(
  email: string,
  password: string,
  region?: CorosWatchfaceRegion,
  remember = false
): Promise<CorosWatchfaceStatus> {
  const account = email.trim();
  if (!account || !password) {
    throw new Error("Enter your COROS email and password.");
  }
  const pwdHash = hashCorosPassword(password);
  await establishCorosWatchfaceSession(account, pwdHash, region);

  if (remember) {
    await storeCorosCredentials(account, pwdHash);
  } else {
    clearStoredCorosCredentials();
  }

  return getCorosWatchfaceStatus();
}

export async function loginCorosWatchfacesWithSavedCredentials(
  region?: CorosWatchfaceRegion
): Promise<CorosWatchfaceStatus> {
  const credentials = await getStoredCorosCredentials();
  if (!credentials) {
    throw new Error(
      "No saved COROS credentials are available. Enter your email and password first."
    );
  }
  return establishCorosWatchfaceSession(
    credentials.account,
    credentials.pwdHash,
    region
  );
}

/** The mobile `/user/login` request, as the official app makes it. Saves nothing. */
async function mobileLogin(account: string, pwdHash: string, baseUrl: string) {
  let envelope = await mobileRequest<{ accessToken?: string }>(
    "/user/login",
    {
      method: "POST",
      baseUrl,
      body: JSON.stringify(buildMobileLoginPayload(account, pwdHash, 1)),
      allowedResultCodes: ["1115"]
    }
  );

  // `1115 / User logged in` is the mobile client's session-conflict checkpoint.
  // Retrying with checkStatus=0 is the app's own completion step and returns the
  // normal token-bearing 0000 response.
  if (mobileApiResult(envelope) === "1115") {
    envelope = await mobileRequest<{ accessToken?: string }>("/user/login", {
      method: "POST",
      baseUrl,
      body: JSON.stringify(buildMobileLoginPayload(account, pwdHash, 0))
    });
  }
  return envelope;
}

let watchKeyCheckRunning = false;

/**
 * The read-only watch key check (issue 162): signs in on each COROS server and
 * lists every key COROS returns, by key ID, against the key ID the watch last
 * reported. It never saves or replaces a key and never talks to the watch. On
 * the server CorosLink is signed in to, it keeps the new session token, as
 * signing in again would. Uses the saved account unless a password is given.
 */
export async function checkCorosWatchKey(input: { email?: string; password?: string } = {}): Promise<CorosWatchKeyCheckResult> {
  const saved = await getStoredCorosCredentials();
  const account = (input.email?.trim() || saved?.account || "").trim();
  const pwdHash = input.password ? hashCorosPassword(input.password) : saved && saved.account === account ? saved.pwdHash : undefined;
  if (!account || !pwdHash) return { needsPassword: true };
  if (watchKeyCheckRunning) throw new Error("The watch key check is already running.");
  watchKeyCheckRunning = true;
  try {
    const session = await readStoredSession();
    const savedKey = await savedWatchKeySummary();
    const problem = readWatchKeyCheck(getSetting(COROS_WATCH_KEY_CHECK_SETTING)).problem;
    const watchKeyId = problem?.result === "mismatch" ? problem.watchKeyId : undefined;
    const first = session?.region ?? suggestWatchfaceRegion();
    const regions = [first, ...(["cn", "us", "eu", "sg"] as const).filter(region => region !== first)];
    const servers: CorosWatchKeyCheckServer[] = [];
    for (const region of regions) {
      const host = MOBILE_API_HOSTNAMES[region];
      try {
        const envelope = await mobileLogin(account, pwdHash, mobileApiBaseUrl(region));
        const userId = extractDecimalProperty(envelope.raw, "userId") ?? "";
        const accessToken = envelope.data?.accessToken?.trim();
        // Same account and server as the saved session: keep it signed in with the newer token.
        if (accessToken && session && session.region === region && session.userId && session.userId === userId) {
          await writeStoredSession({ ...session, accessToken });
        }
        const found = findCorosLoginKeys(envelope.data, userId);
        servers.push({ region, host, signedIn: true, ...(userId ? { accountId: `•••• ${userId.slice(-4)}` } : {}),
          keys: found.keys, fields: found.fields });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        servers.push({ region, host, signedIn: false, keys: [], error: message.replace(/\s+/g, " ").slice(0, 200) });
      }
    }
    const match = watchKeyId ? servers.flatMap(server => server.keys.filter(key => key.keyId === watchKeyId)
      .map(key => ({ region: server.region, field: key.field, keyId: watchKeyId })))[0] : undefined;
    const result = { watchKeyId, savedKeyId: savedKey?.keyId, watch: problem?.watch, ...(match ? { match } : {}), servers };
    return { ...result, report: formatWatchKeyCheckReport(result, {
      version: app.getVersion(), platform: `${process.platform} ${process.arch}`, signedInRegion: session?.region, checkedAt: Date.now() }) };
  } finally {
    watchKeyCheckRunning = false;
  }
}

async function establishCorosWatchfaceSession(
  account: string,
  pwdHash: string,
  region?: CorosWatchfaceRegion
): Promise<CorosWatchfaceStatus> {
  const revision = ++mobileLoginRevision;
  const resolvedRegion = normalizeWatchfaceRegion(region);
  const envelope = await mobileLogin(account, pwdHash, mobileApiBaseUrl(resolvedRegion));
  const accessToken = envelope.data?.accessToken?.trim();
  if (!accessToken) {
    throw new Error("COROS login did not return a session token.");
  }
  if (revision !== mobileLoginRevision) throw new Error("COROS sign-in changed while this login was running. Sign in again.");

  const userId = extractDecimalProperty(envelope.raw, "userId") ??
    (typeof (envelope.data as Record<string, unknown>)?.userId === "string"
      ? String((envelope.data as Record<string, unknown>).userId) : undefined);
  await writeStoredSession({
    accessToken,
    userId,
    region: resolvedRegion
  });
  const signInChanged = () => new Error("COROS sign-in changed while this login was running. Sign in again.");
  if (revision !== mobileLoginRevision) throw signInChanged();
  watchAuthenticationError = undefined;
  try {
    // savedAt and accountEmail are optional fields, which CorosLink 0.1.57 ignores.
    const key: CorosBleLoginKey = { ...decodeCorosBleLoginKey(envelope.data, userId ?? ""), savedAt: Date.now(), accountEmail: account };
    if (!(await safeStorage.isAsyncEncryptionAvailable())) throw new Error("OS secure storage is required to save your COROS watch account key.");
    const encrypted = await encryptSecret(JSON.stringify(key));
    if (revision !== mobileLoginRevision) throw signInChanged();
    deleteSettings(WATCH_KEY_SETTINGS);
    setSetting(COROS_BLE_LOGIN_KEY_SETTING, encrypted);
  } catch (error) {
    // Signed out or in again while saving: that newer state keeps its keys.
    if (revision !== mobileLoginRevision) throw signInChanged();
    // Keep catalog access available if the server omits/changes watch auth.
    // A successful account switch must never keep another account's BLE key;
    // this same account's working key stays.
    const accounts = await Promise.all(WATCH_KEY_SETTINGS.map(setting => userId ? savedWatchKeyAccount(setting) : undefined));
    if (revision !== mobileLoginRevision) throw signInChanged();
    deleteSettings(WATCH_KEY_SETTINGS.filter((_setting, index) => !userId || accounts[index] !== userId));
    if (!getSetting(COROS_BLE_LOGIN_KEY_SETTING)) {
      watchAuthenticationError = error instanceof Error ? error.message : "Sign in again to enable COROS watch authentication.";
    }
  }
  return getCorosWatchfaceStatus();
}

/** The COROS account a saved Bluetooth key belongs to, if it can be read. */
async function savedWatchKeyAccount(setting: string): Promise<string | undefined> {
  const saved = getSetting(setting);
  if (!saved || !(await safeStorage.isAsyncEncryptionAvailable())) return undefined;
  try {
    const accountUserId = (JSON.parse(await decryptSecret(saved)) as { accountUserId?: unknown }).accountUserId;
    return typeof accountUserId === "string" ? accountUserId : undefined;
  } catch {
    return undefined;
  }
}

/** Signs out at once; the returned status is read afterwards. */
export function logoutCorosWatchfaces(): Promise<CorosWatchfaceStatus> {
  mobileLoginRevision++;
  inMemorySession = null;
  watchAuthenticationError = undefined;
  // Cloud sign-out must not remove the independently saved Bluetooth key;
  // forgetCorosWatchKey or a sign-in with another account does.
  deleteSettings([SETTINGS.session]);
  return getCorosWatchfaceStatus();
}

/**
 * Removes the saved watch account key (and a legacy imported one). The COROS
 * session stays signed in; the next sign-in saves a key again.
 */
export function forgetCorosWatchKey(): Promise<CorosWatchfaceStatus> {
  watchAuthenticationError = undefined;
  deleteSettings([...WATCH_KEY_SETTINGS, COROS_WATCH_KEY_CHECK_SETTING]);
  return getCorosWatchfaceStatus();
}

const SECURE_STORAGE_REQUIRED = "OS secure storage is required to save your COROS watch account key.";

/** The saved key itself. Main process only: never return it, or anything derived from it but its summary, over IPC. */
async function readSavedWatchKey(): Promise<CorosBleLoginKey | undefined> {
  const saved = getSetting(COROS_BLE_LOGIN_KEY_SETTING);
  if (!saved || !(await safeStorage.isAsyncEncryptionAvailable())) return undefined;
  try {
    return JSON.parse(await decryptSecret(saved)) as CorosBleLoginKey;
  } catch {
    return undefined;
  }
}

/** How a dialog names a key's account: the masked email, else the last four digits of its ID. */
export interface CorosWatchKeyLabel { keyId: string; accountEmail?: string; accountId: string }

function watchKeyLabel(key: CorosBleLoginKey): CorosWatchKeyLabel {
  const accountEmail = maskCorosEmail(key.accountEmail);
  return { keyId: corosBleLoginKeyId(key), accountId: `•••• ${key.accountUserId.slice(-4)}`, ...(accountEmail ? { accountEmail } : {}) };
}

/** The saved key encrypted under `passphrase`, for a `.coroswatchkey` file. The key never leaves the main process unencrypted. */
export async function createCorosWatchKeyBackup(passphrase: string): Promise<{ data: Buffer; keyId: string }> {
  if (!(await safeStorage.isAsyncEncryptionAvailable())) throw new Error(SECURE_STORAGE_REQUIRED);
  const key = await readSavedWatchKey();
  if (!key) throw new Error("No watch key is saved on this computer. Sign in to COROS first.");
  return { data: await sealWatchKeyBackup(key, passphrase), keyId: corosBleLoginKeyId(key) };
}

/**
 * A backup opened and checked, ready to save. `key` stays in the main process;
 * the rest says what saving it would change.
 */
export interface CorosWatchKeyRestore {
  key: CorosBleLoginKey;
  backup: CorosWatchKeyLabel;
  /** The key saved now, when it is a different one. */
  replaces?: CorosWatchKeyLabel;
  /** The backup holds the key already saved. */
  alreadySaved: boolean;
  /** Signed in to COROS with another account (or one CorosLink can't tell): saving signs it out. */
  signsOutOtherAccount: boolean;
}

export async function openCorosWatchKeyBackup(data: Buffer, passphrase: string): Promise<CorosWatchKeyRestore> {
  if (!(await safeStorage.isAsyncEncryptionAvailable())) throw new Error(SECURE_STORAGE_REQUIRED);
  const key = await openWatchKeyBackup(data, passphrase);
  const saved = await readSavedWatchKey();
  const alreadySaved = Boolean(saved && sameCorosBleLoginKey(saved, key));
  const session = await readStoredSession();
  return {
    key, backup: watchKeyLabel(key), alreadySaved,
    ...(saved && !alreadySaved ? { replaces: watchKeyLabel(saved) } : {}),
    signsOutOtherAccount: Boolean(session && session.userId !== key.accountUserId)
  };
}

/**
 * Saves a restored key in place of any saved one, through OS secure storage
 * only. Its "last used" record belonged to the old key, so it goes. One
 * account's key never sits beside another account's COROS sign-in: a session
 * for another account is signed out first.
 */
export async function saveRestoredCorosWatchKey(restore: CorosWatchKeyRestore): Promise<CorosWatchfaceStatus> {
  if (!(await safeStorage.isAsyncEncryptionAvailable())) throw new Error(SECURE_STORAGE_REQUIRED);
  const { savedAt: _ignored, ...key } = restore.key;
  const stored: CorosBleLoginKey = { ...key, savedAt: Date.now() };
  const encrypted = await encryptSecret(JSON.stringify(stored));
  const session = await readStoredSession();
  if (session && session.userId !== restore.key.accountUserId) void logoutCorosWatchfaces();
  watchAuthenticationError = undefined;
  deleteSettings([...WATCH_KEY_SETTINGS, COROS_WATCH_KEY_CHECK_SETTING]);
  setSetting(COROS_BLE_LOGIN_KEY_SETTING, encrypted);
  return getCorosWatchfaceStatus();
}

/** Lists editable source templates, official on-watch faces, or the user's custom faces. */
interface NormalizedThemeListRequest {
  catalog: CorosWatchfaceThemeCatalog;
  firmwareType: string;
  language: string;
  maxWatchFaceVersion: number;
  snCode: string;
  modelVersion: string;
}

function normalizeThemeListRequest(
  input: CorosWatchfaceThemeListInput
): NormalizedThemeListRequest {
  const firmwareType = input?.firmwareType?.trim();
  if (!firmwareType) {
    throw new Error("Enter the COROS firmware type to browse templates.");
  }
  const maxWatchFaceVersion = input.maxWatchFaceVersion ?? 5;
  if (
    !Number.isSafeInteger(maxWatchFaceVersion) ||
    maxWatchFaceVersion < 0 ||
    maxWatchFaceVersion > 999
  ) {
    throw new Error("Maximum watchface version must be a whole number from 0 to 999.");
  }

  const catalog: CorosWatchfaceThemeCatalog =
    input.catalog === "official" || input.catalog === "custom"
      ? input.catalog
      : "editable";
  // Catalog endpoints accept any non-empty snCode; a real serial is not required.
  const snCode =
    input.snCode?.trim() ||
    (catalog === "official" || catalog === "custom" ? "x" : "");
  const modelVersion = input.modelVersion?.trim() ?? "";
  if (snCode.length > 80 || /[\u0000-\u001f\u007f]/.test(snCode)) {
    throw new Error("Enter a valid watch serial number.");
  }
  if (modelVersion.length > 120 || /[\u0000-\u001f\u007f]/.test(modelVersion)) {
    throw new Error("Enter a valid model version.");
  }
  return {
    catalog,
    firmwareType,
    language: normalizeLanguage(input.language),
    maxWatchFaceVersion,
    snCode,
    modelVersion
  };
}

/** One cache file per account and catalog query; custom catalogs are per account. */
function themeCatalogCachePath(
  session: StoredMobileSession,
  request: NormalizedThemeListRequest
): string {
  const key = crypto
    .createHash("sha256")
    .update(JSON.stringify([session.userId ?? "", session.region ?? "", request]))
    .digest("hex")
    .slice(0, 32);
  return path.join(app.getPath("userData"), THEME_CATALOG_CACHE_DIRECTORY, `${key}.json`);
}

/**
 * The last catalog COROS returned for this query, so Studio can show it
 * instantly and refresh in the background. Its package URLs came from the
 * catalog, so they are trusted for download like a fresh listing's.
 */
export async function readCachedCorosWatchfaceThemes(
  input: CorosWatchfaceThemeListInput
): Promise<CorosWatchfaceThemeCacheEntry | null> {
  let session: StoredMobileSession | null;
  try {
    session = await readStoredSession();
  } catch {
    return null;
  }
  if (!session) {
    try {
      return bundledTemplateCatalog(normalizeThemeListRequest(input));
    } catch {
      return null;
    }
  }
  const request = normalizeThemeListRequest(input);
  try {
    const parsed = JSON.parse(
      await fs.promises.readFile(themeCatalogCachePath(session, request), "utf8")
    ) as Partial<CorosWatchfaceThemeCacheEntry> & { version?: unknown };
    if (
      parsed.version !== 1 ||
      typeof parsed.savedAt !== "string" ||
      !Array.isArray(parsed.themes)
    ) {
      return null;
    }
    const themes = parsed.themes.filter(isCachedWatchfaceTheme);
    for (const theme of themes) {
      if (theme.packageUrl) knownThemePackageUrls.add(theme.packageUrl);
    }
    return { savedAt: parsed.savedAt, themes };
  } catch {
    return null;
  }
}

/**
 * The editable templates bundled with the app (npm run watchfaces:snapshot),
 * listed while signed out: COROS needs a session to list its catalog, but the
 * template packages themselves download without one.
 */
function bundledTemplateCatalog(
  request: NormalizedThemeListRequest
): CorosWatchfaceThemeCacheEntry | null {
  if (request.catalog !== "editable") return null;
  const firmwareType = request.firmwareType.toUpperCase();
  const bundled = Object.entries(WATCHFACE_TEMPLATE_SNAPSHOT)
    .find(([key]) => key.toUpperCase() === firmwareType)?.[1];
  const themes = (bundled?.themes ?? [])
    .filter((theme) => (theme.watchFaceVersion ?? 0) <= request.maxWatchFaceVersion)
    .map((theme) => ({ ...theme }));
  if (!bundled || !themes.length) return null;
  for (const theme of themes) {
    if (theme.packageUrl) knownThemePackageUrls.add(theme.packageUrl);
  }
  return { savedAt: bundled.savedAt, themes };
}

function isCachedWatchfaceTheme(value: unknown): value is CorosWatchfaceTheme {
  if (!value || typeof value !== "object") return false;
  const theme = value as Record<string, unknown>;
  const optionalText = (key: string) => theme[key] === undefined || typeof theme[key] === "string";
  const optionalNumber = (key: string) =>
    theme[key] === undefined || Number.isSafeInteger(theme[key]);
  const optionalHttps = (key: string) =>
    theme[key] === undefined ||
    (typeof theme[key] === "string" && /^https:\/\//i.test(theme[key] as string));
  return (
    typeof theme.name === "string" &&
    ["id", "sourceTemplateId", "firmwareType", "category"].every(optionalText) &&
    ["backgroundImageId", "watchFaceVersion", "diyVersion", "templateType"].every(optionalNumber) &&
    ["previewImageUrl", "packageUrl"].every(optionalHttps)
  );
}

async function writeCachedCorosWatchfaceThemes(
  session: StoredMobileSession,
  request: NormalizedThemeListRequest,
  themes: CorosWatchfaceTheme[]
): Promise<void> {
  const cachePath = themeCatalogCachePath(session, request);
  const temporaryPath = `${cachePath}.${crypto.randomUUID()}.tmp`;
  try {
    await fs.promises.mkdir(path.dirname(cachePath), { recursive: true });
    await fs.promises.writeFile(
      temporaryPath,
      JSON.stringify({ version: 1, savedAt: new Date().toISOString(), themes }),
      "utf8"
    );
    await fs.promises.rename(temporaryPath, cachePath);
  } catch {
    // The cache is an optimization; a failed write only costs a refetch.
  } finally {
    await fs.promises.rm(temporaryPath, { force: true }).catch(() => undefined);
  }
}

export async function listCorosWatchfaceThemes(
  input: CorosWatchfaceThemeListInput
): Promise<CorosWatchfaceTheme[]> {
  const request = normalizeThemeListRequest(input);
  if (!(await readStoredSession())) {
    // Signed out: the bundled templates, or the usual sign-in error.
    const bundled = bundledTemplateCatalog(request);
    if (bundled) return bundled.themes;
  }
  const session = await requireSession();
  const {
    catalog,
    firmwareType,
    language,
    maxWatchFaceVersion,
    snCode,
    modelVersion
  } = request;

  const themes = await mobileRequest<unknown>(
    catalog === "editable"
      ? "/watchfaceTemplate/query"
      : "/watchface/getWatchFaceThemeList",
    {
      method: "POST",
      accessToken: session.accessToken,
      userId: session.userId,
      ...(catalog !== "editable" && modelVersion
        ? { extraHeaders: { "x-model-version": modelVersion } }
        : {}),
      body: JSON.stringify(
        catalog !== "editable"
          ? {
              accessToken: session.accessToken,
              firmwareType,
              language,
              maxWatchFaceVersion,
              orderType: 1,
              releaseType: 1,
              saveOrUpdate: 1,
              snCode,
              version: 2
            }
          : {
              accessToken: session.accessToken,
              firmwareType,
              language,
              maxWatchFaceVersion,
              page: 0,
              releaseType: 1,
              saveOrUpdate: 1,
              size: 1000,
              version: 2
            }
      )
    }
  );

  const normalized = normalizeCorosWatchfaceThemes(themes.data, catalog);
  for (const theme of normalized) {
    if (theme.packageUrl) {
      knownThemePackageUrls.add(theme.packageUrl);
    }
  }
  await writeCachedCorosWatchfaceThemes(
    session,
    { catalog, firmwareType, language, maxWatchFaceVersion, snCode, modelVersion },
    normalized
  );
  return normalized;
}

/**
 * Downloads an official source-template package and validates it as a DIY
 * starter. Only URLs returned by the catalog in this session may be fetched.
 */
/**
 * Fetches a catalog package's bytes. Shared by the download command and the
 * official asset library, which caches binaries without saving to Downloads.
 */
export async function fetchCorosWatchfaceThemePackage(packageUrl: string): Promise<Buffer> {
  if (!knownThemePackageUrls.has(packageUrl)) {
    throw new Error("Load the template catalog first, then choose a listed template.");
  }
  return (await fetchThemePackage(packageUrl, await readStoredSession())).bytes;
}

/** Package bytes keyed by URL (minus the rotating access token). */
function themePackageCachePath(packageUrl: string): string {
  const parsed = new URL(packageUrl);
  parsed.searchParams.delete("accessToken");
  const key = crypto.createHash("sha256").update(parsed.toString()).digest("hex").slice(0, 40);
  return path.join(app.getPath("userData"), THEME_PACKAGE_CACHE_DIRECTORY, `${key}.bin`);
}

function isCacheableThemePackage(bytes: Buffer): boolean {
  return (
    bytes.length >= 4 &&
    ((bytes[0] === 0x50 && bytes[1] === 0x4b) ||
      Boolean(parseCorosFaceMagic(bytes.toString("latin1", 0, 4))))
  );
}

async function readCachedThemePackage(cachePath: string): Promise<Buffer | null> {
  try {
    const bytes = await fs.promises.readFile(cachePath);
    if (!isCacheableThemePackage(bytes) || bytes.length > MAX_OFFICIAL_ARCHIVE_BYTES) return null;
    // Recency drives pruning, so touch the entry on every hit.
    const now = new Date();
    await fs.promises.utimes(cachePath, now, now).catch(() => undefined);
    return bytes;
  } catch {
    return null;
  }
}

async function writeCachedThemePackage(cachePath: string, bytes: Buffer): Promise<void> {
  const directory = path.dirname(cachePath);
  const temporaryPath = `${cachePath}.${crypto.randomUUID()}.tmp`;
  try {
    await fs.promises.mkdir(directory, { recursive: true });
    await fs.promises.writeFile(temporaryPath, bytes);
    await fs.promises.rename(temporaryPath, cachePath);
    const entries = (await fs.promises.readdir(directory)).filter((name) => name.endsWith(".bin"));
    if (entries.length <= MAX_CACHED_THEME_PACKAGES) return;
    const dated = await Promise.all(
      entries.map(async (name) => {
        const filePath = path.join(directory, name);
        const stat = await fs.promises.stat(filePath).catch(() => null);
        return { filePath, mtimeMs: stat?.mtimeMs ?? 0 };
      })
    );
    dated.sort((left, right) => left.mtimeMs - right.mtimeMs);
    await Promise.all(
      dated
        .slice(0, dated.length - MAX_CACHED_THEME_PACKAGES)
        .map(({ filePath }) => fs.promises.rm(filePath, { force: true }).catch(() => undefined))
    );
  } catch {
    // Cache writes are best effort.
  } finally {
    await fs.promises.rm(temporaryPath, { force: true }).catch(() => undefined);
  }
}

/** Packages are public; a signed-in session still sends its token, like the mobile app. */
async function fetchThemePackage(
  packageUrl: string,
  session: StoredMobileSession | null
): Promise<{ bytes: Buffer; contentType: string }> {
  const cachePath = themePackageCachePath(packageUrl);
  const cached = await readCachedThemePackage(cachePath);
  if (cached) return { bytes: cached, contentType: "cached" };
  // The mobile client also carries the token as a query parameter; some
  // resource endpoints ignore the header alone.
  const first = await fetchThemeResource(
    session ? withAccessTokenParam(packageUrl, session) : packageUrl,
    session
  );
  let bytes = first.bytes;
  let contentType = first.contentType;

  // Some resource endpoints answer with a JSON envelope that points at the
  // real file. Follow exactly one server-provided HTTPS hop.
  if (looksLikeJson(bytes)) {
    const nestedUrl = findHttpsUrlInJson(stripUtf8Bom(bytes).toString("utf8"));
    if (nestedUrl) {
      const second = await fetchThemeResource(nestedUrl, session);
      bytes = second.bytes;
      contentType = second.contentType;
    }
  }

  // Package CDNs sometimes serve the archive gzip-wrapped.
  if (bytes.length > 2 && bytes[0] === 0x1f && bytes[1] === 0x8b) {
    try {
      bytes = require("node:zlib").gunzipSync(bytes) as Buffer;
    } catch {
      // Leave the original bytes for the diagnostic below.
    }
  }
  if (isCacheableThemePackage(bytes)) {
    await writeCachedThemePackage(cachePath, bytes);
  }
  return { bytes, contentType };
}

export async function downloadCorosWatchfaceTheme(
  input: CorosWatchfaceThemeDownloadInput
): Promise<CorosWatchfaceThemeDownload> {
  const session = await readStoredSession();
  const packageUrl = typeof input?.packageUrl === "string" ? input.packageUrl : "";
  const firmwareType = normalizeOptionalFirmwareType(input?.firmwareType);
  if (!knownThemePackageUrls.has(packageUrl)) {
    throw new Error("Load the template catalog first, then choose a listed template.");
  }

  const { bytes, contentType } = await fetchThemePackage(packageUrl, session);

  const safeName = (input.name ?? "COROS watchface")
    .replace(/[\u0000-\u001f\u007f/\\:*?"<>|]/g, "")
    .trim()
    .slice(0, 60) || "COROS watchface";
  const outputDirectory = input.openInEditor
    ? path.join(app.getPath("userData"), "watchface-official-editor")
    : path.join(app.getPath("downloads"), "COROS watchfaces");
  await fs.promises.mkdir(outputDirectory, { recursive: true });
  const uniqueName = `${safeName}-${crypto.randomUUID().slice(0, 8)}`;

  if (bytes.length < 4 || bytes[0] !== 0x50 || bytes[1] !== 0x4b) {
    if (input.openInEditor) {
      const recovered = recoverCompiledCorosWatchface(bytes, safeName, input.templateId);
      const editablePath = path.join(outputDirectory, `${uniqueName}.zip`);
      await fs.promises.writeFile(editablePath, recovered.zip);
      try {
        const inspected = await inspectArchive(editablePath);
        const selected: SelectedArchive = { ...inspected, ...(firmwareType ? { firmwareType } : {}) };
        selectedArchives.set(selected.archiveId, selected);
        return { fileName: selected.fileName, sizeBytes: selected.sizeBytes, usableAsTemplate: true,
          archive: toPublicArchive(selected), savedPath: editablePath, message: recovered.recovery.message };
      } catch (caught) {
        await fs.promises.rm(editablePath, { force: true });
        throw caught;
      }
    }
    // Keep the raw payload so the unknown format can be analyzed offline.
    const rawPath = path.join(outputDirectory, `${uniqueName}.bin`);
    await fs.promises.writeFile(rawPath, bytes);
    return {
      fileName: `${safeName} (raw response)`,
      sizeBytes: bytes.length,
      usableAsTemplate: false,
      savedPath: rawPath,
      message: parseCorosFaceMagic(bytes.toString("latin1", 0, 4))
        ? `Downloaded ${safeName} to ${rawPath}.`
        : `COROS answered with ${describeUnknownPayload(bytes, contentType)}. A raw copy was saved to ${rawPath} for analysis.`
    };
  }

  const outputPath = path.join(outputDirectory, `${uniqueName}.zip`);
  await fs.promises.writeFile(outputPath, bytes);

  try {
    const inspected = await inspectArchive(outputPath);
    const selected: SelectedArchive = {
      ...inspected,
      fileName: `${safeName}.dat`,
      ...(firmwareType ? { firmwareType } : {})
    };
    selectedArchives.set(selected.archiveId, selected);
    return {
      fileName: selected.fileName,
      sizeBytes: selected.sizeBytes,
      usableAsTemplate: true,
      archive: toPublicArchive(selected),
      savedPath: outputPath,
      message: `Downloaded ${safeName} to ${outputPath} and validated it as a starter template.`
    };
  } catch (inspectionError) {
    const directory = await openTemplateArchive(outputPath);
    const entries = directory.files
      .filter((entry) => entry.type === "File")
      .map((entry) => entry.path)
      .sort()
      .slice(0, 40);
    return {
      fileName: `${safeName}.dat`,
      sizeBytes: bytes.length,
      usableAsTemplate: false,
      entries,
      savedPath: outputPath,
      message:
        inspectionError instanceof Error
          ? `Downloaded a ZIP package to ${outputPath}, but it is not a DIY starter: ${inspectionError.message}`
          : `Downloaded a ZIP package to ${outputPath}, but it is not a DIY starter template.`
    };
  }
}

async function fetchThemeResource(
  url: string,
  session: StoredMobileSession | null
): Promise<{ bytes: Buffer; contentType: string }> {
  const parsed = new URL(url);
  if (parsed.protocol !== "https:") {
    throw new Error("Template packages may only be fetched over HTTPS.");
  }
  const response = await fetch(url, {
    headers: mobileHeaders(session?.accessToken, session?.userId)
  });
  if (!response.ok) {
    throw new Error(`The template package request failed (HTTP ${response.status}).`);
  }
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length === 0 || bytes.length > MAX_OFFICIAL_ARCHIVE_BYTES) {
    throw new Error("The template package must be between 1 byte and 25 MB.");
  }
  return {
    bytes,
    contentType: response.headers.get("content-type") ?? "unknown"
  };
}

function withAccessTokenParam(url: string, session: StoredMobileSession): string {
  const parsed = new URL(url);
  const regionalHosts = Object.values(MOBILE_API_HOSTNAMES);
  if (
    regionalHosts.includes(parsed.hostname) &&
    !parsed.searchParams.has("accessToken")
  ) {
    parsed.searchParams.set("accessToken", session.accessToken);
  }
  return parsed.toString();
}

function stripUtf8Bom(bytes: Buffer): Buffer {
  return bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf
    ? bytes.subarray(3)
    : bytes;
}

function looksLikeJson(bytes: Buffer): boolean {
  const body = stripUtf8Bom(bytes);
  for (let index = 0; index < Math.min(body.length, 64); index += 1) {
    const byte = body[index]!;
    if (byte === 0x20 || byte === 0x09 || byte === 0x0a || byte === 0x0d) {
      continue;
    }
    return byte === 0x7b || byte === 0x5b;
  }
  return false;
}

/** A short, safe summary of a payload we could not use, for the UI notice. */
function describeUnknownPayload(bytes: Buffer, contentType: string): string {
  const head = bytes.subarray(0, 8).toString("hex");
  const printable = bytes
    .subarray(0, 60)
    .toString("latin1")
    .replace(/[^\x20-\x7e]/g, ".");
  // "614A" (bytes reversed to "A416") or "062R" (R260) is COROS's compiled
  // on-watch watchface binary: a layout table of element records plus encoded
  // bitmap blobs. It is read-only firmware content, not the DIY ZIP the creator
  // and upload use.
  const isCompiledFace = bytes.length >= 4 && Boolean(parseCorosFaceMagic(bytes.subarray(0, 4).toString("latin1")));
  const kind = isCompiledFace
    ? "COROS's compiled on-watch watchface format (not an editable DIY template)"
    : printable.trimStart().startsWith("<")
      ? "an HTML page (likely an auth or error page)"
      : looksLikeJson(bytes)
        ? "JSON metadata without a package link"
        : "an unrecognized binary format";
  return `${kind} — ${bytes.length} bytes, content-type ${contentType}, first bytes ${head}, preview "${printable}"`;
}

export function findHttpsUrlInJson(text: string): string | undefined {
  let payload: unknown;
  try {
    payload = JSON.parse(text);
  } catch {
    return undefined;
  }
  const queue: unknown[] = [payload];
  for (let depth = 0; depth < 200 && queue.length > 0; depth += 1) {
    const value = queue.shift();
    if (typeof value === "string") {
      try {
        const url = new URL(value);
        if (url.protocol === "https:" && !/\.(png|jpe?g|webp|gif)$/i.test(url.pathname)) {
          return url.toString();
        }
      } catch {
        // Not a URL; keep scanning.
      }
    } else if (Array.isArray(value)) {
      queue.push(...value);
    } else if (value && typeof value === "object") {
      queue.push(...Object.values(value));
    }
  }
  return undefined;
}

interface ParsedCorosWatchfaceSharePage {
  packageUrl: string;
  name: string;
  firmwareType?: string;
}

function normalizeCorosWatchfaceShareUrl(value: string): URL {
  if (typeof value !== "string" || value.length > 2_048) {
    throw new Error("Paste a valid COROS watch-face share link.");
  }
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    throw new Error("Paste a valid COROS watch-face share link.");
  }
  if (
    url.protocol !== "https:" ||
    url.hostname !== "faq.coros.com" ||
    url.pathname.replace(/\/$/, "") !== "/share/watchface" ||
    !/^\d{1,20}$/.test(url.searchParams.get("id") ?? "") ||
    url.searchParams.get("type") !== "2"
  ) {
    throw new Error("Use an official https://faq.coros.com/share/watchface link for a custom watch face.");
  }
  return url;
}

/** Extracts the downloadable DIY archive metadata embedded in a COROS share page. */
export function parseCorosWatchfaceSharePage(
  html: string
): ParsedCorosWatchfaceSharePage {
  const stateMatch = html.match(
    /window\.__INITIAL_STATE__\s*=\s*(\{[\s\S]*?\});\s*<\/script>/
  );
  if (!stateMatch) {
    throw new Error("COROS did not return readable watch-face share data.");
  }

  let state: Record<string, unknown> | null = null;
  try {
    state = asRecord(JSON.parse(stateMatch[1]!));
  } catch {
    // Use the same user-facing error as a missing state block.
  }
  const apiData = state ? asRecord(state.apiData) : null;
  const apiEnvelope = apiData ? asRecord(apiData.data) : null;
  const payload = apiEnvelope ? asRecord(apiEnvelope.data) : null;
  const template = payload ? asRecord(payload.watchFaceTemplateUserCustom) : null;
  const pageData = state ? asRecord(state.pageData) : null;
  if (!template || pageData?.isExpired === true) {
    throw new Error(
      pageData?.isExpired === true
        ? "This COROS watch-face share link has expired."
        : "COROS did not include an editable watch-face archive in this share link."
    );
  }

  const packageUrl = readHttpsUrl(template, ["watchFaceTemplateUrl"]);
  if (!packageUrl) {
    throw new Error("COROS did not include an editable watch-face archive in this share link.");
  }
  const parsedPackageUrl = new URL(packageUrl);
  if (!/^s3[a-z0-9-]*\.coros\.com$/i.test(parsedPackageUrl.hostname)) {
    throw new Error("The watch-face package is not hosted by COROS.");
  }

  const rawName = readString(template, ["watchFaceTemplateName"]) ?? "COROS watch face";
  const name =
    rawName
      .replace(/[\u0000-\u001f\u007f/\\:*?"<>|]/g, "")
      .trim()
      .slice(0, 60) || "COROS watch face";
  const firmwareType = readString(template, ["firmwareType"]);
  return {
    packageUrl: parsedPackageUrl.toString(),
    name,
    ...(firmwareType ? { firmwareType } : {})
  };
}

/** Downloads an official public share link and registers its ZIP for Studio. */
export async function importCorosWatchfaceShareLink(
  shareUrl: string
): Promise<CorosWatchfaceShareImport> {
  const url = normalizeCorosWatchfaceShareUrl(shareUrl);
  const pageResponse = await fetch(url, {
    headers: { accept: "text/html,application/xhtml+xml" }
  });
  if (!pageResponse.ok) {
    throw new Error(`The COROS share page request failed (HTTP ${pageResponse.status}).`);
  }
  const pageBytes = Buffer.from(await pageResponse.arrayBuffer());
  if (pageBytes.length === 0 || pageBytes.length > MAX_SHARE_PAGE_BYTES) {
    throw new Error("The COROS share page response was empty or unexpectedly large.");
  }
  const shared = parseCorosWatchfaceSharePage(pageBytes.toString("utf8"));

  const packageResponse = await fetch(shared.packageUrl, {
    headers: { accept: "application/zip,application/octet-stream" }
  });
  if (!packageResponse.ok) {
    throw new Error(`The COROS watch-face download failed (HTTP ${packageResponse.status}).`);
  }
  const bytes = Buffer.from(await packageResponse.arrayBuffer());
  if (bytes.length === 0 || bytes.length > MAX_OFFICIAL_ARCHIVE_BYTES) {
    throw new Error("The COROS watch-face archive must be between 1 byte and 25 MB.");
  }
  if (bytes.length < 4 || bytes[0] !== 0x50 || bytes[1] !== 0x4b) {
    throw new Error("COROS did not return a ZIP watch-face archive.");
  }

  const outputDirectory = path.join(app.getPath("userData"), "watchface-share-imports");
  await fs.promises.mkdir(outputDirectory, { recursive: true });
  const outputPath = path.join(outputDirectory, `${crypto.randomUUID()}.zip`);
  await fs.promises.writeFile(outputPath, bytes);

  try {
    const inspected = await inspectArchive(outputPath);
    const selected: SelectedArchive = {
      ...inspected,
      fileName: `${shared.name}.zip`,
      ...(shared.firmwareType ? { firmwareType: shared.firmwareType } : {})
    };
    selectedArchives.set(selected.archiveId, selected);
    return {
      archive: toPublicArchive(selected),
      name: shared.name,
      ...(shared.firmwareType ? { firmwareType: shared.firmwareType } : {})
    };
  } catch (caught) {
    await fs.promises.rm(outputPath, { force: true });
    throw caught;
  }
}

/**
 * Reads COROS's battery-consumption history for a user-supplied paired watch.
 * The device identifiers are deliberately not persisted by CorosLink.
 */
export async function getCorosBatteryReport(
  input: CorosBatteryQueryInput
): Promise<CorosBatteryReport> {
  const session = await requireSession();
  const deviceId = normalizeCorosDeviceIdentifier(input?.deviceId, "Device ID");
  const uuid = normalizeCorosDeviceIdentifier(input?.uuid, "Watch UUID");
  const firmwareType = input?.firmwareType?.trim();
  if (!firmwareType || firmwareType.length > 120 || /[\u0000-\u001f\u007f]/.test(firmwareType)) {
    throw new Error("Enter a valid COROS firmware type.");
  }

  const response = await mobileRequest<unknown>("/device/battery/query", {
    method: "POST",
    accessToken: session.accessToken,
    includeAccessTokenInQuery: false,
    userId: session.userId,
    body: JSON.stringify({ deviceId, firmwareType, uuid })
  });
  return normalizeCorosBatteryReport(response.data);
}

export interface CorosWeatherProbeResult {
  outputPath: string;
  workingShape: string | null;
  attempts: Array<{
    shape: string;
    coord: string;
    httpStatus: number | null;
    result: string | null;
    message: string | null;
    hasWeather: boolean;
    hasWeatherStruct: boolean;
    city: string | null;
    lat: number | null;
    long: number | null;
    error?: string;
  }>;
  forecastSummary: WeatherForecastSummary | null;
  weatherStruct: Array<{ byte0: number; byte1: number; length: number; trailer: number; headerHex: string }>;
}

/**
 * Dev-only, read-only diagnostic: asks COROS's mobile `weather/query` what it
 * returns for a coordinate (default: San Francisco, or `{ lat, lng, label }`) and reports
 * whether hourly pressure / tide values and tide events are present. Writes a
 * decoded JSON report (no token, no YFHeader) to the user data folder.
 */
export async function probeCorosWeather(
  input?: { lat?: number; lng?: number; label?: string }
): Promise<CorosWeatherProbeResult> {
  const session = await requireSession();
  const baseUrl = mobileApiBaseUrl(session.region);
  const custom = typeof input?.lat === "number" && typeof input?.lng === "number";
  if (custom && (!Number.isFinite(input!.lat) || Math.abs(input!.lat!) > 90 ||
    !Number.isFinite(input!.lng) || Math.abs(input!.lng!) > 180)) {
    throw new Error("Enter a valid latitude and longitude.");
  }
  const lat = custom ? input!.lat! : 37.7749;
  const lng = custom ? input!.lng! : -122.4194;
  const label = (input?.label ?? (custom ? "custom" : "sf")).replace(/[^a-z0-9-]/gi, "").slice(0, 32) || "custom";
  // The app's Retrofit call: POST form-urlencoded, header accessToken, field
  // `coord`, built from (lng/1e7, lat/1e7) doubles. The string format isn't in
  // the recovered code, so try the plausible shapes.
  // Confirmed 2026-11-05: "lng,lat" decimal. Custom runs send only that one.
  const allShapes: Array<{ shape: string; coord: string }> = [
    { shape: "lng,lat decimal", coord: `${lng},${lat}` },
    { shape: "lat,lng decimal", coord: `${lat},${lng}` },
    { shape: "JSON {lo,la}", coord: JSON.stringify({ lo: lng, la: lat }) },
    { shape: "JSON {lng,lat}", coord: JSON.stringify({ lng, lat }) },
    { shape: "lng,lat E7", coord: `${Math.round(lng * 1e7)},${Math.round(lat * 1e7)}` }
  ];
  const shapes = custom ? allShapes.slice(0, 1) : allShapes;

  const attempts: CorosWeatherProbeResult["attempts"] = [];
  const decodedByShape: Record<string, unknown> = {};
  let best: { shape: string; weather?: string; weatherStruct?: string; distance: number } | null = null;

  for (const { shape, coord } of shapes) {
    const attempt: CorosWeatherProbeResult["attempts"][number] = {
      shape, coord, httpStatus: null, result: null, message: null,
      hasWeather: false, hasWeatherStruct: false, city: null, lat: null, long: null
    };
    attempts.push(attempt);
    try {
      const headers: Record<string, string> = {
        ...mobileHeaders(session.accessToken, session.userId),
        "Content-Type": "application/x-www-form-urlencoded"
      };
      // Token goes only in the `accesstoken` header (never in the URL).
      const response = await fetch(`${baseUrl}/weather/query`, {
        method: "POST",
        headers,
        body: new URLSearchParams({ coord }).toString()
      });
      attempt.httpStatus = response.status;
      const raw = await response.text();
      let payload: MobileApiEnvelope<{ weather?: string; weatherStruct?: string }> | null = null;
      try {
        payload = parseCorosMobileJson(raw) as MobileApiEnvelope<{ weather?: string; weatherStruct?: string }>;
      } catch {
        attempt.error = `Unreadable response (${raw.length} bytes)`;
      }
      if (!payload) continue;
      attempt.result = mobileApiResult(payload) || null;
      attempt.message = payload.message ?? null;
      const weather = typeof payload.data?.weather === "string" ? payload.data.weather : undefined;
      const weatherStruct = typeof payload.data?.weatherStruct === "string" ? payload.data.weatherStruct : undefined;
      attempt.hasWeather = Boolean(weather);
      attempt.hasWeatherStruct = Boolean(weatherStruct);
      if (!weather) continue;
      const forecast = decodeWeatherMessage("WeatherForecastUI", Buffer.from(weather, "base64"));
      const summary = summarizeForecast(forecast);
      attempt.city = summary.city;
      attempt.lat = summary.lat;
      attempt.long = summary.long;
      decodedByShape[shape] = summary;
      // lat/long may be E7 or E5 etc.; pick the scale that lands nearest SF.
      const distance = summary.lat !== null && summary.long !== null
        ? Math.min(...[1, 1e5, 1e6, 1e7].map((scale) =>
          Math.abs(summary.lat! / scale - lat) + Math.abs(summary.long! / scale - lng)))
        : 1000;
      if (!best || distance < best.distance) best = { shape, weather, weatherStruct, distance };
    } catch (error) {
      attempt.error = error instanceof Error ? error.message : String(error);
    }
  }

  let forecast: unknown = null;
  let forecastGeneric: unknown = null;
  let forecastSummary: WeatherForecastSummary | null = null;
  let structReport: WeatherStructReport | null = null;
  if (best?.weather) {
    const bytes = Buffer.from(best.weather, "base64");
    const decoded = decodeWeatherMessage("WeatherForecastUI", bytes);
    forecast = decoded;
    forecastGeneric = decodeProtobufGeneric(bytes);
    forecastSummary = summarizeForecast(decoded);
  }
  if (best?.weatherStruct) {
    structReport = decodeWeatherStruct(Buffer.from(best.weatherStruct, "base64"));
  }

  const outputPath = path.join(app.getPath("userData"),
    label === "sf" ? "coros-weather-probe.json" : `coros-weather-probe-${label}.json`);
  const report = {
    generatedAt: new Date().toISOString(),
    region: session.region ?? DEFAULT_WATCHFACE_REGION,
    endpoint: `${baseUrl}/weather/query`,
    query: { lat, lng, label },
    workingShape: best?.shape ?? null,
    attempts,
    summariesByShape: decodedByShape,
    forecastSummary,
    weatherStruct: structReport,
    forecast,
    forecastGeneric,
    rawBase64: best ? { weather: best.weather ?? null, weatherStruct: best.weatherStruct ?? null } : null
  };
  fs.writeFileSync(outputPath, JSON.stringify(report, null, 2));

  return {
    outputPath,
    workingShape: best?.shape ?? null,
    attempts,
    forecastSummary,
    weatherStruct: (structReport?.sections ?? []).map(({ byte0, byte1, length, trailer, headerHex }) =>
      ({ byte0, byte1, length, trailer, headerHex }))
  };
}

/**
 * Dev-only: COROS's own weather for a place, in the section-per-entry form
 * (`weatherStruct`) the phone app forwards to the watch as file 80.
 */
export async function fetchCorosWeatherStruct(
  input: { lat: number; lng: number }
): Promise<{ weatherStruct: Buffer; summary: WeatherForecastSummary | null }> {
  const session = await requireSession();
  const { lat, lng } = input ?? {};
  if (typeof lat !== "number" || typeof lng !== "number" || !Number.isFinite(lat) || !Number.isFinite(lng) ||
    Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    throw new Error("Enter a valid latitude and longitude.");
  }
  const response = await fetch(`${mobileApiBaseUrl(session.region)}/weather/query`, {
    method: "POST",
    headers: {
      ...mobileHeaders(session.accessToken, session.userId),
      "Content-Type": "application/x-www-form-urlencoded"
    },
    body: new URLSearchParams({ coord: `${lng},${lat}` }).toString()
  });
  if (!response.ok) throw new Error(`COROS weather request failed (HTTP ${response.status}).`);
  const payload = parseCorosMobileJson(await response.text()) as MobileApiEnvelope<{ weather?: string; weatherStruct?: string }>;
  const result = mobileApiResult(payload);
  if (result !== API_SUCCESS || typeof payload.data?.weatherStruct !== "string") {
    throw new Error(`COROS returned no weather (${payload.message ?? "no message"}, COROS ${result || "unknown"}).`);
  }
  const weather = payload.data.weather;
  return {
    weatherStruct: Buffer.from(payload.data.weatherStruct, "base64"),
    summary: typeof weather === "string"
      ? summarizeForecast(decodeWeatherMessage("WeatherForecastUI", Buffer.from(weather, "base64")))
      : null
  };
}

/** Lists paired watches from the authenticated account's mobile profile. */
export async function listCorosPairedDevices(): Promise<CorosPairedDevice[]> {
  const session = await requireSession();
  const response = await mobileRequest<unknown>("/user/profile", {
    method: "POST",
    accessToken: session.accessToken,
    userId: session.userId,
    // The captured app request includes a local calibration sync blob. It is
    // not needed to read the account's deviceParamList and is never stored.
    body: JSON.stringify({ clientType: 1 })
  });
  return normalizeCorosPairedDevices(response.data);
}

/** Lists activity gear from the authenticated COROS mobile account. */
export async function queryCorosGear(): Promise<CorosGearCatalog> {
  const session = await requireSession();
  const response = await mobileRequest<unknown>("/user/gear/query", {
    method: "GET",
    accessToken: session.accessToken,
    userId: session.userId,
    extraHeaders: { "Content-Type": "application/json" }
  });
  return normalizeCorosGearCatalog(response.data);
}

/**
 * Adds gear through the mobile endpoint, then mirrors the Android client's
 * follow-up query so the renderer receives the server-assigned gear ID.
 */
export async function saveCorosGear(
  input: CorosGearSaveInput
): Promise<CorosGearCatalog> {
  const session = await requireSession();
  await mobileRequest<unknown>("/user/gear/save", {
    method: "POST",
    accessToken: session.accessToken,
    userId: session.userId,
    body: buildCorosGearSaveBody(input)
  });
  return queryCorosGear();
}

/** A compiled on-watch BIN (614A, 062R…), or null for anything else. */
async function readCompiledWatchface(filePath: string): Promise<Buffer | null> {
  const handle = await fs.promises.open(path.resolve(filePath), "r");
  try {
    const head = Buffer.alloc(4);
    const { bytesRead } = await handle.read(head, 0, 4, 0);
    if (bytesRead < 4 || !parseCorosFaceMagic(head.toString("latin1"))) return null;
    const { size } = await handle.stat();
    if (size > MAX_ARCHIVE_BYTES) throw new Error("The watch face file must be under 100 MB.");
    return await fs.promises.readFile(path.resolve(filePath));
  } finally {
    await handle.close();
  }
}

/** Opens a compiled BIN the way Studio opens an official face: an editable recovered copy. */
async function selectCompiledWatchface(filePath: string, bytes: Buffer): Promise<CorosWatchfaceArchive> {
  const name = path.basename(filePath).replace(/\.bin$/i, "")
    .replace(/[\u0000-\u001f\u007f/\\:*?"<>|]/g, "").trim().slice(0, 60) || "COROS watchface";
  const recovered = recoverCompiledCorosWatchface(bytes, name);
  const outputDirectory = path.join(app.getPath("userData"), "watchface-official-editor");
  await fs.promises.mkdir(outputDirectory, { recursive: true });
  const editablePath = path.join(outputDirectory, `${name}-${crypto.randomUUID().slice(0, 8)}.zip`);
  await fs.promises.writeFile(editablePath, recovered.zip);
  try {
    const inspected = await inspectArchive(editablePath);
    // Same-screen watches (APEX 4 and NOMAD) share one BIN, so only a unique fit names the watch.
    const targets = watchfaceTargetsForMagic(bytes.toString("latin1", 0, 4));
    const selected: SelectedArchive = {
      ...inspected,
      fileName: `${name}.bin`,
      ...(targets.length === 1 ? { firmwareType: targets[0].firmwareType } : {})
    };
    selectedArchives.set(selected.archiveId, selected);
    return toPublicArchive(selected);
  } catch (caught) {
    await fs.promises.rm(editablePath, { force: true });
    throw caught;
  }
}

/**
 * Validate the selected package before it can be published. The opaque ID
 * deliberately prevents the renderer from asking the main process to upload
 * an arbitrary local file path.
 */
export async function selectCorosWatchfaceArchive(
  archivePath: string
): Promise<CorosWatchfaceArchive> {
  const compiled = await readCompiledWatchface(archivePath);
  if (compiled) return selectCompiledWatchface(archivePath, compiled);
  const editablePackage = await readCorosWatchfaceProjectPackage(archivePath);
  if (!editablePackage) {
    const selected = await inspectArchive(archivePath);
    selectedArchives.set(selected.archiveId, selected);
    return toPublicArchive(selected);
  }

  const temporaryDirectory = await fs.promises.mkdtemp(
    path.join(app.getPath("temp"), "coroslink-watchface-")
  );
  const starterPath = path.join(temporaryDirectory, "starter.dat");
  await fs.promises.writeFile(starterPath, editablePackage.starterArchive);
  let inspected: SelectedArchive;
  try {
    inspected = await inspectArchive(starterPath);
  } catch (caught) {
    await fs.promises.rm(temporaryDirectory, { recursive: true, force: true });
    throw caught;
  }
  if (inspected.sourceTemplateId !== editablePackage.manifest.sourceTemplateId) {
    await fs.promises.rm(temporaryDirectory, { recursive: true, force: true });
    throw new Error("The editable project does not match its bundled starter template.");
  }
  const selected: SelectedArchive = {
    ...inspected,
    fileName: path.basename(archivePath),
    ...(editablePackage.manifest.firmwareType
      ? { firmwareType: editablePackage.manifest.firmwareType }
      : {}),
    editableProject: {
      name: editablePackage.manifest.name,
      design: editablePackage.manifest.design,
      ...(editablePackage.manifest.openAsTemplate === true ? { openAsTemplate: true } : {})
    }
  };
  selectedArchives.set(selected.archiveId, selected);
  return toPublicArchive(selected);
}

/**
 * Rebuilds a starter only when the website validator would reject it as-is
 * (editor recovery blobs, missing DIY manifest fields, stray entries). A
 * conforming starter is copied byte for byte.
 */
async function distributableStarterArchive(
  archivePath: string,
  fallbackName: string
): Promise<Buffer> {
  const bytes = await fs.promises.readFile(archivePath);
  const unzipper = require("unzipper") as UnzipperModule;
  const directory = await unzipper.Open.buffer(bytes);
  const files = await Promise.all(
    directory.files
      .filter((entry) => entry.type === "File")
      .map(async (entry) => ({ name: entry.path, data: await entry.buffer() }))
  );
  const directories = directory.files
    .filter((entry) => entry.type === "Directory")
    .map((entry) => entry.path);
  const standardized = standardizeWatchfacePackage(files, directories, fallbackName);
  return standardized.changed ? createStoreZip(standardized.entries) : bytes;
}

/**
 * Build a portable project ZIP for website distribution. The original starter
 * is kept separate from the design state so importing and exporting again does
 * not apply layout changes twice. The starter itself is reduced to the
 * website's DAT standard so the upload validator accepts it.
 */
export async function exportCorosWatchfaceProject(
  input: CorosWatchfaceProjectExportInput,
  destinationPath: string
): Promise<void> {
  if (!input || typeof input.sourceArchiveId !== "string") {
    throw new Error("Choose a starter template before exporting the project.");
  }
  const source = requireSelectedArchive(input.sourceArchiveId);
  const verified = await inspectArchive(source.path, source.archiveId);
  if (verified.modifiedMs !== source.modifiedMs) {
    throw new Error(
      "The starter template changed. Open the project again before exporting."
    );
  }
  const name = sanitizeProjectName(input.name);
  validateProjectDesign(input.design);
  const firmwareType =
    normalizeOptionalFirmwareType(input.firmwareType) ?? source.firmwareType;
  const preview = decodePortableProjectPreview(input.previewDataUrl);
  const previewAnimation = portablePreviewAnimation(input.previewAnimation, preview);
  const files = [
    { name: "starter.dat", data: await distributableStarterArchive(source.path, name) },
    { name: "preview.png", data: preview }
  ];
  const manifest: CorosLinkWatchfaceProjectManifest = {
    format: "coroslink-watchface-project",
    version: 1,
    name,
    sourceTemplateId: verified.sourceTemplateId,
    ...(firmwareType ? { firmwareType } : {}),
    design: input.design,
    ...(previewAnimation ? { previewAnimation } : {}),
    exportedBy: projectExportStamp(files, app?.getVersion?.())
  };
  const projectZip = createStoreZip([
    {
      name: "coroslink-project.json",
      data: Buffer.from(JSON.stringify(manifest), "utf8")
    },
    ...files
  ]);
  if (projectZip.byteLength > MAX_PROJECT_PACKAGE_BYTES) {
    throw new Error("The editable watch-face package is too large to export.");
  }
  await fs.promises.writeFile(destinationPath, projectZip);
}

export async function readCorosWatchfaceProjectPackage(
  packagePath: string
): Promise<CorosLinkWatchfaceProjectPackage | null> {
  const stat = await fs.promises.stat(packagePath);
  if (!stat.isFile() || stat.size <= 0 || stat.size > MAX_PROJECT_PACKAGE_BYTES) {
    throw new Error("The editable watch-face package must be smaller than 100 MB.");
  }
  const directory = await openTemplateArchive(packagePath);
  const files = directory.files.filter(
    (entry) => entry.type === "File" && !entry.path.startsWith("__MACOSX/")
  );
  const manifestEntries = files.filter((entry) =>
    /^(?:[^/]+\/)?(?:coroslink-project|project)\.json$/i.test(entry.path)
  );
  if (manifestEntries.length > 1) {
    throw new Error(
      "The editable watch-face package contains multiple project manifests."
    );
  }
  const manifestEntry = manifestEntries[0];
  if (!manifestEntry) return null;
  // Ordinary DAT/ZIP faces use the watch-face inventory limits. Detect the
  // project manifest before applying the much smaller outer-package limit.
  validateArchiveInventory(
    directory.files,
    MAX_PROJECT_PACKAGE_FILES,
    MAX_PROJECT_PACKAGE_EXPANDED_BYTES,
    MAX_PROJECT_PACKAGE_BYTES,
    8,
    "editable watch-face package"
  );
  // Finder's Compress action commonly wraps selected project files in one
  // enclosing folder. Resolve the remaining required entries relative to the
  // manifest so these otherwise valid packages import like root-level exports.
  const packagePrefix = manifestEntry.path.slice(
    0,
    -"coroslink-project.json".length
  );
  const datEntries = files.filter((entry) => {
    const relativePath = entry.path.slice(packagePrefix.length);
    return (
      entry.path.startsWith(packagePrefix) &&
      !relativePath.includes("/") &&
      /^[^/\\\u0000-\u001f\u007f]{1,100}\.dat$/i.test(relativePath)
    );
  });
  if (datEntries.length !== 1) {
    throw new Error("The editable watch-face package must contain exactly one DAT archive.");
  }
  const resolvedStarterEntry = datEntries[0]!;
  const previewEntry = files.find(
    (entry) => entry.path === `${packagePrefix}preview.png`
  );
  assertPackageEntrySize(
    manifestEntry,
    MAX_PROJECT_MANIFEST_BYTES,
    "project manifest"
  );
  assertPackageEntrySize(
    resolvedStarterEntry,
    MAX_ARCHIVE_BYTES,
    "starter archive"
  );
  if (previewEntry) {
    assertPackageEntrySize(previewEntry, MAX_ARTWORK_BYTES, "preview image");
  }

  let manifest: CorosLinkWatchfaceProjectManifest;
  try {
    manifest = JSON.parse(
      (await manifestEntry.buffer()).toString("utf8")
    ) as CorosLinkWatchfaceProjectManifest;
  } catch {
    throw new Error("The editable watch-face project manifest is not valid JSON.");
  }
  if (
    manifest.format !== "coroslink-watchface-project" ||
    manifest.version !== 1 ||
    typeof manifest.name !== "string" ||
    typeof manifest.sourceTemplateId !== "string" ||
    !/^\d{1,20}$/.test(manifest.sourceTemplateId)
  ) {
    throw new Error("This is not a supported CorosLink watch-face project.");
  }
  const normalizedFirmwareType = normalizeOptionalFirmwareType(
    manifest.firmwareType
  );
  const {
    firmwareType: _firmwareType,
    openAsTemplate: _openAsTemplate,
    previewAnimation: _previewAnimation,
    ...manifestWithoutOptionalFields
  } = manifest;
  manifest = {
    ...manifestWithoutOptionalFields,
    name: sanitizeProjectName(manifest.name),
    ...(normalizedFirmwareType ? { firmwareType: normalizedFirmwareType } : {}),
    ...(manifest.openAsTemplate === true ? { openAsTemplate: true } : {})
  };
  validateProjectDesign(manifest.design);
  const starterArchive = await resolvedStarterEntry.buffer();
  const preview = previewEntry ? await previewEntry.buffer() : undefined;
  if (starterArchive.byteLength > MAX_ARCHIVE_BYTES) {
    throw new Error("The editable watch-face starter archive is too large.");
  }
  if (preview && preview.byteLength > MAX_ARTWORK_BYTES) {
    throw new Error("The editable watch-face preview is too large.");
  }
  if (preview) {
    assertPngBytes(preview, "The editable watch-face preview is not a PNG image.");
  }
  return { manifest, starterArchive, ...(preview ? { preview } : {}) };
}

function assertPackageEntrySize(
  entry: UnzipperFile,
  maximum: number,
  label: string
): void {
  const size = entry.uncompressedSize ?? entry.size;
  if (!Number.isFinite(size) || !size || size < 1 || size > maximum) {
    throw new Error(`The editable watch-face ${label} has an invalid size.`);
  }
}

const PNG_DATA_URL = /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/;
const MAX_PREVIEW_ANIMATION_FRAMES = 44;

/**
 * The website's copy of the animation, checked so the site never gets a malformed one:
 * PNG layers the size of the preview, one delay per frame. Anything off is left out
 * (the website then shows the still preview), never an export error.
 */
function portablePreviewAnimation(
  value: CorosWatchfacePreviewAnimation | undefined,
  preview: Buffer
): CorosWatchfacePreviewAnimation | undefined {
  if (!value || typeof value !== "object") return undefined;
  const finite = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);
  const { size, x, y, width, height, delays, frames, under, over, watch } = value;
  const previewSize = preview.byteLength >= 24 ? [preview.readUInt32BE(16), preview.readUInt32BE(20)] : [];
  const ok =
    value.version === 1 &&
    Number.isInteger(size) && size >= 64 && size <= 2048 &&
    previewSize[0] === size && previewSize[1] === size &&
    [x, y].every((n) => finite(n) && Math.abs(n) <= size * 2) &&
    [width, height].every((n) => finite(n) && n > 0 && n <= size * 2) &&
    Array.isArray(frames) && frames.length >= 1 && frames.length <= MAX_PREVIEW_ANIMATION_FRAMES &&
    Array.isArray(delays) && delays.length === frames.length &&
    delays.every((delay) => Number.isInteger(delay) && delay >= 1 && delay <= 65535) &&
    [under, over, ...frames].every((url) => typeof url === "string" && PNG_DATA_URL.test(url)) &&
    (watch === undefined || (typeof watch === "string" && /^[a-z0-9-]{1,40}$/.test(watch)));
  if (!ok) return undefined;
  const bytes = [under, over, ...frames].reduce((sum, url) => sum + url.length, 0);
  if (bytes > MAX_PREVIEW_ANIMATION_BYTES) return undefined;
  return { version: 1, size, x, y, width, height, delays: [...delays], frames: [...frames], under, over, ...(watch ? { watch } : {}) };
}

function decodePortableProjectPreview(dataUrl: string): Buffer {
  const prefix = "data:image/png;base64,";
  if (typeof dataUrl !== "string" || !dataUrl.startsWith(prefix)) {
    throw new Error("The editable watch-face preview must be a PNG image.");
  }
  const encoded = dataUrl.slice(prefix.length);
  if (!encoded || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) {
    throw new Error("The editable watch-face preview is not valid base64 data.");
  }
  const preview = Buffer.from(encoded, "base64");
  if (preview.byteLength === 0 || preview.byteLength > MAX_ARTWORK_BYTES) {
    throw new Error("The editable watch-face preview must be smaller than 10 MB.");
  }
  assertPngBytes(preview, "The editable watch-face preview is not a PNG image.");
  return preview;
}

function assertPngBytes(bytes: Buffer, message: string): void {
  const pngSignature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (bytes.byteLength < pngSignature.byteLength || !bytes.subarray(0, 8).equals(pngSignature)) {
    throw new Error(message);
  }
}

interface StoredWatchfaceProject {
  projectId: string;
  name: string;
  updatedAt: string;
  /** Decimal text; older saves stored a number and are migrated on read. */
  sourceTemplateId: string;
  firmwareType?: string;
  design: CorosWatchfaceProjectSaveInput["design"];
}

function watchfaceProjectsDirectory(): string {
  return path.join(app.getPath("userData"), "watchface-projects");
}

function encodeProjectPreviewDataUrl(preview: Buffer): string {
  return `data:image/png;base64,${preview.toString("base64")}`;
}

async function readStoredProjectPreview(
  projectDirectory: string
): Promise<string | undefined> {
  try {
    const previewPath = path.join(projectDirectory, PROJECT_PREVIEW_FILE_NAME);
    const stat = await fs.promises.stat(previewPath);
    if (!stat.isFile() || stat.size <= 0 || stat.size > MAX_ARTWORK_BYTES) {
      return undefined;
    }
    const preview = await fs.promises.readFile(previewPath);
    assertPngBytes(preview, "The saved watchface preview is not a PNG image.");
    return encodeProjectPreviewDataUrl(preview);
  } catch {
    // A missing or damaged thumbnail must never make the underlying project
    // unavailable. The renderer can rebuild and replace it on demand.
    return undefined;
  }
}

async function writeStoredProjectPreview(
  projectDirectory: string,
  preview: Buffer
): Promise<void> {
  const previewPath = path.join(projectDirectory, PROJECT_PREVIEW_FILE_NAME);
  const temporaryPreview = `${previewPath}.${crypto.randomUUID()}.tmp`;
  try {
    await fs.promises.writeFile(temporaryPreview, preview);
    await fs.promises.rename(temporaryPreview, previewPath);
  } finally {
    await fs.promises.rm(temporaryPreview, { force: true }).catch(() => undefined);
  }
}

function validateProjectId(value: string | undefined): string {
  if (value === undefined) {
    return crypto.randomUUID();
  }
  if (!/^[a-f0-9-]{36}$/i.test(value)) {
    throw new Error("The saved watchface project ID is invalid.");
  }
  return value;
}

function validateProjectDesign(
  design: CorosWatchfaceProjectSaveInput["design"]
): string {
  if (!design || typeof design !== "object" || design.version !== 1) {
    throw new Error("The watchface project design is invalid.");
  }
  const encoded = JSON.stringify(design);
  if (Buffer.byteLength(encoded, "utf8") > MAX_PROJECT_BYTES) {
    throw new Error("The watchface project is too large to save.");
  }
  return encoded;
}

function sanitizeProjectName(value: string): string {
  const name = value.replace(/[\u0000-\u001f\u007f]/g, "").trim();
  if (!name || name.length > 80) {
    throw new Error("Project names must contain between 1 and 80 characters.");
  }
  return name;
}

export function createDuplicateProjectName(
  sourceName: string,
  existingNames: Iterable<string>
): string {
  const sanitizedSourceName = sanitizeProjectName(sourceName);
  const copyMatch = sanitizedSourceName.match(
    /^(.*?)\s+copy(?:\s+(\d+))?$/i
  );
  const rootName = copyMatch?.[1]?.trim() || sanitizedSourceName;
  const sourceCopyNumber = copyMatch?.[2] ? Number(copyMatch[2]) : 1;
  const firstCopyNumber = copyMatch
    ? Number.isSafeInteger(sourceCopyNumber) &&
      sourceCopyNumber < Number.MAX_SAFE_INTEGER
      ? sourceCopyNumber + 1
      : 2
    : 1;
  const occupiedNames = new Set(
    Array.from(existingNames, (name) => name.trim().toLowerCase())
  );

  for (let copyNumber = firstCopyNumber; ; copyNumber += 1) {
    const suffix = copyNumber === 1 ? " copy" : ` copy ${copyNumber}`;
    const truncatedRoot = rootName
      .slice(0, Math.max(1, 80 - suffix.length))
      .trimEnd();
    const candidate = `${truncatedRoot}${suffix}`;
    if (!occupiedNames.has(candidate.toLowerCase())) {
      return candidate;
    }
  }
}

async function readStoredWatchfaceProject(
  projectId: string
): Promise<StoredWatchfaceProject> {
  const id = validateProjectId(projectId);
  const manifestPath = path.join(watchfaceProjectsDirectory(), id, "project.json");
  const stat = await fs.promises.stat(manifestPath);
  if (!stat.isFile() || stat.size <= 0 || stat.size > MAX_PROJECT_BYTES) {
    throw new Error("The saved watchface project is unreadable.");
  }
  const parsed = JSON.parse(
    await fs.promises.readFile(manifestPath, "utf8")
  ) as Omit<StoredWatchfaceProject, "sourceTemplateId"> & {
    sourceTemplateId: string | number;
  };
  // Migrate pre-string saves; large IDs must already be stored as text.
  const sourceTemplateId =
    typeof parsed.sourceTemplateId === "number" &&
    Number.isSafeInteger(parsed.sourceTemplateId)
      ? String(parsed.sourceTemplateId)
      : parsed.sourceTemplateId;
  if (
    parsed.projectId !== id ||
    typeof parsed.name !== "string" ||
    typeof parsed.updatedAt !== "string" ||
    typeof sourceTemplateId !== "string" ||
    !/^\d{1,20}$/.test(sourceTemplateId) ||
    !parsed.design ||
    parsed.design.version !== 1
  ) {
    throw new Error("The saved watchface project metadata is invalid.");
  }
  const firmwareType = normalizeOptionalFirmwareType(parsed.firmwareType);
  return {
    ...parsed,
    sourceTemplateId,
    ...(firmwareType ? { firmwareType } : {})
  };
}

export async function saveCorosWatchfaceProject(
  input: CorosWatchfaceProjectSaveInput
): Promise<CorosWatchfaceProject> {
  if (!input || typeof input.sourceArchiveId !== "string") {
    throw new Error("Choose a starter template before saving the project.");
  }
  const source = requireSelectedArchive(input.sourceArchiveId);
  const projectId = validateProjectId(input.projectId);
  const name = sanitizeProjectName(input.name);
  validateProjectDesign(input.design);
  const preview = input.previewDataUrl
    ? decodePortableProjectPreview(input.previewDataUrl)
    : undefined;
  const projectDirectory = path.join(watchfaceProjectsDirectory(), projectId);
  const templatePath = path.join(projectDirectory, "starter.dat");
  const manifestPath = path.join(projectDirectory, "project.json");
  await fs.promises.mkdir(projectDirectory, { recursive: true });
  if (path.resolve(source.path) !== path.resolve(templatePath)) {
    const temporaryTemplate = `${templatePath}.tmp`;
    await fs.promises.copyFile(source.path, temporaryTemplate);
    await fs.promises.rename(temporaryTemplate, templatePath);
  }
  const updatedAt = new Date().toISOString();
  const projectFirmwareType =
    normalizeOptionalFirmwareType(input.firmwareType) ?? source.firmwareType;
  const stored: StoredWatchfaceProject = {
    projectId,
    name,
    updatedAt,
    sourceTemplateId: source.sourceTemplateId,
    ...(projectFirmwareType ? { firmwareType: projectFirmwareType } : {}),
    design: input.design
  };
  const temporaryManifest = `${manifestPath}.tmp`;
  if (preview) {
    await writeStoredProjectPreview(projectDirectory, preview);
  }
  await fs.promises.writeFile(temporaryManifest, JSON.stringify(stored), "utf8");
  await fs.promises.rename(temporaryManifest, manifestPath);
  {
    const { design: _design, ...summary } = stored;
    await rememberProjectSummary(projectDirectory, summary);
  }
  if (!preview) {
    await fs.promises.rm(
      path.join(projectDirectory, PROJECT_PREVIEW_FILE_NAME),
      { force: true }
    );
  }
  const selected = {
    ...(await inspectArchive(templatePath)),
    ...(stored.firmwareType ? { firmwareType: stored.firmwareType } : {})
  };
  selectedArchives.set(selected.archiveId, selected);
  return {
    ...stored,
    ...(preview ? { previewDataUrl: encodeProjectPreviewDataUrl(preview) } : {}),
    archive: toPublicArchive(selected)
  };
}

type StoredProjectSummary = Omit<StoredWatchfaceProject, "design">;

interface StoredProjectSummaryIndex {
  version: 1;
  manifestSize: number;
  manifestMtimeMs: number;
  summary: StoredProjectSummary;
}

const projectSummaryMemo = new Map<string, StoredProjectSummaryIndex>();

function isStoredProjectSummary(value: unknown, projectId: string): value is StoredProjectSummary {
  if (!value || typeof value !== "object") return false;
  const summary = value as Record<string, unknown>;
  return (
    summary.projectId === projectId &&
    typeof summary.name === "string" &&
    typeof summary.updatedAt === "string" &&
    typeof summary.sourceTemplateId === "string" &&
    /^\d{1,20}$/.test(summary.sourceTemplateId) &&
    (summary.firmwareType === undefined || typeof summary.firmwareType === "string")
  );
}

async function writeProjectSummaryIndex(
  projectDirectory: string,
  index: StoredProjectSummaryIndex
): Promise<void> {
  const indexPath = path.join(projectDirectory, PROJECT_SUMMARY_FILE_NAME);
  const temporaryPath = `${indexPath}.${crypto.randomUUID()}.tmp`;
  try {
    await fs.promises.writeFile(temporaryPath, JSON.stringify(index), "utf8");
    await fs.promises.rename(temporaryPath, indexPath);
  } catch {
    // The sidecar is only a cache of project.json.
  } finally {
    await fs.promises.rm(temporaryPath, { force: true }).catch(() => undefined);
  }
}

async function rememberProjectSummary(
  projectDirectory: string,
  summary: StoredProjectSummary
): Promise<void> {
  const stat = await fs.promises
    .stat(path.join(projectDirectory, "project.json"))
    .catch(() => null);
  if (!stat) return;
  const index: StoredProjectSummaryIndex = {
    version: 1,
    manifestSize: stat.size,
    manifestMtimeMs: stat.mtimeMs,
    summary
  };
  projectSummaryMemo.set(summary.projectId, index);
  await writeProjectSummaryIndex(projectDirectory, index);
}

/**
 * Project metadata without the design. Manifests can be tens of MB of
 * embedded artwork, so the summary is cached in memory and in a sidecar file
 * keyed to the manifest's size and mtime; any other writer invalidates it.
 */
async function readProjectSummary(projectId: string): Promise<StoredProjectSummary> {
  const id = validateProjectId(projectId);
  const projectDirectory = path.join(watchfaceProjectsDirectory(), id);
  const stat = await fs.promises.stat(path.join(projectDirectory, "project.json"));
  const current = (index: unknown): index is StoredProjectSummaryIndex => {
    if (!index || typeof index !== "object") return false;
    const candidate = index as Partial<StoredProjectSummaryIndex>;
    return (
      candidate.version === 1 &&
      candidate.manifestSize === stat.size &&
      candidate.manifestMtimeMs === stat.mtimeMs &&
      isStoredProjectSummary(candidate.summary, id)
    );
  };
  const memo = projectSummaryMemo.get(id);
  if (current(memo)) return memo.summary;
  try {
    const sidecar: unknown = JSON.parse(
      await fs.promises.readFile(path.join(projectDirectory, PROJECT_SUMMARY_FILE_NAME), "utf8")
    );
    if (current(sidecar)) {
      projectSummaryMemo.set(id, sidecar);
      return sidecar.summary;
    }
  } catch {
    // Missing or stale sidecar: rebuild it from the manifest below.
  }
  const { design: _design, ...summary } = await readStoredWatchfaceProject(id);
  const index: StoredProjectSummaryIndex = {
    version: 1,
    manifestSize: stat.size,
    manifestMtimeMs: stat.mtimeMs,
    summary
  };
  projectSummaryMemo.set(id, index);
  await writeProjectSummaryIndex(projectDirectory, index);
  return summary;
}

async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  run: (item: T) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await run(items[index]!);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

/**
 * Lists saved projects. `includePreviews: false` skips inlining every
 * thumbnail (hundreds of KB each) and reports `previewUpdatedAt` instead, so
 * the dashboard can fetch only the thumbnails it shows.
 */
export async function listCorosWatchfaceProjects(
  options: CorosWatchfaceProjectListOptions = {}
): Promise<CorosWatchfaceProjectSummary[]> {
  const includePreviews = options?.includePreviews !== false;
  const directory = watchfaceProjectsDirectory();
  await fs.promises.mkdir(directory, { recursive: true });
  const entries = await fs.promises.readdir(directory, { withFileTypes: true });
  const projects = await mapWithConcurrency(
    entries.filter((entry) => entry.isDirectory()),
    PROJECT_LIST_CONCURRENCY,
    async (entry): Promise<CorosWatchfaceProjectSummary | null> => {
      try {
        const summary = await readProjectSummary(entry.name);
        const projectDirectory = path.join(directory, summary.projectId);
        if (includePreviews) {
          const previewDataUrl = await readStoredProjectPreview(projectDirectory);
          return { ...summary, ...(previewDataUrl ? { previewDataUrl } : {}) };
        }
        const previewStat = await fs.promises
          .stat(path.join(projectDirectory, PROJECT_PREVIEW_FILE_NAME))
          .catch(() => null);
        return {
          ...summary,
          ...(previewStat?.isFile() && previewStat.size > 0
            ? { previewUpdatedAt: previewStat.mtime.toISOString() }
            : {})
        };
      } catch {
        return null;
      }
    }
  );
  return projects
    .filter((project): project is CorosWatchfaceProjectSummary => Boolean(project))
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
}

/** The stored dashboard thumbnail, or null when it must be rendered. */
export async function loadCorosWatchfaceProjectPreview(
  projectId: string
): Promise<string | null> {
  const id = validateProjectId(projectId);
  return (await readStoredProjectPreview(path.join(watchfaceProjectsDirectory(), id))) ?? null;
}

export async function loadCorosWatchfaceProject(
  projectId: string
): Promise<CorosWatchfaceProject> {
  const stored = await readStoredWatchfaceProject(projectId);
  const projectDirectory = path.join(
    watchfaceProjectsDirectory(),
    stored.projectId
  );
  const previewDataUrlPromise = readStoredProjectPreview(projectDirectory);
  const primaryTemplatePath = path.join(projectDirectory, "starter.dat");
  const legacyTemplatePath = path.join(projectDirectory, "starter.zip");
  const templatePath = (await pathIsFile(primaryTemplatePath))
    ? primaryTemplatePath
    : (await pathIsFile(legacyTemplatePath))
      ? legacyTemplatePath
      : primaryTemplatePath;
  await normalizeNestedProjectStarter(templatePath);
  const selected = {
    ...(await inspectArchive(templatePath)),
    ...(stored.firmwareType ? { firmwareType: stored.firmwareType } : {})
  };
  selectedArchives.set(selected.archiveId, selected);
  const previewDataUrl = await previewDataUrlPromise;
  return {
    ...stored,
    ...(previewDataUrl ? { previewDataUrl } : {}),
    archive: toPublicArchive(selected)
  };
}

export async function cacheCorosWatchfaceProjectPreview(
  projectId: string,
  previewDataUrl: string
): Promise<void> {
  const id = validateProjectId(projectId);
  const projectDirectory = path.join(watchfaceProjectsDirectory(), id);
  if (!(await pathIsFile(path.join(projectDirectory, "project.json")))) {
    throw new Error("The saved watchface project does not exist.");
  }
  await writeStoredProjectPreview(
    projectDirectory,
    decodePortableProjectPreview(previewDataUrl)
  );
}

export async function duplicateCorosWatchfaceProject(
  projectId: string
): Promise<CorosWatchfaceProject> {
  const sourceProject = await loadCorosWatchfaceProject(projectId);
  const existingProjects = await listCorosWatchfaceProjects();
  return saveCorosWatchfaceProject({
    name: createDuplicateProjectName(
      sourceProject.name,
      existingProjects.map((project) => project.name)
    ),
    sourceArchiveId: sourceProject.archive.archiveId,
    ...(sourceProject.firmwareType
      ? { firmwareType: sourceProject.firmwareType }
      : {}),
    design: structuredClone(sourceProject.design),
    ...(sourceProject.previewDataUrl
      ? { previewDataUrl: sourceProject.previewDataUrl }
      : {})
  });
}

async function pathIsFile(filePath: string): Promise<boolean> {
  try {
    return (await fs.promises.stat(filePath)).isFile();
  } catch (caught) {
    if ((caught as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw caught;
  }
}

/**
 * Finder commonly wraps an edited archive in one enclosing folder and adds
 * __MACOSX/.DS_Store entries. COROS requires info.json and the resolution
 * folders at the ZIP root, so repair that unambiguous shape on project load.
 */
async function normalizeNestedProjectStarter(templatePath: string): Promise<void> {
  const directory = await openTemplateArchive(templatePath);
  const files = directory.files.filter((entry) => entry.type === "File");
  if (files.some((entry) => entry.path === "info.json")) {
    return;
  }
  const manifestCandidates = files.filter(
    (entry) =>
      /^[^/]+\/info\.json$/i.test(entry.path) &&
      !entry.path.startsWith("__MACOSX/")
  );
  if (manifestCandidates.length !== 1) {
    return;
  }
  const prefix = manifestCandidates[0]!.path.slice(0, -"info.json".length);
  const nestedFiles = files.filter(
    (entry) =>
      entry.path.startsWith(prefix) &&
      !entry.path.includes("/__MACOSX/") &&
      !/(^|\/)\.DS_Store$/i.test(entry.path)
  );
  const normalized = await Promise.all(
    nestedFiles.map(async (entry) => ({
      name: entry.path.slice(prefix.length),
      data: await entry.buffer()
    }))
  );
  if (
    !normalized.some((entry) => entry.name === "info.json") ||
    !normalized.some((entry) => /^watchface_\d+x\d+\/config\.txt$/i.test(entry.name))
  ) {
    return;
  }
  const backupPath = `${templatePath}.nested-backup`;
  try {
    await fs.promises.access(backupPath);
  } catch {
    await fs.promises.copyFile(templatePath, backupPath);
  }
  const temporaryPath = `${templatePath}.normalize.tmp`;
  await fs.promises.writeFile(temporaryPath, createStoreZip(normalized));
  await fs.promises.rename(temporaryPath, templatePath);
}

export async function deleteCorosWatchfaceProject(
  projectId: string
): Promise<void> {
  const id = validateProjectId(projectId);
  projectSummaryMemo.delete(id);
  await fs.promises.rm(path.join(watchfaceProjectsDirectory(), id), {
    recursive: true,
    force: true
  });
}

function artworkMimeType(bytes: Buffer): string {
  if (bytes.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]))) {
    return "image/png";
  }
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  if (
    bytes.subarray(0, 4).toString("ascii") === "RIFF" &&
    bytes.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return "image/webp";
  }
  return "application/octet-stream";
}

/**
 * Import a user-selected image as an editor asset. It stays renderer-visible
 * only as a data URL; the original path never crosses the IPC bridge.
 *
 * The original bytes are shipped untouched: Chromium's color-managed decoder
 * honors any embedded ICC profile, while a nativeImage re-encode strips it
 * and leaves wide-gamut (Display P3) artwork looking darker than the source.
 * Oversized images are downscaled by the renderer after that correct decode.
 */
export async function loadCorosWatchfaceArtwork(
  artworkPath: string
): Promise<CorosWatchfaceArtwork> {
  const stat = await fs.promises.stat(artworkPath);
  if (!stat.isFile() || stat.size <= 0 || stat.size > MAX_ARTWORK_BYTES) {
    throw new Error("Choose an image smaller than 10 MB.");
  }

  const bytes = await fs.promises.readFile(artworkPath);
  const mimeType = artworkMimeType(bytes);
  if (mimeType === "application/octet-stream") {
    throw new Error("Choose a PNG, JPEG, or WebP image.");
  }
  // The size comes from the file header. Electron's nativeImage decoder
  // rejects some valid PNGs (16-bit, interlaced, unusual metadata) that the
  // renderer's Chromium decoder opens fine, so it is only a fallback here.
  const headerSize = imageDimensions(
    bytes,
    mimeType as "image/png" | "image/jpeg" | "image/webp"
  );
  const fallback = headerSize ? null : nativeImage.createFromPath(artworkPath);
  if (!headerSize && (!fallback || fallback.isEmpty())) {
    throw new Error("That image could not be opened.");
  }
  const size = headerSize ?? fallback!.getSize();
  return {
    dataUrl: `data:${mimeType};base64,${bytes.toString("base64")}`,
    width: size.width,
    height: size.height
  };
}

/**
 * Every `[key]=` a template declares — blank values included. COROS's compiler
 * fills the slots its template owns and drops keys the template never declared,
 * so this list is the template's capability surface, not just its content.
 */
async function declaredConfigKeys(archivePath: string): Promise<Set<string>> {
  const directory = await openTemplateArchive(archivePath);
  const keys = new Set<string>();
  for (const entry of directory.files) {
    if (entry.type !== "File" || !/^watchface_\d+x\d+\/(?:AOD)?config\.txt$/i.test(entry.path)) continue;
    const text = (await entry.buffer()).toString("utf8");
    for (const match of text.matchAll(/^[\t ]*\[([a-z0-9_]+)\][\t ]*=/gim)) keys.add(match[1]!.toLowerCase());
  }
  return keys;
}
function configKeysOf(entries: WatchfaceConversionEntry[]): Set<string> {
  const keys = new Set<string>();
  for (const entry of entries) {
    if (!/^watchface_\d+x\d+\/(?:AOD)?config\.txt$/i.test(normalizeConversionPath(entry.name))) continue;
    for (const match of entry.data.toString("utf8").matchAll(/^[\t ]*\[([a-z0-9_]+)\][\t ]*=[\t ]*\S/gim)) keys.add(match[1]!.toLowerCase());
  }
  return keys;
}
interface CarrierCacheMeta { scanned: boolean; keys: string[] }

/**
 * Resolve a carrier once per device and keep it available for offline
 * conversion. The carrier contributes the exported face's template identity,
 * and COROS compiles only what that template natively supports: a PACE Pro
 * STANDARD carrier declares no weather, metric or progress-arc slots, so a
 * recovered face built on it loses those elements on the watch even though the
 * archive carries the keys and artwork. `wanted` therefore steers the choice
 * toward the template that declares the most of what this face actually uses.
 */
async function conversionCarrier(target: WatchfaceTarget, wanted: Set<string> = new Set()): Promise<SelectedArchive> {
  const cacheDirectory = path.join(app.getPath("userData"), "watchface-conversion-carriers");
  const cachePath = path.join(cacheDirectory, `${target.model}.zip`);
  const metaPath = path.join(cacheDirectory, `${target.model}.carrier.json`);
  const usable = (archive: SelectedArchive) =>
    target.sizes.every(size => archive.resolutionDirectories.includes(`watchface_${size}x${size}`));
  let cached: SelectedArchive | undefined;
  try {
    const inspected = await inspectArchive(cachePath);
    if (usable(inspected)) cached = { ...inspected, firmwareType: target.firmwareType };
  } catch { /* Fetch the device's official carrier on first use. */ }
  if (cached) {
    let meta: CarrierCacheMeta | undefined;
    try { meta = JSON.parse(await fs.promises.readFile(metaPath, "utf8")) as CarrierCacheMeta; } catch { /* Pre-capability cache. */ }
    const keys = new Set(meta?.keys ?? [...(await declaredConfigKeys(cachePath))]);
    // A scanned carrier is already the best the catalog offered; only an
    // unscanned one is worth replacing when this face needs more than it has.
    if (meta?.scanned || [...wanted].every(key => keys.has(key))) return cached;
  }
  const scan = async () => {
    const themes = await listCorosWatchfaceThemes({ firmwareType: target.firmwareType, catalog: "editable" });
    const ranked = themes.filter(theme => theme.packageUrl).sort((a, b) => {
      const rank = (name: string) => /^(BOLD|SIMPLE)$/i.test(name) ? 0 : 1;
      return rank(a.name) - rank(b.name) || (a.id ?? "").localeCompare(b.id ?? "");
    });
    let best: { archive: SelectedArchive; keys: Set<string>; covered: number } | undefined;
    for (const theme of ranked.slice(0, 8)) {
      const downloaded = await downloadCorosWatchfaceTheme({ packageUrl: theme.packageUrl!, name: theme.name, firmwareType: target.firmwareType });
      if (!downloaded.archive) continue;
      const selected = requireSelectedArchive(downloaded.archive.archiveId);
      if (!usable(selected)) continue;
      const keys = await declaredConfigKeys(selected.path);
      const covered = [...wanted].filter(key => keys.has(key)).length;
      if (!best || covered > best.covered) best = { archive: selected, keys, covered };
      if (best.covered === wanted.size) break;
    }
    if (!best) throw new Error(`COROS did not provide a complete ${target.label} conversion template. Your source project is unchanged.`);
    await fs.promises.mkdir(cacheDirectory, { recursive: true });
    await fs.promises.copyFile(best.archive.path, cachePath);
    await fs.promises.writeFile(metaPath, JSON.stringify({ scanned: true, keys: [...best.keys] } satisfies CarrierCacheMeta));
    return best.archive;
  };
  try {
    return await scan();
  } catch (error) {
    // Offline, or COROS refused the catalog: a cached carrier still converts.
    if (cached) return cached;
    // Signed out with nothing cached: the built-in compiler installs over
    // Bluetooth without a COROS template identity, so a local carrier will do.
    if (!(await readStoredSession())) return localConversionCarrier(target);
    throw error;
  }
}

/** True for the template ID of a face converted on a local carrier (see localConversionCarrier). */
export function isLocalTemplateId(templateId: string): boolean {
  return /^0+$/.test(templateId);
}

const LOCAL_TEMPLATE_PUBLISH_ERROR =
  "This face was converted without a COROS account, so it has no COROS template to publish. Install it over Bluetooth, or sign in to COROS and convert it again to publish it.";

/**
 * A minimal carrier for exporting without a COROS account. It has no catalog
 * template ID (0), so a face built on it installs directly on the watch but is
 * not recognized as a DIY template by the COROS app. It is rebuilt on each use
 * and never cached, so the first signed-in export still fetches the real one.
 */
async function localConversionCarrier(target: WatchfaceTarget): Promise<SelectedArchive> {
  const blank = (size: number) => nativeImage.createFromBitmap(Buffer.alloc(size * size * 4), { width: size, height: size }).toPNG();
  const info = { m_name: target.label, m_app: "watchface_800x800", m_preview: "watchface_customize.png", m_style: { m_color: "" },
    o_author: "CorosLink", o_default_language: "en", o_wf_ver: 0, o_template_id: 0, o_diy_version: 1 };
  const entries: WatchfaceConversionEntry[] = [
    { name: "info.json", data: Buffer.from(JSON.stringify(info)) },
    { name: "watchface_customize.png", data: blank(800) }
  ];
  for (const size of target.sizes) {
    // Official carriers ship device thumbnails at about 76% of the screen (315 px on 416).
    entries.push({ name: `watchface_${size}x${size}/thmb.png`, data: blank(size === 800 ? 800 : Math.round(size * 315 / 416)) });
    entries.push({ name: `watchface_${size}x${size}/config.txt`, data: Buffer.from("[watchface_thmb_icon]=thmb.png\r\n") });
  }
  const directory = path.join(app.getPath("userData"), "watchface-conversion-carriers");
  await fs.promises.mkdir(directory, { recursive: true });
  const carrierPath = path.join(directory, `${target.model}.local.zip`);
  await fs.promises.writeFile(carrierPath, createStoreZip(entries));
  return { ...(await inspectArchive(carrierPath)), firmwareType: target.firmwareType };
}

async function prepareRecoveredExportZip(bytes: Buffer, target: WatchfaceTarget, preview: Electron.NativeImage,
  masterBackground?: Buffer): Promise<Buffer> {
  const unzipper = require("unzipper") as UnzipperModule;
  const sourceKeys = configKeysOf(await Promise.all((await unzipper.Open.buffer(bytes)).files
    .filter(entry => entry.type === "File" && /config\.txt$/i.test(entry.path))
    .map(async entry => ({ name: entry.path, data: await entry.buffer() }))));
  const carrier = await conversionCarrier(target, sourceKeys);
  const [sourceDirectory, carrierDirectory] = await Promise.all([
    unzipper.Open.buffer(bytes), openTemplateArchive(carrier.path)
  ]);
  const readEntries = (files: UnzipperFile[]) => Promise.all(files.filter(entry => entry.type === "File")
    .map(async entry => ({ name: entry.path, data: await entry.buffer() })));
  const [sourceEntries, carrierEntries] = await Promise.all([
    readEntries(sourceDirectory.files), readEntries(carrierDirectory.files)
  ]);
  // The recovered catalog thumbnail can be smaller than the DIY preview.
  // Keep the renderer's full composition instead of enlarging that thumbnail.
  const previewEntry = sourceEntries.find(entry => entry.name === "watchface_customize.png");
  if (previewEntry) previewEntry.data = preview.toPNG();
  const entries = finalizeWatchfaceDeviceLayout(
    fitGeneratedWatchfaceFontRects(prepareRecoveredWatchfaceExport(sourceEntries, carrierEntries, target, masterBackground))
  );
  validateArchiveInventory(entries.map(entry => ({ path: entry.name, type: "File", uncompressedSize: entry.data.length })),
    MAX_ARCHIVE_FILES, MAX_ARCHIVE_EXPANDED_BYTES, MAX_ARCHIVE_ENTRY_BYTES, 7, "exported watch-face archive");
  const zip = createStoreZip(entries);
  if (zip.length > MAX_ARCHIVE_BYTES) throw new Error("The exported archive exceeds 100 MB.");
  return zip;
}

export async function convertCorosWatchfaceArchive(
  input: CorosWatchfaceConversionInput
): Promise<CorosWatchfaceConversionResult> {
  const target = getWatchfaceTarget(input?.watchModel);
  if (!target || input.watchModel !== target.model) throw new Error("Choose a supported destination watch.");
  const source = requireSelectedArchive(input.sourceArchiveId);
  const verified = await inspectArchive(source.path, source.archiveId);
  if (verified.modifiedMs !== source.modifiedMs) throw new Error("The source template changed. Reopen it before converting.");
  const rawEdits = Object.fromEntries(validateConfigTextReplacements(
    Object.entries(input.configTextEdits ?? {}).map(([path, text]) => ({ path, text }))
  ));
  const readEntries = async (archivePath: string) => {
    const archive = await openTemplateArchive(archivePath);
    return Promise.all(archive.files.filter(entry => entry.type === "File").map(async entry => ({ name: entry.path, data: await entry.buffer() })));
  };
  // A conversion also keeps only the carrier's native capabilities, so it picks
  // by the source's own keys unless the caller named a destination template.
  const carrier = input.targetArchiveId
    ? requireSelectedArchive(input.targetArchiveId)
    : await conversionCarrier(target, configKeysOf(await readEntries(source.path)));
  if (carrier.firmwareType && carrier.firmwareType.toUpperCase() !== target.firmwareType.toUpperCase()) {
    throw new Error("The destination template belongs to a different watch.");
  }
  if (!target.sizes.every(size => carrier.resolutionDirectories.includes(`watchface_${size}x${size}`))) {
    throw new Error(`The destination template does not contain every ${target.label} resolution.`);
  }
  const [sourceEntries, carrierEntries] = await Promise.all([readEntries(source.path), readEntries(carrier.path)]);
  const converted = convertWatchfaceEntries(sourceEntries, carrierEntries, target, rawEdits, input.generateAod !== false);
  validateArchiveInventory(converted.entries.map(entry => ({ path: entry.name, type: "File", uncompressedSize: entry.data.length })), MAX_ARCHIVE_FILES, MAX_ARCHIVE_EXPANDED_BYTES, MAX_ARCHIVE_ENTRY_BYTES, 7, "converted watch-face archive");
  const bytes = createStoreZip(converted.entries);
  if (bytes.length > MAX_ARCHIVE_BYTES) throw new Error("The converted archive exceeds 100 MB.");
  const outputDirectory = path.join(app.getPath("userData"), "watchface-archives");
  await fs.promises.mkdir(outputDirectory, { recursive: true });
  const outputPath = path.join(outputDirectory, `${crypto.randomUUID()}-${target.model}.dat`);
  try {
    await fs.promises.writeFile(outputPath, bytes, { flag: "wx" });
    const archive = { ...(await inspectArchive(outputPath)), firmwareType: target.firmwareType };
    selectedArchives.set(archive.archiveId, archive);
    return { archive: toPublicArchive(archive), appliedRawConfigEditCount: converted.appliedRawConfigEditCount, generatedAod: converted.generatedAod,
      ...(converted.aodDesignScale !== 1 ? { aodDesignScale: converted.aodDesignScale } : {}), display: target.display };
  } catch (error) {
    await fs.promises.rm(outputPath, { force: true });
    throw error;
  }
}

/**
 * Builds a new uploadable archive from the source template. Dynamic controls
 * remain firmware-backed; the renderer supplies a composed root image so the
 * COROS share/install preview matches the face instead of showing only artwork.
 */
export async function createCorosWatchfaceArchive(
  input: CorosWatchfaceCreatorInput
): Promise<CorosWatchfaceArchive> {
  if (!input || typeof input.sourceArchiveId !== "string") {
    throw new Error("Choose a starter template before creating a watchface.");
  }
  const source = selectedArchives.get(input.sourceArchiveId);
  if (!source) {
    throw new Error("The starter template is no longer available. Choose it again.");
  }
  const verifiedSource = {
    ...(await inspectArchive(source.path, source.archiveId)),
    ...(source.firmwareType ? { firmwareType: source.firmwareType } : {})
  };
  if (verifiedSource.modifiedMs !== source.modifiedMs) {
    selectedArchives.set(verifiedSource.archiveId, verifiedSource);
    throw new Error("The starter template changed. Choose it again before creating.");
  }

  const requestedFirmwareType = normalizeOptionalFirmwareType(input.firmwareType);
  // A face with no 800px master (a phone-made face has only its watch's own
  // layout) converts like a recovered one when asked: built as is, then scaled
  // from that layout for the other watch. The editor asks on every build
  // (Convert, Send, Export), so the checks below decide: another watch, or the
  // face's own watch with incomplete layouts. A starter that names its watch is
  // also checked here. (MIP watches share 240/260/280, so folder sizes can't
  // tell two watches apart.) The phone's export also asks for the face's own
  // watch when that watch's layouts are incomplete (PACE 4 needs 390 and 800),
  // which the plain export refuses.
  const requestedTarget = getWatchfaceTarget(input.watchModel ?? requestedFirmwareType);
  const convertsNativeLayout = input.convertNativeLayout === true &&
    !verifiedSource.recoveredFromCompiled &&
    !verifiedSource.resolutionDirectories.includes("watchface_800x800") &&
    Boolean(requestedFirmwareType && requestedTarget) &&
    (!source.firmwareType || requestedFirmwareType!.toUpperCase() !== source.firmwareType.toUpperCase() ||
      requestedTarget!.sizes.some(size => !verifiedSource.resolutionDirectories.includes(`watchface_${size}x${size}`)));
  const scalesFromNativeLayout = verifiedSource.recoveredFromCompiled === true || convertsNativeLayout;
  // A recovered official face is scaled from its native tree at export, so it
  // can be built for any supported watch, not only the one it was decoded from.
  if (
    requestedFirmwareType &&
    source.firmwareType &&
    requestedFirmwareType.toUpperCase() !== source.firmwareType.toUpperCase() &&
    !scalesFromNativeLayout
  ) {
    throw new Error(
      `This starter template was selected for ${source.firmwareType}, not ${requestedFirmwareType}. Browse templates again for the connected watch.`
    );
  }
  const firmwareType = requestedFirmwareType ?? source.firmwareType;
  const exportTarget = getWatchfaceTarget(input.watchModel ?? firmwareType);
  const firmwareTarget = getWatchfaceTarget(firmwareType);
  if (exportTarget && firmwareTarget && exportTarget.model !== firmwareTarget.model) {
    throw new Error("The selected watch and COROS firmware type do not match.");
  }
  const recoveredTarget = scalesFromNativeLayout
    ? getWatchfaceTarget(input.watchModel ?? firmwareType) : undefined;
  if (verifiedSource.recoveredFromCompiled && !recoveredTarget) {
    throw new Error("Choose a supported watch before exporting this recovered official face.");
  }
  if (recoveredTarget && firmwareType && recoveredTarget.firmwareType.toUpperCase() !== firmwareType.toUpperCase()) {
    throw new Error("The selected watch and COROS firmware type do not match.");
  }
  if (!recoveredTarget) assertFirmwareResolutionCompatibility(
    verifiedSource.resolutionDirectories, firmwareType, input.watchModel
  );

  const background = renderCreatorBackground(input.backgroundDataUrl);
  const preview = input.previewDataUrl
    ? renderCreatorBackground(input.previewDataUrl, "preview")
    : background;
  const replacements = new Map<string, Buffer>();
  const sprites = decodeSpriteReplacements(input.assetReplacements);
  const configOverrides = validateConfigOverrides(input.configOverrides);
  const configTextReplacements = validateConfigTextReplacements(
    input.configTextReplacements
  );
  const minimumWatchFaceVersion = validateOptionalWatchFaceVersion(
    input.minWatchFaceVersion,
    "Minimum watch-face version"
  );
  const watchFaceVersion = validateOptionalWatchFaceVersion(
    input.watchFaceVersion,
    "Archive watch-face version"
  );
  const templateIdOverride =
    input.templateIdOverride === undefined
      ? undefined
      : String(input.templateIdOverride).trim();
  const watchfaceIdOverride =
    input.watchfaceIdOverride === undefined
      ? undefined
      : normalizeWatchfaceIdOverride(String(input.watchfaceIdOverride));
  const templateNameOverride =
    input.templateNameOverride === undefined
      ? undefined
      : String(input.templateNameOverride).trim();
  if (
    templateIdOverride !== undefined &&
    (!/^\d{1,20}$/.test(templateIdOverride) || /^0+$/.test(templateIdOverride))
  ) {
    throw new Error("Template ID overrides must contain 1–20 decimal digits.");
  }
  if (
    templateNameOverride !== undefined &&
    (templateNameOverride.length === 0 || templateNameOverride.length > 64)
  ) {
    throw new Error("Template name overrides must contain 1–64 characters.");
  }
  if (
    watchFaceVersion !== undefined &&
    minimumWatchFaceVersion !== undefined &&
    watchFaceVersion < minimumWatchFaceVersion
  ) {
    throw new Error(
      `Archive watch-face version ${watchFaceVersion} is too low for the selected features; use version ${minimumWatchFaceVersion} or newer.`
    );
  }
  if (recoveredTarget && (templateIdOverride || watchfaceIdOverride)) {
    throw new Error("Faces rebuilt from their own layout use a compatible COROS template identity. Clear the template/watch-face ID overrides before exporting.");
  }
  let zip = await rewriteTemplateArchive(
    verifiedSource.path,
    replacements,
    background,
    preview,
    sprites,
    configOverrides,
    minimumWatchFaceVersion,
    watchFaceVersion,
    templateIdOverride,
    templateNameOverride,
    watchfaceIdOverride,
    configTextReplacements,
    input.stripBlankConfigKeys === true,
    recoveredTarget ? undefined : exportTarget,
    input.keepTemplateBackground === true
  );
  // An edited background goes on at each size from the editor's 800px render; an untouched one stays
  // the template's own, so it is scaled from the native tree like every other image.
  if (recoveredTarget) zip = await prepareRecoveredExportZip(zip, recoveredTarget, preview,
    input.keepTemplateBackground === true ? undefined : background.toPNG());
  const outputDirectory = path.join(app.getPath("userData"), "watchface-archives");
  await fs.promises.mkdir(outputDirectory, { recursive: true });
  const outputPath = path.join(outputDirectory, `${crypto.randomUUID()}.dat`);
  let generated: SelectedArchive;
  try {
    await fs.promises.writeFile(outputPath, zip);
    generated = await inspectArchive(outputPath);
  } catch (caught) {
    await fs.promises.rm(outputPath, { force: true }).catch(() => undefined);
    throw caught;
  }
  const selected: SelectedArchive = {
    ...generated,
    fileName: "CorosLink custom face.dat",
    ...(firmwareType || recoveredTarget ? { firmwareType: firmwareType ?? recoveredTarget!.firmwareType } : {})
  };
  selectedArchives.set(selected.archiveId, selected);
  return toPublicArchive(selected);
}

/**
 * The last few archives as they leave CorosLink, so exporting a face and then
 * sending it to the iPhone (or publishing it) compresses it only once.
 */
const outgoingArchives = new Map<string, { modifiedMs: number; bytes: Buffer; fit?: CorosWatchfaceArchiveSizeFit }>();

/** An archive over 10 MB compressed toward 8 MB (see `fitWatchfaceArchiveSize`); smaller ones as they are. */
async function outgoingArchive(archive: SelectedArchive): Promise<{ bytes: Buffer; fit?: CorosWatchfaceArchiveSizeFit }> {
  const cached = outgoingArchives.get(archive.path);
  if (cached?.modifiedMs === archive.modifiedMs) return cached;
  const outgoing = await fitWatchfaceArchiveSize(await fs.promises.readFile(archive.path));
  outgoingArchives.delete(archive.path);
  outgoingArchives.set(archive.path, { modifiedMs: archive.modifiedMs, ...outgoing });
  while (outgoingArchives.size > 2) outgoingArchives.delete(outgoingArchives.keys().next().value!);
  return outgoing;
}

/**
 * Saves an already composed final watch-face archive without publishing it.
 * A face over 10 MB is compressed toward 8 MB on the way out, losslessly first
 * and then only as far as it needs; `exact` keeps the archive as built, for
 * compiling, which reads every pixel and has no use for a smaller file.
 */
export async function exportCorosWatchfaceArchive(
  archiveId: string,
  destinationPath: string,
  { exact = false }: { exact?: boolean } = {}
): Promise<CorosWatchfaceArchiveSizeFit | undefined> {
  const archive = requireSelectedArchive(archiveId);
  const freshArchive = await inspectArchive(archive.path, archive.archiveId);
  if (freshArchive.modifiedMs !== archive.modifiedMs) {
    selectedArchives.set(freshArchive.archiveId, freshArchive);
    throw new Error("The generated watch-face archive changed before export.");
  }
  if (!exact && freshArchive.sizeBytes > ARCHIVE_FIT_TRIGGER_BYTES) {
    // Compression only ever helps: if it fails, the face still goes out as built.
    const outgoing = await outgoingArchive(freshArchive).catch(caught => {
      console.warn("Could not compress the watch face for export:", caught);
      return undefined;
    });
    if (outgoing?.fit) {
      await fs.promises.writeFile(destinationPath, outgoing.bytes);
      return outgoing.fit;
    }
  }
  await fs.promises.copyFile(archive.path, destinationPath);
  return undefined;
}

/**
 * Describes everything the renderer's studio needs to restyle a template:
 * the per-resolution layout configs plus the bitmap-font sprite folders and
 * icon files (with exact pixel sizes) that replacements must match.
 */
export async function describeCorosWatchfaceTemplate(
  archiveId: string
): Promise<CorosWatchfaceTemplateDetails> {
  const source = requireSelectedArchive(archiveId);
  const directory = await openTemplateArchive(source.path);
  const files = directory.files.filter((entry) => entry.type === "File");
  const filesByPath = new Map(files.map((entry) => [entry.path, entry] as const));

  const resolutionNames = [
    ...new Set(
      files
        .map((entry) => entry.path.match(/^(watchface_(\d+)x(\d+))\//)?.[1])
        .filter((name): name is string => Boolean(name))
    )
  ];
  if (resolutionNames.length === 0) {
    throw new Error("This template does not contain any watchface resolution folders.");
  }

  const resolutions: CorosWatchfaceResolutionDetails[] = [];
  for (const directoryName of resolutionNames) {
    const dims = directoryName.match(/_(\d+)x(\d+)$/)!;
    const config = await readTemplateConfig(filesByPath, `${directoryName}/config.txt`);
    const aodConfig = await readTemplateConfig(filesByPath, `${directoryName}/AODconfig.txt`);
    resolutions.push({
      directory: directoryName,
      width: Number(dims[1]),
      height: Number(dims[2]),
      config,
      aodConfig,
      ...(await discoverSpriteAssets(files, directoryName, [config, aodConfig]))
    });
  }

  return { archiveId: source.archiveId, resolutions };
}

/**
 * Returns the raw UTF-8 bodies of every config.txt / AODconfig.txt in the
 * selected template so Studio can offer a direct text editor.
 */
export async function loadCorosWatchfaceTemplateConfigTexts(
  archiveId: string
): Promise<CorosWatchfaceConfigTextFile[]> {
  const source = requireSelectedArchive(archiveId);
  const directory = await openTemplateArchive(source.path);
  const files = directory.files
    .filter(
      (entry) =>
        entry.type === "File" &&
        CONFIG_TEXT_PATH_PATTERN.test(entry.path.replace(/^\.\//, ""))
    )
    .sort((left, right) => left.path.localeCompare(right.path));
  const texts: CorosWatchfaceConfigTextFile[] = [];
  for (const entry of files) {
    const size = entry.size ?? entry.uncompressedSize ?? 0;
    if (size <= 0 || size > MAX_INFO_BYTES) {
      throw new Error(`The template config at ${entry.path} is unreadable.`);
    }
    texts.push({
      path: entry.path.replace(/^\.\//, ""),
      text: restoreWatchfaceDateLayout((await entry.buffer()).toString("utf8"))
    });
  }
  return texts;
}

/**
 * Exports template PNGs to the renderer so it can tint or preview them. Only
 * entries of the already-validated selected archive can be requested.
 * `skipMissing` omits absent entries instead: stock templates can name PNGs
 * they never shipped (AROUND's icon\point.png), which the Send preview lists.
 */
export async function loadCorosWatchfaceTemplateAssets(
  archiveId: string,
  paths: string[],
  options?: CorosWatchfaceTemplateAssetOptions
): Promise<CorosWatchfaceTemplateAsset[]> {
  const source = requireSelectedArchive(archiveId);
  if (!Array.isArray(paths) || paths.length === 0) {
    throw new Error("Request at least one template image.");
  }
  if (paths.length > MAX_TEMPLATE_ASSET_REQUESTS) {
    throw new Error("Too many template images were requested at once.");
  }

  const directory = await openTemplateArchive(source.path);
  const filesByPath = new Map(
    directory.files
      .filter((entry) => entry.type === "File")
      .map((entry) => [entry.path, entry] as const)
  );

  const assets: CorosWatchfaceTemplateAsset[] = [];
  for (const assetPath of new Set(paths)) {
    if (typeof assetPath !== "string" || !assetPath.toLowerCase().endsWith(".png")) {
      throw new Error("Template images must be PNG entries of the archive.");
    }
    const entry = filesByPath.get(assetPath);
    if (!entry) {
      if (options?.skipMissing === true) continue;
      throw new Error("The template does not contain one of the requested images.");
    }
    const data = await entry.buffer();
    if (data.length > MAX_TEMPLATE_ASSET_BYTES) {
      throw new Error("A requested template image is unexpectedly large.");
    }
    const image = nativeImage.createFromBuffer(data);
    if (image.isEmpty()) {
      throw new Error(`The template image ${assetPath} could not be decoded.`);
    }
    const { width, height } = image.getSize();
    assets.push({ path: assetPath, dataUrl: image.toDataURL(), width, height });
  }
  return assets;
}

/**
 * Parses the firmware's INI-style layout files: `[key]=value` lines with
 * `//` and `#` comment lines. Values keep their original firmware syntax.
 */
export function parseCorosWatchfaceConfig(text: string): Record<string, string> {
  const entries: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const match = line.match(/^\s*\[([^\]]+)\]\s*=\s*(.*?)\s*$/);
    if (match) {
      entries[match[1]!] = match[2]!;
    }
  }
  return entries;
}

const ENGLISH_DATE_KEY = /^english_date_((?:month|day)_(?:rect|font|font_color))$/;
const LANGUAGE_DATE_KEY = /^\s*\[([a-z]+(?:_tw)?)_date_((?:month|day)_(?:rect|font|font_color))\]\s*=/gm;

/**
 * The watch draws the date from the table matching its system language
 * (germany_date_*, french_date_*, …); Studio only edits english_date_*. Copy
 * month/day edits onto every other language table the template declares, so
 * a watch set to another language shows the designed date instead of the
 * template's stock digits at the stock position. Those are numerals in every
 * language; the localized weekday stays with the editor's per-language
 * option (applyWeekdayLanguageOverrides). Explicit per-language overrides win;
 * undeclared keys are never appended.
 */
function mirrorEnglishDateOverrides(
  text: string,
  overrides: Record<string, string>
): Record<string, string> {
  const edited = Object.keys(overrides).filter((key) => ENGLISH_DATE_KEY.test(key));
  if (!edited.length) return overrides;
  const mirrored = { ...overrides };
  for (const [, language, field] of text.matchAll(LANGUAGE_DATE_KEY)) {
    const key = `${language}_date_${field}`;
    const source = `english_date_${field}`;
    if (language === "english" || key in mirrored || !(source in overrides)) continue;
    mirrored[key] = overrides[source]!;
  }
  return mirrored;
}

/**
 * Rewrites `[key]=value` lines in a firmware config file, preserving every
 * other byte (comments, ordering, CRLF). Confirmed optional firmware keys may
 * be appended when a template omits their empty declarations. Every other
 * missing key remains an error so typos cannot silently corrupt an archive.
 */
export function applyCorosWatchfaceConfigOverrides(
  text: string,
  overrides: Record<string, string>
): string {
  const pending = new Map(Object.entries(mirrorEnglishDateOverrides(text, overrides)));
  const matched = new Set<string>();
  const newline = text.includes("\r\n") ? "\r\n" : "\n";
  const lines = text.split(/\r?\n/).flatMap((line) => {
    const match = line.match(/^(\s*)\[([^\]]+)\]\s*=.*$/);
    if (!match || !pending.has(match[2]!)) {
      return [line];
    }
    const value = pending.get(match[2]!)!;
    // Raw config editing can introduce duplicate declarations. Rewrite every
    // occurrence so the last-value-wins parser and the exported file agree.
    matched.add(match[2]!);
    return value === COROS_CONFIG_DELETE_VALUE
      ? []
      : [`${match[1]}[${match[2]}]=${value}`];
  });
  for (const key of matched) {
    pending.delete(key);
  }
  const appendableKeys = new Set([
    ...NATIVE_DATA_CONFIG_KEYS,
    "watchface_id",
    // Studio's native sprite animation (header 0x312); no COROS key exists for it.
    "cl_animation_pos",
    "cl_animation_dir",
    "cl_animation_delays_ms",
    // Studio's MIP theme picker; most DIY templates only declare theme_color_off.
    "watchface_default_theme_color",
    // Independent AOD artwork may add a flattened background to a valid
    // color-only AODconfig that did not originally declare a PNG.
    "background_icon_pos",
    "background_icon",
    // Studio can expose selectable components that the imported template did
    // not originally declare. The renderer only emits this fixed allow-list;
    // arbitrary missing keys remain rejected below.
    "rect_control1_pos",
    // Studio offers these standalone status states even when the template
    // omits them. Custom artwork also synthesizes their shared position.
    "bluetooth_icon_pos",
    "bluetooth_on_icon",
    "bluetooth_off_icon",
    "airplane_icon",
    "no_disturb_icon_pos",
    "no_disturb_on_icon",
    "no_disturb_off_icon",
    "sleep_mode_icon",
    "weather_icon_pos",
    "weather_icon_dir",
    "weather_dark_icon_dir",
    "weather_temp_rect",
    "weather_temp_font",
    "weather_negasign_icon",
    "weather_dgree_icon",
    "weather_temp_max_min_dgree_icon",
    "battery_icon_pos",
    "battery_icon_dir",
    "battery_level_rect",
    "battery_level_font",
    "battery_level_font_color",
    // Fixed metrics can be enabled even when a sparse starter template did
    // not declare them. Watchface Studio synthesizes both their rectangles
    // and font folders from the template's available raster fonts.
    "heartreate_level_rect",
    "heartreate_level_font",
    "step_rect",
    "step_font",
    "kcal_rect",
    "kcal_font",
    "elevation_rect",
    "elevation_font",
    "temperature_rect",
    "temperature_font",
    "temperature_font_color",
    "temperature_negative_sign_icon",
    "exercise_hour_rect",
    "exercise_minute_rect",
    "exercise_font",
    "exercise_font_color",
    "kcal_progress_arc",
    "kcal_progress_arc_color",
    "kcal_progress_rect",
    "kcal_progress_color",
    "exercise_progress_arc",
    "exercise_progress_arc_color",
    "exercise_progress_rect",
    "exercise_progress_color",
    "control_temperature_icon_pos",
    "control_temperature_icon",
    "control_temperature_rect",
    "control_temperature_font",
    "control_temperature_font_color",
    "control_temperature_negative_sign_icon",
    "control_barometer_icon_pos",
    "control_barometer_icon",
    "control_barometer_down_icon",
    "control_barometer_flat_icon",
    "control_barometer_up_icon",
    "control_barometer_integer_rect",
    "control_barometer_decimal_rect",
    "control_barometer_rect",
    "control_barometer_font",
    "control_barometer_font_color",
    "control_point_icon",
    "control_negative_sign_icon",
    "control_hr_font_color",
    "control_step_font_color",
    "control_kcal_font_color",
    "control_floor_font_color",
    "control_elevation_font_color",
    "control_exercise_font_color",
    "control_sunrise_font_color",
    "control_sunset_font_color",
    "control_battery_level_font",
    "control_battery_level_font_color",
    "time_hour_high_pos",
    "time_hour_high_font",
    "time_hour_low_pos",
    "time_hour_low_font",
    "time_minute_high_pos",
    "time_minute_high_font",
    "time_minute_low_pos",
    "time_minute_low_font",
    // Seconds digits, like hours and minutes: a face made on a template with
    // seconds converts onto one without them (the phone's blank local carrier
    // declares none, so without these a seconds face can't convert there).
    "time_second_high_pos",
    "time_second_high_font",
    "time_second_low_pos",
    "time_second_low_font",
    "colon_icon",
    "negative_sign_icon",
    // Weekday/month/day Studio adds to a template that lays out no date.
    // Such templates declare no date table in any language, so only the
    // English one is written (mirrorEnglishDateOverrides finds nothing).
    "english_date_week_rect",
    "english_date_week_font",
    "english_date_month_rect",
    "english_date_month_font",
    "english_date_day_rect",
    "english_date_day_font",
    // Analog hands Studio adds to a template that never declared them. Most
    // DIY templates declare these blank, and the phone compiler's SetPoint
    // stage reads them for every face.
    "time_hour_icon",
    "time_minute_icon",
    "time_second_icon",
    "time_center_polygon_icon1",
    "time_center_polygon_icon2",
    "time_center_pos"
  ]);
  for (const prefix of [
    "hr",
    "step",
    "kcal",
    "floor",
    "elevation",
    "temperature"
  ]) {
    for (const suffix of [
      "icon_pos",
      "icon",
      "rect",
      "font",
      "font_color"
    ]) {
      appendableKeys.add(`control_${prefix}_${suffix}`);
    }
  }
  appendableKeys.add("control_temperature_negative_sign_icon");
  for (const prefix of ["exercise", "sunrise", "sunset"]) {
    for (const suffix of [
      "icon_pos",
      "icon",
      "hour_rect",
      "minute_rect",
      "font",
      "font_color"
    ]) {
      appendableKeys.add(`control_${prefix}_${suffix}`);
    }
  }
  for (const suffix of [
    "icon_dir",
    "level_rect",
    "level_font",
    "level_font_color"
  ]) {
    appendableKeys.add(`control_battery_${suffix}`);
  }
  const appended: string[] = [];
  for (const [key, value] of pending) {
    if (value === COROS_CONFIG_DELETE_VALUE) {
      // Deleting an optional key that is already absent is idempotent.
      pending.delete(key);
      continue;
    }
    if (appendableKeys.has(key)) {
      appended.push(`[${key}]=${value}`);
      pending.delete(key);
    }
  }
  if (pending.size > 0) {
    throw new Error(
      `The template's config does not define: ${[...pending.keys()].join(", ")}.`
    );
  }
  if (appended.length > 0) {
    const insertionIndex = lines.at(-1) === "" ? lines.length - 1 : lines.length;
    lines.splice(insertionIndex, 0, ...appended);
  }
  return lines.join(newline);
}

/**
 * Deletes every `[key]=` declaration whose value is blank. Firmware treats a
 * declared key as feature-present even when its value is empty — a template
 * shipping an empty `control_barometer_*` group still lists barometer in the
 * on-watch selector and renders a blank slot. Removing the whole line is the
 * same mechanism COROS_CONFIG_DELETE_VALUE uses to switch features off.
 */
export function stripBlankCorosWatchfaceConfigKeys(text: string): string {
  const newline = text.includes("\r\n") ? "\r\n" : "\n";
  return text
    .split(/\r?\n/)
    .filter((line) => !/^\s*\[[^\]]+\]\s*=\s*$/.test(line))
    .join(newline);
}

const BAROMETER_DIRECTIONAL_REQUIRED_KEYS = [
  "control_barometer_icon_pos",
  "control_barometer_down_icon",
  "control_barometer_flat_icon",
  "control_barometer_up_icon",
  "control_barometer_integer_rect",
  "control_barometer_decimal_rect",
  "control_barometer_font",
  "control_barometer_font_color",
  "control_point_icon"
] as const;
const BAROMETER_STATIC_REQUIRED_KEYS = [
  "control_barometer_icon_pos",
  "control_barometer_icon",
  "control_barometer_rect",
  "control_barometer_font",
  "control_barometer_font_color",
  "control_point_icon"
] as const;
const BAROMETER_DIRECTIONAL_BRANCH_KEYS = [
  "control_barometer_down_icon",
  "control_barometer_flat_icon",
  "control_barometer_up_icon",
  "control_barometer_integer_rect",
  "control_barometer_decimal_rect"
] as const;

/**
 * Enforces exactly one complete barometer parser branch. Static remains an
 * experimental v4 path because an earlier archive crashed on-watch.
 */
export function finalizeCorosWatchfaceBarometerConfig(text: string): string {
  const config = parseCorosWatchfaceConfig(text);
  const hasValue = (key: string) => Boolean(config[key]?.trim());
  const hasDeclaration = (key: string) =>
    Object.prototype.hasOwnProperty.call(config, key);
  const hasStaticBranch =
    hasValue("control_barometer_icon") ||
    hasValue("control_barometer_rect");
  const hasDirectionalBranch = BAROMETER_DIRECTIONAL_BRANCH_KEYS.some(
    (key) => hasValue(key)
  );
  if (hasStaticBranch && hasDirectionalBranch) {
    throw new Error(
      "The barometer config mixes Static and Directional parser branches. Select exactly one format."
    );
  }

  const hasBarometer = Object.keys(config).some(
    (key) => key.startsWith("control_barometer_") && hasValue(key)
  );
  if (hasBarometer) {
    const requiredKeys = hasStaticBranch
      ? BAROMETER_STATIC_REQUIRED_KEYS
      : BAROMETER_DIRECTIONAL_REQUIRED_KEYS;
    const missing: string[] = requiredKeys.filter(
      (key) => key === "control_barometer_font_color"
        ? !hasDeclaration(key)
        : !hasValue(key)
    );
    if (!hasStaticBranch && !hasDirectionalBranch) {
      missing.push("a Static or Directional barometer branch");
    }
    const hasControlSlot = Object.entries(config).some(
      ([key, value]) =>
        /^rect_control\d+_pos$/.test(key) &&
        /^\{\s*-?\d+\s*,\s*-?\d+\s*\}$/.test(value.trim())
    );
    if (!hasControlSlot) missing.push("rect_controlN_pos");
    if (missing.length > 0) {
      throw new Error(
        `The ${hasStaticBranch ? "static" : "directional"} barometer config is incomplete: ${missing.join(", ")}.`
      );
    }
  }

  const newline = text.includes("\r\n") ? "\r\n" : "\n";
  return text
    .split(/\r?\n/)
    .filter((line) => {
      const match = line.match(/^\s*\[([^\]]+)\]\s*=\s*$/);
      return !match || (
        match[1] === "control_barometer_font_color" ||
        (
          !match[1]!.startsWith("control_barometer_") &&
          match[1] !== "control_point_icon"
        )
      );
    })
    .join(newline);
}

/**
 * Builds an AODconfig for a resolution that lacks one by rescaling another
 * resolution's file. Coordinate fields inside `{...}` tuples are scaled;
 * WFArc angles and flags remain unchanged;
 * font-folder and PNG references are remapped to assets the target tree
 * actually ships (official 800×800 templates reuse main-face assets for AOD
 * instead of shipping `aod_*` copies), trying the literal name first, then
 * with the `aod_`/`a/` prefix removed. Keys whose assets cannot be resolved
 * are dropped rather than left dangling.
 */
export function synthesizeScaledCorosAodConfig(
  sourceText: string,
  scale: number,
  archivePaths: Set<string>,
  targetDirectory: string
): string {
  const normalize = (value: string) =>
    value.replace(/\\/g, "/").replace(/^\.\//, "");
  const hasFile = (relative: string) =>
    archivePaths.has(`${targetDirectory}/${normalize(relative)}`);
  const folders = new Set<string>();
  for (const archivePath of archivePaths) {
    if (!archivePath.startsWith(`${targetDirectory}/`)) continue;
    const segments = archivePath.slice(targetDirectory.length + 1).split("/");
    for (let depth = 1; depth < segments.length; depth += 1) {
      folders.add(segments.slice(0, depth).join("/"));
    }
  }
  const resolveFolder = (value: string) =>
    [
      value,
      value.replace(/^aod_/i, ""),
      value.replace(/^a[\\/]/i, "")
    ].find((candidate) => candidate && folders.has(normalize(candidate)));
  const resolveFile = (value: string) =>
    [
      value,
      value.replace(/(^|[\\/])aod_([^\\/]+\.png)$/i, "$1$2"),
      value.replace(/^a[\\/]/i, "")
    ].find((candidate) => hasFile(candidate));
  const newline = sourceText.includes("\r\n") ? "\r\n" : "\n";
  const lines: string[] = [];
  for (const line of sourceText.split(/\r?\n/)) {
    const match = line.match(/^(\s*)\[([^\]]+)\]\s*=(.*)$/);
    if (!match) {
      lines.push(line);
      continue;
    }
    const [, indent, key, rawValue] = match;
    const configKey = key!;
    const value = rawValue!.trim();
    if (!value) {
      lines.push(`${indent}[${configKey}]=`);
      continue;
    }
    const scaled = value.replace(/\{([^}]*)\}/g, (_group, inner: string) =>
      `{${inner
        .split(",")
        .map((part, index) => {
          const token = part.trim();
          const isProgressArcCoordinate =
            !/_progress_arc$/i.test(configKey) ||
            index < 4 ||
            index === 6;
          return /^-?\d+$/.test(token) && isProgressArcCoordinate
            ? String(Math.round(Number(token) * scale))
            : token;
        })
        .join(",")}}`
    );
    if (/\.png$/i.test(normalize(scaled))) {
      const resolved = resolveFile(scaled);
      if (resolved !== undefined) lines.push(`${indent}[${configKey}]=${resolved}`);
      continue;
    }
    if (/_font$/i.test(configKey) || /_icon_dir$/i.test(configKey)) {
      const resolved = resolveFolder(scaled);
      if (resolved !== undefined) lines.push(`${indent}[${configKey}]=${resolved}`);
      continue;
    }
    lines.push(`${indent}[${configKey}]=${scaled}`);
  }
  return lines.join(newline);
}

/** Ensures a composed standalone battery folder is actually referenced. */
export function repairStandaloneBatteryConfigOverrides(
  text: string,
  overrides: Record<string, string>,
  hasStudioBatteryFolder: boolean
): Record<string, string> {
  if (!hasStudioBatteryFolder) return overrides;
  const config = parseCorosWatchfaceConfig(text);
  const position = overrides.battery_icon_pos ?? config.battery_icon_pos ?? "";
  const folder = overrides.battery_icon_dir ?? config.battery_icon_dir ?? "";
  return position.trim() && !folder.trim()
    ? { ...overrides, battery_icon_dir: "cl_battery_icon" }
    : overrides;
}

function validateConfigOverrides(
  overrides: CorosWatchfaceConfigOverride[] | undefined
): Map<string, Record<string, string>> {
  const validated = new Map<string, Record<string, string>>();
  if (overrides === undefined) {
    return validated;
  }
  if (!Array.isArray(overrides) || overrides.length > MAX_CONFIG_OVERRIDE_FILES) {
    throw new Error("The creator sent an invalid layout override list.");
  }
  for (const override of overrides) {
    if (
      !override ||
      typeof override.path !== "string" ||
      !/(^|\/)(AODconfig|config)\.txt$/i.test(override.path) ||
      !override.values ||
      typeof override.values !== "object" ||
      Array.isArray(override.values)
    ) {
      throw new Error("Layout overrides must target a template config file.");
    }
    if (validated.has(override.path)) {
      throw new Error("Layout overrides contain a duplicated config file.");
    }
    const entries = Object.entries(override.values);
    if (entries.length === 0 || entries.length > MAX_CONFIG_OVERRIDE_KEYS) {
      throw new Error("Layout overrides must change between 1 and 200 keys.");
    }
    for (const [key, value] of entries) {
      if (
        !CONFIG_KEY_PATTERN.test(key) ||
        typeof value !== "string" ||
        !CONFIG_VALUE_PATTERN.test(value)
      ) {
        throw new Error("A layout override key or value is not valid config syntax.");
      }
    }
    validated.set(override.path, { ...override.values });
  }
  return validated;
}

export function validateConfigTextReplacements(
  replacements: CorosWatchfaceConfigTextFile[] | undefined
): Map<string, string> {
  const validated = new Map<string, string>();
  if (replacements === undefined) {
    return validated;
  }
  if (
    !Array.isArray(replacements) ||
    replacements.length > MAX_CONFIG_TEXT_REPLACEMENTS
  ) {
    throw new Error("The creator sent an invalid config text replacement list.");
  }
  for (const replacement of replacements) {
    if (
      !replacement ||
      typeof replacement.path !== "string" ||
      !CONFIG_TEXT_PATH_PATTERN.test(replacement.path) ||
      typeof replacement.text !== "string"
    ) {
      throw new Error(
        "Config text replacements must target an existing template config file."
      );
    }
    if (validated.has(replacement.path)) {
      throw new Error("Config text replacements contain a duplicated config file.");
    }
    if (Buffer.byteLength(replacement.text, "utf8") > MAX_INFO_BYTES) {
      throw new Error("A replaced config file is unexpectedly large.");
    }
    validated.set(replacement.path, replacement.text);
  }
  return validated;
}

async function readTemplateConfig(
  filesByPath: Map<string, UnzipperFile>,
  configPath: string
): Promise<Record<string, string>> {
  const entry = filesByPath.get(configPath);
  if (!entry || (entry.size ?? entry.uncompressedSize ?? 0) > MAX_INFO_BYTES) {
    return {};
  }
  return parseCorosWatchfaceConfig(restoreWatchfaceDateLayout((await entry.buffer()).toString("utf8")));
}

/**
 * Finds the bitmap-font folders inside one resolution directory. A folder of
 * 00.png–09.png is a digit font; 00.png–06.png is a weekday-label font; and
 * 00.png–11.png is a single-image-per-month label set. The `a/` subtree holds
 * the same structures for the always-on display.
 */
async function discoverSpriteAssets(
  files: UnzipperFile[],
  resolutionDirectory: string,
  configs: Record<string, string>[]
): Promise<Pick<CorosWatchfaceResolutionDetails, "spriteFolders" | "icons">> {
  const prefix = `${resolutionDirectory}/`;
  const folderFiles = new Map<string, Map<number, UnzipperFile>>();
  const iconEntries: UnzipperFile[] = [];
  const iconEntryPaths = new Set<string>();
  const directlyReferencedPngs = new Set(
    configs.flatMap((config) => Object.values(config))
      .map((value) => value.replace(/\\/g, "/").replace(/^\.\//, ""))
      .filter((value) => /^[^/].*\.png$/i.test(value))
  );

  const addIconEntry = (entry: UnzipperFile) => {
    if (!iconEntryPaths.has(entry.path)) {
      iconEntryPaths.add(entry.path);
      iconEntries.push(entry);
    }
  };

  for (const entry of files) {
    if (!entry.path.startsWith(prefix)) {
      continue;
    }
    const relative = entry.path.slice(prefix.length);
    // Generated icons use studio/<name>/00.png too. Keep direct config
    // references discoverable even when the folder is not a complete font.
    if (directlyReferencedPngs.has(relative)) {
      addIconEntry(entry);
    }
    const spriteMatch = relative.match(/^(.+)\/(\d{2})\.png$/i);
    if (spriteMatch) {
      const folder = spriteMatch[1]!;
      const numbered = folderFiles.get(folder) ?? new Map<number, UnzipperFile>();
      numbered.set(Number(spriteMatch[2]), entry);
      folderFiles.set(folder, numbered);
      continue;
    }
    if (/^(a\/)?icon\/[^/]+\.png$/i.test(relative)) {
      addIconEntry(entry);
    }
  }

  const spriteFolders: CorosWatchfaceSpriteFolder[] = [];
  const stateFolders = new Set(
    configs.flatMap((config) => Object.entries(config))
      // Level tables (stamina, sleep HRV, UV, AQI, training load, stress) and
      // the moon phase set are state folders of arbitrary length.
      .filter(([key, value]) => (/_icon_dir$/.test(key) || /_level_icon$/.test(key) || /^(today|week)_\w+_unit_icon$/.test(key) || key === "chart_moon_icon" || key === "weather_temp_max_min_dgree_icon" || key === "weather_dgree_icon") && Boolean(value))
      .map(([, value]) => value.replace(/\\/g, "/").replace(/^\.\//, ""))
  );
  for (const [folder, numbered] of folderFiles) {
    const plainFolder = folder.replace(/^a\//, "");
    const kind = stateFolders.has(folder) || stateFolders.has(plainFolder) ||
      /^(?:battery|weather|cl_battery_icon|cl_nd_(?![a-z0-9_]*_d$)[a-z0-9_]+)$/i.test(plainFolder)
      ? "state"
      : classifySpriteFolder(numbered);
    if (!kind) {
      continue;
    }
    const indices = kind === "state"
      ? [...numbered.keys()].sort((left, right) => left - right)
      : Array.from(
          { length: kind === "month" ? 12 : kind === "digits" ? 10 : 7 },
          (_, index) => index
        );
    const spriteFiles: CorosWatchfaceSpriteFile[] = [];
    for (const index of indices) {
      spriteFiles.push(await describeSpriteFile(numbered.get(index)!));
    }
    spriteFolders.push({
      folder,
      kind,
      aod: folder === "a" || folder.startsWith("a/"),
      files: spriteFiles
    });
  }
  spriteFolders.sort((left, right) => left.folder.localeCompare(right.folder));

  const icons: CorosWatchfaceSpriteFile[] = [];
  for (const entry of iconEntries) {
    icons.push(await describeSpriteFile(entry));
  }
  icons.sort((left, right) => left.path.localeCompare(right.path));

  return { spriteFolders, icons };
}

function classifySpriteFolder(
  numbered: Map<number, UnzipperFile>
): CorosWatchfaceSpriteFolder["kind"] | null {
  const hasRange = (count: number) =>
    Array.from({ length: count }, (_, index) => index).every((index) =>
      numbered.has(index)
    );
  if (hasRange(12)) {
    return "month";
  }
  if (hasRange(10)) {
    return "digits";
  }
  if (hasRange(7)) {
    return "week";
  }
  return null;
}

async function describeSpriteFile(entry: UnzipperFile): Promise<CorosWatchfaceSpriteFile> {
  const image = nativeImage.createFromBuffer(await entry.buffer());
  if (image.isEmpty()) {
    throw new Error(`The template sprite ${entry.path} could not be decoded.`);
  }
  const { width, height } = image.getSize();
  return { path: entry.path, width, height };
}

interface DecodedSpriteReplacement {
  data: Buffer;
  width: number;
  height: number;
  create: boolean;
  allowDimensionOverride: boolean;
}

function decodeSpriteReplacements(
  replacements: CorosWatchfaceAssetReplacement[] | undefined
): Map<string, DecodedSpriteReplacement> {
  const decoded = new Map<string, DecodedSpriteReplacement>();
  if (replacements === undefined) {
    return decoded;
  }
  if (!Array.isArray(replacements) || replacements.length > MAX_SPRITE_REPLACEMENTS) {
    throw new Error("The creator sent an invalid sprite replacement list.");
  }

  let totalBytes = 0;
  for (const replacement of replacements) {
    if (
      !replacement ||
      typeof replacement.path !== "string" ||
      typeof replacement.dataUrl !== "string" ||
      !replacement.dataUrl.startsWith("data:image/png;base64,")
    ) {
      throw new Error("Sprite replacements must be PNG images with template paths.");
    }
    if (replacement.create && !CREATED_STUDIO_SPRITE_PATTERN.test(replacement.path)) {
      throw new Error("New sprites must use a watchface resolution studio folder.");
    }
    if (decoded.has(replacement.path)) {
      throw new Error("Sprite replacements contain a duplicated template path.");
    }
    const data = Buffer.from(
      replacement.dataUrl.slice("data:image/png;base64,".length),
      "base64"
    );
    totalBytes += data.length;
    if (data.length === 0 || data.length > MAX_SPRITE_BYTES || totalBytes > MAX_TOTAL_SPRITE_BYTES) {
      throw new Error("A sprite replacement is empty or too large.");
    }
    const image = nativeImage.createFromBuffer(data);
    if (image.isEmpty()) {
      throw new Error("A sprite replacement could not be decoded as an image.");
    }
    decoded.set(replacement.path, {
      data,
      ...image.getSize(),
      create: replacement.create === true,
      allowDimensionOverride: replacement.allowDimensionOverride === true
    });
  }
  return decoded;
}

function requireSelectedArchive(archiveId: string): SelectedArchive {
  const archive =
    typeof archiveId === "string" ? selectedArchives.get(archiveId) : undefined;
  if (!archive) {
    throw new Error("Choose the template archive again.");
  }
  return archive;
}

async function openTemplateArchive(
  archivePath: string
): Promise<{ files: UnzipperFile[] }> {
  const unzipper = require("unzipper") as UnzipperModule;
  try {
    const directory = await unzipper.Open.file(archivePath);
    // Four official editable templates spell a resolution separator as × or
    // ??. Normalize reads as well as conversion so Studio still authors at
    // 800px before the user changes watches. This never rewrites the source ZIP.
    const names = new Set<string>();
    for (const entry of directory.files) {
      entry.path = normalizeConversionPath(entry.path);
      if (names.has(entry.path)) throw new Error("Duplicate archive path.");
      names.add(entry.path);
    }
    return directory;
  } catch {
    throw new Error("That file is not a readable ZIP watchface archive.");
  }
}

export async function publishCorosWatchface(
  input: CorosWatchfacePublishInput
): Promise<CorosWatchfaceShareLink> {
  const session = await requireSession();
  const archive = selectedArchives.get(input.archiveId);
  if (!archive) {
    throw new Error("Choose the watchface archive again before publishing.");
  }

  const freshArchive = await inspectArchive(archive.path, archive.archiveId);
  if (freshArchive.modifiedMs !== archive.modifiedMs) {
    selectedArchives.set(freshArchive.archiveId, freshArchive);
    throw new Error(
      "The archive changed after it was selected. Review it and publish again."
    );
  }
  if (freshArchive.recoveredFromCompiled) {
    throw new Error("This is an editor recovery archive. Open it in the editor and export or send it again to build the COROS format.");
  }

  const name = sanitizeTemplateName(input.name);
  const firmwareType = normalizeOptionalFirmwareType(input.firmwareType);
  if (!firmwareType) {
    throw new Error("Enter the COROS firmware type for this template.");
  }
  if (
    archive.firmwareType &&
    archive.firmwareType.toUpperCase() !== firmwareType.toUpperCase()
  ) {
    throw new Error(
      `This archive was built for ${archive.firmwareType}, not ${firmwareType}. Reopen a compatible template for the connected watch.`
    );
  }
  assertFirmwareResolutionCompatibility(
    freshArchive.resolutionDirectories,
    firmwareType
  );
  if (!Number.isSafeInteger(input.backgroundImageId) || input.backgroundImageId < 0) {
    throw new Error("Background image ID must be a non-negative integer.");
  }

  const archiveBytes = await fitCorosUploadLimit(freshArchive);
  if (!/^\d+$/.test(freshArchive.sourceTemplateId)) {
    throw new Error("Invalid COROS source template ID.");
  }
  if (isLocalTemplateId(freshArchive.sourceTemplateId)) {
    throw new Error(LOCAL_TEMPLATE_PUBLISH_ERROR);
  }
  const saveBody = {
    accessToken: session.accessToken,
    backgroundImageId: input.backgroundImageId,
    firmwareType,
    language: normalizeLanguage(input.language),
    maxWatchFaceVersion: freshArchive.watchFaceVersion,
    releaseType: 1,
    saveOrUpdate: 1,
    // Placeholder: the ID must be a raw JSON number, but it exceeds
    // Number.MAX_SAFE_INTEGER, so it is spliced in after stringification.
    srcWatchFaceTemplateId: "__SRC_TEMPLATE_ID__",
    version: 2,
    watchFaceTemplateName: name
  };
  const form = new FormData();
  form.append(
    "jsonParameter",
    JSON.stringify(saveBody).replace(
      '"__SRC_TEMPLATE_ID__"',
      freshArchive.sourceTemplateId
    )
  );
  form.append("saveOrUpdate", "1");
  form.append(
    "watchFaceTemplateUserCustomZipFile",
    new Blob([archiveBytes], { type: "application/zip" }),
    "watchFaceTemplateUserCustomZipFile.dat"
  );

  const saved = await mobileRequest<Record<string, unknown>>(
    "/watchFaceTemplateUserCustom/saveOrUpdateV2",
    {
      method: "POST",
      accessToken: session.accessToken,
      userId: session.userId,
      body: form
    }
  );

  // Template IDs exceed JavaScript's safe integer range. Extract the raw JSON
  // number and put it straight back into the link request, never JSON.parse it.
  const templateId = extractDecimalProperty(saved.raw, "watchFaceTemplateId");
  if (!templateId) {
    throw new Error("COROS saved the template but did not return its ID.");
  }

  return requestCorosWatchfaceShareLink(session, {
    backgroundImageId: input.backgroundImageId,
    firmwareType,
    sourceTemplateId: freshArchive.sourceTemplateId,
    templateId,
    name
  });
}

/**
 * Brings an archive under COROS's upload limit: like every export, a face over
 * 10 MB is compressed toward 8 MB (`outgoingArchive`). Archives already small
 * enough go up untouched, and ones that still do not fit stop here with their size.
 */
async function fitCorosUploadLimit(archive: SelectedArchive): Promise<Buffer<ArrayBuffer>> {
  const { bytes } = await outgoingArchive(archive);
  if (bytes.length > MAX_COROS_UPLOAD_BYTES) {
    const megabytes = (size: number) => (size / (1024 * 1024)).toFixed(1);
    throw new Error(
      `This face is ${megabytes(bytes.length)} MB even after compression, and COROS accepts custom faces up to ${megabytes(MAX_COROS_UPLOAD_BYTES)} MB. Remove some images or use smaller ones, then publish again.`
    );
  }
  // readFile and createStoreZip both return fresh buffers, never SharedArrayBuffer views.
  return bytes as Buffer<ArrayBuffer>;
}

export async function createCorosWatchfaceShareLink(
  input: CorosWatchfaceExistingShareInput
): Promise<CorosWatchfaceShareLink> {
  const session = await requireSession();
  const name = sanitizeTemplateName(input.name);
  const firmwareType = normalizeOptionalFirmwareType(input.firmwareType);
  if (!firmwareType) {
    throw new Error("This custom face does not include a COROS firmware type.");
  }
  if (!Number.isSafeInteger(input.backgroundImageId) || input.backgroundImageId < 0) {
    throw new Error("Background image ID must be a non-negative integer.");
  }

  const templateId = input.templateId.trim();
  const sourceTemplateId = input.sourceTemplateId.trim();
  if (!/^\d{1,20}$/.test(templateId) || !/^\d{1,20}$/.test(sourceTemplateId)) {
    throw new Error("This custom face does not include valid COROS template IDs.");
  }
  if (isLocalTemplateId(sourceTemplateId)) {
    throw new Error(LOCAL_TEMPLATE_PUBLISH_ERROR);
  }

  return requestCorosWatchfaceShareLink(session, {
    backgroundImageId: input.backgroundImageId,
    firmwareType,
    sourceTemplateId,
    templateId,
    name
  });
}

async function requestCorosWatchfaceShareLink(
  session: StoredMobileSession,
  input: {
    backgroundImageId: number;
    firmwareType: string;
    sourceTemplateId: string;
    templateId: string;
    name: string;
  }
): Promise<CorosWatchfaceShareLink> {
  const linkBody = buildCreateLinkBody(input);
  const link = await mobileRequest<{
    url?: string;
    expireTimestamp?: number;
    previewImageUrl?: string;
  }>("/watchface/share/createLink", {
    method: "POST",
    accessToken: session.accessToken,
    userId: session.userId,
    body: linkBody
  });

  const url = link.data?.url?.trim();
  if (!url || !isOfficialShareUrl(url)) {
    throw new Error("COROS did not return an official watchface share link.");
  }

  const expiresAt = Number.isFinite(link.data?.expireTimestamp)
    ? new Date(link.data!.expireTimestamp!).toISOString()
    : new Date(Date.now() + 48 * 60 * 60 * 1000).toISOString();
  const qrDataUrl = await qrCodeDataUrl(url, {
    margin: 1,
    width: 360,
    errorCorrectionLevel: "M"
  });

  return {
    url,
    qrDataUrl,
    expiresAt,
    previewImageUrl: link.data?.previewImageUrl
  };
}

export function buildCreateLinkBody(input: {
  backgroundImageId: number;
  firmwareType: string;
  /** Decimal text, inserted as a raw JSON number. */
  sourceTemplateId: string;
  templateId: string;
  name: string;
}): string {
  if (!/^\d+$/.test(input.templateId) || !/^\d+$/.test(input.sourceTemplateId)) {
    throw new Error("Invalid COROS watchface template ID.");
  }

  return `{"type":2,"watchFaceTemplateUserCustom":{"backgroundImageId":${input.backgroundImageId},"firmwareType":${JSON.stringify(input.firmwareType)},"srcWatchFaceTemplateId":${input.sourceTemplateId},"watchFaceTemplateId":${input.templateId},"watchFaceTemplateName":${JSON.stringify(input.name)}}}`;
}

export function extractDecimalProperty(raw: string, property: string): string | undefined {
  const escapedProperty = property.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = raw.match(new RegExp(`"${escapedProperty}"\\s*:\\s*(\\d+)`));
  return match?.[1];
}

/**
 * Preserve COROS watch-face IDs as decimal text before JSON.parse can round
 * values above Number.MAX_SAFE_INTEGER.
 */
export function parseCorosMobileJson(raw: string): unknown {
  const losslessRaw = raw.replace(
    /("(?:watchFaceThemeId|watchFaceTemplateId|srcWatchFaceTemplateId|watchfaceId|gearId|userId)"\s*:\s*)(\d{16,})(?=\s*[,}])/g,
    (_match, prefix: string, value: string) => `${prefix}"${value}"`
  );
  return JSON.parse(losslessRaw) as unknown;
}

/**
 * The mobile client has used a few response shapes for this endpoint. Keep
 * the renderer insulated from those server-side naming changes and expose a
 * small, safe read-only catalog shape instead.
 */
export function normalizeCorosWatchfaceThemes(
  data: unknown,
  catalog: CorosWatchfaceThemeCatalog = "official"
): CorosWatchfaceTheme[] {
  const entries = findThemeEntries(data, catalog);
  const seen = new Set<string>();
  const themes: CorosWatchfaceTheme[] = [];

  for (const entry of entries) {
    const record = asRecord(entry);
    if (!record) {
      continue;
    }
    const id = readWatchfaceId(record);
    const sourceTemplateId = readString(record, [
      "srcWatchFaceTemplateId",
      "sourceTemplateId"
    ]);
    const name = readString(record, [
      "watchFaceThemeName",
      "watchFaceTemplateName",
      "watchFaceName",
      "name",
      "title"
    ]);
    const previewImageUrl = readHttpsUrl(record, [
      "previewImageUrl",
      "watchFaceThemePreviewImageUrl",
      "watchFaceTemplatePreviewImageUrl",
      "watchFacePreviewImageUrl",
      "imageUrl",
      "coverUrl"
    ]);
    const packageUrlCandidate =
      readHttpsUrl(record, [
        "watchFaceTemplateUrl",
        "watchFaceTemplateUserCustomUrl",
        "watchFaceTemplateUserCustomZipFileUrl",
        "watchFaceTemplateUserCustomZipUrl",
        "watchFaceTemplateZipUrl",
        "watchFaceUrl",
        "watchfaceUrl",
        "watchFaceFileUrl",
        "fileUrl",
        "zipUrl",
        "downloadUrl",
        "resourceUrl"
      ]) ?? readNestedHttpsUrl(record, ["watchFaceTemplateUserCustomZipFile"]);
    const packageUrl =
      packageUrlCandidate && packageUrlCandidate !== previewImageUrl
        ? packageUrlCandidate
        : undefined;
    const key = id || `${name ?? ""}|${previewImageUrl ?? ""}`;
    if (!key || seen.has(key)) {
      continue;
    }
    seen.add(key);
    themes.push({
      ...(id ? { id } : {}),
      ...(sourceTemplateId ? { sourceTemplateId } : {}),
      name: name || (id ? `COROS theme ${id}` : "Untitled COROS theme"),
      ...(previewImageUrl ? { previewImageUrl } : {}),
      ...(packageUrl ? { packageUrl } : {}),
      ...(readString(record, ["firmwareType", "watchFirmwareType"]) ? {
        firmwareType: readString(record, ["firmwareType", "watchFirmwareType"])
      } : {}),
      ...(readInteger(record, ["backgroundImageId"]) !== undefined ? {
        backgroundImageId: readInteger(record, ["backgroundImageId"])
      } : {}),
      ...(readInteger(record, ["watchFaceVersion", "watchfaceVersion", "version"]) !== undefined ? {
        watchFaceVersion: readInteger(record, ["watchFaceVersion", "watchfaceVersion", "version"])
      } : {}),
      ...(readInteger(record, ["diyVersion"]) !== undefined ? {
        diyVersion: readInteger(record, ["diyVersion"])
      } : {}),
      ...(readInteger(record, ["watchFaceTemplateType"]) !== undefined ? {
        templateType: readInteger(record, ["watchFaceTemplateType"])
      } : {}),
      ...(readString(record, ["categoryName", "watchFaceCategoryName", "category", "styleName"]) ? {
        category: readString(record, ["categoryName", "watchFaceCategoryName", "category", "styleName"])
      } : {})
    });
  }

  return themes;
}

export function normalizeCorosBatteryReport(data: unknown): CorosBatteryReport {
  const record = asRecord(data);
  if (!record) {
    return { days: [] };
  }
  const days = Array.isArray(record.days)
    ? record.days.flatMap((entry) => normalizeCorosBatteryDay(entry))
    : [];
  const alarmStatus = readInteger(record, ["alarmStatus"]);
  const timestamp = readFiniteNumber(record, ["timestamp"]);
  return {
    ...(alarmStatus !== undefined ? { alarmStatus } : {}),
    ...(timestamp !== undefined ? { updatedAt: toIsoTimestamp(timestamp) } : {}),
    days
  };
}

export function normalizeCorosPairedDevices(data: unknown): CorosPairedDevice[] {
  const record = asRecord(data);
  const entries = record
    ? [
        ...(Array.isArray(record.deviceParamList) ? record.deviceParamList : []),
        ...(Array.isArray(record.deviceProfiles) ? record.deviceProfiles : [])
      ]
    : [];
  const devices: CorosPairedDevice[] = [];
  const byDeviceId = new Map<string, CorosPairedDevice>();
  for (const entry of entries) {
    const device = asRecord(entry);
    if (!device) {
      continue;
    }
    const deviceId = readString(device, ["deviceId"]);
    const firmwareType = readString(device, ["firmwareType"]);
    const uuid = readString(device, ["uuid"]);
    if (!deviceId || !firmwareType || !uuid) {
      continue;
    }
    const mac = readString(device, ["mac"]);
    const colorType = readString(device, ["colorType"]);
    const imagePackUrl = readHttpsUrl(device, ["imagePackUrl"]);
    const profileVersion = readFiniteNumber(device, ["version"]);
    const existing = byDeviceId.get(deviceId);
    if (existing) {
      if (!existing.mac && mac) existing.mac = mac;
      if (!existing.colorType && colorType) existing.colorType = colorType;
      if (!existing.imagePackUrl && imagePackUrl) existing.imagePackUrl = imagePackUrl;
      if (existing.profileVersion === undefined && profileVersion !== undefined) {
        existing.profileVersion = profileVersion;
      }
      continue;
    }
    const pairedDevice: CorosPairedDevice = {
      deviceId,
      firmwareType,
      uuid,
      ...(mac ? { mac } : {}),
      ...(colorType ? { colorType } : {}),
      ...(imagePackUrl ? { imagePackUrl } : {}),
      ...(profileVersion !== undefined ? { profileVersion } : {})
    };
    byDeviceId.set(deviceId, pairedDevice);
    devices.push(pairedDevice);
  }
  return devices;
}

export function normalizeCorosGearCatalog(data: unknown): CorosGearCatalog {
  const record = asRecord(data);
  if (!record) {
    return { gear: [], supportedInfo: [] };
  }

  const gearInfos = Array.isArray(record.gearInfos) ? record.gearInfos : [];
  const gear = gearInfos.flatMap((info): CorosGear[] => {
    const group = asRecord(info);
    if (!group || !Array.isArray(group.gearList)) {
      return [];
    }
    return group.gearList.flatMap((entry) => normalizeCorosGear(entry));
  });
  const supportedInfo = Array.isArray(record.supportedInfoList)
    ? record.supportedInfoList.flatMap(
        (entry): CorosGearSupportedInfo[] => normalizeCorosGearSupportedInfo(entry)
      )
    : [];

  return { gear, supportedInfo };
}

export function buildCorosGearSaveBody(input: CorosGearSaveInput): string {
  const brandName = typeof input?.brandName === "string" ? input.brandName.trim() : "";
  if (
    !brandName ||
    brandName.length > 80 ||
    /[\u0000-\u001f\u007f]/.test(brandName)
  ) {
    throw new Error("Enter a gear name between 1 and 80 characters.");
  }
  const type = normalizeCorosGearType(input?.type);
  if (!type) {
    throw new Error("Choose a supported COROS gear type.");
  }
  const dayMatch = input?.firstUseDay?.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!dayMatch || !isCalendarDay(input.firstUseDay)) {
    throw new Error("Choose a valid first-use date.");
  }
  const initialDistance = normalizeGearDistance(
    input.initialDistanceMeters,
    "Initial distance",
    true
  );
  const lifeDistance = normalizeGearDistance(
    input.lifeDistanceMeters,
    "Lifespan distance",
    false
  );
  if (initialDistance > lifeDistance) {
    throw new Error("Initial distance cannot exceed the lifespan distance.");
  }
  const sportTypeList = Array.from(
    new Set(
      Array.isArray(input.sportTypeList)
        ? input.sportTypeList.filter(
            (value) =>
              Number.isSafeInteger(value) && value > 0 && value <= 65_535
          )
        : []
    )
  );
  if (sportTypeList.length === 0 || sportTypeList.length > 20) {
    throw new Error("Choose between 1 and 20 activities for this gear.");
  }

  return JSON.stringify({
    gearList: [
      {
        additional: { sportTypeList },
        brandName,
        clientGearUniqId: Date.now(),
        firstUseDay: Number(`${dayMatch[1]}${dayMatch[2]}${dayMatch[3]}`),
        initDistance: initialDistance,
        lifeDistance,
        notifyFlag: input.notify ? 1 : 0,
        type
      }
    ]
  });
}

function normalizeCorosGear(value: unknown): CorosGear[] {
  const record = asRecord(value);
  if (!record) {
    return [];
  }
  const gearId = readString(record, ["gearId"]);
  const type = normalizeCorosGearType(readInteger(record, ["type"]));
  const firstUseDay = formatCorosDay(record.firstUseDay);
  if (!gearId || !type || !firstUseDay) {
    return [];
  }
  const additional = asRecord(record.additional);
  const sportTypeList = normalizeSportTypeList(additional?.sportTypeList);
  const brandName =
    readString(record, ["brandName", "displayName", "name"]) ?? "Unnamed gear";
  const name =
    readString(record, ["displayName", "brandName", "name"]) ?? brandName;
  const initialDistanceMeters = readFiniteNumber(record, ["initDistance"]) ?? 0;
  const lifeDistanceMeters = readFiniteNumber(record, ["lifeDistance"]) ?? 0;
  const realDistanceMeters = readFiniteNumber(record, ["realDistance"]) ?? 0;
  const notifyFlag = readInteger(record, ["notifyFlag"]);
  const status = readInteger(record, ["status"]);
  const usageStatus = readInteger(record, ["usageStatus"]);
  const created = readFiniteNumber(record, ["createTime"]);
  const updated = readFiniteNumber(record, ["updateTime"]);
  const clientGearUniqId = readString(record, ["clientGearUniqId"]);

  return [
    {
      gearId,
      ...(clientGearUniqId ? { clientGearUniqId } : {}),
      name,
      brandName,
      type,
      sportTypeList,
      firstUseDay,
      initialDistanceMeters,
      lifeDistanceMeters,
      realDistanceMeters,
      notify: notifyFlag === 1,
      ...(status !== undefined ? { status } : {}),
      ...(usageStatus !== undefined ? { usageStatus } : {}),
      ...(created !== undefined ? { createdAt: toIsoTimestamp(created) } : {}),
      ...(updated !== undefined ? { updatedAt: toIsoTimestamp(updated) } : {})
    }
  ];
}

function normalizeCorosGearSupportedInfo(
  value: unknown
): CorosGearSupportedInfo[] {
  const record = asRecord(value);
  const type = record && normalizeCorosGearType(readInteger(record, ["type"]));
  if (!record || !type) {
    return [];
  }
  return [{ type, sportTypeList: normalizeSportTypeList(record.sportTypeList) }];
}

function normalizeCorosGearType(value: unknown): CorosGearType | undefined {
  return value === 1 || value === 2 ? value : undefined;
}

function normalizeSportTypeList(value: unknown): number[] {
  return Array.isArray(value)
    ? Array.from(
        new Set(
          value.filter(
            (entry): entry is number =>
              Number.isSafeInteger(entry) && entry > 0 && entry <= 65_535
          )
        )
      )
    : [];
}

function normalizeGearDistance(
  value: unknown,
  label: string,
  allowZero: boolean
): number {
  if (
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    value < (allowZero ? 0 : 1) ||
    value > 10_000_000
  ) {
    throw new Error(
      `${label} must be ${allowZero ? "between 0 and" : "greater than 0 and at most"} 10,000 km.`
    );
  }
  return Math.round(value);
}

function isCalendarDay(value: string): boolean {
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year!, month! - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month! - 1 &&
    date.getUTCDate() === day
  );
}

function normalizeCorosBatteryDay(value: unknown): CorosBatteryDay[] {
  const record = asRecord(value);
  if (!record) {
    return [];
  }
  const date = formatCorosDay(record.happenDay);
  if (!date) {
    return [];
  }
  const groups = Array.isArray(record.groups)
    ? record.groups.flatMap((entry) => normalizeCorosBatteryUsageGroup(entry))
    : [];
  const percentAtQueryTime = readFiniteNumber(record, ["pctAtQueryTime"]);
  const totalPercent = readFiniteNumber(record, ["totalPct"]);
  return [{
    date,
    ...(percentAtQueryTime !== undefined ? { percentAtQueryTime } : {}),
    ...(totalPercent !== undefined ? { totalPercent } : {}),
    groups
  }];
}

function normalizeCorosBatteryUsageGroup(value: unknown): CorosBatteryUsageGroup[] {
  const record = asRecord(value);
  if (!record) {
    return [];
  }
  const name = readString(record, ["typeName", "itemName", "name"]);
  if (!name) {
    return [];
  }
  const details = Array.isArray(record.details)
    ? record.details.flatMap((detail): CorosBatteryUsageDetail[] => {
        const item = asRecord(detail);
        const detailName = item && readString(item, ["itemName", "typeName", "name"]);
        if (!detailName) {
          return [];
        }
        const percent = readFiniteNumber(item, ["pct", "typePct"]);
        return [{ name: detailName, ...(percent !== undefined ? { percent } : {}) }];
      })
    : [];
  const percent = readFiniteNumber(record, ["typePct", "pct"]);
  return [{ name, ...(percent !== undefined ? { percent } : {}), details }];
}

function formatCorosDay(value: unknown): string | undefined {
  const day = typeof value === "number" || typeof value === "string" ? String(value) : "";
  const match = day.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (!match) {
    return undefined;
  }
  return `${match[1]}-${match[2]}-${match[3]}`;
}

function toIsoTimestamp(value: number): string {
  const milliseconds = value < 10_000_000_000 ? value * 1_000 : value;
  const date = new Date(milliseconds);
  return Number.isNaN(date.valueOf()) ? "" : date.toISOString();
}

function findThemeEntries(
  data: unknown,
  catalog: CorosWatchfaceThemeCatalog
): unknown[] {
  if (Array.isArray(data)) {
    return data;
  }
  const record = asRecord(data);
  if (!record) {
    return [];
  }

  // The response's `watchFaceTemplateList` is the signed-in user's custom
  // archives. It is distinct from the grouped official catalog below.
  if (catalog === "custom") {
    return findCatalogEntries(record, [
      "watchFaceTemplateUserCustomList",
      "watchFaceTemplateList"
    ]);
  }

  // Official catalog faces are grouped under
  // `watchFaceThemeList[*].watchFaceList`, so never merge the two here.
  if (catalog === "official" && Array.isArray(record.watchFaceThemeList)) {
    return record.watchFaceThemeList.flatMap((theme) => {
      const group = asRecord(theme);
      return group && Array.isArray(group.watchFaceList) ? group.watchFaceList : [];
    });
  }

  return findCatalogEntries(record, [
    "watchFaceThemeDTOList",
    "watchFaceTemplateList",
    "watchFaceList",
    "themeList",
    "list",
    "records"
  ]);
}

function findCatalogEntries(record: Record<string, unknown>, listKeys: string[]): unknown[] {
  const lists = listKeys.flatMap((key) => (Array.isArray(record[key]) ? record[key] : []));
  if (lists.length > 0) {
    return lists;
  }
  return Object.values(record).flatMap((value) => {
    const nested = asRecord(value);
    if (!nested) {
      return [];
    }
    return listKeys.flatMap((key) => (Array.isArray(nested[key]) ? nested[key] : []));
  });
}

function readWatchfaceId(record: Record<string, unknown>): string | undefined {
  // Official IDs are larger than Number.MAX_SAFE_INTEGER. `watchFaceUrl`
  // carries the exact same decimal identifier as URL text, so prefer it.
  const resourceUrl = readHttpsUrl(record, ["watchFaceUrl"]);
  const resourceId = resourceUrl?.match(/\/watchface\/resource\/(\d+)$/)?.[1];
  return resourceId ?? readString(record, [
    "watchFaceThemeId",
    "watchFaceTemplateId",
    "watchfaceId",
    "id"
  ]);
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function readString(record: Record<string, unknown>, keys: string[]): string | undefined {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) {
      return value.trim();
    }
    if (typeof value === "number" && Number.isFinite(value)) {
      return String(value);
    }
  }
  return undefined;
}

/** Some custom-face responses wrap the archive link in a file object. */
function readNestedHttpsUrl(record: Record<string, unknown>, keys: string[]): string | undefined {
  for (const key of keys) {
    const nested = asRecord(record[key]);
    if (!nested) {
      continue;
    }
    const url = readHttpsUrl(nested, [
      "url",
      "fileUrl",
      "downloadUrl",
      "resourceUrl",
      "uri"
    ]);
    if (url) {
      return url;
    }
  }
  return undefined;
}

function readInteger(record: Record<string, unknown>, keys: string[]): number | undefined {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "number" && Number.isSafeInteger(value)) {
      return value;
    }
    if (typeof value === "string" && /^\d+$/.test(value) && Number.isSafeInteger(Number(value))) {
      return Number(value);
    }
  }
  return undefined;
}

function readFiniteNumber(record: Record<string, unknown>, keys: string[]): number | undefined {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "number" && Number.isFinite(value)) {
      return value;
    }
    if (typeof value === "string" && value.trim() && Number.isFinite(Number(value))) {
      return Number(value);
    }
  }
  return undefined;
}

function readHttpsUrl(record: Record<string, unknown>, keys: string[]): string | undefined {
  const value = readString(record, keys);
  if (!value) {
    return undefined;
  }
  try {
    const url = new URL(value);
    return url.protocol === "https:" ? url.toString() : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Android sends a serialized DomainRegion rather than a short country code.
 * Keep the same wire shape while deriving the locale from the desktop host.
 */
export function buildMobileLoginRegion(options?: {
  locale?: string;
  timeZone?: string;
}): string {
  const locale = options?.locale ?? Intl.DateTimeFormat().resolvedOptions().locale;
  const language = locale.match(/^[a-z]{2,3}/i)?.[0]?.toLowerCase() ?? "en";
  const countryCode =
    locale.match(/[-_]([A-Z]{2})\b/)?.[1]?.toUpperCase() ?? "US";
  const timeZone =
    options?.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone ?? "UTC";
  const simMcc = MOBILE_COUNTRY_MCC[countryCode] ?? "310";

  return `DomainRegion(simMcc=${simMcc},countryCode=${countryCode},timeZoneId=${timeZone},language=${language},countryIso=${countryCode.toLowerCase()})`;
}

function buildMobileLoginPayload(
  account: string,
  pwdHash: string,
  checkStatus: 0 | 1
): Record<string, string | number | boolean> {
  if (!/^[a-f0-9]{32}$/i.test(pwdHash)) {
    throw new Error("COROS password digest is invalid.");
  }
  return {
    account: encryptMobileLoginField(account),
    accountType: 2,
    appKey: MOBILE_APP_KEY,
    checkStatus,
    clientType: 1,
    hasHrCalibrated: 0,
    kbValidity: 0,
    // The Android client passes the 32-character MD5 digest through the
    // mobile-field cipher. Keeping that digest in secure storage lets the
    // separate Training Hub and mobile APIs create their own sessions.
    pwd: encryptMobileLoginField(pwdHash.toLowerCase()),
    region: buildMobileLoginRegion(),
    skipValidation: false
  };
}

function renderCreatorBackground(
  dataUrl: string,
  imageKind: "background" | "preview" = "background"
) {
  if (typeof dataUrl !== "string" || !dataUrl.startsWith("data:image/png;base64,")) {
    throw new Error(`The creator ${imageKind} must be a PNG canvas image.`);
  }
  const encoded = dataUrl.slice("data:image/png;base64,".length);
  const bytes = Buffer.from(encoded, "base64");
  if (bytes.length === 0 || bytes.length > MAX_ARTWORK_BYTES) {
    throw new Error("The created watchface image must be smaller than 10 MB.");
  }
  const image = nativeImage.createFromDataURL(dataUrl);
  if (image.isEmpty()) {
    throw new Error(`The created watchface ${imageKind} could not be rendered.`);
  }
  return image.resize({
    width: CREATOR_CANVAS_SIZE,
    height: CREATOR_CANVAS_SIZE,
    quality: "best"
  });
}

/**
 * Raises info.json's `o_wf_ver` to at least `minimum`, editing the manifest as
 * raw text. The file must never be JSON round-tripped: `o_template_id` exceeds
 * Number.MAX_SAFE_INTEGER (see extractDecimalProperty), so parsing would
 * corrupt it. Only the numeric `o_wf_ver` value is touched.
 */
function raiseWatchFaceVersion(rawInfo: string, minimum: number): string {
  const match = rawInfo.match(/"o_wf_ver"\s*:\s*(\d+)/);
  if (match) {
    if (Number(match[1]) >= minimum) {
      return rawInfo;
    }
    return rawInfo.replace(/"o_wf_ver"\s*:\s*\d+/, `"o_wf_ver":${minimum}`);
  }
  // Templates without the key predate weather support; declare it up front.
  return rawInfo.replace(/^(\s*\{)/, `$1"o_wf_ver":${minimum},`);
}

function setWatchFaceVersion(rawInfo: string, version: number): string {
  if (/"o_wf_ver"\s*:\s*\d+/.test(rawInfo)) {
    return rawInfo.replace(/"o_wf_ver"\s*:\s*\d+/, `"o_wf_ver":${version}`);
  }
  return rawInfo.replace(/^(\s*\{)/, `$1"o_wf_ver":${version},`);
}

/** Rewrites the lossless raw numeric template ID without JSON round-tripping. */
export function setWatchfaceTemplateId(
  rawInfo: string,
  templateId: string
): string {
  if (!/^\d{1,20}$/.test(templateId) || /^0+$/.test(templateId)) {
    throw new Error("Template ID overrides must contain 1–20 decimal digits.");
  }
  if (/"o_template_id"\s*:\s*(?:"\d+"|\d+)/.test(rawInfo)) {
    return rawInfo.replace(
      /"o_template_id"\s*:\s*(?:"\d+"|\d+)/,
      `"o_template_id":${templateId}`
    );
  }
  return rawInfo.replace(/^(\s*\{)/, `$1"o_template_id":${templateId},`);
}

/**
 * Normalizes a config `[watchface_id]` override. Decimal stays decimal; hex is
 * uppercased and zero-padded to 8 digits (`0x26` → `0x00000026`).
 */
export function normalizeWatchfaceIdOverride(value: string): string {
  const trimmed = value.trim();
  if (/^0x[0-9a-fA-F]{1,8}$/i.test(trimmed)) {
    return `0x${trimmed.slice(2).toUpperCase().padStart(8, "0")}`;
  }
  if (/^(?:0|[1-9]\d{0,9})$/.test(trimmed)) {
    const parsed = Number(trimmed);
    if (!Number.isSafeInteger(parsed) || parsed < 0 || parsed > 0xffffffff) {
      throw new Error(
        "Watch-face ID overrides must be a 32-bit decimal or 0x hex value."
      );
    }
    return trimmed;
  }
  throw new Error(
    "Watch-face ID overrides must be a 32-bit decimal or 0x hex value."
  );
}

/** Rewrites the manifest name while preserving all other raw fields. */
export function setWatchfaceTemplateName(
  rawInfo: string,
  templateName: string
): string {
  const name = templateName.trim();
  if (name.length === 0 || name.length > 64) {
    throw new Error("Template name overrides must contain 1–64 characters.");
  }
  const encoded = JSON.stringify(name);
  if (/"m_name"\s*:\s*"(?:\\.|[^"\\])*"/.test(rawInfo)) {
    return rawInfo.replace(
      /"m_name"\s*:\s*"(?:\\.|[^"\\])*"/,
      `"m_name":${encoded}`
    );
  }
  return rawInfo.replace(/^(\s*\{)/, `$1"m_name":${encoded},`);
}

async function rewriteTemplateArchive(
  sourcePath: string,
  replacements: Map<string, Buffer>,
  background: Electron.NativeImage,
  preview: Electron.NativeImage,
  spriteReplacements: Map<string, DecodedSpriteReplacement> = new Map(),
  configOverrides: Map<string, Record<string, string>> = new Map(),
  minWatchFaceVersion?: number,
  watchFaceVersion?: number,
  templateIdOverride?: string,
  templateNameOverride?: string,
  watchfaceIdOverride?: string,
  configTextReplacements: Map<string, string> = new Map(),
  stripBlankConfigKeys = false,
  exportTarget?: WatchfaceTarget,
  /** Keep the template's background.png / custom_bg.png as they are (unedited background). */
  keepTemplateBackground = false
): Promise<Buffer> {
  const directory = await openTemplateArchive(sourcePath);
  const originalSourceFiles = directory.files.filter((entry) => entry.type === "File");
  const sourcePaths = new Set(originalSourceFiles.map((entry) => entry.path));
  for (const configPath of configTextReplacements.keys()) {
    if (!sourcePaths.has(configPath)) {
      throw new Error(
        "A config text replacement targets a file the template does not have."
      );
    }
  }
  const configEntries = originalSourceFiles.filter((entry) =>
    /(^|\/)(?:AODconfig|config)\.txt$/i.test(entry.path)
  );
  if (watchfaceIdOverride !== undefined) {
    for (const entry of configEntries) {
      const existing = configOverrides.get(entry.path) ?? {};
      configOverrides.set(entry.path, {
        ...existing,
        watchface_id: watchfaceIdOverride
      });
    }
  }
  const parsedConfigs = new Map<string, Record<string, string>>();
  for (const entry of configEntries) {
    const rawText = restoreWatchfaceDateLayout(
      configTextReplacements.get(entry.path) ??
      (await entry.buffer()).toString("utf8")
    );
    parsedConfigs.set(entry.path, parseCorosWatchfaceConfig(rawText));
  }
  const normalizeConfigFolder = (value: string | undefined) =>
    value
      ?.replace(/\\/g, "/")
      .replace(/^\.\//, "")
      .replace(/^\/+|\/+$/g, "") ?? "";
  const removedControlBatteryPrefixes = new Set<string>();
  for (const [configPath, overrides] of configOverrides) {
    if (overrides.control_battery_icon_dir !== COROS_CONFIG_DELETE_VALUE) continue;
    const config = parsedConfigs.get(configPath);
    if (!config) continue;
    const folder = normalizeConfigFolder(config.control_battery_icon_dir);
    const resolutionDirectory = configPath.split("/", 1)[0]!;
    const folderIsStillReferenced = configEntries.some((entry) => {
      if (entry.path.split("/", 1)[0] !== resolutionDirectory) return false;
      const effectiveConfig = {
        ...(parsedConfigs.get(entry.path) ?? {}),
        ...(configOverrides.get(entry.path) ?? {})
      };
      return Object.entries(effectiveConfig).some(
        ([key, value]) =>
          /_icon_dir$/i.test(key) &&
          value !== COROS_CONFIG_DELETE_VALUE &&
          normalizeConfigFolder(value) === folder
      );
    });
    if (folder && !folderIsStillReferenced) {
      removedControlBatteryPrefixes.add(
        `${resolutionDirectory}/${folder}/`
      );
    }
  }
  const sourceFiles = originalSourceFiles.filter(
    (entry) =>
      ![...removedControlBatteryPrefixes].some((prefix) =>
        entry.path.startsWith(prefix)
      )
  );
  const studioBatteryResolutions = new Set<string>();
  for (const spritePath of [...sourcePaths, ...spriteReplacements.keys()]) {
    const match = spritePath.match(/^(watchface_\d+x\d+)\/cl_battery_icon\/\d{2}\.png$/i);
    if (match) studioBatteryResolutions.add(match[1]!);
  }
  const hasNativeBackground = sourceFiles.some(entry =>
    /^watchface_\d+x\d+\/background\.png$/i.test(entry.path) &&
    sourcePaths.has(entry.path.replace(/background\.png$/i, "config.txt")));
  if (!sourcePaths.has("watchface_customize.png") || !hasNativeBackground) {
    throw new Error("This template does not include the assets required by the creator.");
  }

  // Every firmware family ships its own resolution trees. Replace each
  // template artwork entry at its native size instead of assuming the
  // 416px AMOLED layout used by PACE Pro.
  await Promise.all(
    sourceFiles
      .filter((entry) => CREATOR_ARTWORK_ENTRY_PATTERN.test(entry.path) &&
        // An unedited background ships as the template wrote it: scaling the
        // 800 px render back down would resample it (see keepTemplateBackground).
        !(keepTemplateBackground && /\/background\.png$/i.test(entry.path)))
      .map(async (entry) => {
        const original = nativeImage.createFromBuffer(await entry.buffer());
        const { width, height } = original.getSize();
        if (original.isEmpty() || width <= 0 || height <= 0) {
          throw new Error(`This template has an unreadable artwork image at ${entry.path}.`);
        }
        const artwork = entry.path.toLowerCase() === "watchface_customize.png"
          ? preview
          : background;
        replacements.set(
          entry.path,
          artwork.resize({ width, height, quality: "best" }).toPNG()
        );
      })
  );

  for (const spritePath of spriteReplacements.keys()) {
    const sprite = spriteReplacements.get(spritePath)!;
    if (
      sprite.create &&
      !sourcePaths.has(`${spritePath.split("/", 1)[0]!}/config.txt`)
    ) {
      throw new Error("A new studio sprite targets a resolution the template does not have.");
    }
    if (!sprite.create && !sourcePaths.has(spritePath)) {
      throw new Error("A sprite replacement does not exist in the starter template.");
    }
    if (replacements.has(spritePath) || spritePath.toLowerCase().endsWith("/custom_bg.png")) {
      throw new Error("Sprite replacements may not target the background or preview images.");
    }
  }
  for (const configPath of configOverrides.keys()) {
    if (!sourcePaths.has(configPath)) {
      throw new Error("A layout override targets a config file the template does not have.");
    }
  }

  // Templates that support COROS's custom-background picker keep the on-watch
  // artwork in this file. `custom.pb` points to it, so changing only the
  // normal background and preview PNGs makes the share preview look right but
  // leaves the original background on the watch. Preserve its native size as
  // different templates use different bitmap dimensions.
  await Promise.all(
    sourceFiles
      .filter((entry) => !keepTemplateBackground && entry.path.toLowerCase().endsWith("/custom_bg.png"))
      .map(async (entry) => {
        const original = nativeImage.createFromBuffer(await entry.buffer());
        const { width, height } = original.getSize();
        if (original.isEmpty() || width <= 0 || height <= 0) {
          throw new Error("This template has an unreadable custom background image.");
        }
        replacements.set(
          entry.path,
          background.resize({ width, height, quality: "best" }).toPNG()
        );
      })
  );

  const entries = await Promise.all(
    sourceFiles.map(async (entry) => {
      if (
        (
          minWatchFaceVersion !== undefined ||
          watchFaceVersion !== undefined ||
          templateIdOverride !== undefined ||
          templateNameOverride !== undefined
        ) &&
        entry.path.replace(/^\.\//, "") === "info.json"
      ) {
        const rawInfo = (await entry.buffer()).toString("utf8");
        const versionedInfo =
          watchFaceVersion !== undefined
            ? setWatchFaceVersion(rawInfo, watchFaceVersion)
            : minWatchFaceVersion !== undefined
              ? raiseWatchFaceVersion(rawInfo, minWatchFaceVersion)
              : rawInfo;
        const identifiedInfo =
          templateIdOverride !== undefined
            ? setWatchfaceTemplateId(versionedInfo, templateIdOverride)
            : versionedInfo;
        return {
          name: entry.path,
          data: Buffer.from(
            templateNameOverride !== undefined
              ? setWatchfaceTemplateName(identifiedInfo, templateNameOverride)
              : identifiedInfo,
            "utf8"
          )
        };
      }
      const backgroundData = replacements.get(entry.path);
      if (backgroundData) {
        return { name: entry.path, data: backgroundData };
      }
      const overrides = configOverrides.get(entry.path);
      const textReplacement = configTextReplacements.get(entry.path);
      const isConfigFile = /(^|\/)(?:AODconfig|config)\.txt$/i.test(entry.path);
      const isNormalConfig = /(^|\/)config\.txt$/i.test(entry.path);
      if (
        isConfigFile ||
        overrides ||
        textReplacement !== undefined ||
        (isNormalConfig &&
          studioBatteryResolutions.has(entry.path.split("/", 1)[0]!)) ||
        (isConfigFile && watchfaceIdOverride !== undefined) ||
        (isConfigFile && stripBlankConfigKeys)
      ) {
        const rawConfig = restoreWatchfaceDateLayout(
          textReplacement ?? (await entry.buffer()).toString("utf8")
        );
        const resolutionDirectory = entry.path.split("/", 1)[0]!;
        const withWatchfaceId =
          watchfaceIdOverride !== undefined
            ? { ...(overrides ?? {}), watchface_id: watchfaceIdOverride }
            : (overrides ?? {});
        const effectiveOverrides = isNormalConfig
          ? repairStandaloneBatteryConfigOverrides(
              rawConfig,
              withWatchfaceId,
              studioBatteryResolutions.has(resolutionDirectory)
            )
          : withWatchfaceId;
        // Barometer validation and blank-key stripping run after overrides so
        // old static projects can first be normalized to Directional.
        const finalizeConfig = (configText: string) => {
          const safeBarometerConfig = isConfigFile
            ? finalizeCorosWatchfaceBarometerConfig(configText)
            : configText;
          return isConfigFile && stripBlankConfigKeys
            ? stripBlankCorosWatchfaceConfigKeys(safeBarometerConfig)
            : safeBarometerConfig;
        };
        if (Object.keys(effectiveOverrides).length === 0) {
          return {
            name: entry.path,
            data: Buffer.from(finalizeConfig(rawConfig), "utf8")
          };
        }
        return {
          name: entry.path,
          data: Buffer.from(
            finalizeConfig(
              applyCorosWatchfaceConfigOverrides(rawConfig, effectiveOverrides)
            ),
            "utf8"
          )
        };
      }
      const sprite = spriteReplacements.get(entry.path);
      if (!sprite) {
        return { name: entry.path, data: await entry.buffer() };
      }
      // Studio paths are upserts: rebuilding from a previously generated
      // archive should replace the old sprite, even when its size changed.
      if (sprite.create) {
        return { name: entry.path, data: sprite.data };
      }
      // Sprites must keep the template's exact pixel size: the firmware lays
      // digits and icons out with the original bitmap dimensions.
      const original = nativeImage.createFromBuffer(await entry.buffer());
      const { width, height } = original.getSize();
      if (
        original.isEmpty() ||
        (!sprite.allowDimensionOverride && (width !== sprite.width || height !== sprite.height))
      ) {
        throw new Error(
          `The replacement for ${entry.path} must be a ${width}×${height} PNG like the template's.`
        );
      }
      return { name: entry.path, data: sprite.data };
    })
  );
  const createdByResolution = new Map<string, { name: string; data: Buffer }[]>();
  const retainedSourcePaths = new Set(sourceFiles.map((entry) => entry.path));
  for (const [spritePath, sprite] of spriteReplacements) {
    if (!sprite.create || retainedSourcePaths.has(spritePath)) {
      continue;
    }
    const resolutionDirectory = spritePath.split("/", 1)[0]!;
    const created = createdByResolution.get(resolutionDirectory) ?? [];
    created.push({ name: spritePath, data: sprite.data });
    createdByResolution.set(resolutionDirectory, created);
  }
  for (const created of createdByResolution.values()) {
    created.sort((left, right) => left.name.localeCompare(right.name));
  }
  const orderedEntries: { name: string; data: Buffer }[] = [];
  for (const entry of entries) {
    if (/(^|\/)config\.txt$/i.test(entry.name)) {
      const resolutionDirectory = entry.name.split("/", 1)[0]!;
      orderedEntries.push(...(createdByResolution.get(resolutionDirectory) ?? []));
      createdByResolution.delete(resolutionDirectory);
    }
    orderedEntries.push(entry);
  }
  for (const created of createdByResolution.values()) {
    orderedEntries.push(...created);
  }
  // Some templates ship AODconfig.txt for only one resolution (the 250506
  // "TOP PART" family has it at 416 only), leaving the other resolution with
  // no always-on display. Synthesize the missing file from an existing one.
  const finalPaths = new Set(orderedEntries.map((entry) => entry.name));
  const aodSource = orderedEntries.find((entry) =>
    /^watchface_\d+x\d+\/AODconfig\.txt$/i.test(entry.name)
  );
  if (aodSource) {
    const sourceWidth = Number(
      aodSource.name.match(/^watchface_(\d+)x/i)![1]
    );
    for (const entry of [...orderedEntries]) {
      const match = entry.name.match(/^(watchface_(\d+)x\d+)\/config\.txt$/i);
      if (!match) continue;
      const targetDirectory = match[1]!;
      const aodPath = `${targetDirectory}/AODconfig.txt`;
      if (finalPaths.has(aodPath)) continue;
      const synthesized = synthesizeScaledCorosAodConfig(
        aodSource.data.toString("utf8"),
        Number(match[2]!) / sourceWidth,
        finalPaths,
        targetDirectory
      );
      // The AOD id must pair with this resolution's current-face config, not
      // with the resolution the source file came from.
      const targetId = parseCorosWatchfaceConfig(
        entry.data.toString("utf8")
      ).watchface_id;
      const paired = targetId
        ? applyCorosWatchfaceConfigOverrides(synthesized, {
            watchface_id: targetId
          })
        : synthesized;
      orderedEntries.splice(orderedEntries.indexOf(entry) + 1, 0, {
        name: aodPath,
        data: Buffer.from(paired, "utf8")
      });
      finalPaths.add(aodPath);
    }
  }
  // Prune first so each folder holds only what is referenced, share identical
  // folders, then prune the copies nothing points at any more.
  const finalEntries = finalizeWatchfaceDeviceLayout(
    removeUnreferencedStudioSprites(shareIdenticalStudioSprites(
      removeUnreferencedStudioSprites(fitGeneratedWatchfaceFontRects(orderedEntries))
    ))
  );
  validateArchiveInventory(
    finalEntries.map((entry) => ({
      path: entry.name,
      type: "File",
      uncompressedSize: entry.data.byteLength
    })),
    MAX_ARCHIVE_FILES,
    MAX_ARCHIVE_EXPANDED_BYTES,
    MAX_ARCHIVE_ENTRY_BYTES,
    7,
    "watch-face archive"
  );
  const zip = createStoreZip(finalEntries);
  if (zip.byteLength > MAX_ARCHIVE_BYTES) {
    throw new Error("The generated watch-face archive must be smaller than 100 MB.");
  }
  return zip;
}

/**
 * Studio writes a folder per slot and per display mode, so a face often carries
 * byte-identical copies: one 0-9 set per time digit, the same weekday strip for
 * every language, Current artwork cloned for always-on. Points every config
 * reference at the first copy of each owned folder; the copies are then pruned
 * as unreferenced. Folders must match file for file (names and bytes), and only
 * CorosLink-owned folders take part. An `a\` value (always-on with a fallback to
 * the main folder) is left alone, since it may name a separate always-on folder. Editing stays isolated: Studio clones an
 * asset into its own folder whenever one display mode changes it.
 */
export function shareIdenticalStudioSprites(
  entries: { name: string; data: Buffer }[]
): { name: string; data: Buffer }[] {
  const folders = new Map<string, { name: string; data: Buffer }[]>();
  for (const entry of entries) {
    if (!OWNED_STUDIO_SPRITE_PATTERN.test(entry.name)) continue;
    const folder = entry.name.slice(0, entry.name.lastIndexOf("/"));
    const files = folders.get(folder) ?? [];
    files.push(entry);
    folders.set(folder, files);
  }
  const same = (left: { name: string; data: Buffer }[], right: { name: string; data: Buffer }[], leftFolder: string, rightFolder: string) =>
    left.length === right.length && left.every((file, index) => {
      const other = right[index]!;
      return file.name.slice(leftFolder.length) === other.name.slice(rightFolder.length) && file.data.equals(other.data);
    });
  // Resolution directory → lower-case relative folder of a copy → relative folder of the kept original.
  const replacements = new Map<string, Map<string, string>>();
  const kept = new Map<string, { folder: string; files: { name: string; data: Buffer }[] }[]>();
  for (const [folder, unsorted] of folders) {
    const files = [...unsorted].sort((left, right) => left.name.localeCompare(right.name));
    const resolution = folder.split("/", 1)[0]!;
    const signature = `${resolution}|${files.map((file) => `${file.name.slice(folder.length)}:${file.data.byteLength}`).join(",")}`;
    const candidates = kept.get(signature) ?? [];
    const original = candidates.find((candidate) => same(candidate.files, files, candidate.folder, folder));
    if (original) {
      const byResolution = replacements.get(resolution) ?? new Map<string, string>();
      byResolution.set(folder.slice(resolution.length + 1).toLowerCase(), original.folder.slice(resolution.length + 1));
      replacements.set(resolution, byResolution);
    } else {
      candidates.push({ folder, files });
      kept.set(signature, candidates);
    }
  }
  if (!replacements.size) return entries;
  return entries.map((entry) => {
    if (!CONFIG_TEXT_PATH_PATTERN.test(entry.name) && !entry.name.endsWith(`/${RETAINED_AOD_CONFIG}`)) return entry;
    const byResolution = replacements.get(entry.name.split("/", 1)[0]!);
    if (!byResolution) return entry;
    let changed = false;
    const text = entry.data.toString("utf8").replace(
      /^(\[[^\]\r\n]+\]=\s*(?:\.[\\/])?)([^\r\n]*)$/gm,
      (line, prefix: string, value: string) => {
        const parts = value.split(/[\\/]/);
        // Owned folders are studio/<name> or a top-level cl_<name>.
        for (const depth of [2, 1]) {
          if (parts.length < depth) continue;
          const original = byResolution.get(parts.slice(0, depth).join("/").toLowerCase());
          if (original === undefined) continue;
          const separator = value.includes("\\") ? "\\" : "/";
          changed = true;
          return prefix + [original.split("/").join(separator), ...parts.slice(depth)].join(separator);
        }
        return line;
      }
    );
    return changed ? { name: entry.name, data: Buffer.from(text, "utf8") } : entry;
  });
}

/** Prune owned sprites only after all overrides and missing AOD configs exist. */
function removeUnreferencedStudioSprites(
  entries: { name: string; data: Buffer }[]
): { name: string; data: Buffer }[] {
  const references = new Set<string>();
  for (const entry of entries) {
    if (!CONFIG_TEXT_PATH_PATTERN.test(entry.name) && !entry.name.endsWith(`/${RETAINED_AOD_CONFIG}`)) continue;
    const resolutionDirectory = entry.name.split("/", 1)[0]!.toLowerCase();
    for (const value of Object.values(parseCorosWatchfaceConfig(entry.data.toString("utf8")))) {
      const relative = value.trim().replace(/\\/g, "/")
        .replace(/^\.\//, "").replace(/\/+$/, "").toLowerCase();
      if (!relative || relative === COROS_CONFIG_DELETE_VALUE.toLowerCase()) continue;
      references.add(`${resolutionDirectory}/${relative}`);
      // AOD layouts can fall back from a/ to the main resolution assets.
      if (relative.startsWith("a/")) {
        references.add(`${resolutionDirectory}/${relative.slice(2)}`);
      }
    }
  }
  return entries.filter((entry) => {
    if (!OWNED_STUDIO_SPRITE_PATTERN.test(entry.name)) return true;
    let candidate = entry.name.toLowerCase();
    // A direct PNG reference retains that file; a directory reference retains
    // every state/glyph beneath it. Keep the archive's original entry order.
    while (candidate.includes("/")) {
      if (references.has(candidate)) return true;
      candidate = candidate.slice(0, candidate.lastIndexOf("/"));
    }
    return false;
  });
}

async function inspectArchive(
  archivePath: string,
  archiveId: string = crypto.randomUUID()
): Promise<SelectedArchive> {
  const normalizedPath = path.resolve(archivePath);
  const stat = await fs.promises.stat(normalizedPath);
  if (!stat.isFile()) {
    throw new Error("Choose a watchface archive file.");
  }
  if (stat.size <= 0 || stat.size > MAX_ARCHIVE_BYTES) {
    throw new Error("The archive must be between 1 byte and 100 MB.");
  }

  const directory = await openTemplateArchive(normalizedPath);
  validateArchiveInventory(
    directory.files,
    MAX_ARCHIVE_FILES,
    MAX_ARCHIVE_EXPANDED_BYTES,
    MAX_ARCHIVE_ENTRY_BYTES,
    7,
    "watch-face archive"
  );
  const resolutionDirectories = [
    ...new Set(
      directory.files.flatMap((entry) => {
        const match = entry.path.match(/^(watchface_(\d+)x(\d+))\/config\.txt$/i);
        return match ? [match[1]!] : [];
      })
    )
  ].sort();
  const resolutionProfile = detectWatchfaceResolutionProfile(
    resolutionDirectories
  );

  const infoEntry = directory.files.find(
    (entry) => entry.type === "File" && entry.path.replace(/^\.\//, "") === "info.json"
  );
  if (!infoEntry) {
    throw new Error("The archive must contain an info.json template manifest.");
  }
  if ((infoEntry.size ?? infoEntry.uncompressedSize ?? 0) > MAX_INFO_BYTES) {
    throw new Error("The template manifest is unexpectedly large.");
  }
  if (!directory.files.some((entry) => entry.path === "watchface_customize.png")) {
    throw new Error("The archive is missing watchface_customize.png.");
  }

  const rawInfo = (await infoEntry.buffer()).toString("utf8");
  let manifest: ArchiveInfo;
  try {
    manifest = JSON.parse(rawInfo) as ArchiveInfo;
  } catch {
    throw new Error("info.json is not valid UTF-8 JSON.");
  }
  // Official template IDs exceed Number.MAX_SAFE_INTEGER, so take the digits
  // straight from the raw manifest text and keep the ID as decimal text.
  const sourceTemplateId =
    extractDecimalProperty(rawInfo, "o_template_id") ??
    (typeof manifest.o_template_id === "string"
      ? manifest.o_template_id.trim()
      : undefined);
  const diyVersion = Number(manifest.o_diy_version ?? 1);
  const watchFaceVersion = Number(manifest.o_wf_ver ?? 0);
  // 0 marks a face built on a local conversion carrier (no COROS account): it
  // installs over Bluetooth but has no COROS template, so publishing and share
  // links refuse it (isLocalTemplateId).
  if (!sourceTemplateId || !/^\d{1,20}$/.test(sourceTemplateId)) {
    throw new Error("info.json must include a valid o_template_id.");
  }
  if (!Number.isSafeInteger(diyVersion) || diyVersion < 1) {
    throw new Error("info.json must include a valid o_diy_version.");
  }
  if (
    !Number.isSafeInteger(watchFaceVersion) ||
    watchFaceVersion < 0 ||
    watchFaceVersion > 999
  ) {
    throw new Error("info.json must include a valid o_wf_ver when present.");
  }

  return {
    archiveId,
    path: normalizedPath,
    modifiedMs: stat.mtimeMs,
    fileName: path.basename(normalizedPath),
    sizeBytes: stat.size,
    sourceTemplateId,
    diyVersion,
    watchFaceVersion,
    ...(manifest.coroslinkRecovery?.partial === true ? { recoveredFromCompiled: true } : {}),
    resolutionDirectories,
    resolutionProfile
  };
}

function validateArchiveInventory(
  entries: Pick<UnzipperFile, "path" | "type" | "size" | "uncompressedSize">[],
  maxFiles: number,
  maxExpandedBytes: number,
  maxEntryBytes: number,
  maxDepth: number,
  label: string
): void {
  const files = entries.filter((entry) => entry.type === "File");
  if (files.length > maxFiles) {
    throw new Error(
      `The ${label} contains too many files (${files.length}; maximum ${maxFiles}).`
    );
  }
  let expandedBytes = 0;
  for (const entry of entries) {
    const normalized = entry.path.normalize("NFC");
    const contentPath = normalized.endsWith("/")
      ? normalized.slice(0, -1)
      : normalized;
    const parts = contentPath.split("/");
    if (
      !contentPath ||
      normalized.length > 900 ||
      /[\u0000-\u001f\u007f\\]/.test(normalized) ||
      normalized.startsWith("/") ||
      /^[a-z]:\//i.test(normalized) ||
      parts.some((part) => !part || part === "." || part === "..") ||
      parts.length > maxDepth
    ) {
      throw new Error(`The ${label} contains an unsafe path.`);
    }
    if (entry.type !== "File") continue;
    const size = entry.uncompressedSize ?? entry.size ?? 0;
    if (!Number.isFinite(size) || size < 0 || size > maxEntryBytes) {
      throw new Error(`The ${label} contains an invalid or oversized file.`);
    }
    expandedBytes += size;
    if (expandedBytes > maxExpandedBytes) {
      throw new Error(`The ${label} expands beyond its safe size limit.`);
    }
  }
}

function toPublicArchive(archive: SelectedArchive): CorosWatchfaceArchive {
  const {
    path: _path,
    modifiedMs: _modifiedMs,
    resolutionDirectories: _resolutionDirectories,
    ...publicArchive
  } = archive;
  return publicArchive;
}

function sanitizeTemplateName(value: string): string {
  const name = value.replace(/[\u0000-\u001f\u007f]/g, "").trim();
  if (!name) {
    throw new Error("Enter a name for the custom watchface.");
  }
  if (name.length > 64) {
    throw new Error("Watchface names must be 64 characters or fewer.");
  }
  return name;
}

function normalizeLanguage(value: string | undefined): string {
  const language = (value || "en-US").trim();
  if (!/^[a-z]{2,3}-[A-Z]{2}$/.test(language)) {
    throw new Error("Language must use a locale such as en-US.");
  }
  return language;
}

function normalizeOptionalFirmwareType(value: unknown): string | undefined {
  if (value === undefined || value === null || value === "") {
    return undefined;
  }
  const firmwareType = typeof value === "string" ? value.trim() : "";
  if (
    !firmwareType ||
    firmwareType.length > 120 ||
    /[\u0000-\u001f\u007f]/.test(firmwareType)
  ) {
    throw new Error("Enter a valid COROS firmware type.");
  }
  return firmwareType;
}

function validateOptionalWatchFaceVersion(
  value: unknown,
  label: string
): number | undefined {
  if (value === undefined || value === null || value === "") {
    return undefined;
  }
  if (!Number.isSafeInteger(value) || Number(value) < 0 || Number(value) > 999) {
    throw new Error(`${label} must be a whole number from 0 to 999.`);
  }
  return Number(value);
}

function assertFirmwareResolutionCompatibility(
  resolutionDirectories: string[],
  firmwareType: string | undefined,
  watchModel?: WatchModelId
): void {
  const normalizedFirmwareType = firmwareType?.trim().toUpperCase();
  const compatibility =
    normalizedFirmwareType === "COROS W337" || watchModel === "pace-4-pro"
      ? {
          label: "PACE 4 Pro",
          required: ["watchface_466x466", "watchface_800x800"]
        }
      : normalizedFirmwareType === "COROS W706" || watchModel === "vertix-4"
      ? {
          label: "VERTIX 4",
          required: ["watchface_466x466", "watchface_800x800"]
        }
      : normalizedFirmwareType === "COROS W336" || watchModel === "pace-4"
        ? {
            label: "PACE 4",
            required: ["watchface_390x390", "watchface_800x800"]
          }
        : normalizedFirmwareType === "COROS W541" || watchModel === "apex-4"
          ? {
              label: "APEX 4",
              required: ["watchface_240x240", "watchface_260x260"]
            }
          : null;
  if (!compatibility) {
    return;
  }
  const missing = compatibility.required.filter(
    (directory) => !resolutionDirectories.includes(directory)
  );
  if (missing.length > 0) {
    throw new Error(
      `${compatibility.label}${firmwareType ? ` (${firmwareType})` : ""} requires ${compatibility.required
        .map((directory) => directory.replace("watchface_", "").replace("x", "×"))
        .join(" and ")} exports. This template is missing ${missing
        .map((directory) => directory.replace("watchface_", ""))
        .join(" and ")}. Browse and choose a ${compatibility.label} template before exporting.`
    );
  }
}

function detectWatchfaceResolutionProfile(
  resolutionDirectories: string[]
): CorosWatchfaceArchive["resolutionProfile"] {
  const resolutions = new Set(resolutionDirectories);
  if (
    resolutions.has("watchface_466x466") &&
    resolutions.has("watchface_800x800")
  ) {
    return "amoled-466-800";
  }
  if (
    resolutions.has("watchface_240x240") &&
    resolutions.has("watchface_260x260") &&
    resolutions.has("watchface_800x800")
  ) {
    return "mip-240-260-800";
  }
  if (
    resolutions.has("watchface_416x416") &&
    resolutions.has("watchface_800x800")
  ) {
    return "amoled-416-800";
  }
  // PACE 4 class: 1.2" AMOLED trees ship as 390px plus the 800px master.
  if (
    resolutions.has("watchface_390x390") &&
    resolutions.has("watchface_800x800")
  ) {
    return "amoled-390-800";
  }
  return "other";
}

async function mobileRequest<T>(
  endpoint: string,
  options: {
    method: "GET" | "POST";
    body?: string | FormData;
    accessToken?: string;
    includeAccessTokenInQuery?: boolean;
    userId?: string;
    allowedResultCodes?: string[];
    extraHeaders?: Record<string, string>;
    /** Override the regional host (used by login, before a session exists). */
    baseUrl?: string;
  }
): Promise<MobileApiEnvelope<T> & { raw: string }> {
  const query = options.accessToken && options.includeAccessTokenInQuery !== false
    ? `?accessToken=${encodeURIComponent(options.accessToken)}`
    : "";
  const headers: Record<string, string> = {
    ...mobileHeaders(options.accessToken, options.userId),
    ...options.extraHeaders
  };
  if (typeof options.body === "string") {
    headers["Content-Type"] = "application/json";
  }
  const baseUrl = options.baseUrl ?? mobileApiBaseUrl((await readStoredSession())?.region);
  const response = await fetch(`${baseUrl}${endpoint}${query}`, {
    method: options.method,
    headers,
    ...(options.body !== undefined ? { body: options.body } : {})
  }).catch((error: unknown) => {
    throw annotateDiagnosticRequest(error, options.method, `${baseUrl}${endpoint}`);
  });
  const raw = await response.text();
  if (!response.ok) {
    throw new Error(`COROS mobile request failed (HTTP ${response.status}).`);
  }

  let payload: MobileApiEnvelope<T>;
  try {
    payload = parseCorosMobileJson(raw) as MobileApiEnvelope<T>;
  } catch {
    throw new Error("COROS returned an unreadable mobile API response.");
  }
  const result = mobileApiResult(payload);
  if (result !== API_SUCCESS && !options.allowedResultCodes?.includes(result)) {
    if (result === "1019") {
      void logoutCorosWatchfaces();
      throw new Error("Your COROS mobile session expired. Sign in again.");
    }
    throw annotateDiagnosticRequest(
      new Error(`${payload.message?.trim() || "COROS rejected the mobile request."} (COROS ${result || "unknown"})`),
      options.method, `${baseUrl}${endpoint}`
    );
  }
  return { ...payload, raw };
}

function normalizeCorosDeviceIdentifier(value: unknown, label: string): string {
  const identifier = typeof value === "string" ? value.trim() : "";
  if (!identifier || identifier.length > 128 || /[\u0000-\u001f\u007f]/.test(identifier)) {
    throw new Error(`Enter a valid ${label}.`);
  }
  return identifier;
}

function mobileApiResult(payload: MobileApiEnvelope<unknown>): string {
  return String(payload.result ?? payload.apiCode ?? "");
}

function mobileHeaders(accessToken?: string, userId?: string): Record<string, string> {
  const installId = getMobileInstallId();
  const timezoneQuarterHours = -Math.round(new Date().getTimezoneOffset() / 15);
  const headers: Record<string, string> = {
    Accept: "application/json, text/plain, */*",
    "YFHeader": buildMobileYfHeader(installId, timezoneQuarterHours, userId),
    "app-state": "foreground",
    "request-time": String(Date.now())
  };
  if (accessToken) {
    headers.accesstoken = accessToken;
  }
  return headers;
}

function buildMobileYfHeader(
  installId: string,
  timezoneQuarterHours: number,
  userId?: string
): string {
  const safeUserId = userId && /^\d+$/.test(userId) ? userId : "0";
  const prefix = JSON.stringify({
    appVersion: MOBILE_APP_VERSION,
    clientType: 1,
    language: "en-US",
    mobileName: installId,
    releaseType: 1,
    systemDisplayId: `c${crypto.createHash("sha256").update(installId).digest("hex")}`,
    systemVersion: "16",
    timezone: timezoneQuarterHours
  });
  const suffix = JSON.stringify({
    userSettingScope: MOBILE_USER_SETTING_SCOPE,
    versionCode: MOBILE_VERSION_CODE
  });

  // Keep a large user ID as a JSON numeric literal. JSON.stringify would round
  // the value before it ever reached the COROS API.
  return `${prefix.slice(0, -1)},"userId":${safeUserId},${suffix.slice(1)}`;
}

function getMobileInstallId(): string {
  const existing = getSetting(SETTINGS.installId);
  if (existing && /^[a-f0-9]{32}$/.test(existing)) {
    return existing;
  }
  const installId = crypto.randomBytes(16).toString("hex");
  setSetting(SETTINGS.installId, installId);
  return installId;
}

function isOfficialShareUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.hostname === "faq.coros.com";
  } catch {
    return false;
  }
}

async function requireSession(): Promise<StoredMobileSession> {
  const session = await readStoredSession();
  if (!session) {
    throw new Error("Sign in to your COROS mobile account to continue.");
  }
  return session;
}

async function readStoredSession(): Promise<StoredMobileSession | null> {
  if (inMemorySession) {
    return inMemorySession;
  }
  const encoded = getSetting(SETTINGS.session);
  if (!encoded || !(await safeStorage.isAsyncEncryptionAvailable())) {
    return null;
  }
  try {
    const session = JSON.parse(await decryptSecret(encoded)) as StoredMobileSession;
    if (!session.accessToken?.trim()) {
      return null;
    }
    // A sign-in or sign-out while this decrypted wins over what was read.
    if (getSetting(SETTINGS.session) !== encoded) {
      return inMemorySession;
    }
    inMemorySession ??= session;
    return inMemorySession;
  } catch {
    return null;
  }
}

async function writeStoredSession(session: StoredMobileSession): Promise<void> {
  inMemorySession = session;
  if (!(await safeStorage.isAsyncEncryptionAvailable())) {
    // Never fall back to plaintext persistence for a mobile session.
    deleteSettings([SETTINGS.session]);
    return;
  }
  const encrypted = await encryptSecret(JSON.stringify(session));
  // Signed out (or in again) meanwhile: that newer state stays.
  if (inMemorySession !== session) return;
  setSetting(SETTINGS.session, encrypted);
}

async function encryptSecret(plainText: string): Promise<string> {
  return (await safeStorage.encryptStringAsync(plainText)).toString("base64");
}

/**
 * Decrypts a stored value. A rotated OS key (shouldReEncrypt) still decrypts
 * old values; they move to the new key when next saved (sign-in, restore).
 */
async function decryptSecret(encoded: string): Promise<string> {
  return (await safeStorage.decryptStringAsync(Buffer.from(encoded, "base64"))).result;
}
