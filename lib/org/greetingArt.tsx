/* eslint-disable @next/next/no-img-element, jsx-a11y/alt-text -- 这里的 <img> 是给 next/og 出图用的，不是网页 */
/**
 * 节日祝福出图（只管祝福图；活动海报不走这里）。指令 167 第一步 ＋ 指令 168（第二步：抠像人像、大照片版、三处改）。
 * ------------------------------------------------------------------
 * 1) plain / company / personal：落款不再塞进底图画死的窄条（sig_box），画面底部画一条整宽落款带盖住它（y 1290 起，上面渐变过渡）。
 *    带子颜色跟着底图走（bandTheme）：
 *    - 深色底图：同色系深色带，上浅下深渐变，顶边一条细金线；字金 / 白。
 *    - 明亮底图（生日、儿童节、复活节、母亲节、新婚、女神节这类粉嫩明亮的）：同色系浅色带（玫粉、天蓝、浅粉、嫩绿……）配同色系深色字。
 *    字用思源宋体（Black / Bold），子集里没有的字退思源黑体。
 *    - 个人版：姓名 150 ＋ 公司 72（自写落款再加一行 56，不小于 48）。不印职务。
 *      有抠好的人像：人像在左下（头顶约 y1040，一直到底边），字在右侧；没有就只出大字姓名和公司（不画圆框头像）。
 *    - 公司版：标志 216（白底圆角）＋ 公司 88 ＋「姓名 敬贺」80
 *    - 纯祝福：署名一行 88；放不下一行时固定两行：第一行公司，第二行「姓名 敬贺」（不把公司后半截和人名拼一行）
 *    字号下限：姓名 96、公司 56——放不下先换两行，两行还放不下才往下减，减到下限为止（到下限还放不下才截短加「…」）。
 * 2) photo 大照片版（要有抠好的人像；没有就按个人版出）：人像在右（头顶约 y590、脸宽约 260，后面一层淡淡的暖光），
 *    腰部被底部信息带（y1298 起）盖住；左边按节日的祝福语；信息带：姓名 132 ＋ 公司 66，右边标志 172、电话 46（名片公开电话才印）。
 * 3) 祝福图一律不画「AI生成」标识（不动全局 ai_badge 开关，活动海报照旧）。
 */
import { ImageResponse } from 'next/og';
import { measure, type Metrics } from './fontMetrics';
import { fonts, serifFonts } from './posterFill';
import sharp from 'sharp';
import { LARGE } from './posterTemplates';
import { TEXT_BOTTOM, TEXT_BOTTOM_DEFAULT } from './greetingTextBottom';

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
type RGB = [number, number, number];
/** 主色相：色相直方图（24 格）相邻三格合起来挑最重的一段；weight 决定看哪类像素（深色底看"饱和×暗"，明亮底看"饱和×亮"） */
function mainHue(data: Buffer, weight: (sv: number, mx: number, h: number) => number): { hue: number; sat: number; share: number } {
  const BINS = 24;
  const wsum = new Array<number>(BINS).fill(0), ssum = new Array<number>(BINS).fill(0), hsum = new Array<number>(BINS).fill(0);
  let total = 0;
  for (let i = 0; i < data.length; i += 3) {
    const r = data[i] / 255, g = data[i + 1] / 255, b = data[i + 2] / 255;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    if (mx === mn || mx < 0.12) continue; // 没颜色 / 太黑的看不出颜色
    const sv = (mx - mn) / mx;
    const [h] = rgbToHsl(data[i], data[i + 1], data[i + 2]);
    const wgt = weight(sv, mx, h);
    const k = Math.min(BINS - 1, Math.floor(h * BINS));
    wsum[k] += wgt; ssum[k] += sv * wgt; hsum[k] += h * wgt; total += wgt;
  }
  let best = 0, bestW = -1;
  for (let k = 0; k < BINS; k++) {
    const w3 = wsum[(k + BINS - 1) % BINS] + wsum[k] + wsum[(k + 1) % BINS];
    if (w3 > bestW) { bestW = w3; best = k; }
  }
  // 选中的三格一起算加权平均（色相跨 0/1 时把左边那格挪一圈），免得中间那格正好是空的
  let hw = 0, hs = 0, ss = 0;
  for (const d of [-1, 0, 1]) {
    const k = (best + d + BINS) % BINS;
    if (!wsum[k]) continue;
    let hk = hsum[k] / wsum[k];
    if (best + d < 0) hk -= 1;
    if (best + d >= BINS) hk += 1;
    hw += wsum[k]; hs += hk * wsum[k]; ss += ssum[k];
  }
  const hue = hw ? (((hs / hw) % 1) + 1) % 1 : best / BINS;
  return { hue, sat: hw ? ss / hw : 0.5, share: total / (data.length / 3) };
}
const meanL = (data: Buffer) => {
  let s = 0;
  for (let i = 0; i < data.length; i += 3) s += (Math.max(data[i], data[i + 1], data[i + 2]) + Math.min(data[i], data[i + 1], data[i + 2])) / 510;
  return s / (data.length / 3);
};

