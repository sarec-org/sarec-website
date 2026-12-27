# 指令 188：逐张出「去牌子底图」+ 落款参数（压暗色、浓度、字色、落款高度）
import sys,os,re,json,hashlib,colorsys,numpy as np
from PIL import Image
sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
import deplaque
S=os.path.dirname(os.path.abspath(__file__))
REPO=os.path.expanduser('~/code/sarec-crm-plaque')
src=open(S+'/../gp.ts',encoding='utf8').read()
NAME={m[0]:m[1] for m in re.findall(r"'([0-9a-f-]{36})': 'greet_\w+', // (\S+)",src)}
CENTER=re.findall(r"'([0-9a-f-]{36})'",src[src.index('export const CENTER_SUBJECT'):])
OVR=json.load(open(S+'/override.json')) if os.path.exists(S+'/override.json') else {}
def rl(c):  # 相对亮度
  c=np.asarray(c,np.float64)/255; c=np.where(c<=.03928,c/12.92,((c+.055)/1.055)**2.4); return c@[.2126,.7152,.0722]
GOLD=rl([247,220,148])
def shade_of(a):
  px=a[1300:].reshape(-1,3); L=px@[.299,.587,.114]; d=px[L<=np.quantile(L,.25)]
  m=d.mean(0); h,s,v=colorsys.rgb_to_hsv(*(m/255))
  if s<.3:  # 偏灰：按饱和度加权取色相
    hs=np.array([colorsys.rgb_to_hsv(*(p/255)) for p in d[::max(1,len(d)//4000)]]); w=hs[:,1]**2+1e-6
    ang=np.arctan2((np.sin(hs[:,0]*2*np.pi)*w).sum(),(np.cos(hs[:,0]*2*np.pi)*w).sum()); h=(ang/2/np.pi)%1
  s=min(1,max(s,.7)); v=min(.27,max(.11,v*.6))
  return [int(round(x*255)) for x in colorsys.hsv_to_rgb(h,s,v)]
def band(a,sh,a1,a2,y):
  # 落款那一条（y±45，x 90–990）压暗以后的亮度：取 90 分位（亮点、光斑也要看得清）
  ys=np.arange(1620)[:,None]; al=np.clip((ys-1300)/190,0,1)*a1+np.clip((ys-1490)/130,0,1)*(a2-a1); al=np.where(ys<1300,0,al)
  o=a*(1-al[...,None])+np.array(sh,np.float32)*al[...,None]
  b=o[y-45:y+45,90:990].reshape(-1,3); return float(np.quantile(rl(b),.9)), float(np.mean(rl(b)))
def one(tid):
  raw=open(f'{S}/../s169/tpl/{tid}.jpg','rb').read()
  out=f'{REPO}/lib/org/greetbase/{tid}.jpg'
  o=OVR.get(tid,{})
  cv=o.get('cover')
  if cv:
    a0=np.asarray(Image.open(f'{S}/../s169/tpl/{tid}.jpg').convert('RGB'),np.float32)
    cv=dict(cv,shade=o.get('shade') or shade_of(a0))
  deplaque.run(tid,f'{S}/clean/{tid}.jpg',cover=cv)
  Image.open(f'{S}/clean/{tid}.jpg').save(out,quality=90,optimize=True,progressive=True)
  a=np.asarray(Image.open(out).convert('RGB'),np.float32)
  sh=o.get('shade') or shade_of(a); y=o.get('y') or (1535 if tid in CENTER else 1497)
  ink='gold'
  for a1,a2 in ((.62,.72),(.72,.8),(.8,.86)):
    p90,mean=band(a,sh,a1,a2,y); cr=(GOLD+.05)/(p90+.05)
    if cr>=3: break
  else: ink='dark'
  if 'a' in o: a1,a2=o['a']
  if 'ink' in o: ink=o['ink']
  return dict(id=tid,name=NAME[tid],src=hashlib.sha1(raw).hexdigest()[:16],shade=sh,a=[a1,a2],ink=ink,y=y,cr=round(cr,2))
if __name__=='__main__':
  os.makedirs(REPO+'/lib/org/greetbase',exist_ok=True)
  res=[one(t) for t in sys.argv[1:]]
  for r in res: print(json.dumps(r,ensure_ascii=False))
  db=S+'/data.json'; cur=json.load(open(db)) if os.path.exists(db) else {}
  for r in res: cur[r['id']]=r
  json.dump(cur,open(db,'w'),ensure_ascii=False,indent=0)
