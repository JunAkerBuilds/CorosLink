import { mipRingCover } from "./mipRing";
import type { RgbaImage } from "./png";
import { cbzCompressBytes, mipLevel as level, planMipAnimation } from "./animationFit";

/**
 * COROS 416px bitmap blocks, as WFBin8888Exporter writes them:
 *
 *   u16 width, u16 height, u8 compression (2 = RLE, 0 = raw),
 *   u8 exporter flag (0x20), u8 frame count, u8 pixel format (1 = LUT, 3 = RGBA),
 *   2 reserved bytes, u32 frameEnds[frameCount + 1] (frameEnds[0] = 0), data.
 *
 * LUT frames are one index byte per pixel followed by a 1024-byte RGBA
 * palette stored transposed (index i lives in slot (i & 15) << 4 | i >> 4).
 * COROS leaves the reserved bytes and unused palette slots uninitialized;
 * they are zero here.
 */
export const EXPORTER_FLAG = 0x20;
export const FORMAT_LUT = 1, FORMAT_RGBA = 3;
/** Where an image is used; backgrounds and thumbnails are always quantized. */
export const enum InsideType { Normal = 0, Background = 1, Thumbnail = 2 }
/** COROS CompressStyle: 0 picks the smaller of RLE and raw, 1 forces RLE, 2 stores raw. */
export const enum CompressStyle { Auto = 0, Force = 1, None = 2 }

/** Where palette entry `index` sits in a transposed LUT. */
export const slot = (index: number) => ((index & 15) << 4) | (index >> 4);

/** COROS `cbz_compress(2, …)`: PCX-style RLE. Runs of 2–63, and lone bytes ≥ 0xc0, become (0xc0 | n, value). */
export function cbzCompress(input: Uint8Array): Buffer {
  const output = cbzCompressBytes(input);
  return Buffer.from(output.buffer, output.byteOffset, output.length);
}

/** Exact palette in first-appearance order (`Bitmap::ToLut256Buffer`); null past 256 colors. */
export function toLut256(image: RgbaImage): Uint8Array | null {
  const pixels = image.width * image.height, out = new Uint8Array(pixels + 1024);
  const view = new DataView(image.data.buffer, image.data.byteOffset, image.data.byteLength);
  const seen = new Map<number, number>();
  for (let pixel = 0; pixel < pixels; pixel++) {
    const color = view.getUint32(pixel * 4, true);
    let index = seen.get(color);
    if (index === undefined) {
      if (seen.size === 256) return null;
      index = seen.size;
      seen.set(color, index);
      out.set(image.data.subarray(pixel * 4, pixel * 4 + 4), pixels + slot(index) * 4);
    }
    out[pixel] = index;
  }
  return out;
}

/**
 * Quantizes to 256 colors with dithering, standing in for libimagequant
 * (`Bitmap::ToQuantLut256Buffer`: default attributes, dithering level 1).
 * Images that already fit keep their exact colors. Palettes are not
 * byte-identical to COROS's; the rendered result is visually equivalent.
 */
export function toQuantLut256(image: RgbaImage): Uint8Array {
  const exact = toLut256(image);
  if (exact) return exact;
  const palette = buildPalette(image, 256);
  return remapDithered(image, palette);
}

/** Straight RGBA bytes (`Bitmap::To8888Buffer`). */
export function toRgba(image: RgbaImage): Uint8Array {
  return image.data.slice();
}

// --- Palette quantizer: weighted median cut, refined by k-means ------------

interface Box { colors: Uint32Array; weights: Float64Array; start: number; end: number; score: number; axis: number }

function histogram(image: RgbaImage): { colors: Uint32Array; weights: Float64Array } {
  const view = new DataView(image.data.buffer, image.data.byteOffset, image.data.byteLength), counts = new Map<number, number>();
  for (let pixel = 0; pixel < image.width * image.height; pixel++) {
    let color = view.getUint32(pixel * 4, true);
    if (color >>> 24 === 0) color = 0; // fully transparent pixels share one entry
    counts.set(color, (counts.get(color) ?? 0) + 1);
  }
  const colors = new Uint32Array(counts.size), weights = new Float64Array(counts.size);
  let i = 0;
  for (const [color, count] of counts) { colors[i] = color; weights[i++] = count; }
  return { colors, weights };
}

const channel = (color: number, c: number) => (color >>> (c * 8)) & 0xff;
/** A channel weighted by alpha, as the color is seen; alpha itself as is. */
const premultiplied = (color: number, c: number) => c === 3 ? color >>> 24 : channel(color, c) * (color >>> 24) / 255;

