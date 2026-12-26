/**
 * 成品图验收（指令 173 + ChatGPT 东哥视角 r2）：不是查坐标，是把每张底图真出一张个人版 / 大照片版，和底图逐像素比：
 *   ① 牌匾交界不露缝：牌匾上面 120px 以内，人像不许有一刀切平的硬下沿（同一行上 > 40 列从实到透明只隔 3px）；伸出牌匾两边的部分要柔和淡出。
 *   ② 牌匾上沿以下、牌匾左右两边以外，看不见人像（不透明度 ≤ 0.25）。
 *   ③ 头顶不碰祝福语：人像最高处 ≥ 底图祝福语最低处 + 38。
 *   ④ 署名一行：牌匾里改动的字，上下高度 ≤ 字号 × 1.35。
 * 人像先换成「纯品红剪影」（形状、透明度和真人像一样）再出图：成品里品红的点就是看得见的人像，不受衣服和底图颜色相近的影响。
 * 用法：npx -y tsx scripts/greeting/composite-check.ts <模板图目录> <tpls.txt> <抠像.png> <fx,fy,fw,fh> [输出目录]
 * 退出码：全过 0；有不过的 1（逐张列出）。
 */
import fs from 'node:fs';
import sharp from 'sharp';
import React from 'react';
(globalThis as unknown as { React: typeof React }).React = React;
import { cleanCutout } from '@/lib/crm/portrait';
import { renderGreeting } from '@/lib/org/greetings';
import { PLAQUE, CENTER_SUBJECT } from '@/lib/org/greetingPlaque';
import { planSign, PLAQUE_PIC } from '@/lib/org/greetingPlaqueArt';
import { greetFaces } from '@/lib/org/greetingArt';
import { TEXT_BOTTOM, TEXT_BOTTOM_DEFAULT } from '@/lib/org/greetingTextBottom';

