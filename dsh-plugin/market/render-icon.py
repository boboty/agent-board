#!/usr/bin/env python3
"""Render the marketplace raster icon from the same geometry as icon.svg."""

from pathlib import Path

from PIL import Image, ImageDraw


SCALE = 20  # 36 units -> 720 px, then downsample to 180 px
SIZE = 36 * SCALE
OUTPUT = Path(__file__).with_name("icon-180.png")


def box(x, y, w, h):
    return [round(x * SCALE), round(y * SCALE), round((x + w) * SCALE), round((y + h) * SCALE)]


def point(x, y):
    return (round(x * SCALE), round(y * SCALE))


image = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
draw = ImageDraw.Draw(image)

draw.rounded_rectangle(
    box(6.5, 4.5, 23, 27),
    radius=round(4 * SCALE),
    outline="#3B617C",
    width=round(2.2 * SCALE),
)
draw.line([point(11.4, 7.2), point(11.4, 28.8)], fill="#3B617C99", width=round(1.6 * SCALE))
draw.rounded_rectangle(box(14.2, 9.4, 4.6, 4.6), radius=round(1.2 * SCALE), fill="#1F9D8A")
draw.line(
    [point(15.2, 11.7), point(16.2, 12.7), point(17.9, 10.7)],
    fill="#FFFFFF",
    width=round(1.2 * SCALE),
    joint="curve",
)
draw.line([point(21.2, 11.7), point(25.5, 11.7)], fill="#536C80", width=round(2 * SCALE))
draw.rounded_rectangle(
    box(14.2, 16.1, 4.6, 4.6),
    radius=round(1.2 * SCALE),
    outline="#D4872A",
    width=round(1.5 * SCALE),
)
draw.line([point(21.2, 18.4), point(25.5, 18.4)], fill="#536C80", width=round(2 * SCALE))
draw.rounded_rectangle(
    box(14.2, 22.8, 4.6, 4.6),
    radius=round(1.2 * SCALE),
    outline="#536C80",
    width=round(1.5 * SCALE),
)
draw.line([point(21.2, 25.1), point(25.5, 25.1)], fill="#536C80", width=round(2 * SCALE))

image.resize((180, 180), Image.Resampling.LANCZOS).save(OUTPUT)
print(f"Wrote {OUTPUT}")