/** 色系（色相度数范围，跨 0 度的写成 a > z） */
const FAMS: [string, number, number][] = [['red', 345, 15], ['orange', 15, 40], ['yellow', 40, 70], ['green', 70, 165], ['cyan', 165, 195], ['blue', 195, 255], ['purple', 255, 290], ['pink', 290, 345]];
const famOf = (deg: number) => FAMS.find(([, a, z]) => (a > z ? deg >= a || deg < z : deg >= a && deg < z))![0];
const inFam = (deg: number, fam: string[]) => fam.includes(famOf(deg));
/**
 * 明亮底图的带子用哪个色系：按"有颜色的面积"排（饱和度 ≥ 0.15 的像素，按饱和度加权）。
 * 黄色多半是金字、太阳、灯光，不当底色：黄色排第一时，改用占比 ≥ 20% 的其它色系（儿童节 → 天蓝）；
 * 没有就用粉 / 红（≥ 10%，复活节 → 浅粉）；再没有才用黄（奶油色，如新婚）。
 */
function lightFamily(data: Buffer): string[] {
  const w = new Map<string, number>();
  let tot = 0;
  for (let i = 0; i < data.length; i += 3) {
    const r = data[i], g = data[i + 1], b = data[i + 2];
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    if (mx === mn) continue;
    const sv = (mx - mn) / mx;
    if (sv < 0.15) continue;
    const f = famOf(rgbToHsl(r, g, b)[0] * 360);
    w.set(f, (w.get(f) ?? 0) + sv); tot += sv;
  }
  const rank = Array.from(w.entries()).sort((a, b) => b[1] - a[1]);
  if (!rank.length || rank[0][0] !== 'yellow') return rank.length ? [rank[0][0]] : ['yellow'];
  const other = rank.find(([f, v]) => f !== 'yellow' && f !== 'orange' && v >= tot * 0.2);
  if (other) return [other[0]];
  const pink = (w.get('red') ?? 0) + (w.get('pink') ?? 0);
  if (pink >= tot * 0.1) return ['red', 'pink'];
  return ['yellow'];
}

/** 落款带配色 */
export type Theme = {
  mode: 'dark' | 'light';
  top: RGB; bottom: RGB; // 带子渐变：上 → 下
  name: string; text: string; line: string; // 姓名 / 大字、其余字、顶边细线
  shadow: string; // 字的投影（浅色带不加）
};
/** 明亮底图的门槛：底图下半部和整张的平均亮度各占一半（生日 0.63、女神节 0.70……；早安 0.56、感谢 0.54 还算深色） */
export const LIGHT_AT = 0.575;

/**
 * 按底图配落款带（指令 168-1）：
 * - 深色底图：主色相（饱和×暗加权，免得金字、灯光把蓝夜景平均成棕色）的深色，上 L0.24 → 下 L0.11 渐变，顶边细金线，金 / 白字。
 *   几乎没颜色（灰白）的给近黑深灰。
 * - 明亮底图：主色相（饱和×亮加权：粉、天蓝、嫩绿）的浅色带，上 L0.90 → 下 L0.80，同色相的深色字（不发黑、不发脏）。
 */
export async function bandTheme(img: Buffer): Promise<Theme> {
  const all = await sharp(img).resize(54, 81, { fit: 'fill' }).removeAlpha().raw().toBuffer();
  const low = all.subarray(50 * 54 * 3); // 下面 31/81（约 y1000 以下，落款带一带）
  const bright = (meanL(all) + meanL(low)) / 2;
  if (bright >= LIGHT_AT) {
    const fam = lightFamily(all);
    const m = mainHue(all, (sv, mx, h) => (inFam(h * 360, fam) ? sv * mx : 0));
    const s = Math.max(0.45, Math.min(0.7, m.sat));
    if (m.share < 0.04) return { mode: 'light', top: [242, 238, 232], bottom: [224, 218, 208], name: '#5A3E1B', text: '#2E2A26', line: 'rgba(90,62,27,0.55)', shadow: 'none' };
    const deep = hslToRgb(m.hue, Math.min(0.7, s + 0.1), 0.3);
    return {
      mode: 'light', top: hslToRgb(m.hue, s, 0.9), bottom: hslToRgb(m.hue, s, 0.8),
      name: rgb(deep), text: rgb(hslToRgb(m.hue, 0.35, 0.17)), line: rgba(deep, 0.55), shadow: 'none'
    };
  }
  const m = mainHue(all, (sv, mx) => sv * (1 - mx));
  if (m.share < 0.06) return { mode: 'dark', top: [46, 46, 52], bottom: [18, 18, 22], name: GOLD, text: WHITE, line: GOLD, shadow: '0 2px 6px rgba(0,0,0,0.35)' };
  const s = Math.max(0.62, Math.min(0.85, m.sat)); // 饱和度下限高一点：深红、深蓝要正，不发灰发褐
  return { mode: 'dark', top: hslToRgb(m.hue, s, 0.24), bottom: hslToRgb(m.hue, s, 0.11), name: GOLD, text: WHITE, line: GOLD, shadow: '0 2px 6px rgba(0,0,0,0.35)' };
}
const rgba = (c: RGB, a: number) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;
const rgb = (c: RGB) => `rgb(${c[0]},${c[1]},${c[2]})`;

