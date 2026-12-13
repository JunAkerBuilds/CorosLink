"use client";
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import {
  AmbientLight, BufferAttribute, BufferGeometry, Color, DirectionalLight, Group, Mesh, MeshStandardMaterial, NoToneMapping,
  PerspectiveCamera, Scene, SRGBColorSpace, WebGLRenderer,
} from "three";
import { t } from "@/lib/i18n";
import { figureExtent, readFigureGlb, type FigureFraming, type FigurePaint } from "@/lib/muscleFigure";
import { useTheme } from "@/lib/theme";
import "./MuscleFigure3D.css";

/**
 * The 3D muscle figure, its groups coloured as `paint` says (workoutPaint, readinessPaint; `lightPaint` for the
 * light look when it differs). Turn it by moving the mouse across it, by dragging, or with the arrow keys. It draws
 * only when something changes, at the screen's own pixel density, filling its positioned parent. Loaded on demand
 * (three.js is in this file's chunk); `fallback` shows if the computer can't draw WebGL.
 */
export default function MuscleFigure3D({ paint, lightPaint, label, fallback }: {
  paint: FigurePaint; lightPaint?: FigurePaint; label: string; fallback?: ReactNode;
}) {
  const { theme } = useTheme();
  const shown = theme === "dark" ? paint : (lightPaint ?? paint);
  const box = useRef<HTMLDivElement>(null);
  const stage = useRef<Stage | null>(null);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [deg, setDeg] = useState(0);
  const drag = useRef<{ x: number; angle: number; pointer: number } | null>(null);

  // The renderer and scene, once per figure on the page.
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    let gone = false;
    let made: Stage | null = null;
    loadFigure().then((figure) => {
      if (gone) return;
      try { made = makeStage(el, figure); } catch { setFailed(true); return; }
      stage.current = made;
      made.canvas.addEventListener("webglcontextlost", () => setFailed(true));
      setReady(true);
    }, () => { if (!gone) setFailed(true); });
    return () => { gone = true; made?.dispose(); stage.current = null; };
  }, []);

  // Colours, framing and size, whenever they change.
  useEffect(() => {
    const s = stage.current;
    if (!s || !ready) return;
    s.paint(shown, theme === "dark");
    s.frame(shown.framing);
    s.rest(shown.rest);
    const fit = new ResizeObserver(() => s.resize());
    fit.observe(s.canvas.parentElement!);
    s.resize();
    return () => fit.disconnect();
  }, [ready, shown, theme]);

  // Angles are from the way it rests.
  const turnTo = (angle: number) => {
    stage.current?.turn(angle);
    setDeg(Math.round((((angle * 180) / Math.PI) % 360 + 360) % 360));
  };
  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    drag.current = { x: e.clientX, angle: stage.current?.target ?? 0, pointer: e.pointerId };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const held = drag.current;
    // A drag across the figure's width turns it most of the way round; hovering looks it over from side to side.
    if (held && held.pointer === e.pointerId) turnTo(held.angle + ((e.clientX - held.x) / rect.width) * Math.PI * 1.6);
    else if (e.pointerType === "mouse") turnTo(((e.clientX - rect.left) / rect.width - 0.5) * Math.PI * 0.9);
  };
  const release = (e: PointerEvent<HTMLDivElement>) => { if (drag.current?.pointer === e.pointerId) drag.current = null; };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const now = stage.current?.target ?? 0;
    if (e.key === "ArrowRight") turnTo(now + Math.PI / 6);
    else if (e.key === "ArrowLeft") turnTo(now - Math.PI / 6);
    else if (e.key === "Home") turnTo(0);
    else return;
    e.preventDefault();
  };

  if (failed) return <>{fallback ?? null}</>;
  return (
    <div
      ref={box}
      className="mf3"
      data-framing={shown.framing}
      data-ready={ready ? "" : undefined}
      role="img"
      aria-roledescription={t("turntable figure")}
      aria-label={`${label} ${t("Turned {deg}°. Left and right arrow keys turn it.", { deg })}`}
      tabIndex={0}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={release}
      onPointerCancel={release}
      onPointerLeave={(e) => { if (e.pointerType === "mouse" && !drag.current) turnTo(0); }}
      onKeyDown={onKeyDown}
    />
  );
}

