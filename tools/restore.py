"""Bring www/assets back from download/ in a fresh checkout: python -I tools/restore.py"""
import json
import zlib
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
STORE = ROOT / 'download/p'
game = json.loads((ROOT / 'download/catalog.json').read_text())['games'][0]
manifest = json.loads((STORE / game['manifest']).read_bytes())
count = 0
for blob, _, members in manifest['parts']:
    data, at = zlib.decompress((STORE / blob).read_bytes()), 0
    for i in members:
        path, _, size = manifest['files'][i]
        if path.startswith('assets/'):
            target = ROOT / 'www' / path
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(data[at:at + size])
            count += 1
        at += size
print(f"{count} files of version {game['version']} restored")
