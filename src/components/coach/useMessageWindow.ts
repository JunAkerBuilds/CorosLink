"use client";
import { useState } from "react";
import { MAX_HISTORY } from "@/lib/coach/limits";

/** Keep long threads out of the initial render. Expand towards older messages without losing the
 * current anchor or hiding the last answered question at the edge of the window. */
export function useMessageWindow(id: string, length: number) {
  const [expanded, setExpanded] = useState<{ id: string; count: number } | null>(null);
  const count = expanded?.id === id ? expanded.count : MAX_HISTORY;
  const start = Math.max(0, length - count);
  const earlier = () => setExpanded({ id, count: count + MAX_HISTORY });
  return { start, earlier };
}
