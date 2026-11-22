# TIDELINE procedural asset builder. Run headless:
#   blender --background --factory-startup --python tools/blender/build_assets.py -- <out_dir>
# Everything here is authored from code, so all output is original work (see docs/ASSETS.md).
# Blender axes: X right, Y forward, Z up. glTF export maps +Y forward to -Z forward (three.js camera).
import bpy, math, random, sys, os
from mathutils import Vector, noise

OUT = sys.argv[sys.argv.index('--') + 1] if '--' in sys.argv else 'public/assets/models'
os.makedirs(OUT, exist_ok=True)


def C(h):
    h = h.lstrip('#')
    def lin(v):
        v /= 255.0
        return v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4
    return (lin(int(h[0:2], 16)), lin(int(h[2:4], 16)), lin(int(h[4:6], 16)))


def mix(a, b, t):
    t = max(0.0, min(1.0, t))
    return tuple(a[i] + (b[i] - a[i]) * t for i in range(3))


def scale(c, k):
    return (c[0] * k, c[1] * k, c[2] * k)


class G:
    """Plain vertex/face/colour accumulator; turned into a Blender mesh at the end."""

    def __init__(self):
        self.v, self.f, self.c = [], [], []

    def add(self, verts, faces, color):
        base = len(self.v)
        for p in verts:
            p = Vector(p)
            self.v.append(p)
            self.c.append(color(p) if callable(color) else color)
        for f in faces:
            self.f.append([i + base for i in f])
        return base

    def merge(self, other, offset=(0, 0, 0)):
        base = len(self.v)
        o = Vector(offset)
        self.v += [p + o for p in other.v]
        self.c += list(other.c)
        self.f += [[i + base for i in f] for f in other.f]


def loft(g, rings, color, cap0=True, cap1=True, closed=True):
    n = len(rings[0])
    verts = [p for r in rings for p in r]
    faces = []
    for i in range(len(rings) - 1):
        a, b = i * n, (i + 1) * n
        for j in range(n if closed else n - 1):
            k = (j + 1) % n
            faces.append([a + j, a + k, b + k, b + j])
    if cap0:
        faces.append(list(range(n - 1, -1, -1)))
    if cap1:
        faces.append(list(range((len(rings) - 1) * n, len(rings) * n)))
    return g.add(verts, faces, color)


def frames(path):
    """Parallel transport frames along a polyline."""
    pts = [Vector(p) for p in path]
    t0 = (pts[1] - pts[0]).normalized()
    ref = Vector((0, 0, 1)) if abs(t0.z) < 0.9 else Vector((1, 0, 0))
    n = t0.cross(ref).normalized()
    out = []
    for i, p in enumerate(pts):
        a = pts[max(i - 1, 0)]
        b = pts[min(i + 1, len(pts) - 1)]
        t = (b - a).normalized()
        n = (n - t * n.dot(t)).normalized()
        out.append((p, n, t.cross(n).normalized()))
    return out


def tube(g, path, radii, color, sides=8, cap=True, flat=1.0):
    rings = []
    fr = frames(path)
    for i, (p, n, b) in enumerate(fr):
        r = radii[i] if isinstance(radii, (list, tuple)) else radii
        rings.append([p + n * (math.cos(a) * r) + b * (math.sin(a) * r * flat)
                      for a in [j / sides * math.tau for j in range(sides)]])
    return loft(g, rings, color, cap, cap)


def box(g, center, size, color, rz=0.0, rx=0.0):
    cx, cy, cz = center
    sx, sy, sz = size[0] / 2, size[1] / 2, size[2] / 2
    verts = []
    for x, y, z in [(-sx, -sy, -sz), (sx, -sy, -sz), (sx, sy, -sz), (-sx, sy, -sz),
                    (-sx, -sy, sz), (sx, -sy, sz), (sx, sy, sz), (-sx, sy, sz)]:
        y2 = y * math.cos(rx) - z * math.sin(rx)
        z2 = y * math.sin(rx) + z * math.cos(rx)
        x3 = x * math.cos(rz) - y2 * math.sin(rz)
        y3 = x * math.sin(rz) + y2 * math.cos(rz)
        verts.append((cx + x3, cy + y3, cz + z2))
    faces = [[3, 2, 1, 0], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]]
    return g.add(verts, faces, color)


def lathe(g, profile, color, sides=24, center=(0, 0, 0), axis='z'):
    rings = []
    c = Vector(center)
    for r, h in profile:
        ring = []
        for j in range(sides):
            a = j / sides * math.tau
            if axis == 'z':
                ring.append(c + Vector((math.cos(a) * r, math.sin(a) * r, h)))
            elif axis == 'y':
                ring.append(c + Vector((math.cos(a) * r, h, math.sin(a) * r)))
            else:
                ring.append(c + Vector((h, math.cos(a) * r, math.sin(a) * r)))
        rings.append(ring)
    return loft(g, rings, color)


def blob(g, center, radii, color, seg=12, rings=8, disp=0.0, seed=0.0):
    """Displaced ellipsoid used only as a building block for organic forms."""
    c = Vector(center)
    verts, faces = [], []
    for i in range(rings + 1):
        th = i / rings * math.pi
        for j in range(seg):
            ph = j / seg * math.tau
            d = Vector((math.sin(th) * math.cos(ph), math.sin(th) * math.sin(ph), math.cos(th)))
            k = 1.0 + (noise.noise(d * 2.3 + Vector((seed, seed, seed))) * disp if disp else 0.0)
            verts.append(c + Vector((d.x * radii[0], d.y * radii[1], d.z * radii[2])) * k)
    for i in range(rings):
        for j in range(seg):
            a, b = i * seg + j, i * seg + (j + 1) % seg
            faces.append([a, a + seg, b + seg, b])
    return g.add(verts, faces, color)


def to_object(g, name, smooth=None):
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata([tuple(p) for p in g.v], [], g.f)
    mesh.update()
    attr = mesh.color_attributes.new('Col', 'FLOAT_COLOR', 'POINT')
    for i, c in enumerate(g.c):
        attr.data[i].color = (c[0], c[1], c[2], 1.0)
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    apply_shading(obj, smooth)
    return obj


def apply_shading(obj, smooth):
    mesh = obj.data
    if smooth is None:
        mesh.shade_flat()
    elif smooth >= 180:
        mesh.shade_smooth()
    else:
        mesh.shade_smooth()
        mesh.set_sharp_from_angle(angle=math.radians(smooth))


def organic(g, name, voxel, faces_target, color_fn, smooth_iters=8):
    """Union overlapping parts with a voxel remesh, relax it, decimate it, then paint it."""
    obj = to_object(g, name, 180)
    rem = obj.modifiers.new('r', 'REMESH')
    rem.mode = 'VOXEL'
    rem.voxel_size = voxel
    rem.use_smooth_shade = True
    sm = obj.modifiers.new('s', 'SMOOTH')
    sm.factor = 0.7
    sm.iterations = smooth_iters
    dec = obj.modifiers.new('d', 'DECIMATE')
    dec.ratio = 1.0
    dep = bpy.context.evaluated_depsgraph_get()
    count = len(obj.evaluated_get(dep).data.polygons) * 2
    dec.ratio = min(1.0, faces_target / max(count, 1))
    dep.update()
    m2 = bpy.data.meshes.new_from_object(obj.evaluated_get(dep))
    obj.modifiers.clear()
    old = obj.data
    obj.data = m2
    bpy.data.meshes.remove(old)
    m2.name = name
    while m2.color_attributes:
        m2.color_attributes.remove(m2.color_attributes[0])
    attr = m2.color_attributes.new('Col', 'FLOAT_COLOR', 'POINT')
    for i, v in enumerate(m2.vertices):
        c = color_fn(v.co)
        attr.data[i].color = (c[0], c[1], c[2], 1.0)
    m2.shade_smooth()
    return obj


# ---------- arms ----------
SKIN = C('#c98f6b')
SKIN_DK = C('#a96f4f')
NAIL = C('#e8c4b4')
SLEEVE = C('#27415a')
SLEEVE_DK = C('#1b2f42')


def capsule(g, pts, radii):
    tube(g, pts, radii, (1, 1, 1), sides=12)
    for p, r in zip((pts[0], pts[-1]), (radii[0], radii[-1])):
        blob(g, p, (r, r, r), (1, 1, 1), 12, 8)


def arc_finger(g, y, r_finger, a0, a1, R0, R1, slant):
    pts, radii = [], []
    n = 9
    for i in range(n):
        t = i / (n - 1)
        a = math.radians(a0 + (a1 - a0) * t)
        e = min(1.0, t * 2.2)
        R = R0 + (R1 - R0) * (e * e * (3 - 2 * e))
        pts.append((math.cos(a) * R, y + slant * t, math.sin(a) * R))
        radii.append(r_finger * (1.08 - 0.28 * t + 0.05 * math.sin(t * 9.4)))
    capsule(g, pts, radii)
    return pts


def forearm(g, wrist, direction, sleeve_g):
    w = Vector(wrist)
    d = Vector(direction).normalized()
    pts = [w + d * s for s in (0.0, 0.05, 0.11, 0.2, 0.32)]
    capsule(g, [tuple(p) for p in pts], [0.0255, 0.0275, 0.032, 0.039, 0.045])
    sp = [w + d * s for s in (0.062, 0.075, 0.1, 0.2, 0.34, 0.44)]
    tube(sleeve_g, [tuple(p) for p in sp], [0.0325, 0.0345, 0.0355, 0.042, 0.049, 0.053], (1, 1, 1), sides=14)
    return w, d


def skin_paint(tip_points):
    def fn(co):
        n = noise.noise(co * 60.0) * 0.5 + 0.5
        c = mix(SKIN, SKIN_DK, n * 0.32)
        for t in tip_points:
            d = (co - Vector(t)).length
            if d < 0.0095:
                c = mix(c, NAIL, 0.75)
        return c
    return fn


def sleeve_paint(co):
    n = noise.noise(co * 90.0) * 0.5 + 0.5
    return mix(SLEEVE, SLEEVE_DK, n * 0.7)


