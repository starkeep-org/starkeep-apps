"""Made-up detailed photos: coloured multi-octave noise with random shapes, at phone sizes."""
import sys, os, random, subprocess
import numpy as np
from PIL import Image, ImageDraw
Image.MAX_IMAGE_PIXELS=None
out=sys.argv[1]; n12=int(sys.argv[2]); n50=int(sys.argv[3])
def make(i,w,h):
    rng=np.random.default_rng(i)
    acc=np.zeros((h,w,3),np.float32)
    for o,amp in ((4,90),(16,55),(64,35),(256,22),(1024,12)):
        g=rng.random((max(2,h*o//max(w,h)+1),o+1,3),dtype=np.float32)
        layer=np.stack([np.asarray(Image.fromarray(g[...,c]).resize((w,h),Image.BICUBIC)) for c in range(3)],-1)
        acc+=layer*amp
    acc+=rng.normal(0,5,(h,w,1)).astype(np.float32)
    im=Image.fromarray(np.clip(acc*1.1,0,255).astype(np.uint8))
    d=ImageDraw.Draw(im); r=random.Random(i)
    for _ in range(60):
        x,y=r.randrange(w),r.randrange(h); s=r.randrange(w//60,w//8)
        d.ellipse((x,y,x+s,y+s*r.uniform(.4,1.6)),fill=tuple(r.randrange(256) for _ in range(3)))
    return im
sizes=[(4032,3024)]*n12+[(8160,6120)]*n50
for i,(w,h) in enumerate(sizes):
    if i%3==2: w,h=h,w
    make(1000+i,w,h).save(f"{out}/{'DET12' if i<n12 else 'DET50'}_{i:03d}.jpg",quality=88)