// ── 字体、量字、排行 ─────────────────────────────────────────────────
export type Faces = { black: Metrics; bold: Metrics; sans: Metrics; files: { name: string; data: Buffer; weight: 700 | 900; style: 'normal' }[] };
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
export const mw = (F: Faces, wt: Weight, text: string, size: number) => measure(wt === 900 ? F.black : F.bold, text, size, 0, F.sans);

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
    const pick = (mode: 'punct' | 'space' | 'even' | 'any'): [string, string] | null => {
      let best: [string, string] | null = null;
      let bestW = Infinity;
      for (let i = 1; i < ch.length; i++) {
        const prev = ch[i - 1], next = ch[i];
        if (mode === 'punct' && !/[，。、；：！？,;!?]/.test(prev)) continue;
        if (mode === 'space' && next !== ' ' && prev !== ' ') continue;
        if (mode === 'even' && i % 2) continue;
        if (latin.test(prev) && latin.test(next)) continue;
        if (/^[，。、；：！？）」,.;:!?)]/.test(next)) continue;
        const a = ch.slice(0, i).join('').trim(), b = ch.slice(i).join('').trim();
        if (!a || !b) continue;
        const m = Math.max(mw(F, wt, a, size), mw(F, wt, b, size));
        if (m <= w && (m < bestW || (mode === 'even' && m === bestW))) { bestW = m; best = [a, b]; } // 一样宽时偶数断点取靠后的（上行长）
      }
      return best;
    };
    // 断点优先级：标点后面（「感谢一路同行，/ 祝您新年快乐」）→ 空格 → 偶数位置（全中文时）→ 任意（英文不从单词中间断）
    // 全是中文时再优先偶数位置断（祝福语多是两字、四字一组：「祝您新年快乐 / 万事如意」，不断成「祝您新年快 / 乐万事如意」）
    const cjk = /^[\u3400-\u9fff]+$/.test(text.trim());
    const best = (/[，。、；：！？,;!?]/.test(text.trim()) ? pick('punct') : null) ?? (/\s/.test(text.trim()) ? pick('space') : null) ?? (cjk ? pick('even') : null) ?? pick('any');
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

export type Row = { text: string; size: number; min: number; wt: Weight; color: string; lines: 1 | 2 | 3; gap?: number; /** 姓名：最后才减 */ keep?: boolean };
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
  // 到下限还放不下（很长的英文公司名）：宁可多折一行，也不截掉
  if (!lines && r.lines >= 2 && size <= r.min) {
    const more = wrapText(F, r.wt, r.text, size, w);
    if (more.length <= r.lines + 1 && more.every((x) => mw(F, r.wt, x, size) <= w)) lines = more;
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

type Ink = { name: string; text: string; shadow: string };
const DARK_INK: Ink = { name: GOLD, text: WHITE, shadow: '0 2px 6px rgba(0,0,0,0.35)' };
/** planBand 里金色 = 「大字」、白色 = 「其余字」；画的时候按带子配色换成实际颜色 */
const inkOf = (c: string, ink: Ink) => (c === GOLD ? ink.name : c === WHITE ? ink.text : c);

function Rows({ laid, align, ink = DARK_INK }: { laid: Laid[]; align: 'flex-start' | 'center'; ink?: Ink }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: align }}>
      {laid.flatMap((l, i) =>
        l.lines.map((t, j) => (
          <div key={`${i}-${j}`} style={{ display: 'flex', marginTop: j === 0 ? l.gap : 0, height: Math.round(l.size * LH), alignItems: 'center', fontSize: l.size, fontWeight: l.wt, color: inkOf(l.color, ink), lineHeight: `${Math.round(l.size * LH)}px`, whiteSpace: 'nowrap', ...(ink.shadow !== 'none' ? { textShadow: ink.shadow } : {}) }}>{t}</div>
        ))
      )}
    </div>
  );
}

export const dataUrl = (b: Buffer, mime: string) => `data:${mime};base64,${b.toString('base64')}`;

// ── 抠像人像 ─────────────────────────────────────────────────────────
export type Face = { x: number; y: number; w: number; h: number };
/** 抠好的透明底人像（已裁到人像外框；face = 脸在图里的位置） */
export type Portrait = { png: Buffer; w: number; h: number; face: Face };

