/* eslint-disable @next/next/no-img-element, jsx-a11y/alt-text -- 这里的 <img> 是给 next/og 出图用的，不是网页 */
/**
 * 指令 167（含 12/25 补充）第一步：节日祝福出图（只管祝福图；活动海报不走这里）。
 * ------------------------------------------------------------------
 * 1) plain / company / personal：落款不再塞进底图画死的窄条（sig_box），画面底部画一条整宽落款带盖住它：
 *    y 1290–1620，上面 140 px 渐变过渡；颜色从底图下半部取同色系深色（红底深红、蓝底深蓝、绿底墨绿）。
 *    字用思源宋体（Black 金字 / Bold 白字），子集里没有的字退思源黑体。
 *    - 个人版：姓名 150（金）＋ 公司 72（白）。不印职务；还没有抠好的人像时不画头像（不退回圆框头像）。
 *    - 公司版：标志 216（白底圆角）＋ 公司 88（金）＋「姓名 敬贺」80（白）
 *    - 纯祝福：署名一行 88（金）
 *    字号下限：姓名 96、公司 56——放不下先换两行，两行还放不下才往下减，减到下限为止（到下限还放不下才截短加「…」）。
 * 2) 祝福图一律不画「AI生成」标识（不动全局 ai_badge 开关，活动海报照旧）。
 * 大照片版、抠像人像是第二步，不在这里。
 */
/**
 * 指令 167：节日祝福出图（只管祝福图；活动海报不走这里）。
 * ------------------------------------------------------------------
 * 1) plain / company / personal：落款不再塞进底图画死的窄条（sig_box），画面底部画一条整宽落款带盖住它：
 *    y 1290–1620，上面 140 px 渐变过渡；颜色从底图下半部取同色系深色（红底深红、蓝底深蓝、绿底墨绿）。
 *    字用思源宋体（Black 金字 / Bold 白字），子集里没有的字退思源黑体。
 *    - 个人版：头像 216（金边圆）＋ 姓名 124（金）＋ 职务 60（白，跟在姓名后面）＋ 公司 72（白）
 *    - 公司版：标志 216（白底圆角）＋ 公司 88（金）＋「姓名 敬贺」80（白）
 *    - 纯祝福：署名一行 88（金）
 *    字号下限：姓名 96、公司 56——放不下先换两行，两行还放不下才往下减，减到下限为止（到下限还放不下才截短加「…」）。
 * 2) 祝福图一律不画「AI生成」标识（不动全局 ai_badge 开关，活动海报照旧）。
 * 3) photo 大照片版：拱门金框 x474 y600 560×700 放本人胸像；左边按节日的祝福语（金 94 ＋ 白 66）；
 *    底部信息带 y1298 起：姓名 132（金）＋ 职务 62、公司 66、电话 46（金）、标志 172。
 */
import { ImageResponse } from 'next/og';
import { measure, type Metrics } from './fontMetrics';
import { fonts, serifFonts } from './posterFill';
import sharp from 'sharp';
import { LARGE } from './posterTemplates';

const W = LARGE.w;
const H = LARGE.h;
export const GOLD = '#EBC77F';
const WHITE = '#FFFFFF';
const LH = 1.22;

// ── 颜色 ─────────────────────────────────────────────────────────────
function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
  const l = (mx + mn) / 2;
  if (mx === mn) return [0, 0, l];
  const d = mx - mn;
  const s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
  const h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h / 6, s, l];
}
function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  if (s === 0) return [l, l, l].map((x) => Math.round(x * 255)) as [number, number, number];
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const f = (t: number) => {
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  return [f(h + 1 / 3), f(h), f(h - 1 / 3)].map((x) => Math.round(x * 255)) as [number, number, number];
}
/**
 * 落款带颜色：取底图的主色相（按饱和度×暗度加权的色相直方图，免得金字、灯光把蓝夜景平均成棕色）→ 同色相的深色。
 * 底图几乎没颜色（灰白）时给近黑的深灰。
 */
