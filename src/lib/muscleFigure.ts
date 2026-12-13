// The 3D muscle figure's data, pure: which of its meshes a workout lights and how hard, how to frame it, and the
// figure itself read out of its GLB (public/models/MuscleFigure.glb, the phone apps' MuscleFigure built by
// C-LINK/scripts/muscle-figure/build_figure.py). Reading it is a small JSON header and typed-array views over the
// binary chunk: no copying, so it's quick enough for the screen thread.
import { MUSCLE_LEVELS } from "@/lib/activityDetail";

/** The figure's muscle groups, named as its meshes are and as gymMuscles.json names muscles. */
export const FIGURE_GROUPS = [
  "chest", "shoulders", "biceps", "triceps", "forearms", "abs", "obliques", "traps", "lats", "upperBack", "lowerBack",
  "glutes", "abductors", "quads", "hamstrings", "adductors", "calves",
] as const;
export type FigureGroup = (typeof FIGURE_GROUPS)[number];
const GROUPS = new Set<string>(FIGURE_GROUPS);
const LOWER = new Set<string>(["glutes", "abductors", "quads", "hamstrings", "adductors", "calves"]);

/**
 * Each worked group's level, 1 (light) to 5 (hammered), on the same scale as the muscles' titles (MUSCLE_LEVELS).
 * Groups not worked, or not on the figure, are left out.
 */
export function figureLevels(muscles: readonly { key?: string; sets: number }[]): Partial<Record<FigureGroup, number>> {
  const out: Partial<Record<FigureGroup, number>> = {};
  for (const m of muscles) {
    if (!m.key || !GROUPS.has(m.key)) continue;
    const at = MUSCLE_LEVELS.findIndex((l) => m.sets >= l.from);
    if (at >= 0) out[m.key as FigureGroup] = Math.max(out[m.key as FigureGroup] ?? 0, MUSCLE_LEVELS.length - at);
  }
  return out;
}

/**
 * How the figure is framed: head to thighs close up when the work was in the upper body, the whole figure when the
 * legs did a good share of it (any lower-body group among the most worked, at Moderate or more).
 */
export function figureFraming(levels: Partial<Record<FigureGroup, number>>): "upper" | "whole" {
  const worked = Object.entries(levels).sort((a, b) => (b[1] ?? 0) - (a[1] ?? 0));
  const top = worked[0]?.[1] ?? 0;
  return worked.some(([g, l]) => LOWER.has(g) && (l ?? 0) >= 2 && (l ?? 0) >= top - 1) ? "whole" : "upper";
}

/** Groups mostly seen from behind; the rest are seen from the front. */
const BACK = new Set<string>(["traps", "lats", "upperBack", "lowerBack", "glutes", "hamstrings", "calves", "triceps"]);

/**
 * The way the figure rests, in radians about its vertical axis: three-quarters from the front, or from behind when
 * the muscles worked hardest are mostly on its back (a deadlift or hamstring day), so they're what shows.
 */
export function figureRest(levels: Partial<Record<FigureGroup, number>>): number {
  let back = 0, front = 0;
  for (const [g, l] of Object.entries(levels)) {
    const weight = (l ?? 0) ** 2;
    if (BACK.has(g)) back += weight; else front += weight;
  }
  return back > front ? Math.PI - 0.45 : 0.3;
}

/** Shoulders and hips: a close band across a wide, short box (Coach's strength card), centred on that half of the body. */
export type FigureFraming = "torso" | "upper" | "legs" | "whole" | "shoulders" | "hips";

/**
 * What the figure shows: a colour (0xRRGGBB) for each group lit, the others plain; how much each lit group glows
 * (0 to 1 of its own colour); how it's framed; and which way it rests (figureRest).
 */
export interface FigurePaint {
  colours: Partial<Record<FigureGroup, number>>;
  glow?: Partial<Record<FigureGroup, number>>;
  framing: FigureFraming;
  rest: number;
}

/** A workout's load, light to hammered: the hero's copper scale (strength.css, .sg-wo-key). */
export const LOAD_COLOURS = [0x5a3a28, 0x7a4428, 0xa0552a, 0xc8662c, 0xec8a3a] as const;

