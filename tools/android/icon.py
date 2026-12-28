"""Draws the launcher icon: a gold crown over two crossed swords."""
import sys
from PIL import Image, ImageDraw

S = 768
im = Image.new('RGBA', (S, S))
d = ImageDraw.Draw(im)
d.rounded_rectangle([0, 0, S - 1, S - 1], 160, fill=(58, 16, 16))
d.rounded_rectangle([28, 28, S - 29, S - 29], 136, outline=(190, 146, 62), width=18)
steel, gold, dark = (196, 200, 206), (226, 177, 68), (120, 86, 30)
for a, b in (((170, 650), (600, 220)), ((598, 650), (168, 220))):
    d.line([a, b], fill=steel, width=38)
    hx, hy = a[0] + (b[0] - a[0]) * 0.18, a[1] + (b[1] - a[1]) * 0.18
    px = 62 if b[0] > a[0] else -62
    d.line([(hx - px, hy - 62), (hx + px, hy + 62)], fill=dark, width=34)
crown = [(176, 500), (150, 230), (278, 350), (384, 160), (490, 350), (618, 230), (592, 500)]
d.polygon(crown, fill=gold, outline=dark, width=12)
d.rounded_rectangle([176, 482, 592, 560], 18, fill=gold, outline=dark, width=12)
for x, y in ((150, 230), (384, 160), (618, 230)):
    d.ellipse([x - 30, y - 30, x + 30, y + 30], fill=gold, outline=dark, width=10)
for x, c in ((270, (60, 90, 170)), (384, (170, 30, 40)), (498, (60, 90, 170))):
    d.ellipse([x - 26, 495, x + 26, 547], fill=c, outline=dark, width=8)
im.resize((192, 192), Image.LANCZOS).save(sys.argv[1])
