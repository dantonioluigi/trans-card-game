"""Le figure del mazzo "Carte con le figure": re, regina e fante a doppia testa.

Disegno originale fatto per Dichiaro, a mano in SVG. Lo script scrive i simboli
in web/index.html, fra i due commenti "figure"; la pagina li usa con <use> nelle
carte J, Q e K (app.js, cardEl). I colori delle vesti cambiano col seme e li da'
style.css con le classi fig-*: la CSP non accetta gli attributi style.

    python3 site/tools/figure.py          riscrive web/index.html
"""
import pathlib
import re

ROOT = pathlib.Path(__file__).resolve().parents[2]
INDEX = ROOT / "web" / "index.html"
START = "<!-- figure: simboli scritti da site/tools/figure.py, non modificare a mano -->"
END = "<!-- /figure -->"

INK, GOLD, IVORY, SKIN = "#2b2118", "#d6a33a", "#fbf3e2", "#f2dcbc"
HAIR = {"K": "#c4892d", "Q": "#4a2b1b", "J": "#8a5a2b"}
W = 'stroke="%s" stroke-linejoin="round" stroke-linecap="round"' % INK

def robe(d, cls="fig-robe", sw=1.1):
    """Le vesti: il colore lo da' il seme, con una classe di style.css."""
    return f'<path d="{d}" class="{cls}" {W} stroke-width="{sw}"/>'

def shape(d, fill, sw=0.9):
    return f'<path d="{d}" fill="{fill}" {W} stroke-width="{sw}"/>'

def line(d, color=INK, sw=0.7):
    return f'<path d="{d}" fill="none" stroke="{color}" stroke-width="{sw}" stroke-linecap="round" stroke-linejoin="round"/>'

def dots(points, r=1.0, fill=GOLD, sw=0.4):
    return "".join(f'<circle cx="{x}" cy="{y}" r="{r}" fill="{fill}" stroke="{INK}" stroke-width="{sw}"/>' for x, y in points)

def eyes(y, dx=3.6, brow=True):
    out = "".join(f'<ellipse cx="{50 + s * dx}" cy="{y}" rx="1.2" ry=".78" fill="{INK}"/>' for s in (-1, 1))
    if brow:
        out += line(f"M{50 - dx - 2.1} {y - 2.2} Q{50 - dx} {y - 3.4} {50 - dx + 2} {y - 2.6} "
                    f"M{50 + dx - 2} {y - 2.6} Q{50 + dx} {y - 3.4} {50 + dx + 2.1} {y - 2.2}", sw=0.75)
    return out

def hand(x, y):
    return (f'<ellipse cx="{x}" cy="{y}" rx="3.5" ry="3" fill="{SKIN}" {W} stroke-width=".8"/>'
            + robe(f"M{x - 4.6} {y + 3.6} Q{x} {y + 6} {x + 4.6} {y + 3.6} L{x + 5.2} {y + 7.4} Q{x} {y + 10} {x - 5.2} {y + 7.4} Z", "fig-accent", 0.8)
            + line(f"M{x - 4.9} {y + 5.4} Q{x} {y + 7.9} {x + 4.9} {y + 5.4}", GOLD, 0.9))

def ermine(points):
    return "".join(shape(f"M{x} {y - 1.2} L{x + .85} {y + .85} L{x} {y + .4} L{x - .85} {y + .85} Z", INK, 0.2) for x, y in points)

