"""Rebuild scenes.webm with Python 3.10+, Pillow and FFmpeg (libvpx-vp9, libopus)."""

from math import cos, exp, pi, sin, tau
from pathlib import Path
from random import Random
from struct import pack
import subprocess
import tempfile

from PIL import Image, ImageDraw

FPS, HZ, DURATION = 20, 48000, 24
W, H = 960, 432
INK = "#122442"


def backdrop(night):
    rng = Random(4)
    canvas = Image.new("RGB", (W, H))
    d = ImageDraw.Draw(canvas)
    sky = ("#131b41", "#766ab1") if night else ("#368bb3", "#ffdda1")
    sea = ("#45467c", "#142244") if night else ("#55bbbd", "#174467")
    for top, bottom, colors in [(0, 296, sky), (296, H, sea)]:
        gradient = Image.new("RGB", (1, 2))
        gradient.putpixel((0, 0), tuple(bytes.fromhex(colors[0][1:])))
        gradient.putpixel((0, 1), tuple(bytes.fromhex(colors[1][1:])))
        canvas.paste(gradient.resize((W, bottom - top), Image.Resampling.BILINEAR), (0, top))
    light = "#fff4d8"
    radius = 35 if night else 48
    d.ellipse((692 - radius, 134 - radius, 692 + radius, 134 + radius), light)
    alpha = ImageDraw.Draw(canvas, "RGBA")
    for _ in range(85):
        x, y = rng.randrange(W), rng.randrange(235)
        if night:
            alpha.ellipse((x, y, x + 2, y + 2), (246, 242, 255, rng.randrange(80, 235)))
        else:
            alpha.rounded_rectangle((x, y, x + rng.randrange(40, 194), y + rng.randrange(2, 9)),
                                    5, (255, 240, 205, rng.randrange(16, 52)))
    for i, color in enumerate(["#8493bc", "#54548a", "#343a64"] if night
                              else ["#95babb", "#6997a7", "#3c748b"]):
        for side in (0, 1):
            x = W * side
            points = [(x, 296)]
            for j in range(26 - 6 * i):
                y = 196 - 30 * i + 5 * j + 14 * sin(j * .56 + i + side) + rng.randrange(10)
                points.append((x, min(y, 296)))
                x += (-1 if side else 1) * rng.randrange(13, 23)
            d.polygon([*points, (x, 296)], color)
    for _ in range(110):
        x, y = rng.randrange(W), rng.randrange(296, H)
        alpha.rounded_rectangle((x, y, x + rng.randrange(12, 115), y + rng.randrange(1, 5)),
                                3, (207, 246, 251, rng.randrange(15, 68)))
    for y in range(298, 394, 7):
        x = 692 + rng.randrange(-17, 18)
        length = rng.randrange(8, 38)
        alpha.rounded_rectangle((x - length, y, x + length, y + 3), 2, (255, 241, 195, 122))
    # A small striped lighthouse on a headland.
    d.polygon([(0, 231), (62, 254), (126, 248), (166, 270), (178, 287), (235, 309), (0, 309)], INK)
    d.polygon([(84, 251), (92, 176), (117, 176), (125, 251)], light)
    for y in [186, 223]:
        w = 14 if y == 186 else 18
        d.rectangle((104 - w, y, 104 + w, y + 16), "#ed6a44")
    d.rectangle((94, 156, 114, 175), INK)
    d.rectangle((98, 160, 110, 171), "#ffca60")
    d.rectangle((85, 173, 123, 178), INK)
    d.polygon([(87, 156), (104, 142), (121, 156)], INK)
    for x, y in [(250, 110), (288, 80), (317, 106)]:
        d.line([(x - 12, y - 5), (x - 5, y - 4), (x, y), (x + 5, y - 5), (x + 12, y - 7)], INK, 3)
    if night:
        alpha.polygon([(101, 164), (346, 110), (346, 196)], (255, 240, 153, 42))
    return canvas


