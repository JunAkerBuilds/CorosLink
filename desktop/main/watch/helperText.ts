// clink-ble answers in English (native/ble/src/worker.rs). The refusals an athlete meets while connecting are said
// here in their language; the rest pass as they are.
import type { WatchDriver } from "./helper";
import { t } from "@/lib/i18n";

/** clink-ble names the system in its pairing hints ("any macOS pairing prompt"): one line serves all three. */
const plain = (message: string) => message.replace(/\b(?:any|the) (?:macOS|Windows) pairing prompt\b/, "any pairing prompt");

function known(message: string): string | null {
  switch (plain(message)) {
    case "The watch did not connect. Open System → Pair Phone on the watch, keep it nearby, and confirm any pairing prompt.":
      return t("The watch did not connect. Open System → Pair Phone on the watch, keep it nearby, and confirm any pairing prompt.");
    case "The watch could not connect. Keep it awake in Pair Phone mode and confirm any pairing prompt.":
      return t("The watch could not connect. Keep it awake in Pair Phone mode and confirm any pairing prompt.");
    case "Bluetooth notifications could not be enabled. Keep the watch in Pair Phone mode and confirm any pairing prompt.":
      return t("Bluetooth notifications could not be enabled. Keep the watch in Pair Phone mode and confirm any pairing prompt.");
    case "Pairing with the watch failed. Check that Bluetooth is on, the watch is awake, and any pairing prompt is confirmed. BlueZ and a pairing agent must be running.":
      return t("Pairing with the watch failed. Check that Bluetooth is on, the watch is awake, and any pairing prompt is confirmed. BlueZ and a pairing agent must be running.");
    case "Pairing with the watch failed. Confirm any pairing prompt. If pairing keeps failing, remove the watch under Settings → Bluetooth & devices and try again.":
      return t("Pairing with the watch failed. Confirm any pairing prompt. If pairing keeps failing, remove the watch under Settings → Bluetooth & devices and try again.");
    case "The watch disconnected. Keep it nearby and reconnect.":
      return t("The watch disconnected. Keep it nearby and reconnect.");
    default:
      return null;
  }
}

/** A helper line in the athlete's language when it is one of the connecting refusals; in English, as the helper said it. */
export function helperSays(message: string): string {
  const said = known(message);
  return said === null || said === plain(message) ? message : said;
}

/** `driver`, with its connecting refusals in the athlete's language. The error stays the one thrown. */
export function inTheirLanguage(driver: WatchDriver): WatchDriver {
  return {
    get running() { return driver.running; },
    stop: () => driver.stop(),
    call: async <T,>(cmd: string, fields?: Record<string, unknown>) => {
      try { return await driver.call<T>(cmd, fields); } catch (error) {
        if (error instanceof Error) error.message = helperSays(error.message);
        throw error;
      }
    },
  };
}
