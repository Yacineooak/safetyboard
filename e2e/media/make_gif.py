"""Builds docs/media/demo.gif from the frames media/capture.media.ts wrote (needs Pillow).

Usage, from the e2e package: python media/make_gif.py
"""

import json
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

HERE = Path(__file__).resolve().parent
FRAMES = HERE / "frames"
OUT = HERE.parent.parent / "docs" / "media" / "demo.gif"
# Frames are 1280x800; the GIF scales them to 960 wide and adds a caption bar.
WIDTH = 960
BAR = 44


def caption_font(size: int) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    for name in ("segoeui.ttf", "DejaVuSans.ttf", "Arial.ttf"):
        try:
            return ImageFont.truetype(name, size)
        except OSError:
            continue
    return ImageFont.load_default()


def main() -> None:
    manifest = json.loads((FRAMES / "frames.json").read_text(encoding="utf8"))
    font = caption_font(20)
    images: list[Image.Image] = []
    durations: list[int] = []
    for number, entry in enumerate(manifest, start=1):
        shot = Image.open(FRAMES / entry["file"]).convert("RGB")
        height = round(shot.height * WIDTH / shot.width)
        shot = shot.resize((WIDTH, height), Image.Resampling.LANCZOS)
        canvas = Image.new("RGB", (WIDTH, height + BAR), (29, 27, 24))
        canvas.paste(shot, (0, 0))
        draw = ImageDraw.Draw(canvas)
        text = f"{number}/{len(manifest)}  {entry['caption']}"
        draw.text((16, height + (BAR - 24) // 2), text, fill=(246, 245, 242), font=font)
        images.append(
            canvas.quantize(colors=128, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE)
        )
        durations.append(int(entry["seconds"] * 1000))
    OUT.parent.mkdir(parents=True, exist_ok=True)
    images[0].save(
        OUT, save_all=True, append_images=images[1:], duration=durations, loop=0, optimize=True
    )
    print(f"{OUT} ({OUT.stat().st_size // 1024} KB, {len(images)} frames)")


if __name__ == "__main__":
    main()
