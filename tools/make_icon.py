"""
make_icon.py - draws the lab notebook's icon, in the family of LC viewer (white peaks on wine), Xpectra (a spectrum on
near-black) and Kekulex (a molecule on navy): a notebook page with its spiral binding and ruled lines, an Erlenmeyer
flask on it, and an orange bookmark, on the notebook's graphite.

    python tools/make_icon.py        (needs Pillow; LC viewer's .venv has it)

Writes frontend/public/: icon.svg (the browser tab and the app), icon-192.png, icon-512.png, apple-touch-icon.png,
favicon.ico, manifest.webmanifest.
"""
import json
import os

from PIL import Image, ImageDraw

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(HERE, 'frontend', 'public')
N = 1024
BG_TOP, BG_BOTTOM = (76, 82, 92), (40, 44, 50)            # the notebook's graphite, #3A3F47 in the middle
INK = (34, 38, 43)                                          # #22262B
RULE = (217, 220, 225)                                      # #D9DCE1
AMBER = (240, 106, 42)                                      # the orange of the bookmark and the liquid, #F06A2A
WHITE = (255, 255, 255)

PAGE = (360, 175, 800, 855)                                 # the notebook page
RINGS = [250, 370, 490, 610, 730]                           # y of the spiral rings
LINES = [(430, 270, 730), (430, 340, 650)]                  # ruled lines: x0, y, x1
FLASK = dict(cx=590, neck_top=420, neck_bottom=540, neck_w=78, base_y=780, base_w=320, lip=22)
LIQUID_Y = 660
RIBBON = [(690, 175), (750, 175), (750, 320), (720, 292), (690, 320)]


def flask_outline():
    f = FLASK
    nl, nr = f['cx'] - f['neck_w'] / 2, f['cx'] + f['neck_w'] / 2
    bl, br = f['cx'] - f['base_w'] / 2, f['cx'] + f['base_w'] / 2
    return [(nl - f['lip'], f['neck_top']), (nr + f['lip'], f['neck_top']), (nr, f['neck_top']), (nr, f['neck_bottom']),
            (br, f['base_y']), (bl, f['base_y']), (nl, f['neck_bottom']), (nl, f['neck_top'])]


def liquid():
    f = FLASK
    nl, nr = f['cx'] - f['neck_w'] / 2, f['cx'] + f['neck_w'] / 2
    bl, br = f['cx'] - f['base_w'] / 2, f['cx'] + f['base_w'] / 2
    t = (LIQUID_Y - f['neck_bottom']) / (f['base_y'] - f['neck_bottom'])
    return [(nl + (bl - nl) * t, LIQUID_Y), (nr + (br - nr) * t, LIQUID_Y), (br, f['base_y']), (bl, f['base_y'])]


def svg():
    hexc = lambda c: '#%02x%02x%02x' % c
    pts = lambda p: ' '.join(f'{x:.0f},{y:.0f}' for x, y in p)
    o = flask_outline()
    body = [
        f'<defs><linearGradient id="bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="{hexc(BG_TOP)}"/>'
        f'<stop offset="1" stop-color="{hexc(BG_BOTTOM)}"/></linearGradient></defs>',
        '<rect width="1024" height="1024" rx="230" fill="url(#bg)"/>',
        f'<rect x="{PAGE[0]}" y="{PAGE[1]}" width="{PAGE[2] - PAGE[0]}" height="{PAGE[3] - PAGE[1]}" rx="48" fill="#fff"/>',
        f'<polygon points="{pts(RIBBON)}" fill="{hexc(AMBER)}"/>',
    ]
    for y in RINGS:
        body.append(f'<circle cx="{PAGE[0] + 40}" cy="{y}" r="15" fill="{hexc(BG_BOTTOM)}"/>')
        body.append(f'<line x1="{PAGE[0] - 70}" y1="{y}" x2="{PAGE[0] + 40}" y2="{y}" stroke="#fff" stroke-width="34" stroke-linecap="round"/>')
    for x0, y, x1 in LINES:
        body.append(f'<line x1="{x0}" y1="{y}" x2="{x1}" y2="{y}" stroke="{hexc(RULE)}" stroke-width="26" stroke-linecap="round"/>')
    body.append(f'<polygon points="{pts(liquid())}" fill="{hexc(AMBER)}"/>')
    body.append(f'<polyline points="{pts(o + [o[0]])}" fill="none" stroke="{hexc(INK)}" stroke-width="34" stroke-linejoin="round" stroke-linecap="round"/>')
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024">' + ''.join(body) + '</svg>\n'


