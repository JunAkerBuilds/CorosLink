// "COROS added new tools": what came on for Coach by itself and who sees it, or that they are off. On the server in
// Coach settings → Tools, and over Coach's message box until it is read.
import { useEffect, useState, type ReactNode } from "react";
import { Button, LinkButton } from "@/components/ui";
import { readMcp, seenMcpNews, type McpServerView, type McpStatus } from "../mcp";
import { t } from "@/lib/i18n";

export function McpNews({ news, children }: { news: NonNullable<McpServerView["news"]>; children: ReactNode }) {
  const words = news.on.length
    ? [
      t("COROS added new tools ({n}). Now on for Coach, only to read: {tools}.", { n: news.added.length, tools: news.on.join(", ") }),
      news.on.includes("queryRoutes") ? t("Coach's AI provider can now see what they return, including your saved routes and where they are.") : t("Coach's AI provider can now see what they return."),
    ].join(" ")
    : t("COROS added new tools ({n}). They are off until you turn them on.", { n: news.added.length });
  return <div className="notice" role="status" style={{ textAlign: "left" }}><span style={{ flex: "1 1 260px", minWidth: 0, overflowWrap: "anywhere" }}>{words}</span>{children}</div>;
}

/** The same over Coach's message box, for the first server with news. */
export function CoachToolNews({ busy }: { busy: boolean }) {
  const [status, setStatus] = useState<McpStatus | null>(null);
  // Read again after each answer: asking Coach is what connects to COROS and finds its new tools.
  useEffect(() => {
    if (busy) return;
    let on = true;
    readMcp().then((s) => { if (on) setStatus(s); }, () => {});
    return () => { on = false; };
  }, [busy]);
  const server = status?.servers.find((s) => s.enabled && s.news);
  if (!server?.news) return null;
  return (
    <McpNews news={server.news}>
      <LinkButton href="/coach/settings?section=mcp">{t("Show tools")}</LinkButton>
      <Button onClick={() => { seenMcpNews(server.id).then(setStatus, () => {}); }}>{t("Got it")}</Button>
    </McpNews>
  );
}
