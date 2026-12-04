"use client";
// A column's edge you drag to make it wider or narrower (Coach's conversation list and side panel), the way Studio's
// inspector does. The width is kept in this browser; arrow keys move it, a double-click puts the usual width back.
import { useRef, useState } from "react";
import { t } from "@/lib/i18n";

export interface PanelWidth { key: string; min: number; max: number; start: number }

const clamp = (w: number, p: PanelWidth) => Math.round(Math.max(p.min, Math.min(p.max, w)));

/** The column's width, as kept in this browser (the usual one when nothing is kept or storage is off). */
export function usePanelWidth(p: PanelWidth): [number, (w: number, keep?: boolean) => void] {
  const [width, setWidth] = useState(() => {
    try { const v = Number(localStorage.getItem(p.key)); return v ? clamp(v, p) : p.start; } catch { return p.start; }
  });
  const set = (w: number, keep = false) => {
    const next = clamp(w, p);
    setWidth(next);
    if (keep) { try { localStorage.setItem(p.key, String(next)); } catch { /* not kept */ } }
  };
  return [width, set];
}

/**
 * The handle. `grows`: which way dragging makes the column wider ("right" for a column on the left of it,
 * "left" for one on the right).
 */
export function PanelResize({ label, panel, width, set, grows }: {
  label: string; panel: PanelWidth; width: number; set: (w: number, keep?: boolean) => void; grows: "left" | "right";
}) {
  const drag = useRef<{ x: number; w: number } | null>(null);
  const sign = grows === "right" ? 1 : -1;
  return (
    <div className="co-resize" role="separator" aria-orientation="vertical" aria-label={label}
      aria-valuemin={panel.min} aria-valuemax={panel.max} aria-valuenow={width} tabIndex={0}
      title={t("Drag to resize. Double-click for the usual width.")}
      onPointerDown={(e) => { e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); drag.current = { x: e.clientX, w: width }; }}
      onPointerMove={(e) => { const d = drag.current; if (d) set(d.w + sign * (e.clientX - d.x)); }}
      onPointerUp={(e) => {
        const d = drag.current;
        if (!d) return;
        drag.current = null;
        set(d.w + sign * (e.clientX - d.x), true);
        e.currentTarget.releasePointerCapture(e.pointerId);
      }}
      onPointerCancel={() => { drag.current = null; }}
      onDoubleClick={() => set(panel.start, true)}
      onKeyDown={(e) => {
        const step = e.shiftKey ? 40 : 10;
        const move = e.key === "ArrowRight" ? step : e.key === "ArrowLeft" ? -step : 0;
        if (!move) return;
        e.preventDefault();
        set(width + sign * move, true);
      }} />
  );
}
