"""Assemble the publishable game: only referenced files. Usage: python -I tools/dist.py [cdn|local|app]

cdn: for the web page, three.js from a CDN. local: for the APK. app: for Game Downloader, every file on its own
so that an update only brings what changed."""
import json
import re
import shutil
import struct
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
WWW = ROOT / 'www'
mode = sys.argv[1] if len(sys.argv) > 1 else 'cdn'
OUT = ROOT / 'dist' / mode
CDN = 'https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.min.js'


def header(path):
    b = path.read_bytes()
    n = struct.unpack('<I', b[:4])[0]
    return json.loads(b[4:4 + n])


def read(rel):
    return (WWW / rel).read_text()


main = read('js/main.js')
units = re.findall(r'(\w+): \d+', main[main.index('const UNITS'):main.index('const PRESETS')])
layout = read('js/world/layout.js')
placed = set(re.findall(r"P\('(\w+)'", layout)) - {'tent', 'fire', 'banner'}
placed |= set(re.findall(r"(?:gate|wall|tower|joint): '(\w+)'", layout))
trees = re.findall(r"name: '(\w+)'", read('js/world/vegetation.js'))
env = ['grass', 'meadow', 'dirt', 'rock', 'sand', 'snow', 'grass_n', 'dirt_n', 'rock_n', 'water_n', 'tuft',
       'sky_front', 'sky_back', 'sky_left', 'sky_right', 'sky_top']

files = ['index.html', 'css/game.css']
files += [str(p.relative_to(WWW)) for p in (WWW / 'js').rglob('*.js') if 'vendor' not in p.parts]
if mode != 'cdn':
    files.append('js/vendor/three.module.js')
files += [f'assets/units/{u}.bin' for u in units]
files += [f'assets/kit/{n}' for n in ('color.webp', 'mask.webp', 'surf.webp', 'kit.json')]
files += [f'assets/env/{n}.webp' for n in env] + ['assets/world/tex/detail.webp']
files += [f'assets/audio/{n}.bin' for n in ('sfx', 'beds', 'voice', 'court', 'music')]
for name in sorted(placed | set(trees)):
    files.append(f'assets/world/{name}.bin')
    for g in header(WWW / f'assets/world/{name}.bin')['groups']:
        files += [f'assets/world/tex/{g[k]}.webp' for k in ('tex', 'norm', 'spec', 'ao') if g.get(k)]
files = sorted(set(files))

shutil.rmtree(OUT, ignore_errors=True)
assets = [f for f in files if f.startswith('assets/') and f.endswith('.bin') and '/audio/' not in f]     # sound streams in later, on its own
files = [f for f in files if f not in assets]
for rel in files:
    (OUT / rel).parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(WWW / rel, OUT / rel)

index = (OUT / 'index.html').read_text()
if mode == 'app':
    for rel in assets:
        (OUT / rel).parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(WWW / rel, OUT / rel)
    files += assets
    assets = []

# join the 3D data into a few packs; textures stay ordinary image files
LIMIT = 11_000_000
packs, entries = [bytearray()], {}
for rel in assets:
    data = (WWW / rel).read_bytes()
    if packs[-1] and len(packs[-1]) + len(data) > LIMIT:
        packs.append(bytearray())
    entries[rel] = [len(packs) - 1, len(packs[-1]), len(data)]
    packs[-1] += data + bytes(-len(data) % 4)
if assets:
    (OUT / 'assets').mkdir(parents=True, exist_ok=True)
    names = [f'pack{i}.bin' for i in range(len(packs))]
    for name, data in zip(names, packs):
        (OUT / 'assets' / name).write_bytes(data)
        files.append(f'assets/{name}')
    (OUT / 'assets/pack.json').write_text(json.dumps({'packs': names, 'files': entries}, separators=(',', ':')))
    files.append('assets/pack.json')

    index = index.replace('<html lang="hi-Latn">', '<html lang="hi-Latn" data-pack="1">')
if mode == 'cdn':
    assert './js/vendor/three.module.js' in index
    index = index.replace('./js/vendor/three.module.js', CDN)
(OUT / 'index.html').write_text(index)
(OUT / 'CREDITS.txt').write_text("""Iron Crown - credits

Northern buildings, trees, terrain, sky, sheep, the human animation clips, weapon and battle sounds, ambience and music: Wildfire Games (0 A.D.), http://www.wildfiregames.com/
Castle and village buildings: Millennium A.D. modification for 0 A.D. by The Council of Modders, Fallen Empire Studio and Scion Development
Licence: Creative Commons Attribution-ShareAlike 3.0, http://creativecommons.org/licenses/by-sa/3.0/
The files were converted, retextured, cut, mixed and combined for this game; the modified art and sound is shared under the same licence.
Some textures derive from CGTextures material (http://www.cgtextures.com/), distributed with permission as CC-BY-SA.

Horse model, textures and gaits: "Bay Horse" by vinish.dev (https://vinish.dev/free-3d-models/)
Licence: Creative Commons Attribution 4.0, https://creativecommons.org/licenses/by/4.0/
Changes: recoloured, simplified, tack added, death animation added.

Spoken lines are synthetic voices, no real person was recorded for them:
Hindi: Kokoro-82M (Apache License 2.0), https://huggingface.co/hexgrad/Kokoro-82M
Icelandic: Piper voices trained on the Talromur corpus (Reykjavik University), Creative Commons Attribution 4.0
Changes: pitch, pace, distortion and echo.

Human bodies, faces, skin, hair, beards and clothes: MakeHuman / MPFB and its community assets (CC0).
Rendering library: three.js (MIT), https://threejs.org/
""")
total = sum(p.stat().st_size for p in OUT.rglob('*') if p.is_file())
print(mode, len(files) + 1, 'files', round(total / 1e6, 1), 'MB')
