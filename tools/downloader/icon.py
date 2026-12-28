"""Draws the launcher icon: the crown of the game above a download arrow."""
import sys
from PIL import Image, ImageDraw

S = 768
im = Image.new('RGBA', (S, S))
d = ImageDraw.Draw(im)
gold, dark, ink = (226, 177, 68), (120, 86, 30), (243, 234, 216)
d.rounded_rectangle([0, 0, S - 1, S - 1], 160, fill=(30, 24, 21))
d.rounded_rectangle([28, 28, S - 29, S - 29], 136, outline=(190, 146, 62), width=18)
d.polygon([(214, 340), (194, 156), (290, 236), (384, 112), (478, 236), (574, 156), (554, 340)], fill=gold, outline=dark, width=10)
for x, y in ((194, 156), (384, 112), (574, 156)):
    d.ellipse([x - 24, y - 24, x + 24, y + 24], fill=gold, outline=dark, width=8)
d.rectangle([340, 392, 428, 508], fill=ink)
d.polygon([(262, 500), (506, 500), (384, 616)], fill=ink)
d.rounded_rectangle([226, 640, 542, 676], 16, fill=ink)
im.resize((192, 192), Image.LANCZOS).save(sys.argv[1])
