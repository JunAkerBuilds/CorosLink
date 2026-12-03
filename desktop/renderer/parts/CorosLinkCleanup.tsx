// "CorosLink is still on this Mac": asked once the app is up, when CorosLink's data, app or update files are found
// (main/coroslink/cleanup.ts). Clean up sends them to the Trash; Keep it isn't asked again; Esc asks next launch.
// When its data was never brought over, Bring it over first opens the move, which cleans up after itself.
// Loaded only when it shows (App.tsx); the look is the update prompt's (updates.css).
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { BrandMark } from "@/components/shell/BrandMark";
import { Button } from "@/components/ui";
import { t } from "@/lib/i18n";
import { COMPUTER, computerWord } from "../computer";
import { navigate } from "../router";
import { cleanUpCorosLink, keepCorosLink, type CleanupOffer } from "../welcome";
import "./updates.css";

export default function CorosLinkCleanup({ offer, onClose }: { offer: CleanupOffer; onClose: () => void }) {
  const moved = offer.moved;
  const [busy, setBusy] = useState(false);
  const [line, setLine] = useState<string | null>(null);
  const primary = useRef<HTMLButtonElement>(null);
  const bin = COMPUTER === "PC" ? t("Recycle Bin") : t("Trash");

  useEffect(() => { primary.current?.focus(); }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); onClose(); } };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [onClose]);

  const clean = async () => {
    setBusy(true);
    const result = await cleanUpCorosLink();
    setBusy(false);
    if (!result) setLine(t("That didn't work. Try again."));
    else if (result.blocked === "running") setLine(t("Quit CorosLink first, then try again."));
    else if (result.failed.length) setLine(t("Some of it couldn't be cleaned up. It's still there."));
    else onClose();
  };
  const keep = () => { void keepCorosLink(); onClose(); };

  const parts = [
    offer.data ? t("Its data") : null,
    offer.app ? t("The CorosLink app") : null,
    offer.cache ? t("Its downloaded updates") : null,
  ].filter((p): p is string => !!p);

  return createPortal(
    <div className="upd-scrim" onPointerDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <section className="upd-prompt" role="dialog" aria-modal="true" aria-labelledby="ccl-title" aria-describedby="ccl-what">
        <header>
          <span className="upd-badge" aria-hidden="true"><BrandMark /></span>
          <div>
            <p className="upd-eyebrow">{t("Clean up")}</p>
            <h2 id="ccl-title">{t("CorosLink is still on this {computer}", { computer: computerWord() })}</h2>
            <p id="ccl-what">{moved || !offer.data ? t("C-LINK has taken its place. Clean it up?") : t("Its data hasn't been brought over yet.")}</p>
          </div>
        </header>
        <ul className="ccl-parts">{parts.map((p) => <li key={p}>{p}</li>)}</ul>
        <footer>
          <p role="status">{line ?? t("They go to the {bin}, so you can put them back.", { bin })}</p>
          <div className="upd-actions">
            <Button disabled={busy} onClick={keep}>{t("Keep it")}</Button>
            {!moved && offer.data ? (<>
              <Button disabled={busy} onClick={() => void clean()}>{t("Clean up")}</Button>
              <Button ref={primary} variant="primary" disabled={busy} onClick={() => { onClose(); navigate("/welcome/move"); }}>{t("Bring it over first")}</Button>
            </>) : (
              <Button ref={primary} variant="primary" disabled={busy} onClick={() => void clean()}>{t("Clean up")}</Button>
            )}
          </div>
        </footer>
      </section>
    </div>,
    document.body,
  );
}
