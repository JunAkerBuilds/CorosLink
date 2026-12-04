#!/bin/zsh
# Renders the Strength screens' muscle figures into public/img: figure-upper (a 12-frame turntable strip,
# head to thighs, 1056×1200 a frame, for a 370×420 box), figure-turn (12 frames, 600×1500, for a 220×550 box) and figure-push (the torso close up), each in a light and a dark look.
#   scripts/figures/render.sh [path to MuscleFigure.usdz, default ../C-LINK/CorosLinkFaces/Resources/MuscleFigure.usdz]
set -e
cd "${0:A:h}/../.."
usdz=${1:-../C-LINK/CorosLinkFaces/Resources/MuscleFigure.usdz}
tmp=$(mktemp -d)
swift scripts/figures/render.swift "$usdz" "$tmp"
python3 -I - "$tmp" public/img <<'PY'
import glob, sys
from PIL import Image
src, out = sys.argv[1], sys.argv[2]
for name in ("upper", "turn", "push"):
    for look in ("light", "dark"):
        frames = [Image.open(f) for f in sorted(glob.glob(f"{src}/{name}-{look}-*.png"))]
        w, h = frames[0].size
        strip = Image.new("RGBA", (w * len(frames), h))
        for k, frame in enumerate(frames):
            strip.paste(frame, (w * k, 0))
        strip.save(f"{out}/figure-{name}-{look}.webp", "WEBP", quality=86, method=6)
PY
rm -rf "$tmp"
ls -l public/img/figure-*.webp
