// The whole script of ACCEPT ALL, as data. No logic lives here: engine.js reads it.
//
// A beat is one moment: what the narration says, what the ghost suggests, which options exist, and whether it takes
// typed words. Fields a beat can have:
//   scene       which scene (and so which plate and look) the beat belongs to
//   say         lines printed on arrival. A line is a string, or { text, kind, wait } where wait is a pause in ms
//   variants    instead of say: one list of lines per visit (the last one repeats)
//   sayWhen     { condition: lines } used instead of say when the condition holds (conditions live in engine.js)
//   ghost       the suggestion: { label, louder, to, say, effect }. It takes itself when its timer runs out.
//   options     real choices: { label, to, say, effect, once, plain, duel, name, revealAfterMs }
//   input       typed words: { kind, label, prediction, answer, to, say, win, lose, wrong, min }
//                 kind "free"  any words; kind "duel" anything but the prediction; kind "name" the same, and kept;
//                 kind "word"  one exact word (the cable)
//   then        go to this beat at once without printing it (back to a hub)
//   next        go to this beat at once and print it
//   branch      { when: condition, to, else } decided by the engine, nothing printed
//   drain       signal lost just by arriving (the Completion), never below SIGNAL.drainFloor
//   ghostSeconds  how long the ghost waits before it takes itself (default GHOST.seconds)
//   ending      "back" or "completed"; autotype: words the input line types by itself
// Text may use {name} for the name, shown exactly as typed after sanitising, for the name the player gave in the last round of the duel.

export const SIGNAL = { start: 35, accept: -12, choose: 8, typed: 12, wake: 10, min: 0, max: 100, drainFloor: 12 };

export const GHOST = {
  seconds: 6, // normal beats
  completionSeconds: 2.5, // the shortest it gets, in the last round of the duel
  graceMsPerChar: 22, // the timer waits while you read the new lines: this many ms per character
  graceMinMs: 800,
  graceMaxMs: 3500,
};

export const NAME_MAX = 24;
export const NOBODY = "nobody";

// The credits receipt. The lead edits the tool names here after the art pass; nothing else needs to change.
export const MADE =
  "Scenes blocked out in Blender, restyled to photographic stills with GPT Image 2.6 and given motion with Seedance 2.5, " +
  "both through Higgsfield, then drawn live as text in your browser. " +
  "Written and directed by Roman Garratt. Built with Claude. A spec piece: no client, no product.";

// Words that differ for touch players. {take} and {send} in any line are replaced (engine.js, fill).
export const DEVICE_WORDS = {
  key: { take: "Tab takes one now.", send: "press Enter" },
  touch: { take: "Tap one to take it now.", send: "tap enter" },
};

export const SLICE = "This is a short slice of a longer idea.";

export const HINTS = {
  // shown once each, the first time the signal rises or falls, so the grid change has a cause
  up: "The room sharpens. That was you.",
  down: "The room goes soft at the edges. That was the suggestion.",
  keys: "1 to 9 choose. On the suggestion, the right arrow or Tab takes it. Esc steps away.",
  keysTyping: "Enter sends your words. The right arrow at the end of the line, or Tab, takes the suggestion. Esc steps away.",
  tooShort: "It needs at least three letters to be surprised.",
};

// Scenes in play order. look.signal pins the picture (the kitchen is always the finest grid); warm turns it to paper;
// look.phoneSignal pins it on phones only (the title needs a finer grid to be legible at 390 px).
// fit: "contain" (default) shows the whole frame in the free part of the screen; "cover" fills the screen.
// black is the black point for auto levels (0..255): raise it where a plate's dark areas are noisy.
export const SCENES = {
  title: { plate: "title", focal: [0.5, 0.55], label: "", fit: "cover", look: { title: true, phoneSignal: 95 } },
  rig: { plate: "rig", focal: [0.47, 0.38], label: "the rig" },
  floor: { plate: "floor", focal: [0.5, 0.45], label: "the floor", black: 28 },
  completion: { plate: "completion", focal: [0.5, 0.42], label: "the completion", black: 38 },
  door: { plate: "door", focal: [0.5, 0.5], label: "the door" },
  kitchen: { plate: "kitchen", focal: [0.5, 0.42], label: "the kitchen", look: { signal: 100, warm: 1 } },
  completed: { plate: "rig", focal: [0.47, 0.38], label: "day 1,413", look: { signal: 0 } },
};
export const SCENE_ORDER = ["title", "rig", "floor", "completion", "door", "kitchen"];

