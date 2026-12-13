"""Plays ACCEPT ALL end to end in headless Chrome and checks what a visitor would hit.

Runs (each saves a screenshot at every scene to /home/claude/shots/game-<run>-NN-<scene>.png):
  desktop-a   1440x900, mouse and typing, ending A (BACK), with the typed name checked in the ending
  desktop-b   1440x900, the ghost accepted until ending B (COMPLETED); the first accept is the timer itself
  phone-a     390x844 with touch, ending A by tapping plus one typed name
  phone-b     390x844 with touch, ending B by tapping the ghost
  keyboard    1440x900, keyboard only, ending A; focus is never stranded on the page body
  reduced     reduced motion emulated: the ghost never takes itself and the plate does not move
  perf        1440x900, CPU throttled 4x, the finest grid: prints the measured draw time and what the guard did

Every run serves the folder under a subpath (/x/y/) with the exhibit's content security policy as a real response
header, and asserts: no console errors, no failed requests, no CSP violations, no horizontal overflow.
Usage: python3 tests/play.py [run names...]   (default: all)
"""
import functools
import http.server
import json
import os
import subprocess
import sys
import threading
import time

from playwright.sync_api import sync_playwright

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
SHOTS = "/home/claude/shots"
PREFIX = "/x/y/"
CSP = ("default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; media-src 'self'; "
       "font-src 'self'; connect-src 'none'; base-uri 'none'; form-action 'none'")
TYPES = {".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".html": "text/html; charset=utf-8",
         ".webp": "image/webp", ".png": "image/png", ".svg": "image/svg+xml", ".woff2": "font/woff2"}


class Handler(http.server.BaseHTTPRequestHandler):
    """Serves rcg-game/ under PREFIX only, with the CSP header on every response."""

    def log_message(self, *a):
        pass

    def do_GET(self):
        path = self.path.split("?")[0]
        if not path.startswith(PREFIX):
            return self.send_error(404)
        rel = path[len(PREFIX):] or "index.html"
        full = os.path.normpath(os.path.join(ROOT, rel))
        if not full.startswith(ROOT) or not os.path.isfile(full) or "/tests/" in full or "/scripts/" in full:
            return self.send_error(404)
        body = open(full, "rb").read()
        self.send_response(200)
        self.send_header("Content-Type", TYPES.get(os.path.splitext(full)[1], "application/octet-stream"))
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Content-Security-Policy", CSP)
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)


def serve():
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return f"http://127.0.0.1:{srv.server_port}{PREFIX}"


CSP_PROBE = """
window.__csp = [];
document.addEventListener('securitypolicyviolation', e => window.__csp.push(e.violatedDirective + ' ' + e.blockedURI));
"""


class Run:
    def __init__(self, browser, url, name, *, phone=False, reduced=False, size=None):
        self.name, self.phone = name, phone
        opts = {"viewport": {"width": 390, "height": 844} if phone else {"width": 1440, "height": 900}}
        if size:
            opts["viewport"] = {"width": size[0], "height": size[1]}
        if phone:
            opts.update(device_scale_factor=3, is_mobile=True, has_touch=True)
        if reduced:
            opts["reduced_motion"] = "reduce"
        self.ctx = browser.new_context(**opts)
        self.page = self.ctx.new_page()
        self.page.add_init_script(CSP_PROBE)
        self.errors, self.failed, self.bytes, self.shot_n, self.last_scene = [], [], 0, 0, None
        self.page.on("console", lambda m: self.errors.append(m.text) if m.type == "error" else None)
        self.page.on("pageerror", lambda e: self.errors.append(str(e)))
        self.page.on("requestfailed", lambda r: self.failed.append(r.url))
        self.page.on("response", lambda r: self.failed.append(f"{r.status} {r.url}") if r.status >= 400 else None)
        self.page.on("requestfinished", self._count)
        self.t0 = time.time()
        self.page.goto(url)
        self.page.wait_for_function("() => window.__game && window.__game.engine.view()")

    def _count(self, req):
        try:
            self.bytes += req.sizes()["responseBodySize"]
        except Exception:
            pass

    # -------------------------------------------------------------- helpers
    def idle(self):
        self.page.wait_for_function("() => window.__game && !window.__game.busy", timeout=30000)
        self.page.wait_for_timeout(120)
        v = self.view()
        if v["scene"] != self.last_scene or v["ending"]:
            key = v["scene"] + (f"-{v['ending']}" if v["ending"] else "")
            if key != self.last_scene:
                self.page.wait_for_timeout(700)  # let the picture ease to its new look
                self.shot(key)
                self.last_scene = key
        return v

    def shot(self, label):
        self.shot_n += 1
        path = f"{SHOTS}/game-{self.name}-{self.shot_n:02d}-{label}.png"
        self.page.screenshot(path=path)
        return path

    def view(self):
        return self.page.evaluate("window.__game.engine.view()")

    def option(self, text):
        loc = self.page.locator("#options li:not([hidden]) button", has_text=text).first
        loc.tap() if self.phone else loc.click()
        return self.idle()

    def ghost(self):
        loc = self.page.locator("#ghost")
        loc.tap() if self.phone else loc.click()
        return self.idle()

    def type(self, text):
        field = self.page.locator("#line-input")
        field.tap() if self.phone else field.click()
        self.page.keyboard.type(text, delay=20)
        if self.phone:
            self.page.locator(".line-send").tap()
        else:
            self.page.keyboard.press("Enter")
        return self.idle()

    def log_text(self):
        return self.page.locator("#log").inner_text()

    def finish(self):
        p = self.page
        overflow = p.evaluate("document.documentElement.scrollWidth - window.innerWidth")
        csp = p.evaluate("window.__csp")
        assert overflow <= 0, f"{self.name}: horizontal overflow {overflow}px"
        assert not csp, f"{self.name}: CSP violations {csp}"
        assert not self.errors, f"{self.name}: console errors {self.errors}"
        assert not self.failed, f"{self.name}: failed requests {self.failed}"
        print(f"  {self.name}: ok in {time.time() - self.t0:.0f}s, {self.shot_n} screenshots, "
              f"{self.bytes / 1024:.0f} KB transferred, no console errors, no failed requests, no CSP violations")
        self.ctx.close()
        return self.bytes