export async function bandColor(img: Buffer): Promise<[number, number, number]> {
  const { data } = await sharp(img).resize(54, 81, { fit: 'fill' }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const BINS = 24;
  const wsum = new Array<number>(BINS).fill(0), ssum = new Array<number>(BINS).fill(0), hsum = new Array<number>(BINS).fill(0);
  let total = 0;
  for (let i = 0; i < data.length; i += 3) {
    const r = data[i] / 255, g = data[i + 1] / 255, b = data[i + 2] / 255;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    const sv = mx ? (mx - mn) / mx : 0;
    if (mx === mn) continue;
    const [h] = rgbToHsl(data[i], data[i + 1], data[i + 2]);
    if (mx < 0.12) continue; // 太黑的看不出颜色
    const wgt = sv * (1 - mx); // 饱和度 × 暗度：底色一般是大片偏暗的颜色，亮的金字、灯光压不过它
    const k = Math.min(BINS - 1, Math.floor(h * BINS));
    wsum[k] += wgt; ssum[k] += sv * wgt; hsum[k] += h * wgt; total += wgt;
  }
  if (total < data.length / 3 * 0.06) return [24, 24, 28];
  // 相邻三格合起来挑最重的一段
  let best = 0, bestW = -1;
  for (let k = 0; k < BINS; k++) {
    const w3 = wsum[(k + BINS - 1) % BINS] + wsum[k] + wsum[(k + 1) % BINS];
    if (w3 > bestW) { bestW = w3; best = k; }
  }
  const hue = wsum[best] ? hsum[best] / wsum[best] : best / BINS;
  const sat = wsum[best] ? ssum[best] / wsum[best] : 0.5;
  return hslToRgb(hue, Math.max(0.5, Math.min(0.8, sat)), 0.15);
}
const rgba = (c: [number, number, number], a: number) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;

// ── 字体、量字、排行 ─────────────────────────────────────────────────
type Faces = { black: Metrics; bold: Metrics; sans: Metrics; files: { name: string; data: Buffer; weight: 700 | 900; style: 'normal' }[] };
let facesCache: Promise<Faces> | null = null;
function faces(): Promise<Faces> {
  if (!facesCache) {
    facesCache = Promise.all([serifFonts(), fonts()])
      .then(([s, f]) => ({
        black: s.mBlack, bold: s.mBold, sans: f.mb,
        files: [
          { name: 'NotoSerifSC', data: s.black, weight: 900 as const, style: 'normal' as const },
          { name: 'NotoSerifSC', data: s.bold, weight: 700 as const, style: 'normal' as const },
          { name: 'NotoSansSC', data: f.b, weight: 700 as const, style: 'normal' as const }
        ]
      }))
      .catch((e) => { facesCache = null; throw e; });
  }
  return facesCache;
}

type Weight = 900 | 700;
/** 量一行字宽（宋体子集没有的字按黑体量） */
const mw = (F: Faces, wt: Weight, text: string, size: number) => measure(wt === 900 ? F.black : F.bold, text, size, 0, F.sans);

/** 折行：英文、数字按词断，中文逐字；行首不放标点 */
function wrapText(F: Faces, wt: Weight, text: string, size: number, w: number): string[] {
  const tokens = Array.from(text.match(/[A-Za-z0-9&'’.\-@/]+|\s+|[\uD800-\uDBFF][\uDC00-\uDFFF]|[^\s]/g) ?? []);
  const rows: string[] = [];
  let cur = '';
  for (const t of tokens) {
    const next = cur + t;
    if (!cur.trim() || mw(F, wt, next.trim(), size) <= w) { cur = next; continue; }
    if (/^[，。、；：！？）」,.;:!?)]/.test(t)) { cur = next; continue; } // 标点跟着上一行
    rows.push(cur.trim());
    cur = t.replace(/^\s+/, '');
  }
  if (cur.trim()) rows.push(cur.trim());
  // 两行时尽量等长（免得第二行只剩一两个字 / 一个词）：按原文挑断点——有空格优先在空格处断；英文不从单词中间断
  if (rows.length === 2) {
    const ch = Array.from(text.trim());
    const latin = /[A-Za-z0-9&'’.\-]/;
    const pick = (spaceOnly: boolean): [string, string] | null => {
      let best: [string, string] | null = null;
      let bestW = Infinity;
      for (let i = 1; i < ch.length; i++) {
        const prev = ch[i - 1], next = ch[i];
        if (spaceOnly && next !== ' ' && prev !== ' ') continue;
        if (latin.test(prev) && latin.test(next)) continue;
        if (/^[，。、；：！？）」,.;:!?)]/.test(next)) continue;
        const a = ch.slice(0, i).join('').trim(), b = ch.slice(i).join('').trim();
        if (!a || !b) continue;
        const m = Math.max(mw(F, wt, a, size), mw(F, wt, b, size));
        if (m <= w && m < bestW) { bestW = m; best = [a, b]; }
      }
      return best;
    };
    const best = (/\s/.test(text.trim()) ? pick(true) : null) ?? pick(false);
    if (best) return best;
  }
  return rows;
}
/** 截到一行放得下（最后加「…」） */
function clip(F: Faces, wt: Weight, text: string, size: number, w: number): string {
  if (mw(F, wt, text, size) <= w) return text;
  let s = Array.from(text);
  while (s.length > 1 && mw(F, wt, s.join('') + '…', size) > w) s = s.slice(0, -1);
  return s.join('').trimEnd() + '…';
}

export type Row = { text: string; size: number; min: number; wt: Weight; color: string; lines: 1 | 2; gap?: number; /** 姓名：最后才减 */ keep?: boolean };
export type Laid = { lines: string[]; size: number; wt: Weight; color: string; gap: number; width: number; height: number };

/** 在给定字号下排一个字段：一行放得下就一行；不行折成不超过 r.lines 行；还不行返回 null */
function tryRow(F: Faces, r: Row, size: number, w: number): string[] | null {
  if (mw(F, r.wt, r.text, size) <= w) return [r.text];
  if (r.lines < 2) return null;
  const rows = wrapText(F, r.wt, r.text, size, w);
  return rows.length <= r.lines && rows.every((x) => mw(F, r.wt, x, size) <= w) ? rows : null;
}
function laidRow(F: Faces, r: Row, size: number, w: number): Laid {
  let lines = tryRow(F, r, size, w);
  // 到下限两行还放不下（很长的英文公司名）：宁可折第三行，也不截掉
  if (!lines && r.lines === 2 && size <= r.min) {
    const three = wrapText(F, r.wt, r.text, size, w);
    if (three.length <= 3 && three.every((x) => mw(F, r.wt, x, size) <= w)) lines = three;
  }
  if (!lines) {
    // 到下限还放不下：留前 r.lines 行，最后一行截短加「…」
    const all = r.lines < 2 ? [r.text] : wrapText(F, r.wt, r.text, size, w);
    lines = all.slice(0, r.lines).map((x, i, a) => (i === a.length - 1 && all.length > a.length ? clip(F, r.wt, x + '…', size, w) : clip(F, r.wt, x, size, w)));
  }
  const width = Math.min(w, Math.max(...lines.map((x) => mw(F, r.wt, x, size))));
  return { lines, size, wt: r.wt, color: r.color, gap: r.gap ?? 0, width, height: lines.length * Math.round(size * LH) + (r.gap ?? 0) };
}

/**
 * 排一列字段：每个字段先用目标字号（一行不行就两行）；两行还太宽才往下减，减到下限为止。
 * 总高超过 maxH：先让落款带往上长（最多 grow）；还超过就把不是姓名的字段（从后往前）减到各自下限；再超过才减姓名。返回排好的行和实际要用的高度。
 */
export function layoutRows(F: Faces, rows: Row[], w: number, maxH: number, grow = 0): { laid: Laid[]; h: number } {
  const size = rows.map((r) => {
    let s = r.size;
    while (s > r.min && !tryRow(F, r, s, w)) s -= 2;
    return Math.max(r.min, s);
  });
  const total = () => rows.reduce((a, r, i) => a + laidRow(F, r, size[i], w).height, 0);
  const shrink = (pick: (r: Row) => boolean, limit: number) => {
    for (let i = rows.length - 1; i >= 0 && total() > limit; i--) {
      if (!pick(rows[i])) continue;
      while (size[i] > rows[i].min && total() > limit) size[i] = Math.max(rows[i].min, size[i] - 2);
    }
  };
  // 先让带子往上长（最多 grow），再减不是姓名的字段，最后才减姓名
  shrink((r) => !r.keep, maxH + grow);
  shrink((r) => !!r.keep, maxH + grow);
  const laid = rows.map((r, i) => laidRow(F, r, size[i], w));
  return { laid, h: Math.max(maxH, Math.min(maxH + grow, laid.reduce((a, l) => a + l.height, 0))) };
}

function Rows({ laid, align }: { laid: Laid[]; align: 'flex-start' | 'center' }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: align }}>
      {laid.flatMap((l, i) =>
        l.lines.map((t, j) => (
          <div key={`${i}-${j}`} style={{ display: 'flex', marginTop: j === 0 ? l.gap : 0, height: Math.round(l.size * LH), alignItems: 'center', fontSize: l.size, fontWeight: l.wt, color: l.color, lineHeight: `${Math.round(l.size * LH)}px`, whiteSpace: 'nowrap', textShadow: '0 2px 6px rgba(0,0,0,0.35)' }}>{t}</div>
        ))
      )}
    </div>
  );
}

