# 指令 188-1：去牌子（指挥窗口样张 去牌子.py 的 numpy+PIL 版，参数一致）
import sys,re,os,numpy as np
from PIL import Image,ImageFilter
S=os.path.dirname(os.path.abspath(__file__))
src=open(S+'/../gp.ts',encoding='utf8').read()
P={m[0]:tuple(int(v) for v in m[1:5]) for m in re.findall(r"'([0-9a-f-]{36})': \{ cat: '\w+', x0: (\d+), x1: (\d+), y0: (\d+), y1: (\d+)",src)}
TPL=S+'/../s169/tpl'
def gblur(a,s):
  a=np.asarray(a,np.float32)
  if a.ndim==2:
    mx=max(a.max(),1e-6); im=Image.fromarray(np.clip(a/mx*255,0,255).astype(np.uint8),'L').filter(ImageFilter.GaussianBlur(s))
    return np.asarray(im,np.float32)/255*mx
  im=Image.fromarray(np.clip(a,0,255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(s)); return np.asarray(im,np.float32)
def run(tid,out,fx=0,cover=None):
  x0,x1,y0,y1=P[tid]
  im=np.asarray(Image.open(f'{TPL}/{tid}.jpg').convert('RGB'),np.float32)
  H,W=im.shape[:2]
  p=16;a,b=y0-p,y1+p;l,r=max(0,x0-p),min(W,x1+p);h=b-a
  up=im[max(0,a-h):a][::-1]; dn=im[b:min(H,b+h)][::-1]
  if len(up)<h: up=np.concatenate([up,np.repeat(up[-1:],h-len(up),0)])
  if len(dn)<h: dn=np.concatenate([np.repeat(gblur(dn,6)[:1],h-len(dn),0),dn])
  t=np.linspace(0,1,h)[:,None,None]; t=np.clip((t-.12)/.6,0,1); t=t*t*(3-2*t)
  f=up*(1-t)+dn*t
  if cover and cover.get('fill')=='inner':  # 指令 189-4：取这张图牌匾里面干净的红色纸纹（去掉金边）拉满补的地方
    ins=cover.get('inset',28); tex=im[y0+ins:y1-ins,x0+ins:x1-ins]
    tex=np.asarray(Image.fromarray(np.clip(tex,0,255).astype(np.uint8)).resize((r-l,h),Image.LANCZOS),np.float32)
    f=f.copy(); f[:,l:r]=tex
  m=np.zeros((H,W),np.float32); m[a+8:b-8,l+8:r-8]=1; m=np.clip(gblur(m,5)*1.25,0,1); m[:a]=0; m[b:]=0
  if fx:  # 左右两头加宽过渡（方块痕迹明显的图用）：牌匾外再往外 fx 像素慢慢淡出
    xs=np.arange(W,dtype=np.float32); ramp=np.clip(np.minimum(xs-(l-fx),(r+fx)-xs)/(2*fx),0,1)
    m2=np.zeros((H,W),np.float32); m2[a+8:b-8]=ramp; m2=np.clip(gblur(m2,5)*1.25,0,1); m2[:a]=0; m2[b:]=0; m=np.maximum(m*0,m2)
  full=im.copy(); full[a:b]=f
  o=im*(1-m[...,None])+full*m[...,None]
  bl=gblur(o,5); g=np.zeros((H,W),np.float32); g[a-10:b+10]=1; g=(gblur(g,18)*.75)[...,None]
  o=o*(1-g)+bl*g
  if cover:  # 指令 189-4：补的地方虚化加重 + 从下边缘往上压一层更实的同色渐变（盖住竖边、倒影）
    bs=cover.get('blur',14); bl2=gblur(o,bs); g2=np.zeros((H,W),np.float32); g2[a-30:]=1; g2=gblur(g2,24)[...,None]
    o=o*(1-g2)+bl2*g2
    y0c=cover.get('from',a-40); al=cover.get('alpha',.8); ys=np.arange(H,dtype=np.float32)
    t=np.clip((ys-y0c)/max(1,(b+20)-y0c),0,1); t=t*t*(3-2*t); t=(t*al)[:,None,None]
    o=o*(1-t)+np.array(cover['shade'],np.float32)*t
  Image.fromarray(np.clip(o+.5,0,255).astype(np.uint8)).save(out,quality=95)
if __name__=='__main__':
  for tid in sys.argv[1:]: run(tid,f'{S}/clean/{tid}.jpg'); print('ok',tid)
