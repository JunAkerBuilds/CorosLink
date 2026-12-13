// Keep a large Coach reply or saved plan in ONE versioned item. Phone Coach reads the text,
// prompts and card titles directly. Desktop restores the full blocks before merging or editing.
import { canonical } from "./canonical";
import { deflateSync, inflateSync } from "fflate";

export const MAX_ITEM_BYTES = 256 * 1024;
const MAX_EXPANDED = 8 * 1024 * 1024;
const encoder = new TextEncoder();
export const byteLength = (text: string): number => encoder.encode(text).length;
const bag = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);

function preview(block: unknown) {
  if (!bag(block) || ["text", "note", "failed", "question"].includes(String(block.kind))) return block;
  const { kind, id, eyebrow, title, draft } = block;
  return { kind, id, eyebrow, title: title ?? (bag(draft) ? draft.name : undefined) };
}

/** Only the large, replace-as-a-unit array is packed. Other fields retain normal sync semantics. */
export function wireBody(collection: string, body: unknown, bytes: number): unknown {
  if (bytes <= MAX_ITEM_BYTES || !bag(body) || bytes > MAX_EXPANDED) return body;
  const message = collection === "coach.message" && bag(body.message) && body.message.from === "coach" ? body.message : null;
  const array = message ? message.blocks : collection === "training.plan" ? body.entries : null;
  if (!Array.isArray(array) || !array.length) return body;
  const raw = encoder.encode(JSON.stringify(array));
  const compressed = deflateSync(raw, { level: 1 });
  let binary = "";
  for (let i = 0; i < compressed.length; i += 8192) binary += String.fromCharCode(...compressed.subarray(i, i + 8192));
  const packed = { deflateV1: btoa(binary), bytes: raw.length };
  return message ? { ...body, message: { ...message, blocks: array.map(preview), packedBlocks: packed } }
    : { ...body, entries: packed };
}

export function readBody(collection: string, body: unknown): unknown {
  if (!bag(body)) return body;
  const message = collection === "coach.message" && bag(body.message) ? body.message : null;
  const packed = message ? message.packedBlocks : collection === "training.plan" ? body.entries : null;
  if (!bag(packed) || typeof packed.deflateV1 !== "string") return body;
  const length = packed.bytes;
  if (typeof length !== "number" || !Number.isInteger(length) || length < 2 || length > MAX_EXPANDED || packed.deflateV1.length > MAX_ITEM_BYTES) {
    throw new Error("Invalid packed item size");
  }
  const data = Uint8Array.from(atob(packed.deflateV1), (c) => c.charCodeAt(0));
  const decoded = inflateSync(data, { out: new Uint8Array(length + 1) });
  if (decoded.length !== length) throw new Error("Incomplete packed item");
  const array: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(decoded));
  if (!Array.isArray(array)) throw new Error("Invalid packed item");
  if (!message) return { ...body, entries: array };
  if (canonical(array.map(preview)) !== canonical(message.blocks)) throw new Error("Inconsistent card preview");
  const { packedBlocks: _packed, ...plain } = message;
  void _packed;
  return { ...body, message: { ...plain, blocks: array } };
}

// Older clients can echo a preview without its opaque extension. Keep the full card when the
// message ID and previews still match. An actual replacement has its own identity or changed blocks.
export function keepPackedBlocks(held: unknown, incoming: unknown): unknown {
  if (!bag(held) || !bag(incoming) || !bag(held.message) || !bag(incoming.message)) return incoming;
  const before = held.message, after = incoming.message;
  if (!bag(before.packedBlocks) || after.packedBlocks || before.id !== after.id || after.from !== "coach"
    || canonical(before.blocks) !== canonical(after.blocks)) return incoming;
  return { ...incoming, message: { ...after, packedBlocks: before.packedBlocks } };
}