/** 人像放哪：脸宽缩放到 faceW，人像顶边（头顶）放在 top，脸中心对准 cx。返回画的位置和大小（超出画面的部分自然裁掉） */
export function placePortrait(p: Pick<Portrait, 'w' | 'h' | 'face'>, faceW: number, top: number, cx: number) {
  const k = faceW / p.face.w;
  return { left: Math.round(cx - (p.face.x + p.face.w / 2) * k), top: Math.round(top), width: Math.round(p.w * k), height: Math.round(p.h * k) };
}
/** 个人版：人像在左下（头顶约 y1040），字在右侧 x 500 起 */
export const PERSONAL_PIC = { faceW: 175, top: 1040, cx: 262, textLeft: 500 };

function PortraitImg({ p, at }: { p: Portrait; at: ReturnType<typeof placePortrait> }) {
  return <img src={dataUrl(p.png, 'image/png')} width={at.width} height={at.height} style={{ position: 'absolute', left: at.left, top: at.top, width: at.width, height: at.height }} />;
}

// ── 三种落款带 ───────────────────────────────────────────────────────
export type BandStyle = 'plain' | 'company' | 'personal';
export type BandInput = {
  image: Buffer; style: BandStyle;
  card: { name: string | null; company: string | null };
  /** 纯祝福的署名 / 公司版第二行 / 个人版加的一行（用户自己写的；没写 null） */
  line: string | null; defaultLine: string | null; fallbackLine: string;
  logo: Buffer | null;
  /** 个人版用：抠好的人像（没有 null） */
  portrait?: Portrait | null;
};
export const BAND = { top: 1290, fade: 140, pic: 216, gap: 44, side: 64, padY: 20, grow: 100, growPic: 220 };
const LINE_W = 3; // 深色带顶边细金线

/** 排落款带（不出图，测试也用）：要画的字段 → 字号、折行、带子顶边 */
export async function planBand(o: Omit<BandInput, 'image' | 'portrait'> & { portrait?: unknown }) {
  const F = await faces();
  const c = o.card;
  const pic = o.style === 'personal' && !!o.portrait;
  let logo: Buffer | null = null;
  let rows: Row[] = [];
  if (o.style === 'plain') {
    // 指令 168-2：没自己写落款、默认落款「公司 姓名 敬贺」一行放不下时，固定两行：公司 / 姓名 敬贺（不让公司后半截和人名拼一行）
    const sig = c.name ? `${c.name} 敬贺` : null;
    const oneLine = o.line ?? o.defaultLine ?? o.fallbackLine;
    const textW = W - BAND.side * 2;
    if (!o.line && c.company && sig && mw(F, 900, oneLine, 88) > textW) {
      rows = [
        { text: c.company, size: 88, min: 56, wt: 900, color: GOLD, lines: 2 },
        { text: sig, size: 80, min: 56, wt: 700, color: WHITE, lines: 1, gap: 6 }
      ];
    } else rows = [{ text: oneLine, size: 88, min: 56, wt: 900, color: GOLD, lines: 2 }];
  } else if (o.style === 'company') {
    logo = o.logo;
    const sig = o.line ?? (c.name ? `${c.name} 敬贺` : null);
    if (c.company) rows.push({ text: c.company, size: 88, min: 56, wt: 900, color: GOLD, lines: 2 });
    if (sig) rows.push(c.company ? { text: sig, size: 80, min: 56, wt: 700, color: WHITE, lines: 2, gap: 6 } : { text: sig, size: 88, min: 56, wt: 900, color: GOLD, lines: 2 });
  } else {
    if (c.name) rows.push({ text: c.name, size: 150, min: 96, wt: 900, color: GOLD, lines: 2, keep: true });
    // 有人像时字挤在右边（约 516 宽）：长英文公司名允许折到三四行，不截断
    if (c.company) rows.push({ text: c.company, size: 72, min: 56, wt: 700, color: WHITE, lines: pic ? 3 : 2, gap: 4 });
    // 指令 168-3：自写落款不小于 48（放不下先折两行）
    if (o.line) rows.push({ text: o.line, size: 56, min: 48, wt: 700, color: WHITE, lines: 2, gap: 6 });
  }
  if (!rows.length && !logo) rows = [{ text: o.fallbackLine, size: 88, min: 56, wt: 900, color: GOLD, lines: 2 }];
  const picSize = logo ? BAND.pic : 0;
  const textW = pic ? W - BAND.side - PERSONAL_PIC.textLeft : W - BAND.side * 2 - (logo ? picSize + BAND.gap : 0);
  // 落款带 y 1290 起；字多（如英文长公司名折两行）时带子先往上长（最多 100 px），还放不下才减公司字号，姓名最后才减
  // 有人像时带子可以往上长到约 y1070（人像画在带子前面，头顶 1040，不会被盖住）
  const fit = layoutRows(F, rows, textW, H - BAND.top - BAND.padY * 2, pic ? BAND.growPic : BAND.grow);
  const top = H - fit.h - BAND.padY * 2;
  return { F, logo, picSize, laid: fit.laid, top, pic };
}

