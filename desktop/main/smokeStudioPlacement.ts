// `CLINK_SMOKE_STUDIO_PLACEMENT=1` (with CLINK_SMOKE): every layer sits in the exported face where Studio's preview
// shows it, still does after every layer moves, and the picture a drag carries starts where the layer is
// (desktop/renderer/studioPlacement.ts). Runs on COROS's SIMPLE template for PACE Pro;
// `CLINK_SMOKE_STUDIO_PLACEMENT=<project id or project ZIP path>,…` runs on those faces instead. Writes
// `placement-<face>.json` and a line per layer that's off to the log.
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { BrowserWindow } from "electron";

interface Row { stage: string; id: string; label: string; ok: boolean; off: number; want: unknown; got: unknown }
interface Report { watch: string; scale: number; rows: Row[]; onlyPreview: string[]; onlyExported: string[]; exportImage?: string; previewImage?: string; preparedId?: string; error?: string }

export async function smokeStudioPlacement(window: BrowserWindow, origin: string, folder: string, log: string[]): Promise<void> {
  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  const run = (code: string) => window.webContents.executeJavaScript(code).catch((e: unknown) => `failed: ${String(e)}`);
  const say = (line: string) => log.push(`--- studio placement: ${line}`);
  const api = (body: object) => run(`fetch("/api/desktop/studio/projects", { method: "POST", headers: { "Content-Type": "application/json", "X-Clink-Hub": "1" }, body: ${JSON.stringify(JSON.stringify(body))} }).then((r) => r.json()).then((b) => b.project?.projectId ?? JSON.stringify(b))`);

  await window.loadURL(`${origin}/studio`);
  await wait(1500);
  const asked = process.env.CLINK_SMOKE_STUDIO_PLACEMENT ?? "1";
  const faces: Array<{ name: string; id: string }> = [];
  if (asked !== "1") for (const item of asked.split(",").map((s) => s.trim()).filter(Boolean)) {
    // A project ZIP (CorosLink's or Studio's editable export) is imported first.
    if (!item.toLowerCase().endsWith(".zip")) { faces.push({ name: item.slice(0, 8), id: item }); continue; }
    const bytes = readFileSync(item).toString("base64");
    const id = String(await run(`(async () => {
      const body = Uint8Array.from(atob(${JSON.stringify(bytes)}), (c) => c.charCodeAt(0));
      const b = await fetch("/api/desktop/studio/projects/import?name=" + encodeURIComponent(${JSON.stringify(path.basename(item))}), { method: "POST", headers: { "Content-Type": "application/octet-stream", "X-Clink-Hub": "1" }, body }).then((r) => r.json());
      return b.project?.projectId ?? JSON.stringify(b);
    })()`));
    faces.push({ name: path.basename(item, ".zip").slice(-12), id });
  }
  else {
    faces.push({ name: "simple", id: String(await api({ watch: "pace-pro", templateId: "2609181", name: "Placement smoke", design: { version: 1 } })) });
  }

  for (const face of faces) {
    if (!/^[a-f0-9-]{36}$/i.test(face.id)) { say(`${face.name}: no project (${face.id})`); continue; }
    await window.loadURL(`${origin}/studio/${face.id}?check=placement`);
    let report: Report | null = null;
    for (let i = 0; i < 20 * 60 && !report; i++) {
      await wait(1000);
      if (i === 45) say(`${face.name}: at 45 s ${String(await run(`JSON.stringify({ url: location.href, layers: document.querySelectorAll(".st-layer-pick").length, log: window.clinkPlacementLog ?? null, problem: document.querySelector(".notice")?.textContent ?? null })`))}`);
      const got = await run(`window.clinkPlacement ? JSON.stringify(window.clinkPlacement) : ""`);
      if (typeof got === "string" && got.startsWith("{")) report = JSON.parse(got) as Report;
    }
    say(`${face.name}: ${String(await run(`(window.clinkPlacementLog ?? []).join(" · ")`))}`);
    if (!report) { say(`${face.name}: no result after 20 min`); continue; }
    if (report.previewImage) writeFileSync(path.join(folder, `placement-${face.name}-preview.png`), Buffer.from(report.previewImage.split(",")[1] ?? "", "base64"));
    if (report.exportImage) writeFileSync(path.join(folder, `placement-${face.name}-export.png`), Buffer.from(report.exportImage.split(",")[1] ?? "", "base64"));
    if (report.preparedId) {
      const zip = String(await run(`fetch("/api/desktop/studio/prepared/${report.preparedId}/final", { method: "POST", headers: { "Content-Type": "application/json", "X-Clink-Hub": "1" }, body: JSON.stringify({ name: "placement" }) })
        .then((r) => r.arrayBuffer()).then((b) => { let s = ""; const u = new Uint8Array(b); for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode(...u.subarray(i, i + 32768)); return btoa(s); })`));
      writeFileSync(path.join(folder, `placement-${face.name}.zip`), Buffer.from(zip, "base64"));
    }
    writeFileSync(path.join(folder, `placement-${face.name}.json`), JSON.stringify({ ...report, exportImage: undefined, previewImage: undefined }, null, 2));
    if (report.error) { say(`${face.name}: failed: ${report.error}`); continue; }
    const off = report.rows.filter((r) => !r.ok);
    say(`${face.name} on ${report.watch} (×${report.scale.toFixed(4)}): ${report.rows.length - off.length}/${report.rows.length} in place`);
    for (const r of off) say(`  OFF ${r.stage} ${r.label} [${r.id}] by ${Number.isFinite(r.off) ? r.off.toFixed(1) : "missing"} px: want ${JSON.stringify(r.want)} got ${JSON.stringify(r.got)}`);
    if (report.onlyPreview.length) say(`  preview only: ${report.onlyPreview.join(", ")}`);
    if (report.onlyExported.length) say(`  export only: ${report.onlyExported.join(", ")}`);
  }
}
