// "COROS import is paused in Local mode", with the way back to Connected mode: on Watch and on Connections, while the
// watch can't be reached.
import { useState } from "react";
import { Button } from "@/components/ui";
import { useHubSession } from "@/data/hub";
import { syncNow } from "@/data/sync";
import { t } from "@/lib/i18n";
import { importPaused, switchToConnected } from "../importPaused";
import { setDataMode } from "../settings";
import { readWatchLink, useWatchLink } from "../watchLink";
import { askImport } from "./corosImportStatus";
import "./corosImport.css";

export function ImportPaused({ onSwitched }: { onSwitched?: () => void }) {
  const status = useWatchLink();
  const signedIn = useHubSession()?.state === "signedIn";
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  if (!busy && !problem && !importPaused(status, signedIn)) return null;

  const change = () => {
    setBusy(true); setProblem(null);
    switchToConnected({ connect: () => setDataMode("connected"), runImport: () => askImport({ method: "POST" }), sync: syncNow })
      .then((done) => {
        if (!done) return;
        if (done.problem) setProblem(done.problem);
        void readWatchLink().catch(() => undefined);
        onSwitched?.();
      })
      .catch((e: unknown) => setProblem(e instanceof Error ? e.message : t("That didn't work.")))
      .finally(() => setBusy(false));
  };
  return (
    <div className="ci-paused" role="status">
      <span>{problem ?? t("COROS import is paused in Local mode.")}</span>
      <Button onClick={change} disabled={busy}>{t("Switch to Connected")}</Button>
    </div>
  );
}