// ---------------------------------------------------------------------------------------------------------- scene

const LOOK = { dark: { bones: 0x14181b, idle: 0x181d21 }, light: { bones: 0xb0b8bf, idle: 0x9ca5ac } };
const FOV = 24;
/** The width to height the torso close up is framed for: its box on a wide card (strength.css .sg-hero-3d). */
const TORSO_ASPECT = 0.88;
/** How much of the figure, in metres, the shoulders and hips bands show across the box. */
const BAND_WIDTH = { shoulders: 0.8, hips: 0.6 };

interface Figure { meshes: { name: string; geometry: BufferGeometry }[]; extent: ReturnType<typeof figureExtent> }
let figurePromise: Promise<Figure> | null = null;

/** The figure's geometry, read once and kept for every page that shows it. */
function loadFigure(): Promise<Figure> {
  figurePromise ??= fetch("/models/MuscleFigure.glb")
    .then((r) => { if (!r.ok) throw new Error(`MuscleFigure.glb: ${r.status}`); return r.arrayBuffer(); })
    .then((glb) => {
      const read = readFigureGlb(glb);
      return {
        extent: figureExtent(read),
        meshes: read.map((m) => {
          const geometry = new BufferGeometry();
          geometry.setAttribute("position", new BufferAttribute(m.positions, 3));
          geometry.setAttribute("normal", new BufferAttribute(m.normals, 3));
          geometry.setIndex(new BufferAttribute(m.indices, 1));
          return { name: m.name, geometry };
        }),
      };
    });
  figurePromise.catch(() => { figurePromise = null; });
  return figurePromise;
}

interface Stage {
  canvas: HTMLCanvasElement;
  /** The angle it's turning towards, in radians. */
  target: number;
  paint(paint: FigurePaint, dark: boolean): void;
  frame(framing: FigureFraming): void;
  /** Where angle 0 points: the way it rests. */
  rest(angle: number): void;
  resize(): void;
  turn(angle: number): void;
  dispose(): void;
}

