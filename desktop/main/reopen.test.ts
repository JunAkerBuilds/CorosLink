import { describe, expect, it } from "vitest";
import { opensWindowOnActivate } from "./reopen";

describe("opensWindowOnActivate", () => {
  it("leaves a Dock click alone while the app is still starting", () => {
    expect(opensWindowOnActivate(false, 0)).toBe(false);
  });
  it("opens a window once started, when none is open", () => {
    expect(opensWindowOnActivate(true, 0)).toBe(true);
  });
  it("opens no second window", () => {
    expect(opensWindowOnActivate(true, 1)).toBe(false);
  });
});
