"use client";
import { useEffect, useId, useState, type ReactNode } from "react";
import { t } from "@/lib/i18n";
import "./dialog.css";

/**
 * A modal dialog on the browser's own <dialog>: focus stays inside it, Escape closes it, and focus goes back
 * to the control that opened it. `children` get a `close` to call from their own buttons. `mayClose`, when given,
 * is asked before Escape, the backdrop or × close it (false keeps it open: unsaved changes, say); `close` doesn't ask.
 * `className` is for a dialog that lays itself out (a table with a fixed header).
 */
export function Dialog({ title, onClose, children, mayClose, wide, className }: {
  title: string; onClose: () => void; children: (close: () => void) => ReactNode; mayClose?: () => boolean; wide?: boolean; className?: string;
}) {
  const [el, setEl] = useState<HTMLDialogElement | null>(null);
  const titleId = useId();
  useEffect(() => {
    if (!el || el.open) return;
    el.showModal();
    el.querySelector<HTMLElement>("[data-autofocus]")?.focus();
  }, [el]);
  // Closing through the element fires its close event, which is what tells the page; that way Escape,
  // the backdrop and the buttons all take one path and the browser hands focus back.
  const close = () => {
    if (el?.open) el.close(); else onClose();
  };
  const ask = () => { if (!mayClose || mayClose()) close(); };
  return (
    <dialog
      ref={setEl}
      className={`${wide ? "dlg dlg-wide" : "dlg"}${className ? ` ${className}` : ""}`}
      aria-labelledby={titleId}
      onClose={onClose}
      // With `mayClose`, Escape is asked here: the browser lets a page keep a dialog open on `cancel` only once between
      // two clicks or keys typed, so a second Escape closed it without asking.
      onKeyDown={(e) => { if (mayClose && e.key === "Escape" && !e.nativeEvent.isComposing) { e.preventDefault(); ask(); } }}
      onCancel={(e) => { if (mayClose && !mayClose()) e.preventDefault(); }}
      onClick={(e) => { if (e.target === e.currentTarget) ask(); }}
    >
      <div className="dlg-head">
        <h2 id={titleId}>{title}</h2>
        <button type="button" className="dlg-x" aria-label={t("Close")} onClick={ask}>×</button>
      </div>
      <div className="dlg-body">{children(close)}</div>
    </dialog>
  );
}
