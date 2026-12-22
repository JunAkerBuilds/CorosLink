// On Connections, under the COROS sign-in: activities from the COROS account come to this computer (main:
// activities/corosImport.ts), when they were last asked for, and asking now.
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui";
import { syncNow } from "@/data/sync";
import { t } from "@/lib/i18n";
import "./corosImport.css";

interface Status { state: "idle" | "running" | "localMode" | "signedOut" | "failed"; lastRun?: string; added: number; problem?: string }

const ENDPOINT = "/api/desktop/coros-import";

async function ask(init?: RequestInit): Promise<Status> {
  const headers = new Headers(init?.headers);
  if (init?.method && init.method.toUpperCase() !== "GET") headers.set("X-Clink-Hub", "1");
  const answer = await fetch(ENDPOINT, { cache: "no-store", ...init, headers });
  if (!answer.ok) throw new Error(t("That didn't work."));
  return (await answer.json()) as Status;
}

function checked(status: Status): string {
  if (status.state === "running") return t("Checking COROS…");
  if (status.state === "localMode") return t("From the watch, in Local mode");
  if (!status.lastRun) return t("Not checked yet");
  const minutes = Math.round((Date.now() - Date.parse(status.lastRun)) / 60_000);
  const when = minutes < 1 ? t("just now") : minutes < 60 ? t("{n} min ago", { n: minutes }) : t("{n} h ago", { n: Math.round(minutes / 60) });
  return status.added ? t("Checked {when}, {n} new", { when, n: status.added }) : t("Checked {when}", { when });
}

export function CorosImportRow() {
  const [status, setStatus] = useState<Status | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const read = useCallback(() => ask().then(setStatus, () => undefined), []);
  useEffect(() => {
    void read();
    const timer = setInterval(() => void read(), 30_000);
    return () => clearInterval(timer);
  }, [read]);

  const run = () => {
    setProblem(null);
    setStatus((s) => (s ? { ...s, state: "running" } : s));
    ask({ method: "POST" }).then((done) => {
      setStatus(done);
      if (done.added) void syncNow().catch(() => undefined);
    }, (e: unknown) => { setProblem(e instanceof Error ? e.message : String(e)); void read(); });
  };

  if (!status) return null;
  const shown = problem ?? (status.state === "failed" || status.state === "signedOut" ? status.problem ?? null : null);
  return (
    <>
      <dl className="cn-rows">
        <div className="cn-row-switch">
          <dt>{t("Activities")}</dt>
          <dd>
            {checked(status)}
            {status.state === "localMode" ? null : (
              <Button variant="plain" onClick={run} disabled={status.state === "running"} className="ci-sync">{t("Sync now")}</Button>
            )}
          </dd>
        </div>
      </dl>
      {shown ? <p role="alert" className="cn-problem">{shown}</p> : null}
    </>
  );
}
