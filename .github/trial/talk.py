# talk.py <loft> pack <folder> <file> | unpack <folder> <file>
import sys,struct,subprocess,time,shlex
loft,what,folder,file=sys.argv[1:5]; P=8<<20
p=subprocess.Popen([*shlex.split(loft),'archive',what,folder],stdin=subprocess.PIPE,stdout=subprocess.PIPE)
def tell(k,b=b''): p.stdin.write(bytes([k])+struct.pack('>I',len(b))+b); p.stdin.flush()
def hear():
    h=p.stdout.read(5); assert len(h)==5,'gone'; n=struct.unpack('>I',h[1:])[0]; return h[0],p.stdout.read(n)
t=time.time()
if what=='pack':
    with open(file,'wb') as f:
        while True:
            tell(0); k,b=hear()
            if k==1: f.write(b)
            else: break
else:
    k=0
    with open(file,'rb') as f:
        while b:=f.read(P):
            k,x=hear()
            if k!=0: b=x; break
            tell(1,b)
        else: tell(2); 
        while k==0: k,b=hear()
p.stdin.close(); p.wait(); print(what,'ended',k,b.decode(),round(time.time()-t,1),'s'); sys.exit(k!=2)