function buildPalette(image: RgbaImage, size: number): Float64Array {
  const { colors, weights } = histogram(image);
  const order = Array.from(colors.keys());
  const sortedColors = new Uint32Array(order.length), sortedWeights = new Float64Array(order.length);
  order.forEach((from, to) => { sortedColors[to] = colors[from]!; sortedWeights[to] = weights[from]!; });
  // A box's split score depends only on its own colors, so it is measured once, when the box is made.
  const measure = (colors: Uint32Array, weights: Float64Array, start: number, end: number): Box => {
    let best = -1, axis = 0;
    if (end - start >= 2) {
      // The box with the most weighted squared error is split, along its worst channel.
      // Color counts in premultiplied terms: on a nearly transparent pixel it is
      // barely visible, and scoring it at full weight spent most of the palette on
      // faint edges while opaque black text collapsed into one dark grey.
      let total = 0;
      const sum = [0, 0, 0, 0], squares = [0, 0, 0, 0];
      for (let i = start; i < end; i++) {
        const color = colors[i]!, w = weights[i]!;
        total += w;
        for (let c = 0; c < 4; c++) {
          const value = premultiplied(color, c);
          sum[c] += value * w; squares[c] += value * value * w;
        }
      }
      let error = 0;
      for (let c = 0; c < 4; c++) {
        const channelError = squares[c]! - sum[c]! * sum[c]! / total;
        error += channelError;
        if (channelError > best) { best = channelError; axis = c; }
      }
      best = error > 1e-6 ? error : -1;
    }
    return { colors, weights, start, end, score: best, axis };
  };
  const boxes: Box[] = [measure(sortedColors, sortedWeights, 0, sortedColors.length)];
  while (boxes.length < size) {
    let pick = -1, pickScore = 0, pickAxis = 0;
    boxes.forEach((box, index) => {
      if (box.score > pickScore) { pickScore = box.score; pick = index; pickAxis = box.axis; }
    });
    if (pick < 0) break;
    const box = boxes[pick]!;
    // Stable counting sort of the box along its split axis.
    const counts = new Uint32Array(257), colors = new Uint32Array(box.end - box.start), boxWeights = new Float64Array(colors.length);
    for (let i = box.start; i < box.end; i++) counts[channel(box.colors[i]!, pickAxis) + 1]++;
    for (let v = 0; v < 256; v++) counts[v + 1] += counts[v]!;
    for (let i = box.start; i < box.end; i++) {
      const to = counts[channel(box.colors[i]!, pickAxis)]++;
      colors[to] = box.colors[i]!; boxWeights[to] = box.weights[i]!;
    }
    box.colors.set(colors, box.start); box.weights.set(boxWeights, box.start);
    // Split where the two halves' squared error is smallest, not at the median:
    // a median split never isolates a small, distinct group (a thin colored
    // curve among thousands of greys), so it ended up averaged away.
    let total = 0, squares = 0;
    const sums = [0, 0, 0, 0];
    for (let i = box.start; i < box.end; i++) {
      const color = box.colors[i]!, w = box.weights[i]!;
      total += w;
      for (let c = 0; c < 4; c++) { const v = premultiplied(color, c); sums[c] += v * w; squares += v * v * w; }
    }
    let leftTotal = 0, leftSquares = 0, split = box.start + 1, bestError = Infinity;
    const left = [0, 0, 0, 0];
    for (let i = box.start; i < box.end - 1; i++) {
      const color = box.colors[i]!, w = box.weights[i]!;
      leftTotal += w;
      for (let c = 0; c < 4; c++) { const v = premultiplied(color, c); left[c] += v * w; leftSquares += v * v * w; }
      if (channel(color, pickAxis) === channel(box.colors[i + 1]!, pickAxis)) continue;
      let error = leftSquares + (squares - leftSquares);
      for (let c = 0; c < 4; c++) error -= left[c]! * left[c]! / leftTotal + (sums[c]! - left[c]!) ** 2 / (total - leftTotal);
      if (error < bestError) { bestError = error; split = i + 1; }
    }
    boxes.splice(pick, 1, measure(box.colors, box.weights, box.start, split), measure(box.colors, box.weights, split, box.end));
  }
  const palette = new Float64Array(boxes.length * 4);
  boxes.forEach((box, b) => {
    let total = 0;
    const sum = [0, 0, 0, 0];
    for (let i = box.start; i < box.end; i++) {
      const w = box.weights[i]!; total += w;
      for (let c = 0; c < 4; c++) sum[c] += channel(box.colors[i]!, c) * w;
    }
    for (let c = 0; c < 4; c++) palette[b * 4 + c] = sum[c]! / Math.max(total, 1);
  });
  // Two k-means passes over the histogram pull entries onto the true clusters.
  for (let pass = 0; pass < 2; pass++) {
    const sums = new Float64Array(palette.length), totals = new Float64Array(boxes.length), nearestIndex = nearestSearch(palette);
    for (let i = 0; i < sortedColors.length; i++) {
      const nearest = nearestIndex(channel(sortedColors[i]!, 0), channel(sortedColors[i]!, 1), channel(sortedColors[i]!, 2), channel(sortedColors[i]!, 3));
      const w = sortedWeights[i]!;
      totals[nearest] += w;
      for (let c = 0; c < 4; c++) sums[nearest * 4 + c] += channel(sortedColors[i]!, c) * w;
    }
    for (let b = 0; b < totals.length; b++) if (totals[b]) for (let c = 0; c < 4; c++) palette[b * 4 + c] = sums[b * 4 + c]! / totals[b]!;
  }
  return palette;
}

/**
 * Nearest palette entry under a perceptual distance in which color differences
 * matter less as pixels become transparent. Entries are visited outward along
 * one channel and the search stops once that channel alone rules out the rest:
 * green (weighted at least a/510) for mostly opaque pixels, alpha (exact) for
 * mostly transparent ones. Ties go to the lowest index, as in a full scan.
 */
function nearestSearch(palette: ArrayLike<number>): (r: number, g: number, b: number, a: number) => number {
  const count = palette.length >> 2;
  const axis = (c: number) => {
    const order = Array.from({ length: count }, (_, i) => i).sort((x, y) => palette[x * 4 + c]! - palette[y * 4 + c]! || x - y);
    return { order, values: Float64Array.from(order, i => palette[i * 4 + c]!) };
  };
  const green = axis(1), alpha = axis(3);
  const distance = (i: number, r: number, g: number, b: number, a: number) => {
    const at = i * 4, dr = palette[at]! - r, dg = palette[at + 1]! - g, db = palette[at + 2]! - b, da = palette[at + 3]! - a;
    return (dr * dr * 0.3 + dg * dg * 0.59 + db * db * 0.11) * ((a + palette[at + 3]!) / 510) + da * da;
  };
  return (r, g, b, a) => {
    const { order, values } = a < 128 ? alpha : green, target = a < 128 ? a : g, bound = a < 128 ? 1 : 0.59 * a / 510;
    let low = 0, high = count;
    while (low < high) { const mid = (low + high) >> 1; if (values[mid]! < target) low = mid + 1; else high = mid; }
    let down = low - 1, up = low, best = 0, bestDistance = Infinity;
    while (down >= 0 || up < count) {
      const k = up < count && (down < 0 || values[up]! - target <= target - values[down]!) ? up++ : down--;
      const gap = values[k]! - target;
      if (gap * gap * bound > bestDistance) break;
      const index = order[k]!, d = distance(index, r, g, b, a);
      if (d < bestDistance || (d === bestDistance && index < best)) { bestDistance = d; best = index; }
    }
    return best;
  };
}

// --- Remap: libimagequant's edge-aware Floyd–Steinberg ----------------------
//
// Plain error diffusion speckles anti-aliased edges: the error of a stroke's
// soft rim spills into its neighbours, which then pick unrelated entries.
// libimagequant (what COROS links) dithers in premultiplied, gamma-adjusted
// color, scaled per pixel by a dither map that is low on edges and noise and
// high in smooth gradients whose undithered remap shows banding.

/** libimagequant's internal gamma (0.5499) over sRGB's (0.45455). */
const GAMMA = 0.5499 / 0.45455;
const TO_LINEAR = Float32Array.from({ length: 256 }, (_, i) => (i / 255) ** GAMMA);

/** Premultiplied, gamma-adjusted channels in 0–1 (libimagequant's `f_pixel`), alpha last. */
function toPremultiplied(data: ArrayLike<number>, count: number): Float32Array {
  const out = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    const p = i * 4, a = data[p + 3]! / 255;
    out[p] = TO_LINEAR[data[p]!]! * a; out[p + 1] = TO_LINEAR[data[p + 1]!]! * a; out[p + 2] = TO_LINEAR[data[p + 2]!]! * a; out[p + 3] = a;
  }
  return out;
}

/** Back to a straight 8-bit channel for the nearest search. */
const toStraight = (value: number, alpha: number) => Math.round(Math.min(1, Math.max(0, value / alpha)) ** (1 / GAMMA) * 255);

