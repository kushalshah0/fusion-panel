#!/usr/bin/env python3
"""Draws the Fusion cursor themes into cursors/ (needs pycairo and xcursorgen).

Shapes live on a 24x24 grid. Alias names (hand2, sb_h_double_arrow, the old
hash names, ...) are taken from the installed Yaru theme and listed in
pointer/cursorAliases.js: the extension store refuses links, and copies would
be too big for it (5 MB unpacked).
"""
import collections, hashlib, json, math, os, shutil, subprocess, tempfile
import cairo

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'cursors')
YARU = '/usr/share/icons/Yaru/cursors'
SIZES = [24, 32, 48, 64]
# The big pointer grows through these (see pointer/big-pointer.py)
SHAKE_SIZES = [*range(24, 40, 2), *range(40, 132, 4)]
OUTLINE = 1.4
FRAMES, FRAME_MS = 12, 80
THEMES = {'White': ((1, 1, 1), (0, 0, 0)), 'Black': ((0, 0, 0), (1, 1, 1))}


# ---- Paths ----
def poly(*pts):
    def path(c):
        c.move_to(*pts[0])
        for p in pts[1:]:
            c.line_to(*p)
        c.close_path()
    return path


def lines(*segments):
    def path(c):
        for seg in segments:
            c.move_to(*seg[0])
            for p in seg[1:]:
                c.line_to(*p)
    return path


def circle(x, y, r):
    def path(c):
        c.new_sub_path()
        c.arc(x, y, r, 0, 2 * math.pi)
    return path


def rrect(x1, y1, x2, y2, r):
    def path(c):
        c.new_sub_path()
        c.arc(x2 - r, y1 + r, r, -math.pi / 2, 0)
        c.arc(x2 - r, y2 - r, r, 0, math.pi / 2)
        c.arc(x1 + r, y2 - r, r, math.pi / 2, math.pi)
        c.arc(x1 + r, y1 + r, r, math.pi, 1.5 * math.pi)
        c.close_path()
    return path


def turned(path, degrees):
    def out(c):
        c.save()
        c.translate(12, 12)
        c.rotate(math.radians(degrees))
        c.translate(-12, -12)
        path(c)
        c.restore()
    return out


# ---- Drawing: parts are (path, None) filled or (path, width) stroked ----
def draw(c, fill, line, parts, details=()):
    c.set_line_join(cairo.LINE_JOIN_ROUND)
    c.set_line_cap(cairo.LINE_CAP_ROUND)
    c.set_source_rgb(*line)
    for path, width in parts:
        path(c)
        c.set_line_width((width or 0) + 2 * OUTLINE)
        c.stroke_preserve() if width is None else c.stroke()
        c.fill() if width is None else None
    c.set_source_rgb(*fill)
    for path, width in parts:
        path(c)
        if width is None:
            c.fill()
        else:
            c.set_line_width(width)
            c.stroke()
    c.set_source_rgb(*line)
    c.set_line_width(0.9)
    for path in details:
        path(c)
        c.stroke()


ARROW = [(poly((4, 4), (17.3, 12), (9.9, 13.5), (5.4, 19.8)), None)]
DOUBLE = poly((2.6, 12), (7.4, 7.6), (7.4, 10.9), (16.6, 10.9), (16.6, 7.6),
              (21.4, 12), (16.6, 16.4), (16.6, 13.1), (7.4, 13.1), (7.4, 16.4))
SMALL = poly((3, 12), (6.4, 8.8), (6.4, 11), (17.6, 11), (17.6, 8.8),
             (21, 12), (17.6, 15.2), (17.6, 13), (6.4, 13), (6.4, 15.2))
BEAM = lines(((9.3, 4), (11, 4.3), (12, 5.4), (13, 4.3), (14.7, 4)),
             ((12, 5.4), (12, 18.6)),
             ((9.3, 20), (11, 19.7), (12, 18.6), (13, 19.7), (14.7, 20)))


def hand(tops, thumb):
    xs = [7.4, 10.2, 13.0, 15.8]
    parts = [(rrect(x, top, x + 2.8, 16, 1.4), None) for x, top in zip(xs, tops)]
    parts += [(rrect(7.4, 11.5, 18.6, 20.8, 3.2), None), (lines(thumb), 2.6)]
    seams = [lines(((x, max(a, b) + 1.6), (x, 14)))
             for x, a, b in zip(xs[1:], tops, tops[1:])]
    return parts, seams


def badge(c, color, glyph):
    c.set_source_rgb(1, 1, 1)
    circle(17.6, 17.6, 5)(c)
    c.fill()
    c.set_source_rgb(*color)
    circle(17.6, 17.6, 4.2)(c)
    c.fill()
    c.set_source_rgb(1, 1, 1)
    c.set_line_width(1.3)
    glyph(c)
    c.stroke()


