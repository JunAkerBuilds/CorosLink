// The COROS import's endpoint (main: activities/corosImport.ts), as the page asks it.
import { t } from "@/lib/i18n";

export interface ImportStatus { state: "idle" | "running" | "localMode" | "signedOut" | "failed"; lastRun?: string; added: number; problem?: string }

const ENDPOINT = "/api/desktop/coros-import";

export async function askImport(init?: RequestInit): Promise<ImportStatus> {
  const headers = new Headers(init?.headers);
  if (init?.method && init.method.toUpperCase() !== "GET") headers.set("X-Clink-Hub", "1");
  const answer = await fetch(ENDPOINT, { cache: "no-store", ...init, headers });
  if (!answer.ok) throw new Error(t("That didn't work."));
  return (await answer.json()) as ImportStatus;
}
