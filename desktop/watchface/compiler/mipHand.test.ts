// Analog hands on memory-in-pixel watches. Older MIP firmware (VERTIX 2/2S, APEX 2/2 Pro, PACE 3, PACE 2, APEX Pro,
// VERTIX) draws a hand between the quarter hours from pre-rotated copies stored after the base image; without them a
// Studio face showed its hands only at exactly 12, 3, 6 and 9 o'clock on a VERTIX 2S (fine on PACE Pro and NOMAD,
// which rotate the base image themselves). Must not regress:
// - every MIP hand carries 14 copies (6°…84° clockwise) and the {0, 0, end, 0} record after them;
// - a copy is centred on the pivot exactly where the base image is, and no copy stores more than 308 rows (the
//   blitter skips those; COROS's own compiler overshoots on hands taller than the screen);
// - AMOLED hands stay plain one-frame blocks, and the layout reader steps over the copies.
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { compileWatchface } from "./compiler";
import { encodeMipHandBlock, MIP_HAND_MAX_ROWS, mipBlockOverflows } from "./bitmap";
import { encodePng, type RgbaImage } from "./png";
import { findCorosBitmapBlocks } from "../corosBinLayout";
import { getWatchfaceTarget, watchfaceBinTarget } from "../watchfaceTargets";

const image = (width: number, height: number, pixel: (x: number, y: number) => [number, number, number, number]): RgbaImage => {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data.set(pixel(x, y), (y * width + x) * 4);
  return { width, height, data };
};
/** A white baton from the top edge down to the centre, the rest transparent: a hand pointing at 12. */
const baton = (width: number, height: number) => image(width, height, (x, y) =>
  y < height / 2 && Math.abs(x + 0.5 - width / 2) < 3 ? [255, 255, 255, 255] : [0, 0, 0, 0]);

function rle(bytes: Buffer, count: number): Uint8Array {
  const out = new Uint8Array(count);
  let at = 0;
  for (let i = 0; at < count; i++) {
    const control = bytes[i]!;
    if (control >= 0xc0) { out.fill(bytes[++i]!, at, at + (control & 0x3f)); at += control & 0x3f; } else out[at++] = control;
  }
  return out;
}

/** What the firmware's blitter reads (B19S 0x100954f0): the base image, then 15 records and the copies. */
function readHand(block: Buffer) {
  const width = block.readUInt16LE(0), height = block.readUInt16LE(2), baseLength = block.readUInt16LE(12);
  const table = 14 + baseLength;
  const copies = Array.from({ length: 15 }, (_, i) => {
    const at = table + i * 10;
    return { width: block.readUInt16LE(at), height: block.readUInt16LE(at + 2), offset: block.readUInt32LE(at + 4), rows: block.readUInt16LE(at + 8) };
  });
  const pixels = (i: number) => {
    const copy = copies[i]!;
    return rle(block.subarray(table + copy.offset, table + copies[i + 1]!.offset), copy.width * copy.rows);
  };
  return { width, height, compression: block[4], frames: block[6], base: rle(block.subarray(14, table), width * height), copies, pixels, table };
}

/** Centroid of the visible pixels, relative to where the firmware puts the pivot (top-left = pivot − ⌊size / 2⌋). */
function centroid(pixels: Uint8Array, width: number, rows: number, height: number) {
  let sx = 0, sy = 0, n = 0;
  for (let y = 0; y < rows; y++) for (let x = 0; x < width; x++) if (pixels[y * width + x]! >> 6 !== 3) { sx += x + 0.5; sy += y + 0.5; n++; }
  return { x: sx / n - Math.floor(width / 2), y: sy / n - Math.floor(height / 2), n };
}

