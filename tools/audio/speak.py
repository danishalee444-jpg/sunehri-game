"""Generates every spoken line as a raw wav, each character category with its own set of voices."""
import json, os, subprocess, sys, zlib
import numpy as np
import sherpa_onnx as so
import soundfile as sf

HERE = os.path.dirname(os.path.abspath(__file__))
T = '/home/user/ext/tts/'
OUT = '/home/user/ext/audio/voice'
os.makedirs(OUT, exist_ok=True)

def kokoro(lang):
    k = T + 'kokoro-multi-lang-v1_0/'
    m = so.OfflineTtsKokoroModelConfig(model=k + 'model.onnx', voices=k + 'voices.bin', tokens=k + 'tokens.txt',
                                       data_dir=k + 'espeak-ng-data', dict_dir=k + 'dict', lang=lang,
                                       lexicon=k + 'lexicon-us-en.txt,' + k + 'lexicon-zh.txt')
    return so.OfflineTts(so.OfflineTtsConfig(model=so.OfflineTtsModelConfig(kokoro=m, num_threads=4)))

def piper(name):
    d = f'{T}vits-piper-{name}/'
    onnx = [f for f in os.listdir(d) if f.endswith('.onnx')][0]
    v = so.OfflineTtsVitsModelConfig(model=d + onnx, tokens=d + 'tokens.txt', data_dir=d + 'espeak-ng-data', noise_scale=0.8, noise_scale_w=0.9)
    return so.OfflineTts(so.OfflineTtsConfig(model=so.OfflineTtsModelConfig(vits=v, num_threads=4)))

# Kokoro speaker numbers; the first two are native Hindi men, the rest lend other timbres
KING = [33]
MEN = [34, 11, 16, 26, 14, 29, 24, 36, 13, 27, 17, 15, 12, 25]
WOMEN = [31, 32, 7, 2, 21, 5]
hi, isl = kokoro('hi'), kokoro('is')
bui, steinn = piper('is_IS-bui-medium'), piper('is_IS-steinn-medium')
meta = []

def read(name):
    for line in open(f'{HERE}/{name}'):
        if line.strip() and line[0] != '#':
            yield line.rstrip('\n').split('|')

def say(engine, text, sid, speed, name):
    a = engine.generate(text, sid=sid, speed=speed)
    x = np.array(a.samples, np.float32)
    sf.write(f'{OUT}/{name}.wav', x, a.sample_rate)
    return len(x) / a.sample_rate

count = {}
def number(cat):
    count[cat] = count.get(cat, -1) + 1
    return count[cat]


def court():
    """The lines of village and court: their own list, so that older recordings and their numbers stay put."""
    js = "import('./www/js/game/petitions.js').then(m => console.log(JSON.stringify(m.PETITIONS.map(p => [p.id, p.who, p.say, p.text]))))"
    wishes = json.loads(subprocess.check_output(['node', '--experimental-default-type=module', '-e', js], cwd=HERE + '/../..'))
    lines = [('p_' + i, say_, sub, who) for i, who, say_, sub in wishes]
    lines += [(cat, text, sub, None) for cat, text, sub in read('lines_court.txt')]
    out, turn = [], {}
    for cat, text, sub, who in lines:
        i = number(cat)
        female = who == 'woman' or cat.endswith('_f')
        pool = WOMEN if female else MEN
        if cat[0] == 'k':
            sid = KING[0]
        else:
            turn[female] = turn.get(female, -1) + 1
            sid = pool[turn[female] % len(pool)]
        speed = 0.93 if cat.startswith(('p_', 'c_bad', 'c_upset')) else 1.04 if cat.startswith(('c_thanks', 'c_built', 'c_dawn')) else 1.0
        say(hi, text, sid, speed, f'{cat}_{i}')
        out.append(dict(id=f'{cat}_{i}', cat=cat, sub=sub, sid=sid))
    json.dump(out, open(OUT + '/court.json', 'w'), ensure_ascii=False)
    print(len(out), 'court lines')

if sys.argv[1:] == ['court']:
    court()
    sys.exit()

men = 0
for cat, text, sub in read('lines_hi.txt'):
    i = number(cat)
    if cat == 'x_chant':
        for j, sid in enumerate(MEN + [33]):
            say(hi, text, sid, 0.95 + 0.05 * (j % 4), f'{cat}_{i}_{j}')
        continue
    fast = cat[2:] in ('charge', 'cry', 'kill', 'ally', 'spot', 'rout', 'king', 'raid', 'fallen', 'hurt', 'wall', 'volley', 'flank')
    if cat[0] == 'k': sid = 33
    elif cat == 'v_woman' or (cat == 'v_raid' and i % 2): sid = WOMEN[i % len(WOMEN)]
    else:
        sid = MEN[men % len(MEN)]; men += 1
    speed = 0.82 if 'last' in cat else 1.12 if fast else 1.0
    d = say(hi, text, sid, speed, f'{cat}_{i}')
    meta.append(dict(id=f'{cat}_{i}', cat=cat, sub=sub, sid=sid))

n = 0
for cat, text, sub in read('lines_is.txt'):
    i = number(cat)
    pool = [(bui, 0), (steinn, 0), (isl, 14), (isl, 26), (isl, 17), (isl, 11)]
    if cat == 'y_chant':
        for j, (e, sid) in enumerate(pool + [(isl, 24), (isl, 13), (isl, 16)]):
            say(e, text, sid, 1.0, f'{cat}_{i}_{j}')
        continue
    e, sid = (steinn, 0) if cat == 'j_boss' else pool[n % 4 if n % 3 else n % 2]
    n += 1
    say(e, text, sid, 0.85 if cat in ('n_last', 'j_boss') else 1.08, f'{cat}_{i}')
    meta.append(dict(id=f'{cat}_{i}', cat=cat, sub=sub, sid=sid))
json.dump(meta, open(OUT + '/meta.json', 'w'), ensure_ascii=False)
print(len(meta), 'lines')
