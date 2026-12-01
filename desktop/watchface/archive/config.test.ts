import { describe, expect, it } from "vitest";
import { MAX_ANIMATION_DELAY, MAX_ANIMATION_FRAMES } from "../engine/watchfaceAnimationLimits";
import { validateConfigOverrides } from "./config";

describe("validateConfigOverrides", () => {
  it("accepts the longest animation delay list (Send to COROS with Animation on)", () => {
    const delays = Array.from({ length: MAX_ANIMATION_FRAMES }, () => MAX_ANIMATION_DELAY).join(",");
    const values = { cl_animation_pos: "{0,0}", cl_animation_dir: "cl_animation_44", cl_animation_delays_ms: delays };
    const validated = validateConfigOverrides([{ path: "watchface_466x466/config.txt", values }]);
    expect(validated.get("watchface_466x466/config.txt")?.cl_animation_delays_ms).toBe(delays);
  });

  it("still refuses values that would break the config line", () => {
    expect(() => validateConfigOverrides([{ path: "watchface_466x466/config.txt", values: { time_pos: "1\n[x]=2" } }]))
      .toThrow("not valid config syntax");
  });
});