# ------------------------------------------------------------------ runs

def desktop_a(r):
    r.page.wait_for_function("() => window.__game.renderer.stats.draws > 0")
    first = r.page.evaluate("window.__game.renderer.stats.firstDrawAt")
    print(f"  desktop-a: first canvas draw (the title, set in characters) at {first} ms after navigation")
    assert first < 1000, f"first draw took {first} ms"
    r.idle()
    r.shot("title-first-paint")
    r.type("hello")
    for o in ["look at the phone", "look at the plant", "touch the cable", "write a sentence"]:
        r.option(o)
    r.type("I watered the plant myself.")
    v = r.option("stand up")
    assert v["scene"] == "floor", v
    r.page.mouse.move(700, 300)  # hover the picture: nothing should happen
    for o in ["neighbor", "very still", "whispers", "far door"]:
        r.option(o)
    r.option("keep walking")
    r.shot("duel-1")
    r.page.locator("#line-input").click()
    r.page.keyboard.type("I am", delay=30)
    r.shot("duel-ghost-text")  # ghost text continues the prediction while you agree with it
    r.page.keyboard.press("Control+a")
    r.page.keyboard.type("tired, honestly", delay=10)
    r.page.keyboard.press("Enter")
    r.idle()
    r.type("make breakfast")
    v = r.type("Ana")
    assert v["beat"] == "door.reach", v
    assert v["ghost"] is None, "nothing is suggested at the door"
    r.page.wait_for_timeout(500)
    r.shot("door-nothing-suggested")
    r.type("pull")
    r.option("fill the kettle")
    v = r.option("pick up the phone")
    assert v["ending"] == "back", v
    assert "Ana picks up on the first ring" in r.log_text()
    r.shot("credits")


def desktop_b(r):
    r.idle()
    # the first suggestion takes itself: wait it out
    r.page.wait_for_function("() => window.__game.engine.view().beat === 'rig.wake'", timeout=15000)
    r.idle()
    # skip the motion mid game: the timer bar goes, the ghost stops taking itself, and back again
    r.page.locator("#motion").click()
    assert r.page.locator(".ghost-timer").is_hidden()
    r.page.wait_for_timeout(9000)
    assert r.view()["beat"] == "rig.wake", "ghost took itself with the motion skipped"
    r.page.locator("#motion").click()
    assert r.page.locator(".ghost-timer").is_visible()
    while not r.view()["ending"]:
        r.ghost()
    v = r.idle()
    assert v["ending"] == "completed", v
    assert "Day 1,413" in r.log_text()
    assert r.page.evaluate("window.__game.renderer.stats.cellH") >= 25, "coarsest grid at ending B"
    r.shot("completed")
    opts = r.page.locator("#options li:not([hidden]) button").all_inner_texts()
    assert len(opts) == 1 and "wake up" in opts[0], opts
    v = r.option("wake up")
    assert v["beat"] == "rig.wake" and v["signal"] == 10, v
    r.shot("woke")


