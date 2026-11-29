"""Builds docs/media/social-preview.png (1280x640, GitHub's social preview size) from the
dashboard screenshot media/capture.media.ts took. Upload it in the repository's settings.

Usage, from the e2e package: python media/make_social_preview.py
"""

from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

DOCS = Path(__file__).resolve().parent.parent.parent / "docs" / "media"
CANVAS = (246, 245, 242)
TEXT = (29, 27, 24)
MUTED = (87, 83, 78)
ACCENT = (194, 65, 12)


def font(names: tuple[str, ...], size: int) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    for name in names:
        try:
            return ImageFont.truetype(name, size)
        except OSError:
            continue
    return ImageFont.load_default()


def main() -> None:
    image = Image.new("RGB", (1280, 640), CANVAS)
    draw = ImageDraw.Draw(image)

    # The product mark: a shield with a check, as in the app.
    draw.polygon([(72, 92), (126, 72), (180, 92), (180, 132), (126, 176), (72, 132)], fill=ACCENT)
    draw.line([(102, 124), (120, 142), (154, 106)], fill=(255, 255, 255), width=10, joint="curve")

    bold = font(("segoeuib.ttf", "DejaVuSans-Bold.ttf", "Arial Bold.ttf"), 64)
    regular = font(("segoeui.ttf", "DejaVuSans.ttf", "Arial.ttf"), 28)
    draw.text((72, 210), "SafetyBoard", fill=TEXT, font=bold)
    lines = [
        "Incidents and corrective actions,",
        "for many organizations in one app.",
        "",
        "PostgreSQL row-level security.",
        "No tokens in the browser.",
    ]
    for index, line in enumerate(lines):
        draw.text((72, 310 + index * 40), line, fill=MUTED, font=regular)

    shot = Image.open(DOCS / "dashboard.png").convert("RGB")
    shot = shot.crop((60, 70, 1220, 800)).resize((640, round(730 * 640 / 1160)), Image.LANCZOS)
    image.paste(shot, (590, 120))
    draw.rectangle([(589, 119), (590 + shot.width, 120 + shot.height)], outline=(214, 211, 205))

    out = DOCS / "social-preview.png"
    image.save(out, optimize=True)
    print(f"{out} ({out.stat().st_size // 1024} KB)")


if __name__ == "__main__":
    main()
