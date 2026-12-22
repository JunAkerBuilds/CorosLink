// When to say that Local mode has paused the COROS import, and the way back to Connected mode.
import type { WatchStatus } from "./watchLink";

/**
 * Local mode takes activities from the watch alone. That is only worth a word when the watch can't be reached and
 * the athlete is signed in to COROS, so Connected mode would bring the activities in.
 */
export const importPaused = (status: Pick<WatchStatus, "localMode" | "paired" | "connected" | "busy" | "problem"> | null, signedIn: boolean): boolean =>
  !!status && signedIn && status.localMode && !!status.paired && !status.connected && !status.busy && !!status.problem;

export interface SwitchSteps {
  /** Asks in a native dialog, and answers with the mode the app is in after it. */
  connect: () => Promise<{ dataMode: string }>;
  runImport: () => Promise<{ state: string; problem?: string }>;
  /** Brings what the import wrote to the screens. */
  sync: () => Promise<unknown>;
}

/** Connected mode, then the import at once. Null when the athlete kept Local mode; otherwise how the import went. */
export async function switchToConnected(steps: SwitchSteps): Promise<{ state: string; problem?: string } | null> {
  if ((await steps.connect()).dataMode !== "connected") return null;
  const status = await steps.runImport();
  await steps.sync().catch(() => undefined);
  return status;
}
