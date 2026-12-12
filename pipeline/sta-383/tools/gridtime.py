import subprocess,sys,numpy as np
f='runs/'+sys.argv[1]+'.mp4'; W,H=270,600
raw=subprocess.run(['ffmpeg','-loglevel','error','-i',f,'-vf',f'fps=30,scale={W}:{H}','-f','rawvideo','-pix_fmt','rgb24','-'],capture_output=True).stdout
a=np.frombuffer(raw,np.uint8).reshape(-1,H,W,3).astype(int)
g=a[:,70:545]  # grid area
d=np.abs(np.diff(g,axis=0)).mean(axis=(1,2,3))
whole=np.abs(np.diff(a,axis=0)).mean(axis=(1,2,3))
start=next(i for i,x in enumerate(whole) if x>.8)
fin=g[-1]; far=np.abs(g-fin).mean(axis=(1,2,3))
full=next(i for i in range(len(far)) if (far[i:]<1.5).all())
print(f"{sys.argv[1]}: launch->full grid {(full-start)/30:.2f}s")