/** 5-pixel cross maximum or minimum (`liq_max3`/`liq_min3`). */
function cross(src: Uint8Array, width: number, height: number, pick: (a: number, b: number) => number): Uint8Array {
  const out = new Uint8Array(src.length);
  for (let y = 0; y < height; y++) {
    const up = Math.max(0, y - 1) * width, row = y * width, down = Math.min(height - 1, y + 1) * width;
    for (let x = 0; x < width; x++) {
      const left = row + Math.max(0, x - 1), right = row + Math.min(width - 1, x + 1);
      out[row + x] = pick(pick(src[row + x]!, pick(src[left]!, src[right]!)), pick(src[up + x]!, src[down + x]!));
    }
  }
  return out;
}

/** Box blur of the given radius, rows then columns (`liq_blur`). */
function blur(src: Uint8Array, width: number, height: number, radius: number): Uint8Array {
  const pass = (from: Uint8Array, w: number, h: number) => {
    // Transposes while blurring rows, so running it twice blurs both ways.
    const out = new Uint8Array(from.length);
    for (let y = 0; y < h; y++) {
      const row = y * w;
      let sum = from[row]! * radius;
      for (let i = 0; i <= radius; i++) sum += from[row + Math.min(w - 1, i)]!;
      for (let x = 0; x < w; x++) {
        out[x * h + y] = Math.round(sum / (radius * 2 + 1));
        sum += from[row + Math.min(w - 1, x + radius + 1)]! - from[row + Math.max(0, x - radius)]!;
      }
    }
    return out;
  };
  return pass(pass(src, width, height), height, width);
}

/**
 * Where dithering helps (`contrast_maps`): 255 on smooth color, low on edges
 * and on noise, which dithering would only roughen. Null below 4×4 pixels.
 */
function contrastMap(color: Float32Array, width: number, height: number): Uint8Array | null {
  if (width < 4 || height < 4) return null;
  let noise: Uint8Array = new Uint8Array(width * height), edges: Uint8Array = new Uint8Array(width * height);
  const curvature = (a: number, b: number, at: number) => {
    let most = 0;
    for (let c = 0; c < 4; c++) most = Math.max(most, Math.abs(color[a * 4 + c]! + color[b * 4 + c]! - color[at * 4 + c]! * 2));
    return most;
  };
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const at = y * width + x;
      const horizontal = curvature(y * width + Math.max(0, x - 1), y * width + Math.min(width - 1, x + 1), at);
      const vertical = curvature(Math.max(0, y - 1) * width + x, Math.min(height - 1, y + 1) * width + x, at);
      const edge = Math.max(horizontal, vertical);
      let z = 1 - Math.max(edge - Math.abs(horizontal - vertical) * 0.5, Math.min(horizontal, vertical));
      z *= z; z *= z;
      noise[at] = Math.min(255, 85 + Math.trunc(z * 171));
      edges[at] = Math.max(0, Math.min(255, 255 - Math.trunc(edge * 256)));
    }
  }
  // Noise areas are shrunk and then expanded, which drops thin edges from the noise map.
  const max = Math.max, min = Math.min;
  noise = cross(cross(noise, width, height, max), width, height, max);
  noise = cross(blur(noise, width, height, 3), width, height, max);
  noise = cross(cross(cross(noise, width, height, min), width, height, min), width, height, min);
  edges = cross(cross(edges, width, height, min), width, height, max);
  for (let i = 0; i < edges.length; i++) edges[i] = Math.min(noise[i]!, edges[i]!);
  return edges;
}

/**
 * Raises the dither map inside long runs of one entry in the undithered remap,
 * where banding shows, and leaves it low where entries change quickly (edges,
 * texture) — `update_dither_map`.
 */
function updateDitherMap(map: Uint8Array, indices: Uint8Array, width: number, height: number) {
  for (let y = 0; y < height; y++) {
    const row = y * width;
    let last = indices[row]!, lastColumn = 0;
    for (let x = 1; x < width; x++) {
      const index = indices[row + x]!;
      if (index === last && x !== width - 1) continue;
      let neighbours = 10 * (x - lastColumn);
      for (let i = lastColumn; i < x; i++) {
        if (y > 0 && indices[row - width + i] === last) neighbours += 15;
        if (y < height - 1 && indices[row + width + i] === last) neighbours += 15;
      }
      for (; lastColumn <= x; lastColumn++) {
        map[row + lastColumn] = (map[row + lastColumn]! + 128) * (255 / (255 + 128)) * (1 - 20 / (20 + neighbours));
      }
      last = index;
    }
  }
}

/** Edge-aware Floyd–Steinberg remap to the palette; indices followed by the transposed LUT. */
function remapDithered(image: RgbaImage, palette: Float64Array): Uint8Array {
  const { width, height, data } = image, pixels = width * height, out = new Uint8Array(pixels + 1024);
  const entries = palette.length / 4, rounded = new Uint8Array(entries * 4);
  for (let i = 0; i < rounded.length; i++) rounded[i] = Math.max(0, Math.min(255, Math.round(palette[i]!)));
  for (let i = 0; i < entries; i++) out.set(rounded.subarray(i * 4, i * 4 + 4), pixels + slot(i) * 4);
  // A direct-mapped memo of nearest entries; dithered images revisit most colors.
  const cacheKeys = new Uint32Array(1 << 16), cacheValues = new Int16Array(1 << 16).fill(-1), search = nearestSearch(rounded);
  const nearest = (r: number, g: number, b: number, a: number) => {
    const key = (r << 24 | g << 16 | b << 8 | a) >>> 0, at = Math.imul(key, 0x9e3779b1) >>> 16;
    let index = cacheValues[at]!;
    if (index < 0 || cacheKeys[at] !== key) { index = search(r, g, b, a); cacheKeys[at] = key; cacheValues[at] = index; }
    return index;
  };
  const source = toPremultiplied(data, pixels), target = toPremultiplied(rounded, entries);
  // The undithered remap measures the error dithering may spread, and finds where it bands.
  let squaredError = 0;
  for (let i = 0; i < pixels; i++) {
    const p = i * 4, index = nearest(data[p]!, data[p + 1]!, data[p + 2]!, data[p + 3]!);
    out[i] = index;
    for (let c = 0; c < 4; c++) squaredError += (source[p + c]! - target[index * 4 + c]!) ** 2;
  }
  const maxError = Math.max(squaredError / pixels * 2.4, 16 / 256);
  const map = contrastMap(source, width, height);
  if (map) updateDitherMap(map, out, width, height);
  const level = 15 / 16 / (map ? 255 : 1);
  let current = new Float32Array((width + 2) * 4), next = new Float32Array((width + 2) * 4);
  const pixel = [0, 0, 0, 0];
  for (let y = 0; y < height; y++) {
    next.fill(0);
    const forward = y % 2 === 0, step = forward ? 1 : -1;
    for (let x = forward ? 0 : width - 1; x >= 0 && x < width; x += step) {
      const i = y * width + x, p = i * 4, e = (x + 1) * 4, weight = level * (map ? map[i]! : 1);
      // `get_dithered_pixel`: the carried error, scaled back if it would push a channel far out of range.
      let ratio = 1, spread = 0;
      for (let c = 0; c < 3; c++) {
        const value = source[p + c]!, error = current[e + c]! * weight;
        if (value + error > 1.1) ratio = Math.min(ratio, (1.1 - value) / error);
        else if (value + error < -0.1) ratio = Math.min(ratio, (-0.1 - value) / error);
        spread += error * error;
      }
      const alphaError = current[e + 3]! * weight;
      spread += alphaError * alphaError;
      if (spread > maxError) ratio *= 0.8;
      if (spread < 2 / 256 / 256) for (let c = 0; c < 4; c++) pixel[c] = source[p + c]!;
      else {
        for (let c = 0; c < 3; c++) pixel[c] = source[p + c]! + current[e + c]! * weight * ratio;
        pixel[3] = Math.min(1, Math.max(0, source[p + 3]! + alphaError));
      }
      const alpha = pixel[3]!, a = Math.round(alpha * 255);
      const index = a === 0 ? nearest(0, 0, 0, 0) : nearest(toStraight(pixel[0]!, alpha), toStraight(pixel[1]!, alpha), toStraight(pixel[2]!, alpha), a);
      out[i] = index;
      let error = 0;
      for (let c = 0; c < 4; c++) { pixel[c] = pixel[c]! - target[index * 4 + c]!; error += pixel[c]! ** 2; }
      // A very large error is only partly passed on, so it cannot pop up as a stray dot further along.
      const damp = error > maxError ? 0.75 : 1;
      for (let c = 0; c < 4; c++) {
        const value = pixel[c]! * damp;
        current[e + step * 4 + c] += value * 7 / 16;
        next[e - step * 4 + c] += value * 3 / 16;
        next[e + c] += value * 5 / 16;
        next[e + step * 4 + c] += value / 16;
      }
    }
    [current, next] = [next, current];
  }
  return out;
}

