// A watch face as a round picture: the home page's thumbnails (a project's saved preview or a template's COROS
// picture) and the editor's live drawing, which the engine renders at the 800 master (studioFace.ts). `over` is drawn
// inside the round dial on top of the picture (the editor's drag frames).
import { useLayoutEffect, useRef, type ReactNode } from "react";
import { t } from "@/lib/i18n";

/** Copy the editor's finished frame before paint. No PNG encoding, decoding or data URL on live ticks. */
export function FaceCanvas({ frame, size = frame.width }: { frame: HTMLCanvasElement; size?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const ctx = ref.current?.getContext("2d", { colorSpace: "display-p3" });
    if (!ctx) return;
    ctx.globalCompositeOperation = "copy";
    ctx.drawImage(frame, 0, 0, size, size);
  }, [frame, size]);
  return <canvas className="st-face-img" ref={ref} width={size} height={size} aria-hidden="true" />;
}

export function FaceView({ src, size, label, over, children }: {
  src?: string | HTMLCanvasElement | null; size: number; label?: string; over?: ReactNode; children?: ReactNode;
}) {
  return (
    <div className="st-face" style={{ width: size, height: size }} role="img" aria-label={label ?? t("Watch face")}>
      <div className="st-dial">
        {src && typeof src !== "string" ? <FaceCanvas frame={src} size={Math.min(src.width, Math.ceil(size * devicePixelRatio))} />
          : src ? <img className="st-face-img" src={src} alt="" loading="lazy" draggable={false} /> : null}
        {over}
      </div>
      {children}
    </div>
  );
}
