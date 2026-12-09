// The working folder an engine with a shell gets (Codex, Claude Code): a fresh temporary one per message. Pictures
// are written into it for shell work, and import_file takes an image the engine made there, and nothing outside it.
import { readFile, realpath, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import type { ToolDef } from "@/lib/coach/tools";
import { pngSize, sniffImage, type AssetStore } from "../automation/assets";
import type { ToolResult } from "./tools";
import { t } from "@/lib/i18n";

export const MAX_IMAGE_BYTES = 16 * 1024 * 1024;

export const IMPORT_FILE: ToolDef = { name: "import_file", description: "Take a PNG, JPEG or WebP you made in your working folder (a path in it) for use in commands. Returns its {assetId} and size.", input_schema: { type: "object", properties: { path: { type: "string" } }, required: ["path"] } };

export const failed = (error: unknown) => JSON.stringify({ error: { code: "FAILED", message: error instanceof Error ? error.message : String(error) } });

/** Writes numbered files into `folder` (its real path), readable by this user only. */
export function folderSaver(folder: string): (name: string, bytes: Buffer) => Promise<string> {
  let files = 0;
  return async (name, bytes) => {
    const file = path.join(folder, `${++files}-${name.replace(/[^\w.-]/g, "_")}`);
    await writeFile(file, bytes, { mode: 0o600 });
    return file;
  };
}

/** import_file: an image inside `folder` (its real path) goes into the asset store. Links out of the folder are refused. */
export async function importFile(folder: string, assets: AssetStore, input: unknown): Promise<ToolResult> {
  const raw = typeof (input as { path?: unknown })?.path === "string" ? (input as { path: string }).path : "";
  const file = await realpath(path.resolve(folder, raw)).catch(() => "");
  if (!file || path.relative(folder, file).startsWith("..") || path.isAbsolute(path.relative(folder, file))) {
    return { text: failed(new Error("Give a file in your working folder.")), isError: true };
  }
  const info = await stat(file);
  if (!info.isFile() || info.size > MAX_IMAGE_BYTES) return { text: failed(new Error("That isn't an image file up to 16 MB.")), isError: true };
  const bytes = await readFile(file);
  if (!sniffImage(bytes)) return { text: failed(new Error("Only PNG, JPEG and WebP images are taken.")), isError: true };
  const assetId = await assets.put(bytes);
  return { text: JSON.stringify({ assetId, ...(pngSize(bytes) ?? {}) }), pictures: [{ assetId, why: t("Imported image") }] };
}
