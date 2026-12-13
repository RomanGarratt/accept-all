// Wiring: creates the renderer, the engine and the UI, and connects them.
// One loop runs every frame for the ghost timer (the renderer has its own loop for the picture).
// Every player action goes through act(): the engine returns lines, the UI prints them, then the picture and the
// controls catch up with the new state. Nothing is stored and nothing is sent anywhere.
import * as story from "./story.js";
import { createEngine } from "./engine.js";
import { createRenderer } from "./render.js";
import { createUI } from "./ui.js";
import { PLATES } from "./plates.js";

const root = document.documentElement;
root.classList.add("js");

const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
let motionOff = reducedMotion; // "skip the motion": still plates, no self accepting ghost, no scramble
let busy = false; // printing lines with pauses: no input, no timer
let typingUntil = 0;
let lastKeyboard = false;

const engine = createEngine(story, { touch: window.matchMedia("(pointer: coarse)").matches });
const renderer = createRenderer(document.querySelector("canvas.plate"), {
  onColours: (bg) => root.style.setProperty("--bg", bg),
});
const ui = createUI({
  onAccept: (source) => act(() => engine.accept(source), { accepted: true }),
  onChoose: (n) => act(() => engine.choose(n)),
  onSubmit: (text) => act(() => engine.submit(text)),
});

// ---------------------------------------------------------------- picture follows state
let currentScene = null;
function syncPicture(view) {
  const def = view.sceneDef;
  if (view.scene !== currentScene) {
    currentScene = view.scene;
    renderer.setPlate(PLATES[def.plate] || null, def.focal);
    // lazy load the next scene's sheet while this one plays
    const i = story.SCENE_ORDER.indexOf(view.scene);
    const nextId = story.SCENE_ORDER[i + 1];
    if (nextId) renderer.preload(PLATES[story.SCENES[nextId].plate]);
    root.classList.toggle("paper", !!def.look?.warm);
  }
  const phone = window.innerWidth < 720;
  renderer.setLook({
    signal: (phone && def.look?.phoneSignal) || (def.look?.signal ?? view.signal),
    black: def.black,
    fit: def.fit || "contain",
    warm: def.look?.warm ?? 0,
    title: !!def.look?.title,
  });
  ui.setMeter(view.signal);
}

// The stage is the part of the screen the story panel leaves free. The renderer frames the scene's subject there.
// Desktop: beside the panel (or above it on the title, which is centred). Phone: above the panel.
function fitStage() {
  const W = window.innerWidth, H = window.innerHeight;
  const top = document.querySelector(".bar").getBoundingClientRect().bottom;
  const p = ui.el.panel.getBoundingClientRect();
  const above = { x: 0, y: top, w: W, h: Math.max(40, p.top - top) };
  const beside = { x: p.right, y: top, w: Math.max(40, W - p.right), h: H - top };
  const landscapePhone = H < 500 && W > H;
  const title = currentScene === "title" && !landscapePhone;
  const pick = (W < 720 && !landscapePhone) || title ? above : above.w * above.h > beside.w * beside.h ? above : beside;
  renderer.setStage(pick);
}
if ("ResizeObserver" in window) new ResizeObserver(() => fitStage()).observe(ui.el.panel);

// ---------------------------------------------------------------- one action
async function act(fn, { accepted = false, playing = false } = {}) {
  if (busy) return;
  // move focus only if the player was already in the game (or pressed a game key): never steal it from the header
  const hadFocusInPanel = playing || ui.el.panel.contains(document.activeElement) || document.activeElement === document.body;
  const lines = fn();
  if (!lines || !lines.length) return;
  busy = true;
  const view = engine.view();
  const note = lines.length && lines[lines.length - 1].kind === "note"; // an invalid entry: stay on the beat
  if (!note) ui.hideControls();
  // the look changes as soon as the choice is made, so the player sees cause and effect
  syncPicture(view);
  const typedAt = view.autotype ? lines.findIndex((l) => l.text === view.autotype) : -1;
  if (typedAt >= 0) {
    // ending B: the input line types the verdict by itself, then the log says it for screen readers
    await ui.print(lines.slice(0, typedAt));
    await ui.autotype(view.autotype, { fast: motionOff });
    await ui.print(lines.slice(typedAt), { fast: motionOff });
  } else {
    await ui.print(lines, { scramble: !motionOff && view.signal < 25, fast: false });
  }
  busy = false;
  if (note) { ui.clearInput(); ui.el.input.focus(); return; }
  ui.render(engine.view(), { selfAccept: !motionOff });
  ui.scrollLog();
  fitStage();
  // After a keyboard accept, focus goes to the first real option, not the next ghost, so a second Tab moves on
  // as Tab normally does. One Tab accepts one suggestion; holding Tab never accepts everything.
  if (lastKeyboard && hadFocusInPanel) accepted && !engine.view().input ? ui.focusOptions() : ui.focusPrimary(engine.view());
  else if (!ui.touch && hadFocusInPanel && engine.view().input) ui.el.input.focus();
}

