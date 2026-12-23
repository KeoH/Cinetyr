#!/usr/bin/env python3
"""Generates Cinetyr PNG and ICO desktop icons using Pillow (zero external binaries)."""

from pathlib import Path
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "src-tauri" / "icons"
SIZE = 512


def render_master() -> Image.Image:
    img = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)

    # Rounded obsidian studio badge
    pad = 24
    draw.rounded_rectangle(
        [pad, pad, SIZE - pad, SIZE - pad],
        radius=104,
        fill=(19, 23, 34, 255),
        outline=(51, 61, 84, 255),
        width=12,
    )

    # Soft emerald-mint & warm cinema amber glow
    glow = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    gd = ImageDraw.Draw(glow)
    gd.ellipse([36, 36, 290, 290], fill=(56, 217, 169, 48))
    gd.ellipse([228, 224, 482, 478], fill=(245, 158, 11, 44))
    img = Image.alpha_composite(img, glow)
    draw = ImageDraw.Draw(img)

    # Background stacked cinema layer frame
    draw.rounded_rectangle(
        [116, 88, 424, 302],
        radius=28,
        fill=(26, 32, 48, 230),
        outline=(51, 61, 84, 255),
        width=8,
    )

    # Foreground stylized filmstrip body
    draw.rounded_rectangle(
        [86, 132, 426, 392],
        radius=34,
        fill=(13, 16, 23, 255),
        outline=(56, 217, 169, 255),
        width=12,
    )

    # Top & bottom filmstrip sprockets
    top_colors = [
        (56, 217, 169, 235),
        (43, 53, 74, 255),
        (56, 217, 169, 150),
        (43, 53, 74, 255),
        (245, 158, 11, 235),
    ]
    bot_colors = [
        (245, 158, 11, 215),
        (43, 53, 74, 255),
        (56, 217, 169, 150),
        (43, 53, 74, 255),
        (56, 217, 169, 235),
    ]
    for i, col in enumerate(top_colors):
        x0 = 120 + i * 60
        draw.rounded_rectangle([x0, 156, x0 + 32, 178], radius=6, fill=col)
    for i, col in enumerate(bot_colors):
        x0 = 120 + i * 60
        draw.rounded_rectangle([x0, 346, x0 + 32, 368], radius=6, fill=col)

    # Active cinema viewport frame
    draw.rounded_rectangle(
        [118, 196, 394, 328],
        radius=18,
        fill=(23, 29, 43, 255),
        outline=(44, 54, 77, 255),
        width=6,
    )

    # Subtle vertical playhead/cut accent line
    draw.line([(196, 200), (196, 324)], fill=(56, 217, 169, 120), width=4)

    # Amber play triangle
    play_pts = [(236, 226), (308, 262), (236, 298)]
    draw.polygon(play_pts, fill=(245, 158, 11, 255))
    draw.line([play_pts[0], play_pts[1], play_pts[2], play_pts[0]], fill=(254, 243, 199, 220), width=4, joint="curve")

    return img


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    master = render_master()
    targets = {
        "32x32.png": 32,
        "64x64.png": 64,
        "128x128.png": 128,
        "128x128@2x.png": 256,
        "icon.png": 512,
    }
    for name, px in targets.items():
        resized = master.resize((px, px), Image.Resampling.LANCZOS)
        resized.save(OUT / name, format="PNG")
    master.save(
        OUT / "icon.ico",
        format="ICO",
        sizes=[(16, 16), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)],
    )
    print(f"Generated icons in {OUT}")


if __name__ == "__main__":
    main()
