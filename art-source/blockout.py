# Blender blockouts for ACCEPT ALL. Grey primitives, strong light, one camera per scene.
# Run: /home/claude/venvs/bpy/bin/python blockout.py <scene|all> [samples]
import bpy, sys, math
from mathutils import Vector

OUT = "/home/claude/art/blockout"
W, H = 1280, 720


def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene
    sc.render.engine = "CYCLES"
    sc.cycles.device = "CPU"
    sc.cycles.samples = int(sys.argv[2]) if len(sys.argv) > 2 else 48
    sc.cycles.use_denoising = True
    sc.render.resolution_x, sc.render.resolution_y = W, H
    sc.render.image_settings.file_format = "PNG"
    sc.view_settings.view_transform = "Filmic" if "Filmic" in [i.identifier for i in type(sc.view_settings).bl_rna.properties["view_transform"].enum_items] else sc.view_settings.view_transform
    w = bpy.data.worlds.new("w"); sc.world = w; w.use_nodes = True
    w.node_tree.nodes["Background"].inputs[0].default_value = (0.004, 0.004, 0.005, 1)
    return sc


def mat(name, col=0.5, emit=0.0, rough=0.7):
    m = bpy.data.materials.new(name); m.use_nodes = True
    b = m.node_tree.nodes["Principled BSDF"]
    b.inputs["Base Color"].default_value = (col, col, col, 1)
    b.inputs["Roughness"].default_value = rough
    if emit:
        b.inputs["Emission Color"].default_value = (1, 1, 1, 1)
        b.inputs["Emission Strength"].default_value = emit
    return m


def box(loc, size, m, rot=(0, 0, 0)):
    bpy.ops.mesh.primitive_cube_add(location=loc, rotation=rot)
    o = bpy.context.object; o.scale = (size[0] / 2, size[1] / 2, size[2] / 2); o.data.materials.append(m); return o


def cyl(loc, r, h, m, rot=(0, 0, 0), v=24):
    bpy.ops.mesh.primitive_cylinder_add(radius=r, depth=h, location=loc, rotation=rot, vertices=v)
    o = bpy.context.object; o.data.materials.append(m); bpy.ops.object.shade_smooth(); return o


def ball(loc, r, m, scale=(1, 1, 1)):
    bpy.ops.mesh.primitive_uv_sphere_add(radius=r, location=loc, segments=24, ring_count=12)
    o = bpy.context.object; o.scale = scale; o.data.materials.append(m); bpy.ops.object.shade_smooth(); return o


def light(kind, loc, energy, size=1.0, rot=(0, 0, 0), spot=None):
    d = bpy.data.lights.new("l", kind); d.energy = energy
    if kind == "AREA": d.size = size
    if kind == "SPOT": d.spot_size = spot or 1.0; d.spot_blend = 0.4
    if kind == "SUN": d.angle = 0.02
    o = bpy.data.objects.new("l", d); o.location = loc; o.rotation_euler = rot
    bpy.context.scene.collection.objects.link(o); return o


