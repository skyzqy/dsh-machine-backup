"""Render the plugin's SVG icon to a GitHub-hosted raster storefront tile.

The catalog only accepts raster storefront icons (png/jpg/jpeg/webp), while the
plugin ships the SVG as its in-app icon. This redraws the same artwork at
180 px on a transparent background: a sealed archive box with a down arrow.

The gradient is computed per pixel rather than banded, and the arrow is drawn
as a filled polygon, so the tile reads cleanly at the ~96 px the storefront
actually shows.

Usage: python scripts/render-icon.py
"""
from pathlib import Path

from PIL import Image, ImageDraw

SIZE = 180
SUPERSAMPLE = 4          # draw big, downsample once: the source is vector
W = SIZE * SUPERSAMPLE
SCALE = W / 36           # the artwork is a 36x36 viewBox

OUT = Path(__file__).resolve().parent.parent / 'assets' / 'icon-180.png'

LID = (138, 163, 255, 255)         # #8AA3FF
BOX_TOP = (91, 124, 250)           # #5B7CFA
BOX_BOTTOM = (58, 86, 212)         # #3A56D4
WHITE = (255, 255, 255, 255)

# Box geometry in viewBox units.
LID_BOX = (7.0, 12.5, 29.0, 17.2)
BODY_BOX = (7.0, 17.2, 29.0, 28.5)
RADIUS = 1.5


def px(value: float) -> float:
    return value * SCALE


def gradient_body(size: tuple[int, int]) -> Image.Image:
    """Vertical BOX_TOP -> BOX_BOTTOM ramp, the height of the body only."""
    width, height = size
    layer = Image.new('RGBA', (width, height))
    pixels = layer.load()
    for y in range(height):
        t = y / max(1, height - 1)
        color = tuple(
            round(BOX_TOP[i] + (BOX_BOTTOM[i] - BOX_TOP[i]) * t) for i in range(3)
        )
        for x in range(width):
            pixels[x, y] = (*color, 255)
    return layer


def main() -> None:
    canvas = Image.new('RGBA', (W, W), (0, 0, 0, 0))

    # 1. The lid.
    lid = Image.new('RGBA', (W, W), (0, 0, 0, 0))
    ImageDraw.Draw(lid).rounded_rectangle(
        [px(LID_BOX[0]), px(LID_BOX[1]), px(LID_BOX[2]), px(LID_BOX[3])],
        radius=px(RADIUS), fill=LID,
    )
    canvas.alpha_composite(lid)

    # 2. The body as a rounded mask filled with the true gradient.
    body_mask = Image.new('L', (W, W), 0)
    ImageDraw.Draw(body_mask).rounded_rectangle(
        [px(BODY_BOX[0]), px(BODY_BOX[1]), px(BODY_BOX[2]), px(BODY_BOX[3])],
        radius=px(RADIUS), fill=255,
    )
    ramp = gradient_body((W, W))
    ramp.putalpha(body_mask)
    canvas.alpha_composite(ramp)

    draw = ImageDraw.Draw(canvas)

    # 3. Down arrow: stem plus a head, drawn as one filled polygon.
    cx, stem_w = 18.0, 2.2
    stem_top, head_top, tip_y = 18.6, 21.0, 24.4
    half_head = 2.9
    arrow = [
        (cx - stem_w / 2, stem_top),
        (cx + stem_w / 2, stem_top),
        (cx + stem_w / 2, head_top),
        (cx + half_head, head_top),
        (cx, tip_y),
        (cx - half_head, head_top),
        (cx - stem_w / 2, head_top),
    ]
    draw.polygon([(px(x), px(y)) for x, y in arrow], fill=WHITE)

    # 4. The small open arc above the lid.
    draw.arc(
        [px(11.0), px(5.6), px(20.4), px(15.2)],
        start=200, end=340, fill=LID, width=int(px(2.2)),
    )

    canvas.resize((SIZE, SIZE), Image.LANCZOS).save(OUT)
    print(f'wrote {OUT} ({OUT.stat().st_size} bytes)')


if __name__ == '__main__':
    main()
