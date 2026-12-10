"use client";
import { Suspense } from "react";
import { CompareScreen } from "@/components/activities/compare/CompareScreen";

export default function ComparePage() {
  // The activities to compare are in the address, which is only known in the browser.
  return (
    <Suspense fallback={<main className="page"><div className="skeleton" style={{ minHeight: 560 }} /></main>}>
      <CompareScreen />
    </Suspense>
  );
}