def png(size):
    S = 2048
    k = S / N
    sc = lambda p: [(x * k, y * k) for x, y in p]
    im = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    grad = Image.new('RGBA', (S, S))
    gd = ImageDraw.Draw(grad)
    for y in range(S):
        t = y / S
        gd.line((0, y, S, y), fill=tuple(int(BG_TOP[i] + (BG_BOTTOM[i] - BG_TOP[i]) * t) for i in range(3)))
    mask = Image.new('L', (S, S), 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, S - 1, S - 1), radius=230 * k, fill=255)
    im.paste(grad, (0, 0), mask)
    d = ImageDraw.Draw(im)
    d.rounded_rectangle(tuple(v * k for v in PAGE), radius=48 * k, fill=WHITE)
    d.polygon(sc(RIBBON), fill=AMBER)
    for y in RINGS:
        cx = (PAGE[0] + 40) * k
        d.ellipse((cx - 15 * k, y * k - 15 * k, cx + 15 * k, y * k + 15 * k), fill=BG_BOTTOM)
        d.line(((PAGE[0] - 70) * k, y * k, cx, y * k), fill=WHITE, width=int(34 * k))
        for x in ((PAGE[0] - 70) * k, cx):
            d.ellipse((x - 17 * k, y * k - 17 * k, x + 17 * k, y * k + 17 * k), fill=WHITE)
    for x0, y, x1 in LINES:
        d.line((x0 * k, y * k, x1 * k, y * k), fill=RULE, width=int(26 * k))
        for x in (x0, x1):
            d.ellipse(((x - 13) * k, (y - 13) * k, (x + 13) * k, (y + 13) * k), fill=RULE)
    d.polygon(sc(liquid()), fill=AMBER)
    o = sc(flask_outline())
    d.line(o + [o[0]], fill=INK, width=int(34 * k), joint='curve')
    for x, y in o:
        d.ellipse((x - 17 * k, y - 17 * k, x + 17 * k, y + 17 * k), fill=INK)
    return im.resize((size, size), Image.LANCZOS)


def main():
    os.makedirs(OUT, exist_ok=True)
    with open(os.path.join(OUT, 'icon.svg'), 'w', encoding='utf-8') as f:
        f.write(svg())
    for size, name in ((192, 'icon-192.png'), (512, 'icon-512.png'), (180, 'apple-touch-icon.png')):
        png(size).save(os.path.join(OUT, name))
    png(256).save(os.path.join(OUT, 'favicon.ico'), sizes=[(16, 16), (32, 32), (48, 48), (64, 64), (256, 256)])
    manifest = dict(name='Lab notebook', short_name='Notebook', description="The group's chemistry lab notebook",
                    start_url='/', display='standalone', background_color='#F2F3F5', theme_color='#3A3F47',
                    icons=[dict(src='/icon-192.png', sizes='192x192', type='image/png'),
                           dict(src='/icon-512.png', sizes='512x512', type='image/png'),
                           dict(src='/icon.svg', sizes='any', type='image/svg+xml')])
    with open(os.path.join(OUT, 'manifest.webmanifest'), 'w', encoding='utf-8') as f:
        json.dump(manifest, f, indent=2)
    print('icon written to frontend/public')


if __name__ == '__main__':
    main()
