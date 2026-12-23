"""Render the procedural placeholder plates for ACCEPT ALL.

Why this exists: the real background plates (Blender blockouts with an AI look and motion pass) arrive later.
Until then each scene needs a greyscale sprite sheet with the same naming contract, so the game is fully
playable and looks intentional tonight. A real sheet with the same id always wins over these (see build.mjs).

Each plate is a few simple shapes (silhouettes, a horizon, light shafts) drawn with Pillow and softened with a
blur, animated by small changes over one loop. Output names follow the contract:
    public/plates/<id>.sheet<C>x<R>.n<N>.fps<F>.placeholder.webp

Run from the repository root:  python3 scripts/make_placeholders.py
"""
import math
import os

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

W, H = 480, 270          # one frame, 16:9
SS = 2                   # supersampling for clean edges
COLS, ROWS, FPS = 4, 4, 8
N = COLS * ROWS
OUT = os.path.join(os.path.dirname(__file__), "..", "public", "plates")


def canvas(fill=0):
    return Image.new("L", (W * SS, H * SS), fill)


def S(v):
    """Scale a frame coordinate to the supersampled canvas."""
    return int(round(v * SS))


def vgrad(top, bottom, horizon=None, glow=0):
    """Vertical gradient as a numpy array, optionally with a soft glow band at the horizon."""
    y = np.linspace(0, 1, H * SS)[:, None]
    g = top + (bottom - top) * y
    if horizon is not None:
        g = g + glow * np.exp(-((y - horizon) ** 2) / 0.004)
    return np.repeat(g, W * SS, axis=1)


def shafts(arr, t, origin_x, angle, count, strength, width=0.05, drift=0.03):
    """Add soft diagonal light shafts that drift slowly with t."""
    h, w = arr.shape
    yy, xx = np.mgrid[0:h, 0:w]
    u = (xx / w - origin_x) * math.cos(angle) + (yy / h) * math.sin(angle)
    for i in range(count):
        c = i / count + drift * math.sin(2 * math.pi * (t + i * 0.17))
        band = np.exp(-((((u - c) % 1.0) - 0.5) ** 2) / (2 * width ** 2))
        fade = np.clip(1 - yy / h * 0.9, 0, 1)
        arr += strength * band * fade * (0.6 + 0.4 * math.sin(2 * math.pi * (t + i * 0.31)))
    return arr


def finish(arr, blur=1.2, img=None):
    """Combine the numpy background with a drawn layer, blur a little and return an L frame at W x H."""
    base = Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8), "L")
    if img is not None:
        base = Image.composite(img, base, img.point(lambda v: 255 if v != 1 else 0))
    base = base.filter(ImageFilter.GaussianBlur(blur * SS))
    return base.resize((W, H), Image.LANCZOS)


def layer():
    """A drawing layer where value 1 means transparent (so 0 can still mean black)."""
    return Image.new("L", (W * SS, H * SS), 1)


def figure(d, cx, base_y, scale, shade):
    """A seated or standing person seen from behind: head, neck and shoulders."""
    r = 13 * scale
    d.ellipse([S(cx - r), S(base_y - 5.2 * r), S(cx + r), S(base_y - 3.1 * r)], fill=shade)
    d.rectangle([S(cx - 0.45 * r), S(base_y - 3.4 * r), S(cx + 0.45 * r), S(base_y - 2.6 * r)], fill=shade)
    d.rounded_rectangle([S(cx - 2.3 * r), S(base_y - 2.8 * r), S(cx + 2.3 * r), S(base_y + 2 * r)], radius=S(1.2 * r), fill=shade)


# ---------------------------------------------------------------- scenes

def title(t):
    arr = vgrad(10, 34, horizon=0.66, glow=60)
    arr = shafts(arr, t, 0.75, -0.5, 4, 38, width=0.035)
    img = layer()
    d = ImageDraw.Draw(img)
    # a far skyline of rigs: small bright screens on a dark band
    d.rectangle([0, S(H * 0.68), S(W), S(H)], fill=8)
    rng = np.random.default_rng(3)
    for i in range(46):
        x = rng.uniform(0, W)
        y = H * 0.70 + rng.uniform(0, 0.25) * H
        s = 2 + (y - H * 0.7) / 12
        on = 120 + 90 * (0.5 + 0.5 * math.sin(2 * math.pi * (t + i * 0.13)))
        d.rectangle([S(x), S(y), S(x + s * 1.6), S(y + s)], fill=int(on))
    figure(d, W * 0.5, H * 0.93, 0.7, 2)
    return finish(arr, 1.0, img)