/** 落款带底色：上面渐变过渡 ＋ 带子（上浅下深）＋ 顶边细线 */
function BandBg({ th, top, fade }: { th: Theme; top: number; fade: number }) {
  return (
    <>
      <div style={{ position: 'absolute', left: 0, top: top - fade, width: W, height: fade, display: 'flex', backgroundImage: `linear-gradient(to bottom, ${rgba(th.top, 0)}, ${rgba(th.top, th.mode === 'dark' ? 0.92 : 0.85)})` }} />
      <div style={{ position: 'absolute', left: 0, top, width: W, height: H - top, display: 'flex', backgroundImage: `linear-gradient(to bottom, ${rgb(th.top)}, ${rgb(th.bottom)})` }} />
      <div style={{ position: 'absolute', left: 0, top, width: W, height: LINE_W, display: 'flex', background: th.line }} />
    </>
  );
}

export async function toPng(node: JSX.Element, F: Faces): Promise<Buffer> {
  const res = new ImageResponse(node, { width: W, height: H, fonts: F.files });
  return Buffer.from(await res.arrayBuffer());
}

export async function renderBand(o: BandInput): Promise<Buffer> {
  const [{ F, logo, picSize, laid, top, pic }, th] = await Promise.all([planBand(o), bandTheme(o.image)]);
  const ink: Ink = { name: th.name, text: th.text, shadow: th.shadow };
  const bandH = H - top;
  const colW = Math.ceil(Math.max(0, ...laid.map((l) => l.width))) + 4;
  const groupW = (logo ? picSize + (laid.length ? BAND.gap : 0) : 0) + (laid.length ? colW : 0);
  const left = pic ? PERSONAL_PIC.textLeft : Math.max(BAND.side, Math.round((W - groupW) / 2));
  const portrait = pic ? o.portrait! : null;
  const at = portrait ? placePortrait(portrait, PERSONAL_PIC.faceW, PERSONAL_PIC.top, PERSONAL_PIC.cx) : null;

  return toPng(
    <div style={{ width: W, height: H, display: 'flex', position: 'relative', fontFamily: 'NotoSerifSC, NotoSansSC' }}>
      <img src={dataUrl(o.image, 'image/jpeg')} width={W} height={H} style={{ position: 'absolute', left: 0, top: 0, width: W, height: H }} />
      <BandBg th={th} top={top} fade={BAND.fade} />
      {portrait && at && <PortraitImg p={portrait} at={at} />}
      <div style={{ position: 'absolute', left, top: top + LINE_W, width: pic ? W - BAND.side - left : groupW, height: bandH - LINE_W, display: 'flex', flexDirection: 'row', alignItems: 'center' }}>
        {logo && (
          <div style={{ display: 'flex', width: picSize, height: picSize, flexShrink: 0, marginRight: laid.length ? BAND.gap : 0, borderRadius: 28, background: WHITE, padding: 18, boxShadow: '0 6px 18px rgba(0,0,0,0.35)' }}>
            <img src={dataUrl(logo, 'image/png')} width={picSize - 36} height={picSize - 36} />
          </div>
        )}
        {!!laid.length && (
          <div style={{ display: 'flex', width: colW, justifyContent: logo || pic ? 'flex-start' : 'center' }}>
            <Rows laid={laid} align={logo || pic ? 'flex-start' : 'center'} ink={ink} />
          </div>
        )}
      </div>
    </div>,
    F
  );
}

// ── 大照片版 ─────────────────────────────────────────────────────────
/** 人像（右边，头顶约 y590、脸宽约 260）、信息带（y1298 起）、左边祝福语区 */
export const PHOTO = { faceW: 260, top: 590, cx: 772, band: 1298, logo: 172, side: 60, leftW: 300, phraseTop: 700 };

/**
 * 指令 169-3a：人像、左边祝福语都放在底图文字块（标题、飘带、小字）下面——头顶至少低 20px、祝福语至少低 40px。
 * 文字块越低，人像越往下、越小一点（按剩下的高度等比缩，最小到 78%），免得人头压住底图上的小字。
 * textBottom = 模板的文字最低位置（greetingTextBottom.ts 量好的；没量过的用 TEXT_BOTTOM_DEFAULT）。
 */
export function photoLayout(templateId: string | null) {
  const tb = (templateId && TEXT_BOTTOM[templateId]) || TEXT_BOTTOM_DEFAULT;
  const top = Math.max(PHOTO.top, tb + 20);
  const r = (PHOTO.band - top) / (PHOTO.band - PHOTO.top);
  return { textBottom: tb, top, faceW: Math.round(PHOTO.faceW * Math.max(0.78, Math.min(1, r))), phraseTop: Math.max(PHOTO.phraseTop, tb + 40) };
}

