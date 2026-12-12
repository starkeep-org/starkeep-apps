import os,re,sys,collections
b=os.environ['STA383_DIR']+'/runs/'+sys.argv[1]; P='app.starkeep.photos'
log=open(b+'.log',errors='replace').read(); tr=open(b+'.trace',errors='replace').read()
pids=re.findall(r'(\d+) +\d+ D Glide',log)+re.findall(r' (\d+) +\d+ I ReactNativeJS',log)
pid=collections.Counter(pids).most_common(1)[0][0] if pids else None
v=collections.defaultdict(list)
for m in re.finditer(r'C\|(\d+)\|Heap size \(KB\)\|(\d+)',tr): v[m[1]].append(int(m[2])/1024)
s=v.get(pid,[0])
live=max([b for a,b in zip(s,s[1:]) if b<a-.2],default=0)
oom=re.findall(r'Throwing OutOfMemoryError "Failed to allocate a (\d+) byte',log)
print(f"{sys.argv[1]} pid={pid} heap_peak={max(s):.0f} MB live_after_gc={live:.0f}MB end={s[-1]:.0f}MB fatal={len(re.findall('AndroidRuntime: FATAL',log))} oom={collections.Counter(oom).most_common(6)}")
print('  loads',dict(collections.Counter((a+'/'+b) for a,b in re.findall(r'Finished loading (\w+) from (\w+)',log))))