def rig(t):
    arr = vgrad(14, 6)
    # monitor glow spilling into the room
    yy, xx = np.mgrid[0:H * SS, 0:W * SS]
    cx, cy = W * 0.6 * SS, H * 0.42 * SS
    flick = 0.9 + 0.1 * math.sin(2 * math.pi * t * 3)
    arr += 95 * flick * np.exp(-(((xx - cx) / (W * 0.33 * SS)) ** 2 + ((yy - cy) / (H * 0.38 * SS)) ** 2))
    img = layer()
    d = ImageDraw.Draw(img)
    # monitor and a moving scan line of shipping text
    d.rectangle([S(W * 0.42), S(H * 0.18), S(W * 0.80), S(H * 0.62)], fill=int(205 * flick))
    for k in range(9):
        y = H * 0.22 + k * 9
        ln = 0.2 + 0.7 * (0.5 + 0.5 * math.sin(k * 1.7 + t * 2 * math.pi))
        d.rectangle([S(W * 0.45), S(y), S(W * (0.45 + 0.3 * ln)), S(y + 3)], fill=150)
    # desk
    d.rectangle([0, S(H * 0.70), S(W), S(H * 0.76)], fill=40)
    d.rectangle([0, S(H * 0.76), S(W), S(H)], fill=12)
    # phone face down, blinking
    blink = 230 if (t * 4) % 1 < 0.5 else 70
    d.rectangle([S(W * 0.86), S(H * 0.66), S(W * 0.93), S(H * 0.70)], fill=blink)
    # pothos on the left: a pot and drooping leaves
    d.polygon([(S(W * 0.08), S(H * 0.70)), (S(W * 0.18), S(H * 0.70)), (S(W * 0.165), S(H * 0.56)), (S(W * 0.095), S(H * 0.56))], fill=70)
    for i in range(9):
        a = -2.6 + i * 0.55 + 0.05 * math.sin(2 * math.pi * t + i)
        lx = W * 0.13 + math.cos(a) * (20 + i * 3)
        ly = H * 0.52 + math.sin(a) * 18 + i * 3
        d.ellipse([S(lx - 7), S(ly - 4), S(lx + 7), S(ly + 4)], fill=95)
    # the person, backlit by the screen, and the cable from behind the ear to the rig
    figure(d, W * 0.52, H * 0.88, 1.15, 4)
    d.line([(S(W * 0.545), S(H * 0.42)), (S(W * 0.62), S(H * 0.55)), (S(W * 0.66), S(H * 0.64))], fill=235, width=S(2))
    return finish(arr, 0.9, img)


def floor(t):
    arr = vgrad(8, 30)
    img = layer()
    d = ImageDraw.Draw(img)
    vx, vy = W * 0.5, H * 0.40
    # far door: real light at the vanishing point
    d.rectangle([S(vx - 9), S(vy - 26), S(vx + 9), S(vy + 6)], fill=250)
    # floor lines converging
    for k in range(-8, 9):
        d.line([(S(vx), S(vy + 6)), (S(vx + k * 70), S(H))], fill=26, width=S(1))
    # rows of rigs: screens receding on both sides
    for row in range(1, 9):
        z = row / 8
        y = vy + 6 + (H - vy) * (z ** 1.6) * 0.95
        s = 3 + 26 * z ** 1.6
        for side in (-1, 1):
            for j in range(3):
                x = vx + side * (18 + (W * 0.55) * z ** 1.6 * (0.45 + 0.28 * j))
                on = 150 + 80 * (0.5 + 0.5 * math.sin(2 * math.pi * (t + row * 0.11 + j * 0.37)))
                d.rectangle([S(x - s * 0.8), S(y - s * 1.3), S(x + s * 0.8), S(y - s * 0.3)], fill=int(on))
                if row > 3:
                    figure(d, x, y + s * 0.4, s / 30, 3)
    # light spilling down the aisle from the door
    yy, xx = np.mgrid[0:H * SS, 0:W * SS]
    arr += 40 * np.exp(-((xx - vx * SS) / (W * 0.06 * SS)) ** 2) * np.clip((yy / SS - vy) / (H - vy), 0, 1)
    return finish(arr, 0.8, img)


def completion(t):
    arr = vgrad(4, 10)
    yy, xx = np.mgrid[0:H * SS, 0:W * SS]
    cx, cy = W * 0.5 * SS, H * 0.42 * SS
    r = np.hypot((xx - cx) / SS, (yy - cy) / SS)
    # rings that grow out of the centre and loop
    for k in range(4):
        rad = ((t + k / 4) % 1) * 260
        arr += 70 * (1 - rad / 260) * np.exp(-((r - rad) ** 2) / 40)
    arr += 160 * np.exp(-(r ** 2) / 1400)
    img = layer()
    d = ImageDraw.Draw(img)
    # a cursor in the middle of it, blinking
    if (t * 4) % 1 < 0.55:
        d.rectangle([S(W * 0.5 - 5), S(H * 0.42 - 14), S(W * 0.5 + 5), S(H * 0.42 + 14)], fill=255)
    # you, small, in front of it
    figure(d, W * 0.5, H * 1.02, 0.9, 0)
    return finish(arr, 1.0, img)