/** 左边祝福语：大字两行 ＋ 小字两行，按节日配（分类 key → 句子）；没配的用通用句 */
const PHRASES: Record<string, [string[], string[]]> = {
  greet_christmas: [['感恩', '有您'], ['平安喜乐', '万事顺遂']],
  greet_newyear: [['新年', '快乐'], ['万事顺意', '前程似锦']],
  greet_springfest: [['新春', '大吉'], ['阖家幸福', '万事如意']],
  greet_lantern: [['元宵', '安康'], ['团团圆圆', '花好月圆']],
  greet_thanksgiving: [['感恩', '有您'], ['一路同行', '温暖相伴']],
  greet_valentines: [['浪漫', '甜蜜'], ['爱意满满', '幸福长久']],
  greet_womens_day: [['节日', '快乐'], ['美丽自信', '闪耀如光']],
  greet_st_patricks: [['好运', '常伴'], ['幸运满满', '喜乐安康']],
  greet_easter: [['春暖', '花开'], ['希望常在', '平安喜乐']],
  greet_mothers_day: [['感恩', '母爱'], ['温暖相伴', '健康长寿']],
  greet_memorial_day: [['缅怀', '致敬'], ['铭记英雄', '珍惜和平']],
  greet_childrens_day: [['童心', '快乐'], ['快乐成长', '天天开心']],
  greet_dragon_boat: [['端午', '安康'], ['粽香情浓', '顺遂无忧']],
  greet_fathers_day: [['感恩', '父爱'], ['如山厚重', '健康长寿']],
  greet_july4: [['节日', '快乐'], ['自由欢庆', '阖家欢聚']],
  greet_qixi: [['七夕', '快乐'], ['相知相守', '情深意长']],
  greet_labor_day: [['致敬', '劳动'], ['辛勤付出', '收获满满']],
  greet_mid_autumn: [['中秋', '团圆'], ['月圆人圆', '阖家安康']],
  greet_double_ninth: [['重阳', '安康'], ['敬老爱老', '福寿绵长']],
  greet_halloween: [['万圣', '快乐'], ['开心不停', '好运连连']],
  greet_veterans_day: [['致敬', '老兵'], ['感谢守护', '铭记付出']],
  greet_winter_solstice: [['冬至', '安康'], ['温暖相伴', '吉祥如意']],
  greet_birthday: [['生日', '快乐'], ['心想事成', '岁岁平安']],
  greet_housewarming: [['乔迁', '之喜'], ['新居安好', '福满家门']],
  greet_morning: [['早安', '美好'], ['元气满满', '诸事顺利']],
  greet_opening: [['开业', '大吉'], ['生意兴隆', '鸿图大展']],
  greet_prenewyear: [['辞旧', '迎新'], ['一年辛苦', '来年更好']],
  greet_thanks: [['感谢', '有您'], ['一路支持', '铭记于心']],
  greet_wedding: [['新婚', '快乐'], ['百年好合', '永结同心']]
};
const PHRASE_DEFAULT: [string[], string[]] = [['节日', '快乐'], ['平安喜乐', '万事如意']];
export const photoPhrase = (categoryKey: string | null | undefined) => (categoryKey && PHRASES[categoryKey]) || PHRASE_DEFAULT;
export const PHRASE_KEYS = Object.keys(PHRASES);

/** 电话：+1 美国号 → 949-787-8888；+86 → 138 1234 5678；别的原样 */
export function prettyPhone(e164: string | null): string | null {
  if (!e164) return null;
  const us = e164.match(/^\+1(\d{3})(\d{3})(\d{4})$/);
  if (us) return `${us[1]}-${us[2]}-${us[3]}`;
  const cn = e164.match(/^\+86(\d{3})(\d{4})(\d{4})$/);
  if (cn) return `${cn[1]} ${cn[2]} ${cn[3]}`;
  return e164;
}

/** 大照片版左边祝福语排法（测试也用）：大字两行；小字两行（用户自己写了一句就换成那句：按标点分句，一句太长再折行，最多 4 行，不小于 48） */
export function planPhotoText(F: Faces, categoryKey: string | null, line: string | null) {
  const [big, small0] = photoPhrase(categoryKey);
  const lw = PHOTO.leftW;
  const small = line
    ? line.split(/[，,；;、\s]+/).filter(Boolean).flatMap((t) => (mw(F, 700, t, 48) > lw ? wrapText(F, 700, t, 48, lw) : [t])).slice(0, 4)
    : small0;
  const bigSize = Math.min(96, ...big.map((t) => Math.floor((96 * lw) / Math.max(1, mw(F, 900, t, 96)))));
  const smallSize = Math.max(48, Math.min(66, ...small.map((t) => Math.floor((66 * lw) / Math.max(1, mw(F, 700, t, 66))))));
  return { big, bigSize, small, smallSize, fits: small.every((t) => mw(F, 700, t, smallSize) <= lw) };
}
export const greetFaces = faces;

