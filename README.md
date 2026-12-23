# ACCEPT ALL

A short game about coming back. Five to seven minutes, two endings, drawn entirely as live ASCII in the browser.

![The opening scene: story text and choices on the left, a figure at a desk drawn in green characters on the right](docs/opening.webp)

Everyone wired the Tether into their heads to work faster. You went further than most. Every beat offers a
suggestion (the ghost) that takes itself if you wait. Taking suggestions lowers your **signal**; choosing or typing
for yourself raises it. Signal is the picture's resolution: drift and the world turns to big cold blocks, come back
and the grid gets finer and richer until the last scene, a kitchen in the morning, drawn as ink on paper. It is still
ASCII. Reality is not a different medium, it is more attention.

The game is not against tools. The line it lands on is: stay the author, read before you accept.

## Run it

No build, no dependencies at run time. Serve the folder and open it:

```sh
git clone https://github.com/RomanGarratt/accept-all.git
cd accept-all
python3 -m http.server 8000      # then open http://localhost:8000/
```

It works from any subpath (every URL is relative), so it can be copied into a folder of a larger site unchanged.

## Controls

| | Keyboard | Pointer and touch |
|---|---|---|
| choose an option | number keys 1 to 9 (numbers stay put within a beat; a used option leaves a gap), or Enter on a focused option | tap or click it |
| take the suggestion | the **right arrow** (at the end of the text line, or on the suggestion), or **Tab** with focus on the suggestion itself or in the text line while a suggestion shows. From an option or a header control, Tab moves focus as usual | tap the dashed button |
| step away from the suggestion | **Esc** or **Shift+Tab** (Tab is never trapped) | |
| type your own words | type, then Enter | tap the field, type, tap enter |
| freeze the picture and stop the self accepting ghost | "skip the motion" in the header | same |

After a keyboard accept, focus moves to the first real option, so pressing Tab twice never accepts twice.
With `prefers-reduced-motion` the game starts with "skip the motion" on: still plates, no scramble, and the ghost
waits for ever. Every typed beat has a tappable route (the duel has spoken answers to tap; the name round has "Mom").
Touch and coarse pointer players are told to tap, never about Tab. Names keep letters and marks from any script,
spaces, apostrophes and hyphens; anything else is stripped, and a name with no letters left becomes "nobody".

Layout: desktop puts the story panel on the left and the largest 16:9 picture that fits beside it; phones put the
picture in a band above the panel; phones on their side put them side by side, with the options scrolling on their own.

## How the pieces fit

```
index.html            the page: header, story panel, canvas. No inline script or style.
src/story.js          the whole script as data: scenes, beats, options, signal numbers, credits. No logic.
src/engine.js         the state machine: signal, visits, duel score, name, the ghost timer, both endings. No DOM.
src/render.js         the ASCII renderer (below)
src/ui.js             the DOM: narration log, ghost button and timer bar, options, text line, meter
src/main.js           wiring: an action goes engine -> lines -> UI, then the picture and controls catch up
src/util.js           three number helpers
src/plates.js         generated list of the background plates (do not edit by hand)
src/game.css          layout and type
public/plates/        greyscale sprite sheets, one per scene
public/fonts/         Martian Mono (latin, variable weight) and its OFL licence
scripts/build.mjs     writes src/plates.js from the files in public/plates/
scripts/make_placeholders.py   procedural placeholder plates
art-source/           the receipt: Blender blockout script, the sheet converter, small copies of each blockout and AI still
tests/story.test.mjs  node --test: routes, dead ends, both endings, the name in the ending, no dashes in copy
tests/play.py         Playwright: plays both endings on desktop and phone, keyboard only, reduced motion, frame time
tests/render-lab.*    the renderer alone, for tuning a plate at any signal (python3 tests/render_lab.py rig 0,50,100)
```

### The renderer, in three steps

1. **Sample.** The current frame of the scene's sprite sheet is drawn into a tiny canvas with one pixel per character
   cell, framed around the scene's focal point in the part of the screen the story panel leaves free (beside the panel
   on desktop and on phones held sideways, above it on a phone held upright), as the largest 16:9 box that fits with a
   small margin. Reading those pixels back gives the brightness of every cell.
2. **Level.** Brightness is stretched between its 6th and 97th percentile with a black point (so the void of a dark
   plate stays empty), smoothed over time, bent with a gamma, given a small ordered dither, and mapped to a step on
   the current ramp.
3. **Draw.** Coarse grids (four or five steps) paint runs of equal cells with a repeating shade tile, one `fillRect`
   per run. Finer grids write each row as one string with `fillText`, which is fast because the font is monospaced.

The look follows one number, the visual signal, which eases toward the game's signal over 600 ms: cell height
26 px down to 7 px on desktop (20 to 8 on phones), ramp length 4 to 60 glyphs, font weight 780 down to 360, and the
ink colour (cold grey green when drifting, neutral when present, brown ink on paper in the kitchen). Ramps are
measured, not guessed: each candidate glyph is drawn once and the ramp picks glyphs spread evenly by filled pixels.
A frame budget guard coarsens the grid by a pixel at a time if drawing averages over 11 ms.

### Add a scene

1. Add the plate to `public/plates/` (see below) and run `node scripts/build.mjs`.
2. Add the scene to `SCENES` in `src/story.js` with its plate id and focal point, and to `SCENE_ORDER`.
3. Add beats with `scene: "<id>"` and point an option of an earlier beat at the first one.
4. Run `node --test tests/story.test.mjs`; it fails on any missing target, dead end or unreachable beat.

## The asset pipeline

Scenes were blocked out in Blender (`art-source/blockout.py`: grey primitives, strong light, one camera per scene),
restyled to photographic stills with GPT Image 2.6 and given motion with Seedance 2.5, both through Higgsfield. Each
clip becomes a greyscale sprite sheet with `art-source/mksheet.py` (ffmpeg frames, greyscale, ping pong so the loop
has no jump). Small copies of every blockout and still sit beside the scripts as the receipt.

**Naming contract.** `public/plates/<id>.sheet<C>x<R>.n<N>.fps<F>.webp`: C columns, R rows, N frames read left to
right then top to bottom, F frames per second. Frames are 16:9; the engine derives the frame size from the image size
and the grid. A file with `.placeholder` before `.webp` is a procedural stand in; a real sheet with the same id
always wins. After adding or replacing a sheet, run `node scripts/build.mjs`. No code change.

Scene ids: `title`, `rig`, `floor`, `completion`, `door`, `kitchen`. The title has no real plate yet and uses its
placeholder. Regenerate the placeholders with `python3 scripts/make_placeholders.py` (numpy and Pillow).

## Tests

```sh
node --test tests/story.test.mjs     # the script and the engine, about a second
pip install playwright && playwright install chromium
python3 tests/play.py                # all browser runs, about two minutes; screenshots in shots/
python3 tests/play.py desktop-a perf # or any subset: title desktop-a desktop-b phone-a phone-b keyboard reduced perf landscape
```

`play.py` serves the folder under `/x/y/` with a strict content security policy as a real response header and
fails on any console error, failed request, CSP violation or horizontal overflow.

## What it does not do

No analytics, no storage, no network calls after load, no external hosts, no `fetch`. State lives in memory; a
reload starts again.

## How this was built

Roman Garratt directed this game: the premise, the line it lands on, and the calls on look and writing. AI coding
agents wrote much of the code, the script and the tests under his direction. The pictures were made as described in
the asset pipeline above.

## License

MIT, see `LICENSE`. Martian Mono is under the SIL Open Font License 1.1.