function begin(lines) {
  ui.clearLog();
  currentScene = null;
  busy = false;
  act(() => lines);
}

// ---------------------------------------------------------------- the ghost timer
let last = performance.now();
function frame(now) {
  const dt = Math.min(100, now - last);
  last = now;
  const typing = now < typingUntil || (!ui.el.line.hidden && ui.el.input.value.length > 0);
  const fired = busy ? null : engine.tick(dt, { paused: document.hidden || typing, selfAccept: !motionOff });
  if (fired) act(() => fired, { accepted: true });
  else if (!busy) ui.setGhost(engine.view().ghost);
  requestAnimationFrame(frame);
}

// ---------------------------------------------------------------- keys
document.addEventListener("keydown", (e) => {
  lastKeyboard = true;
  const view = engine.view();
  const active = document.activeElement;
  const inField = active === ui.el.input;
  const onSurface = ui.isSurface(active);

  // Tab takes the suggestion only on the game's input surface (the ghost or the text line), never Shift+Tab
  if (e.key === "Tab" && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey && onSurface && view.ghost && !busy) {
    e.preventDefault();
    if (inField && ui.el.input.value.trim() && !ui.inputAgrees()) return; // your own words are not replaced
    act(() => engine.accept("key"), { accepted: true });
    return;
  }
  // the right arrow at the end of the line also accepts, as code editors do
  if (e.key === "ArrowRight" && view.ghost && !busy && (active === ui.el.ghost || (inField && ui.caretAtEnd() && ui.inputAgrees()))) {
    e.preventDefault();
    act(() => engine.accept("key"), { accepted: true });
    return;
  }
  if (e.key === "Escape" && (onSurface || ui.el.panel.contains(active))) {
    e.preventDefault();
    if (onSurface) ui.focusOptions();
    else document.getElementById("motion").focus();
    return;
  }
  // number keys choose, unless you are typing words
  if (!inField && /^[1-9]$/.test(e.key) && !e.altKey && !e.ctrlKey && !e.metaKey && !busy) {
    const opt = ui.el.options.querySelector(`li:not([hidden]) button[data-n="${e.key}"]`);
    if (opt) { e.preventDefault(); act(() => engine.choose(+e.key), { playing: true }); }
    return;
  }
  // arrows move between the ghost and the options
  if ((e.key === "ArrowDown" || e.key === "ArrowUp") && !inField && ui.el.controls.contains(active)) {
    const list = [ui.el.ghost, ...ui.el.options.querySelectorAll("li:not([hidden]) button")].filter((b) => !b.hidden && b.offsetParent);
    const i = list.indexOf(active);
    if (i >= 0) {
      e.preventDefault();
      list[(i + (e.key === "ArrowDown" ? 1 : list.length - 1)) % list.length].focus();
    }
  }
});
document.addEventListener("pointerdown", () => { lastKeyboard = false; }, { capture: true });
ui.el.input.addEventListener("input", () => { typingUntil = performance.now() + 2500; });
ui.el.input.addEventListener("focus", () => { typingUntil = performance.now() + 2500; });

// ---------------------------------------------------------------- header controls
const motionBtn = document.getElementById("motion");
function setMotion(off) {
  motionOff = off;
  motionBtn.setAttribute("aria-pressed", String(off));
  renderer.setMoving(!off);
  if (!busy && engine.view()) ui.render(engine.view(), { selfAccept: !off });
}
motionBtn.addEventListener("click", () => setMotion(!motionOff));
document.getElementById("restart").addEventListener("click", () => begin(engine.restart()));

// keep the panel above the on screen keyboard: track the visual viewport height
function fitViewport() {
  const h = window.visualViewport ? window.visualViewport.height : window.innerHeight;
  root.style.setProperty("--vvh", `${Math.round(h)}px`);
}
if (window.visualViewport) window.visualViewport.addEventListener("resize", fitViewport);
window.addEventListener("resize", fitViewport);
fitViewport();
ui.el.input.addEventListener("focus", () => setTimeout(() => ui.el.input.scrollIntoView({ block: "nearest" }), 300));

// ---------------------------------------------------------------- go
renderer.setMoving(!motionOff);
motionBtn.setAttribute("aria-pressed", String(motionOff));
renderer.start();
begin(engine.start());
requestAnimationFrame(frame);
// the picture is drawn with a fallback face at once; when Martian Mono arrives, the glyph ramps are measured again
document.fonts.load('400 16px "Martian Mono"').then(() => renderer.fontsChanged(), () => {});

// test hook: read only state for tests/play.py
window.__game = { engine, renderer, get busy() { return busy; } };