const clamp = (value: number) => value < 0 ? 0 : value > 255 ? 255 : value;

// --- Blocks -------------------------------------------------------------

export interface EncodedFrame { format: number; data: Uint8Array }

/** `WFBin8888Exporter::LoadPngWithFormat`: color format 255 is automatic, 1 LUT, 3 RGBA. */
export function encodeFrame(image: RgbaImage, colorFormat: 255 | 1 | 3, inside: InsideType, fullColor = false): EncodedFrame {
  if (colorFormat === 3) return { format: FORMAT_RGBA, data: toRgba(image) };
  const lut = toLut256(image);
  if (lut) return { format: FORMAT_LUT, data: lut };
  // Full color keeps what would be quantized as straight RGBA, as COROS's own faces do. The
  // thumbnail stays a palette: the watch renders its picker thumbnail itself.
  if (fullColor && colorFormat === 255 && inside !== InsideType.Thumbnail) return { format: FORMAT_RGBA, data: toRgba(image) };
  return { format: FORMAT_LUT, data: toQuantLut256(image) };
}

function blockHeader(image: { width: number; height: number }, compressed: boolean, frames: number, format: number): Buffer {
  const header = Buffer.alloc(10);
  header.writeUInt16LE(image.width, 0);
  header.writeUInt16LE(image.height, 2);
  header[4] = compressed ? 2 : 0;
  header[5] = EXPORTER_FLAG;
  header[6] = frames;
  header[7] = format;
  return header;
}

/** One image as a block (`InsertBinPositionOfIconByPath`: automatic format and compression). */
export function encodeImageBlock(image: RgbaImage, inside: InsideType = InsideType.Normal, fullColor = false): Buffer {
  const frame = encodeFrame(image, 255, inside, fullColor);
  const compressed = cbzCompress(frame.data);
  const useRle = compressed.length < frame.data.length;
  const data = useRle ? compressed : Buffer.from(frame.data);
  const table = Buffer.alloc(8);
  table.writeUInt32LE(data.length, 4);
  return Buffer.concat([blockHeader(image, useRle, 1, frame.format), table, data]);
}

/**
 * An ordered frame list as one block (`GetBinPositionOfIconList`). COROS's
 * frames are always LUT palettes, each exact when it fits 256 colors and
 * quantized otherwise: the RGBA fallback is gated on `Bitmap::Add2Lut256`,
 * which COROS stubs to return true. RLE is chosen from the first frame and applied to all.
 */
export function encodeFramesBlock(images: RgbaImage[], fullColor = false): Buffer {
  if (!images.length) throw new Error("A frame list needs at least one image.");
  if (images.length > 255) throw new Error("A frame list holds at most 255 images.");
  // One format per block: in full color, a list with any frame past 256 colors is all RGBA.
  const rgba = fullColor && images.some(image => !toLut256(image));
  const frames = images.map(image => encodeFrame(image, rgba ? 3 : 1, InsideType.Normal));
  const useRle = cbzCompress(frames[0]!.data).length < frames[0]!.data.length;
  const parts = frames.map(frame => useRle ? cbzCompress(frame.data) : Buffer.from(frame.data));
  const table = Buffer.alloc((images.length + 1) * 4);
  let end = 0;
  parts.forEach((part, i) => { end += part.length; table.writeUInt32LE(end, (i + 1) * 4); });
  return Buffer.concat([blockHeader(images[0]!, useRle, images.length, frames[0]!.format), table, ...parts]);
}

// --- Memory-in-pixel (WFBin2222Exporter) ---------------------------------

/**
 * Memory-in-pixel watches (PACE 3, APEX 4, NOMAD, VERTIX) take one byte per pixel, AARRGGBB
 * with the 2-bit alpha inverted (0 = opaque). Blocks keep the LUT block's header with exporter
 * flag 0x08 and pixel format 0, then u16 frame ends: `u16 width, u16 height, u8 compression,
 * u8 0x08, u8 frames, u8 0, 2 reserved bytes, u16 frameEnds[frames + 1], data`. COROS truncates
 * the u16 ends past 64 KB; this does too, and the compiler warns (see `mipBlockOverflows`).
 * Ported from C-LINK's Swift compiler, measured against COROS 4.9.9's `ExportBin(…, 0)`.
 */
export const MIP_EXPORTER_FLAG = 0x08;

/** A channel's 2-bit level, as COROS rounds it: 0–42, 43–127, 128–212, 213–255. */

/**
 * `Bitmap::To2222Buffer` for sprites, fonts and icons. Alpha below 64 is fully transparent; color is
 * not premultiplied. With `smoothEdges` (experimental), partly transparent pixels use `smoothEdge`
 * instead; opaque and fully transparent pixels stay exactly as COROS writes them.
 */
