// What a GPU process crash report needs so it can be acted on: the exit code, the graphics card and driver, the display
// server (Linux: Wayland or X11), and what Chromium had left switched on. Feature statuses are kept current via
// `gpu-info-update` (Electron leaves them at software/off defaults before that event fires), and updated ahead of any
// crash so the report can be written down at once.

interface Device { vendorId?: unknown; deviceId?: unknown; active?: unknown; driverVendor?: unknown; driverVersion?: unknown }

/** Chromium's RESULT_CODE_GPU_EXIT_ON_CONTEXT_LOST: the GPU process exits on purpose after a driver reset/TDR. */
export const GPU_CONTEXT_LOST_EXIT = 34;
/** One recovered driver reset is normal on Windows; report automatically only when it repeats within this window. */
export const GPU_CONTEXT_LOST_REPORT_AFTER = 2;
export const GPU_CONTEXT_LOST_WINDOW_MS = 10 * 60_000;
/** A stack-less main-thread stall that ends right after a GPU context loss is the driver reset itself, not a JS hang. */
export const GPU_CONTEXT_LOST_HANG_GRACE_MS = 5_000;
/** Brief wait before reporting a stack-less hang so a concurrent GPU context-loss exit has time to be delivered. */
export const GPU_CONTEXT_LOST_HANG_DELAY_MS = 2_000;

const hex = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? `0x${v.toString(16).padStart(4, "0")}` : "?");
const word = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim().slice(0, 40) : "");

export function isGpuContextLost(details: { type: string; exitCode?: number }): boolean {
  return details.type === "GPU" && details.exitCode === GPU_CONTEXT_LOST_EXIT;
}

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
  const reason = isGpuContextLost(details) ? "context lost" : details.reason;
  const exit = typeof details.exitCode === "number" && details.exitCode !== 0 ? ` (exit ${details.exitCode})` : "";
  const graphics = details.type === "GPU" && gpu ? ` · ${gpu}` : "";
  return `${details.type} process: ${reason}${exit}${graphics}`.slice(0, 300);
}

/**
 * Decides whether a child-process exit or an immediately following stack-less hang warrants an automatic crash report.
 * Isolated GPU context-loss restarts (exit 34) are still logged locally, and auto-reported once they repeat.
 */
export class GpuContextLossGate {
  private contextLosses: number[] = [];
  private lastContextLoss: number | null = null;
  private pendingHangs = new Set<{ timer: ReturnType<typeof setTimeout>; send: () => void }>();

  constructor(private readonly now: () => number = Date.now) {}

  /** Records a child-process exit and returns whether it should be sent as an automatic crash report. */
  shouldReportGone(details: { type: string; exitCode?: number }): boolean {
    if (!isGpuContextLost(details)) return true;
    const at = this.now();
    this.lastContextLoss = at;
    this.cancelPendingHangs();
    this.contextLosses = [...this.contextLosses.filter((t) => at - t <= GPU_CONTEXT_LOST_WINDOW_MS), at];
    return this.contextLosses.length >= GPU_CONTEXT_LOST_REPORT_AFTER;
  }

  /** Whether a recovered hang with no JS stack ended right after a GPU context loss (its native stall). */
  isContextLossHang(stack: string | null): boolean {
    if (stack !== null || this.lastContextLoss === null) return false;
    const delta = this.now() - this.lastContextLoss;
    return delta >= 0 && delta <= GPU_CONTEXT_LOST_HANG_GRACE_MS;
  }

  /**
   * Sends a hang crash report unless it is a stack-less stall from a GPU context loss. Stack-less hangs wait briefly
   * before sending so a concurrent `child-process-gone` (exit 34) arriving right after the worker's message still gates it.
   */
  reportHang(stack: string | null, send: () => void): void {
    if (stack !== null) { send(); return; }
    if (this.isContextLossHang(null)) return;
    const entry = {
      send,
      timer: setTimeout(() => {
        this.pendingHangs.delete(entry);
        if (!this.isContextLossHang(null)) send();
      }, GPU_CONTEXT_LOST_HANG_DELAY_MS),
    };
    entry.timer.unref?.();
    this.pendingHangs.add(entry);
  }

  /** Discards any delayed stack-less hang reports (used when a GPU context-loss exit arrives). */
  cancelPendingHangs(): void {
    for (const entry of this.pendingHangs) clearTimeout(entry.timer);
    this.pendingHangs.clear();
  }

  /** Sends any delayed stack-less hang reports immediately on quit unless a GPU context loss already suppressed them. */
  flushPendingHangs(): void {
    const entries = [...this.pendingHangs];
    this.cancelPendingHangs();
    if (this.isContextLossHang(null)) return;
    for (const entry of entries) entry.send();
  }
}
