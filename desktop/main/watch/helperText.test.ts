import { afterEach, describe, expect, it } from "vitest";
import { setLanguageWords } from "@/lib/i18n";
import { HelperProblem, type WatchDriver } from "./helper";
import { helperSays, inTheirLanguage } from "./helperText";

const windows = "The watch did not connect. Open System → Pair Phone on the watch, keep it nearby, and confirm any Windows pairing prompt.";
const key = "The watch did not connect. Open System → Pair Phone on the watch, keep it nearby, and confirm any pairing prompt.";

describe("clink-ble's connecting refusals (CorosLink #192)", () => {
  afterEach(() => setLanguageWords("en", {}));

  it("stay as the helper said them in English", () => {
    expect(helperSays(windows)).toBe(windows);
    expect(helperSays("The watch refused the read (code 3).")).toBe("The watch refused the read (code 3).");
  });

  it("are said in the athlete's language, whichever system the helper named", () => {
    setLanguageWords("de", { [key]: "Die Uhr hat sich nicht verbunden." });
    expect(helperSays(windows)).toBe("Die Uhr hat sich nicht verbunden.");
    expect(helperSays(windows.replace("Windows", "macOS"))).toBe("Die Uhr hat sich nicht verbunden.");
    expect(helperSays(key)).toBe("Die Uhr hat sich nicht verbunden.");
    // A line with no translation passes as it is.
    expect(helperSays("The watch disconnected. Keep it nearby and reconnect.")).toBe("The watch disconnected. Keep it nearby and reconnect.");
  });

  it("keep the error that was thrown", async () => {
    setLanguageWords("de", { [key]: "Die Uhr hat sich nicht verbunden." });
    const thrown = new HelperProblem(windows);
    const driver: WatchDriver = { running: true, stop: () => {}, call: async () => { throw thrown; } };
    const error = await inTheirLanguage(driver).call("connect").catch((e: unknown) => e);
    expect(error).toBe(thrown);
    expect((error as Error).message).toBe("Die Uhr hat sich nicht verbunden.");
  });
});
