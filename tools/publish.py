"""Turn the current game into an update for Game Downloader.

    python -I tools/publish.py            builds download/ from www/ and release.json
    then: commit and push download/ and GameDownloader.apk; every phone sees the update within minutes

download/catalog.json   what there is: games, versions, notes
download/p/<sha256>     immutable: manifests, pictures and parts (zlib streams of whole files)

Files are spread over parts by fixed rules, so a changed file changes one part and nothing else. The parts of the
version before stay in place for phones that are in the middle of downloading it; older ones are removed.
"""
import hashlib
import json
import re
import subprocess
import sys
import zlib
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
GAME = 'iron-crown'
REPO = 'danishalee444-jpg/sunehri-game'
BRANCH = 'iron-crown'     # the branch of its own that phones read from
OUT = Path(sys.argv[1]).resolve() if len(sys.argv) > 1 else ROOT / 'download'
STORE = OUT / 'p'
BUCKETS = {'tex': 7, 'world': 6, 'env': 1, 'code': 1}
ALONE = 700_000        # larger files travel alone


def sha(b):
    return hashlib.sha256(b).hexdigest()


def put(b):
    h = sha(b)
    STORE.mkdir(parents=True, exist_ok=True)
    if not (STORE / h).exists():
        (STORE / h).write_bytes(b)
    return h


def bucket(path, size):
    if size > ALONE:
        return path
    kind = ('tex' if path.startswith('assets/world/tex/') else 'world' if path.startswith(('assets/world/', 'assets/units/')) else
            'env' if path.startswith('assets/') else 'code')
    return f'{kind}-{int(sha(path.encode())[:8], 16) % BUCKETS[kind]}'


release = json.loads((ROOT / 'release.json').read_text())
old = json.loads((OUT / 'catalog.json').read_text()) if (OUT / 'catalog.json').exists() else None
subprocess.run([sys.executable, '-I', str(ROOT / 'tools/dist.py'), 'app'], check=True)
src = ROOT / 'dist/app'
paths = sorted(str(p.relative_to(src)) for p in src.rglob('*') if p.is_file())
data = [(src / p).read_bytes() for p in paths]

groups = {}
for i, (p, d) in enumerate(zip(paths, data)):
    groups.setdefault(bucket(p, len(d)), []).append(i)
parts = []
for name in sorted(groups):
    blob = zlib.compress(b''.join(data[i] for i in groups[name]), 9)
    parts.append([put(blob), len(blob), groups[name]])
manifest = json.dumps({'game': GAME, 'version': release['version'], 'files': [[p, sha(d), len(d)] for p, d in zip(paths, data)], 'parts': parts},
                      separators=(',', ':')).encode()

xml = (ROOT / 'tools/downloader/AndroidManifest.xml').read_text()
game = {'id': GAME, 'title': release['title'], 'line': release['line'], 'version': release['version'], 'date': release['date'],
        'manifest': put(manifest), 'download': sum(p[1] for p in parts), 'size': sum(map(len, data)), 'needsApp': 1, 'notes': release['notes']}
art = ROOT / 'tools/downloader/art.webp'
if art.exists():
    game['art'] = put(art.read_bytes())
catalog = {'app': {'code': int(re.search(r'versionCode="(\d+)"', xml)[1]), 'url': f'https://github.com/{REPO}/raw/{BRANCH}/GameDownloader.apk'},
           'bases': [f'https://raw.githubusercontent.com/{REPO}/{BRANCH}/download/', f'https://github.com/{REPO}/raw/{BRANCH}/download/'], 'games': [game]}

if old:
    before = old['games'][0]
    if before['version'] == game['version'] and before['manifest'] != game['manifest']:
        sys.exit(f"the game changed, but release.json still says version {game['version']}")
    if before['manifest'] == game['manifest']:
        catalog['previous'] = old.get('previous')
    else:
        catalog['previous'] = before['manifest']
keep = {game['manifest'], game.get('art')} | {p[0] for p in parts}
if catalog.get('previous'):
    last = json.loads((STORE / catalog['previous']).read_bytes())
    keep |= {catalog['previous']} | {p[0] for p in last['parts']}
    have = {f[1] for f in last['files']}
    fetch = [p for p in parts if any(sha(data[i]) not in have for i in p[2])]
    print(f"update {last['version']} -> {release['version']}: {len(fetch)} parts, {sum(p[1] for p in fetch) / 1e6:.2f} MB")
for f in STORE.iterdir():
    if f.name not in keep:
        f.unlink()
(OUT / 'catalog.json').write_text(json.dumps(catalog, indent=1, ensure_ascii=False))
print(f"{release['title']} {release['version']}: {len(paths)} files, {len(parts)} parts, {game['download'] / 1e6:.1f} MB to download, largest part {max(p[1] for p in parts) / 1e6:.1f} MB")