def finish_arm(name, g, sleeve_g, tips):
    hand = organic(g, name, 0.0024, 5200, skin_paint(tips), 6)
    sl = to_object(sleeve_g, name + '_sleeve', 180)
    sl.data.color_attributes.remove(sl.data.color_attributes[0])
    attr = sl.data.color_attributes.new('Col', 'FLOAT_COLOR', 'POINT')
    for i, v in enumerate(sl.data.vertices):
        c = sleeve_paint(v.co)
        attr.data[i].color = (c[0], c[1], c[2], 1.0)
    return [hand, sl]


def build_right_arm():
    """Grip around a rod running along +Y through the origin (grip radius 13.5 mm)."""
    g, s = G(), G()
    wrist = (0.060, -0.094, -0.040)
    tips = []
    for y, r in ((0.030, 0.0088), (0.009, 0.0092), (-0.012, 0.0086), (-0.031, 0.0076)):
        pts = arc_finger(g, y, r, -8, -238, 0.037, 0.0135 + r * 0.95, 0.004)
        tips.append(pts[-1])
        capsule(g, [wrist, (0.037, y, -0.004)], [0.0135, 0.0118])
    capsule(g, [wrist, (0.022, -0.012, -0.026)], [0.017, 0.0155])
    capsule(g, [(0.050, -0.066, -0.012), (0.033, -0.040, 0.016), (0.015, -0.010, 0.0235), (0.000, 0.022, 0.0225)],
            [0.0145, 0.0122, 0.0104, 0.0086])
    tips.append((0.000, 0.026, 0.0255))
    forearm(g, wrist, (0.36, -0.78, -0.50), s)
    return finish_arm('arm_right', g, s, tips)


def build_left_arm():
    """Hand closed around a crank knob whose axis lies along X, knob centre at the origin."""
    g, s = G(), G()
    wrist = (-0.012, -0.104, -0.024)
    tips = []
    specs = ((0.024, 0.0086, 128, -60, 0.040, 0.0205), (0.003, 0.009, 130, -72, 0.040, 0.0205),
             (-0.018, 0.0084, 128, -95, 0.038, 0.0240), (-0.036, 0.0074, 122, -110, 0.036, 0.0260))
    for x, r, b0, b1, R0, R1 in specs:
        pts, radii = [], []
        for i in range(9):
            t = i / 8
            b = math.radians(b0 + (b1 - b0) * t)
            e = min(1.0, t * 2.2)
            R = R0 + (R1 - R0) * (e * e * (3 - 2 * e))
            pts.append((x, math.cos(b) * R - 0.012, math.sin(b) * R))
            radii.append(r * (1.08 - 0.28 * t + 0.05 * math.sin(t * 9.4)))
        capsule(g, pts, radii)
        tips.append(pts[-1])
        capsule(g, [wrist, pts[0]], [0.0135, 0.0118])
    capsule(g, [wrist, (0.0, -0.040, -0.008)], [0.0172, 0.0168])
    capsule(g, [(-0.042, -0.078, -0.032), (-0.040, -0.048, -0.036), (-0.024, -0.016, -0.030), (-0.010, 0.010, -0.018)],
            [0.0145, 0.0122, 0.0104, 0.0086])
    tips.append((-0.010, 0.012, -0.014))
    forearm(g, wrist, (-0.38, -0.80, -0.46), s)
    return finish_arm('arm_left', g, s, tips)


# ---------- reel ----------
GRAPHITE = C('#23272c')
BRASS = C('#c49a4a')
STEEL = C('#aeb6bd')


def build_reel():
    g = G()
    # foot and stem
    box(g, (0, 0.0, -0.0165), (0.012, 0.075, 0.004), GRAPHITE)
    tube(g, [(0, 0.0, -0.016), (0, -0.002, -0.035), (0, -0.008, -0.05)], [0.0045, 0.0055, 0.008], GRAPHITE, 10)
    # gearbox
    lathe(g, [(0.0, -0.022), (0.022, -0.021), (0.026, -0.012), (0.026, 0.012), (0.022, 0.021), (0.0, 0.022)],
          lambda p: mix(GRAPHITE, BRASS, 0.0 if abs(p.x) < 0.0195 else 0.55), 24, (0, -0.012, -0.062), 'x')
    # rotor cup and spool along +Y
    lathe(g, [(0.006, -0.002), (0.019, 0.0), (0.024, 0.012), (0.0225, 0.030), (0.020, 0.033), (0.006, 0.034)],
          GRAPHITE, 24, (0, 0.012, -0.062), 'y')
    lathe(g, [(0.006, 0.034), (0.0205, 0.035), (0.0185, 0.038), (0.0178, 0.058), (0.0215, 0.062), (0.021, 0.066), (0.0, 0.067)],
          lambda p: mix(BRASS, STEEL, 0.5) if (p.y - 0.012) > 0.059 else C('#8bc3d1'), 24, (0, 0.012, -0.062), 'y')
    # bail wire
    arc = []
    for i in range(16):
        a = math.pi * (0.06 + 0.88 * i / 15)
        arc.append((math.cos(a) * 0.0285, 0.052 + math.sin(a) * 0.022, -0.062 + math.sin(a) * 0.018))
    tube(g, arc, 0.0011, STEEL, 6)
    body = to_object(g, 'reel_body', 40)
    # crank: rotates about the X axis through the gearbox centre; authored around that pivot
    h = G()
    tube(h, [(-0.022, 0, 0), (-0.040, 0, 0)], 0.0042, BRASS, 10)
    tube(h, [(-0.040, 0, 0), (-0.042, 0, -0.022), (-0.043, 0, -0.050)], [0.0036, 0.0032, 0.0032], GRAPHITE, 8)
    lathe(h, [(0.0, 0.0), (0.0095, 0.002), (0.012, 0.012), (0.0115, 0.024), (0.0, 0.028)], C('#d8c9a6'), 16, (-0.046, 0, -0.050), 'x')
    handle = to_object(h, 'reel_handle', 40)
    return [body, handle]


# ---------- boat ----------
HULL = C('#e9e7df')
STRIPE = C('#1f4e6e')
ANTIFOUL = C('#7e2f28')
TEAK = C('#a97b50')
TEAK_DK = C('#7e5a3a')
VINYL = C('#d9d2bf')


def hull_color(p):
    if p.z < 0.06:
        return ANTIFOUL
    if p.z < 0.12:
        return C('#f4f2ea')
    if 0.62 < p.z < 0.72:
        return STRIPE
    return HULL


def build_boat():
    g = G()
    n = 26
    rings = []
    for i in range(n):
        t = i / (n - 1)
        y = -2.7 + t * 5.6
        beam = 1.02 * max(0.0, 1 - max(0.0, (t - 0.42) / 0.58) ** 2.2) ** 0.9 + 0.012
        if t < 0.1:
            beam *= 0.94 + 0.06 * t / 0.1
        keel = -0.14 + 0.62 * max(0.0, (t - 0.55) / 0.45) ** 2.4
        sheer = 0.82 + 0.34 * t ** 2.4
        chine = keel + (sheer - keel) * 0.34
        floor = 0.30 + max(0.0, (t - 0.72) / 0.28) * 0.5
        half = [(0.0, keel), (beam * 0.52, keel + (chine - keel) * 0.6), (beam * 0.86, chine), (beam * 0.98, chine + (sheer - chine) * 0.62),
                (beam, sheer), (beam - 0.1, sheer + 0.02), (beam - 0.14, sheer - 0.1), (beam - 0.15, floor + 0.02), (0.0, floor)]
        ring = [(x, y, z) for x, z in half] + [(-x, y, z) for x, z in reversed(half[1:-1])]
        rings.append(ring)

    def hull_paint(p):
        inside = abs(p.x) < 0.02 and p.z > 0.25
        floor_like = p.z < 0.9 and p.z > 0.28 and abs(p.x) < 0.88
        return TEAK if (inside or floor_like) and p.z < 0.62 else hull_color(p)
    loft(g, rings, hull_paint)

    # foredeck and transom
    deck = []
    for i in range(16, n):
        r = rings[i]
        deck.append([Vector(r[4]) + Vector((0, 0, 0.005)), Vector(r[-4]) + Vector((0, 0, 0.005))])
    loft(g, deck, C('#e4e0d4'), False, False, closed=False)
    # teak strips on the cockpit sole
    for k in range(-6, 7):
        box(g, (k * 0.13, -0.5, 0.325), (0.11, 3.7, 0.02), mix(TEAK, TEAK_DK, random.random() * 0.6))
    # console and windshield frame
    box(g, (0.05, 0.42, 0.78), (0.82, 0.72, 0.96), C('#e6e3da'))
    box(g, (0.05, 0.42, 1.28), (0.86, 0.76, 0.05), STRIPE)
    box(g, (0.05, 0.20, 1.34), (0.5, 0.04, 0.06), GRAPHITE)
    lathe(g, [(0.0, 0.0), (0.17, 0.0), (0.18, 0.02), (0.17, 0.04), (0.0, 0.04)], GRAPHITE, 20, (0.05, 0.0, 1.14), 'y')
    # bench seat, cooler
    box(g, (0, -1.5, 0.52), (1.5, 0.5, 0.36), VINYL)
    box(g, (0, -1.5, 0.74), (1.5, 0.52, 0.08), C('#c9462f'))
    box(g, (0, -0.42, 0.56), (0.74, 0.44, 0.44), C('#f1efe6'))
    box(g, (0, -0.42, 0.79), (0.76, 0.46, 0.05), C('#2f7fa1'))
    # bow rail
    rail = []
    for i in range(14):
        t = i / 13
        a = (t - 0.5) * math.pi
        rail.append((math.sin(a) * 0.72, 1.55 + math.cos(a) * 1.2, 1.28 + 0.1 * math.cos(a)))
    tube(g, rail, 0.016, STEEL, 8)
    for t in (0.0, 0.25, 0.5, 0.75, 1.0):
        a = (t - 0.5) * math.pi
        x, y = math.sin(a) * 0.72, 1.55 + math.cos(a) * 1.2
        tube(g, [(x, y, 0.95), (x, y, 1.3)], 0.014, STEEL, 6, False)
    # rod holders
    for x in (-0.8, 0.8):
        tube(g, [(x, -2.15, 0.78), (x * 1.02, -2.27, 1.02)], 0.024, STEEL, 8)
    # outboard
    lathe(g, [(0.0, 0.0), (0.12, 0.04), (0.2, 0.2), (0.22, 0.42), (0.18, 0.56), (0.0, 0.62)],
          lambda p: GRAPHITE if p.z < 1.05 else C('#2b3136'), 14, (0, -2.98, 0.62), 'z')
    tube(g, [(0, -2.98, 0.66), (0, -2.98, 0.14), (0, -3.0, -0.28)], [0.09, 0.06, 0.05], GRAPHITE, 10)
    box(g, (0, -3.0, -0.3), (0.05, 0.3, 0.05), GRAPHITE)
    box(g, (0, -2.78, 0.82), (0.26, 0.2, 0.3), GRAPHITE)
    hull = to_object(g, 'boat', 38)
    glass = G()
    glass.add([(-0.42, 0.06, 1.3), (0.52, 0.06, 1.3), (0.48, -0.1, 1.72), (-0.38, -0.1, 1.72)], [[0, 1, 2, 3]], C('#bcd7e2'))
    wind = to_object(glass, 'boat_glass', None)
    prop = G()
    for i in range(3):
        a = i / 3 * math.tau
        tube(prop, [(0, 0, 0), (math.cos(a) * 0.14, 0.01, math.sin(a) * 0.14)], [0.03, 0.05], C('#3c4147'), 6)
    pr = to_object(prop, 'boat_prop', 40)
    pr.location = (0, -3.16, -0.3)
    return [hull, wind, pr]