function makeStage(host: HTMLElement, figure: Figure): Stage {
  const renderer = new WebGLRenderer({ antialias: true, alpha: true, powerPreference: "low-power" });
  renderer.outputColorSpace = SRGBColorSpace;
  renderer.toneMapping = NoToneMapping;
  renderer.setClearColor(0x000000, 0);
  const canvas = renderer.domElement;
  host.appendChild(canvas);

  const scene = new Scene();
  const camera = new PerspectiveCamera(FOV, 1, 0.1, 20);
  // The figure turns about its own middle: `body` turns, the meshes inside are moved so that middle is its axis.
  const body = new Group();
  const centred = new Group();
  centred.position.set(-figure.extent.x, 0, -figure.extent.z);
  body.add(centred);
  scene.add(body);
  const materials = new Map<string, MeshStandardMaterial>();
  for (const m of figure.meshes) {
    const material = new MeshStandardMaterial({ metalness: 0 });
    materials.set(m.name, material);
    centred.add(new Mesh(m.geometry, material));
  }
  // The rendered figures' lights: soft all round, a key from the upper right, a fill from the left, a rim behind.
  scene.add(new AmbientLight(0xffffff, 1));
  for (const [x, y, z, power] of [[1.6, 2.6, 3.2, 3.6], [-2.2, 1.2, 1.6, 1.5], [0.4, 1.8, -3.0, 2.8], [-1.2, 2.4, -2.6, 1.4]] as const) {
    const light = new DirectionalLight(0xffffff, power);
    light.position.set(x, y, z);
    light.target.position.set(0, 1, 0);
    scene.add(light, light.target);
  }

  let framing: FigureFraming = "upper";
  let angle = 0, target = 0, base = 0, frameId = 0;
  const reduce = matchMedia("(prefers-reduced-motion: reduce)");
  const draw = () => renderer.render(scene, camera);
  const step = () => {
    frameId = 0;
    angle += (target - angle) * 0.2;
    if (Math.abs(target - angle) < 0.002) angle = target;
    body.rotation.y = base + angle;
    draw();
    if (angle !== target) frameId = requestAnimationFrame(step);
  };
  const place = () => {
    const { clientWidth: w, clientHeight: h } = host;
    if (!w || !h) return;
    const aspect = w / h;
    const half = Math.tan(((FOV / 2) * Math.PI) / 180);
    const top = figure.extent.top;
    // Shoulders and hips: a band of the figure across the box's width (the shoulders fill about two thirds of it;
    // the hips' band is narrower, so the hands hanging beside them stay out), centred on the shoulder blades or hips.
    if (framing === "shoulders" || framing === "hips") {
      const span = BAND_WIDTH[framing] / aspect, middle = framing === "shoulders" ? 1.42 : 0.8;
      camera.aspect = aspect;
      camera.position.set(0, middle + span * 0.1, span / 2 / half);
      camera.lookAt(0, middle, 0);
      camera.updateProjectionMatrix();
      return;
    }
    // Torso: chin to upper thighs (matches the rendered push close-up). Upper: head to mid-thigh, cut by the card's
    // edge. Legs: head to shins. Whole: head to feet (feet start at ~0.06 m), wide enough for a hand held out.
    const [low, high] = framing === "whole" ? [0.03, top + 0.03] : framing === "legs" ? [0.34, top + 0.04]
      : framing === "torso" ? [0.69, 1.69] : [0.72, top + 0.03];
    // The torso close up (the suggested workout's hero) in a box taller than the shape it's framed for, as on a
    // narrow card stretched tall, keeps that shape's scale and top edge and shows more of the figure below, instead
    // of growing until only an arm shows.
    const span = framing === "whole" ? Math.max(high - low, (2 * figure.extent.reach * 1.04) / aspect)
      : framing === "torso" ? (high - low) * Math.max(1, TORSO_ASPECT / aspect) : high - low;
    const middle = framing === "torso" ? high - span / 2 : (low + high) / 2;
    const distance = span / 2 / half;
    camera.aspect = aspect;
    camera.position.set(0, middle + (framing === "whole" ? 0 : span * 0.1), distance);
    camera.lookAt(0, middle, 0);
    camera.updateProjectionMatrix();
  };

  return {
    canvas,
    get target() { return target; },
    paint(paint, dark) {
      const look = dark ? LOOK.dark : LOOK.light;
      for (const [name, material] of materials) {
        const colour = (paint.colours as Record<string, number | undefined>)[name];
        if (colour != null) {
          material.color.setHex(colour);
          material.emissive.setHex(colour).multiplyScalar((paint.glow as Record<string, number | undefined> | undefined)?.[name] ?? 0);
          material.roughness = 0.3;
        } else {
          material.color.setHex(name === "bones" ? look.bones : look.idle);
          material.emissive.set(new Color(0x000000));
          material.roughness = name === "bones" ? 0.26 : 0.28;
        }
      }
      draw();
    },
    frame(next) { framing = next; place(); draw(); },
    rest(next) { base = next; body.rotation.y = base + angle; draw(); },
    resize() {
      const { clientWidth: w, clientHeight: h } = host;
      if (!w || !h) return;
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 3));
      renderer.setSize(w, h, false);
      place();
      draw();
    },
    turn(next) {
      target = next;
      if (reduce.matches) { angle = target; body.rotation.y = base + angle; draw(); return; }
      if (!frameId) frameId = requestAnimationFrame(step);
    },
    dispose() {
      if (frameId) cancelAnimationFrame(frameId);
      for (const m of materials.values()) m.dispose();
      renderer.dispose();
      canvas.remove();
    },
  };
}