/**
 * A workout on the figure: each worked group in its load's copper, the hammered ones glowing a little. Head to
 * thighs for upper-body work; for a leg day head to shins, or all of it when the calves worked.
 */
export function workoutPaint(muscles: readonly { key?: string; sets: number }[]): FigurePaint {
  const levels = figureLevels(muscles);
  const colours: Partial<Record<FigureGroup, number>> = {}, glow: Partial<Record<FigureGroup, number>> = {};
  for (const [g, l] of Object.entries(levels) as [FigureGroup, number][]) {
    colours[g] = LOAD_COLOURS[l - 1];
    glow[g] = l >= 5 ? 0.16 : 0.05;
  }
  const framing = figureFraming(levels);
  return { colours, glow, framing: framing === "whole" && !levels.calves ? "legs" : framing, rest: figureRest(levels) };
}

/**
 * A suggested workout on the figure, as a workout's own would show: closer in (the torso, chin to thighs) when it's
 * for the upper body, since the hero has room for it, and square on.
 */
export function suggestionPaint(muscles: readonly { key?: string; sets: number }[]): FigurePaint {
  const paint = workoutPaint(muscles);
  // Square on, front or back, as the drawn torso was: turned, the close up runs off the card's edge.
  const rest = paint.rest > Math.PI / 2 ? Math.PI : 0;
  return { ...paint, framing: paint.framing === "upper" ? "torso" : paint.framing, rest };
}

/** The figure's group for a muscle's English title, as the phone names them ("Upper back" → upperBack); else null. */
export function groupOfTitle(title: string): FigureGroup | null {
  const key = title.trim().toLowerCase().replace(/\s+(\w)/g, (_, c: string) => c.toUpperCase());
  return GROUPS.has(key) ? (key as FigureGroup) : null;
}

/**
 * How ready each muscle is, on the whole figure from the front: ready ones in a quiet green, so the ones still
 * recovering (violet) and overdue (amber) are what stand out. The legend's hues, deeper on the dark look.
 */
export function readinessPaint(muscles: readonly { name: string; state: "ready" | "recovering" | "overdue" }[], dark: boolean): FigurePaint {
  const hue = dark
    ? { ready: 0x2b7a64, recovering: 0x8f7dff, overdue: 0xe6a93a }
    : { ready: 0x6dbba0, recovering: 0x7565ea, overdue: 0xd9951a };
  const colours: Partial<Record<FigureGroup, number>> = {}, glow: Partial<Record<FigureGroup, number>> = {};
  for (const m of muscles) {
    const g = groupOfTitle(m.name);
    if (!g) continue;
    colours[g] = hue[m.state];
    glow[g] = m.state === "ready" ? 0 : 0.08;
  }
  return { colours, glow, framing: "whole", rest: 0.3 };
}

/**
 * The readiness colours close up on the half of the body carrying the most fatigue (0 to 100 a muscle), turned to the
 * side it's mostly on: Coach's strength card.
 */
export function fatiguePaint(muscles: readonly { name: string; state: "ready" | "recovering" | "overdue"; fatigue: number }[], dark: boolean): FigurePaint {
  const levels: Partial<Record<FigureGroup, number>> = {};
  for (const m of muscles) {
    const g = groupOfTitle(m.name);
    if (g) levels[g] = Math.max(levels[g] ?? 0, m.fatigue / 25);
  }
  let lower = 0, upper = 0;
  for (const [g, l] of Object.entries(levels)) {
    if (LOWER.has(g)) lower += (l ?? 0) ** 2; else upper += (l ?? 0) ** 2;
  }
  return { ...readinessPaint(muscles, dark), framing: lower > upper ? "hips" : "shoulders", rest: figureRest(levels) };
}

/** One mesh of the figure: positions and normals (x, y, z each) and its triangles' corner indices. */
export interface FigureMesh { name: string; positions: Float32Array; normals: Float32Array; indices: Uint16Array | Uint32Array }

const GLB_MAGIC = 0x46546c67, JSON_CHUNK = 0x4e4f534a, BIN_CHUNK = 0x004e4942;
const FLOAT = 5126, USHORT = 5123, UINT = 5125;