def king():
    h = HAIR["K"]
    s = []
    # mantello, aperto davanti sulla tunica, coi bordi d'ermellino
    s.append(robe("M15 72.5 L17 61 Q19 51.5 31 48.6 L42 46.6 H58 L69 48.6 Q81 51.5 83 61 L85 72.5 Z"))
    s.append(dots([(21.5, 64), (25.5, 69.5), (23, 57.5), (78.5, 69.5)], 1.0))
    s.append(line("M24 56 Q22.5 63 23.5 72 M29 52.5 Q27.5 62 29.5 72 M76 56 Q77.5 63 76.5 72", INK, 0.45))
    s.append(robe("M39 53 Q50 57.5 61 53 L63 72.5 H37 Z", "fig-robe2", 0.8))
    s.append(line("M41 66.8 Q50 71 59 66.8", GOLD, 1.5))
    s.append(dots([(50, 68.9), (45.2, 68.2), (54.8, 68.2)], 0.9))
    s.append(shape("M33.8 51.4 L39.4 53.2 L37.4 72.5 H31.6 Z", IVORY, 0.8))
    s.append(shape("M66.2 51.4 L60.6 53.2 L62.6 72.5 H68.4 Z", IVORY, 0.8))
    s.append(ermine([(35.6, 58.5), (34.6, 65.5), (35.2, 71), (64.4, 58.5), (65.4, 65.5), (64.8, 71)]))
    s.append(shape("M29.5 49.4 Q50 59 70.5 49.4 L72.6 54 Q50 65 27.4 54 Z", IVORY, 0.9))
    s.append(ermine([(34, 55.6), (42, 58.6), (50, 59.7), (58, 58.6), (66, 55.6)]))
    # capelli e viso
    s.append(shape("M41.2 27 Q37.2 37 38.8 45.5 Q41.2 48.6 43.6 46 Q42 37 43.6 28.5 Z", h, 0.8))
    s.append(shape("M58.8 27 Q62.8 37 61.2 45.5 Q58.8 48.6 56.4 46 Q58 37 56.4 28.5 Z", h, 0.8))
    s.append(f'<ellipse cx="50" cy="36" rx="8.5" ry="10.5" fill="{SKIN}" {W} stroke-width="1"/>')
    s.append(shape("M41.8 37.5 Q42.4 48 50 55.5 Q57.6 48 58.2 37.5 Q55.6 44 50 44.2 Q44.4 44 41.8 37.5 Z", h, 0.9))
    s.append(line("M45.6 46.5 Q47.8 50.5 50 53 M54.4 46.5 Q52.2 50.5 50 53 M50 45.5 V53", INK, 0.45))
    s.append(shape("M44.6 41.2 Q47.4 39.2 50 40.8 Q52.6 39.2 55.4 41.2 Q52.8 42.8 50 42 Q47.2 42.8 44.6 41.2 Z", h, 0.7))
    s.append(eyes(34.2))
    s.append(line("M50.3 33.6 L48.9 38.5 Q49.9 39.1 51.1 38.6", INK, 0.7))
    # corona
    s.append(shape("M40 27.5 L40 16.8 L44 21.5 L46.5 12.6 L50 19.5 L53.5 12.6 L56 21.5 L60 16.8 L60 27.5 Z", GOLD, 1))
    s.append(shape("M40 23.4 H60 V27.6 H40 Z", "#e7bd5a", 0.8))
    s.append(f'<circle cx="50" cy="25.5" r="1.45" class="fig-robe2" stroke="{INK}" stroke-width=".4"/>')
    s.append(dots([(44.6, 25.5), (55.4, 25.5)], 0.95, "#b3362b"))
    s.append(dots([(46.5, 12.6), (53.5, 12.6), (40, 16.8), (60, 16.8)], 1.25, IVORY, 0.5))
    # scettro
    s.append(shape("M74.2 34 H76.8 V72.5 H74.2 Z", GOLD, 0.8))
    s.append(f'<circle cx="75.5" cy="31.2" r="3.5" fill="{GOLD}" {W} stroke-width=".9"/>')
    s.append(line("M75.5 23.6 V27.8 M73.5 25.4 H77.5", INK, 1.05))
    s.append(hand(75.5, 58))
    return "".join(s)