export function to2222(image: RgbaImage, smoothEdges = false): Uint8Array {
  const out = new Uint8Array(image.width * image.height).fill(0xff), pixels = image.data;
  for (let index = 0; index < out.length; index++) {
    const at = index * 4, alpha = pixels[at + 3]!;
    if (smoothEdges && alpha > 0 && alpha < 255) { out[index] = smoothEdge(pixels[at]!, pixels[at + 1]!, pixels[at + 2]!, alpha); continue; }
    if (alpha < 64) continue;
    out[index] = ((3 - (alpha >> 6)) << 6) | (level(pixels[at]!) << 4) | (level(pixels[at + 1]!) << 2) | level(pixels[at + 2]!);
  }
  return out;
}

/**
 * Experimental: the byte for a partly transparent sprite pixel that looks closest to the source
 * once the watch draws it. The watch reads the 2-bit alpha as k/3 opacity (the firmware turns it
 * back into standard ARGB2222 for its GPU), so COROS's `alpha >> 6` drops alpha 1–63 and turns
 * 192–254 opaque. This picks the opacity and the color levels together, minimizing the squared
 * error of the blend over each level a channel behind it can hold (0, 85, 170, 255). The error is
 * scaled by 765 to stay in integers, so ties break the same way everywhere: lowest k, then lowest level.
 */
function smoothEdge(r: number, g: number, b: number, alpha: number): number {
  let best = 0xff, bestError = Infinity;
  for (let k = 0; k <= 3; k++) {
    let error = 0, color = 0;
    for (const channel of [r, g, b]) {
      let channelBest = 0, channelError = Infinity;
      for (let value = 0; value <= (k ? 3 : 0); value++) {
        let sum = 0;
        for (const behind of [0, 85, 170, 255]) {
          const difference = 21675 * value * k - 3 * channel * alpha + behind * (3 * alpha - 255 * k);
          sum += difference * difference;
        }
        if (sum < channelError) { channelError = sum; channelBest = value; }
      }
      error += channelError; color = (color << 2) | channelBest;
    }
    if (error < bestError) { bestError = error; best = k ? ((3 - k) << 6) | color : 0xff; }
  }
  return best;
}

/**
 * a × b + c rounded once, as arm64's fused `fmadd`/`fmsub` compute it; COROS's color math is
 * compiled to them. Dekker's exact product and Knuth's exact sum, then one rounding.
 */
function fma(a: number, b: number, c: number): number {
  const p = a * b, split = 134217729;
  let t = split * a;
  const ah = t - (t - a), al = a - ah;
  t = split * b;
  const bh = t - (t - b), bl = b - bh;
  const error = ((ah * bh - p) + ah * bl + al * bh) + al * bl;
  const s = p + c, v = s - p;
  return s + (((p - (s - v)) + (c - v)) + error);
}

/**
 * COROS's default memory-in-pixel tone curve (`rgb_curve_xy`), as `Bitmap::ApplyRgbCurve` builds
 * it: a natural cubic spline (tk::spline, solved with its band matrix) through the points,
 * evaluated at each channel value and truncated.
 */
const TONE = (() => {
  const x = [0, 41, 105, 155, 200, 255], y = [0, 13, 50, 115, 183, 255], n = x.length;
  const a = Array.from({ length: n }, () => new Array<number>(n).fill(0)), rhs = new Array<number>(n).fill(0);
  for (let i = 1; i < n - 1; i++) {
    a[i]![i - 1] = 1 / 3 * (x[i]! - x[i - 1]!);
    a[i]![i] = 2 / 3 * (x[i + 1]! - x[i - 1]!);
    a[i]![i + 1] = 1 / 3 * (x[i + 1]! - x[i]!);
    rhs[i] = (y[i + 1]! - y[i]!) / (x[i + 1]! - x[i]!) - (y[i]! - y[i - 1]!) / (x[i]! - x[i - 1]!);
  }
  a[0]![0] = 2; a[n - 1]![n - 1] = 2;
  // band_matrix::lu_decompose (one band each side), then l_solve and r_solve.
  const diagonal = a.map((row, i) => 1 / row[i]!);
  for (let i = 0; i < n; i++) {
    for (let j = Math.max(0, i - 1); j <= Math.min(n - 1, i + 1); j++) a[i]![j]! *= diagonal[i]!;
    a[i]![i] = 1;
  }
  for (let k = 0; k < n - 1; k++) {
    const factor = -a[k + 1]![k]! / a[k]![k]!;
    a[k + 1]![k] = -factor;
    a[k + 1]![k + 1] = fma(factor, a[k]![k + 1]!, a[k + 1]![k + 1]!);
  }
  const forward = new Array<number>(n), c = new Array<number>(n);
  for (let i = 0; i < n; i++) forward[i] = rhs[i]! * diagonal[i]! - (i > 0 ? a[i]![i - 1]! * forward[i - 1]! : 0);
  for (let i = n - 1; i >= 0; i--) c[i] = (forward[i]! - (i < n - 1 ? a[i]![i + 1]! * c[i + 1]! : 0)) / a[i]![i]!;
  const b = new Array<number>(n), d = new Array<number>(n);
  for (let i = 0; i < n - 1; i++) {
    const h = x[i + 1]! - x[i]!;
    d[i] = 1 / 3 * (c[i + 1]! - c[i]!) / h;
    b[i] = (y[i + 1]! - y[i]!) / h - 1 / 3 * (2 * c[i]! + c[i + 1]!) * h;
  }
  const last = x[n - 1]! - x[n - 2]!;
  b[n - 1] = 3 * d[n - 2]! * last * last + 2 * c[n - 2]! * last + b[n - 2]!;
  return Uint8Array.from({ length: 256 }, (_, value) => {
    let i = n - 1;
    while (i > 0 && x[i]! > value) i--;
    const h = value - x[i]!;
    return Math.trunc(fma(fma(fma(i < n - 1 ? d[i]! : 0, h, c[i]!), h, b[i]!), h, y[i]!));
  });
})();

/** `Bitmap::AddMidtones(0, −5, 0)` (`color_balance`): only green moves, by the gamma 2^0.05. */
const GREEN = Uint8Array.from({ length: 256 }, (_, value) => value ? Math.min(255, Math.trunc(Math.pow(value / 255, Math.pow(2, 0.05)) * 255)) : 0);

/**
 * `Bitmap::ApplyRgbCurve`'s saturation step (`hsv_saturation_addition` 25, applied as +25% in HSL),
 * which runs on the source color before the curve. Truncates and clamps like COROS.
 */
function saturate(pixels: Uint8Array, at: number): void {
  const amount = 25 / 100, r = pixels[at]!, g = pixels[at + 1]!, b = pixels[at + 2]!;
  const maximum = Math.max(r, g, b), minimum = Math.min(r, g, b), delta = (maximum - minimum) / 255;
  if (!(delta > 0)) return;
  const value = (maximum + minimum) / 255, lightness = value * 0.5;
  const saturation = delta / (lightness < 0.5 ? value : 2 - value);
  const scale = 1 / (amount + saturation < 1 ? 1 - amount : saturation) - 1;
  for (let c = 0; c < 3; c++) {
    const channel = pixels[at + c]!;
    pixels[at + c] = clamp(Math.trunc(fma(fma(-lightness, 255, channel), scale, channel)));
  }
}