const dataUrl = (b: Buffer, mime: string) => `data:${mime};base64,${b.toString('base64')}`;

// ── 三种落款带 ───────────────────────────────────────────────────────
export type BandStyle = 'plain' | 'company' | 'personal';
export type BandInput = {
  image: Buffer; style: BandStyle;
  card: { name: string | null; company: string | null };
  /** 纯祝福的署名 / 公司版第二行 / 个人版加的一行（用户自己写的；没写 null） */
  line: string | null; defaultLine: string | null; fallbackLine: string;
  logo: Buffer | null;
};
export const BAND = { top: 1290, fade: 140, pic: 216, gap: 44, side: 64, padY: 20, grow: 100 };

/** 排落款带（不出图，测试也用）：要画的字段 → 字号、折行、带子顶边 */
export async function planBand(o: Omit<BandInput, 'image'>) {
  const F = await faces();
  const c = o.card;
  let logo: Buffer | null = null;
  let rows: Row[] = [];
  if (o.style === 'plain') {
    rows = [{ text: o.line ?? o.defaultLine ?? o.fallbackLine, size: 88, min: 56, wt: 900, color: GOLD, lines: 2 }];
  } else if (o.style === 'company') {
    logo = o.logo;
    const sig = o.line ?? (c.name ? `${c.name} 敬贺` : null);
    if (c.company) rows.push({ text: c.company, size: 88, min: 56, wt: 900, color: GOLD, lines: 2 });
    if (sig) rows.push(c.company ? { text: sig, size: 80, min: 56, wt: 700, color: WHITE, lines: 2, gap: 6 } : { text: sig, size: 88, min: 56, wt: 900, color: GOLD, lines: 2 });
  } else {
    if (c.name) rows.push({ text: c.name, size: 150, min: 96, wt: 900, color: GOLD, lines: 2, keep: true });
    if (c.company) rows.push({ text: c.company, size: 72, min: 56, wt: 700, color: WHITE, lines: 2, gap: 4 });
    if (o.line) rows.push({ text: o.line, size: 52, min: 40, wt: 700, color: WHITE, lines: 1, gap: 6 });
  }
  if (!rows.length && !logo) rows = [{ text: o.fallbackLine, size: 88, min: 56, wt: 900, color: GOLD, lines: 2 }];
  const picSize = logo ? BAND.pic : 0;
  const textW = W - BAND.side * 2 - (logo ? picSize + BAND.gap : 0);
  // 落款带 y 1290 起；字多（如英文长公司名折两行）时带子先往上长（最多 100 px），还放不下才减公司字号，姓名最后才减
  const fit = layoutRows(F, rows, textW, H - BAND.top - BAND.padY * 2, BAND.grow);
  const top = H - fit.h - BAND.padY * 2;
  return { F, logo, picSize, laid: fit.laid, top };
}