# ---------- structures ----------
def build_lighthouse():
    g = G()
    W, R = C('#efece3'), C('#b23a2e')

    def bands(p):
        band = int(p.z / 3.2)
        base = R if band % 2 == 1 else W
        return mix(base, scale(base, 0.82), noise.noise(p * 0.7) * 0.5 + 0.5)
    prof = [(3.6, 0.0)] + [(3.4 - 1.35 * (i / 22) ** 0.85, 18.0 * i / 22 + 0.4) for i in range(23)]
    lathe(g, prof, bands, 32)
    lathe(g, [(3.9, 0.0), (3.9, 0.7), (3.45, 0.8)], C('#8e8c86'), 32)
    lathe(g, [(2.05, 18.0), (3.0, 18.25), (3.0, 18.55), (1.75, 18.6)], C('#2c3238'), 32)
    lathe(g, [(1.75, 18.55), (1.75, 19.0)], C('#343a40'), 24)
    lathe(g, [(1.85, 21.3), (1.9, 21.45), (1.0, 22.5), (0.28, 23.0), (0.2, 23.5), (0.0, 23.7)], C('#b23a2e'), 24)
    for i in range(8):
        a = i / 8 * math.tau
        tube(g, [(math.cos(a) * 1.7, math.sin(a) * 1.7, 19.0), (math.cos(a) * 1.7, math.sin(a) * 1.7, 21.35)], 0.05, C('#2c3238'), 6, False)
    for i in range(16):
        a = i / 16 * math.tau
        tube(g, [(math.cos(a) * 2.9, math.sin(a) * 2.9, 18.55), (math.cos(a) * 2.9, math.sin(a) * 2.9, 19.6)], 0.03, C('#2c3238'), 5, False)
    ring = [(math.cos(i / 40 * math.tau) * 2.9, math.sin(i / 40 * math.tau) * 2.9, 19.6) for i in range(41)]
    tube(g, ring, 0.04, C('#2c3238'), 6, False)
    # door and window surrounds
    box(g, (0, -3.42, 1.7), (1.3, 0.3, 2.5), C('#353d44'))
    box(g, (0, -3.56, 3.1), (1.6, 0.22, 0.24), W)
    # keeper cottage
    wall = C('#ece6d6')
    box(g, (7.2, 0, 1.7), (7.5, 5.2, 3.4), lambda p: mix(wall, scale(wall, 0.84), noise.noise(p * 0.8) * 0.5 + 0.5))
    roof = C('#59352c')
    g.add([(3.1, -3.0, 3.4), (11.3, -3.0, 3.4), (11.3, 0, 5.6), (3.1, 0, 5.6), (3.1, 3.0, 3.4), (11.3, 3.0, 3.4)],
          [[0, 1, 2, 3], [3, 2, 5, 4], [0, 3, 4], [1, 5, 2]], roof)
    tube(g, [(9.8, 1.2, 4.0), (9.8, 1.2, 6.2)], 0.3, C('#6d6a66'), 8)
    main = to_object(g, 'lighthouse', 35)
    glow = G()
    lathe(glow, [(0.85, 19.1), (1.2, 19.5), (1.2, 20.8), (0.85, 21.2)], C('#ffe7b0'), 16)
    for x, y in ((5.2, -2.63), (9.2, -2.63), (5.2, 2.63)):
        box(glow, (x, y, 1.9), (1.0, 0.06, 1.2), C('#ffd48a'))
    for z in (5.4, 9.8, 14.2):
        box(glow, (0, -3.0 + z * 0.075, z), (0.6, 0.3, 1.0), C('#ffd48a'))
    lamp = to_object(glow, 'lighthouse_glow', 40)
    return [main, lamp]


def plank_color(seed):
    r = random.Random(seed)
    base = mix(C('#b28e68'), C('#8d6c4e'), r.random())
    return base


def build_dock():
    """A 4 m long, 3 m wide dock segment running along Y, deck top at z = 0."""
    g = G()
    rnd = random.Random(7)
    for i in range(20):
        y = -2.0 + 0.1 + i * 0.2
        c = plank_color(i)
        box(g, (rnd.uniform(-0.03, 0.03), y, -0.03), (3.0 + rnd.uniform(-0.1, 0.06), 0.185, 0.06), c, rz=rnd.uniform(-0.006, 0.006))
    for x in (-1.2, 0.0, 1.2):
        box(g, (x, 0, -0.14), (0.12, 4.0, 0.16), C('#6e5540'))
    for x in (-1.42, 1.42):
        tube(g, [(x, -1.8, -9.0), (x, -1.8, 0.55)], [0.14, 0.13], lambda p: mix(C('#2f2a22'), C('#7d6248'), (p.z + 1.5) / 2), 10)
        tube(g, [(x, 1.8, -9.0), (x, 1.8, -0.05)], [0.14, 0.13], lambda p: mix(C('#2f2a22'), C('#7d6248'), (p.z + 1.5) / 2), 10)
        box(g, (x, 0, -0.34), (0.08, 3.9, 0.14), C('#5c4633'))
    return [to_object(g, 'dock', 32)]


def build_lantern_post():
    g = G()
    wood = C('#553a29')
    box(g, (0, 0, 1.45), (0.16, 0.16, 2.9), wood)
    box(g, (0.32, 0, 2.72), (0.74, 0.1, 0.1), wood)
    box(g, (0.2, 0, 2.48), (0.42, 0.06, 0.08), wood, rx=0.0)
    iron = C('#262a2d')
    lathe(g, [(0.0, 2.46), (0.1, 2.46), (0.13, 2.44)], iron, 8, (0.6, 0, 0))
    lathe(g, [(0.15, 2.08), (0.18, 2.06), (0.02, 2.0), (0.0, 2.0)], iron, 8, (0.6, 0, 0))
    for i in range(4):
        a = i / 4 * math.tau + 0.78
        tube(g, [(0.6 + math.cos(a) * 0.145, math.sin(a) * 0.145, 2.08), (0.6 + math.cos(a) * 0.115, math.sin(a) * 0.115, 2.45)], 0.009, iron, 5, False)
    tube(g, [(0.6, 0, 2.46), (0.6, 0, 2.68)], 0.012, iron, 6, False)
    post = to_object(g, 'lantern_post', 40)
    gl = G()
    lathe(gl, [(0.0, 2.1), (0.125, 2.11), (0.105, 2.42), (0.0, 2.43)], C('#ffd9a0'), 10, (0.6, 0, 0))
    glow = to_object(gl, 'lantern_glow', 180)
    return [post, glow]


def build_life_ring():
    g = G()
    rings = []
    N, S, R, r = 28, 10, 0.34, 0.082
    for i in range(N + 1):
        a = i / N * math.tau
        ring = []
        for j in range(S):
            b = j / S * math.tau
            d = R + math.cos(b) * r
            ring.append((math.cos(a) * d, math.sin(b) * r, math.sin(a) * d))
        rings.append(ring)

    def col(p):
        a = (math.atan2(p.z, p.x) / math.tau + 1.0) % 1.0
        return C('#c8302a') if int(a * 8 + 0.5) % 2 == 0 else C('#f3f0e8')
    loft(g, rings, col, False, False)
    return [to_object(g, 'life_ring', 180)]


