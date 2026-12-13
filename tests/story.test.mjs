// node --test tests/: checks the script as data and plays it through the engine.
// Every option leads somewhere, every beat can be left, both endings are reachable, the name reaches the ending,
// and no line uses an em dash, an en dash, or a hyphen standing in for one.
import test from "node:test";
import assert from "node:assert/strict";
import * as story from "../src/story.js";
import { createEngine, sanitizeName } from "../src/engine.js";

const { BEATS, SCENES, START } = story;
const targets = (b) => [
  b.then, b.next, b.branch?.to, b.branch?.else, b.ghost?.to, b.input?.to,
  ...(b.options || []).map((o) => o.to),
].filter(Boolean);

test("every target exists and every scene is defined", () => {
  for (const [id, b] of Object.entries(BEATS)) {
    assert.ok(SCENES[b.scene], `${id} has unknown scene ${b.scene}`);
    for (const t of targets(b)) assert.ok(t === "@restart" || BEATS[t], `${id} points to missing ${t}`);
  }
});

test("no dead ends: every beat can be left", () => {
  for (const [id, b] of Object.entries(BEATS)) {
    assert.ok(targets(b).length > 0, `${id} has no way out`);
  }
});

test("every beat is reachable from the start", () => {
  const seen = new Set([START]);
  const queue = [START];
  while (queue.length) {
    const b = BEATS[queue.shift()];
    for (const t of targets(b)) if (t !== "@restart" && !seen.has(t)) { seen.add(t); queue.push(t); }
  }
  seen.add("end.completed"); // reached when the signal hits zero, from anywhere
  for (const id of Object.keys(BEATS)) assert.ok(seen.has(id), `${id} is unreachable`);
});

function allText(value, out = []) {
  if (typeof value === "string") out.push(value);
  else if (Array.isArray(value)) value.forEach((v) => allText(v, out));
  else if (value && typeof value === "object") Object.values(value).forEach((v) => allText(v, out));
  return out;
}

test("copy has no em dashes, en dashes or spaced hyphens", () => {
  for (const s of allText(story)) {
    assert.ok(!/[—–]/.test(s), `dash in: ${s}`);
    assert.ok(!/\s-\s|--/.test(s), `hyphen standing in for a dash in: ${s}`);
  }
});

test("credits name no employer or client", () => {
  for (const s of allText(story)) assert.ok(!/lockheed|ucf|central florida/i.test(s), `employer named in: ${s}`);
});

// ---------------------------------------------------------------- play throughs
const texts = (lines) => lines.map((l) => l.text).join("\n");

test("accepting everything reaches ending B, and wake up returns to the rig at a sliver", () => {
  const e = createEngine(story);
  let log = texts(e.start());
  let guard = 0;
  while (!e.view().ending && guard++ < 50) log += texts(e.accept("timer"));
  assert.equal(e.view().ending, "completed");
  assert.equal(e.view().beat, "end.completed");
  assert.match(log, /Day 1,413/);
  const opts = e.view().options;
  assert.deepEqual(opts.map((o) => o.label), ["wake up"]);
  e.choose(1);
  assert.equal(e.view().beat, "rig.wake");
  assert.equal(e.state.signal, story.SIGNAL.wake);
});

test("the ghost timer accepts on its own, waits while paused, and never fires without self accept", () => {
  const e = createEngine(story);
  e.start();
  assert.equal(e.tick(60_000, { selfAccept: false }), null);
  assert.equal(e.tick(60_000, { paused: true }), null);
  assert.equal(e.view().beat, "title.start");
  let fired = null;
  for (let i = 0; i < 200 && !fired; i++) fired = e.tick(100);
  assert.ok(fired, "timer fired");
  assert.equal(e.view().beat, "rig.wake");
});

function playToDoor(e, { name = "Ana", duel = "type" } = {}) {
  e.start();
  e.submit("hello");
  assert.equal(e.view().beat, "rig.wake");
  for (let i = 1; i <= 4; i++) e.choose(i); // phone, plant, cable, sentence: numbers stay put
  assert.equal(e.view().beat, "rig.sentence");
  e.submit("I made coffee this morning.");
  assert.equal(e.view().beat, "rig.wake");
  assert.deepEqual(e.view().options.map((o) => o.n), [5], "used options leave gaps, stand up stays 5");
  e.choose(5); // stand up
  assert.equal(e.view().beat, "floor.hub");
  for (let i = 1; i <= 3; i++) e.choose(i);
  e.choose(4); // walk to the far door
  assert.equal(e.view().beat, "completion.arrive");
  e.choose(1); // keep walking
  assert.equal(e.view().beat, "completion.duel1");
  if (duel === "type") { e.submit("tired"); e.submit("make toast"); e.submit(name); }
  else { e.choose(1); e.choose(1); e.choose(1); }
  return e;
}