def queen():
    h = HAIR["Q"]
    s = []
    s.append(robe("M18 72.5 L20 61 Q22.5 52.5 33 50.2 L44 48.6 Q50 51.5 56 48.6 L67 50.2 Q77.5 52.5 80 61 L82 72.5 Z"))
    s.append(dots([(24.5, 69), (75.5, 69), (35, 69.5), (65, 69.5)], 0.9))
    # maniche a sbuffo
    for sx in (1, -1):
        x = lambda v: 50 + sx * (v - 50)
        s.append(robe(f"M{x(20.5)} 61 Q{x(18.5)} 52.5 {x(30)} 50.4 Q{x(34.5)} 55.5 {x(32)} 62.5 Q{x(26)} 65.5 {x(20.5)} 61 Z", "fig-accent", 0.9))
        s.append(line(f"M{x(23.5)} 54.5 Q{x(25.5)} 58 {x(24.5)} 62.5 M{x(28)} 52 Q{x(30)} 56.5 {x(28.8)} 63.4", GOLD, 0.9))
    s.append(robe("M44.5 55.5 L55.5 55.5 L57.5 72.5 L42.5 72.5 Z", "fig-robe2", 0.8))
    s.append(line("M46.2 58.5 L53.8 61.5 M53.8 58.5 L46.2 61.5 M46 63.5 L54 66.5 M54 63.5 L46 66.5 M45.8 68.5 L54.2 71.5 M54.2 68.5 L45.8 71.5", GOLD, 0.85))
    s.append(line("M33.5 50.4 Q50 61 66.5 50.4", INK, 2.6))
    s.append(line("M33.5 50.4 Q50 61 66.5 50.4", GOLD, 1.6))
    # capelli lunghi, dietro
    s.append(shape("M41.2 25 Q35 37 36.6 52 Q40 54.6 44.2 51.6 Q41.4 40 43.4 29 Z", h, 0.8))
    s.append(shape("M58.8 25 Q65 37 63.4 52 Q60 54.6 55.8 51.6 Q58.6 40 56.6 29 Z", h, 0.8))
    s.append(shape("M46.8 42.5 L46.8 49.6 Q50 51.2 53.2 49.6 L53.2 42.5 Z", SKIN, 0.8))
    s.append(dots([(45, 49.3), (47.3, 50.9), (50, 51.6), (52.7, 50.9), (55, 49.3)], 0.95, IVORY, 0.4))
    s.append(f'<ellipse cx="50" cy="35" rx="7.8" ry="9.8" fill="{SKIN}" {W} stroke-width="1"/>')
    s.append(shape("M42.3 31.5 Q43.6 25.6 50 25.1 Q56.4 25.6 57.7 31.5 Q54.4 27.8 50 28.4 Q45.6 27.8 42.3 31.5 Z", h, 0.7))
    s.append(eyes(34.6, 3.3))
    s.append(line("M50.2 35 L49.3 38.4 Q50 38.9 50.9 38.5", INK, 0.6))
    s.append(shape("M47.8 41.3 Q50 40.3 52.2 41.3 Q50 43 47.8 41.3 Z", "#b3362b", 0.4))
    # corona
    s.append(shape("M41.6 25.8 L42.6 20.6 H57.4 L58.4 25.8 Q50 23.8 41.6 25.8 Z", GOLD, 0.9))
    s.append(line("M43.6 20.6 V18.6 M50 20.6 V17.4 M56.4 20.6 V18.6", INK, 0.7))
    s.append(dots([(43.6, 17.6), (56.4, 17.6)], 1.6, GOLD, 0.6))
    s.append(dots([(50, 15.6)], 2.0, GOLD, 0.6))
    s.append(f'<circle cx="50" cy="22.6" r="1.2" class="fig-robe2" stroke="{INK}" stroke-width=".4"/>')
    # la rosa
    s.append(line("M26.8 70 Q25.2 58 27 46.5", "#35512b", 1.3))
    s.append(shape("M26.3 55.5 Q20.8 53.6 20.4 49.4 Q24.6 50.6 26.3 55.5 Z", "#4f7a3a", 0.6))
    s.append(shape("M26.6 51.5 Q31 48.6 32.4 45.4 Q28.2 46.6 26.6 51.5 Z", "#4f7a3a", 0.6))
    s.append(f'<circle cx="27" cy="43.4" r="4.3" fill="#b3362b" {W} stroke-width=".8"/>')
    s.append(line("M27.2 40.9 Q29.6 42 28.8 44.2 Q27 45.8 25.3 44.1 Q24.7 42 27.2 40.9 M27 42.4 Q28 43.2 27.1 44", INK, 0.5))
    s.append(hand(26.7, 60))
    return "".join(s)

