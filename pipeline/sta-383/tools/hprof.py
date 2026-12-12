import sys,struct,mmap,collections
f=open(sys.argv[1],'rb'); m=mmap.mmap(f.fileno(),0,access=mmap.ACCESS_READ)
p=m.find(b'\0')+1; ids=struct.unpack('>I',m[p:p+4])[0]; p+=12
fmt={4:'>I',8:'>Q'}[ids]
rid=lambda q: struct.unpack_from(fmt,m,q)[0]
SZ={2:ids,4:1,5:2,6:4,7:8,8:1,9:2,10:4,11:8}
strs={};cname={};fields={};sup={};prim=[];owners=collections.defaultdict(list);bytype=collections.Counter();insts=[];roots={}
def heap(p,e):
    while p<e:
        t=m[p];p+=1
        if t in(0xff,0x05,0x89,0x8a,0x8b,0x8d):p+=ids
        elif t==0x01:p+=2*ids
        elif t in(0x02,0x03,0x08,0x8e):
            o=rid(p); roots[o]=(t,struct.unpack_from('>I',m,p+ids)[0]); p+=ids+8
        elif t in(0x04,0x06):p+=ids+4
        elif t==0xfe:p+=4+ids
        elif t==0xc3:p+=ids+4+4+1
        elif t==0x20:
            c=rid(p);p+=ids+4;s=rid(p);p+=ids*6+4;sup[c]=s
            n=struct.unpack_from('>H',m,p)[0];p+=2
            for _ in range(n):p+=2;ty=m[p];p+=1+SZ[ty]
            n=struct.unpack_from('>H',m,p)[0];p+=2
            for _ in range(n):
                p+=ids;ty=m[p];p+=1
                if ty==2:owners[rid(p)].append(('static',c,None))
                p+=SZ[ty]
            n=struct.unpack_from('>H',m,p)[0];p+=2;fl=[]
            for _ in range(n):fl.append((rid(p),m[p+ids]));p+=ids+1
            fields[c]=fl
        elif t==0x21:
            o=rid(p);c=rid(p+ids+4);n=struct.unpack_from('>I',m,p+2*ids+4)[0];q=p+2*ids+8;insts.append((o,c,q));p=q+n
        elif t==0x22:
            n=struct.unpack_from('>I',m,p+ids+4)[0];p+=2*ids+8+n*ids
        elif t in(0x23,0xc3-0):
            o=rid(p);n=struct.unpack_from('>I',m,p+ids+4)[0];ty=m[p+ids+8];b=n*SZ[ty];p+=ids+9
            if t==0x23:p+=b
            bytype[ty]+=b
            if b>1<<20:prim.append((b,o,ty))
        else:raise SystemExit(f'tag {t:#x} at {p}')
while p<len(m):
    t=m[p];n=struct.unpack_from('>I',m,p+5)[0];q=p+9
    if t==1:strs[rid(q)]=m[q+ids:q+n].decode('utf8','replace')
    elif t==2:cname[rid(q+4)]=strs.get(rid(q+8+ids))
    elif t in(0x0c,0x1c):heap(q,q+n)
    p=q+n
big={o for _,o,_ in prim}
def scan(targets):
    out=collections.defaultdict(list)
    cache={}
    for o,c,q in insts:
        if c not in cache:
            l=[];k=c
            while k:l+=[(x,ty,k) for x,ty in fields.get(k,[])];k=sup.get(k,0)
            off=0;r=[]
            for x,ty,k2 in l:
                if ty==2:r.append((off,x))
                off+=SZ[ty]
            cache[c]=r
        for off,x in cache[c]:
            v=rid(q+off)
            if v in targets:out[v].append((o,cname.get(c),strs.get(x)))
    return out
own=scan(big); lvl2=scan({o for l in own.values() for o,_,_ in l})
print('primitive bytes by type (MB):',{k:round(v/2**20,1) for k,v in bytype.items()})
for b,o,ty in sorted(prim,reverse=True):
    print(f"{b/2**20:8.1f} MB type{ty} root={roots.get(o)} held by",[(n,f,[(n2,f2) for _,n2,f2 in lvl2.get(oo,[])][:3]) for oo,n,f in own.get(o,[])][:3])