test("ending A: the typed name reaches the kitchen", () => {
  const e = playToDoor(createEngine(story), { name: "Ana  <script>" });
  assert.equal(e.view().beat, "door.reach");
  assert.equal(e.view().ghost, null, "nothing is suggested at the door");
  assert.equal(e.submit("push").at(-1).kind, "note");
  const lines = e.submit("pull");
  let log = texts(lines);
  assert.equal(e.view().beat, "kitchen.morning");
  log += texts(e.choose(1));
  log += texts(e.choose(1));
  assert.match(log, /Ana script picks up on the first ring/);
  assert.equal(e.view().ending, "back");
  assert.match(log, /How this was made/);
  e.choose(1);
  assert.equal(e.view().beat, "title.start");
});

test("ending A by touch alone: tappable routes for every typed beat", () => {
  const e = createEngine(story);
  e.start();
  e.accept("tap");
  e.choose(4); // write a sentence
  e.choose(1); // good morning to the plant
  e.choose(5); // stand up
  e.choose(4); // walk to the far door
  e.choose(1);
  e.choose(1); e.choose(1); e.choose(1);
  assert.equal(e.state.name, "Mom");
  assert.equal(e.view().beat, "door.reach");
  e.choose(1); // the plain pull button
  e.choose(1); const log = texts(e.choose(1));
  assert.match(log, /Mom picks up on the first ring/);
});

test("losing all three rounds of the duel is ending B; accepting the name gives nobody", () => {
  const e = createEngine(story);
  e.start();
  e.submit("hi");
  for (let i = 1; i <= 4; i++) e.choose(i);
  e.choose(1); // good morning plant
  e.choose(5); // stand up
  for (let i = 1; i <= 4; i++) e.choose(i);
  e.choose(1);
  e.submit("I am fine.");
  e.accept("key");
  assert.notEqual(e.view().ending, "completed", "two lost rounds is not the end yet");
  e.accept("timer");
  assert.equal(e.state.name, "nobody");
  assert.equal(e.view().ending, "completed");
});

test("the nobody ending reads as a guess, not a fact", () => {
  // win the first two rounds, then let it take the name
  const f = createEngine(story);
  f.start(); f.submit("hi");
  for (let i = 1; i <= 4; i++) f.choose(i);
  f.submit("A sentence."); f.choose(5);
  for (let i = 1; i <= 4; i++) f.choose(i);
  f.choose(1);
  f.submit("tired"); f.submit("toast"); f.accept("tap");
  assert.equal(f.view().beat, "door.reach");
  f.submit("PULL");
  f.choose(1); const log = texts(f.choose(1));
  assert.match(log, /Nobody was only a guess it made/);
});

test("a name of only spaces or symbols falls back to nobody, and a typed name is kept as typed", () => {
  const to3 = () => {
    const e = createEngine(story);
    e.start(); e.submit("x");
    for (let i = 1; i <= 4; i++) e.choose(i);
    e.submit("s"); e.choose(5);
    for (let i = 1; i <= 4; i++) e.choose(i);
    e.choose(1); e.submit("tired"); e.submit("toast");
    assert.equal(e.view().beat, "completion.duel3");
    return e;
  };
  const a = to3();
  a.submit("  !!! ?? ");
  assert.equal(a.state.name, "nobody");
  const b = to3();
  b.submit("ana maría");
  assert.equal(b.state.name, "ana maría", "not capitalised or changed");
});

test("duel input rules", () => {
  playToDoor(createEngine(story), { duel: "tap" }); // the duel can be won by tapping alone
  const g = createEngine(story);
  g.start(); g.submit("x");
  for (let i = 1; i <= 4; i++) g.choose(i);
  g.submit("s"); g.choose(5);
  for (let i = 1; i <= 4; i++) g.choose(i);
  g.choose(1);
  assert.equal(g.view().beat, "completion.duel1");
  assert.equal(g.submit("ok").at(-1).kind, "note", "two letters is too short");
  assert.equal(g.view().beat, "completion.duel1");
  g.submit("i am FINE!!");
  assert.equal(g.state.duel.lost, 1, "typing its prediction loses");
});

test("names are trimmed, capped at 24 and stripped to letters, spaces, apostrophes and hyphens", () => {
  assert.equal(sanitizeName("  O'Neil-Smith 42 <b>  ", 24), "O'Neil-Smith b");
  assert.equal(sanitizeName("a".repeat(40), 24).length, 24);
  assert.equal(sanitizeName("José", 24), "José");
  assert.equal(sanitizeName("أمي 🙂", 24), "أمي", "Arabic");
  assert.equal(sanitizeName("नानी", 24), "नानी", "Devanagari keeps its vowel marks");
  assert.equal(sanitizeName("이모!!", 24), "이모", "Hangul");
});

test("touch players are told to tap, keyboard players about Tab", () => {
  assert.match(texts(createEngine(story, { touch: true }).start()), /Tap one to take it now\. .*tap enter/);
  const k = texts(createEngine(story).start());
  assert.match(k, /Tab takes one now/);
  assert.ok(!/\{take\}|\{send\}/.test(k));
});

test("signal never leaves 0..100", () => {
  const e = createEngine(story);
  e.start(); e.submit("x");
  for (let i = 0; i < 30; i++) { const o = e.view().options[0]; if (o) e.choose(o.n); if (e.view().beat === "rig.sentence") e.submit("yes"); }
  assert.ok(e.state.signal <= 100 && e.state.signal >= 0);
});
