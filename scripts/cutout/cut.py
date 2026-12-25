"""节日祝福抠像（指令 168）：GitHub Actions 里跑，见 .github/workflows/greeting-cutout.yml。
从 /api/cron/cutout 取排队的照片 → rembg isnet-general-use 抠背景 → OpenCV 数人脸（haarcascade_frontalface_alt2：实测 default 会把领带、衣服认成第二张脸）→ 交回透明底 PNG 和脸的位置。
合格 = 有一张大脸（最大的脸宽 ≥ 图宽 12%）、没有第二张差不多大的脸（≥ 最大的 60%、不重叠 = 合影），且抠出来的人占画面 8%–80%；
不合格交 ok=0（网站按没照片处理）。小的误检（衣服花纹、背景）不算第二张脸。
照片只在内存 / 临时目录里，日志只打序号、耗时和判定，不打地址、不打图、不打姓名。一次最多处理 20 张。
"""
import base64, io, json, os, sys, time, urllib.request, urllib.error
import cv2, numpy as np
from PIL import Image

SITE = os.environ.get('SITE', 'https://sinoamericanrec.org').rstrip('/')
SECRET = os.environ['CUTOUT_SECRET']
MAX = 20

def call(method, path, body=None, ctype=None):
    req = urllib.request.Request(SITE + path, data=body, method=method, headers={'Authorization': 'Bearer ' + SECRET, 'User-Agent': 'sarec-greeting-cutout/1', **({'Content-Type': ctype} if ctype else {})})
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.loads(r.read().decode())

def main():
    from rembg import new_session, remove
    t = time.time(); sess = new_session('isnet-general-use'); print(f'model {time.time()-t:.1f}s')
    casc = cv2.CascadeClassifier(cv2.data.haarcascades + 'haarcascade_frontalface_alt2.xml')
    for i in range(1, MAX + 1):
        item = call('GET', '/api/cron/cutout?task=next')['item']
        if not item: break
        cid = item['id']; t = time.time()
        try:
            im = Image.open(io.BytesIO(base64.b64decode(item['image']))).convert('RGB'); w, h = im.size
            g = cv2.cvtColor(np.array(im), cv2.COLOR_RGB2GRAY)
            found = sorted([tuple(int(v) for v in f) for f in casc.detectMultiScale(g, 1.1, 6, minSize=(int(w * 0.08), int(w * 0.08)))], key=lambda f: -f[2])
            main = found[0] if found and found[0][2] >= w * 0.12 else None
            def apart(a, b): return a[0] + a[2] <= b[0] or b[0] + b[2] <= a[0] or a[1] + a[3] <= b[1] or b[1] + b[3] <= a[1]
            second = main and any(f[2] >= main[2] * 0.6 and apart(main, f) for f in found[1:])
            out = remove(im, session=sess)
            a = np.array(out)[:, :, 3]; cover = float((a > 128).mean())
            ok = bool(main) and not second and 0.08 <= cover <= 0.80
            if not ok:
                reason = 'no_face' if not main else 'multi_face' if second else 'coverage'
                call('POST', f'/api/cron/cutout?task=result&id={cid}&ok=0&reason={reason}')
                print(f'#{i} rejected {reason} {time.time()-t:.1f}s'); continue
            fx, fy, fw, fh = main
            # 裁到不透明的外框（省流量），长边压到 1200
            ys, xs = np.where(a > 24); x0, x1, y0, y1 = xs.min(), xs.max() + 1, ys.min(), ys.max() + 1
            out = out.crop((x0, y0, x1, y1)); fx -= x0; fy -= y0
            k = min(1.0, 1200 / max(out.size))
            if k < 1:
                out = out.resize((round(out.size[0] * k), round(out.size[1] * k)), Image.LANCZOS)
                fx, fy, fw, fh = [round(v * k) for v in (fx, fy, fw, fh)]
            buf = io.BytesIO(); out.save(buf, 'PNG', optimize=True)
            r = call('POST', f'/api/cron/cutout?task=result&id={cid}&ok=1&fx={max(0,fx)}&fy={max(0,fy)}&fw={fw}&fh={fh}', buf.getvalue(), 'image/png')
            print(f'#{i} {r.get("result")} {time.time()-t:.1f}s')
        except urllib.error.HTTPError as e:
            print(f'#{i} http {e.code}'); break
        except Exception as e:  # 这一张出错：记失败，接着下一张
            print(f'#{i} error {type(e).__name__}')
            try: call('POST', f'/api/cron/cutout?task=result&id={cid}&ok=0&reason=error')
            except Exception: break

if __name__ == '__main__':
    main()
