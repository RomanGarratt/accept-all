// Test harness for the renderer alone: tests/render_lab.py drives window.lab to show one plate at one signal.
import { createRenderer } from "../src/render.js";
import { PLATES } from "../src/plates.js";

const canvas = document.querySelector("canvas");
const r = createRenderer(canvas, { onColours: (bg) => { document.body.style.backgroundColor = bg; } });
window.lab = {
  r,
  async show(id, signal, { title = false, warm = 0 } = {}) {
    r.setMoving(false);
    const p = { ...PLATES[id], file: "../" + PLATES[id].file };
    const def = (await import("../src/story.js")).SCENES[id];
    const focal = def.focal;
    r.setStage(window.innerWidth < 720 ? { x: 0, y: 90, w: innerWidth, h: 270 } : { x: 648, y: 61, w: innerWidth - 648, h: innerHeight - 61 });
    r.setPlate(p, focal);
    await r.preload(p);
    r.setLook({ signal, title, warm, black: def.black });
    r.redraw();
    r.start();
    await new Promise((res) => setTimeout(res, 750));
    return { ...r.stats };
  },
};
document.fonts.load('800 20px "Martian Mono"').then(() => { r.fontsChanged(); window.labReady = true; });