/** `NewDefaultCfg`'s `enhance_colors`: palette entries dithered as the brighter color, then written back as the original. */
const ENHANCED: ReadonlyMap<number, number> = new Map([
  [0x0055ff, 0x0085ff], [0x0055aa, 0x007292], [0x00aaff, 0x00c5ff], [0x005555, 0x005d4d],
  [0xffaaff, 0xffbff6], [0xff55ff, 0xff82ff], [0x55aaff, 0x62c7ff], [0x5555ff, 0x556cff],
  [0x55aaaa, 0x55aa93], [0x00aaaa, 0x00aa9b], [0x55ff00, 0x6eff00],
]);

/**
 * The 64 displayable colors (`NewDefaultPaletteColor`, which the COROS app sets), in the order
 * `Rgba8Palette::Distinct` sorts them (by luma), with the enhanced colors swapped in place.
 * The first of equally near colors wins, so the order matters.
 */
const MIP_PALETTE = (() => {
  const levels = [0, 85, 170, 255], colors: number[] = [];
  for (const r of levels) for (const g of levels) for (const b of levels) colors.push((r << 16) | (g << 8) | b);
  const luma = (color: number) => ((color >> 16) & 255) * 299 + ((color >> 8) & 255) * 587 + (color & 255) * 114;
  return colors.sort((a, b) => luma(a) - luma(b)).map(color => ENHANCED.get(color) ?? color);
})();
const ORIGINAL = new Map([...ENHANCED].map(([original, enhanced]) => [enhanced, original]));

/** `Dither::GetBestRgbColor`: the nearest palette color by squared RGB distance, first one on ties. */
function nearestMip(r: number, g: number, b: number): number {
  let best = MIP_PALETTE[0]!, distance = Infinity;
  for (const color of MIP_PALETTE) {
    const dr = r - ((color >> 16) & 255), dg = g - ((color >> 8) & 255), db = b - (color & 255);
    const d = dr * dr + dg * dg + db * db;
    if (d < distance) { distance = d; best = color; }
  }
  return best;
}

/** AGG's `rgba8::lerp` and `prelerp` (8-bit, rounded), with which COROS draws over the background. */
function aggMultiply(a: number, b: number): number { const t = a * b + 128; return ((t >> 8) + t) >> 8; }
function aggLerp(p: number, q: number, a: number): number { const t = (q - p) * a + 128 - (p > q ? 1 : 0); return p + (((t >> 8) + t) >> 8); }

/**
 * Backgrounds get COROS's photo treatment for memory-in-pixel screens, byte for byte:
 * `WFBin2222Exporter::ToBackground` → `AggRender::OptimizeBitmap` with `WFConfigBuilder::NewDefaultCfg`,
 * the edge ring, then `To2222Buffer`. On the source's 8-bit pixels, skipping transparent ones:
 *
 * 1. saturation +25% (HSL), then the tone curve, each truncated;
 * 2. green gamma 2^0.05 (`color_balance` 0, −5, 0);
 * 3. partly transparent pixels blended over `bg_color` (black without one) and made opaque;
 * 4. Floyd–Steinberg to the 64 colors: raster order, 80% of the error, each share truncated and
 *    stored clamped in the 8-bit pixel, never into transparent pixels;
 * 5. the enhanced colors written back as their originals;
 * 6. a 2 px black anti-aliased circle round the edge (`mipRing.ts`);
 * 7. rounded like sprites.
 *
 * Measured against COROS 4.9.9's own code (emulated) with the 64-color palette its app sets.
 *
 * A background already on the screen's levels (see `onMipLevels`) has been through all this once, so
 * it is only rounded: the treatment again would darken it (grey 85 drops toward black) and dither it.
 */
export function mipBackground(image: RgbaImage, background = 0): Uint8Array {
  if (onMipLevels(image)) return to2222(image);
  const { width, height } = image, count = width * height, pixels = Uint8Array.from(image.data.subarray(0, count * 4));
  for (let at = 0; at < count * 4; at += 4) {
    if (!pixels[at + 3]) continue;
    saturate(pixels, at);
    pixels[at] = TONE[pixels[at]!]!; pixels[at + 1] = GREEN[TONE[pixels[at + 1]!]!]!; pixels[at + 2] = TONE[pixels[at + 2]!]!;
  }
  const backdrop = [(background >> 16) & 255, (background >> 8) & 255, background & 255];
  for (let at = 0; at < count * 4; at += 4) {
    const alpha = pixels[at + 3]!;
    if (alpha === 0 || alpha === 255) continue;
    const share = alpha / 255, rest = 1 - share;
    for (let c = 0; c < 3; c++) pixels[at + c] = Math.trunc(fma(pixels[at + c]!, share, rest * backdrop[c]!));
    pixels[at + 3] = 255;
  }
  const spread = (x: number, y: number, weight: number, errors: readonly number[]) => {
    const at = (y * width + x) * 4;
    if (!pixels[at + 3]) return;
    for (let c = 0; c < 3; c++) pixels[at + c] = clamp(pixels[at + c]! + Math.trunc(errors[c]! * weight));
  };
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const at = (y * width + x) * 4;
      if (!pixels[at + 3]) continue;
      const color = nearestMip(pixels[at]!, pixels[at + 1]!, pixels[at + 2]!), chosen = [(color >> 16) & 255, (color >> 8) & 255, color & 255];
      const errors = chosen.map((value, c) => (pixels[at + c]! - value) * 0.8);
      pixels.set(chosen, at);
      if (x < width - 1) spread(x + 1, y, 7 / 16, errors);
      if (y < height - 1) {
        if (x > 0) spread(x - 1, y + 1, 3 / 16, errors);
        spread(x, y + 1, 5 / 16, errors);
        if (x < width - 1) spread(x + 1, y + 1, 1 / 16, errors);
      }
    }
  }
  for (let at = 0; at < count * 4; at += 4) {
    if (!pixels[at + 3]) continue;
    const original = ORIGINAL.get((pixels[at]! << 16) | (pixels[at + 1]! << 8) | pixels[at + 2]!);
    if (original !== undefined) pixels.set([(original >> 16) & 255, (original >> 8) & 255, original & 255], at);
  }
  // COROS draws the ring at every size; its coverage is recorded for the memory-in-pixel screens.
  const ring = width === height ? mipRingCover(width) : null;
  if (ring) {
    const cover = (index: number, amount: number) => {
      const at = index * 4;
      for (let c = 0; c < 3; c++) pixels[at + c] = aggLerp(pixels[at + c]!, 0, amount);
      pixels[at + 3] = pixels[at + 3]! + amount - aggMultiply(pixels[at + 3]!, amount);
    };
    ring.cover.forEach((amount, index) => { if (amount) cover(index, amount); });
    for (const [index, amount] of ring.again) cover(index, amount);
  }
  return to2222({ width, height, data: pixels });
}