def door(t):
    arr = vgrad(6, 14)
    yy, xx = np.mgrid[0:H * SS, 0:W * SS]
    # light from the doorway falling across the floor as a trapezoid
    fx = (xx / SS - W * 0.5) / (1 + (yy / SS - H * 0.62) / 30).clip(1, None)
    spill = (np.abs(fx) < 34) & (yy / SS > H * 0.62)
    arr += np.where(spill, 120 * np.clip(1 - (yy / SS - H * 0.62) / (H * 0.5), 0.15, 1), 0)
    arr = shafts(arr, t, 0.5, 0.15, 3, 22, width=0.02, drift=0.01)
    img = layer()
    d = ImageDraw.Draw(img)
    d.rectangle([S(W * 0.43), S(H * 0.12), S(W * 0.57), S(H * 0.62)], fill=252)
    d.rectangle([S(W * 0.41), S(H * 0.10), S(W * 0.59), S(H * 0.12)], fill=60)
    # you at the threshold, the cable pulled tight back into the dark
    sway = 1.5 * math.sin(2 * math.pi * t)
    figure(d, W * 0.5 + sway, H * 0.80, 0.95, 5)
    d.line([(S(W * 0.53 + sway), S(H * 0.48)), (S(W * 0.75), S(H * 0.70)), (S(W * 1.02), S(H * 0.98))], fill=170, width=S(2))
    # dust in the light
    rng = np.random.default_rng(7)
    for i in range(30):
        x = W * 0.44 + rng.uniform(0, W * 0.12)
        y = (H * 0.12 + ((rng.uniform(0, 1) + t * 0.3) % 1) * H * 0.5)
        d.ellipse([S(x), S(y), S(x + 1.2), S(y + 1.2)], fill=200)
    return finish(arr, 0.8, img)


def kitchen(t):
    arr = vgrad(150, 110)
    arr = shafts(arr, t, 0.05, 0.6, 3, 55, width=0.05, drift=0.01)
    img = layer()
    d = ImageDraw.Draw(img)
    # window, left, with mullions and a morning sky
    d.rectangle([S(W * 0.06), S(H * 0.10), S(W * 0.38), S(H * 0.55)], fill=245)
    d.rectangle([S(W * 0.218), S(H * 0.10), S(W * 0.222), S(H * 0.55)], fill=120)
    d.rectangle([S(W * 0.06), S(H * 0.322), S(W * 0.38), S(H * 0.328)], fill=120)
    # counter and cupboards
    d.rectangle([0, S(H * 0.64), S(W), S(H * 0.68)], fill=200)
    d.rectangle([0, S(H * 0.68), S(W), S(H)], fill=85)
    for k in range(5):
        d.rectangle([S(W * (0.02 + k * 0.2)), S(H * 0.73), S(W * (0.19 + k * 0.2)), S(H * 0.97)], fill=70)
    # kettle with steam
    kx, ky = W * 0.62, H * 0.64
    d.ellipse([S(kx - 30), S(ky - 50), S(kx + 30), S(ky)], fill=40)
    d.rectangle([S(kx - 30), S(ky - 25), S(kx + 30), S(ky)], fill=40)
    d.arc([S(kx - 22), S(ky - 70), S(kx + 22), S(ky - 30)], 180, 360, fill=40, width=S(5))
    d.polygon([(S(kx + 28), S(ky - 30)), (S(kx + 50), S(ky - 46)), (S(kx + 30), S(ky - 18))], fill=40)
    for i in range(6):
        p = (t + i / 6) % 1
        sx = kx + 52 + 10 * math.sin(2 * math.pi * (p * 1.5 + i * 0.2))
        sy = ky - 50 - p * 90
        rr = 4 + p * 14
        d.ellipse([S(sx - rr), S(sy - rr), S(sx + rr), S(sy + rr)], fill=int(235 - 50 * p))
    # mug and phone on the counter
    d.rounded_rectangle([S(W * 0.80), S(H * 0.55), S(W * 0.85), S(H * 0.64)], radius=S(2), fill=55)
    d.rectangle([S(W * 0.88), S(H * 0.62), S(W * 0.95), S(H * 0.64)], fill=30)
    return finish(arr, 0.8, img)


SCENES = {"title": title, "rig": rig, "floor": floor, "completion": completion, "door": door, "kitchen": kitchen}


def main():
    os.makedirs(OUT, exist_ok=True)
    for name, fn in SCENES.items():
        sheet = Image.new("L", (W * COLS, H * ROWS), 0)
        for i in range(N):
            frame = fn(i / N)
            sheet.paste(frame, ((i % COLS) * W, (i // COLS) * H))
        path = os.path.join(OUT, f"{name}.sheet{COLS}x{ROWS}.n{N}.fps{FPS}.placeholder.webp")
        sheet.save(path, "WEBP", quality=72, method=6)
        print(f"{os.path.relpath(path)}  {os.path.getsize(path) // 1024} KB")


if __name__ == "__main__":
    main()