def build_hut():
    """A working fishing shack: weathered boards, tin roof, canvas awning and years of clutter."""
    rnd = random.Random(3)
    W, D, H = 7.2, 4.6, 3.0
    wood = G()    # takes the wood texture in game
    props = G()   # everything else

    def faded():
        r = rnd.random()
        if r < 0.14:
            return C('#d9c4a2')  # a replaced board, still raw
        return mix(C('#a9c4c0'), C('#d3cdb8'), rnd.random())

    def stained(c):
        # Rain and salt darken the foot of the wall.
        return lambda p: mix(scale(c, 0.52), c, min(1.0, max(0.0, p.z / 0.8)) * (0.85 + 0.3 * (noise.noise(p * 3.1) + 0.5)))

    def boards_x(y, x0, x1, z0, z1):
        x = x0
        while x < x1 - 0.02:
            w = rnd.uniform(0.17, 0.27)
            w = min(w, x1 - x)
            c = faded()
            top = z1 + rnd.uniform(-0.03, 0.02)
            box(wood, (x + w / 2, y + rnd.uniform(-0.012, 0.012), (z0 + top) / 2), (w - 0.012, 0.05, top - z0), stained(c))
            x += w

    def boards_y(x, y0, y1, z0, z1):
        y = y0
        while y < y1 - 0.02:
            w = min(rnd.uniform(0.17, 0.27), y1 - y)
            c = faded()
            top = z1 + rnd.uniform(-0.03, 0.02)
            box(wood, (x + rnd.uniform(-0.012, 0.012), y + w / 2, (z0 + top) / 2), (0.05, w - 0.012, top - z0), stained(c))
            y += w

    fy = -D / 2
    # Front wall around the serving window and the door.
    boards_x(fy, -W / 2, -1.9, 0.0, H)
    boards_x(fy, -1.9, 1.7, 0.0, 0.95)
    boards_x(fy, -1.9, 1.7, 2.42, H)
    boards_x(fy, 1.7, 2.2, 0.0, H)
    boards_x(fy, 3.15, W / 2, 0.0, H)
    boards_x(fy, 2.2, 3.15, 2.25, H)
    boards_x(D / 2, -W / 2, W / 2, 0.0, H)
    boards_y(-W / 2, -D / 2, D / 2, 0.0, H)
    boards_y(W / 2, -D / 2, D / 2, 0.0, H)
    # Gable infill.
    for sx in (-W / 2, W / 2):
        y = -D / 2
        while y < D / 2:
            w = rnd.uniform(0.2, 0.28)
            top = H + 1.05 * (1 - abs(y + w / 2) / (D / 2 + 0.3))
            box(wood, (sx, y + w / 2, (H + top) / 2), (0.05, w - 0.012, top - H), faded())
            y += w
    # Frame timbers.
    timber = C('#b79a78')
    for x in (-W / 2, W / 2):
        for y in (-D / 2, D / 2):
            box(wood, (x, y, H / 2), (0.17, 0.17, H + 0.1), timber)
    for x0, x1 in ((-1.98, -1.84), (1.64, 1.78)):
        box(wood, ((x0 + x1) / 2, fy - 0.03, 1.7), (x1 - x0, 0.1, 1.6), timber)
    box(wood, (-0.1, fy - 0.03, 2.47), (3.76, 0.1, 0.12), timber)
    box(wood, (0, 0, -0.03), (W + 0.5, D + 0.6, 0.14), C('#a58a6a'))
    # Door: ledged boards, one hinge side.
    for i in range(5):
        box(wood, (2.26 + i * 0.18 + 0.08, fy - 0.01, 1.11), (0.165, 0.04, 2.2), mix(C('#c7674c'), C('#a8543f'), rnd.random()))
    for z in (0.3, 1.1, 1.95):
        box(wood, (2.68, fy - 0.045, z), (0.86, 0.03, 0.11), C('#b45a43'))
    # Counter, worn pale in the middle, on brackets.
    for i in range(3):
        box(wood, (-0.1, fy - 0.24 + i * 0.2, 0.98 + rnd.uniform(-0.004, 0.004)), (3.9, 0.19, 0.07), lambda p: mix(C('#e7d8bb'), C('#b49872'), min(1, abs(p.x + 0.1) / 1.9)))
    for x in (-1.7, -0.1, 1.5):
        box(wood, (x, fy - 0.3, 0.82), (0.08, 0.5, 0.08), timber, rx=0.5)
    # Awning posts and bench.
    for x in (-2.75, 2.0):
        tube(wood, [(x, fy - 1.55, 0.0), (x, fy - 1.55, 2.3)], 0.055, timber, 8)
    tube(wood, [(-2.9, fy - 1.55, 2.28), (2.15, fy - 1.55, 2.28)], 0.04, timber, 8)
    for i in range(3):
        box(wood, (-3.0 + 0.0, fy - 0.42 + i * 0.13 - 0.1, 0.46), (0.0 + 1.5, 0.12, 0.05), C('#c7ae88'))
    for x in (-3.55 + 0.0, -2.5):
        box(wood, (x + 0.05, fy - 0.42, 0.22), (0.07, 0.36, 0.44), timber)

    # Corrugated tin, rusting from the laps and eaves.
    def tin_slope(sign):
        n, m = 150, 9
        eave_y = sign * (D / 2 + 0.62)
        rings = []
        for j in range(m):
            t = j / (m - 1)
            y = eave_y * (1 - t)
            z = H - 0.1 + (1.3) * t
            ring = []
            for i in range(n):
                x = -W / 2 - 0.5 + (W + 1.0) * i / (n - 1)
                ring.append((x, y, z + 0.022 * math.sin(i * 1.55) + 0.012 * noise.noise(Vector((x * 0.7, y, 3)))))
            rings.append(ring)

        def tin(p):
            rust = noise.fractal(Vector((p.x * 1.3, p.y * 2.1, 1.0)), 1.0, 2.0, 4) * 0.9 + 0.32
            edge = max(0.0, 1 - (H + 1.2 - p.z) / 0.9) * 0.0 + max(0.0, (abs(p.y) - D / 2) / 0.6) * 0.6
            lap = 0.5 if (p.x % 2.0) < 0.2 else 0.0
            return mix(C('#8f9a9d'), C('#7d4a2c'), min(1.0, max(0.0, rust + edge + lap * 0.4)))
        loft(props, rings, tin, False, False, closed=False)
        # Underside, so the roof has no missing side from below.
        under = [[(a, b, c - 0.03) for a, b, c in r[::15]] for r in rings[::2]]
        loft(props, [list(reversed(r)) for r in under], C('#4d4238'), False, False, closed=False)
    tin_slope(-1)
    tin_slope(1)
    tube(props, [(-W / 2 - 0.5, 0, H + 1.24), (W / 2 + 0.5, 0, H + 1.24)], 0.07, C('#6e5b4c'), 6)
    tube(props, [(2.4, 1.0, H + 0.5), (2.4, 1.0, H + 2.0)], 0.09, C('#3a3a3a'), 10)
    lathe(props, [(0.0, H + 2.14), (0.2, H + 2.02), (0.09, H + 1.98)], C('#2a2a2a'), 10, (2.4, 1.0, 0))

    # Canvas awning: sags between its poles, with a scalloped valance.
    n, m = 36, 9
    rings = []
    for j in range(m):
        t = j / (m - 1)
        ring = []
        for i in range(n):
            u = i / (n - 1)
            x = -2.85 + 4.9 * u
            sag = 0.12 * math.sin(u * math.pi * 3) ** 2 * math.sin(t * math.pi)
            ring.append((x, fy - 0.04 - 1.5 * t, 2.72 - 0.42 * t - sag))
        rings.append(ring)

    def canvas(p):
        band = int((p.x + 2.85) / 0.49)
        c = C('#b6523e') if band % 2 == 0 else C('#e6dcc6')
        return mix(scale(c, 0.8), c, noise.noise(p * 2.2) + 0.55)
    loft(props, rings, canvas, False, False, closed=False)
    loft(props, [[(a, b, c - 0.012) for a, b, c in reversed(r)] for r in rings], lambda p: scale(canvas(p), 0.66), False, False, closed=False)
    val = []
    for i in range(n * 3):
        u = i / (n * 3 - 1)
        x = -2.85 + 4.9 * u
        drop = 0.1 + 0.1 * abs(math.sin(u * math.pi * 10))
        val.append([(x, fy - 1.55, 2.3), (x, fy - 1.55, 2.3 - drop)])
    loft(props, [[r[0] for r in val], [r[1] for r in val]], canvas, False, False, closed=False)
    loft(props, [[r[1] for r in val], [r[0] for r in val]], canvas, False, False, closed=False)

    # Shelves and stock, seen through the window.
    for z in (1.05, 1.6, 2.15):
        box(wood, (0, D / 2 - 0.34, z), (W - 1.0, 0.44, 0.04), C('#a98a68'))
    box(props, (0, D / 2 - 0.09, 1.6), (W - 0.3, 0.03, 2.9), C('#3a3128'))
    stock = [C('#b5442e'), C('#d9a94a'), C('#3e7f8e'), C('#e2dccb'), C('#5a7a4a'), C('#28343c')]
    for z in (1.07, 1.62, 2.17):
        x = -2.9
        while x < 2.9:
            kind = rnd.random()
            c = rnd.choice(stock)
            y = D / 2 - 0.34 + rnd.uniform(-0.05, 0.08)
            if kind < 0.4:  # tins
                r = rnd.uniform(0.05, 0.08)
                h = rnd.uniform(0.12, 0.2)
                lathe(props, [(0.0, 0.0), (r, 0.0), (r, h * 0.12), (r * 0.97, h * 0.16), (r * 0.97, h * 0.84), (r, h * 0.88), (r, h), (0.0, h)], lambda p, cc=c, hh=h, zz=z: C('#aab0b2') if (p.z - zz) / hh < 0.16 or (p.z - zz) / hh > 0.84 else cc, 10, (x, y, z))
                x += r * 2 + 0.05
            elif kind < 0.68:  # jars of hooks and swivels
                r = rnd.uniform(0.055, 0.075)
                lathe(props, [(0.0, 0.0), (r, 0.0), (r * 1.05, 0.14), (r * 0.7, 0.18), (r * 0.72, 0.21), (0.0, 0.21)], lambda p, cc=c: mix(C('#9fb5a8'), cc, 0.3) if p.z - 0 < 0 else mix(C('#c9d6cc'), cc, 0.25), 10, (x, y, z))
                x += r * 2 + 0.05
            else:  # boxed lures
                w = rnd.uniform(0.14, 0.24)
                h = rnd.uniform(0.08, 0.26)
                box(props, (x + w / 2, y, z + h / 2), (w, 0.16, h), c, rz=rnd.uniform(-0.1, 0.1))
                x += w + 0.04
    # Spools on a dowel, and rods racked above the counter.
    tube(props, [(-2.9, D / 2 - 0.2, 2.62), (2.9, D / 2 - 0.2, 2.62)], 0.012, C('#7d6248'), 6)
    for i in range(16):
        c = rnd.choice(stock)
        lathe(props, [(0.012, -0.05), (0.07, -0.05), (0.07, -0.04), (0.045, -0.035), (0.045, 0.035), (0.07, 0.04), (0.07, 0.05), (0.012, 0.05)], c, 10, (-2.7 + i * 0.36, D / 2 - 0.2, 2.62), 'x')

    # Rods leaning by the door, each with its own bend.
    for i in range(6):
        x = 3.32 + i * 0.075
        col = rnd.choice([C('#2a3a2e'), C('#6b2a2a'), C('#1d3a55'), C('#c9b98f')])
        tip = (x + rnd.uniform(-0.1, 0.25), fy - 0.22, 3.25 + rnd.uniform(0, 0.5))
        mid = (x + 0.02, fy - 0.24, 1.6)
        tube(props, [(x, fy - 0.5, 0.02), mid, tip], [0.016, 0.009, 0.003], col, 5, False)
        box(props, (x, fy - 0.46, 0.34), (0.03, 0.03, 0.42), C('#1a1b1d'), rx=-0.1)

    # A net hung to dry on the blind end of the front wall.
    cols, rows = 8, 12
    def net_pt(i, j):
        u = i / (cols - 1)
        v = j / (rows - 1)
        return (3.05 + 0.55 * u, fy - 0.08 - 0.05 * math.sin(u * 9 + v * 4), 2.72 - 2.05 * v - 0.26 * math.sin(u * math.pi) * (0.3 + v) + 0.06 * math.sin(u * 13))
    twine = C('#6a8a7a')
    for i in range(cols):
        tube(props, [net_pt(i, j) for j in range(rows)], 0.0065, twine, 3, False)
    for j in range(rows):
        tube(props, [net_pt(i, j) for i in range(cols)], 0.0065, twine, 3, False)

    # A string of old floats along the eave.
    pts = []
    for i in range(13):
        u = i / 12
        pts.append((-3.5 + 7.0 * u, fy - 0.62, 2.9 - 0.32 * math.sin(u * math.pi)))
    tube(props, pts, 0.008, C('#c9b88f'), 4, False)
    for i in (1, 3, 5, 7, 9, 11):
        px, py, pz = pts[i]
        c = rnd.choice([C('#c9652e'), C('#e2dccb'), C('#3e7f8e'), C('#b5442e')])
        tube(props, [(px, py, pz), (px, py, pz - 0.16)], 0.007, C('#c9b88f'), 4, False)
        r = rnd.uniform(0.1, 0.14)
        lathe(props, [(0.0, -r * 1.3), (r * 0.7, -r * 1.05), (r, -r * 0.3), (r, r * 0.3), (r * 0.7, r * 1.05), (0.0, r * 1.3)], lambda p, cc=c: mix(scale(cc, 0.72), cc, noise.noise(p * 8) + 0.5), 12, (px, py, pz - 0.16 - r * 1.3))

    # Scales on the counter.
    box(props, (0.9, fy - 0.2, 1.05), (0.34, 0.26, 0.06), C('#3a4044'))
    tube(props, [(0.9, fy - 0.2, 1.08), (0.9, fy - 0.2, 1.3)], 0.02, C('#3a4044'), 6)
    lathe(props, [(0.0, 1.3), (0.16, 1.31), (0.17, 1.34), (0.0, 1.33)], C('#b9a260'), 16, (0.9, fy - 0.2, 0))
    # An oil lamp over the counter.
    tube(props, [(-0.1, fy + 0.3, H), (-0.1, fy + 0.3, H - 0.5)], 0.006, C('#2a2a2a'), 4, False)

    hut = to_object(wood, 'hut', 34)
    extras = to_object(props, 'hut_props', 40)
    gl = G()
    lathe(gl, [(0.0, H - 0.72), (0.09, H - 0.7), (0.07, H - 0.52), (0.0, H - 0.5)], C('#ffcf8a'), 8, (-0.1, fy + 0.3, 0))
    return [hut, extras, to_object(gl, 'hut_glow', 40)]