export type PhotoInput = {
  image: Buffer; categoryKey: string | null; line: string | null; templateId?: string | null;
  card: { name: string | null; company: string | null; phone: string | null };
  portrait: Portrait; logo: Buffer | null;
};

// ── 左侧祝福语的对比度（指令 170）──────────────────────────────────
const linC = (v: number) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
const lum = (c: RGB) => 0.2126 * linC(c[0]) + 0.7152 * linC(c[1]) + 0.0722 * linC(c[2]);
const ratio = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
const parseRgb = (c: string): RGB => (c.startsWith('#') ? ([1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)) as RGB) : (c.match(/\d+/g)!.slice(0, 3).map(Number) as RGB));
/** 祝福语至少 4.5 的对比度（中位数，按底图＋暗罩逐点量） */
export const PHRASE_CONTRAST = 4.5;
const SHADE_A: [number, number] = [0.66, 0.48];

/**
 * 左侧祝福语的字色和暗罩浓度：先按原样量对比度，够 4.5 就不动（已验收的类别不变）。
 * - 浅色底图：改深棕字（金 / 黄系色相改成棕 24°，和生日一样），不够再逐步加深。新婚、生日走这里。
 * - 深色底图：金字不动，暗罩逐步加浓（最多 0.86 / 0.68）。早安走这里。
 */
