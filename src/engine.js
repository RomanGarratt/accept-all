// The game's state machine. Pure logic, no DOM and no timers of its own, so tests can play it in node.
//
// State: the signal (0 to 100), the current beat, how often each beat was visited, the duel score, the name the
// player gave, and the ghost timer. Every player action (accept, choose, submit) returns the lines to print, and
// view() describes what the UI should show now. The UI calls tick() every frame to run the ghost timer; when the
// timer runs out, tick() accepts on the player's behalf, which is the whole point of the game.
import { clamp } from "./util.js";

export function sanitizeName(text, max) {
  return String(text)
    .normalize("NFC")
    .replace(/[^\p{L}\p{M} '\-]/gu, "") // letters and marks from any script, spaces, apostrophes, hyphens
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max)
    .trim();
}

// For the duel: "I am fine." and "i am fine" are the same words.
export const normalize = (text) => String(text).toLowerCase().replace(/[^\p{L}\p{M}\p{N} ]/gu, "").replace(/\s+/g, " ").trim();

export function createEngine(story, { touch = false } = {}) {
  const { SIGNAL, GHOST, BEATS, SCENES, HINTS, START, NAME_MAX, NOBODY, DEVICE_WORDS } = story;
  const words = DEVICE_WORDS[touch ? "touch" : "key"];
  let s;

  // Conditions a beat can test with sayWhen or branch.
  const conditions = {
    lostEveryRound: () => s.duel.lost >= 3,
    nameIsNobody: () => !s.name || s.name.toLowerCase() === NOBODY,
  };

  function reset() {
    s = {
      signal: SIGNAL.start,
      beat: null,
      visits: {},
      duel: { won: 0, lost: 0 },
      name: null,
      ending: null,
      hinted: { up: false, down: false },
      ghost: null, // { total, elapsed, grace }
    };
  }

  const fill = (text) => {
    const name = s.name || NOBODY;
    return text.replace(/\{name\}/g, name).replace(/\{take\}/g, words.take).replace(/\{send\}/g, words.send);
  };
  const line = (l, kind = "narration") => (typeof l === "string" ? { text: fill(l), kind } : { kind, ...l, text: fill(l.text) });

  function linesFor(beat, id) {
    const n = s.visits[id] || 0;
    if (beat.sayWhen) for (const [cond, lines] of Object.entries(beat.sayWhen)) if (conditions[cond]()) return lines;
    if (beat.variants) return beat.variants[Math.min(n, beat.variants.length - 1)];
    return beat.say || [];
  }

  // Move to a beat. silent: arrive without printing (returning to a hub).
  function enter(id, out, silent = false) {
    if (id === "@restart") { reset(); return enter(START, out); }
    const beat = BEATS[id];
    if (!beat) throw new Error(`No beat called ${id}`);
    if (!silent) for (const l of linesFor(beat, id)) out.push(line(l));
    if (beat.drain && !silent) s.signal = Math.max(Math.min(s.signal, SIGNAL.drainFloor), s.signal - beat.drain);
    s.visits[id] = (s.visits[id] || 0) + 1;
    if (beat.branch) return enter(conditions[beat.branch.when]() ? beat.branch.to : beat.branch.else, out);
    if (beat.next) return enter(beat.next, out);
    if (beat.then) return enter(beat.then, out, true);
    s.beat = id;
    if (beat.ending) s.ending = beat.ending;
    armGhost(out);
    return out;
  }

  function armGhost(out) {
    const beat = BEATS[s.beat];
    const hasGhost = !!(beat.ghost || (beat.input && beat.input.prediction));
    if (!hasGhost) { s.ghost = null; return; }
    const chars = out.reduce((a, l) => a + l.text.length, 0);
    const scale = BEATS[s.beat].scene === "completion" ? 0.5 : 1; // the Completion gives you less time to read
    const grace = clamp(chars * GHOST.graceMsPerChar, GHOST.graceMinMs, GHOST.graceMaxMs) * scale;
    s.ghost = { total: (beat.ghostSeconds || GHOST.seconds) * 1000, elapsed: 0, grace };
  }

  // Change the signal, explain the first rise and the first fall, and hand over to ending B at zero.
  function nudge(delta, out) {
    if (!delta) return;
    s.signal = clamp(s.signal + delta, SIGNAL.min, SIGNAL.max);
    if (delta > 0 && !s.hinted.up) { s.hinted.up = true; out.push({ text: HINTS.up, kind: "hint" }); }
    if (delta < 0 && !s.hinted.down) { s.hinted.down = true; out.push({ text: HINTS.down, kind: "hint" }); }
  }

  function go(to, out, sayLines = []) {
    for (const l of sayLines) out.push(line(l));
    if (s.signal <= SIGNAL.min && !s.ending) return enter("end.completed", out);
    return enter(to, out);
  }

  const beatNow = () => BEATS[s.beat];

  // Options keep their number within a beat. A used "once" option is left out, and its number with it,
  // so 1, 2, 3, 4 always mean the same things in the same place.
  function visibleOptions() {
    const beat = beatNow();
    return (beat.options || []).map((o, i) => ({ ...o, n: i + 1 })).filter((o) => !(o.once && s.visits[o.to]));
  }

  // ---------------------------------------------------------------- actions

  /** Take the suggestion. source: "key", "tap" or "timer". */
  function accept(source = "key") {
    const beat = beatNow();
    const out = [];
    if (beat.ghost) {
      const g = beat.ghost;
      out.push({ text: ghostLabel(), kind: "echo-ghost", source });
      nudge(g.effect ?? SIGNAL.accept, out);
      return go(g.to, out, g.say);
    }
    if (beat.input && beat.input.prediction) {
      // In the duel the ghost is its prediction: taking it loses the round.
      out.push({ text: beat.input.prediction, kind: "echo-ghost", source });
      return loseRound(beat, out);
    }
    return out;
  }

  function loseRound(beat, out) {
    s.duel.lost++;
    if (beat.input.kind === "name") s.name = NOBODY;
    nudge(SIGNAL.accept, out);
    return go(beat.input.to, out, beat.input.lose);
  }

  function winRound(beat, out, delta) {
    s.duel.won++;
    nudge(delta, out);
    return go(beat.input.to, out, beat.input.win);
  }

  /** Choose option n (1 based, as the number keys and the screen show it). */
  function choose(n) {
    const opt = visibleOptions().find((o) => o.n === n);
    if (!opt) return [];
    const beat = beatNow();
    const out = [{ text: opt.label.replace(/^"|"$/g, ""), kind: "echo" }];
    if (opt.wake) return wake(out);
    if (opt.name) s.name = opt.name;
    if (opt.duel === "win") return winRound(beat, out, opt.effect ?? SIGNAL.choose);
    nudge(opt.effect ?? SIGNAL.choose, out);
    return go(opt.to, out, opt.say);
  }

  /** Submit typed words. Returns lines; an invalid entry returns a single "note" line and changes nothing. */
  function submit(raw) {
    const beat = beatNow();
    const input = beat.input;
    const text = String(raw).trim();
    if (!input || !text) return [];
    const out = [{ text, kind: "echo" }];
    if (input.kind === "free") {
      nudge(SIGNAL.typed, out);
      return go(input.to, out, input.say);
    }
    if (input.kind === "word") {
      if (normalize(text) !== input.answer) return [...out, ...input.wrong.map((l) => line(l, "note"))];
      nudge(SIGNAL.typed, out);
      return go(input.to, out, input.say);
    }
    // duel and name
    if (normalize(text) === normalize(input.prediction)) return loseRound(beat, out);
    if (input.kind === "name") {
      const name = sanitizeName(text, NAME_MAX);
      // nothing left after sanitising (only spaces or symbols): it fills the gap with its own guess
      if (!/\p{L}/u.test(name) || normalize(name) === normalize(input.prediction)) return loseRound(beat, out);
      s.name = name;
    } else if (text.replace(/\s/g, "").length < (input.min || 3)) {
      return [{ text, kind: "echo" }, { text: HINTS.tooShort, kind: "note" }];
    }
    return winRound(beat, out, SIGNAL.typed);
  }

  function wake(out = []) {
    s.signal = SIGNAL.wake;
    s.duel = { won: 0, lost: 0 };
    s.name = null;
    s.ending = null;
    s.visits = {};
    return enter("rig.wake", out);
  }

  function restart() { reset(); return enter(START, []); }

  /**
   * Run the ghost timer. dt in ms. paused: the tab is hidden or the player is typing.
   * selfAccept false (reduced motion, or "skip the motion") means the ghost waits for ever.
   * Returns the lines of an automatic accept, or null.
   */
  function tick(dt, { paused = false, selfAccept = true } = {}) {
    const g = s.ghost;
    if (!g || paused || !selfAccept) return null;
    if (g.grace > 0) { g.grace -= dt; return null; }
    g.elapsed += dt;
    if (g.elapsed >= g.total) { s.ghost = null; return accept("timer"); }
    return null;
  }

  function ghostLabel() {
    const beat = beatNow();
    const g = beat.ghost;
    if (g) return s.signal < 25 && g.louder ? g.louder : g.label;
    return beat.input && beat.input.prediction ? beat.input.prediction : null;
  }

  /** What the UI should show right now. */
  function view() {
    const beat = beatNow();
    const label = ghostLabel();
    const g = s.ghost;
    return {
      beat: s.beat,
      scene: beat.scene,
      sceneDef: SCENES[beat.scene],
      signal: s.signal,
      name: s.name,
      ending: s.ending,
      autotype: beat.autotype || null,
      ghost: label ? { label, loud: s.signal < 25, remaining: g ? 1 - g.elapsed / g.total : 1, waiting: g ? g.grace > 0 : false } : null,
      options: visibleOptions().map((o) => ({ n: o.n, label: o.label, plain: !!o.plain, revealAfterMs: o.revealAfterMs || 0 })),
      input: beat.input ? { kind: beat.input.kind, label: beat.input.label, prediction: beat.input.prediction || "" } : null,
    };
  }

  reset();
  return {
    start: () => enter(START, []),
    accept, choose, submit, tick, restart, wake, view,
    get state() { return s; },
  };
}