/**
 * Some pixel is visible, and every pixel that isn't fully transparent has its color and alpha on the
 * four memory-in-pixel levels (0, 85, 170, 255): a background decoded from a compiled memory-in-pixel
 * face (an official face opened in the editor, say). `to2222` turns it back into the very bytes it came
 * from; it already has COROS's edge ring, which drawn again would change about 1,000 edge pixels. Art
 * drawn for the face has anti-aliased edges and in-between colors, so it still gets the treatment, as
 * does a fully transparent background (COROS gives it just the ring).
 */
export function onMipLevels(image: RgbaImage): boolean {
  const data = image.data, end = image.width * image.height * 4;
  let visible = false;
  for (let at = 0; at < end; at += 4) {
    if (data[at + 3] === 0) continue;
    if (data[at]! % 85 || data[at + 1]! % 85 || data[at + 2]! % 85 || data[at + 3]! % 85) return false;
    visible = true;
  }
  return visible;
}

/** RLE is chosen from the first frame and applied to all, as for LUT blocks. */
function mipBlock(frames: Uint8Array[], width: number, height: number): Buffer {
  const useRle = cbzCompress(frames[0]!).length < frames[0]!.length;
  const parts = frames.map(frame => useRle ? cbzCompress(frame) : Buffer.from(frame));
  const header = Buffer.alloc(10 + (frames.length + 1) * 2);
  header.writeUInt16LE(width & 0xffff, 0); header.writeUInt16LE(height & 0xffff, 2);
  header[4] = useRle ? 2 : 0; header[5] = MIP_EXPORTER_FLAG; header[6] = frames.length; header[7] = 0;
  let end = 0;
  parts.forEach((part, i) => { end += part.length; header.writeUInt16LE(end & 0xffff, 10 + (i + 1) * 2); });
  return Buffer.concat([header, ...parts]);
}

/**
 * One memory-in-pixel image. Backgrounds get COROS's photo treatment over `background` (the
 * face's `bg_color`); thumbnails and everything else are rounded, as COROS does, or with
 * `smoothEdges` (experimental) sprites get `smoothEdge` at their soft edges.
 */
export function encodeMipImageBlock(image: RgbaImage, inside: InsideType = InsideType.Normal, background = 0, smoothEdges = false): Buffer {
  const frame = inside === InsideType.Background ? mipBackground(image, background) : to2222(image, smoothEdges && inside === InsideType.Normal);
  return mipBlock([frame], image.width, image.height);
}

export function encodeMipFramesBlock(images: RgbaImage[], smoothEdges = false): Buffer {
  if (!images.length) throw new Error("A frame list needs at least one image.");
  if (images.length > 255) throw new Error("A frame list holds at most 255 images.");
  return mipBlock(images.map(image => to2222(image, smoothEdges)), images[0]!.width, images[0]!.height);
}

/**
 * An animation's frames as one memory-in-pixel block that fits its 64 KB of u16 offsets, fitted by
 * `planMipAnimation` (margin cut off, then frames left out). `x`, `y` say how far the picture moved,
 * so its position follows. Undefined when a single frame is already too large.
 */
export function fitMipAnimation(images: RgbaImage[], delays: number[], smoothEdges = false): { block: Buffer; delays: number[]; x: number; y: number; capped: boolean } | undefined {
  const width = images[0]!.width, height = images[0]!.height;
  const plan = planMipAnimation(images.map(image => to2222(image, smoothEdges)), width, height, delays);
  return plan && { block: mipBlock(plan.frames, plan.width, plan.height), delays: plan.delays, x: plan.x, y: plan.y, capped: plan.capped };
}

/** Frame data past 64 KB, whose u16 ends COROS truncates, so the watch would misread the block. */
export function mipBlockOverflows(block: Buffer): boolean {
  // A hand's rotation table is addressed with u32 offsets. Only its base frame has a u16 end, and
  // when that end wrapped the table is not found where the end points, so the length check applies.
  if (hasMipRotationTable(block, 0) !== false) return false;
  return block.length - 10 - (block[6]! + 1) * 2 > 0xffff;
}

// --- Memory-in-pixel analog hands -------------------------------------------

/**
 * Older memory-in-pixel firmware (VERTIX 2/2S, APEX 2/2 Pro, PACE 3, PACE 2, APEX Pro, VERTIX)
 * does not rotate a hand. Its blitter (B19S 3.2206.0 at 0x100954f0) takes `(angle % 90) / 6`:
 * step 0 draws the base image, flipped or turned a quarter for 90/180/270; steps 1–14 skip the
 * base frame's data and read a table of pre-rotated copies right after it. Without the table those
 * angles read whatever follows the block and the hands vanish. NOMAD, APEX 4 and the AMOLED
 * watches rotate the base image themselves and never read the table, so it costs them nothing.
 *
 * The table is 15 records of 10 bytes, `u16 width, u16 height, u32 offset from the table's start,
 * u16 rows`, for 6°, 12° … 84° clockwise, then `{0, 0, end, 0}`. Each copy is centred on the pivot
 * by its full `width` × `height`, but only its first `rows` rows are stored: trailing transparent
 * rows are dropped. It is RLE'd like the base frame (the blitter reads the block's compression
 * byte for every copy), and a copy of more than 308 rows is not drawn. COROS's MIP exporter
 * (`ExportBin(…, 0)`) writes the same layout with looser canvases; the firmware only needs the
 * picture centred on the pivot.
 */
const MIP_HAND_STEPS = 14, MIP_HAND_RECORD = 10;
/** The blitter skips a copy whose stored rows reach 0x134 (`rows - 1 >= 0x134`). */
export const MIP_HAND_MAX_ROWS = 0x134;

/** The image with equal transparent margins cut from opposite sides, so its centre (the pivot) stays put. */
function cropAroundCentre(image: RgbaImage): RgbaImage {
  const { width, height, data } = image;
  let top = height, bottom = -1, left = width, right = -1;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    if (data[(y * width + x) * 4 + 3]! < 64) continue;
    if (y < top) top = y; if (y > bottom) bottom = y; if (x < left) left = x; if (x > right) right = x;
  }
  if (bottom < 0) return image;
  // Cut what both sides can spare, then keep within the rows the blitter draws (same parity, so the centre stays).
  let cutY = Math.min(top, height - 1 - bottom), cutX = Math.min(left, width - 1 - right);
  if (height - 2 * cutY > MIP_HAND_MAX_ROWS) cutY = Math.ceil((height - MIP_HAND_MAX_ROWS) / 2);
  if (width - 2 * cutX > MIP_HAND_MAX_ROWS) cutX = Math.ceil((width - MIP_HAND_MAX_ROWS) / 2);
  if (!cutX && !cutY) return image;
  const w = width - 2 * cutX, h = height - 2 * cutY, out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) out.set(data.subarray(((y + cutY) * width + cutX) * 4, ((y + cutY) * width + cutX + w) * 4), y * w * 4);
  return { width: w, height: h, data: out };
}

