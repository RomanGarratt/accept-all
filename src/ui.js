// The DOM side of the game: the narration log, the ghost button with its timer bar, the options, the text line and
// the signal meter. It only draws what it is told and reports what the player did; game rules live in engine.js.
//
// Accessibility notes: the log is role="log" with aria-live="polite" so new lines are announced without moving focus.
// Options are real buttons. When drift scrambles a line on screen, screen readers get the real words (sr-only copy).
import { HINTS } from "./story.js";

const $ = (id) => document.getElementById(id);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const SCRAMBLE = "#%&@$*+=?/<>{}[]";

export function createUI({ onAccept, onChoose, onSubmit, onEscape }) {
  const el = {
    log: $("log"), intro: $("intro"), controls: $("controls"), ghost: $("ghost"), ghostLabel: $("ghost-label"),
    ghostFill: $("ghost-fill"), options: $("options"), line: $("line"), lineLabel: $("line-label"), input: $("line-input"),
    mirror: $("line-mirror"), rest: $("line-rest"), help: $("line-help"), keys: $("keys"), meter: $("meter"),
    autotype: $("autotype"), panel: $("panel"),
  };
  const touch = window.matchMedia("(pointer: coarse)").matches;
  let prediction = "";
  let revealTimers = [];
  let lastSignal = null;
  let flash = 0;

  // ---------------------------------------------------------------- log
  function addLine(l, { scramble }) {
    const p = document.createElement("p");
    if (l.kind && l.kind !== "narration") p.className = l.kind === "echo-ghost" ? "echo ghosted" : l.kind;
    if (scramble && l.kind === "narration") {
      // the real words for assistive tech, a scrambled copy that settles for the eye
      const real = document.createElement("span");
      real.className = "sr-only";
      real.textContent = l.text;
      const vis = document.createElement("span");
      vis.setAttribute("aria-hidden", "true");
      vis.className = "vis";
      p.append(real, vis);
      settle(vis, l.text);
    } else {
      p.textContent = l.text;
    }
    el.log.append(p);
    el.log.scrollTop = el.log.scrollHeight;
  }

  async function settle(span, text) {
    const chars = [...text];
    const hit = chars.map((c) => c !== " " && Math.random() < 0.32);
    const steps = 9;
    for (let k = 0; k <= steps; k++) {
      const edge = (k / steps) * chars.length;
      span.textContent = chars.map((c, i) => (hit[i] && i >= edge ? SCRAMBLE[(Math.random() * SCRAMBLE.length) | 0] : c)).join("");
      if (k < steps) await sleep(50);
    }
  }

  /** Print lines in order, honouring each line's wait. Older lines dim so the newest batch is easy to find. */
  async function print(lines, { scramble = false, fast = false } = {}) {
    for (const p of el.log.querySelectorAll("p:not(.old)")) p.classList.add("old");
    for (const l of lines) {
      addLine(l, { scramble });
      if (l.wait) await sleep(fast ? Math.min(l.wait, 250) : l.wait);
    }
  }

  function clearLog() { el.log.textContent = ""; }

  /** The input line types by itself (ending B). Decorative: the same words go to the log. */
  async function autotype(text, { fast }) {
    el.autotype.hidden = false;
    el.autotype.textContent = "";
    if (fast) { el.autotype.textContent = text; return; }
    for (const ch of text) {
      el.autotype.textContent += ch;
      await sleep(ch === " " ? 70 : 45);
    }
    await sleep(400);
  }

  // ---------------------------------------------------------------- controls
  function hideControls() {
    el.ghost.hidden = true;
    el.line.hidden = true;
    el.options.textContent = "";
    el.keys.textContent = "";
    revealTimers.forEach(clearTimeout);
    revealTimers = [];
  }

  function render(view, { selfAccept }) {
    hideControls();
    if (!view.autotype) el.autotype.hidden = true;
    el.intro.hidden = view.scene !== "title";

    // the text line, only on beats that take typed words
    if (view.input) {
      el.line.hidden = false;
      el.lineLabel.textContent = view.input.label;
      el.input.value = "";
      prediction = view.input.prediction || "";
      el.input.setAttribute("aria-label", view.input.label + (prediction ? `. It predicts: ${prediction}` : ""));
      updateGhostText();
      el.help.textContent = touch ? "" : prediction ? HINTS.keysTyping : "Enter sends.";
      el.help.hidden = !el.help.textContent;
    } else {
      prediction = "";
    }

    // the ghost
    if (view.ghost) {
      el.ghost.hidden = false;
      el.ghostLabel.textContent = view.ghost.label;
      el.ghost.classList.toggle("loud", view.ghost.loud);
      el.ghost.querySelector(".ghost-key").textContent = touch ? "tap" : "tab";
      el.ghost.querySelector(".ghost-timer").hidden = !selfAccept;
      el.ghost.setAttribute("aria-label", `Suggested: ${view.ghost.label}. ${selfAccept ? "Takes itself if you wait. " : ""}Enter or Tab accepts.`);
      setGhost(view.ghost);
    }

    // the options
    view.options.forEach((o) => {
      const li = document.createElement("li");
      const b = document.createElement("button");
      b.type = "button";
      b.dataset.n = o.n;
      if (o.plain) { b.className = "plain"; b.textContent = o.label; }
      else {
        const num = document.createElement("span");
        num.className = "num";
        num.textContent = o.n;
        num.setAttribute("aria-hidden", "true");
        const lab = document.createElement("span");
        lab.textContent = o.label;
        b.append(num, lab);
      }
      b.addEventListener("click", () => onChoose(o.n));
      li.append(b);
      if (o.revealAfterMs && !touch) {
        li.hidden = true;
        revealTimers.push(setTimeout(() => { li.hidden = false; }, o.revealAfterMs));
      }
      el.options.append(li);
    });

    if (!touch && !view.input) el.keys.textContent = view.ghost ? HINTS.keys : view.options.length ? "1 to 9 choose." : "";
  }

  function setGhost(g) {
    if (!g) return;
    el.ghostFill.style.transform = `scaleX(${Math.max(0, g.remaining).toFixed(3)})`;
    el.ghost.classList.toggle("held", !!g.waiting);
  }

  // ghost text inside the field: the rest of the prediction after what you typed, while you still agree with it
  function updateGhostText() {
    const typed = el.input.value;
    const agrees = prediction && prediction.toLowerCase().startsWith(typed.toLowerCase());
    el.mirror.textContent = typed;
    el.rest.textContent = agrees ? prediction.slice(typed.length) : "";
  }

  /** Put focus where a keyboard player expects it: the text line, else the ghost, else the first option. */
  function focusPrimary(view) {
    if (view.input) return el.input.focus();
    if (view.ghost) return el.ghost.focus();
    const first = el.options.querySelector("li:not([hidden]) button");
    if (first) first.focus();
    else el.log.focus();
  }

  function focusOptions() {
    const first = el.options.querySelector("li:not([hidden]) button");
    if (first) first.focus();
    else document.getElementById("motion").focus();
  }

  // ---------------------------------------------------------------- meter
  function setMeter(signal) {
    const filled = Math.round(signal / 10);
    const bar = "#".repeat(filled) + ".".repeat(10 - filled);
    const span = el.meter.querySelector(".meter-text");
    span.textContent = "";
    const word = document.createElement("span");
    word.className = "meter-word";
    word.textContent = "signal ";
    span.append(word, `[${bar}] ${String(signal).padStart(3, " ")}`);
    el.meter.setAttribute("aria-label", `Signal ${signal} of 100`);
    if (lastSignal !== null && signal !== lastSignal) {
      span.classList.toggle("up", signal > lastSignal);
      clearTimeout(flash);
      flash = setTimeout(() => span.classList.remove("up"), 900);
    }
    lastSignal = signal;
  }

  // ---------------------------------------------------------------- events
  el.ghost.addEventListener("click", () => onAccept("tap"));
  el.input.addEventListener("input", updateGhostText);
  el.line.addEventListener("submit", (e) => {
    e.preventDefault();
    const v = el.input.value;
    if (!v.trim()) return;
    onSubmit(v);
  });

  return {
    el, touch, print, clearLog, autotype, render, hideControls, setGhost, focusPrimary, focusOptions, setMeter,
    scrollLog() { el.log.scrollTop = el.log.scrollHeight; },
    clearInput() { el.input.value = ""; updateGhostText(); },
    isSurface: (node) => node === el.ghost || node === el.input,
    caretAtEnd: () => el.input.selectionStart === el.input.value.length && el.input.selectionEnd === el.input.value.length,
    inputAgrees: () => !!el.rest.textContent || (!el.input.value && !!prediction),
    hasPrediction: () => !!prediction,
    onEscape,
  };
}