export const START = "title.start";

export const BEATS = {
  // ---------------------------------------------------------------- 0. title
  "title.start": {
    scene: "title",
    say: [
      "Everyone wired the Tether into their heads to work faster. Think it, ship it. You went further than most.",
      "Here, suggestions take themselves if you wait. {take} Or type your own words and {send}.",
    ],
    ghost: { label: "begin", effect: 0, to: "rig.wake", say: ["You took the suggestion. Most of them will cost you something. That one was free."] },
    input: { kind: "free", label: "or type anything", to: "rig.wake", say: ["Your own words. It has been a while."] },
  },

  // ---------------------------------------------------------------- 1. the rig
  "rig.wake": {
    scene: "rig",
    say: [
      "Your desk. Day 1,412 of your streak.",
      "You have not typed a full sentence since spring. You have not needed to.",
      "The cable behind your ear hums. Somewhere, a build is running.",
    ],
    ghost: { label: "ship it", louder: "ship it. you always do.", to: "rig.shipped" },
    options: [
      { label: "look at the phone", to: "rig.phone", once: true },
      { label: "look at the plant", to: "rig.plant", once: true },
      { label: "touch the cable", to: "rig.cable", once: true },
      { label: "write a sentence", to: "rig.sentence", once: true },
      { label: "stand up", to: "floor.enter" },
    ],
  },
  "rig.phone": {
    scene: "rig",
    say: ["213 missed calls. 212 are from Mom.", "One is from a number you used to know by heart.", "You still know it. That is the strange part."],
    then: "rig.wake",
  },
  "rig.plant": {
    scene: "rig",
    say: [
      "A pothos. The label said it was impossible to kill.",
      "You described watering it once and accepted the result.",
      "It is doing its best. Some of the leaves are just the word leaf.",
    ],
    then: "rig.wake",
  },
  "rig.cable": {
    scene: "rig",
    say: ["The cable runs from the port behind your ear to the rig.", "The manual says: do not disconnect during a build.", "There is always a build."],
    then: "rig.wake",
  },
  "rig.sentence": {
    scene: "rig",
    say: ["A whole sentence, then. Your own. Nobody is grading it."],
    ghost: { label: "Looks good to me.", to: "rig.wake", say: ["Looks good to me, you type. It does. It always does."] },
    input: { kind: "free", label: "your sentence", to: "rig.wake", say: ["It is not a great sentence. It is yours.", "The cursor seems surprised."] },
    options: [
      {
        label: "say good morning to the plant",
        to: "rig.wake",
        say: ["\"Good morning,\" you tell the pothos, out loud. It is the best thing you have shipped all year."],
      },
    ],
  },
  "rig.shipped": {
    scene: "rig",
    variants: [
      ["You ship it. It is a settings page for the settings page.", "Three people react with a rocket. One of them is you, automatically."],
      ["You ship it. A button that makes other buttons.", "It gets forty stars. You do not remember making it."],
      ["You ship it. You are not sure what it was.", "Neither is it."],
    ],
    then: "rig.wake",
  },

  // ---------------------------------------------------------------- 2. the floor
  "floor.enter": {
    scene: "floor",
    say: [
      "You stand up. Your knees file a complaint.",
      "The cable follows you. It has more slack than you remember.",
      "Rows of rigs, all the way to the far wall. Everyone is shipping. At the end of the floor there is a door with real light under it.",
    ],
    then: "floor.hub",
  },
  "floor.hub": {
    scene: "floor",
    ghost: { label: "sit at an empty rig", louder: "sit down. it is still warm.", to: "floor.sit" },
    options: [
      { label: "talk to your neighbor", to: "floor.neighbor", once: true },
      { label: "speak to the woman who is very still", to: "floor.still", once: true },
      { label: "listen to the whispers", to: "floor.whispers", once: true },
      { label: "walk to the far door", to: "completion.arrive" },
    ],
  },
  "floor.neighbor": {
    scene: "floor",
    say: [
      "Your neighbor shipped forty features this week. Nobody asked for any of them.",
      "One of them is a dark mode for the dark mode.",
      "\"Velocity,\" he says, and means it. He used to make chairs. Good ones.",
    ],
    then: "floor.hub",
  },
  "floor.still": {
    scene: "floor",
    say: [
      "A woman sits very still at her rig. Her screen finishes itself.",
      "You start to ask if she is all right.",
      "\"Are you all right,\" she says, in your voice, before you can. Then she goes back to shipping.",
    ],
    then: "floor.hub",
  },
  "floor.whispers": {
    scene: "floor",
    say: [
      "Two people at the next rig, very quietly:",
      "\"It learns you. Once it has seen enough of you, it finishes your sentences.\"",
      "\"Then your days.\"",
      "Nobody has seen the Completion. They have only seen who it finished.",
    ],
    then: "floor.hub",
  },
  "floor.sit": {
    scene: "floor",
    variants: [
      ["You sit. The chair is still warm. Someone shipped from here until recently.", "You stand again before it gets comfortable."],
      ["You sit. It is comfortable. That is the problem with it.", "You stand, slower this time."],
      ["You sit. The rig greets you by a name you used to have.", "Standing takes two tries."],
    ],
    then: "floor.hub",
  },

  // ---------------------------------------------------------------- 3. the completion
  "completion.arrive": {
    scene: "completion",
    say: [
      "Halfway to the door, the light changes.",
      "Every screen on the floor shows the same cursor. Then the cursor turns to look at you.",
      "The Completion is here. Your options start choosing themselves faster.",
    ],
    drain: 30,
    ghostSeconds: 4.5,
    ghost: { label: "go back to your desk", louder: "go back. it is easier.", to: "completion.turned" },
    options: [{ label: "keep walking", to: "completion.face" }],
  },
  "completion.turned": {
    scene: "completion",
    say: ["You turn around. It feels like agreeing.", "You turn back. The door is further away than it was."],
    then: "completion.arrive",
  },
  "completion.face": {
    scene: "completion",
    say: [
      "It does not have a face. It has a preview of yours.",
      "\"I know what you are going to say,\" it says. \"Let me save you the trouble.\"",
    ],
    next: "completion.duel1",
  },
  "completion.duel1": {
    scene: "completion",
    say: [{ text: "Round one. It asks how you are. It has already answered for you.", kind: "round" }],
    ghostSeconds: 3.5,
    input: {
      kind: "duel",
      label: "your answer, in your words",
      prediction: "I am fine",
      to: "completion.duel2",
      win: ["It stutters. \"I am f. I am. I.\" It did not have that one."],
      lose: ["\"I am fine,\" you say. It nods. It knew."],
    },
    options: [
      { label: "\"Tired, actually.\"", duel: "win", to: "completion.duel2" },
      { label: "\"I don't know yet.\"", duel: "win", to: "completion.duel2" },
    ],
  },
  "completion.duel2": {
    scene: "completion",
    say: [{ text: "Round two. It asks what you will do next. It has already decided.", kind: "round" }],
    ghostSeconds: 3,
    input: {
      kind: "duel",
      label: "your answer, in your words",
      prediction: "ship it",
      to: "completion.duel3",
      win: ["The cursor blinks twice. It has never had to wait before."],
      lose: ["\"Ship it,\" you say. Somewhere, a build starts."],
    },
    options: [
      { label: "\"Make breakfast.\"", duel: "win", to: "completion.duel3" },
      { label: "\"Open that door.\"", duel: "win", to: "completion.duel3" },
    ],
  },
  "completion.duel3": {
    scene: "completion",
    say: [{ text: "Last round. It leans in.", kind: "round" }, "\"Who is waiting for you?\""],
    ghostSeconds: GHOST.completionSeconds,
    input: {
      kind: "name",
      label: "a name",
      prediction: NOBODY,
      to: "completion.result",
      min: 2,
      win: ["\"{name},\" you say. It has no prediction for that. The floor goes quiet."],
      lose: ["\"Nobody,\" you say. It sounds like a fact when it says it."],
    },
    options: [{ label: "\"Mom.\"", duel: "win", name: "Mom", to: "completion.result" }],
  },
  "completion.result": {
    scene: "completion",
    branch: { when: "lostEveryRound", to: "end.completed", else: "door.reach" },
  },

  // ---------------------------------------------------------------- 4. the door
  "door.reach": {
    scene: "door",
    say: [
      "It lets you pass. It does not know what else to do.",
      "The far door. Real light under it, the kind that is not a screen.",
      "The cable pulls tight. This is as far as it goes.",
      { text: "For the first time in 1,412 days, nothing is suggested.", wait: 900 },
    ],
    input: {
      kind: "word",
      label: "your move",
      answer: "pull",
      to: "kitchen.morning",
      wrong: ["The cable stays where it is. Your hand is on it."],
      say: [
        { text: "You pull.", wait: 700 },
        { text: "It comes out easier than the manual said.", wait: 1600 },
        { text: "Quiet. Real quiet. The kind with a fridge in it.", wait: 1600 },
      ],
    },
    // a plain button for touch and pointer players; the keyboard still has the word
    options: [
      {
        label: "pull",
        plain: true,
        revealAfterMs: 6000,
        to: "kitchen.morning",
        say: [
          { text: "You pull.", wait: 700 },
          { text: "It comes out easier than the manual said.", wait: 1600 },
          { text: "Quiet. Real quiet. The kind with a fridge in it.", wait: 1600 },
        ],
      },
    ],
  },

  // ---------------------------------------------------------------- 5. the kitchen
  "kitchen.morning": {
    scene: "kitchen",
    say: ["Morning.", "There is a window, and a real morning in it, and it has edges.", "Nothing hums."],
    options: [{ label: "fill the kettle", to: "kitchen.kettle" }],
  },
  "kitchen.kettle": {
    scene: "kitchen",
    say: ["The kettle takes four minutes.", "You wait all four. Nobody finishes them for you."],
    options: [{ label: "pick up the phone", to: "kitchen.call" }],
  },
  "kitchen.call": {
    scene: "kitchen",
    say: ["{name} picks up on the first ring."],
    sayWhen: {
      nameIsNobody: ["You dial the number you used to know by heart.", "Someone picks up on the first ring. Nobody was only a guess it made."],
    },
    next: "kitchen.close",
  },
  "kitchen.close": {
    scene: "kitchen",
    say: [
      { text: "\"Hey,\" you say, and a whole sentence follows it. You did not preview it first.", wait: 1400 },
      { text: "You can go back in tomorrow. The rig will still be there, and it is a good rig.", wait: 1400 },
      { text: "This time you will read before you accept.", wait: 1600 },
    ],
    next: "end.back",
  },
  "end.back": {
    scene: "kitchen",
    ending: "back",
    say: [
      { text: "ACCEPT ALL", kind: "title" },
      { text: SLICE, kind: "made" },
      { text: "Ending: back. There is one more.", kind: "made" },
      { text: `How this was made: ${MADE}`, kind: "made" },
    ],
    options: [{ label: "play again", to: "@restart", effect: 0 }],
  },

  // ---------------------------------------------------------------- ending B
  "end.completed": {
    scene: "completed",
    ending: "completed",
    autotype: "You ship it. You ship everything. Day 1,413.",
    say: [
      { text: "You ship it. You ship everything. Day 1,413.", wait: 300 },
      { text: "It is very efficient in here. Nobody has to wonder what you will say.", wait: 1200 },
      { text: "ACCEPT ALL", kind: "title" },
      { text: SLICE, kind: "made" },
      { text: "Ending: completed. There is one more.", kind: "made" },
      { text: `How this was made: ${MADE}`, kind: "made" },
    ],
    options: [{ label: "wake up", to: "rig.wake", wake: true, effect: 0 }],
  },
};
