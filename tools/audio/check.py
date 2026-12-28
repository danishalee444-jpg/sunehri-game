"""Listens back to a sample of generated lines with a speech recogniser and scores them against the script."""
import sys, glob, json, difflib, re
import numpy as np, sherpa_onnx as so, soundfile as sf
d = '/home/user/ext/asr/sherpa-onnx-whisper-small/'
lang, script, step = sys.argv[1], sys.argv[2], int(sys.argv[3])
r = so.OfflineRecognizer.from_whisper(encoder=glob.glob(d + 'small-encoder*.onnx')[0], decoder=glob.glob(d + 'small-decoder*.onnx')[0], tokens=d + 'small-tokens.txt', language=lang, num_threads=2)
n, lines = {}, []
for l in open(script):
    if l.strip() and l[0] != '#':
        c, t, _ = l.rstrip('\n').split('|'); n[c] = n.get(c, -1) + 1; lines.append((f'{c}_{n[c]}', t))
norm = lambda s: re.sub(r'[^\w\u0900-\u097f]', '', s.lower())
sc = []
for id, t in [l for l in lines if 'chant' not in l[0]][::step]:
    x, sr = sf.read(f'/home/user/ext/audio/voice/{id}.wav', dtype='float32'); s = r.create_stream()
    s.accept_waveform(sr, np.r_[np.zeros(sr // 2, np.float32), x, np.zeros(sr, np.float32)]); r.decode_stream(s)
    k = difflib.SequenceMatcher(None, norm(t), norm(s.result.text)).ratio(); sc.append(k); print(f'{k:.2f} {len(x)/sr:.1f}s {id} | {t} | {s.result.text}')
print('mean', np.mean(sc))