def phone_a(r):
    r.idle()
    r.ghost()  # begin
    r.option("write a sentence")
    r.shot("sentence")
    r.option("good morning")
    r.option("stand up")
    r.option("neighbor")
    r.option("far door")
    r.option("keep walking")
    r.option("Tired")
    r.option("breakfast")
    r.shot("duel-3")
    v = r.type("Sam")
    assert v["beat"] == "door.reach", v
    r.shot("door")
    r.option("pull")
    r.option("fill the kettle")
    v = r.option("pick up the phone")
    assert v["ending"] == "back", v
    assert "Sam picks up on the first ring" in r.log_text()
    r.page.locator("#log").evaluate("el => el.scrollTop = el.scrollHeight")
    r.shot("credits")


def phone_b(r):
    r.idle()
    while not r.view()["ending"]:
        r.ghost()
    assert r.view()["ending"] == "completed"
    r.shot("completed")


def keyboard(r):
    p = r.page
    r.idle()
    assert p.evaluate("document.activeElement.id") == "line-input", "the title's text line has focus on load"
    p.keyboard.press("Tab")  # Tab on the input surface takes the suggestion: begin
    r.idle()
    assert r.view()["beat"] == "rig.wake"
    assert p.evaluate("document.activeElement.closest('#options') !== null"), "after an accept, focus is on a real option"
    p.keyboard.press("Tab")  # a second Tab moves on, it does not accept again
    r.idle()
    assert r.view()["beat"] == "rig.wake" and r.view()["signal"] == 35, "a second Tab must not accept"
    p.keyboard.press("Shift+Tab")
    p.keyboard.press("Shift+Tab")
    assert p.evaluate("document.activeElement.id") == "ghost"
    p.keyboard.press("Escape")
    p.keyboard.press("4")  # write a sentence
    r.idle()
    p.keyboard.type("hello there")
    p.keyboard.press("Enter")

    def check_focus():
        r.idle()
        tag = p.evaluate("document.activeElement === document.body")
        assert not tag, f"focus stranded on body at {r.view()['beat']}"

    check_focus()
    assert p.evaluate("document.activeElement.id") == "ghost", "after a choice, focus lands on the suggestion"
    p.keyboard.press("Escape")
    assert p.evaluate("document.activeElement.closest('#options') !== null"), "Esc steps away to the options"
    p.keyboard.press("Shift+Tab")
    assert p.evaluate("document.activeElement.id") == "ghost", "Shift+Tab moves normally"
    p.keyboard.press("Shift+Tab")
    assert p.evaluate("document.activeElement.id") != "ghost", "Shift+Tab leaves the ghost"
    p.keyboard.press("1"); check_focus()  # phone
    p.keyboard.press("2"); check_focus()  # plant: numbers stay put after one is used
    assert "plant" in r.log_text().split("\n")[-4:][0] or "pothos" in r.log_text()
    p.keyboard.press("5"); check_focus()  # stand up
    p.keyboard.press("1"); check_focus()
    p.keyboard.press("4"); check_focus()  # walk to the far door
    p.keyboard.press("1"); check_focus()  # keep walking
    for words in ["not great", "find the door", "Lee"]:
        p.keyboard.type(words); p.keyboard.press("Enter"); check_focus()
    assert r.view()["beat"] == "door.reach", (r.view(), r.log_text()[-600:])
    p.keyboard.type("pull"); p.keyboard.press("Enter"); check_focus()
    p.keyboard.press("1"); check_focus()
    p.keyboard.press("1"); check_focus()
    assert r.view()["ending"] == "back"
    assert "Lee picks up on the first ring" in r.log_text()
    # Tab accepts on the ghost: one round trip from the start
    p.keyboard.press("1"); check_focus()  # play again
    assert r.view()["beat"] == "title.start"


def reduced(r):
    p = r.page
    r.idle()
    assert p.evaluate("document.getElementById('motion').getAttribute('aria-pressed')") == "true"
    r.ghost()  # begin
    d0 = p.evaluate("window.__game.renderer.stats.draws")
    p.wait_for_timeout(9000)
    v = r.view()
    assert v["beat"] == "rig.wake", f"the ghost took itself under reduced motion: {v['beat']}"
    d1 = p.evaluate("window.__game.renderer.stats.draws")
    assert d1 - d0 <= 2, f"the plate kept redrawing under reduced motion ({d1 - d0} draws)"
    assert p.locator(".ghost-timer").is_hidden(), "no timer bar when the ghost cannot take itself"
    r.shot("rig-still")
    r.option("stand up")


