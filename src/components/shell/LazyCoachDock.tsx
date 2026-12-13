"use client";
// Keep the launcher light. Coach owns the thread once opened, including while the panel is closed.
import Image from "next/image";
import { usePathname } from "next/navigation";
import { lazy, Suspense, useEffect, useState } from "react";
import { askSideCoach, onSideCoachNeeded, usePageCoachState } from "@/components/coach/pageCoach";
import { ErrorBoundary } from "@/components/ui";
import { t } from "@/lib/i18n";

const Panel = lazy(() => import("@/components/coach/CoachDock").then(({ CoachDock }) => ({ default: CoachDock })));

function Launcher() {
  const path = usePathname(), page = usePageCoachState();
  if (["/coach", "/welcome", "/setup", "/studio"].some((p) => path.startsWith(p))) return null;
  const n = page?.findings?.length ?? 0;
  const label = n === 1 ? t("Ask Coach about this page · 1 thing to look at") : n ? t("Ask Coach about this page · {n} things to look at", { n }) : t("Ask Coach about this page");
  return <div className="cd-morph">
    <button type="button" className="cd-head" aria-expanded={false} aria-label={label} onClick={() => askSideCoach("", false)}>
      <Image className="cd-bob" src="/img/coach-head.webp" alt="" width={46} height={46} />
    </button>
    {n > 0 ? <span aria-hidden="true" className="cd-badge">{n}</span> : null}
  </div>;
}

export function LazyCoachDock() {
  const path = usePathname();
  const [loaded, load] = useState(() => {
    try { return localStorage.getItem("coach.dock.open") === "1"; } catch { return false; }
  });
  useEffect(() => loaded ? undefined : onSideCoachNeeded(() => load(true)), [loaded]);
  return loaded
    ? <ErrorBoundary resetKey={path} fallback={() => <Launcher />}><Suspense fallback={<Launcher />}><Panel /></Suspense></ErrorBoundary>
    : <Launcher />;
}