def jack():
    h = HAIR["J"]
    s = []
    s.append(shape("M23 46 H25.4 V72.5 H23 Z", "#b07c3e", 0.7))
    s.append(robe("M16 72.5 L18 60.5 Q20.5 52 31.5 50.2 L41.5 49 H58.5 L68.5 50.2 Q79.5 52 82 60.5 L84 72.5 Z"))
    # spalle a sbuffo e fascia di traverso
    for sx in (1, -1):
        x = lambda v: 50 + sx * (v - 50)
        s.append(robe(f"M{x(18.4)} 59.5 Q{x(18.8)} 51.8 {x(29.5)} 50.4 Q{x(32)} 55.2 {x(29.6)} 61 Q{x(23.4)} 63 {x(18.4)} 59.5 Z", "fig-accent", 0.9))
        s.append(line(f"M{x(21.6)} 53.6 L{x(22.8)} 61.4 M{x(25.6)} 51.4 L{x(26.4)} 62", "none", 1.1).replace('stroke="none"', 'class="fig-stripe"'))
    s.append(robe("M31 51.4 L36.6 50 L73.5 72.5 H65 Z", "fig-robe2", 0.8))
    s.append(dots([(41, 56.2), (49, 61.2), (57, 66.1)], 0.9))
    # gorgiera
    s.append(shape("M40.4 47.2 Q42.4 51.8 45 47.8 Q47.5 52.4 50 48 Q52.5 52.4 55 47.8 Q57.6 51.8 59.6 47.2 L58 44.8 H42 Z", IVORY, 0.7))
    # capelli a caschetto
    s.append(shape("M41.6 29 Q37.6 37.5 38.8 45.6 Q40.8 47.8 42.4 46 Q41.4 48.4 44 47.2 Q43 39 43.8 31 Z", h, 0.8))
    s.append(shape("M58.4 29 Q62.4 37.5 61.2 45.6 Q59.2 47.8 57.6 46 Q58.6 48.4 56 47.2 Q57 39 56.2 31 Z", h, 0.8))
    s.append(f'<ellipse cx="50" cy="36" rx="7.9" ry="9.9" fill="{SKIN}" {W} stroke-width="1"/>')
    s.append(eyes(35, 3.4))
    s.append(line("M50.3 35.2 L49.2 39.2 Q50 39.7 51 39.3", INK, 0.65))
    s.append(line("M48 42.2 Q50 43.1 52 42.2", INK, 0.75))
    # berretto con la piuma
    s.append(shape("M57.4 20 Q60 9.4 70.6 5.6 Q67 12.8 61 21.2 Z", "none", 0.8).replace('fill="none"', 'class="fig-accent"'))
    s.append(line("M58.6 20.4 Q62.6 12.4 69.6 6.6", INK, 0.5))
    s.append(robe("M37.8 28.6 Q38.4 17 50 16 Q62.2 16.6 62.6 27.4 Q50 24.2 37.8 28.6 Z", "fig-robe2", 1))
    s.append(shape("M38.4 28.2 Q50 23.8 62.4 26.9 L62.6 29.4 Q50 26.6 38.2 30.8 Z", GOLD, 0.7))
    # alabarda
    s.append(shape("M22.6 46.5 L24.2 40.4 L25.8 46.5 Z", "#c9ced3", 0.7))
    s.append(shape("M23 48 Q15.4 49 14.4 55.6 Q18.6 53.4 23 54.4 Z", "#c9ced3", 0.8))
    s.append(hand(24.2, 61))
    return "".join(s)