def perf(r):
    p = r.page
    r.idle()
    p.evaluate("""() => { const g = window.__game.renderer; g.setMoving(true); g.setLook({ signal: 100, title: false }); }""")
    p.wait_for_timeout(1200)
    p.evaluate("window.__game.renderer.resetBudget()")
    p.wait_for_timeout(1500)
    s0 = p.evaluate("window.__game.renderer.stats.atBias0")
    print(f"  perf: finest grid, no throttle: {len(s0)} frames averaged {sum(s0) / max(1, len(s0)):.1f} ms per draw")
    cdp = r.ctx.new_cdp_session(p)
    cdp.send("Emulation.setCPUThrottlingRate", {"rate": 4})
    p.evaluate("""() => { const g = window.__game.renderer; g.setMoving(true); g.setLook({ signal: 100, title: false }); }""")
    p.wait_for_timeout(1200)
    p.evaluate("window.__game.renderer.resetBudget()")
    p.wait_for_timeout(6000)
    st = p.evaluate("({...window.__game.renderer.stats})")
    samples = st["atBias0"]
    avg = sum(samples) / max(1, len(samples))
    print(f"  perf: finest grid {samples and 'measured'} at 1440x900, 4x CPU throttle: "
          f"{len(samples)} frames at 7px cells averaged {avg:.1f} ms per draw; guard raised cells by {st['bias']} px "
          f"to {st['cellH']} px ({st['cols']}x{st['rows']} cells), now {st['avgMs']:.1f} ms")
    if avg > 11:
        assert st["bias"] > 0, "over budget but the grid did not coarsen"
    cdp.send("Emulation.setCPUThrottlingRate", {"rate": 1})
    r.shot("perf-finest")
    return avg


def landscape(r):
    """Phone on its side, 844x390: every option must be reachable inside the panel, the log readable."""
    p = r.page
    r.idle()
    r.ghost()
    for o in ["look at the phone", "look at the plant", "touch the cable"]:
        r.option(o)
    box = p.evaluate("""() => { const pr = document.getElementById('panel').getBoundingClientRect();
        const opts = [...document.querySelectorAll('#options li:not([hidden]) button')].map(b => b.getBoundingClientRect());
        const c = document.getElementById('controls');
        return { panelBottom: pr.bottom, vh: innerHeight, log: document.getElementById('log').getBoundingClientRect().height,
                 scrollable: c.scrollHeight > c.clientHeight, last: opts.length ? opts[opts.length - 1].bottom : 0 }; }""")
    assert box["panelBottom"] <= box["vh"] + 1, box
    assert box["log"] >= 80, f"log too short in landscape: {box}"
    stand = p.locator("#options li:not([hidden]) button", has_text="stand up")
    stand.scroll_into_view_if_needed()
    assert stand.is_visible()
    r.shot("rig-options")
    v = r.option("stand up")
    assert v["scene"] == "floor"
    print(f"  landscape: log {box['log']:.0f}px tall, controls scroll on their own: {box['scrollable']}")


def title_fit(browser, url):
    """The title in characters must fit the screen at 360 and 390 wide."""
    for w, h in ((360, 640), (390, 844)):
        r = Run(browser, url, f"title-{w}", phone=True, size=(w, h))
        r.idle()
        r.page.wait_for_timeout(1200)
        t = r.page.evaluate("window.__game.renderer.stats.title")
        assert t and t["minC"] > t["firstOn"] and t["maxC"] < t["lastOn"], f"title clipped at {w}: {t}"
        r.shot("title")
        log_h = r.page.evaluate("document.getElementById('log').getBoundingClientRect().height")
        print(f"  title-{w}: lit columns {t['minC']}..{t['maxC']} inside {t['firstOn']}..{t['lastOn']}, log {log_h:.0f}px")
        r.finish()


RUNS = {
    "desktop-a": (desktop_a, {}), "desktop-b": (desktop_b, {}), "phone-a": (phone_a, {"phone": True}),
    "phone-b": (phone_b, {"phone": True}), "keyboard": (keyboard, {}), "reduced": (reduced, {"reduced": True}),
    "perf": (perf, {}),
    "landscape": (landscape, {"phone": True, "size": (844, 390)}),
}


def main():
    subprocess.run(["node", os.path.join(ROOT, "scripts", "build.mjs")], check=True, capture_output=True)
    names = [a for a in sys.argv[1:] if a in RUNS] or list(RUNS)
    os.makedirs(SHOTS, exist_ok=True)
    url = serve()
    print(f"serving {ROOT} at {url} with CSP headers")
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
        if len(sys.argv) == 1 or "title" in sys.argv:
            title_fit(browser, url)
        for n in names:
            fn, opts = RUNS[n]
            r = Run(browser, url, n, **opts)
            fn(r)
            r.finish()
        browser.close()
    print("all runs passed")


if __name__ == "__main__":
    main()