def build_npc(name, pose, look):
    """A person from fused capsules. Heights are metres above the feet; +Y is the way they face."""
    g = G()
    hip = 0.92 if pose != 'sit' else 0.5
    chest = hip + 0.46
    neck = hip + 0.62
    head = hip + 0.8
    # Legs.
    for s in (-1, 1):
        if pose == 'sit':
            capsule(g, [(s * 0.1, 0.0, hip), (s * 0.12, 0.42, hip - 0.02), (s * 0.13, 0.46, 0.1)], [0.085, 0.07, 0.055])
            capsule(g, [(s * 0.13, 0.42, 0.08), (s * 0.13, 0.56, 0.05)], [0.055, 0.05])
        else:
            capsule(g, [(s * 0.1, 0.0, hip), (s * 0.11, 0.02, 0.5), (s * 0.115, 0.0, 0.1)], [0.09, 0.07, 0.055])
            capsule(g, [(s * 0.115, -0.02, 0.06), (s * 0.12, 0.14, 0.05)], [0.06, 0.052])
    # Trunk.
    capsule(g, [(0, 0, hip + 0.02), (0, 0.01, hip + 0.24), (0, 0.0, chest)], [0.155, 0.15, 0.175])
    for s in (-1, 1):
        capsule(g, [(s * 0.06, 0, chest + 0.02), (s * 0.19, 0, chest + 0.03)], [0.1, 0.075])
    capsule(g, [(0, 0, chest + 0.06), (0, 0.01, neck + 0.04)], [0.08, 0.055])
    # Head, with a nose and brow so it does not read as an egg.
    capsule(g, [(0, 0.015, head - 0.06), (0, 0.02, head + 0.05)], [0.095, 0.1])
    capsule(g, [(0, 0.1, head + 0.0), (0, 0.125, head - 0.03)], [0.016, 0.02])
    capsule(g, [(-0.05, 0.095, head + 0.035), (0.05, 0.095, head + 0.035)], [0.014, 0.014])
    for s in (-1, 1):
        capsule(g, [(s * 0.095, 0.015, head + 0.0), (s * 0.1, 0.005, head - 0.03)], [0.02, 0.015])
    # Arms.
    for s in (-1, 1):
        sh = (s * 0.21, 0, chest + 0.03)
        if pose == 'lean':
            el = (s * 0.27, 0.18, chest - 0.24)
            wr = (s * 0.17, 0.44, chest - 0.3)
            ha = (s * 0.14, 0.53, chest - 0.31)
        elif pose == 'sit':
            el = (s * 0.26, 0.14, chest - 0.26)
            wr = (0.1 * s + 0.08, 0.36, chest - 0.2)
            ha = (0.08 * s + 0.1, 0.43, chest - 0.17)
        else:
            el = (s * 0.27, -0.02, chest - 0.3)
            wr = (s * 0.26, 0.06, chest - 0.56)
            ha = (s * 0.25, 0.09, chest - 0.65)
        capsule(g, [sh, el, wr], [0.068, 0.056, 0.042])
        capsule(g, [wr, ha], [0.042, 0.048])

    def paint(p):
        z = p.z
        n = noise.noise(p * 9.0) * 0.5 + 0.5
        tone = 0.86 + 0.28 * n
        if z > neck - 0.02:
            if look.get('beard') and p.y > 0.0 and z < head - 0.04:
                return scale(look['beard'], tone)
            return scale(look['skin'], 0.92 + 0.16 * n)
        far = max(abs(p.x) - 0.2, 0.0)
        if far > 0.0 and z < chest - 0.5 and pose != 'sit':
            return scale(look['skin'], 0.92 + 0.16 * n)
        if pose != 'stand' and p.y > 0.3 and z > hip + 0.03:
            return scale(look['skin'], 0.92 + 0.16 * n)
        if z < 0.13:
            return scale(look['boots'], tone)
        if z < hip + 0.02:
            return scale(look['legs'], tone)
        if look.get('apron') and p.y > 0.05 and abs(p.x) < 0.14 and z < chest + 0.04:
            return scale(look['apron'], tone)
        return scale(look['top'], tone)
    obj = organic(g, name, 0.014, 3600, paint, 5)

    # Details that must stay crisp sit on top of the fused body.
    extra = G()
    for s in (-1, 1):
        blob(extra, (s * 0.04, 0.1, head + 0.012), (0.012, 0.006, 0.01), C('#1a1a1a'), 6, 4)
    hat = look.get('hat')
    if hat == 'souwester':
        c = look['hatc']
        lathe(extra, [(0.0, head + 0.18), (0.09, head + 0.17), (0.115, head + 0.1), (0.125, head + 0.06), (0.2, head + 0.0), (0.21, head - 0.015), (0.0, head + 0.04)], c, 18, (0, 0.0, 0))
    elif hat == 'cap':
        c = look['hatc']
        lathe(extra, [(0.0, head + 0.16), (0.08, head + 0.15), (0.108, head + 0.09), (0.11, head + 0.055), (0.0, head + 0.055)], c, 16, (0, 0.012, 0))
        box(extra, (0, 0.145, head + 0.065), (0.17, 0.11, 0.016), scale(c, 0.8), rx=-0.14)
    elif hat == 'straw':
        c = look['hatc']
        lathe(extra, [(0.0, head + 0.17), (0.09, head + 0.15), (0.11, head + 0.08), (0.24, head + 0.045), (0.25, head + 0.03), (0.0, head + 0.05)], lambda p: mix(c, scale(c, 0.76), noise.noise(p * 40) + 0.5), 20, (0, 0.012, 0))
    else:
        c = look.get('hair', C('#2c2622'))
        blob(extra, (0, 0.0, head + 0.05), (0.103, 0.108, 0.082), c, 12, 8, 0.4, 3.0)
    if pose == 'sit':
        # The rod they are minding, and the crate they sit on.
        rod = [(0.1, 0.42, chest - 0.18), (0.1, 1.2, chest + 0.28), (0.1, 2.2, chest + 0.74)]
        tube(extra, rod, [0.012, 0.007, 0.002], C('#2a3a2e'), 5, False)
        box(extra, (0, -0.02, 0.21), (0.46, 0.42, 0.42), mix(C('#a58259'), C('#7e6143'), 0.5))
    return [obj, to_object(extra, name + '_x', 40)]


