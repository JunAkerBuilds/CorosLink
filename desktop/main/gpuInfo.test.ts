import { describe, expect, it } from "vitest";
import { goneNote, gpuSummary } from "./gpuInfo";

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
});