export async function renderBand(o: BandInput): Promise<Buffer> {
  const [{ F, logo, picSize, laid, top }, col] = await Promise.all([planBand(o), bandColor(o.image)]);
  const bandH = H - top;
  const colW = Math.ceil(Math.max(0, ...laid.map((l) => l.width))) + 4;
  const groupW = (logo ? picSize + (laid.length ? BAND.gap : 0) : 0) + (laid.length ? colW : 0);
  const left = Math.max(BAND.side, Math.round((W - groupW) / 2));

  const res = new ImageResponse(
    (
      <div style={{ width: W, height: H, display: 'flex', position: 'relative', fontFamily: 'NotoSerifSC, NotoSansSC' }}>
        <img src={dataUrl(o.image, 'image/jpeg')} width={W} height={H} style={{ position: 'absolute', left: 0, top: 0, width: W, height: H }} />
        <div style={{ position: 'absolute', left: 0, top: top - BAND.fade, width: W, height: BAND.fade, display: 'flex', backgroundImage: `linear-gradient(to bottom, ${rgba(col, 0)}, ${rgba(col, 1)})` }} />
        <div style={{ position: 'absolute', left: 0, top: top - 1, width: W, height: bandH + 1, display: 'flex', background: rgba(col, 1) }} />
        <div style={{ position: 'absolute', left, top, width: groupW, height: bandH, display: 'flex', flexDirection: 'row', alignItems: 'center' }}>
          {logo && (
            <div style={{ display: 'flex', width: picSize, height: picSize, flexShrink: 0, marginRight: laid.length ? BAND.gap : 0, borderRadius: 28, background: WHITE, padding: 18, boxShadow: '0 6px 18px rgba(0,0,0,0.35)' }}>
              <img src={dataUrl(logo, 'image/png')} width={picSize - 36} height={picSize - 36} />
            </div>
          )}
          {!!laid.length && (
            <div style={{ display: 'flex', width: colW, justifyContent: logo ? 'flex-start' : 'center' }}>
              <Rows laid={laid} align={logo ? 'flex-start' : 'center'} />
            </div>
          )}
        </div>
      </div>
    ),
    { width: W, height: H, fonts: F.files }
  );
  return Buffer.from(await res.arrayBuffer());
}
