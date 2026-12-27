/**
 * 生成 lib/org/greetingPortraitPos.ts：每张底图上人像放左 / 中 / 右哪里（指令 173 + ChatGPT 东哥视角 r1：人像不能挡住节日主体）。
 * 做法：把底图缩小，算「显眼程度」= 颜色和周围大片背景差多少 + 边缘多不多（月亮、羊、蛋糕、灯笼都很显眼），
 * 用一个真实的半身抠像当模子，试 x = 260…820 每 40 一档，挑人像身子底下最不显眼的位置（离中间远一点稍微扣分）。
 * 用法：npx -y tsx scripts/greeting/portrait-pos.ts <模板图目录> <tpls.txt> <抠像.png> <fx,fy,fw,fh> > lib/org/greetingPortraitPos.ts
 */
import fs from 'node:fs';
import sharp from 'sharp';
import { PLAQUE, CENTER_SUBJECT, CAT_OF } from '@/lib/org/greetingPlaque';
import { planPortrait } from '@/lib/org/greetingPlaqueArt';
import { cleanCutout } from '@/lib/crm/portrait';

const [dir, tplsFile, cut, f4] = process.argv.slice(2);
const K = 4, SW = 1080 / K, SH = 1620 / K;
const CANDS = Array.from({ length: 15 }, (_, i) => 260 + i * 40);

async function saliency(img: Buffer): Promise<Float32Array> {
  const small = await sharp(img).resize(SW, SH, { fit: 'fill' }).removeAlpha().raw().toBuffer();
  const bg = await sharp(img).resize(SW, SH, { fit: 'fill' }).removeAlpha().blur(25).raw().toBuffer();
  const out = new Float32Array(SW * SH);
  const lum = (i: number) => 0.299 * small[i * 3] + 0.587 * small[i * 3 + 1] + 0.114 * small[i * 3 + 2];
  for (let y = 1; y < SH - 1; y++) for (let x = 1; x < SW - 1; x++) {
    const i = y * SW + x;
    const d = Math.hypot(small[i * 3] - bg[i * 3], small[i * 3 + 1] - bg[i * 3 + 1], small[i * 3 + 2] - bg[i * 3 + 2]);
    const gx = lum(i + 1) - lum(i - 1), gy = lum(i + SW) - lum(i - SW);
    // 亮的东西（月亮、灯笼、蜡烛、金色生肖）额外加分：比周围亮多少
    const lb = 0.299 * bg[i * 3] + 0.587 * bg[i * 3 + 1] + 0.114 * bg[i * 3 + 2];
    out[i] = d + 0.6 * Math.hypot(gx, gy) + 0.8 * Math.max(0, lum(i) - lb);
  }
  return out;
}

(async () => {
  const [fx, fy, fw, fh] = f4.split(',').map(Number);
  const c = await cleanCutout(fs.readFileSync(cut), { x: fx, y: fy, w: fw, h: fh });
  if (!c) throw new Error('cutout');
  const p = { w: c.width, h: c.height, face: c.face };
  const ids = fs.readFileSync(tplsFile, 'utf8').trim().split('\n').map((l) => l.split(' ')[0]);
  const rows: string[] = [];
  for (const id of ids) {
    const pl = PLAQUE[id];
    if (!pl || CENTER_SUBJECT.includes(id)) continue;
    const sal = await saliency(await sharp(`${dir}/${id}.jpg`).resize(1080, 1620, { fit: 'fill' }).toBuffer());
    let best = { cx: 540, fw: 150, score: Infinity };
    const scores: string[] = [];
    for (const fw of [150, 130]) for (const cx of CANDS) {
      const pp = planPortrait(id, pl, p, false, { cx, faceW: fw });
      const at = pp.at;
      if (at.left < -at.width * 0.15 || at.left + at.width > 1080 + at.width * 0.15) continue; // 不让人像出画太多
      const m = await sharp(c.png).resize(Math.max(1, Math.round(at.width / K)), Math.max(1, Math.round(at.height / K)), { fit: 'fill' }).extractChannel('alpha').raw().toBuffer();
      const mw = Math.round(at.width / K), mh = Math.round(at.height / K), ox = Math.round(at.left / K), oy = Math.round(at.top / K), cy = Math.round(pp.clipY / K);
      let s = 0, n = 0;
      for (let y = 0; y < mh; y++) {
        const Y = oy + y;
        if (Y < 0 || Y >= cy) continue;
        for (let x = 0; x < mw; x++) {
          const X = ox + x;
          if (X < 0 || X >= SW) continue;
          const a = m[y * mw + x] / 255;
          if (a < 0.5) continue;
          s += sal[Y * SW + X]; n++;
        }
      }
      const score = (s / Math.max(1, n)) * (1 + 0.04 * Math.abs(cx - 540) / 240) * (fw === 150 ? 1 : 1.08); // 小一号稍扣分
      if (fw === 150) scores.push(`${cx}:${score.toFixed(1)}`);
      if (score < best.score) best = { cx, fw, score };
    }
    rows.push(`  '${id}': [${best.cx}, ${best.fw}], // ${CAT_OF[id]}  ${scores.join(' ')}`);
  }
  console.log(`/**
 * 每张底图上人像放哪、多大：[脸的中心 x（1080 宽）, 脸宽（150 或小一号 130）]。由 scripts/greeting/portrait-pos.ts 生成（${new Date().toISOString().slice(0, 10)}），
 * 挑人像身子底下最不显眼的位置，避开月亮、生肖、蛋糕这类节日主体。中间有主体、不放人像的（CENTER_SUBJECT）不在这里。
 * 后面的数字是每一档的「显眼分」（越小越好，离中间远的稍加分）。人工改过的在行尾写「人工」。
 */
export const PORTRAIT_POS: Record<string, [number, number]> = {
${rows.join('\n')}
};`);
})().catch((e) => { console.error(e); process.exit(1); });
