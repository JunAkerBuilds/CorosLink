import { afterEach, describe, expect, it, vi } from "vitest";
import { goneNote, GPU_CONTEXT_LOST_EXIT, GPU_CONTEXT_LOST_HANG_DELAY_MS, GPU_CONTEXT_LOST_HANG_GRACE_MS, GPU_CONTEXT_LOST_WINDOW_MS, GpuContextLossGate, gpuSummary, isGpuContextLost } from "./gpuInfo";

const info = { gpuDevice: [
  { vendorId: 0x8086, deviceId: 0x9bc4, active: false, driverVendor: "Mesa", driverVersion: "24.2.8" },
  { vendorId: 0x10de, deviceId: 0x1f95, active: true, driverVendor: "Nouveau", driverVersion: "1.0" },
] };

describe("gpuSummary", () => {
  it("names the active card, the display server, and only the features not fully on", () => {
    const features = { gpu_compositing: "enabled", webgl: "unavailable_software", rasterization: "enabled_on", canvas_oop_rasterization: "disabled_off" };
    expect(gpuSummary(info, features, { XDG_SESSION_TYPE: "wayland" }, "linux"))
      .toBe("GPU 0x10de:0x1f95 Nouveau 1.0 · 2 GPUs · wayland · webgl unavailable_software");
  });

  it("guesses the display server from its variables, and says nothing of it off Linux", () => {
    expect(gpuSummary(info, {}, { DISPLAY: ":0" }, "linux")).toContain(" · x11");
    expect(gpuSummary({ gpuDevice: [info.gpuDevice[0]] }, {}, { DISPLAY: ":0" }, "win32")).toBe("GPU 0x8086:0x9bc4 Mesa 24.2.8");
  });

  it("copes with whatever Chromium hands back", () => {
    expect(gpuSummary(null, {}, {}, "linux")).toBe("GPU unknown · no display");
    expect(gpuSummary({ gpuDevice: [{}] }, {}, {}, "darwin")).toBe("GPU ?:?");
  });
});

describe("goneNote", () => {
  it("adds the exit code, and the graphics for the GPU process only", () => {
    expect(goneNote({ type: "GPU", reason: "abnormal-exit", exitCode: 139 }, "GPU 0x10de:0x1f95"))
      .toBe("GPU process: abnormal-exit (exit 139) · GPU 0x10de:0x1f95");
    expect(goneNote({ type: "Utility", reason: "crashed", exitCode: 0 }, "GPU 0x10de:0x1f95")).toBe("Utility process: crashed");
    expect(goneNote({ type: "GPU", reason: "oom" }, null)).toBe("GPU process: oom");
  });

  it("labels Chromium's exit 34 on the GPU process as context lost", () => {
    expect(isGpuContextLost({ type: "GPU", exitCode: GPU_CONTEXT_LOST_EXIT })).toBe(true);
    expect(isGpuContextLost({ type: "Utility", exitCode: GPU_CONTEXT_LOST_EXIT })).toBe(false);
    expect(goneNote({ type: "GPU", reason: "crashed", exitCode: GPU_CONTEXT_LOST_EXIT }, "GPU 0x10de:0x2882 32.0.16.1088 · 3 GPUs"))
      .toBe("GPU process: context lost (exit 34) · GPU 0x10de:0x2882 32.0.16.1088 · 3 GPUs");
    expect(goneNote({ type: "Utility", reason: "crashed", exitCode: GPU_CONTEXT_LOST_EXIT }, "GPU 0x10de:0x2882"))
      .toBe("Utility process: crashed (exit 34)");
  });
});

describe("GpuContextLossGate", () => {
  it("reports non-34 and non-GPU exits right away, and GPU context loss only when it repeats", () => {
    let at = 10_000;
    const gate = new GpuContextLossGate(() => at);
    expect(gate.shouldReportGone({ type: "GPU", exitCode: 139 })).toBe(true);
    expect(gate.shouldReportGone({ type: "Utility", exitCode: GPU_CONTEXT_LOST_EXIT })).toBe(true);
    expect(gate.shouldReportGone({ type: "GPU", exitCode: GPU_CONTEXT_LOST_EXIT })).toBe(false);
    at += 30_000;
    expect(gate.shouldReportGone({ type: "GPU", exitCode: GPU_CONTEXT_LOST_EXIT })).toBe(true);
    at += GPU_CONTEXT_LOST_WINDOW_MS + 1;
    expect(gate.shouldReportGone({ type: "GPU", exitCode: GPU_CONTEXT_LOST_EXIT })).toBe(false);
  });

  it("recognises an immediately following stack-less hang as the GPU context loss, never a JS hang", () => {
    let at = 10_000;
    const gate = new GpuContextLossGate(() => at);
    expect(gate.isContextLossHang(null)).toBe(false);
    gate.shouldReportGone({ type: "GPU", exitCode: GPU_CONTEXT_LOST_EXIT });
    at += 1_000;
    expect(gate.isContextLossHang(null)).toBe(true);
    expect(gate.isContextLossHang("spin (main.cjs:1:9)")).toBe(false);
    at += GPU_CONTEXT_LOST_HANG_GRACE_MS;
    expect(gate.isContextLossHang(null)).toBe(false);
  });

  afterEach(() => vi.useRealTimers());

  it("gates a stack-less hang even when the worker message lands before child-process-gone", () => {
    vi.useFakeTimers();
    const sent: string[] = [];
    const gate = new GpuContextLossGate(() => Date.now());

    // JS-stack hangs are reported immediately, never delayed.
    gate.reportHang("spin (main.cjs:1:9)", () => sent.push("js"));
    expect(sent).toEqual(["js"]);

    // Stack-less hang arrives first, followed 200 ms later by GPU exit 34: suppressed.
    gate.reportHang(null, () => sent.push("raced"));
    vi.advanceTimersByTime(200);
    expect(gate.shouldReportGone({ type: "GPU", exitCode: GPU_CONTEXT_LOST_EXIT })).toBe(false);
    vi.advanceTimersByTime(GPU_CONTEXT_LOST_HANG_DELAY_MS);
    expect(sent).toEqual(["js"]);

    // Outside the grace window, a genuine stack-less hang with no GPU exit is reported after the delay.
    vi.advanceTimersByTime(GPU_CONTEXT_LOST_HANG_GRACE_MS + 1);
    gate.reportHang(null, () => sent.push("real-native"));
    expect(sent).toEqual(["js"]);
    vi.advanceTimersByTime(GPU_CONTEXT_LOST_HANG_DELAY_MS);
    expect(sent).toEqual(["js", "real-native"]);

    // A native stall settled at quit is flushed immediately rather than dropped.
    gate.reportHang(null, () => sent.push("at-quit"));
    expect(sent).toEqual(["js", "real-native"]);
    gate.flushPendingHangs();
    expect(sent).toEqual(["js", "real-native", "at-quit"]);
    vi.advanceTimersByTime(GPU_CONTEXT_LOST_HANG_DELAY_MS);
    expect(sent).toEqual(["js", "real-native", "at-quit"]);
  });
});
