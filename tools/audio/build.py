"""Turns recordings and generated speech into the game's sound packs.
Output: www/assets/audio/{sfx,voice,music}.bin = [u32 header length][json][mp3 bytes...]"""
import json, os, re, struct, subprocess, sys, tempfile, glob
from concurrent.futures import ThreadPoolExecutor
import numpy as np
import soundfile as sf
from scipy.signal import butter, sosfilt, fftconvolve, resample_poly

SRC, VOICE = '/home/user/ext/audio/src/', '/home/user/ext/audio/voice/'
OUT = '/home/user/iron-crown/www/assets/audio/'
SR = 32000
rng = np.random.default_rng(7)

# ------------------------------------------------------------------ helpers
def load(path, sr=SR, mono=True):
    x, s = sf.read(path, dtype='float32', always_2d=True)
    x = x.mean(1) if mono else x
    if s != sr:
        g = np.gcd(s, sr); x = resample_poly(x, sr // g, s // g, axis=0)
    return x.astype(np.float32)
def rec(pattern): return sorted(glob.glob(SRC + pattern))
def filt(x, kind, f, order=2): return sosfilt(butter(order, f, kind, fs=SR, output='sos'), x, axis=0).astype(np.float32)
def peak(x, p=0.9): return x * (p / (np.abs(x).max() + 1e-9))
def loud(x, r=0.16, p=0.95):
    """Match loudness of the busiest quarter second, then keep under the ceiling softly."""
    w = min(len(x), SR // 4); e = np.sqrt(np.convolve(x ** 2, np.ones(w) / w, 'valid').max() + 1e-12)
    return np.tanh(x * (r / e) / p) * p
def trim(x, th=0.012, pad=0.02):
    i = np.flatnonzero(np.abs(x) > th * np.abs(x).max() * 3)
    return x if not len(i) else x[max(0, i[0] - int(pad * SR)):i[-1] + int(0.05 * SR)]
def fade(x, a=0.003, b=0.03):
    x = x.copy(); na, nb = int(a * SR), min(int(b * SR), len(x))
    ra, rb = np.linspace(0, 1, na), np.linspace(1, 0, nb)
    if x.ndim > 1: ra, rb = ra[:, None], rb[:, None]
    x[:na] *= ra; x[-nb:] *= rb
    return x
def rate(x, r):
    """Play faster (r > 1): higher and shorter, like a different throat."""
    n = int(len(x) / r)
    return np.interp(np.arange(n) * r, np.arange(len(x)), x).astype(np.float32)
def add(buf, x, at, g=1.0):
    i = int(at * SR); n = min(len(x), len(buf) - i)
    if n > 0: buf[i:i + n] += x[:n] * g
def room(tail=1.1, early=9, wet=0.2):
    n = int(tail * SR); t = np.arange(n) / SR
    ir = rng.standard_normal(n) * np.exp(-t * 6.5 / tail) * 0.05
    ir = filt(ir, 'low', 3200)
    for _ in range(early): ir[int(rng.uniform(0.02, 0.16) * SR)] += rng.uniform(0.2, 0.5) * rng.choice([-1, 1])
    ir *= wet; ir[0] = 1
    return ir.astype(np.float32)
FIELD, HALL = room(), room(2.2, 14, 0.4)
def verb(x, ir): return fftconvolve(np.r_[x, np.zeros(int(len(ir) * 0.7), np.float32)], ir)[:len(x) + int(len(ir) * 0.7)].astype(np.float32)
def noise(n): return rng.standard_normal(n).astype(np.float32)
def split(path, gap=0.12, th=0.18, length=0.22):
    """Cut a walking loop into single steps."""
    x = load(path); e = np.convolve(np.abs(x), np.ones(200) / 200, 'same'); e /= e.max()
    out, i = [], 0
    while i < len(e):
        if e[i] > th:
            a = max(0, i - 200); out.append(fade(x[a:a + int(length * SR)], 0.002, 0.06)); i += int(gap * SR) + int(length * SR * 0.6)
        i += 1
    return [o for o in out if len(o) > SR * 0.1]

# ------------------------------------------------------------------ made sounds
def whoosh(dur, lo, hi, body=0.5):
    n = int(dur * SR); t = np.linspace(0, 1, n); env = np.exp(-((t - 0.55) / 0.16) ** 2)
    x = np.zeros(n, np.float32); nz = noise(n)
    for k in range(7):
        c = lo + (hi - lo) * np.exp(-((np.linspace(0, 1, 7)[k] - 0.55) / 0.2) ** 2)
        seg = filt(nz, 'band', [c * 0.75, min(c * 1.35, SR * 0.48)]); w = np.exp(-((t - k / 6) / 0.11) ** 2); x += seg * w
    hum = filt(noise(n), 'low', 240) * body
    return fade(peak((x + hum) * env, 0.8), 0.01, 0.05)
def squelch(dur=0.35, wet=1.0):
    """Wet tearing: short resonant bubbles over a sliding low noise."""
    n = int(dur * SR); x = np.zeros(n, np.float32)
    for _ in range(int(26 * wet)):
        f = rng.uniform(260, 1900); L = int(rng.uniform(0.008, 0.035) * SR); t = np.arange(L) / SR
        b = np.sin(2 * np.pi * (f + rng.uniform(-9000, 14000) * t) * t) * np.exp(-t * rng.uniform(90, 260))
        add(x, b.astype(np.float32), rng.beta(1.3, 2.6) * dur * 0.85, rng.uniform(0.15, 0.6))
    slide = filt(noise(n), 'band', [180, 1400]) * np.exp(-np.arange(n) / SR * 13) * (0.6 + 0.4 * filt(noise(n), 'low', 45) * 12)
    return peak(np.tanh(x * 1.4 + slide * 0.8), 0.85)
def crunch(dur=0.16, k=22):
    n = int(dur * SR); x = np.zeros(n, np.float32)
    for _ in range(k):
        L = int(0.012 * SR); t = np.arange(L) / SR
        c = np.sin(2 * np.pi * rng.uniform(700, 3600) * t) * np.exp(-t * 500) + noise(L) * np.exp(-t * 900) * 0.7
        add(x, c.astype(np.float32), rng.beta(1, 2) * dur * 0.8, rng.uniform(0.3, 1))
    return peak(x, 0.8)
def thump(f=75, dur=0.22):
    t = np.arange(int(dur * SR)) / SR
    return (np.sin(2 * np.pi * (f * t + 14 * np.exp(-t * 30) * t * 6)) * np.exp(-t * 17)).astype(np.float32)
def horn(f0, dur, players=4, growl=0.0):
    """Blown animal horn: several players, lip attack, brightening harmonics, breath, distance."""
    n = int((dur + 0.5) * SR); mix = np.zeros(n, np.float32)
    for p in range(players):
        t = np.arange(n) / SR; d = p * rng.uniform(0.01, 0.06)
        env = np.clip((t - d) / 0.16, 0, 1) ** 1.5 * np.clip((dur + 0.2 - t) / 0.3, 0, 1) ** 1.4
        drift = np.cumsum(filt(noise(n), 'low', 3)) / SR * 6
        f = f0 * (1 + rng.normal(0, 0.004)) * (1 - 0.055 * np.exp(-(t - d).clip(0) * 9)) * (1 + 0.004 * np.sin(2 * np.pi * 5.2 * t + p))
        ph = 2 * np.pi * np.cumsum(f) / SR + drift
        x = np.zeros(n)
        for h in range(1, 15):
            bright = env ** (0.6 + h * 0.22)
            form = np.exp(-((h * f0 - 520) / 420) ** 2) + 0.55 * np.exp(-((h * f0 - 1250) / 380) ** 2) + 0.12
            x += np.sin(ph * h + p * h) * bright * form / h ** 0.55
        if growl: x *= 1 + growl * np.sin(2 * np.pi * 31 * t + p)
        x += filt(noise(n), 'band', [500, 2600]) * env * 0.05
        mix += (np.tanh(x * 0.8) * env).astype(np.float32)
    return peak(verb(mix, HALL), 0.9)
def drum(f=62):
    t = np.arange(int(1.1 * SR)) / SR
    x = np.sin(2 * np.pi * (f * t + 2.2 * (1 - np.exp(-t * 26)))) * np.exp(-t * 5.5) + 0.35 * np.sin(2 * np.pi * f * 1.59 * t) * np.exp(-t * 9)
    x = x + filt(noise(len(t)), 'low', 1400) * np.exp(-t * 55) * 0.9
    return peak(verb(np.tanh(x * 1.5).astype(np.float32), HALL), 0.9)

# ------------------------------------------------------------------ voices
def shout(x, pitch=1.0, drive=2.2, growl=0.0, reverb=True, breath=0.0):
    x = trim(rate(x, pitch)); n = len(x)
    e = np.sqrt(np.convolve(x ** 2, np.ones(800) / 800, 'same')) + 0.02 * np.abs(x).max()
    x = x / e ** 0.55                                          # even out: a shout stays loud
    x = filt(x, 'high', 140)
    x = x + 1.5 * filt(x, 'band', [1400, 3400]) + 0.5 * filt(x, 'high', 3600)   # effort sits in the presence band
    if growl:
        t = np.arange(n) / SR
        rough = np.sign(np.sin(2 * np.pi * (58 * t + 3 * np.sin(2 * np.pi * 3.1 * t)))) * 0.5 + filt(noise(n), 'low', 120) * 5
        x = x * (1 + growl * np.clip(rough, -1, 1)) + filt(noise(n), 'band', [700, 2800]) * np.abs(x) * growl * 1.2
    if breath: x = x * (1 - breath * 0.4) + filt(noise(n), 'high', 1800) * np.abs(x) * breath * 1.6
    x = np.tanh(peak(x, 1) * drive)
    return loud(fade(verb(x.astype(np.float32), FIELD) if reverb else x, 0.005, 0.12), 0.24)

def crowd(clips, dur, count, near=0.3, swell=False, loop=True):
    """A mass of men: many throats at different distances and places."""
    n = int(dur * SR); buf = np.zeros((n, 2), np.float32)
    for _ in range(count):
        c = clips[rng.integers(len(clips))]; r = rng.uniform(0.84, 1.16); x = rate(c, r)
        far = rng.uniform(0, 1) ** 0.6; g = near + (1 - far) * 0.7
        if far > 0.35: x = filt(x, 'low', 5200 - 3600 * far)
        at = int(rng.beta(1.6, 2.2) * (n - 1)) if swell else int(rng.uniform(0, n))
        pan = rng.uniform(0.1, 0.9)
        idx = (at + np.arange(len(x))) % n if loop else at + np.arange(len(x))
        ok = idx < n
        np.add.at(buf, (idx[ok], 0), x[ok] * g * np.cos(pan * np.pi / 2)); np.add.at(buf, (idx[ok], 1), x[ok] * g * np.sin(pan * np.pi / 2))
    return buf
def wet(buf, ir):
    n = len(buf); out = np.stack([fftconvolve(np.r_[buf[:, i], buf[:, i]], ir)[n:2 * n] for i in (0, 1)], 1)   # wraps, so loops stay seamless
    return out.astype(np.float32)
def master(b, r=0.2):
    e = np.sqrt((b ** 2).mean()); return np.tanh(b * r / e / 0.9) * 0.9

# ------------------------------------------------------------------ packing
def mp3(x, kbps, sr=SR):
    with tempfile.TemporaryDirectory() as d:
        sf.write(d + '/a.wav', x, sr, subtype='PCM_16')
        subprocess.run(['ffmpeg', '-v', 'error', '-i', d + '/a.wav', '-map_metadata', '-1', '-id3v2_version', '0', '-write_id3v1', '0', '-c:a', 'libmp3lame', '-b:a', f'{kbps}k', d + '/a.mp3'], check=True)
        return open(d + '/a.mp3', 'rb').read()
def pack(name, header, clips, kbps, sr=SR):
    with ThreadPoolExecutor(8) as ex: data = list(ex.map(lambda c: mp3(c, kbps, sr), clips))
    off, spans = 0, []
    for d in data: spans.append([off, len(d)]); off += len(d)
    header['spans'] = spans; h = json.dumps(header, ensure_ascii=False, separators=(',', ':')).encode(); h += b' ' * (-len(h) % 4)
    os.makedirs(OUT, exist_ok=True); open(OUT + name, 'wb').write(struct.pack('<I', len(h)) + h + b''.join(data))
    print(name, len(clips), 'clips', round((off + len(h)) / 1e6, 2), 'MB', round(sum(len(c) for c in clips) / sr, 1), 's')

def groups_pack(name, groups, kbps):
    clips, idx = [], {}
    for g, xs in groups.items():
        idx[g] = [len(clips) + i for i in range(len(xs))]; clips += [np.asarray(x, np.float32) for x in xs]
    pack(name, dict(groups=idx), clips, kbps)

def screams():
    """62 recorded men, cleaned, plus the same men pitched as other throats."""
    out = []
    for i, p in enumerate(rec('actor/human/death/male_death*.ogg') + rec('actor/human/death/death*.ogg')):
        x = trim(load(p)); d = len(x) / SR
        if d > 2.6: x = fade(x[:int(2.6 * SR)], 0.003, 0.4)
        x = filt(x, 'high', 90); x = np.tanh(peak(x, 1) * 1.8)
        out.append(loud(verb(x.astype(np.float32), FIELD), 0.23))
    return out

def sfx():
    S = screams(); G = {}
    order = np.argsort([len(s) for s in S]); short = [S[i] for i in order[:34]]; long = [S[i] for i in order[30:]]
    G['pain'], G['scream'] = short, long
    G['wscream'] = [loud(trim(load(p)), 0.2) for p in rec('actor/human/death/female_death*.ogg')][:8]
    G['clash'] = [loud(trim(load(p)), 0.17) for p in rec('attack/impact/shield_metal*.ogg')[::2] + rec('attack/weapon/swordhit*.ogg')[::2]]
    G['blade'] = [loud(trim(load(p)), 0.15) for p in rec('attack/weapon/sword_attack*.ogg')[:10]]
    G['thrust'] = [loud(trim(load(p)), 0.15) for p in rec('attack/weapon/spear_attack*.ogg')[:8]]
    G['wood'] = [loud(trim(load(p)) , 0.2) for p in rec('attack/impact/shield_wood*.ogg')]
    G['swing'] = [whoosh(rng.uniform(0.24, 0.34), rng.uniform(380, 600), rng.uniform(1700, 3300)) for _ in range(8)]
    G['heavy'] = [whoosh(rng.uniform(0.4, 0.5), 220, rng.uniform(900, 1500), 1.0) for _ in range(5)]
    flesh = [load(p) for p in rec('attack/impact/flesh*.ogg')]
    cut, gore = [], []
    for i in range(14):
        b = np.zeros(int(0.55 * SR), np.float32)
        add(b, loud(rate(trim(flesh[i % len(flesh)]), rng.uniform(0.75, 1.1)), 0.2), 0); add(b, squelch(rng.uniform(0.2, 0.34)), 0.01, 0.42); add(b, thump(rng.uniform(80, 115)), 0, 0.5)
        cut.append(loud(fade(b), 0.22))
    for i in range(12):
        b = np.zeros(int(1.15 * SR), np.float32)
        add(b, loud(rate(trim(flesh[(i * 2 + 1) % len(flesh)]), rng.uniform(0.6, 0.85)), 0.24), 0); add(b, crunch(rng.uniform(0.12, 0.24), 30), 0.015, 0.75)
        add(b, squelch(0.5, 1.7), 0.03, 0.7); add(b, thump(rng.uniform(55, 80), 0.3), 0, 0.85)
        for _ in range(5): add(b, squelch(0.09, 0.4), rng.uniform(0.3, 0.95), rng.uniform(0.08, 0.25))     # drips
        gore.append(loud(fade(b, 0.002, 0.15), 0.26))
    G['cut'], G['gore'] = cut, gore
    G['fall'] = [loud(fade(np.tanh(thump(rng.uniform(48, 66), 0.35) + np.r_[filt(noise(int(0.35 * SR)), 'low', 900) * np.exp(-np.arange(int(0.35 * SR)) / SR * 22) * 0.7])), 0.2) for _ in range(5)]
    G['bow'] = [loud(trim(load(p))[:int(0.8 * SR)], 0.14) for p in rec('attack/weapon/bow_attack*.ogg')[:8]]
    G['arrowfly'] = [loud(trim(load(p)), 0.12) for p in rec('attack/weapon/arrowfly*.ogg')[:6]]
    G['arrowhit'] = [loud(trim(load(p)), 0.18) for p in rec('attack/impact/arrow_wood*.ogg')[:7]]
    G['arrowdirt'] = [loud(trim(load(p)), 0.14) for p in rec('attack/impact/arrow_dirt*.ogg')[:6]]
    G['neigh'] = [loud(trim(load(p)), 0.2) for p in rec('actor/fauna/animal/horse_[ais]*.ogg')]
    G['horsedeath'] = [loud(trim(load(p)), 0.22) for p in rec('actor/fauna/death/death_horse*.ogg') + rec('actor/fauna/animal/horse_death*.ogg')]
    hoof = [h for p in rec('actor/mounted/movement/mstep*.ogg') for h in split(p, 0.1, 0.2, 0.16)]
    G['hoof'] = [loud(np.tanh(h * 2 + thump(90, 0.16)[:len(h)] * np.abs(h).max() * 0.6), 0.17) for h in hoof[:16]]
    G['step'] = [loud(s, 0.1) for p in rec('actor/human/movement/Footsteps/Footstep_G*ing.ogg') for s in split(p)[:4]]
    G['sheep'] = [loud(trim(load(p)), 0.12) for p in rec('actor/fauna/animal/sheep*.ogg')]
    G['horn'] = [horn(98, 2.4, 5), horn(110, 2.0, 4), horn(87, 2.9, 5)]
    G['nhorn'] = [horn(73, 3.0, 4, 0.35), horn(65, 3.4, 5, 0.4)]
    G['drum'] = [drum(62), drum(54), drum(70)]
    G['whistle'] = [fade(np.sin(2 * np.pi * np.cumsum(np.r_[np.linspace(1100, 2100, int(0.22 * SR)), np.linspace(2100, 1250, int(0.34 * SR))]) / SR).astype(np.float32) * 0.4, 0.02, 0.08)]
    t = np.arange(int(0.5 * SR)) / SR
    G['coin'] = [loud(sum(np.sin(2 * np.pi * f * k * t) * np.exp(-t * (14 + 5 * i)) for i, f in enumerate((2093, 3322, 4710, 6270))).astype(np.float32) + np.r_[np.zeros(2600), np.sin(2 * np.pi * 2637 * t[2600:]) * np.exp(-t[2600:] * 14)].astype(np.float32), 0.1) for k in (1, 1.07, 0.95)]
    G['splat'] = [loud(squelch(rng.uniform(0.3, 0.45), 1.3), 0.13) for _ in range(6)]
    G['snap'] = [loud(crunch(0.2, 34), 0.18) for _ in range(4)]
    G['smith'] = [loud(load(rec('interface/complete/building/complete_forge.ogg')[0]), 0.1)]
    G['gate'] = [loud(load(rec('interface/complete/building/complete_gate.ogg')[0]), 0.16)]
    groups_pack('sfx.bin', G, 64)

def beds():
    """Stereo loops: battle, crowd shouts, weather and places."""
    S = screams(); short = sorted(S, key=len)[:40]
    chant = lambda k, j='*': [shout(load(p), rng.uniform(0.9, 1.1), 2.6, 0.15) for p in sorted(glob.glob(f'{VOICE}{k}_{j}.wav'))]
    hamla, jai, maro, aage = (chant(f'x_chant_{i}') for i in range(4))
    odin, drep, afram = (chant(f'y_chant_{i}') for i in range(3))
    old = [shout(load(p), rng.uniform(0.85, 1.0), 2.6, 0.3) for p in rec('voice/*/civ/civ_male_*.ogg')]
    clash = [loud(trim(load(p)), 0.12) for p in rec('attack/impact/shield_metal*.ogg') + rec('attack/weapon/swordhit*.ogg') + rec('attack/impact/shield_wood*.ogg') + rec('attack/weapon/sword_attack*.ogg')]
    G = {}
    for i in range(2):
        b = crowd(old + maro + hamla + drep + afram + odin + short * 2, 16, 190, 0.16) + crowd(clash, 16, 210, 0.1) * 0.8
        rum = np.stack([filt(noise(16 * SR), 'low', 160) for _ in (0, 1)], 1) * 0.5
        G[f'battle{i}'] = [master(wet(b + rum, HALL), 0.17)]
    def roar(sets, yells, count, dur=4.2):
        b = crowd(yells, dur, count, 0.25, swell=True, loop=False)
        for s in sets:
            for c in s:
                at = 0.15 + rng.uniform(0, 0.14); p = rng.uniform(0.15, 0.85); x = c[:int((dur - at) * SR)]; i = int(at * SR)
                b[i:i + len(x), 0] += x * np.cos(p * 1.57) * 0.9; b[i:i + len(x), 1] += x * np.sin(p * 1.57) * 0.9
        o = np.stack([verb(b[:, k], HALL)[:int((dur + 0.9) * SR)] for k in (0, 1)], 1)
        return fade(master(o, 0.2), 0.02, 0.8)
    ow = [c for c in old]
    G['charge0'] = [roar([hamla, hamla], hamla + maro + aage, 70), roar([maro, aage], maro + hamla + aage, 70)]
    G['charge1'] = [roar([odin, odin], odin + afram + ow, 60), roar([drep, afram], drep + afram + odin + ow, 60)]
    G['cheer'] = [roar([jai, jai], jai + maro, 60, 4.5), roar([jai], jai + hamla, 80, 4.5)]
    def loopify(x, dur, xf=1.5):
        n, m = int(dur * SR), int(xf * SR); y = x[:n].copy(); r = np.linspace(0, 1, m)[:, None]
        y[:m] = y[:m] * r + x[n:n + m] * (1 - r); return y
    st = lambda p, g=0: load(rec(p)[g], mono=False)
    two = lambda x: x if x.shape[1] == 2 else np.repeat(x, 2, 1)
    G['birds'] = [master(loopify(two(st('ambient/dayscape/day_temperate_1*.ogg')), 21), 0.05)]
    G['wind'] = [master(loopify(two(st('ambient/weather/wind_*.ogg') if rec('ambient/weather/wind_*.ogg') else st('ambient/weather/wind*.ogg'))[20 * SR:], 20), 0.07)]
    G['rain'] = [master(loopify(two(st('ambient/weather/rain*.ogg'))[8 * SR:], 14), 0.1)]
    G['thunder'] = [fade(master(two(st('ambient/weather/thunder*.ogg', g))[:9 * SR], 0.11), 0.01, 1.5) for g in (0, 1)]
    G['river'] = [master(loopify(two(st('ambient/water/river_med*.ogg')), 12), 0.08)]
    G['fire'] = [master(loopify(two(st('attack/fire/c*.ogg')), 3.4, 1.2), 0.07)]
    G['village'] = [master(loopify(two(st('ambient/building/amb_farm*.ogg')), 8.2), 0.06)]
    groups_pack('beds.bin', G, 80)

def court(): voice('court.json', 'court.bin')

def voice(source='meta.json', name='voice.bin'):
    meta = json.load(open(VOICE + source)); clips, lines = [], []
    throat = {}
    for m in meta:
        x = load(f'{VOICE}{m["id"]}.wav'); cat, sid = m['cat'], m['sid']; i = int(m['id'].rsplit('_', 1)[1])
        calm = cat in ('s_march', 'v_man', 'v_woman'); last = cat.endswith('last')
        if cat[0] == 'k': p, d, g = 0.93, 2.0, 0.1                                  # the king: one deep steady voice
        elif cat[0] == 'j': p, d, g = 0.80, 2.6, 0.45                               # the jarl: huge and hoarse
        elif cat[0] == 'n': p, d, g = (0.92, 0.86, 0.97, 0.89, 1.02, 0.83)[i % 6], 2.6, 0.32 + 0.06 * (i % 3)
        elif cat[0] == 's': p, d, g = (1.0, 0.92, 1.07, 0.96, 1.12, 0.88, 1.03)[(i * 3 + sid) % 7], 2.4, 0.12
        else: p, d, g = (1.0, 0.94, 1.05)[i % 3], 1.6, 0
        if cat[0] in 'cp': p, d, g, calm = (1.0, 0.95, 1.05, 0.98)[i % 4], 1.3, 0, True      # townsfolk speak, they do not roar
        if calm: y = shout(x, p, 1.1, 0, True); y *= 0.75
        elif last: y = shout(x, p * 0.96, 1.4, 0.15, True, 0.6); y *= 0.9
        else: y = shout(x, p * 1.04, d, g)
        clips.append(y); lines.append([cat, m['sub'], round(len(y) / SR, 2)])
    pack(name, dict(lines=lines), clips, 48)

def music():
    want = dict(peace=['Highland_Mist', 'Northern_Frontier', 'Mountain_Idyll'], tension=['Harsh_Lands_Rugged_People', 'Midwinter'],
                battle=['Taiko_1', 'Taiko_2', 'Celtic_Pride'], boss=['Peaks_of_Atlas'], victory=['You_are_Victorious!'], defeat=['Dried_Tears'])
    clips, idx = [], {}
    for mood, names in want.items():
        idx[mood] = []
        for nm in names:
            x = load(f'{SRC}music/{nm}.ogg', 44100, False); L = {'victory': 24, 'defeat': 22}.get(mood, 62) * 44100
            hop = 44100; e = np.array([np.sqrt((x[i:i + L] ** 2).mean()) for i in range(0, max(1, len(x) - L), hop)]) if len(x) > L else np.zeros(1)
            i = 0 if mood in ('peace', 'victory', 'defeat') else int(e.argmax()) * hop
            y = x[i:i + L].copy(); n = int(1.2 * 44100); y[:n // 4] *= np.linspace(0, 1, n // 4)[:, None]; y[-2 * n:] *= np.linspace(1, 0, 2 * n)[:, None]
            y *= {'battle': 0.17, 'boss': 0.17}.get(mood, 0.13) / (np.sqrt((y ** 2).mean()) + 1e-9)
            idx[mood].append(len(clips)); clips.append(np.tanh(y))
    pack('music.bin', dict(groups=idx), clips, 80, 44100)

if __name__ == '__main__':
    for step in sys.argv[1:] or ('sfx', 'beds', 'voice', 'music'): globals()[step]()
