"""Render each plate at several signals with the renderer alone and save screenshots for eyeballing."""
import http.server, threading, functools, sys, os
from playwright.sync_api import sync_playwright

ROOT = os.path.join(os.path.dirname(__file__), "..")
class Q(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
H = functools.partial(Q, directory=ROOT)
srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), H)
threading.Thread(target=srv.serve_forever, daemon=True).start()
url = f"http://127.0.0.1:{srv.server_port}/tests/render-lab.html"
plates = sys.argv[1].split(",") if len(sys.argv) > 1 else ["title", "rig", "floor", "completion", "door", "kitchen"]
signals = [int(s) for s in sys.argv[2].split(",")] if len(sys.argv) > 2 else [0, 50, 100]
w, h = (390, 844) if "--phone" in sys.argv else (1440, 900)
with sync_playwright() as p:
    b = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
    pg = b.new_page(viewport={"width": w, "height": h}, device_scale_factor=3 if w < 500 else 1)
    errs = []
    pg.on("console", lambda m: errs.append(m.text) if m.type == "error" else None)
    pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.goto(url)
    pg.wait_for_function("window.labReady")
    for pl in plates:
        for s in signals:
            st = pg.evaluate(f"lab.show('{pl}', {s}, {{title: {'true' if pl=='title' else 'false'}, warm: {1 if pl=='kitchen' else 0}}})")
            name = f"/home/claude/shots/game-lab-{pl}-{s}{'-phone' if w<500 else ''}.png"
            pg.screenshot(path=name)
            print(pl, s, {k: st[k] for k in ("cellH", "cols", "rows", "ramp", "mode", "lo", "hi", "box")})
    print("errors:", errs)
    b.close()
