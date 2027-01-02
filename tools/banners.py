"""Draw Crew Board's machine banners: original scenes that hint at each game's theme.

No characters, logos or Stern artwork. Run: python tools/banners.py  ->  assets/banners/<code>.svg
File names are Stern's short title codes in lower case (three characters or fewer).
"""
import math
import random
from pathlib import Path

W, H = 960, 320
OUT = Path(__file__).resolve().parent.parent / "assets" / "banners"


def svg(code, defs, body):
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" preserveAspectRatio="xMidYMid slice">'
            f'<defs>{defs}</defs>{body}</svg>\n')


def lin(i, stops, x2=0, y2=1):
    s = "".join(f'<stop offset="{o}" stop-color="{c}"/>' for o, c in stops)
    return f'<linearGradient id="{i}" x1="0" y1="0" x2="{x2}" y2="{y2}">{s}</linearGradient>'


def rad(i, stops, cx=.5, cy=.5, r=.5):
    s = "".join(f'<stop offset="{o}" stop-color="{c}" stop-opacity="{a}"/>' for o, c, a in stops)
    return f'<radialGradient id="{i}" cx="{cx}" cy="{cy}" r="{r}">{s}</radialGradient>'


def sky(i, top, bottom, mid=None):
    st = [(0, top), (1, bottom)] if not mid else [(0, top), (.55, mid), (1, bottom)]
    return lin(i, st), f'<rect width="{W}" height="{H}" fill="url(#{i})"/>'


def stars(rng, n, color="#fff", y0=0, y1=H, big=.08):
    out = []
    for _ in range(n):
        x, y = rng.uniform(0, W), rng.uniform(y0, y1)
        r = rng.choice([.8, 1, 1.2, 1.6]) if rng.random() > big else rng.uniform(2, 2.8)
        out.append(f'<circle cx="{x:.0f}" cy="{y:.0f}" r="{r}" fill="{color}" opacity="{rng.uniform(.4, 1):.2f}"/>')
    return "".join(out)


def glow(i, cx, cy, r, color, a=.8):
    return (rad(i, [(0, color, a), (1, color, 0)]),
            f'<circle cx="{cx}" cy="{cy}" r="{r}" fill="url(#{i})"/>')


def skyline(rng, base, color, win=None, hmin=60, hmax=190, x0=-20, x1=W + 20):
    out, x = [], x0
    while x < x1:
        w = rng.randint(34, 80)
        h = rng.randint(hmin, hmax)
        out.append(f'<rect x="{x}" y="{base - h}" width="{w}" height="{h + 2}" fill="{color}"/>')
        if rng.random() < .25:
            out.append(f'<rect x="{x + w / 2 - 2}" y="{base - h - 24}" width="4" height="24" fill="{color}"/>')
        if win:
            for wy in range(base - h + 12, base - 8, 16):
                for wx in range(x + 8, x + w - 8, 12):
                    if rng.random() < .3:
                        out.append(f'<rect x="{wx}" y="{wy}" width="5" height="7" fill="{win}" opacity="{rng.uniform(.5, 1):.2f}"/>')
        x += w + rng.randint(0, 6)
    return "".join(out)


def hills(rng, y, amp, color, n=6, opacity=1):
    pts = [(0, H), (0, y)]
    step = W / n
    for i in range(1, n + 1):
        pts.append((i * step - step / 2, y - rng.uniform(.3, 1) * amp))
        pts.append((i * step, y + rng.uniform(-.2, .3) * amp))
    d = f"M0 {H} L0 {y} "
    for i in range(2, len(pts) - 1, 2):
        (cx, cy), (ex, ey) = pts[i], pts[i + 1]
        d += f"Q{cx:.0f} {cy:.0f} {ex:.0f} {ey:.0f} "
    d += f"L{W} {H}Z"
    return f'<path d="{d}" fill="{color}" opacity="{opacity}"/>'


def waves(y, color, amp=10, length=120, opacity=1, shift=0):
    d = f"M0 {H} L0 {y} "
    x = -shift
    while x < W + length:
        d += f"q{length / 4} {-amp} {length / 2} 0 t{length / 2} 0 "
        x += length
    d += f"L{W} {H}Z"
    return f'<path d="{d}" fill="{color}" opacity="{opacity}"/>'


def bolt(x, y, s, color, width=0):
    p = [(0, 0), (-18, 52), (-4, 52), (-22, 110), (20, 38), (4, 38), (18, 0)]
    pts = " ".join(f"{x + px * s:.0f},{y + py * s:.0f}" for px, py in p)
    return f'<polygon points="{pts}" fill="{color}"/>'


def burst(cx, cy, r1, r2, n, color, rot=0, stroke=None):
    pts = []
    for i in range(n * 2):
        a = rot + i * math.pi / n
        r = r1 if i % 2 == 0 else r2
        pts.append(f"{cx + r * math.cos(a):.0f},{cy + r * math.sin(a):.0f}")
    s = f' stroke="{stroke}" stroke-width="6" stroke-linejoin="round"' if stroke else ""
    return f'<polygon points="{" ".join(pts)}" fill="{color}"{s}/>'


def halftone(i, color, size=12, r=3):
    return (f'<pattern id="{i}" width="{size}" height="{size}" patternUnits="userSpaceOnUse">'
            f'<circle cx="{size / 2}" cy="{size / 2}" r="{r}" fill="{color}"/></pattern>')