def build_ghost(name, pose):
    """The drowned angler. Everything is slightly wrong on purpose: too tall, too thin, arms too
    long, the head hung to one side, the jaw dropped further than a jaw should go."""
    rnd = random.Random(13 if pose == 'stand' else 17)
    g = G()
    bones = G()
    if pose == 'stand':
        hip = 1.12
        lean = 0.1
        chest = (0.02, lean, hip + 0.62)
        neck = (0.06, lean + 0.12, hip + 0.84)
        head = (0.15, lean + 0.2, hip + 0.9)   # hangs forward and off to one side
    else:
        hip = 0.5
        chest = (0.0, 0.2, hip + 0.5)          # hunched right over
        neck = (0.0, 0.34, hip + 0.6)
        head = (-0.06, 0.46, hip + 0.56)

    # Ribcage and spine, thin enough to read through the coat.
    capsule(g, [(0, 0, hip), (0.0, chest[1] * 0.5, hip + 0.3), chest], [0.1, 0.092, 0.125])
    for s in (-1, 1):
        capsule(g, [(chest[0] + s * 0.03, chest[1], chest[2]), (chest[0] + s * 0.2, chest[1] - 0.02, chest[2] + 0.03)], [0.07, 0.05])
    capsule(g, [chest, neck, tuple(Vector(head) + Vector((0, -0.02, 0.0)))], [0.05, 0.034, 0.03])

    # Legs: long bones, knobbly joints.
    for s in (-1, 1):
        if pose == 'stand':
            knee = (s * 0.1, 0.03, 0.6)
            capsule(g, [(s * 0.08, 0, hip), knee], [0.07, 0.045])
            capsule(g, [knee, (s * 0.09, -0.02, 0.08)], [0.05, 0.032])
            capsule(g, [(s * 0.09, -0.02, 0.05), (s * 0.1, 0.2, 0.03)], [0.04, 0.03])
        else:
            knee = (s * 0.12, 0.42, hip + 0.1)
            capsule(g, [(s * 0.08, 0.02, hip), knee], [0.07, 0.045])
            capsule(g, [knee, (s * 0.13, 0.5, 0.06)], [0.05, 0.03])
            capsule(g, [(s * 0.13, 0.5, 0.05), (s * 0.13, 0.68, 0.03)], [0.04, 0.03])

    # Arms and hands with fingers that go on too long.
    hands = []
    for s in (-1, 1):
        sh = (chest[0] + s * 0.21, chest[1] - 0.02, chest[2] + 0.03)
        if pose == 'stand':
            el = (sh[0] + s * 0.1, sh[1] + 0.02, sh[2] - 0.5)
            wr = (sh[0] + s * 0.1, sh[1] + 0.12, sh[2] - 1.02)
            tip = Vector((s * 0.02, 0.05, -1))
        else:
            el = (sh[0] + s * 0.14, sh[1] + 0.22, sh[2] - 0.32)
            wr = (0.03 * s + 0.09, sh[1] + 0.52, sh[2] - 0.2)
            tip = Vector((0.0, 1, 0.1))
        capsule(g, [sh, el], [0.05, 0.034])
        capsule(g, [el, wr], [0.036, 0.024])
        w = Vector(wr)
        for f in range(4):
            spread = (f - 1.5) * 0.027
            k1 = w + tip * 0.07 + Vector((spread, spread * 0.4, 0))
            k2 = k1 + tip * 0.1 + Vector((spread * 0.6, 0.012, 0))
            k3 = k2 + tip * 0.09 + Vector((spread * 0.3, 0.03, 0))
            capsule(g, [tuple(w), tuple(k1), tuple(k2), tuple(k3)], [0.02, 0.012, 0.009, 0.004])
            hands.append(tuple(k3))

    # Skull: narrow, long, with the jaw hanging open.
    h = Vector(head)
    capsule(g, [tuple(h + Vector((0, 0, 0.1))), tuple(h + Vector((0, 0.02, -0.03)))], [0.09, 0.072])
    jaw = h + Vector((0.0, 0.05, -0.17))
    capsule(g, [tuple(h + Vector((-0.06, 0.0, -0.04))), tuple(jaw + Vector((-0.03, 0, 0)))], [0.022, 0.018])
    capsule(g, [tuple(h + Vector((0.06, 0.0, -0.04))), tuple(jaw + Vector((0.03, 0, 0)))], [0.022, 0.018])
    capsule(g, [tuple(jaw + Vector((-0.03, 0, 0))), tuple(jaw + Vector((0.03, 0, 0)))], [0.02, 0.02])
    capsule(g, [tuple(h + Vector((-0.04, 0.075, 0.045))), tuple(h + Vector((0.04, 0.075, 0.045)))], [0.016, 0.016])

    def flesh(p):
        n = noise.noise(p * 14.0) * 0.5 + 0.5
        m = noise.fractal(p * 5.0, 1.0, 2.0, 3) * 0.6 + 0.5
        c = mix(C('#b9c4c4'), C('#6c7d80'), n * 0.8)
        return mix(c, C('#41524f'), max(0.0, m - 0.45))  # drowned bruising
    obj = organic(g, name, 0.0085, 10000, flesh, 4)

    x = G()
    # Holes: the eyes and the open mouth are simply black.
    pit = C('#020203')
    for s in (-1, 1):
        blob(x, tuple(h + Vector((s * 0.03, 0.068, 0.014))), (0.027, 0.022, 0.038), pit, 12, 8, 0.5, s + 2.0)
        # A pinprick of light far back in each socket, so they seem to look at you.
        blob(x, tuple(h + Vector((s * 0.029, 0.09, 0.006))), (0.0016, 0.001, 0.0016), C('#d8e6e6'), 6, 4)
    blob(x, tuple(h + Vector((0.0, 0.052, -0.095))), (0.036, 0.03, 0.078), pit, 10, 7)
    # Teeth along the upper jaw, a little too many.
    for i in range(15):
        if rnd.random() < 0.22:
            continue  # gaps where teeth have gone
        tx = (i - 7) * 0.0052 + rnd.uniform(-0.0012, 0.0012)
        ln = rnd.uniform(0.006, 0.02)
        box(x, tuple(h + Vector((tx, 0.088 - abs(tx) * 0.5, -0.044 - ln / 2))), (0.0038, 0.005, ln), mix(C('#6d6442'), C('#3a3424'), rnd.random()), rz=rnd.uniform(-0.3, 0.3))
    # Wet hair hanging down over the face in ropes.
    for i in range(46):
        a = rnd.uniform(0, math.tau)
        # Parted down the middle: the face shows through a gap, which is worse than hiding it.
        if math.sin(a) > 0.25 and abs(math.cos(a)) < 0.55:
            a = math.atan2(math.sin(a), 0.75 if math.cos(a) >= 0 else -0.75)
        r = rnd.uniform(0.06, 0.092)
        root = h + Vector((math.cos(a) * r, math.sin(a) * r, 0.14 - rnd.uniform(0, 0.04)))
        L = rnd.uniform(0.34, 0.8)
        pts = []
        for k in range(6):
            t = k / 5
            pts.append(tuple(root + Vector((math.cos(a) * 0.04 * t + rnd.uniform(-0.012, 0.012), math.sin(a) * 0.05 * t + rnd.uniform(-0.012, 0.012), -L * t))))
        tube(x, pts, [0.009 - k * 0.0012 for k in range(6)], C('#0a0c0c'), 4, False)
    # The coat: torn strips hanging from shoulders and arms, reaching the floor.
    coat = C('#1a2226')
    top = chest[2] + 0.06
    for i in range(30):
        a = (i / 30) * math.tau
        rad = 0.15 + rnd.uniform(-0.02, 0.03)
        base = Vector((chest[0] + math.cos(a) * rad, chest[1] + math.sin(a) * rad * 0.8, top))
        L = (rnd.uniform(0.75, 1.5) if pose == 'stand' else rnd.uniform(0.4, 0.8))
        w = rnd.uniform(0.04, 0.085)
        side = Vector((-math.sin(a), math.cos(a), 0)) * w
        rings = []
        for k in range(7):
            t = k / 6
            drift = Vector((math.cos(a) * 0.06 * t + rnd.uniform(-0.015, 0.015), math.sin(a) * 0.05 * t, -L * t))
            q = base + drift
            taper = 1 - t * 0.75
            rings.append([tuple(q - side * taper), tuple(q + side * taper)])
        loft(x, rings, lambda p: mix(coat, C('#2c3a35'), noise.noise(p * 7) + 0.5), False, False, closed=False)
        loft(x, [list(reversed(r)) for r in rings], coat, False, False, closed=False)
    # Weed and a length of old net clinging to him.
    for i in range(12):
        p0 = Vector((rnd.uniform(-0.2, 0.2), chest[1] + rnd.uniform(-0.1, 0.12), rnd.uniform(hip * 0.8, top)))
        pts = [tuple(p0 + Vector((rnd.uniform(-0.03, 0.03), rnd.uniform(-0.03, 0.03), -k * 0.09))) for k in range(5)]
        tube(x, pts, 0.006, C('#2c3a22'), 3, False)
    if pose == 'sit':
        rod = [(0.09, chest[1] + 0.62, chest[2] - 0.2), (0.1, 1.4, chest[2] + 0.2), (0.14, 2.6, chest[2] + 0.5)]
        tube(x, rod, [0.012, 0.007, 0.002], C('#0c0e0e'), 5, False)
        box(x, (0, -0.02, 0.21), (0.46, 0.42, 0.42), C('#1a1c1c'))
    return [obj, to_object(x, name + '_x', 180)]


def build_npcs():
    skin_a, skin_b, skin_c = C('#c98f6b'), C('#a8724f'), C('#d6a585')
    out = []
    out += build_npc('npc_shop', 'lean', dict(skin=skin_a, top=C('#6e7f8a'), legs=C('#3a3f46'), boots=C('#2c241c'), apron=C('#b9a27a'), hair=C('#3a3028')))
    out += build_npc('npc_ferry', 'stand', dict(skin=skin_b, top=C('#d9a92e'), legs=C('#c49a2a'), boots=C('#2a2c2e'), hat='souwester', hatc=C('#d0a02a'), beard=C('#b8b2a4')))
    out += build_npc('npc_old', 'sit', dict(skin=skin_b, top=C('#3e5a6e'), legs=C('#59544a'), boots=C('#3a2c20'), hat='straw', hatc=C('#c9ad72'), beard=C('#d8d4c8')))
    out += build_npc('npc_guide', 'stand', dict(skin=skin_c, top=C('#a8483a'), legs=C('#2f4a5c'), boots=C('#e0dccc'), hat='cap', hatc=C('#27415a')))
    out += build_npc('npc_diver', 'stand', dict(skin=skin_c, top=C('#1f2c34'), legs=C('#1f2c34'), boots=C('#14343c'), hair=C('#2a2018')))
    out += build_ghost('npc_ghost_stand', 'stand')
    out += build_ghost('npc_ghost_sit', 'sit')
    return out