const [dir, tplsFile, cut, f4, outDir] = process.argv.slice(2);
const W = 1080, H = 1620, TH = 40;
(async () => {
  const [fx, fy, fw, fh] = f4.split(',').map(Number);
  const c = await cleanCutout(fs.readFileSync(cut), { x: fx, y: fy, w: fw, h: fh });
  if (!c) throw new Error('cutout');
  const alpha = await sharp(c.png).ensureAlpha().extractChannel('alpha').toBuffer();
  const magenta = await sharp({ create: { width: c.width, height: c.height, channels: 3, background: { r: 255, g: 0, b: 255 } } }).joinChannel(alpha).png().toBuffer();
  const portrait = { png: magenta, w: c.width, h: c.height, face: c.face };
  const F = await greetFaces();
  const card = { name: '王东', company: '中美房地产商会', title: null, avatarUrl: null, logoUrl: null, phone: null };
  const ids = fs.readFileSync(tplsFile, 'utf8').trim().split('\n').map((l) => l.split(' ')[0]);
  const bad: string[] = [];
  let checked = 0;
  for (const id of ids) {
    const p = PLAQUE[id];
    if (!p) continue;
    const image = await sharp(`${dir}/${id}.jpg`).resize(W, H, { fit: 'fill' }).jpeg({ quality: 92 }).toBuffer();
    const base = await sharp(image).removeAlpha().raw().toBuffer();
    for (const style of ['personal', 'photo'] as const) {
      const png = await renderGreeting({ image, style, card, line: null, logo: null, portrait, categoryKey: p.cat, templateId: id });
      const out = await sharp(png).removeAlpha().raw().toBuffer();
      const diff = (x: number, y: number) => { const i = (y * W + x) * 3; return Math.abs(out[i] - base[i]) + Math.abs(out[i + 1] - base[i + 1]) + Math.abs(out[i + 2] - base[i + 2]) > TH; };
      // 品红的绿通道是 0：成品绿 = 底图绿 × (1 − 不透明度) → 反推出人像在这一点有多不透明（底图太暗的点算不出，跳过）
      // 底图绿太暗（深红底）时改用蓝通道：品红的蓝是 255 → 成品蓝 = 底图蓝 + (255 − 底图蓝) × 不透明度
      const alphaAt = (x: number, y: number) => {
        const i = (y * W + x) * 3;
        if (base[i + 1] >= 40) return 1 - out[i + 1] / base[i + 1];
        if (base[i + 2] <= 215) return (out[i + 2] - base[i + 2]) / (255 - base[i + 2]);
        return NaN;
      };
      const pink = (x: number, y: number) => alphaAt(x, y) > 0.5;
      const msgs: string[] = [];
      const pic = !CENTER_SUBJECT.includes(id);
      if (pic) {
        // ① 没有硬断口：人像在某点还很实（> 0.6），往下 3px 就几乎没了（< 0.15）——这种「硬下边」如果在同一行连着一大片，
        //    就是一刀切平的断口露在外面。手、袖口的自然轮廓分散在不同行；伸出牌匾两边的部分是慢慢淡出（不是硬边），都不算。
        let has = 0;
        for (let x = p.x0; x < p.x1; x++) if (pink(x, p.y0 - 20)) has++;
        if (!has) msgs.push('牌匾上面 20px 没有人像（人像太小 / 没出来）');
        let worst = 0, worstY = 0;
        // 牌匾上沿往上 4px 以内结束的（手搭在牌匾上）算贴着牌匾，不算断口
        for (let y = Math.max(0, p.y0 - 120); y < p.y0 - 4; y++) {
          let n = 0;
          for (let x = 0; x < W; x++) { const a = alphaAt(x, y), b = alphaAt(x, y + 3); if (a > 0.6 && b < 0.15) n++; }
          if (n > worst) { worst = n; worstY = y; }
        }
        if (worst > 40) msgs.push(`牌匾上面 y${worstY} 有一道平直断口（${worst} 列）`);
        // ② 牌匾上沿以下、牌匾两边以外：看不见人像
        let side = 0;
        for (let y = p.y0; y < Math.min(H, p.y1); y += 2) for (const [a, b] of [[0, p.x0 - 2], [p.x1 + 2, W]]) for (let x = a; x < b; x += 2) if (alphaAt(x, y) > 0.25) side++;
        if (side > 20) msgs.push(`牌匾两边有人像露出（${side} 点）`);
        // ③
        const tb = TEXT_BOTTOM[id] ?? TEXT_BOTTOM_DEFAULT;
        let topY = -1;
        for (let y = 0; y < p.y0 - 5 && topY < 0; y++) for (let x = 0; x < W; x += 2) if (pink(x, y)) { topY = y; break; }
        if (topY >= 0 && topY < tb + PLAQUE_PIC.headGap - 2) msgs.push(`头顶 y${topY} 离祝福语（${tb}）不到 40`);
      }
      // ④
      const sign = planSign(F, { style: 'personal', card, line: null, fallbackLine: '祝您节日快乐' }, p);
      let y0 = -1, y1 = -1;
      for (let y = p.y0 + 6; y < p.y1 - 6; y++) {
        let any = false;
        for (let x = p.x0 + 10; x < p.x1 - 10; x += 2) if (diff(x, y)) { any = true; break; }
        if (any) { if (y0 < 0) y0 = y; y1 = y; }
      }
      if (y0 < 0) msgs.push('牌匾里没看到署名');
      else if (y1 - y0 > sign.size * 1.35) msgs.push(`署名高 ${y1 - y0}px，像是两行（字号 ${sign.size}）`);
      checked++;
      if (msgs.length) bad.push(`${p.cat} ${id} ${style}：${msgs.join('；')}`);
      if (outDir && msgs.length) { fs.mkdirSync(outDir, { recursive: true }); await sharp(png).jpeg({ quality: 80 }).toFile(`${outDir}/${p.cat}_${id.slice(0, 8)}_${style}.jpg`); }
    }
  }
  console.log(`成品验收：${checked} 张（171 张底图 × 个人版、大照片版；其中 ${CENTER_SUBJECT.length} 张底图不放人像，只验署名）`);
  console.log(bad.length ? `不过 ${bad.length} 张：\n${bad.join('\n')}` : '全部通过：牌匾交界不露缝、袖口不伸出牌匾、头顶离祝福语 ≥ 40、署名一行');
  process.exit(bad.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