def rays(cx, cy, n, color, opacity=.35, spread=1.0, length=1400):
    out = []
    for i in range(n):
        a0 = (i / n) * 2 * math.pi
        a1 = a0 + (math.pi / n) * spread
        out.append(f'<polygon points="{cx},{cy} {cx + length * math.cos(a0):.0f},{cy + length * math.sin(a0):.0f} '
                   f'{cx + length * math.cos(a1):.0f},{cy + length * math.sin(a1):.0f}" fill="{color}" opacity="{opacity}"/>')
    return "".join(out)


def trees(rng, base, color, n=40, hmin=50, hmax=150):
    out = []
    for _ in range(n):
        x = rng.uniform(-20, W + 20)
        h = rng.uniform(hmin, hmax)
        w = h * rng.uniform(.28, .4)
        out.append(f'<polygon points="{x:.0f},{base - h:.0f} {x - w:.0f},{base} {x + w:.0f},{base}" fill="{color}"/>')
    return "".join(out) + f'<rect y="{base - 2}" width="{W}" height="{H}" fill="{color}"/>'


def fern(x, y, s, color, flip=1):
    out = [f'<path d="M{x} {y} q{20 * s * flip} {-70 * s} {70 * s * flip} {-120 * s}" stroke="{color}" stroke-width="{5 * s}" fill="none"/>']
    for k in range(1, 9):
        t = k / 9
        px, py = x + 70 * s * flip * t * t + 20 * s * flip * t * (1 - t) * 2, y - 120 * s * t
        L = 48 * s * (1 - t * .7)
        out.append(f'<path d="M{px:.0f} {py:.0f} q{-L * .5 * flip:.0f} {-L * .2:.0f} {-L * flip:.0f} {L * .25:.0f} '
                   f'M{px:.0f} {py:.0f} q{L * .5 * flip:.0f} {-L * .6:.0f} {L * flip:.0f} {-L * .3:.0f}" stroke="{color}" stroke-width="{4 * s}" fill="none" stroke-linecap="round"/>')
    return "".join(out)


def palm(x, y, h, color):
    top = (x + 30, y - h)
    out = [f'<path d="M{x} {y} Q{x + 10} {y - h / 2} {top[0]} {top[1]}" stroke="{color}" stroke-width="10" fill="none"/>']
    for a in (-160, -120, -60, -20, 20, -90):
        r = math.radians(a)
        ex, ey = top[0] + 90 * math.cos(r), top[1] + 50 * math.sin(r) + 30
        out.append(f'<path d="M{top[0]} {top[1]} Q{(top[0] + ex) / 2:.0f} {top[1] - 30} {ex:.0f} {ey:.0f}" stroke="{color}" stroke-width="12" fill="none" stroke-linecap="round"/>')
    return "".join(out)


def bat(x, y, s, color):
    return (f'<path d="M{x} {y} q{-10 * s} {-10 * s} {-24 * s} {-4 * s} q{4 * s} {6 * s} {-2 * s} {10 * s} q{8 * s} {-2 * s} {14 * s} {4 * s} '
            f'q{4 * s} {-6 * s} {12 * s} {-4 * s} q{6 * s} {-2 * s} {12 * s} {4 * s} q{-6 * s} {-4 * s} {-2 * s} {-10 * s} q{-14 * s} {-6 * s} {-24 * s} {4 * s}z" fill="{color}"/>')


def rain(rng, n, color, opacity=.35):
    return "".join(f'<line x1="{x:.0f}" y1="{y:.0f}" x2="{x - 8:.0f}" y2="{y + 34:.0f}" stroke="{color}" stroke-width="1.5" opacity="{opacity}"/>'
                   for x, y in ((rng.uniform(0, W + 40), rng.uniform(-40, H)) for _ in range(n)))


def crowd(rng, base, color):
    d = f"M0 {H} L0 {base} "
    x = 0
    while x < W:
        w = rng.uniform(16, 26)
        h = rng.uniform(10, 26)
        d += f"q{w / 2:.0f} {-h * 2:.0f} {w:.0f} 0 "
        if rng.random() < .12:
            d += f"l4 -40 l6 0 l4 40 "
            x += 14
        x += w
    d += f"L{W} {H}Z"
    return f'<path d="{d}" fill="{color}"/>'


def beams(cx_list, top, spread, color, opacity=.28):
    out = []
    for cx in cx_list:
        out.append(f'<polygon points="{cx - 8},{top} {cx + 8},{top} {cx + spread},{H} {cx - spread},{H}" fill="{color}" opacity="{opacity}"/>')
    return "".join(out)


def vignette():
    return (rad("vig", [(0, "#000", 0), (.7, "#000", 0), (1, "#000", .55)], r=.75),
            f'<rect width="{W}" height="{H}" fill="url(#vig)"/>')