def cam(loc, target, lens=28):
    d = bpy.data.cameras.new("c"); d.lens = lens
    o = bpy.data.objects.new("c", d); o.location = loc
    bpy.context.scene.collection.objects.link(o)
    o.rotation_euler = (Vector(target) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()
    bpy.context.scene.camera = o; return o


def cable(points, r, m):
    cu = bpy.data.curves.new("cable", "CURVE"); cu.dimensions = "3D"; cu.bevel_depth = r; cu.bevel_resolution = 3
    s = cu.splines.new("BEZIER"); s.bezier_points.add(len(points) - 1)
    for p, co in zip(s.bezier_points, points):
        p.co = co; p.handle_left_type = p.handle_right_type = "AUTO"
    o = bpy.data.objects.new("cable", cu); bpy.context.scene.collection.objects.link(o); o.data.materials.append(m); return o


def person(x, y, m, facing=0.0, seat=0.48, lean=0.12):
    """Seated figure: torso, head, arms forward. Origin at floor."""
    c, s = math.cos(facing), math.sin(facing)
    def P(dx, dy, z): return (x + dx * c - dy * s, y + dx * s + dy * c, z)
    ball(P(0, 0, seat + 0.36), 0.2, m, (0.9, 0.62, 1.45))            # torso
    ball(P(0, 0.05 + lean, seat + 0.86), 0.125, m, (0.95, 1.0, 1.1))    # head
    box(P(0, 0.12, seat + 0.03), (0.38, 0.5, 0.14), m, (0, 0, facing))  # thighs
    box(P(0, 0.34, seat - 0.22), (0.34, 0.12, 0.44), m, (0, 0, facing))  # shins
    for sx in (-0.2, 0.2):
        box(P(sx, 0.2, seat + 0.36), (0.07, 0.42, 0.07), m, (-0.25, 0, facing))  # forearms toward the desk
    box(P(0, -0.2, seat + 0.2), (0.44, 0.06, 0.62), m, (0, 0, facing))  # chair back
    box(P(0, 0, seat - 0.04), (0.46, 0.46, 0.06), m, (0, 0, facing))    # seat
    cyl(P(0, 0, seat / 2 - 0.04), 0.03, seat, m)


def rigdesk(x, y, grey, dark, glow, facing=0.0, screen=3.0, with_person=True):
    """A desk with a monitor; the person sits at -y looking toward +y (before rotation)."""
    c, s = math.cos(facing), math.sin(facing)
    def P(dx, dy, z): return (x + dx * c - dy * s, y + dx * s + dy * c, z)
    box(P(0, 0.55, 0.72), (1.3, 0.62, 0.05), grey, (0, 0, facing))
    for sx in (-0.6, 0.6):
        box(P(sx, 0.55, 0.36), (0.05, 0.56, 0.72), grey, (0, 0, facing))
    box(P(0, 0.74, 1.08), (0.72, 0.04, 0.42), dark, (0, 0, facing))
    box(P(0, 0.715, 1.08), (0.66, 0.01, 0.36), mat("scr", 1, screen), (0, 0, facing))
    box(P(0, 0.74, 0.8), (0.08, 0.06, 0.14), dark, (0, 0, facing))
    box(P(0.52, 0.2, 0.26), (0.2, 0.44, 0.5), dark, (0, 0, facing))   # tower under the desk
    if with_person: person(x, y, grey, facing)


def scene_rig():
    reset(); grey, dark, pale = mat("g", 0.45), mat("d", 0.06), mat("p", 0.8)
    box((0, 0, -0.05), (9, 9, 0.1), mat("fl", 0.18, rough=0.35))
    box((0, 2.2, 1.6), (9, 0.1, 3.4), mat("wall", 0.3))
    box((-3.2, 0, 1.6), (0.1, 9, 3.4), mat("wall2", 0.3))
    rigdesk(0, 0, grey, dark, None, 0, screen=7.0)
    # the tether: from behind the ear, down the back, across the floor to the tower
    cable([(0.12, 0.1, 1.36), (0.3, -0.25, 1.05), (0.42, -0.5, 0.3), (0.75, -0.2, 0.03), (0.72, 0.15, 0.2)], 0.012, pale)
    # the plant: a pot and drooping stems
    cyl((-0.48, 0.5, 0.83), 0.085, 0.16, pale)
    for a in range(7):
        t = a / 7 * 6.283
        cable([(-0.48, 0.5, 0.9), (-0.48 + 0.11 * math.cos(t), 0.5 + 0.11 * math.sin(t), 1.02), (-0.48 + 0.24 * math.cos(t), 0.5 + 0.2 * math.sin(t), 0.82)], 0.009, grey)
    box((0.38, 0.38, 0.752), (0.075, 0.15, 0.008), mat("ph", 1, 2.5), (0, 0, 0.3))  # the phone, lit
    box((-0.1, 0.38, 0.755), (0.42, 0.14, 0.015), dark)                             # keyboard, untouched
    for i in range(5):  # empties
        cyl((-1.35 + i * 0.13, 0.6 - (i % 2) * 0.1, 0.06), 0.035, 0.12, pale)
    light("AREA", (2.2, -1.8, 2.6), 14, 2.5, (math.radians(55), 0, math.radians(50)))
    light("SPOT", (0.2, -2.6, 2.9), 90, rot=(math.radians(40), 0, 0), spot=0.9)
    cam((2.05, -2.55, 1.5), (-0.05, 0.3, 0.92), 30)


def scene_floor(monolith=False):
    reset(); grey, dark = mat("g", 0.42), mat("d", 0.05)
    box((0, 14, -0.05), (16, 44, 0.1), mat("fl", 0.14, rough=0.25))
    box((0, 14, 4.2), (16, 44, 0.1), mat("ce", 0.1))
    for sx in (-7.5, 7.5):
        box((sx, 14, 2), (0.1, 44, 4.3), mat("wall", 0.16))
    for row in range(9):
        y = row * 3.2
        for col, x in enumerate((-4.6, -2.3, 2.3, 4.6)):
            rigdesk(x, y, grey, dark, None, 0, screen=3.0 + (1.5 if (row + col) % 3 == 0 else 0))
        box((0, y + 1.2, 4.1), (1.0, 0.16, 0.04), mat("tube", 1, 5.0 if not monolith else 1.2))
    if monolith:
        # the Completion: a cursor the size of a building, and everything nearby leaning into it
        box((0, 33, 5.2), (4.2, 1.4, 11.5), mat("mono", 1, 9.0))
        import random; random.seed(4)
        for i in range(140):
            a = random.uniform(-1, 1); d = random.uniform(2, 22); z = random.uniform(0.4, 4)
            sz = random.uniform(0.06, 0.34)
            box((a * (1.2 + d * 0.22), 33 - d, z), (sz, sz, sz * 1.9), mat("bit", 1, random.uniform(1.5, 6)), (random.random(), random.random(), random.random()))
        light("AREA", (0, 30, 3.5), 2600, 4, (math.radians(-90), 0, 0))
    else:
        box((0, 30.6, 1.3), (1.4, 0.1, 2.6), mat("door", 0.75, 1.2))  # the far door, barely lit
        box((0, 30.7, 2.1), (16, 0.1, 4.3), mat("endwall", 0.12))
    light("AREA", (0, -3, 3.4), 220, 5, (math.radians(70), 0, 0))
    cam((0.55, -3.6, 1.55), (0, 14, 1.55 if not monolith else 2.3), 24 if not monolith else 21)


def scene_door():
    reset(); pale = mat("p", 0.8)
    box((0, 6, -0.05), (3.4, 20, 0.1), mat("fl", 0.2, rough=0.2))
    box((0, 6, 3.0), (3.4, 20, 0.1), mat("ce", 0.08))
    for sx in (-1.7, 1.7):
        box((sx, 6, 1.5), (0.1, 20, 3.1), mat("wall", 0.14))
    # end wall with an open doorway and a white room beyond it
    box((-1.15, 12, 1.5), (1.2, 0.2, 3.1), mat("ew", 0.1)); box((1.15, 12, 1.5), (1.2, 0.2, 3.1), mat("ew2", 0.1)); box((0, 12, 2.7), (1.1, 0.2, 0.7), mat("ew3", 0.1))
    box((0, 14.5, 1.5), (9, 0.1, 6), mat("beyond", 1, 14))
    light("AREA", (0, 13.2, 1.4), 5200, 1.6, (math.radians(-90), 0, 0))
    # the tether, pulled taut along the floor toward the camera, ending at a plug
    cable([(0.5, 11.6, 0.03), (0.2, 8.5, 0.03), (-0.35, 5.5, 0.03), (0.1, 3, 0.03), (0.42, 1.2, 0.03), (0.3, 0.2, 0.05)], 0.022, pale)
    cyl((0.3, 0.12, 0.05), 0.04, 0.18, pale, (math.radians(90), 0, 0))
    # a standing figure, small, halfway to the light
    g = mat("fig", 0.3)
    ball((0.1, 8.3, 1.02), 0.2, g, (0.9, 0.6, 1.9)); ball((0.1, 8.3, 1.56), 0.12, g)
    for sx in (-0.09, 0.09):
        cyl((0.1 + sx, 8.3, 0.36), 0.07, 0.72, g)
    cam((0.0, -0.9, 0.62), (0, 12, 1.5), 22)


def scene_kitchen():
    reset(); pale, grey, dark = mat("p", 0.82), mat("g", 0.5), mat("d", 0.12)
    box((0, 0, -0.05), (7, 7, 0.1), mat("fl", 0.42, rough=0.4))
    # back wall with a window (four pieces around the opening)
    for loc, size in (((-2.1, 2.5, 1.4), (2.8, 0.14, 2.9)), ((2.1, 2.5, 1.4), (2.8, 0.14, 2.9)), ((0, 2.5, 0.42), (1.5, 0.14, 0.95)), ((0, 2.5, 2.55), (1.5, 0.14, 0.6))):
        box(loc, size, mat("wall", 0.6))
    box((-3.4, 0, 1.4), (0.14, 7, 2.9), mat("wall2", 0.55))
    box((0, 2.5, 1.57), (0.04, 0.1, 1.36), pale); box((0, 2.5, 1.57), (1.5, 0.1, 0.04), pale)  # mullions
    box((0, 2.42, 0.9), (1.7, 0.3, 0.05), pale)                                              # sill
    # counter under the window, kettle, mug, plant that is alive
    box((0, 2.05, 0.45), (3.4, 0.7, 0.9), grey); box((0, 2.05, 0.92), (3.5, 0.76, 0.05), pale)
    cyl((-0.95, 2.0, 1.07), 0.11, 0.24, mat("k", 0.7, rough=0.15)); cyl((-0.95, 2.0, 1.21), 0.075, 0.04, dark)
    box((-0.8, 2.0, 1.1), (0.09, 0.03, 0.03), dark, (0, 0.5, 0))
    cyl((0.55, 2.38, 0.99), 0.09, 0.16, pale)
    import random; random.seed(7)
    for a in range(16):
        t = a / 16 * 6.283; r = random.uniform(0.16, 0.34); z = random.uniform(1.15, 1.5)
        cable([(0.55, 2.38, 1.05), (0.55 + 0.5 * r * math.cos(t), 2.38 + 0.3 * r * math.sin(t), z - 0.08), (0.55 + r * math.cos(t), 2.38 + 0.5 * r * math.sin(t), z)], 0.008, grey)
        ball((0.55 + r * math.cos(t), 2.38 + 0.5 * r * math.sin(t), z), 0.045, grey, (1, 0.3, 1.5))
    # table, two chairs, a mug, the phone face down
    cyl((0.3, 0.15, 0.74), 0.62, 0.05, pale, v=48); cyl((0.3, 0.15, 0.37), 0.05, 0.74, grey)
    cyl((0.12, 0.2, 0.82), 0.05, 0.11, pale); box((0.55, 0.0, 0.775), (0.075, 0.15, 0.01), dark, (0, 0, -0.5))
    for cx, cy, rz in ((-0.65, -0.1, 1.3), (1.2, 0.5, -1.9)):
        box((cx, cy, 0.45), (0.42, 0.42, 0.05), grey, (0, 0, rz)); box((cx - 0.2 * math.cos(rz), cy - 0.2 * math.sin(rz), 0.75), (0.05, 0.42, 0.6), grey, (0, 0, rz))
        for sx in (-0.17, 0.17):
            for sy in (-0.17, 0.17):
                cyl((cx + sx, cy + sy, 0.22), 0.02, 0.44, grey)
    # low morning sun through the window: long light on the floor
    light("SUN", (0, 8, 4), 9.0, rot=(math.radians(-66), 0, math.radians(12)))
    light("AREA", (0, 3.4, 1.6), 900, 1.6, (math.radians(-90), 0, 0))
    light("AREA", (1.5, -3, 2.6), 90, 4, (math.radians(55), 0, math.radians(20)))
    w = bpy.context.scene.world; w.node_tree.nodes["Background"].inputs[0].default_value = (0.5, 0.5, 0.5, 1); w.node_tree.nodes["Background"].inputs[1].default_value = 0.35
    cam((1.9, -3.3, 1.45), (0.1, 1.9, 1.05), 30)


SCENES = {"rig": scene_rig, "floor": lambda: scene_floor(False), "completion": lambda: scene_floor(True), "door": scene_door, "kitchen": scene_kitchen}

if __name__ == "__main__":
    import os; os.makedirs(OUT, exist_ok=True)
    which = sys.argv[1] if len(sys.argv) > 1 else "all"
    for name, fn in SCENES.items():
        if which not in ("all", name): continue
        fn(); bpy.context.scene.render.filepath = f"{OUT}/{name}.png"
        bpy.ops.render.render(write_still=True); print("rendered", name, flush=True)
