// What a GPU process crash report needs so it can be acted on: the exit code, the graphics card and driver, the display
// server (Linux: Wayland or X11), and what Chromium had left switched on. Read once when the app is ready: after a crash
// the GPU process may be gone, and the report is written down at once.

interface Device { vendorId?: unknown; deviceId?: unknown; active?: unknown; driverVendor?: unknown; driverVersion?: unknown }

const hex = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? `0x${v.toString(16).padStart(4, "0")}` : "?");
const word = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim().slice(0, 40) : "");

/** One line about the graphics: card, driver, display server, and the features that aren't fully on. */
export function gpuSummary(info: unknown, features: Record<string, string>, env: NodeJS.ProcessEnv, platform: NodeJS.Platform): string {
  const devices = (info && typeof info === "object" && Array.isArray((info as { gpuDevice?: unknown }).gpuDevice)
    ? (info as { gpuDevice: Device[] }).gpuDevice : []).filter((d) => d && typeof d === "object");
  const device = devices.find((d) => d.active === true) ?? devices[0];
  const parts = [device
    ? ["GPU", `${hex(device.vendorId)}:${hex(device.deviceId)}`, word(device.driverVendor), word(device.driverVersion)].filter(Boolean).join(" ")
    : "GPU unknown"];
  if (devices.length > 1) parts.push(`${devices.length} GPUs`);
  if (platform === "linux") parts.push(word(env.XDG_SESSION_TYPE) || (env.WAYLAND_DISPLAY ? "wayland" : env.DISPLAY ? "x11" : "no display"));
  // Only what isn't plainly on: a short line, and the part that says where Chromium already fell back.
  const off = Object.entries(features)
    .filter(([name, state]) => ["gpu_compositing", "webgl", "webgl2", "rasterization", "video_decode"].includes(name) && !state.startsWith("enabled"))
    .map(([name, state]) => `${name} ${state}`);
  if (off.length) parts.push(off.join(", "));
  return parts.join(" · ");
}

/** The note for a child process that stopped: its kind, why, its exit code, and for the GPU process the graphics. */
export function goneNote(details: { type: string; reason: string; exitCode?: number }, gpu: string | null): string {
  const exit = typeof details.exitCode === "number" && details.exitCode !== 0 ? ` (exit ${details.exitCode})` : "";
  const graphics = details.type === "GPU" && gpu ? ` · ${gpu}` : "";
  return `${details.type} process: ${details.reason}${exit}${graphics}`.slice(0, 300);
}
