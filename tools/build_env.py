"""Sky cubemap, terrain layers, water normals and foliage cards."""
import io
import sys
from pathlib import Path

from PIL import Image, ImageFilter

sys.path.insert(0, str(Path(__file__).resolve().parent))
import assetlib as A  # noqa: E402


def img(path):
    return Image.open(io.BytesIO(A.read(path)))


def save(path, out, size=None, quality=80, mode='RGB'):
    im = img(path).convert(mode)
    if size:
        im = im.resize(size, Image.LANCZOS)
    A.save_webp(im, A.OUT / 'env' / out, quality)
    return im


SKY = sys.argv[1] if len(sys.argv) > 1 else 'cumulus'
faces = ('front', 'back', 'left', 'right', 'top')
A.prefetch([f'textures/skies/{SKY}/{f}.dds' for f in faces])
for f in faces:
    save(f'textures/skies/{SKY}/{f}.dds', f'sky_{f}.webp', (1024, 1024), 86)

T = 'textures/terrain/types/'
LAYERS = {
    'grass': 'temperate/grass_02.png', 'grass_n': 'temperate/grass_02_norm.png',
    'meadow': 'temperate/grass_mud_01.png',
    'dirt': 'temperate/mud_01.png', 'dirt_n': 'temperate/mud_01_norm.png',
    'rock': 'temperate/cliff_01.png', 'rock_n': 'temperate/cliff_01_norm.png',
    'snow': 'alpine_arctic/snow_01.png', 'sand': 'aegean_anatolia/sand_01.png',
}
A.prefetch([T + p for p in LAYERS.values()])
for name, p in LAYERS.items():
    save(T + p, f'{name}.webp', (512, 512), 82)

water = sorted(k for k in A.tree() if k.startswith('textures/animated/water/lake/normal'))
save(water[0], 'water_n.webp', (256, 256), 90)

G = 'textures/skins/gaia/'
for out, src in {'tuft_a': 'grass_field_big.png', 'tuft_b': 'forest_grass_temp_01.png', 'fern': 'fern_lush_a.png'}.items():
    im = img(G + src).convert('RGBA')
    k = min(1, 256 / max(im.size))
    im = im.resize((int(im.width * k), int(im.height * k)), Image.LANCZOS)
    A.save_webp(im, A.OUT / 'env' / f'{out}.webp', 90)
    print(out, im.size)