def frame(background, t):
    canvas = background.copy()
    d = ImageDraw.Draw(canvas, "RGBA")
    night = t >= 12
    # 0 at impact, 1 at the apex.
    p = (t / (1.5 if night else 2) + .5) % 1
    height = 4 * p * (1 - p)
    x = W // 2
    y = 295 - height * 184
    if night:
        y = 112 + height * 160
    d.ellipse((x - 76, 342, x + 76, 354), (14, 26, 57, 110))
    if p < .4:
        for i in range(12):
            a = i * tau / 12
            radius = 68 + 260 * p
            cx = x + radius * cos(a)
            cy = 112 + radius * sin(a) if night else 342 - abs(110 * sin(a)) * sin(2.5 * pi * p)
            size = 5 - 12 * p
            d.ellipse((cx - size, cy - size, cx + size, cy + size), "#fffce0")
        if not night:
            r = radius * 1.3
            d.ellipse((x - r, 348 - r / 6, x + r, 348 + r / 6),
                      outline=(214, 255, 251, int(210 - p * 520)), width=3)
    if night:
        for size in [95, 120]:
            r = size - 60 * height
            d.ellipse((x - r, y - r, x + r, y + r), (220, 255, 228, 30))
        points = []
        for i in range(10):
            a = tau * i / 10 - pi / 2
            r = (75 if i % 2 == 0 else 39) * (1.2 - .25 * height)
            points.append((x + r * cos(a), y + r * sin(a)))
        d.polygon(points, "#acffe5", INK, width=4)
    else:
        w = 56 + 19 * max(0, 1 - height * 4)
        h = 56 ** 2 / w
        y += 56 - h
        d.ellipse((x - w, y - h, x + w, y + h), "#ff743d", INK, width=4)
        d.arc((x - w + 11, y - h + 11, x + w - 11, y + h - 11), 212, 259, "#ffce88", 5)
    for side in [-1, 1]:
        cx = x + 19 * side
        d.rounded_rectangle((cx - 4, y - 8, cx + 4, y + 6), 5, INK)
        d.ellipse((cx + 7 * side - 6, y + 7, cx + 7 * side + 6, y + 13), "#ffaf86")
    d.arc((x - 7, y, x + 7, y + 13), 0, 180, INK, 3)
    return canvas.tobytes()


def tone(t):
    if t >= 12:
        p = (t - 12.75) % 1.5
        sound = sin(tau * 1046.5 * p) + .4 * sin(tau * 2637 * p)
        envelope = exp(-5 * p)
    else:
        p = (t - 1) % 2
        sound = sin(tau * 220 * p) + .48 * sin(tau * (490 * p - 225 * p ** 2))
        envelope = exp(-9 * p)
    return int(17500 * sound * envelope * min(1, 250 * p))


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as tmp:
        sound = Path(tmp) / "audio.pcm"
        sound.write_bytes(b"".join(pack("<h", tone(i / HZ)) for i in range(HZ * DURATION)))
        command = [
            "ffmpeg", "-v", "error", "-y",
            "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{W}x{H}", "-r", str(FPS), "-i", "-",
            "-f", "s16le", "-ar", str(HZ), "-ac", "1", "-i", sound,
            "-c:v", "libvpx-vp9", "-pix_fmt", "yuv420p", "-crf", "31", "-b:v", "0", "-g", str(6 * FPS),
            "-threads", "2", "-row-mt", "1", "-speed", "4",
            "-c:a", "libopus", "-b:a", "48k", Path(__file__).with_name("scenes.webm"),
        ]
        with subprocess.Popen(command, stdin=subprocess.PIPE) as ffmpeg:
            for night in [False, True]:
                bg = backdrop(night)
                for i in range(12 * FPS):
                    ffmpeg.stdin.write(frame(bg, i / FPS + night * 12))
        if ffmpeg.returncode:
            raise SystemExit(ffmpeg.returncode)