# --------------------------------------------------------------------------- scenes
def scene(code):
    rng = random.Random(code)
    D, B = [], []

    def add(pair):
        d, b = pair
        D.append(d)
        B.append(b)

    def put(b):
        B.append(b)

    if code == "ars":   # stage lights over a crowd
        add(sky("s", "#1a0630", "#5a0f4a", "#2d0a45"))
        put(beams([180, 360, 600, 780], -20, 180, "#ff4fa3", .22))
        put(beams([270, 480, 690], -20, 140, "#ffb300", .2))
        add(glow("g", 480, 330, 380, "#ff7a00", .6))
        put(crowd(rng, 285, "#0d0214"))
    elif code == "aiq":  # a glowing portal in deep space
        add(sky("s", "#05031a", "#1b0a3c"))
        put(stars(rng, 140))
        add(glow("g", 480, 160, 260, "#7c4dff", .55))
        for k, (r, c) in enumerate([(150, "#ffb74d"), (128, "#ff7043"), (104, "#ffd54f"), (82, "#ff8f00")]):
            put(f'<ellipse cx="480" cy="160" rx="{r * 1.35}" ry="{r}" fill="none" stroke="{c}" stroke-width="{7 - k}" '
                f'stroke-dasharray="{14 + k * 6} {10 + k * 4}" transform="rotate({k * 17} 480 160)" opacity=".9"/>')
        for _ in range(60):
            a, r = rng.uniform(0, 6.28), rng.uniform(150, 230)
            put(f'<circle cx="{480 + r * 1.35 * math.cos(a):.0f}" cy="{160 + r * math.sin(a):.0f}" r="{rng.uniform(1, 3):.1f}" fill="#ffca28" opacity=".8"/>')
        add(glow("g2", 480, 160, 90, "#e1f5fe", .85))
    elif code == "bat":  # pop-art panel: rays and starbursts, no words
        D.append(halftone("ht", "#0d47a1", 14, 3.5))
        put(f'<rect width="{W}" height="{H}" fill="#1e88e5"/>')
        put(rays(480, 160, 18, "#fdd835", .55))
        put(f'<rect width="{W}" height="{H}" fill="url(#ht)" opacity=".35"/>')
        put(burst(250, 160, 120, 70, 12, "#e53935", .2, "#111"))
        put(burst(250, 160, 70, 42, 12, "#fdd835", .45))
        put(burst(730, 150, 105, 62, 10, "#fdd835", 0, "#111"))
        put(burst(730, 150, 56, 34, 10, "#ff7043", .3))
    elif code == "ded":  # red and black comic explosion
        D.append(halftone("ht", "#000", 12, 3.2))
        put(f'<rect width="{W}" height="{H}" fill="#b71c1c"/>')
        put(rays(480, 170, 22, "#ff5252", .5))
        put(f'<rect width="{W}" height="{H}" fill="url(#ht)" opacity=".35"/>')
        put(burst(480, 170, 170, 100, 14, "#111", .1))
        put(burst(480, 170, 120, 76, 14, "#ffeb3b", .35))
        put(burst(480, 170, 70, 46, 14, "#fff", .1))
        for x in (120, 840):
            put(f'<line x1="{x - 60}" y1="40" x2="{x + 60}" y2="280" stroke="#111" stroke-width="14"/>')
            put(f'<line x1="{x + 60}" y1="40" x2="{x - 60}" y2="280" stroke="#111" stroke-width="14"/>')
    elif code == "dnd":  # a glowing twenty-sided die in a torch-lit dungeon
        add(sky("s", "#140b06", "#3e2114"))
        for x in range(-40, W, 80):
            for y in range(0, H, 40):
                off = 40 if (y // 40) % 2 else 0
                put(f'<rect x="{x + off}" y="{y}" width="78" height="38" fill="#2a170d" stroke="#1a0e07" stroke-width="3"/>')
        put(f'<path d="M330 {H} L330 150 Q480 20 630 150 L630 {H}Z" fill="#0c0603"/>')
        for x in (230, 730):
            add(glow(f"t{x}", x, 120, 110, "#ff9100", .75))
            put(f'<rect x="{x - 6}" y="130" width="12" height="60" fill="#4e342e"/>')
            put(f'<path d="M{x} 92 q16 20 0 40 q-16 -20 0 -40z" fill="#ffca28"/>')
        add(glow("g", 480, 185, 120, "#ffb74d", .6))
        cx, cy, r = 480, 185, 78
        hexp = [(cx + r * math.cos(math.radians(a)), cy + r * math.sin(math.radians(a))) for a in range(-90, 270, 60)]
        put(f'<polygon points="{" ".join(f"{x:.0f},{y:.0f}" for x, y in hexp)}" fill="#8d2a0e" stroke="#ffcc80" stroke-width="4"/>')
        tri = [(cx, cy - r * .55), (cx - r * .5, cy + r * .32), (cx + r * .5, cy + r * .32)]
        put(f'<polygon points="{" ".join(f"{x:.0f},{y:.0f}" for x, y in tri)}" fill="#bf360c" stroke="#ffcc80" stroke-width="3"/>')
        for (x, y) in tri:
            for (hx, hy) in hexp:
                if math.hypot(x - hx, y - hy) < r * .95:
                    put(f'<line x1="{x:.0f}" y1="{y:.0f}" x2="{hx:.0f}" y2="{hy:.0f}" stroke="#ffcc80" stroke-width="2.5" opacity=".8"/>')
    elif code == "ehh":  # haunted house on a hill under a full moon
        add(sky("s", "#12001c", "#4a1460", "#2a0838"))
        put(stars(rng, 60))
        add(glow("m", 700, 110, 150, "#f8bbd0", .45))
        put('<circle cx="700" cy="110" r="62" fill="#fce4ec"/>')
        put(hills(rng, 250, 40, "#1a0624", 4))
        house = ("M330 250 L330 150 L300 150 L380 90 L400 105 L400 70 L418 70 L418 118 L460 150 L440 150 L440 180 "
                 "L520 180 L520 120 L500 120 L560 70 L620 120 L600 120 L600 250Z")
        put(f'<path d="{house}" fill="#0b0310"/>')
        for wx, wy in [(345, 165), (405, 165), (535, 140), (565, 140), (535, 200), (460, 205)]:
            put(f'<rect x="{wx}" y="{wy}" width="18" height="24" fill="#ffca28" opacity=".85"/>')
        for x, y, s in [(200, 80, 1.6), (260, 120, 1.2), (820, 190, 1.4), (880, 140, 1), (150, 150, 1)]:
            put(bat(x, y, s, "#0b0310"))
        put(f'<rect y="255" width="{W}" height="70" fill="#8e24aa" opacity=".18"/>')
    elif code == "nuk":  # dusty wasteland, ruined skyline, hazard sun
        add(sky("s", "#2c3a1a", "#c77d2a", "#7a6a2a"))
        add(glow("g", 250, 110, 160, "#d4e157", .5))
        cx, cy = 250, 110
        put(f'<circle cx="{cx}" cy="{cy}" r="58" fill="#e6ee9c" opacity=".9"/>')
        for a in (90, 210, 330):
            a0, a1 = math.radians(a - 30), math.radians(a + 30)
            put(f'<path d="M{cx + 16 * math.cos(a0):.0f} {cy + 16 * math.sin(a0):.0f} L{cx + 52 * math.cos(a0):.0f} {cy + 52 * math.sin(a0):.0f} '
                f'A52 52 0 0 1 {cx + 52 * math.cos(a1):.0f} {cy + 52 * math.sin(a1):.0f} L{cx + 16 * math.cos(a1):.0f} {cy + 16 * math.sin(a1):.0f} '
                f'A16 16 0 0 0 {cx + 16 * math.cos(a0):.0f} {cy + 16 * math.sin(a0):.0f}Z" fill="#33691e"/>')
        put(f'<circle cx="{cx}" cy="{cy}" r="10" fill="#33691e"/>')
        put(skyline(rng, 250, "#3b2a14", None, 40, 140, 420))
        for _ in range(14):
            x = rng.uniform(440, 940)
            put(f'<polygon points="{x:.0f},{250 - rng.uniform(60, 130):.0f} {x + 10:.0f},250 {x - 14:.0f},250" fill="#3b2a14"/>')
        put(f'<rect y="248" width="{W}" height="80" fill="#5d4020"/>')
        for _ in range(12):
            x, y = rng.uniform(0, W), rng.uniform(262, 310)
            put(f'<path d="M{x:.0f} {y:.0f} l{rng.uniform(20, 50):.0f} {rng.uniform(-6, 6):.0f} l{rng.uniform(10, 30):.0f} {rng.uniform(-8, 8):.0f}" stroke="#3b2a14" stroke-width="2" fill="none"/>')
    elif code == "foo":  # a flying saucer beaming over hills at night
        add(sky("s", "#04102a", "#173b7a"))
        put(stars(rng, 110))
        put(f'<polygon points="455,150 505,150 620,300 340,300" fill="#80deea" opacity=".25"/>')
        put(hills(rng, 270, 40, "#081a33", 5))
        put(hills(rng, 300, 25, "#040d1c", 7))
        put('<ellipse cx="480" cy="140" rx="120" ry="26" fill="#90a4ae"/><ellipse cx="480" cy="132" rx="120" ry="20" fill="#cfd8dc"/>')
        put('<path d="M430 128 Q480 70 530 128Z" fill="#80deea" opacity=".9"/>')
        for k in range(7):
            put(f'<circle cx="{384 + k * 32}" cy="146" r="6" fill="#ff7043"/>')
    elif code == "zil":  # a city skyline lit by fire and a blue energy flash
        add(sky("s", "#05060f", "#3a0d00", "#1a0a10"))
        add(glow("g", 650, 240, 360, "#ff6d00", .7))
        put(f'<path d="M960 40 L520 200" stroke="#4fc3f7" stroke-width="22" opacity=".35" stroke-linecap="round"/>')
        put(f'<path d="M960 40 L520 200" stroke="#e1f5fe" stroke-width="8" stroke-linecap="round"/>')
        add(glow("g2", 520, 200, 80, "#81d4fa", .9))
        put(skyline(rng, 320, "#070308", "#ffab40", 80, 230))
        for _ in range(8):
            x = rng.uniform(80, 900)
            put(f'<ellipse cx="{x:.0f}" cy="{rng.uniform(60, 140):.0f}" rx="{rng.uniform(60, 120):.0f}" ry="{rng.uniform(14, 26):.0f}" fill="#2b1410" opacity=".55"/>')
    elif code == "grd":  # nebula, ringed planet and a small starship
        add(sky("s", "#070320", "#1a0838"))
        for cx, cy, r, c in [(260, 120, 240, "#7b1fa2"), (620, 200, 260, "#00acc1"), (460, 90, 180, "#e91e63")]:
            add(glow(f"n{cx}", cx, cy, r, c, .45))
        put(stars(rng, 160))
        put('<circle cx="760" cy="110" r="56" fill="#ff8a65"/><circle cx="745" cy="98" r="56" fill="#ffab91" opacity=".5"/>')
        put('<ellipse cx="760" cy="112" rx="110" ry="18" fill="none" stroke="#ffe0b2" stroke-width="6" transform="rotate(-14 760 112)"/>')
        put('<path d="M250 210 l80 -14 l26 14 l-26 14z" fill="#e0e0e0"/><path d="M270 204 l-30 -18 l22 0z M270 216 l-30 18 l22 0z" fill="#b0bec5"/>')
        put('<path d="M250 210 l-70 -4 l0 8z" fill="#00e5ff" opacity=".7"/>')
    elif code == "mdn":  # flames under a thundering sky
        add(sky("s", "#050505", "#3e1a00", "#140800"))
        put(bolt(300, 10, 1.6, "#fff59d"))
        put(bolt(700, 0, 1.2, "#ffe082"))
        add(glow("g", 480, 340, 420, "#ff6f00", .8))
        for layer, (col, amp) in enumerate([("#bf360c", 130), ("#ff6d00", 95), ("#ffca28", 60)]):
            d = f"M0 {H} "
            x = 0
            while x <= W:
                h = rng.uniform(.5, 1) * amp
                d += f"Q{x + 20} {H - h - 20} {x + 40} {H - h * 0.4} "
                x += 40
            d += f"L{W} {H}Z"
            put(f'<path d="{d}" fill="{col}"/>')
    elif code == "bnd":  # casino night: roulette wheel and a fan of cards
        add(sky("s", "#050505", "#1c1c1c"))
        add(glow("g", 480, 160, 380, "#d4af37", .25))
        cx, cy, r = 300, 170, 140
        for i in range(36):
            a0, a1 = math.radians(i * 10), math.radians(i * 10 + 10)
            col = "#1b5e20" if i == 0 else ("#b71c1c" if i % 2 else "#111")
            put(f'<path d="M{cx} {cy} L{cx + r * math.cos(a0):.1f} {cy + r * math.sin(a0):.1f} A{r} {r} 0 0 1 {cx + r * math.cos(a1):.1f} {cy + r * math.sin(a1):.1f}Z" fill="{col}"/>')
        put(f'<circle cx="{cx}" cy="{cy}" r="{r}" fill="none" stroke="#d4af37" stroke-width="10"/>')
        put(f'<circle cx="{cx}" cy="{cy}" r="60" fill="#5d4037" stroke="#d4af37" stroke-width="6"/><circle cx="{cx + 100}" cy="{cy - 52}" r="8" fill="#fff"/>')
        for k, rot in enumerate((-24, -8, 8, 24)):
            put(f'<g transform="rotate({rot} 700 330)"><rect x="650" y="90" width="100" height="144" rx="10" fill="#fafafa" stroke="#bdbdbd" stroke-width="2"/>'
                f'<path d="M700 140 l-18 24 l18 24 l18 -24z" fill="{"#b71c1c" if k % 2 else "#111"}"/></g>')
    elif code == "jws":  # open ocean, a dorsal fin, moonlight
        add(sky("s", "#01182b", "#0d47a1"))
        put(stars(rng, 40, y1=120))
        add(glow("m", 760, 80, 120, "#e3f2fd", .45))
        put('<circle cx="760" cy="80" r="40" fill="#e3f2fd"/>')
        put(waves(190, "#0a3d6b", 10, 140))
        put(f'<polygon points="760,196 740,300 780,300" fill="#e3f2fd" opacity=".25"/>')
        put('<path d="M420 212 Q470 120 520 100 Q500 160 540 212Z" fill="#11212e"/>')
        put(waves(215, "#0b4f8a", 12, 110, 1, 30))
        put(waves(250, "#06355e", 14, 160, 1, 60))
        put('<path d="M420 212 q60 -10 120 0" stroke="#e1f5fe" stroke-width="4" fill="none" opacity=".7"/>')
    elif code == "wck":  # rain on a neon-lit street at night
        add(sky("s", "#05050d", "#15183a"))
        put(skyline(rng, 280, "#0a0a16", "#5c6bc0", 120, 260))
        for x, y, w, c in [(140, 120, 90, "#ff1744"), (420, 90, 70, "#00e5ff"), (640, 150, 110, "#ff4081"), (820, 110, 60, "#ffd740")]:
            put(f'<rect x="{x}" y="{y}" width="{w}" height="22" rx="4" fill="none" stroke="{c}" stroke-width="5"/>')
            add(glow(f"n{x}", x + w / 2, y + 11, w * .9, c, .35))
        put(f'<rect y="280" width="{W}" height="40" fill="#0d0f24"/>')
        for x, c in [(185, "#ff1744"), (455, "#00e5ff"), (695, "#ff4081")]:
            put(f'<rect x="{x - 30}" y="284" width="60" height="36" fill="{c}" opacity=".18"/>')
        put(rain(rng, 180, "#b3c7ff", .35))
    elif code == "jrp":  # volcano, jungle and a low orange sun
        add(sky("s", "#3a1b05", "#f57c00", "#a0420a"))
        add(glow("g", 640, 200, 220, "#ffd54f", .7))
        put('<circle cx="640" cy="200" r="58" fill="#ffe082"/>')
        put('<path d="M240 260 L380 110 L420 110 L560 260Z" fill="#3e1d0c"/>')
        for k in range(5):
            put(f'<circle cx="{400 + rng.uniform(-30, 30):.0f}" cy="{90 - k * 20}" r="{24 + k * 8}" fill="#5d4037" opacity="{.5 - k * .07:.2f}"/>')
        put('<path d="M380 110 L390 130 L405 118 L420 110Z" fill="#ff7043"/>')
        put(hills(rng, 270, 30, "#1b2e12", 6))
        for x, s, f in [(60, 1.5, 1), (170, 1.1, -1), (820, 1.6, -1), (900, 1.1, 1), (720, 1, 1)]:
            put(fern(x, 330, s, "#0f1d0a", f))
        put(palm(90, 330, 220, "#0f1d0a"))
        put(palm(870, 330, 250, "#0f1d0a"))
    elif code == "skk":  # misty jungle cliffs under a giant moon
        add(sky("s", "#070d0a", "#22332a"))
        add(glow("m", 480, 140, 220, "#fff3e0", .4))
        put('<circle cx="480" cy="140" r="110" fill="#fff3e0" opacity=".9"/>')
        put('<path d="M0 320 L0 110 L80 90 L120 140 L170 120 L210 320Z" fill="#0b1510"/>')
        put('<path d="M960 320 L960 90 L880 80 L840 130 L790 110 L760 320Z" fill="#0b1510"/>')
        for y, op in [(220, .35), (250, .5)]:
            put(f'<rect y="{y}" width="{W}" height="30" fill="#cfd8dc" opacity="{op * .4}"/>')
        put(trees(rng, 300, "#07100b", 50, 40, 110))
        for _ in range(5):
            x = rng.uniform(150, 820)
            put(f'<path d="M{x:.0f} 40 q{rng.uniform(-20, 20):.0f} 90 {rng.uniform(-10, 10):.0f} 200" stroke="#07100b" stroke-width="3" fill="none"/>')
    elif code == "zep":  # an airship crossing a sunset
        add(sky("s", "#1a1a40", "#ff8a65", "#7e57c2"))
        add(glow("g", 480, 300, 300, "#ffcc80", .7))
        for _ in range(7):
            x, y = rng.uniform(0, W), rng.uniform(180, 280)
            put(f'<ellipse cx="{x:.0f}" cy="{y:.0f}" rx="{rng.uniform(80, 180):.0f}" ry="{rng.uniform(14, 26):.0f}" fill="#4527a0" opacity=".45"/>')
        put('<ellipse cx="500" cy="130" rx="230" ry="58" fill="#2a2342"/>')
        for k in range(-4, 5):
            put(f'<path d="M{500 + k * 46} 74 Q{500 + k * 52} 130 {500 + k * 46} 186" stroke="#3b3260" stroke-width="3" fill="none"/>')
        put('<path d="M720 130 L770 96 L770 164Z" fill="#2a2342"/><rect x="450" y="186" width="100" height="22" rx="6" fill="#1b1630"/>')
    elif code == "met":  # storm clouds, lightning and amp stacks
        add(sky("s", "#050607", "#263238"))
        for _ in range(10):
            x, y = rng.uniform(-50, W), rng.uniform(-10, 90)
            put(f'<ellipse cx="{x:.0f}" cy="{y:.0f}" rx="{rng.uniform(100, 200):.0f}" ry="{rng.uniform(30, 55):.0f}" fill="#37474f" opacity=".75"/>')
        add(glow("g", 480, 120, 200, "#b3e5fc", .35))
        put(bolt(470, 40, 1.9, "#e1f5fe"))
        put(bolt(230, 60, 1.1, "#b3e5fc"))
        put(bolt(760, 50, 1.2, "#b3e5fc"))
        for x in (60, 170, 720, 830):
            for k in range(3):
                put(f'<rect x="{x}" y="{200 + k * 40}" width="90" height="38" rx="3" fill="#111" stroke="#455a64" stroke-width="2"/>'
                    f'<circle cx="{x + 45}" cy="{219 + k * 40}" r="13" fill="#263238"/>')
        put(f'<rect y="315" width="{W}" height="6" fill="#455a64"/>')
    elif code == "pok":  # sunny hills, sparkles and a lightning bolt
        add(sky("s", "#1e88e5", "#bbdefb"))
        for _ in range(5):
            x, y = rng.uniform(0, W), rng.uniform(30, 120)
            put(f'<ellipse cx="{x:.0f}" cy="{y:.0f}" rx="{rng.uniform(50, 90):.0f}" ry="{rng.uniform(14, 22):.0f}" fill="#fff" opacity=".8"/>')
        put(hills(rng, 240, 50, "#7cb342", 4))
        put(hills(rng, 280, 30, "#558b2f", 6))
        put(bolt(500, 60, 1.6, "#ffeb3b"))
        put(f'<g opacity=".95">{bolt(500, 60, 1.6, "none")}</g>')
        for x, y, s in [(300, 120, 14), (690, 100, 10), (760, 170, 16), (220, 190, 10)]:
            put(burst(x, y, s, s * .35, 4, "#fff59d"))
    elif code == "rsh":  # racing through a starfield
        add(sky("s", "#0b0000", "#3a0000"))
        for _ in range(160):
            a = rng.uniform(0, 6.28)
            r0, r1 = rng.uniform(20, 140), rng.uniform(160, 700)
            put(f'<line x1="{480 + r0 * math.cos(a):.0f}" y1="{160 + r0 * math.sin(a) * .5:.0f}" x2="{480 + r1 * math.cos(a):.0f}" y2="{160 + r1 * math.sin(a) * .5:.0f}" '
                f'stroke="{rng.choice(["#fff", "#ff8a80", "#ffcdd2"])}" stroke-width="{rng.uniform(.8, 2.2):.1f}" opacity="{rng.uniform(.3, .9):.2f}"/>')
        add(glow("g", 480, 160, 140, "#ff5252", .6))
        put(f'<path d="M0 320 Q480 230 960 320Z" fill="#1a0000"/>')
    elif code == "sw":  # deep space with crossing laser bolts
        add(sky("s", "#00000a", "#0a1030"))
        put(stars(rng, 220))
        put('<circle cx="180" cy="300" r="190" fill="#1a237e"/><circle cx="150" cy="280" r="190" fill="#283593" opacity=".6"/>')
        for x1, y1, x2, y2, c in [(960, 60, 540, 180, "#ff1744"), (980, 110, 600, 220, "#ff1744"), (300, 40, 720, 150, "#00e676")]:
            put(f'<line x1="{x1}" y1="{y1}" x2="{x2}" y2="{y2}" stroke="{c}" stroke-width="10" opacity=".35" stroke-linecap="round"/>'
                f'<line x1="{x1}" y1="{y1}" x2="{x2}" y2="{y2}" stroke="#fff" stroke-width="3" stroke-linecap="round"/>')
    elif code == "sw2":  # a red-lit planet and a fleet of lights
        add(sky("s", "#070000", "#2a0505"))
        put(stars(rng, 180))
        add(glow("g", 720, 320, 320, "#ff1744", .5))
        put('<circle cx="720" cy="420" r="240" fill="#3e0a0a"/><path d="M480 420 A240 240 0 0 1 960 420" fill="none" stroke="#ff5252" stroke-width="5" opacity=".7"/>')
        for _ in range(12):
            x, y = rng.uniform(120, 600), rng.uniform(60, 200)
            put(f'<path d="M{x:.0f} {y:.0f} l34 6 l-34 6z" fill="#cfd8dc"/><circle cx="{x:.0f}" cy="{y + 6:.0f}" r="3" fill="#ffab91"/>')
    elif code == "str":  # dark woods under a red storm
        add(sky("s", "#0a0000", "#7f0000", "#2a0000"))
        for _ in range(8):
            x, y = rng.uniform(0, W), rng.uniform(0, 110)
            put(f'<ellipse cx="{x:.0f}" cy="{y:.0f}" rx="{rng.uniform(90, 200):.0f}" ry="{rng.uniform(26, 50):.0f}" fill="#3d0000" opacity=".8"/>')
        put(bolt(620, 20, 1.5, "#ff8a80"))
        add(glow("g", 620, 110, 160, "#ff1744", .45))
        put(trees(rng, 300, "#080000", 60, 70, 200))
        put('<rect x="300" y="170" width="6" height="140" fill="#080000"/><circle cx="303" cy="170" r="9" fill="#ffecb3"/>')
        add(glow("l", 303, 170, 70, "#ffecb3", .5))
    elif code == "tur":  # a steaming manhole on a night street
        add(sky("s", "#050a05", "#1b2e1b"))
        put(skyline(rng, 220, "#0c140c", "#aed581", 80, 200))
        for y in range(220, 320, 24):
            off = 30 if (y // 24) % 2 else 0
            for x in range(-60 + off, W, 60):
                put(f'<rect x="{x}" y="{y}" width="58" height="22" fill="#263d22" stroke="#162414" stroke-width="2"/>')
        put(f'<rect y="270" width="{W}" height="60" fill="#121d11"/>')
        add(glow("g", 480, 280, 200, "#76ff03", .55))
        put('<ellipse cx="480" cy="290" rx="120" ry="26" fill="#1f2b1c" stroke="#8bc34a" stroke-width="4"/>')
        for k in range(5):
            put(f'<path d="M{430 + k * 25} 280 q{-20 + k * 10} -60 {rng.uniform(-20, 20):.0f} -150" stroke="#c5e1a5" stroke-width="{14 - k * 2}" fill="none" opacity=".25" stroke-linecap="round"/>')
    elif code == "bbb":  # psychedelic flowers around a spinning record
        put(f'<rect width="{W}" height="{H}" fill="#f8bbd0"/>')
        put(rays(480, 160, 24, "#ff80ab", .6))
        put(rays(480, 160, 24, "#fff176", .45, .5))
        put('<circle cx="480" cy="160" r="120" fill="#111"/>')
        for r in range(60, 118, 10):
            put(f'<circle cx="480" cy="160" r="{r}" fill="none" stroke="#333" stroke-width="2"/>')
        put('<circle cx="480" cy="160" r="40" fill="#ff7043"/><circle cx="480" cy="160" r="6" fill="#f8bbd0"/>')
        for x, y, c, s in [(140, 90, "#ff7043", 1.2), (230, 240, "#7e57c2", 1), (780, 80, "#26c6da", 1.1), (860, 230, "#ffca28", 1.3), (680, 270, "#ec407a", .8)]:
            for k in range(8):
                a = k * math.pi / 4
                put(f'<ellipse cx="{x + 30 * s * math.cos(a):.0f}" cy="{y + 30 * s * math.sin(a):.0f}" rx="{22 * s:.0f}" ry="{12 * s:.0f}" fill="{c}" transform="rotate({k * 45} {x + 30 * s * math.cos(a):.0f} {y + 30 * s * math.sin(a):.0f})"/>')
            put(f'<circle cx="{x}" cy="{y}" r="{16 * s:.0f}" fill="#fff59d"/>')
    elif code == "man":  # desert dunes and a rock spire at dusk
        add(sky("s", "#1a1020", "#ff8a50", "#6d3a4a"))
        put(stars(rng, 50, y1=110))
        put('<circle cx="250" cy="90" r="26" fill="#ffe0b2" opacity=".9"/>')
        put('<path d="M620 250 L650 90 L690 80 L720 250Z" fill="#3e2723"/><path d="M700 250 L720 150 L760 160 L790 250Z" fill="#4e342e"/>')
        put(hills(rng, 250, 45, "#a1683a", 4))
        put(hills(rng, 285, 30, "#7a4a28", 5))
        put('<path d="M380 140 l60 -8 l14 8 l-14 8z" fill="#cfd8dc"/><path d="M380 140 l-40 -2 l0 4z" fill="#ffab40" opacity=".8"/>')
    elif code == "xm2":  # comic halftone and crossing energy beams
        D.append(halftone("ht", "#0d1447", 12, 3))
        put(f'<rect width="{W}" height="{H}" fill="#1565c0"/>')
        put(f'<rect width="{W}" height="{H}" fill="url(#ht)" opacity=".5"/>')
        put(rays(480, 160, 16, "#fbc02d", .35))
        for x1, y1, x2, y2, c in [(0, 40, 960, 280, "#ff1744"), (0, 280, 960, 40, "#fbc02d")]:
            put(f'<line x1="{x1}" y1="{y1}" x2="{x2}" y2="{y2}" stroke="{c}" stroke-width="40" opacity=".35"/>'
                f'<line x1="{x1}" y1="{y1}" x2="{x2}" y2="{y2}" stroke="#fff" stroke-width="10"/>')
        put(burst(480, 160, 110, 60, 12, "#fff59d", .2))
        put(burst(480, 160, 60, 34, 12, "#fff", 0))
    elif code == "tfg":  # interlocking gears and circuit traces
        add(sky("s", "#05081a", "#101a40"))
        for _ in range(26):
            x, y = rng.randrange(0, W, 20), rng.randrange(0, H, 20)
            put(f'<path d="M{x} {y} h{rng.choice([60, 100, 140])} v{rng.choice([-40, 40])} h{rng.choice([40, 80])}" stroke="#1e88e5" stroke-width="3" fill="none" opacity=".45"/>'
                f'<circle cx="{x}" cy="{y}" r="5" fill="#1e88e5" opacity=".7"/>')

        def gear(cx, cy, r, teeth, col, rot=0):
            pts = []
            for i in range(teeth * 4):
                a = rot + i * (2 * math.pi) / (teeth * 4)
                rr = r + (14 if (i % 4) in (1, 2) else 0)
                pts.append(f"{cx + rr * math.cos(a):.0f},{cy + rr * math.sin(a):.0f}")
            return (f'<polygon points="{" ".join(pts)}" fill="{col}"/><circle cx="{cx}" cy="{cy}" r="{r * .45:.0f}" fill="#05081a"/>'
                    f'<circle cx="{cx}" cy="{cy}" r="{r * .2:.0f}" fill="{col}"/>')
        put(gear(380, 170, 100, 12, "#c62828"))
        put(gear(560, 120, 62, 9, "#90a4ae", .2))
        put(gear(610, 250, 48, 8, "#1e88e5", .4))
        add(glow("g", 380, 170, 60, "#ff5252", .4))
    elif code == "ven":  # black tendrils over pale speckle
        put(f'<rect width="{W}" height="{H}" fill="#cfd8dc"/>')
        for _ in range(300):
            put(f'<circle cx="{rng.uniform(0, W):.0f}" cy="{rng.uniform(0, H):.0f}" r="{rng.uniform(1, 3):.1f}" fill="#90a4ae" opacity=".6"/>')
        for _ in range(16):
            x0, y0 = rng.uniform(-50, W + 50), rng.choice([-20, H + 20])
            x1, y1 = rng.uniform(150, 810), rng.uniform(60, 260)
            put(f'<path d="M{x0:.0f} {y0} Q{(x0 + x1) / 2 + rng.uniform(-150, 150):.0f} {(y0 + y1) / 2:.0f} {x1:.0f} {y1:.0f}" '
                f'stroke="#050505" stroke-width="{rng.uniform(10, 34):.0f}" fill="none" stroke-linecap="round"/>')
        put('<ellipse cx="480" cy="160" rx="200" ry="70" fill="#050505"/>')
        for _ in range(14):
            put(f'<circle cx="{rng.uniform(250, 710):.0f}" cy="{rng.uniform(60, 270):.0f}" r="{rng.uniform(6, 20):.0f}" fill="#050505"/>')
    else:
        raise KeyError(code)
    add(vignette())
    return svg(code, "".join(D), "".join(B))


CODES = {
    "aerosmith": "ars", "avengers-infinity-quest": "aiq", "batman-66": "bat", "deadpool": "ded",
    "dungeons-dragons": "dnd", "elvira-s-house-of-horrors": "ehh", "fallout": "nuk", "foo-fighters": "foo",
    "godzilla": "zil", "guardians-of-the-galaxy": "grd", "iron-maiden": "mdn", "james-bond-007": "bnd",
    "jaws": "jws", "john-wick": "wck", "jurassic-park": "jrp", "king-kong": "skk", "led-zeppelin": "zep",
    "metallica": "met", "pokemon": "pok", "rush": "rsh", "star-wars": "sw", "star-wars-fall-of-the-empire": "sw2",
    "stranger-things": "str", "teenage-mutant-ninja-turtles": "tur", "the-beatles": "bbb", "the-mandalorian": "man",
    "the-uncanny-x-men": "xm2", "transformers-more-than-meets-the-eye": "tfg", "venom": "ven",
}

if __name__ == "__main__":
    OUT.mkdir(parents=True, exist_ok=True)
    for mid, code in CODES.items():
        (OUT / f"{code}.svg").write_text(scene(code))
    print(f"wrote {len(CODES)} banners to {OUT}")
