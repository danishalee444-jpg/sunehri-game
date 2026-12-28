import os, sys, numpy as np, soundfile as sf, collections, re
R='/home/user/ext/audio/src/'; g=collections.defaultdict(list)
for d,_,fs in os.walk(R):
    for f in fs:
        if not f.endswith('.ogg'): continue
        x,sr=sf.read(os.path.join(d,f),dtype='float32',always_2d=True); m=x.mean(1)
        spec=np.abs(np.fft.rfft(m[:sr*4])); fr=np.fft.rfftfreq(len(m[:sr*4]),1/sr); c=(spec*fr).sum()/(spec.sum()+1e-9)
        k=re.sub(r'_?\d+[a-z]?\.ogg$','',os.path.join(d,f)[len(R):]).replace('.ogg','')
        g[k].append((len(m)/sr, float(np.abs(m).max()), float(np.sqrt((m**2).mean())), c, sr, x.shape[1]))
for k,v in sorted(g.items()):
    a=np.array(v); print(f"{k:58s} n={len(v):2d} dur {a[:,0].min():.2f}-{a[:,0].max():.2f} peak {a[:,1].mean():.2f} rms {a[:,2].mean():.3f} cent {a[:,3].mean():.0f} sr {int(a[0,4])} ch {int(a[0,5])}")