export async function phraseInk(img: Buffer, th: Theme, lay: { phraseTop: number }) {
  const S = 4; // 1/4 采样
  const { data, info } = await sharp(img).resize(W / S, H / S, { fit: 'cover' }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const shade = th.mode === 'dark' ? th.bottom : th.top;
  const ex = -320 + 470, eh = PHOTO.band - lay.phraseTop + 440, ey = lay.phraseTop - 220 + eh / 2, ry = Math.min(470, eh / 2);
  const median = (ink: RGB, a0: number, a1: number) => {
    const li = lum(ink), v: number[] = [];
    for (let y = lay.phraseTop; y < PHOTO.band - 40; y += S) for (let x = PHOTO.side; x < PHOTO.side + PHOTO.leftW; x += S) {
      const i = (Math.floor(y / S) * info.width + Math.floor(x / S)) * 3;
      const t = Math.min(1, Math.hypot((x - ex) / 470, (y - ey) / ry));
      const a = t < 0.5 ? a0 - ((a0 - a1) * t) / 0.5 : a1 * (1 - (t - 0.5) / 0.5);
      v.push(ratio(li, lum([0, 1, 2].map((j) => data[i + j] * (1 - a) + shade[j] * a) as RGB)));
    }
    v.sort((p, q) => p - q);
    return v[Math.floor(v.length / 2)];
  };
  const name0 = parseRgb(th.name);
  if (median(name0, ...SHADE_A) >= PHRASE_CONTRAST) return { name: th.name, shade: SHADE_A, contrast: median(name0, ...SHADE_A) };
  if (th.mode === 'light') {
    const [h0] = rgbToHsl(...name0);
    const hue = h0 * 360 >= 28 && h0 * 360 <= 70 ? 24 / 360 : h0; // 金 / 黄 → 深棕
    let c = name0;
    for (let l = 0.3; l >= 0.12; l -= 0.02) { c = hslToRgb(hue, 0.62, l); if (median(c, ...SHADE_A) >= PHRASE_CONTRAST) break; }
    return { name: rgb(c), shade: SHADE_A, contrast: median(c, ...SHADE_A) };
  }
  let sa = SHADE_A;
  for (let k = 1; k <= 10; k++) { sa = [SHADE_A[0] + 0.02 * k, SHADE_A[1] + 0.02 * k]; if (median(name0, ...sa) >= PHRASE_CONTRAST) break; }
  return { name: th.name, shade: sa, contrast: median(name0, ...sa) };
}

export async function renderPhoto(o: PhotoInput): Promise<Buffer> {
  const [F, th] = await Promise.all([faces(), bandTheme(o.image)]);
  const ink: Ink = { name: th.name, text: th.text, shadow: th.shadow };
  const c = o.card;
  const { big, bigSize, small, smallSize } = planPhotoText(F, o.categoryKey, o.line);
  const lw = PHOTO.leftW;

  // 信息带：左边姓名 / 公司，右边标志 ＋ 电话
  const phone = prettyPhone(c.phone);
  const phoneSize = 46;
  const phoneW = phone ? Math.ceil(mw(F, 700, phone, phoneSize)) : 0;
  const rightW = Math.max(o.logo ? PHOTO.logo : 0, phoneW);
  const bandH = H - PHOTO.band;
  const textW = W - PHOTO.side * 2 - (rightW ? rightW + 30 : 0);
  const rows: Row[] = [];
  if (c.name) rows.push({ text: c.name, size: 132, min: 96, wt: 900, color: GOLD, lines: 2, keep: true });
  if (c.company) rows.push({ text: c.company, size: 66, min: 56, wt: 700, color: WHITE, lines: 2, gap: 2 });
  if (!rows.length) rows.push({ text: '祝您节日快乐', size: 88, min: 56, wt: 900, color: GOLD, lines: 1 });
  const fit = layoutRows(F, rows, textW, bandH - 16, 0); // 姓名尽量保住 132：长公司名折两行时先减公司（到 56）
  const lay = photoLayout(o.templateId ?? null);
  const at = placePortrait(o.portrait, lay.faceW, lay.top, PHOTO.cx);
  const glowC = th.mode === 'dark' ? '255,206,140' : '255,255,255';
  const shade = th.mode === 'dark' ? th.bottom : th.top; // 左边祝福语下面垫一层，好读
  const sh = ink.shadow !== 'none' ? { textShadow: '0 3px 8px rgba(0,0,0,0.45)' } : {};
  const pi = await phraseInk(o.image, th, lay);

  return toPng(
    <div style={{ width: W, height: H, display: 'flex', position: 'relative', fontFamily: 'NotoSerifSC, NotoSansSC' }}>
      <img src={dataUrl(o.image, 'image/jpeg')} width={W} height={H} style={{ position: 'absolute', left: 0, top: 0, width: W, height: H }} />
      {/* 左边祝福语下面的暗罩：椭圆渐变，四边都从透明过渡（指令 169-3b：上边缘不要硬线；satori 的 maskImage 不可靠，不用） */}
      <div style={{ position: 'absolute', left: -320, top: lay.phraseTop - 220, width: 940, height: PHOTO.band - lay.phraseTop + 440, display: 'flex', backgroundImage: `radial-gradient(closest-side, ${rgba(shade, pi.shade[0])}, ${rgba(shade, pi.shade[1])} 50%, ${rgba(shade, 0)})` }} />
      {/* 人像后面一层淡淡的暖光 */}
      <div style={{ position: 'absolute', left: PHOTO.cx - 360, top: lay.top - 120, width: 720, height: 900, display: 'flex', backgroundImage: `radial-gradient(closest-side, rgba(${glowC},0.42), rgba(${glowC},0.16) 60%, rgba(${glowC},0))` }} />
      <PortraitImg p={o.portrait} at={at} />
      {/* 左边祝福语 */}
      <div style={{ position: 'absolute', left: PHOTO.side, top: lay.phraseTop, width: lw, height: PHOTO.band - lay.phraseTop - 40, display: 'flex', flexDirection: 'column', justifyContent: 'center' }}>
        {big.map((t, i) => (
          <div key={`g${i}`} style={{ display: 'flex', fontSize: bigSize, fontWeight: 900, color: pi.name, height: Math.round(bigSize * 1.24), lineHeight: `${Math.round(bigSize * 1.24)}px`, whiteSpace: 'nowrap', ...sh }}>{t}</div>
        ))}
        <div style={{ display: 'flex', width: 190, height: 4, background: th.line, marginTop: 24, marginBottom: 28 }} />
        {small.map((t, i) => (
          <div key={`w${i}`} style={{ display: 'flex', fontSize: smallSize, fontWeight: 700, color: ink.text, height: Math.round(smallSize * 1.4), lineHeight: `${Math.round(smallSize * 1.4)}px`, whiteSpace: 'nowrap', ...sh }}>{t}</div>
        ))}
      </div>
      {/* 底部信息带（盖住人像腰部） */}
      <BandBg th={th} top={PHOTO.band} fade={0} />
      <div style={{ position: 'absolute', left: PHOTO.side, top: PHOTO.band + LINE_W, width: textW, height: bandH - LINE_W, display: 'flex', alignItems: 'center' }}>
        <Rows laid={fit.laid} align="flex-start" ink={ink} />
      </div>
      {!!rightW && (
        <div style={{ position: 'absolute', left: W - PHOTO.side - rightW, top: PHOTO.band + 26, width: rightW, height: bandH - 52, display: 'flex', flexDirection: 'column', alignItems: 'flex-end', justifyContent: o.logo ? 'space-between' : 'flex-end' }}>
          {o.logo && (
            <div style={{ display: 'flex', width: PHOTO.logo, height: PHOTO.logo, borderRadius: 24, background: WHITE, padding: 14, boxShadow: '0 6px 18px rgba(0,0,0,0.35)' }}>
              <img src={dataUrl(o.logo, 'image/png')} width={PHOTO.logo - 28} height={PHOTO.logo - 28} />
            </div>
          )}
          {phone && <div style={{ display: 'flex', fontSize: phoneSize, fontWeight: 700, color: ink.name, height: Math.round(phoneSize * 1.3), lineHeight: `${Math.round(phoneSize * 1.3)}px`, whiteSpace: 'nowrap' }}>{phone}</div>}
        </div>
      )}
    </div>,
    F
  );
}
