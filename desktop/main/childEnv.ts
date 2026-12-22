// Clean environments for child processes: C-LINK's own secrets and settings must never leak into external tools.

/** Standard OS, locale, keyring and proxy variables that helper tools (ffmpeg, yt-dlp, system utilities) may need. */
const MINIMAL_KEYS = new Set([
  "PATH",
  "HOME",
  "USERPROFILE",
  "HOMEDRIVE",
  "HOMEPATH",
  "SYSTEMROOT",
  "WINDIR",
  "COMSPEC",
  "TEMP",
  "TMP",
  "TMPDIR",
  "LANG",
  "LC_ALL",
  "LC_CTYPE",
  "XDG_CONFIG_HOME",
  "XDG_DATA_HOME",
  "XDG_CACHE_HOME",
  "XDG_RUNTIME_DIR",
  "DBUS_SESSION_BUS_ADDRESS",
  "APPDATA",
  "LOCALAPPDATA",
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "NO_PROXY",
  "ALL_PROXY",
  "SSL_CERT_FILE",
  "SSL_CERT_DIR",
  "NODE_EXTRA_CA_CERTS",
  "USER",
  "LOGNAME",
  "SHELL",
]);

/** Variables internal to C-LINK or Electron that must never be inherited by any child process. */
export function isAppInternalEnv(name: string): boolean {
  const upper = name.toUpperCase();
  return (
    upper === "HUB_COOKIE_SECRET"
    || upper === "NODE_OPTIONS"
    || upper.startsWith("CLINK_")
    || upper.startsWith("COROSLINK_")
    || upper.startsWith("ELECTRON_")
    || upper.startsWith("CHROME_")
    || upper.startsWith("NODE_INSPECT")
  );
}

/**
 * An allowlisted environment for helper processes (ffmpeg, yt-dlp, clink-ble, system utilities): keeps only OS/proxy
 * essentials from `source`, plus any `extra` explicitly requested by the caller.
 */
export function minimalEnv(
  extra: Record<string, string | undefined> = {},
  source: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(source)) {
    if (v !== undefined && MINIMAL_KEYS.has(k.toUpperCase())) env[k] = v;
  }
  for (const [k, v] of Object.entries(extra)) {
    if (v === undefined) delete env[k];
    else env[k] = v;
  }
  return env;
}

/**
 * The user's environment for installed CLIs (Claude Code, Codex, Gemini CLI, OpenCode, Antigravity), with every
 * C-LINK, Hub, and Electron internal variable removed.
 */
export function stripAppEnv(
  source: NodeJS.ProcessEnv = process.env,
  drop: readonly string[] = [],
): NodeJS.ProcessEnv {
  const dropped = new Set(drop.map((k) => k.toUpperCase()));
  const env: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(source)) {
    if (v === undefined) continue;
    if (isAppInternalEnv(k) || dropped.has(k.toUpperCase())) continue;
    env[k] = v;
  }
  return env;
}