describe("memory-in-pixel hands", () => {
  it("come out byte for byte as C-LINK builds them on iOS and Android", () => {
    // The same synthetic hand and digests as MipHandTests in CorosKit and android/core.
    const hand = image(13, 121, (x, y) => {
      const alpha = y < 60 ? (x >= 3 && x <= 9 ? 255 : x === 2 || x === 10 ? 128 : 0) : y < 70 && x >= 5 && x <= 7 ? 200 : 0;
      return [255, (y * 2) & 255, x * 20, alpha];
    });
    const sha = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
    expect(sha(encodeMipHandBlock(hand))).toBe("daa1be6c8328879d4a804ceca49ead96df8db02921eda440b702003e795189d8");
    expect(sha(encodeMipHandBlock(hand, true))).toBe("26f165b0155e153389e5982f8f27334660609d07d89e1385ced5c32f2ae3a588");
  });

  it("store 14 clockwise copies centred where the base image is", () => {
    const hand = readHand(encodeMipHandBlock(baton(9, 101)));
    expect([hand.compression, hand.frames]).toEqual([2, 1]);
    // Transparent margins are cut evenly from opposite sides (2 columns each here; none of the rows, since the
    // baton reaches the top), so the pivot stays at the centre.
    expect([hand.width, hand.height]).toEqual([5, 101]);
    // An odd side puts the pivot half a pixel past ⌊size / 2⌋.
    const pivot = { x: (hand.width % 2) / 2, y: (hand.height % 2) / 2 };
    const base = centroid(hand.base, hand.width, hand.height, hand.height);
    const bx = base.x - pivot.x, by = base.y - pivot.y;
    for (let step = 1; step <= 14; step++) {
      const copy = hand.copies[step - 1]!, turned = centroid(hand.pixels(step - 1), copy.width, copy.rows, copy.height);
      const radians = step * 6 * Math.PI / 180, cos = Math.cos(radians), sin = Math.sin(radians);
      // Clockwise about the pivot (y down): the tip moves right, then down. Anti-aliased edges shift a centroid a little.
      expect(Math.abs(turned.x - pivot.x - (bx * cos - by * sin))).toBeLessThan(1);
      expect(Math.abs(turned.y - pivot.y - (bx * sin + by * cos))).toBeLessThan(1);
      expect(copy.rows).toBeLessThanOrEqual(copy.height);
    }
    const end = hand.copies[14]!;
    expect([end.width, end.height, end.rows]).toEqual([0, 0, 0]);
    expect(hand.table + end.offset).toBe(encodeMipHandBlock(baton(9, 101)).length);
  });

  it("keep every copy under the 308 rows the blitter draws, even for a hand taller than the screen", () => {
    // 73 × 299 on a 280 screen, opaque from the top to just past the pivot: what a VERTIX 4 face converts to.
    const tall = image(73, 299, (x, y) => y < 160 && Math.abs(x - 36) < 10 ? [255, 255, 255, 255] : [0, 0, 0, 0]);
    const hand = readHand(encodeMipHandBlock(tall));
    expect(hand.height).toBeLessThanOrEqual(MIP_HAND_MAX_ROWS);
    for (const copy of hand.copies.slice(0, 14)) {
      expect(copy.rows).toBeGreaterThan(0);
      expect(copy.rows).toBeLessThanOrEqual(MIP_HAND_MAX_ROWS);
    }
    expect(mipBlockOverflows(encodeMipHandBlock(tall))).toBe(false);
  });

  it("are written for MIP watches only, and the layout reader steps over the copies", () => {
    const files = (size: number) => new Map<string, Uint8Array>([
      ["info.json", Buffer.from("{}")],
      [`watchface_${size}x${size}/config.txt`, Buffer.from(`[time_center_pos]={${size / 2},${size / 2}}\r\n[time_hour_icon]=h.png\r\n[time_minute_icon]=m.png\r\n[bluetooth_icon_pos]={1,1}\r\n[bluetooth_icon]=b.png\r\n`)],
      [`watchface_${size}x${size}/h.png`, encodePng(baton(9, 101))],
      [`watchface_${size}x${size}/m.png`, encodePng(baton(7, 161))],
      [`watchface_${size}x${size}/b.png`, encodePng(image(12, 12, () => [0, 0, 255, 255]))],
    ]);
    const vertix2s = watchfaceBinTarget(getWatchfaceTarget("vertix-2s")!);
    const { bin, warnings } = compileWatchface(files(280), { faceId: 1, target: vertix2s });
    expect(warnings).toEqual([]);
    const blocks = findCorosBitmapBlocks(bin, 0x1202);
    expect(blocks).toHaveLength(3);
    for (const field of [0x300, 0x304]) {
      const at = bin.readUInt32LE(field);
      expect(blocks.some(block => Number(block.offset) === at)).toBe(true);
      expect(readHand(bin.subarray(at)).copies[14]).toMatchObject({ width: 0, height: 0, rows: 0 });
    }

    const pacePro = compileWatchface(files(416), { faceId: 1 }).bin;
    const hour = pacePro.readUInt32LE(0x300);
    // AMOLED: an ordinary one-frame palette block, followed directly by the next block.
    expect(pacePro.readUInt16LE(hour + 4)).toBe(0x2002);
    expect(findCorosBitmapBlocks(pacePro, 0x1202).map(block => Number(block.offset))).toContain(pacePro.readUInt32LE(0x304));
  });
});