def spinner(c, fill, line, x, y, r, frame):
    c.set_source_rgb(*line)
    circle(x, y, r + OUTLINE)(c)
    c.fill()
    c.set_source_rgb(*fill)
    circle(x, y, r)(c)
    c.fill()
    c.set_line_cap(cairo.LINE_CAP_ROUND)
    c.set_line_width(r * 0.19)
    for i in range(FRAMES):
        a = 2 * math.pi * i / FRAMES - math.pi / 2
        c.set_source_rgba(*line, 1 - 0.85 * ((frame - i) % FRAMES) / FRAMES)
        c.move_to(x + math.cos(a) * r * 0.42, y + math.sin(a) * r * 0.42)
        c.line_to(x + math.cos(a) * r * 0.78, y + math.sin(a) * r * 0.78)
        c.stroke()


def simple(parts, details=()):
    return lambda c, f, l, n: draw(c, f, l, parts, details)


def arrow_with(color, glyph):
    def paint(c, f, l, n):
        draw(c, f, l, ARROW)
        badge(c, color, glyph)
    return paint


def progress(c, f, l, n):
    draw(c, f, l, ARROW)
    spinner(c, f, l, 18, 18, 4.2, n)


def magnifier(*glyph):
    return simple([(lines(((14.6, 14.6), (19.6, 19.6))), 2.6), (circle(10, 10, 6), None)],
                  [circle(10, 10, 4.9), *glyph])


GREEN, RED, BLUE, GREY = (0.2, 0.72, 0.3), (0.93, 0.23, 0.2), (0.04, 0.48, 1), (0.4, 0.4, 0.43)
PLUS = lines(((15.4, 17.6), (19.8, 17.6)), ((17.6, 15.4), (17.6, 19.8)))

# name: (hotspot, painter, animated)
CURSORS = {
    'default': ((3, 3), simple(ARROW)),
    'pointer': ((8.8, 2), simple(*hand((3, 8, 8.6, 9.8), ((8.4, 16.4), (4.9, 12.6))))),
    'text': ((12, 12), simple([(BEAM, 1.1)])),
    'vertical-text': ((12, 12), simple([(turned(BEAM, 90), 1.1)])),
    'crosshair': ((12, 12), simple([(lines(((12, 3.5), (12, 20.5)), ((3.5, 12), (20.5, 12))), 1.1)])),
    'grab': ((12, 12), simple(*hand((5, 3.6, 4, 5.8), ((8.4, 16.8), (4.4, 12.2))))),
    'grabbing': ((12, 12), simple(*hand((9, 8.4, 8.6, 9.6), ((8.4, 16.8), (6.4, 14))))),
    'move': ((12, 12), simple([(SMALL, None), (turned(SMALL, 90), None)])),
    'ew-resize': ((12, 12), simple([(DOUBLE, None)])),
    'ns-resize': ((12, 12), simple([(turned(DOUBLE, 90), None)])),
    'nwse-resize': ((12, 12), simple([(turned(DOUBLE, 45), None)])),
    'nesw-resize': ((12, 12), simple([(turned(DOUBLE, -45), None)])),
    'col-resize': ((12, 12), simple([(SMALL, None), (lines(((12, 5), (12, 19))), 1.6)])),
    'row-resize': ((12, 12), simple([(turned(SMALL, 90), None), (lines(((5, 12), (19, 12))), 1.6)])),
    'not-allowed': ((12, 12), simple([(circle(12, 12, 7), 2.2), (lines(((7.2, 7.2), (16.8, 16.8))), 2.2)])),
    'zoom-in': ((10, 10), magnifier(lines(((7.6, 10), (12.4, 10)), ((10, 7.6), (10, 12.4))))),
    'zoom-out': ((10, 10), magnifier(lines(((7.6, 10), (12.4, 10))))),
    'copy': ((3, 3), arrow_with(GREEN, PLUS)),
    'no-drop': ((3, 3), arrow_with(RED, lines(((15.6, 15.6), (19.6, 19.6))))),
    'alias': ((3, 3), arrow_with(BLUE, lines(((15.8, 19.4), (19.2, 16)), ((16.6, 15.8), (19.4, 15.8), (19.4, 18.6))))),
    'context-menu': ((3, 3), arrow_with(GREY, lines(*[((15.6, y), (19.6, y)) for y in (15.9, 17.6, 19.3)]))),
    'help': ((3, 3), arrow_with(BLUE, lines(((16.2, 16.3), (16.8, 15.3), (18.2, 15.2), (18.9, 16.3), (17.7, 17.6), (17.6, 18.2)),
                                            ((17.6, 19.9), (17.6, 19.95))))),
    'progress': ((3, 3), progress, True),
    'wait': ((12, 12), lambda c, f, l, n: spinner(c, f, l, 12, 12, 8, n), True),
}