def build_cargo():
    out = []
    g = G()
    for i in range(5):
        box(g, (0, -0.32 + i * 0.16, 0.3), (0.72, 0.14, 0.6), mix(C('#a58259'), C('#7e6143'), (i * 37 % 10) / 10))
    for z in (0.06, 0.54):
        box(g, (0, 0, z), (0.76, 0.76, 0.08), C('#6a5138'))
    out.append(to_object(g, 'crate', 32))
    g = G()
    prof = [(0.25 + 0.05 * math.sin(i / 20 * math.pi), i / 20 * 0.86) for i in range(21)]

    def barrel_color(p):
        row = round(p.z / 0.043)
        if row in (3, 4, 16, 17):
            return C('#3a3f43')
        stave = int((math.atan2(p.y, p.x) / math.tau + 1.0) * 14) % 3
        return scale(mix(C('#9a7650'), C('#6e533a'), stave / 2), 0.9 + 0.2 * (noise.noise(p * 11) + 0.5))
    lathe(g, prof, barrel_color, 28)
    out.append(to_object(g, 'barrel', 40))
    g = G()
    pts = []
    for i in range(70):
        a = i / 70 * math.tau * 5
        pts.append((math.cos(a) * (0.26 - i * 0.0006), math.sin(a) * (0.26 - i * 0.0006), 0.03 + (i // 14) * 0.04))
    tube(g, pts, 0.022, C('#c9b88f'), 6)
    out.append(to_object(g, 'rope_coil', 180))
    g = G()
    lathe(g, [(0.0, -1.3), (0.34, -1.1), (0.72, -0.2), (0.75, 0.15), (0.55, 0.42), (0.1, 0.5), (0.1, 2.7), (0.0, 2.8)],
          lambda p: C('#b32d27') if p.z < 1.1 else C('#e8e4da'), 16)
    for i in range(4):
        a = i / 4 * math.tau + 0.4
        tube(g, [(math.cos(a) * 0.5, math.sin(a) * 0.5, 0.42), (math.cos(a) * 0.16, math.sin(a) * 0.16, 2.4)], 0.03, C('#3a3f43'), 5, False)
    out.append(to_object(g, 'buoy', 35))
    return out


def build_gull():
    g = G()
    bird = C('#eeeeea')
    tube(g, [(0, 0.26, 0.02), (0, 0.14, 0.0), (0, -0.05, 0.0), (0, -0.26, 0.01)], [0.018, 0.05, 0.055, 0.008], bird, 8)
    box(g, (0, 0.295, 0.016), (0.014, 0.05, 0.012), C('#d6a53a'))
    for s in (-1, 1):
        rings = []
        for i in range(8):
            t = i / 7
            x = s * (0.03 + t * 0.62)
            chord = 0.15 * (1 - t ** 2.2) + 0.018
            z = 0.018 * math.sin(t * 3.1)
            rings.append([(x, 0.06, z), (x, 0.06 - chord * 0.4, z + 0.012), (x, 0.06 - chord, z)])

        def wing(p):
            return mix(bird, C('#2d3136'), max(0.0, (abs(p.x) - 0.48) / 0.16))
        loft(g, rings, wing, False, False, closed=True)
    return [to_object(g, 'gull', 60)]


# ---------- nature ----------
def build_rock(name, seed, sx, sy, sz, tone):
    g = G()
    seg, rings = 40, 26
    verts, faces = [], []
    off = Vector((seed * 3.1, seed * 1.7, seed * 2.3))
    planes = []
    rnd = random.Random(seed)
    for _ in range(7):
        n = Vector((rnd.uniform(-1, 1), rnd.uniform(-1, 1), rnd.uniform(-0.3, 1))).normalized()
        planes.append((n, rnd.uniform(0.72, 0.95)))
    for i in range(rings + 1):
        th = i / rings * math.pi
        for j in range(seg):
            ph = j / seg * math.tau
            d = Vector((math.sin(th) * math.cos(ph), math.sin(th) * math.sin(ph), math.cos(th)))
            r = 1.0 + 0.34 * noise.fractal(d * 1.4 + off, 1.0, 2.0, 4) + 0.1 * noise.noise(d * 5.0 + off)
            p = d * r
            for n, h in planes:  # flattened facets read as fractured stone
                dd = p.dot(n) - h
                if dd > 0:
                    p = p - n * dd * 0.9
            verts.append((p.x * sx, p.y * sy, p.z * sz))
    for i in range(rings):
        for j in range(seg):
            a, b = i * seg + j, i * seg + (j + 1) % seg
            faces.append([a, a + seg, b + seg, b])

    def col(p):
        c = mix(tone, scale(tone, 0.55), noise.fractal(p * 1.3 + off, 1.0, 2.0, 3) * 0.7 + 0.45)
        return mix(c, C('#4f5f36'), max(0.0, (p.z / sz - 0.55) * 1.4 + noise.noise(p * 2.0) * 0.4))
    g.add(verts, faces, col)
    return [to_object(g, name, 180)]


def frond(g, base, heading, droop, length, color):
    pts = []
    d = Vector((math.cos(heading), math.sin(heading), 0.0))
    N = 12
    for i in range(N):
        t = i / (N - 1)
        pts.append(Vector(base) + d * (length * t) + Vector((0, 0, length * (0.34 * t - droop * t * t))))
    side = Vector((-d.y, d.x, 0))
    tube(g, [tuple(p) for p in pts], [0.03 * (1 - t / N) + 0.004 for t in range(N)], C('#6d7a3a'), 4, False)
    # leaflets
    for i in range(2, N - 1):
        t = i / (N - 1)
        w = 0.58 * math.sin(t * math.pi) ** 0.7 + 0.08
        p = pts[i]
        nxt = pts[i + 1]
        for s in (-1, 1):
            for k in range(3):
                q = p + (nxt - p) * (k / 3)
                tip = q + side * s * w + d * 0.14 + Vector((0, 0, -0.28 * w - 0.06))
                back = q + (nxt - p) * 0.28
                g.add([tuple(q), tuple(tip), tuple(back)], [[0, 1, 2], [2, 1, 0]],
                      lambda v: mix(color, scale(color, 0.62), noise.noise(v * 1.7) + 0.55))


def build_palm(name, seed, height):
    rnd = random.Random(seed)
    g = G()
    lean = rnd.uniform(0.6, 1.5)
    ang = rnd.uniform(0, math.tau)
    pts, radii = [], []
    N = 18
    for i in range(N):
        t = i / (N - 1)
        pts.append((math.cos(ang) * lean * t * t * 1.5, math.sin(ang) * lean * t * t * 1.5, t * height))
        radii.append((0.25 * (1 - t) ** 1.6 + 0.135) * (1 + 0.05 * math.sin(i * 2.6)))

    def bark(p):
        return mix(C('#8a7355'), C('#59493a'), noise.noise(Vector((p.x * 3, p.y * 3, p.z * 7))) + 0.5)
    tube(g, pts, radii, bark, 10)
    top = pts[-1]
    leaf = mix(C('#5f8a32'), C('#3f6e2c'), rnd.random())
    for i in range(11):
        frond(g, top, i / 11 * math.tau + rnd.uniform(-0.2, 0.2), rnd.uniform(0.55, 1.0), rnd.uniform(3.0, 3.9), leaf)
    return [to_object(g, name, 70)]


def build_pine(name, seed, height):
    rnd = random.Random(seed)
    g = G()
    tube(g, [(0, 0, 0), (0.03, 0, height * 0.5), (0, 0.02, height)], [height * 0.024, height * 0.014, 0.01],
         lambda p: mix(C('#5a4332'), C('#3e2f25'), noise.noise(p * 2.2) + 0.5), 8)
    tiers = 12
    for i in range(tiers):
        t = i / tiers
        z = height * (0.2 + 0.8 * t)
        spread = height * 0.27 * (1 - t) ** 0.85 + 0.25
        branches = 11 - int(t * 5)
        for b in range(branches):
            a = b / branches * math.tau + rnd.uniform(-0.25, 0.25)
            L = spread * rnd.uniform(0.8, 1.12)
            tip = Vector((math.cos(a) * L, math.sin(a) * L, z - L * rnd.uniform(0.26, 0.5)))
            base = Vector((0, 0, z))
            side = Vector((-math.sin(a), math.cos(a), 0)) * L * 0.34
            mid = base + (tip - base) * 0.52
            green = mix(C('#21442c'), C('#3b6a3a'), rnd.random() * 0.9 + t * 0.2)
            g.add([tuple(base), tuple(mid + side), tuple(tip), tuple(mid - side), tuple(mid + Vector((0, 0, L * 0.12)))],
                  [[0, 1, 4], [1, 2, 4], [2, 3, 4], [3, 0, 4], [0, 3, 2, 1]],
                  lambda v, c=green: mix(c, scale(c, 0.6), 1.0 - min(1.0, (v - Vector((0, 0, v.z))).length / max(spread, 0.1))))
    return [to_object(g, name, 62)]


def build_shrub(name, seed):
    rnd = random.Random(seed)
    g = G()
    for _ in range(9):
        c = (rnd.uniform(-0.7, 0.7), rnd.uniform(-0.7, 0.7), rnd.uniform(0.2, 0.75))
        r = rnd.uniform(0.34, 0.62)
        col = mix(C('#3a5e30'), C('#6c8a3e'), rnd.random())
        blob(g, c, (r, r, r * 0.8), lambda p, cc=col: mix(cc, scale(cc, 0.6), noise.noise(p * 4) + 0.5), 10, 6, 0.75, rnd.random() * 20)
    return [to_object(g, name, 180)]


def build_grass(name):
    rnd = random.Random(5)
    g = G()
    for _ in range(42):
        x, y = rnd.uniform(-0.55, 0.55), rnd.uniform(-0.55, 0.55)
        h = rnd.uniform(0.32, 0.72)
        a = rnd.uniform(0, math.tau)
        lean = rnd.uniform(0.08, 0.3)
        d = Vector((math.cos(a), math.sin(a), 0))
        s = Vector((-d.y, d.x, 0)) * 0.018
        b = Vector((x, y, 0))
        ring = []
        for i in range(4):
            t = i / 3
            p = b + d * (lean * t * t) + Vector((0, 0, h * t))
            w = 1 - t * 0.92
            ring.append([tuple(p - s * w), tuple(p + s * w)])
        base = mix(C('#54752f'), C('#92a04a'), rnd.random())
        loft(g, ring, lambda p, c=base: mix(scale(c, 0.55), c, p.z / 0.5), False, False, closed=False)
    return [to_object(g, name, 180)]


def build_coral_brain():
    g = G()
    seg, rings = 48, 26
    verts, faces = [], []
    for i in range(rings + 1):
        th = i / rings * math.pi * 0.62
        for j in range(seg):
            ph = j / seg * math.tau
            d = Vector((math.sin(th) * math.cos(ph), math.sin(th) * math.sin(ph), math.cos(th)))
            ridge = abs(math.sin(noise.noise(d * 3.0) * 9.0 + d.x * 7 + d.y * 5))
            r = 1.0 + 0.07 * ridge + 0.14 * noise.noise(d * 1.4)
            verts.append(tuple(d * r * Vector((1, 1, 0.72))) if False else (d.x * r, d.y * r, d.z * r * 0.74 - 0.18))
    for i in range(rings):
        for j in range(seg):
            a, b = i * seg + j, i * seg + (j + 1) % seg
            faces.append([a, a + seg, b + seg, b])

    def col(p):
        ridge = noise.noise(p * 6.0)
        return mix(C('#b98f4d'), C('#e6c98a'), ridge + 0.5)
    g.add(verts, faces, col)
    return [to_object(g, 'coral_brain', 180)]


def branch(g, p, d, length, r, depth, rnd, color):
    if depth == 0:
        return
    pts = [p]
    q = Vector(p)
    dd = Vector(d)
    for _ in range(4):
        dd = (dd + Vector((rnd.uniform(-0.3, 0.3), rnd.uniform(-0.3, 0.3), rnd.uniform(-0.05, 0.22)))).normalized()
        q = q + dd * (length / 4)
        pts.append(q.copy())
    tube(g, [tuple(x) for x in pts], [r, r * 0.92, r * 0.84, r * 0.76, r * 0.68], color, 6)
    for _ in range(3 if depth > 1 else 0):
        nd = (dd + Vector((rnd.uniform(-1, 1), rnd.uniform(-1, 1), rnd.uniform(-0.1, 0.6)))).normalized()
        branch(g, q, nd, length * 0.72, r * 0.66, depth - 1, rnd, color)


def build_coral_branch(name, hue_a, hue_b, seed):
    rnd = random.Random(seed)
    g = G()

    def col(p):
        return mix(C(hue_a), C(hue_b), p.z / 1.1)
    for i in range(5):
        a = i / 5 * math.tau
        branch(g, Vector((math.cos(a) * 0.12, math.sin(a) * 0.12, 0)), Vector((math.cos(a) * 0.5, math.sin(a) * 0.5, 1)).normalized(), 0.42, 0.05, 3, rnd, col)
    return [to_object(g, name, 180)]


def build_coral_fan(name, hue_a, hue_b):
    rnd = random.Random(21)
    g = G()

    def walk(p, a, length, depth):
        q = p + Vector((math.cos(a), 0, math.sin(a))) * length
        q.y += rnd.uniform(-0.03, 0.03)
        tube(g, [tuple(p), tuple((p + q) / 2), tuple(q)], [0.012 + depth * 0.008, 0.01 + depth * 0.007, 0.009 + depth * 0.006],
             lambda v: mix(C(hue_a), C(hue_b), v.z / 1.2), 4, False)
        if depth > 0:
            for da in (-0.42, 0.0, 0.42) if depth > 3 else (-0.36, 0.36):
                walk(q, a + da + rnd.uniform(-0.1, 0.1), length * 0.84, depth - 1)
    walk(Vector((0, 0, 0)), math.pi / 2, 0.26, 5)
    return [to_object(g, name, 180)]


def build_coral_table(polyps=56, name='coral_table'):
    g = G()
    tube(g, [(0, 0, 0), (0.02, 0, 0.3), (0, 0.02, 0.52)], [0.16, 0.1, 0.16], C('#7d8a72'), 10)
    seg, rings = 40, 10
    outer = []
    for i in range(rings + 1):
        t = i / rings
        ring = []
        for j in range(seg):
            a = j / seg * math.tau
            r = t * (1.0 + 0.2 * math.sin(a * 5 + 1.0) + 0.1 * math.sin(a * 11))
            z = 0.56 + 0.06 * t + 0.03 * noise.noise(Vector((math.cos(a) * r * 6, math.sin(a) * r * 6, 0)))
            ring.append((math.cos(a) * r, math.sin(a) * r, z))
        outer.append(ring)
    loft(g, outer, lambda p: mix(C('#6da08e'), C('#c6e0b4'), Vector((p.x, p.y, 0)).length), False, False)
    for i in range(polyps):
        a = random.random() * math.tau
        r = math.sqrt(random.random()) * 0.95
        blob(g, (math.cos(a) * r, math.sin(a) * r, 0.65), (0.018, 0.018, 0.035), C('#d9eabd'), 5, 3)
    return [to_object(g, name, 180)]


def build_kelp(name, height, seed):
    rnd = random.Random(seed)
    g = G()
    pts = []
    N = 24
    for i in range(N):
        t = i / (N - 1)
        pts.append((math.sin(t * 5 + seed) * 0.14, math.cos(t * 4 + seed) * 0.1, t * height))
    tube(g, pts, [0.018 + 0.01 * (1 - i / N) for i in range(N)], C('#5a5a22'), 5)
    for i in range(3, N, 1):
        t = i / N
        L = rnd.uniform(0.55, 0.95) * (1.1 - t * 0.5)
        a = i * 2.4
        p = Vector(pts[i])
        d = Vector((math.cos(a), math.sin(a), 0.5)).normalized()
        s = Vector((-d.y, d.x, 0)) * 0.085
        ring = []
        for k in range(5):
            u = k / 4
            q = p + d * (L * u) + Vector((0, 0, -0.1 * u * u))
            w = math.sin(u * math.pi) ** 0.6 + 0.08
            ring.append([tuple(q - s * w), tuple(q + s * w)])
        c = mix(C('#7a7a24'), C('#4d6a22'), rnd.random())
        loft(g, ring, c, False, False, closed=False)
    return [to_object(g, name, 180)]


def build_seagrass():
    rnd = random.Random(9)
    g = G()
    for _ in range(26):
        x, y = rnd.uniform(-0.5, 0.5), rnd.uniform(-0.5, 0.5)
        h = rnd.uniform(0.4, 1.0)
        a = rnd.uniform(0, math.tau)
        d = Vector((math.cos(a), math.sin(a), 0))
        s = Vector((-d.y, d.x, 0)) * 0.024
        ring = []
        for i in range(6):
            t = i / 5
            p = Vector((x, y, 0)) + d * (0.2 * t * t) + Vector((0, 0, h * t))
            ring.append([tuple(p - s * (1 - t * 0.7)), tuple(p + s * (1 - t * 0.7))])
        loft(g, ring, lambda p: mix(C('#2f6a3f'), C('#6fa44a'), p.z), False, False, closed=False)
    return [to_object(g, 'seagrass', 180)]


def make_lod(obj):
    """Distance LOD: a decimated copy, kept in the same file as <name>_lod."""
    tris = sum(len(p.vertices) - 2 for p in obj.data.polygons)
    lod = obj.copy()
    lod.data = obj.data.copy()
    lod.name = obj.name + '_lod'
    lod.data.name = lod.name
    bpy.context.scene.collection.objects.link(lod)
    dec = lod.modifiers.new('d', 'DECIMATE')
    dec.ratio = min(1.0, max(90, tris * 0.14) / max(tris, 1))
    dep = bpy.context.evaluated_depsgraph_get()
    dep.update()
    mesh = bpy.data.meshes.new_from_object(lod.evaluated_get(dep))
    lod.modifiers.clear()
    old = lod.data
    lod.data = mesh
    bpy.data.meshes.remove(old)
    mesh.name = lod.name
    print('LOD', obj.name, tris, '->', sum(len(p.vertices) - 2 for p in mesh.polygons))
    return lod


def export(path, objects):
    bpy.ops.object.select_all(action='DESELECT')
    for o in objects:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objects[0]
    bpy.ops.export_scene.gltf(filepath=path, export_format='GLB', use_selection=True, export_apply=False,
                              export_materials='NONE', export_vertex_color='ACTIVE', export_all_vertex_colors=True,
                              export_yup=True, export_texcoords=False, export_normals=True)
    tris = sum(sum(len(p.vertices) - 2 for p in o.data.polygons) for o in objects)
    print('EXPORTED', os.path.basename(path), len(objects), 'objects', tris, 'tris', os.path.getsize(path) // 1024, 'KB')


def main():
    random.seed(11)
    for o in list(bpy.data.objects):
        bpy.data.objects.remove(o)
    hero = []
    for fn in (build_right_arm, build_left_arm, build_reel, build_boat, build_lighthouse, build_dock, build_lantern_post,
               build_life_ring, build_hut, build_cargo, build_gull, build_npcs):
        hero += fn()
    export(os.path.join(OUT, 'hero.glb'), hero)
    nature = []
    nature += build_rock('rock_a', 1, 1.0, 0.85, 0.7, C('#7c7770'))
    nature += build_rock('rock_b', 2, 1.0, 1.0, 0.55, C('#6f6a66'))
    nature += build_rock('rock_c', 3, 0.8, 1.0, 1.05, C('#85796c'))
    nature += build_rock('rock_d', 4, 1.0, 0.6, 0.8, C('#5d5a5a'))
    nature += build_palm('palm_a', 1, 8.4)
    nature += build_palm('palm_b', 2, 6.6)
    nature += build_pine('pine_a', 3, 11.0)
    nature += build_pine('pine_b', 4, 7.5)
    nature += build_shrub('shrub', 5)
    nature += build_grass('grass')
    nature += build_coral_brain()
    nature += build_coral_branch('coral_branch_a', '#b8493f', '#f09a7a', 5)
    nature += build_coral_branch('coral_branch_b', '#7a4aa0', '#d7a6e8', 8)
    nature += build_coral_fan('coral_fan_a', '#a23a78', '#f07aa8')
    nature += build_coral_fan('coral_fan_b', '#c47a22', '#f4c75a')
    nature += build_coral_table()
    nature += build_kelp('kelp_a', 7.0, 1.0)
    nature += build_kelp('kelp_b', 4.5, 2.0)
    nature += build_seagrass()
    # Polyps are separate shells that cannot decimate, so the table's LOD is modelled without them.
    nature += [make_lod(o) for o in list(nature) if o.name != 'coral_table']
    nature += build_coral_table(0, 'coral_table_lod')
    export(os.path.join(OUT, 'nature.glb'), nature)


main()