/**
 * `image` turned `degrees` clockwise about its centre, bilinear over premultiplied colour, on the
 * smallest even canvas (at most 308 square) that holds it centred where the firmware centres it:
 * the base image's top-left goes to pivot − ⌊size / 2⌋, so its centre sits half a pixel past the
 * pivot when a side is odd, and every copy keeps that same point.
 */
export function rotateHand(image: RgbaImage, degrees: number): RgbaImage {
  const { width: W, height: H, data } = image;
  const radians = degrees * Math.PI / 180, cos = Math.cos(radians), sin = Math.sin(radians);
  const fx = (W % 2) / 2, fy = (H % 2) / 2;
  // Half-extents of the visible pixels' corners once turned.
  let reachX = 0, reachY = 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (!data[(y * W + x) * 4 + 3]) continue;
    for (const [cx, cy] of [[x, y], [x + 1, y], [x, y + 1], [x + 1, y + 1]] as const) {
      const sx = cx - W / 2, sy = cy - H / 2;
      reachX = Math.max(reachX, Math.abs(sx * cos - sy * sin));
      reachY = Math.max(reachY, Math.abs(sx * sin + sy * cos));
    }
  }
  const limit = MIP_HAND_MAX_ROWS / 2;
  const halfW = Math.min(limit, Math.ceil(reachX + fx) + 1), halfH = Math.min(limit, Math.ceil(reachY + fy) + 1);
  const width = 2 * halfW, height = 2 * halfH, out = new Uint8Array(width * height * 4);
  const premultiplied = new Float64Array(W * H * 4);
  for (let i = 0; i < W * H * 4; i += 4) {
    const a = data[i + 3]!;
    premultiplied[i] = data[i]! * a / 255; premultiplied[i + 1] = data[i + 1]! * a / 255; premultiplied[i + 2] = data[i + 2]! * a / 255; premultiplied[i + 3] = a;
  }
  const sample = new Float64Array(4);
  const at = (x: number, y: number, weight: number) => {
    if (x < 0 || y < 0 || x >= W || y >= H || !weight) return;
    const i = (y * W + x) * 4;
    for (let c = 0; c < 4; c++) sample[c] += premultiplied[i + c]! * weight;
  };
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const dx = x + 0.5 - halfW - fx, dy = y + 0.5 - halfH - fy;
    // Undo the clockwise turn to find the source point, in pixel-centre coordinates.
    const sx = dx * cos + dy * sin + W / 2 - 0.5, sy = -dx * sin + dy * cos + H / 2 - 0.5;
    const x0 = Math.floor(sx), y0 = Math.floor(sy), tx = sx - x0, ty = sy - y0;
    sample.fill(0);
    at(x0, y0, (1 - tx) * (1 - ty)); at(x0 + 1, y0, tx * (1 - ty)); at(x0, y0 + 1, (1 - tx) * ty); at(x0 + 1, y0 + 1, tx * ty);
    const alpha = sample[3]!, o = (y * width + x) * 4;
    if (alpha <= 0) continue;
    for (let c = 0; c < 3; c++) out[o + c] = Math.min(255, Math.round(sample[c]! * 255 / alpha));    out[o + 3] = Math.min(255, Math.round(alpha));
  }
  return { width, height, data: out };
}

/** Rows up to the last one with a visible pixel (alpha bits below 3). */
function storedRows(pixels: Uint8Array, width: number, height: number): number {
  for (let y = height - 1; y >= 0; y--) for (let x = 0; x < width; x++) if (pixels[y * width + x]! >> 6 !== 3) return y + 1;
  return 0;
}

/**
 * An analog hand for memory-in-pixel watches: the base image (cropped evenly around its centre)
 * as an ordinary one-frame block, always RLE'd, then the table of pre-rotated copies the older
 * firmware draws between the quarter hours (see `MIP_HAND_STEPS`).
 */
export function encodeMipHandBlock(source: RgbaImage, smoothEdges = false): Buffer {
  const image = cropAroundCentre(source);
  const base = cbzCompress(to2222(image, smoothEdges));
  const header = Buffer.alloc(14);
  header.writeUInt16LE(image.width & 0xffff, 0); header.writeUInt16LE(image.height & 0xffff, 2);
  header[4] = 2; header[5] = MIP_EXPORTER_FLAG; header[6] = 1; header[7] = 0;
  header.writeUInt16LE(base.length & 0xffff, 12);
  const table = Buffer.alloc((MIP_HAND_STEPS + 1) * MIP_HAND_RECORD), copies: Buffer[] = [];
  let offset = table.length;
  for (let step = 1; step <= MIP_HAND_STEPS; step++) {
    const turned = rotateHand(image, step * 6), pixels = to2222(turned, smoothEdges);
    const rows = storedRows(pixels, turned.width, turned.height);
    const copy = cbzCompress(pixels.subarray(0, rows * turned.width));
    const record = (step - 1) * MIP_HAND_RECORD;
    table.writeUInt16LE(turned.width, record); table.writeUInt16LE(turned.height, record + 2);
    table.writeUInt32LE(offset, record + 4); table.writeUInt16LE(rows, record + 8);
    copies.push(copy); offset += copy.length;
  }
  table.writeUInt32LE(offset, MIP_HAND_STEPS * MIP_HAND_RECORD + 4);
  return Buffer.concat([header, base, table, ...copies]);
}

/**
 * The end of the rotation table and copies after a one-frame memory-in-pixel block at `at`, or
 * false when none follows (`readBitmapBlockAt` and the layout scan step over it).
 */
export function hasMipRotationTable(buffer: Buffer, at: number): number | false {
  if (at + 14 > buffer.length || buffer[at + 5] !== MIP_EXPORTER_FLAG || buffer[at + 6] !== 1 || buffer[at + 7] !== 0) return false;
  const table = at + 14 + buffer.readUInt16LE(at + 12), size = (MIP_HAND_STEPS + 1) * MIP_HAND_RECORD;
  if (table + size > buffer.length) return false;
  let previous = size;
  for (let step = 0; step < MIP_HAND_STEPS; step++) {
    const record = table + step * MIP_HAND_RECORD, start = buffer.readUInt32LE(record + 4);
    if (start !== previous || buffer.readUInt16LE(record + 8) > buffer.readUInt16LE(record + 2)) return false;
    previous = buffer.readUInt32LE(record + MIP_HAND_RECORD + 4);
    if (previous < start) return false;
  }
  const last = table + MIP_HAND_STEPS * MIP_HAND_RECORD;
  if (buffer.readUInt16LE(last) || buffer.readUInt16LE(last + 2) || buffer.readUInt16LE(last + 8) || table + previous > buffer.length) return false;
  return table + previous;
}