EXTRA = {
    'default': ['left_ptr', 'arrow', 'top_left_arrow', 'X_cursor'],
    'pointer': ['hand1', 'hand2'],
    'text': ['xterm'],
    'crosshair': ['cross', 'tcross', 'cell'],
    'grab': ['hand', 'openhand'],
    'grabbing': ['closedhand'],
    'move': ['fleur', 'all-scroll', 'size_all'],
    'ew-resize': ['e-resize', 'w-resize', 'left_side', 'right_side', 'sb_h_double_arrow'],
    'ns-resize': ['n-resize', 's-resize', 'top_side', 'bottom_side', 'sb_v_double_arrow'],
    'nwse-resize': ['nw-resize', 'se-resize', 'top_left_corner', 'bottom_right_corner', 'size_fdiag'],
    'nesw-resize': ['ne-resize', 'sw-resize', 'top_right_corner', 'bottom_left_corner', 'size_bdiag'],
    'col-resize': ['split_h'],
    'row-resize': ['split_v'],
    'not-allowed': ['crossed_circle', 'forbidden'],
    'copy': ['dnd-copy'],
    'no-drop': ['dnd-no-drop'],
    'alias': ['dnd-link', 'link'],
    'help': ['question_arrow', 'left_ptr_help'],
    'progress': ['left_ptr_watch'],
    'wait': ['watch'],
}


def aliases():
    """alias -> our cursor. Names we list ourselves win over Yaru's groups."""
    result = {a: name for name, extra in EXTRA.items() for a in extra}
    groups = collections.defaultdict(list)
    if os.path.isdir(YARU):
        for n in os.listdir(YARU):
            if not n.endswith(('.cur', '.ani')):
                # Aliases are copies there, not links: same content, same cursor
                with open(os.path.join(YARU, n), 'rb') as f:
                    groups[hashlib.md5(f.read()).digest()].append(n)
    for group in groups.values():
        ours = next((n for n in group if n in CURSORS), None) or \
            next((result[n] for n in group if n in result), None)
        for n in group if ours else []:
            result.setdefault(n, ours)
    return {a: n for a, n in result.items() if a not in CURSORS}


def render(path, size, painter, colors, frame=0):
    surface = cairo.ImageSurface(cairo.FORMAT_ARGB32, size, size)
    c = cairo.Context(surface)
    c.scale(size / 24, size / 24)
    painter(c, *colors, frame)
    surface.write_to_png(path)


def build(name, colors, tmp):
    theme = os.path.join(ROOT, f'Fusion-{name}')
    out = os.path.join(theme, 'cursors')
    shutil.rmtree(theme, ignore_errors=True)
    os.makedirs(out)
    with open(os.path.join(theme, 'index.theme'), 'w') as f:
        f.write(f'[Icon Theme]\nName=Fusion {name}\nComment=Fusion Panel pointers\nInherits=Yaru,Adwaita\n')

    for cursor, ((hx, hy), painter, *animated) in CURSORS.items():
        config = []
        for size in SIZES:
            for frame in range(FRAMES if animated else 1):
                png = f'{cursor}-{size}-{frame}.png'
                render(os.path.join(tmp, png), size, painter, colors, frame)
                delay = f' {FRAME_MS}' if animated else ''
                config.append(f'{size} {int(hx * size / 24)} {int(hy * size / 24)} {png}{delay}')
        subprocess.run(['xcursorgen', '-p', tmp, '-', os.path.join(out, cursor)],
                       input='\n'.join(config) + '\n', text=True, check=True)
    # Big arrow for "shake to find": growing on X11, one image for Wayland
    (hx, hy), painter = CURSORS['default']
    config = []
    for size in SHAKE_SIZES:
        render(os.path.join(tmp, f'shake-{size}.png'), size, painter, colors)
        config.append(f'{size} {int(hx * size / 24)} {int(hy * size / 24)} shake-{size}.png')
    subprocess.run(['xcursorgen', '-p', tmp, '-', os.path.join(ROOT, f'shake-{name.lower()}')],
                   input='\n'.join(config) + '\n', text=True, check=True)
    render(os.path.join(ROOT, f'arrow-{name.lower()}.png'), 256, CURSORS['default'][1], colors)


if __name__ == '__main__':
    with tempfile.TemporaryDirectory() as tmp:
        for name, colors in THEMES.items():
            build(name, colors, tmp)
    with open(os.path.join(ROOT, '..', 'pointer', 'cursorAliases.js'), 'w') as f:
        f.write('// Other names apps use for our cursors. Written by tools/build-cursors.py\n')
        f.write(f'export const ALIASES = {json.dumps(dict(sorted(aliases().items())), indent=4)};\n')