interface Gltf {
  nodes: { mesh?: number; name?: string }[];
  meshes: { name?: string; primitives: { attributes: Record<string, number>; indices?: number }[] }[];
  accessors: { bufferView: number; byteOffset?: number; componentType: number; count: number; type: string }[];
  bufferViews: { byteOffset?: number; byteLength: number; byteStride?: number }[];
}

/**
 * The figure's meshes out of a GLB as build_figure.py and usdz_to_glb.py write it: one node per mesh, no transforms,
 * each mesh one primitive with POSITION, NORMAL and indices, tightly packed. Throws on anything else.
 */
export function readFigureGlb(glb: ArrayBuffer): FigureMesh[] {
  const head = new DataView(glb);
  if (glb.byteLength < 28 || head.getUint32(0, true) !== GLB_MAGIC || head.getUint32(4, true) !== 2) throw new Error("Not a glTF 2 binary");
  const jsonLength = head.getUint32(12, true);
  if (head.getUint32(16, true) !== JSON_CHUNK) throw new Error("No JSON chunk");
  const gltf = JSON.parse(new TextDecoder().decode(new Uint8Array(glb, 20, jsonLength))) as Gltf;
  const binAt = 20 + jsonLength;
  if (head.getUint32(binAt + 4, true) !== BIN_CHUNK) throw new Error("No binary chunk");
  const bin = binAt + 8;

  const view = (index: number, type: string, components: readonly number[]) => {
    const a = gltf.accessors[index];
    const bv = gltf.bufferViews[a.bufferView];
    if (a.type !== type || !components.includes(a.componentType)) throw new Error(`Accessor ${index} is ${a.componentType} ${a.type}`);
    const size = type === "VEC3" ? 3 : 1;
    const bytes = a.componentType === USHORT ? 2 : 4;
    if (bv.byteStride && bv.byteStride !== size * bytes) throw new Error(`Accessor ${index} is interleaved`);
    const at = bin + (bv.byteOffset ?? 0) + (a.byteOffset ?? 0);
    const length = a.count * size;
    if (a.componentType === FLOAT) return new Float32Array(glb, at, length);
    if (a.componentType === USHORT) return new Uint16Array(glb, at, length);
    return new Uint32Array(glb, at, length);
  };

  const out: FigureMesh[] = [];
  for (const node of gltf.nodes) {
    if (node.mesh == null) continue;
    const mesh = gltf.meshes[node.mesh];
    const [p] = mesh.primitives;
    if (p.attributes.POSITION == null || p.attributes.NORMAL == null || p.indices == null) throw new Error(`Mesh ${mesh.name} is missing data`);
    out.push({
      name: node.name ?? mesh.name ?? "idle",
      positions: view(p.attributes.POSITION, "VEC3", [FLOAT]) as Float32Array,
      normals: view(p.attributes.NORMAL, "VEC3", [FLOAT]) as Float32Array,
      indices: view(p.indices, "SCALAR", [USHORT, UINT]) as Uint16Array | Uint32Array,
    });
  }
  return out;
}

/**
 * Where the figure stands: its middle across (it turns about that) and depth, from the muscles only (the bones'
 * hands reach a little further out on one side), and how far it reaches from that middle at any turn.
 */
export function figureExtent(meshes: readonly FigureMesh[]): { x: number; z: number; reach: number; top: number } {
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity, top = -Infinity;
  for (const m of meshes) {
    for (let i = 0; i < m.positions.length; i += 3) {
      top = Math.max(top, m.positions[i + 1]);
      if (m.name === "bones") continue;
      minX = Math.min(minX, m.positions[i]); maxX = Math.max(maxX, m.positions[i]);
      minZ = Math.min(minZ, m.positions[i + 2]); maxZ = Math.max(maxZ, m.positions[i + 2]);
    }
  }
  const x = (minX + maxX) / 2, z = (minZ + maxZ) / 2;
  let reach = 0;
  for (const m of meshes) for (let i = 0; i < m.positions.length; i += 3) reach = Math.max(reach, Math.hypot(m.positions[i] - x, m.positions[i + 2] - z));
  return { x, z, reach, top };
}