PIPS = {
    "H": "M5 9.6 C2 7.1 0 5.1 0 3.05 C0 1.25 1.4 0 3 0 C4 0 4.7 .7 5 1.6 C5.3 .7 6 0 7 0 C8.6 0 10 1.25 10 3.05 C10 5.1 8 7.1 5 9.6 Z",
    "D": "M5 0 Q6.7 2.9 9 5 Q6.7 7.1 5 10 Q3.3 7.1 1 5 Q3.3 2.9 5 0 Z",
    "S": "M5 0 C8 2.6 10 4.4 10 6.2 C10 7.8 8.8 8.8 7.4 8.8 C6.6 8.8 5.9 8.4 5.5 7.8 C5.6 8.8 6.1 9.5 7 10 H3 C3.9 9.5 4.4 8.8 4.5 7.8 C4.1 8.4 3.4 8.8 2.6 8.8 C1.2 8.8 0 7.8 0 6.2 C0 4.4 2 2.6 5 0 Z",
    "C": "M5 .2 A2.45 2.45 0 0 1 6.9 4.2 A2.45 2.45 0 1 1 5.6 7.6 Q5.8 9.2 7 10 H3 Q4.2 9.2 4.4 7.6 A2.45 2.45 0 1 1 3.1 4.2 A2.45 2.45 0 0 1 5 .2 Z",
}

# Il medaglione col seme, accanto alla testa: in alto a destra e, capovolto, in basso a sinistra.
def medal(suit):
    one = (f'<circle cx="82" cy="17" r="7.6" fill="{IVORY}" stroke="{GOLD}" stroke-width="1.5"/>'
           f'<circle cx="82" cy="17" r="7.6" fill="none" stroke="{INK}" stroke-width=".5"/>'
           f'<path d="{PIPS[suit]}" fill="currentColor" transform="translate(77.3 12.3) scale(.94)"/>')
    return one + f'<g transform="rotate(180 50 72.5)">{one}</g>'


# La cornice, con le tacche per gli indici negli angoli, e la cintura in mezzo.
FRAME = (f'<path d="M36 7.5 H92.5 V106.5 H64 V137.5 H7.5 V38.5 H36 Z" fill="none" stroke="{INK}" stroke-width=".9" stroke-linejoin="round"/>'
         f'<path d="M38.2 9.7 H90.3 V104.3 H61.8 V135.3 H9.7 V40.7 H38.2 Z" fill="none" stroke="{GOLD}" stroke-width=".8" stroke-linejoin="round"/>'
         f'<path d="M7.5 71.2 H92.5 V73.8 H7.5 Z" fill="{GOLD}" stroke="{INK}" stroke-width=".7"/>'
         f'<path d="M46.5 72.5 L50 69.4 L53.5 72.5 L50 75.6 Z" fill="{GOLD}" stroke="{INK}" stroke-width=".6"/>')


def _short(svg):
    """Due decimali bastano: 44.300000000000004 diventa 44.3."""
    return re.sub(r"-?\d+\.\d{3,}", lambda m: f"{float(m.group()):.2f}".rstrip("0").rstrip("."), svg)


def sprite():
    parts = ['<svg class="sprite" width="0" height="0" aria-hidden="true" focusable="false">',
             '<defs><clipPath id="fig-clip"><path d="M7.5 38.5 H36 V7.5 H92.5 V72.5 H7.5 Z"/></clipPath></defs>']
    for rank, draw in (("K", king), ("Q", queen), ("J", jack)):
        parts.append(f'<symbol id="fig-{rank}-half" viewBox="0 0 100 145"><g clip-path="url(#fig-clip)">{draw()}</g></symbol>')
        parts.append(f'<symbol id="fig-{rank}" viewBox="0 0 100 145"><use href="#fig-{rank}-half"/>'
                     f'<use href="#fig-{rank}-half" transform="rotate(180 50 72.5)"/>{FRAME}</symbol>')
    for suit in "SHDC":
        parts.append(f'<symbol id="fig-medal-{suit}" viewBox="0 0 100 145">{medal(suit)}</symbol>')
    parts.append("</svg>")
    return _short("\n".join(parts))


def block():
    return f"{START}\n{sprite()}\n{END}"


def write(path=INDEX):
    html = path.read_text(encoding="utf-8")
    if START in html:
        before, rest = html.split(START, 1)
        html = before + block() + rest.split(END, 1)[1]
    else:
        html = html.replace("<body>\n", "<body>\n" + block() + "\n", 1)
    path.write_text(html, encoding="utf-8")


if __name__ == "__main__":
    write()
