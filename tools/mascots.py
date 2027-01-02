# Turns the sprite sheets into animations the glasses can play by themselves: a Lottie file whose layers are
# small one-colour pictures, each up for its moment. Sixteen shades of green keep them small.
import json,base64,io,os,sys
from PIL import Image
import numpy as np
src,out=sys.argv[1],sys.argv[2]; S=160
man=json.load(open(f'{src}/manifest.json'))
ramp=[]
for i in range(16): ramp+= [0,round(i*255/15),0]
def small(cell):
    a=np.array(cell.convert('RGBA')).astype(float); v=a[...,:3].max(2)*a[...,3]/255
    q=np.clip(np.round(v/255*15),0,15).astype('uint8'); p=Image.fromarray(q,'P'); p.putpalette(ramp+[0]*(768-48)); b=io.BytesIO(); p.save(b,'PNG',optimize=True,bits=4); return b.getvalue()
tot={}
for c in man['characters']:
    for mood,s in c['states'].items():
        im=Image.open(f"{src}/{s['atlas']}"); n=s['frame_count']; fr=[small(im.crop(((i%8)*S,(i//8)*S,(i%8+1)*S,(i//8+1)*S))) for i in range(n)]
        name=f"m-{c['name'].lower()}-{mood}"; open(f'{out}/{name}.png','wb').write(fr[0 if mood in('idle','listening') else n//3])
        for kind,step in(('smooth',1),('light',2)):
            pick=fr[::step]; uniq={}; layers=[]; assets=[]; hold=2*step
            for k,b in enumerate(pick):
                if b not in uniq: uniq[b]=f'f{len(uniq)}'; assets.append({'id':uniq[b],'w':S,'h':S,'u':'','p':'data:image/png;base64,'+base64.b64encode(b).decode(),'e':1})
                if layers and layers[-1]['refId']==uniq[b] and layers[-1]['op']==k*hold: layers[-1]['op']=(k+1)*hold; continue
                layers.append({'ddd':0,'ind':len(layers)+1,'ty':2,'nm':f'{k}','refId':uniq[b],'sr':1,'ks':{'o':{'a':0,'k':100},'r':{'a':0,'k':0},'p':{'a':0,'k':[S/2,S/2,0]},'a':{'a':0,'k':[S/2,S/2,0]},'s':{'a':0,'k':[100,100,100]}},'ao':0,'ip':k*hold,'op':(k+1)*hold,'st':0,'bm':0})
            j=json.dumps({'v':'5.7.4','fr':25,'ip':0,'op':len(pick)*hold,'w':S,'h':S,'nm':name,'ddd':0,'assets':assets,'layers':layers},separators=(',',':'))
            open(f'{out}/{name}-{kind}.json','w').write(j); tot.setdefault(kind,[]).append((len(j)//1024,len(assets),name))
for k,v in tot.items(): print(k,'total',sum(x[0] for x in v),'KB','max',max(v),'min',min(v))
