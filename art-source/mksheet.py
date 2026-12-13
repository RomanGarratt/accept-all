# video or still -> greyscale sprite sheet for the ACCEPT ALL renderer
# usage: mksheet.py <src> <id> <outdir> [frames=48] [fps=12] [fw=256]
import sys, subprocess, tempfile, glob, os
from PIL import Image
src, pid, out = sys.argv[1:4]
N = int(sys.argv[4]) if len(sys.argv) > 4 else 48
FPS = int(sys.argv[5]) if len(sys.argv) > 5 else 12
FW = int(sys.argv[6]) if len(sys.argv) > 6 else 256
FH = FW * 9 // 16
frames = []
if src.lower().endswith((".png", ".jpg", ".webp")):
    frames = [Image.open(src).convert("L").resize((FW, FH), Image.LANCZOS)]; N = 1; FPS = 1
else:
    d = tempfile.mkdtemp()
    subprocess.run(["ffmpeg", "-v", "error", "-i", src, "-vf", f"fps={FPS},scale={FW}:{FH}:flags=lanczos,format=gray", f"{d}/f_%03d.png"], check=True)
    fs = sorted(glob.glob(f"{d}/f_*.png"))[:N]
    frames = [Image.open(f).convert("L") for f in fs]
    # ping-pong so the loop has no jump: forward then backward
    frames = frames + frames[-2:0:-1]
    frames = frames[:96]; N = len(frames)
C = 8 if N >= 8 else N
R = -(-N // C)
sheet = Image.new("L", (C * FW, R * FH))
for i, f in enumerate(frames): sheet.paste(f, ((i % C) * FW, (i // C) * FH))
os.makedirs(out, exist_ok=True)
name = f"{out}/{pid}.sheet{C}x{R}.n{N}.fps{FPS}.webp"
sheet.save(name, "WEBP", quality=72, method=6); print(name, os.path.getsize(name))
