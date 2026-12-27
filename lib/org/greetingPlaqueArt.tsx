/**
 * 祝福图「牌匾署名」排法（指令 173，东哥样板 `给东哥_只给东哥看/元旦祝福新排版_1225/`）：
 * - 不再盖整块深色色带：底图自带的牌匾露出来，署名写在牌匾里。
 * - 署名永远一行：公司版「公司 敬贺」（商会邮件用「中美房地产商会 敬贺」），个人版 / 大照片版「公司 姓名」，纯祝福「（公司 姓名）敬贺」或用户自己写的那句。
 *   1080 宽基准 66，最宽占牌匾 86%，放不下就缩小；缩到 44 还放不下，换简称（去掉「有限公司」「Inc.」这类后缀）、再不行只写姓名。不换行、不截字。
 * - 同一节日各张字号一致：按这个节日里最窄的牌匾算。
 * - 深牌匾浅金字 #f8dc98，浅牌匾深蓝字 #14213d（样板原色）。
 * - 个人版 / 大照片版：抠像半身站在牌匾后面（牌匾压住腰），头顶不碰底图祝福语；不加框、不加头衔、不加 AI 字样；
 *   抠像透明度低于 60 的归零（清掉半透明残影）。底图中间是手、酒杯这类主体的（CENTER_SUBJECT），不放人像，只写署名。
 * 牌匾位置逐张量好存在 greetingPlaque.ts；没有牌匾的底图（NO_PLAQUE）不走这里，仍用旧的落款带（单列报指挥窗口）。
 */
import sharp from 'sharp';
import { greetFaces, mw, toPng, dataUrl, placePortrait, type Faces, type Portrait } from './greetingArt';
import { PLAQUE, CENTER_SUBJECT, type Plaque } from './greetingPlaque';
import { TEXT_BOTTOM, TEXT_BOTTOM_DEFAULT } from './greetingTextBottom';
import { PORTRAIT_POS } from './greetingPortraitPos';
import { PORTRAIT_FIX } from './greetingPortraitFix';
import { LARGE } from './posterTemplates';

const W = LARGE.w;
const H = LARGE.h;
export const PLAQUE_INK = { dark: '#f8dc98', light: '#14213d' } as const;
export const SIGN = { size: 66, min: 44, fill: 0.86, spacing: 3, gap: 0.55 } as const;
/** 人像：脸宽基准（个人版 / 大照片版）、头顶到牌匾压线的距离 = 脸宽 × 这个倍数（样板：脸 ~150，头顶 y≈735，压线 y≈1416） */
export const PLAQUE_PIC = { faceW: 150, photoFaceW: 200, minFaceW: 110, clip: 0.6, sink: 0.48, headGap: 40, cx: 540, fade: 110, fadeX: 48 } as const;

export const plaqueOf = (templateId: string | null | undefined): Plaque | null => (templateId && PLAQUE[templateId]) || null;

// ── 署名：候选（从全到短）、量宽、定字号 ─────────────────────────────
const SUFFIX = /\s*(股份有限公司|有限责任公司|有限公司|集团公司|集团|公司|Incorporated|Inc\.?|LLC|L\.L\.C\.|Ltd\.?|Limited|Co\.,?\s*Ltd\.?|Co\.?|Corporation|Corp\.?|Company|Group)\s*$/i;
/** 简称：去掉末尾的公司后缀（可去两层，如「XX 集团有限公司」）；去完太短就不算 */
export function shortCompany(c: string): string | null {
  let s = c.trim().replace(/[,，]\s*$/, '');
  for (let i = 0; i < 2; i++) s = s.replace(SUFFIX, '').replace(/[,，]\s*$/, '').trim();
  return s && s !== c.trim() && Array.from(s).length >= 2 ? s : null;
}

export type SignStyle = 'plain' | 'company' | 'personal';
export type SignInput = { style: SignStyle; card: { name: string | null; company: string | null }; line: string | null; fallbackLine: string };
/** 一个候选 = 几段字（段与段之间空 0.55 个字） */
type Cand = string[];
export function signCandidates(o: SignInput): Cand[] {
  const name = o.card.name?.trim() || null;
  const co = o.card.company?.trim() || null;
  const short = co ? shortCompany(co) : null;
  const out: Cand[] = [];
  const add = (...p: (string | null)[]) => { const c = p.filter((x): x is string => !!x); if (c.length && !out.some((x) => x.join('|') === c.join('|'))) out.push(c); };
  if (o.style === 'company') {
    if (o.line) add(...splitLine(o.line));
    // 12/26 上线核对：公司名放不下、又没有短名时，不能出成光一个「敬贺」——直接退到「名字 敬贺」
    if (co) { add(co, '敬贺'); if (short) add(short, '敬贺'); if (name) add(name, '敬贺'); else add(short ?? co); }
    else if (name) add(name, '敬贺');
  } else if (o.style === 'personal') {
    if (o.line) add(...splitLine(o.line));
    if (co || name) { add(co, name); if (short) add(short, name); if (name) add(name); else add(short ?? co); }
  } else {
    if (o.line) add(...splitLine(o.line));
    if (co || name) { add(co, name, '敬贺'); if (short) add(short, name, '敬贺'); if (name) add(name, '敬贺'); }
  }
  if (!out.length) add(...splitLine(o.fallbackLine));
  return out;
}
/** 用户自己写的一句：按第一个空格分成两段（「中美房地产商会 敬贺」→ 两段，中间空 0.55 字），没有空格就一段 */
function splitLine(l: string): string[] {
  const t = l.trim().replace(/\s+/g, ' ');
  const i = t.lastIndexOf(' ');
  return i > 0 ? [t.slice(0, i), t.slice(i + 1)] : [t];
}
export function signWidth(F: Faces, c: Cand, size: number): number {
  const chars = c.reduce((n, p) => n + Array.from(p).length, 0);
  return c.reduce((w, p) => w + mw(F, 900, p, size), 0) + SIGN.gap * size * (c.length - 1) + SIGN.spacing * chars;
}
/** 在这么宽里放得下的最大字号（≤66），放不下 44 返回 0 */
function fitSize(F: Faces, c: Cand, maxW: number, min: number = SIGN.min): number {
  for (let s = SIGN.size; s >= min; s--) if (signWidth(F, c, s) <= maxW) return s;
  return 0;
}
/** 同一节日用同一字号：按这个节日里最窄的牌匾 */
const narrowestCache = new Map<string, number>();
function narrowest(cat: string): number {
  let v = narrowestCache.get(cat);
  if (v == null) {
    v = Infinity;
    for (const p of Object.values(PLAQUE)) if (p.cat === cat) v = Math.min(v, p.x1 - p.x0);
    narrowestCache.set(cat, v);
  }
  return v;
}
export function planSign(F: Faces, o: SignInput, plaque: Plaque): { parts: Cand; size: number } {
  const maxW = Math.min(narrowest(plaque.cat), plaque.x1 - plaque.x0) * SIGN.fill;
  const cands = signCandidates(o);
  for (const c of cands) {
    const s = fitSize(F, c, maxW);
    if (s) return { parts: c, size: s };
  }
  // 最短的候选 44 都放不下（极少：只有名字也特别长）：再往下缩，仍是一行、不截字
  const last = cands[cands.length - 1];
  return { parts: last, size: Math.max(20, fitSize(F, last, maxW, 20)) };
}

// ── 人像：清残影、定大小和位置 ───────────────────────────────────────
const cleanCache = new WeakMap<Buffer, Promise<Buffer>>();
/** 透明度低于 60 的归零（样板做法），其余不动 */
export function cleanAlpha(png: Buffer): Promise<Buffer> {
  let p = cleanCache.get(png);
  if (!p) {
    p = (async () => {
      const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
      for (let i = 3; i < data.length; i += 4) if (data[i] < 60) data[i] = 0;
      return sharp(data, { raw: { width: info.width, height: info.height, channels: 4 } }).png().toBuffer();
    })();
    cleanCache.set(png, p);
  }
  return p;
}
export function planPortrait(templateId: string | null, plaque: Plaque, p: Pick<Portrait, 'w' | 'h' | 'face'>, big = false, force?: { cx?: number; faceW?: number }) {
  const ph = plaque.y1 - plaque.y0;
  const clipY = Math.round(plaque.y0 + ph * PLAQUE_PIC.clip);
  // 人像下沿至少伸进牌匾 48%：裁切边藏在牌匾后面，腰和牌匾之间不留缝（ChatGPT 东哥视角 r1）
  const bottom = Math.round(plaque.y0 + ph * PLAQUE_PIC.sink);
  const tb = (templateId && TEXT_BOTTOM[templateId]) || TEXT_BOTTOM_DEFAULT;
  const headMin = tb + PLAQUE_PIC.headGap; // 头顶最高到这里
  const pos: number[] | null = (templateId && (PORTRAIT_FIX[templateId] ?? PORTRAIT_POS[templateId])) || null;
  let faceW: number = force?.faceW ?? (big ? (pos?.[2] ?? Math.round(((pos?.[1] ?? PLAQUE_PIC.faceW) * PLAQUE_PIC.photoFaceW) / PLAQUE_PIC.faceW)) : pos?.[1] ?? PLAQUE_PIC.faceW);
  // 人像高 = p.h × 脸宽 / p.face.w；头顶 = 下沿 − 人像高 ≥ headMin，放不下就缩小
  const maxFaceW = Math.floor(((bottom - headMin) * p.face.w) / p.h);
  if (faceW > maxFaceW) faceW = Math.max(PLAQUE_PIC.minFaceW, maxFaceW);
  const height = (p.h * faceW) / p.face.w;
  const top = Math.max(headMin, Math.round(bottom - height));
  const cx = force?.cx ?? pos?.[0] ?? PLAQUE_PIC.cx;
  return { clipY, faceW, at: placePortrait(p, faceW, top, cx) };
}

/**
 * 把人像缩放到成品里的大小，并把「伸出牌匾左右两边、又快到牌匾上沿」的部分柔和淡出（ChatGPT 东哥视角 r2）：
 * 牌匾正上方的身子照常伸进牌匾、被牌匾盖住；牌匾两边以外的袖口、手臂，从牌匾上沿往上 110px 开始渐渐变透明，
 * 到牌匾上沿完全透明——不出现一刀切平的断口。左右方向在牌匾边外 48px 内过渡，牌匾边上也没有竖着的硬边。
 */
export async function placedPortrait(png: Buffer, at: { left: number; top: number; width: number; height: number }, plaque: Plaque): Promise<Buffer> {
  const { data, info } = await sharp(png).resize(at.width, at.height, { fit: 'fill' }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const { fade, fadeX } = PLAQUE_PIC;
  for (let y = 0; y < info.height; y++) {
    const Y = at.top + y;
    if (Y < plaque.y0 - fade) continue;
    const fy = Math.max(0, Math.min(1, (plaque.y0 - Y) / fade)); // 1 = 不淡，0 = 全透明
    for (let x = 0; x < info.width; x++) {
      const X = at.left + x;
      const out = X < plaque.x0 ? plaque.x0 - X : X >= plaque.x1 ? X - plaque.x1 + 1 : 0;
      if (!out) continue;
      // 牌匾上沿以下、牌匾外面：全透明（贴着牌匾边，看起来就是在牌匾后面）；上沿以上：左右方向慢慢过渡
      const fx = Y >= plaque.y0 ? 1 : Math.min(1, out / fadeX);
      const k = 1 - (1 - fy) * fx;
      const i = (y * info.width + x) * 4 + 3;
      data[i] = Math.round(data[i] * k);
    }
  }
  return sharp(data, { raw: { width: info.width, height: info.height, channels: 4 } }).png().toBuffer();
}

// ── 出图 ─────────────────────────────────────────────────────────────
export type PlaqueInput = SignInput & { image: Buffer; templateId: string; portrait: Portrait | null; big?: boolean };

export async function renderPlaque(o: PlaqueInput): Promise<Buffer> {
  const plaque = plaqueOf(o.templateId);
  if (!plaque) throw new Error('no plaque for template');
  const F = await greetFaces();
  const { parts, size } = planSign(F, o, plaque);
  const ink = PLAQUE_INK[plaque.tone];
  const usePic = !!o.portrait && o.style === 'personal' && !CENTER_SUBJECT.includes(o.templateId);
  const plan = usePic && o.portrait ? planPortrait(o.templateId, plaque, o.portrait, o.big) : null;
  const pic = plan && o.portrait ? { ...plan, png: await placedPortrait(await cleanAlpha(o.portrait.png), plan.at, plaque) } : null;
  const base = dataUrl(o.image, 'image/jpeg');
  const pw = plaque.x1 - plaque.x0, ph = plaque.y1 - plaque.y0;
  return toPng(
    <div style={{ width: W, height: H, display: 'flex', position: 'relative', fontFamily: 'NotoSerifSC, NotoSansSC' }}>
      <img alt="" src={base} width={W} height={H} style={{ position: 'absolute', left: 0, top: 0, width: W, height: H }} />
      {pic && (
        <div style={{ position: 'absolute', left: 0, top: 0, width: W, height: pic.clipY, display: 'flex', overflow: 'hidden' }}>
          <img alt="" src={dataUrl(pic.png, 'image/png')} width={pic.at.width} height={pic.at.height} style={{ position: 'absolute', left: pic.at.left, top: pic.at.top, width: pic.at.width, height: pic.at.height }} />
        </div>
      )}
      {pic && (
        // 牌匾（连边框）原样盖回人像上面：牌匾压住腰
        // 只盖牌匾本身（量的框含金边），上沿不往外扩：往外扩会把牌匾上面的腰擦掉、露出一条缝（r2）
        <div style={{ position: 'absolute', left: plaque.x0, top: plaque.y0, width: pw, height: ph, display: 'flex', overflow: 'hidden' }}>
          <img alt="" src={base} width={W} height={H} style={{ position: 'absolute', left: -plaque.x0, top: -plaque.y0, width: W, height: H }} />
        </div>
      )}
      <div style={{ position: 'absolute', left: plaque.x0, top: plaque.y0, width: pw, height: ph, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <div style={{ display: 'flex', alignItems: 'center', position: 'relative', top: -3, fontSize: size, fontWeight: 900, color: ink, letterSpacing: SIGN.spacing, lineHeight: 1, whiteSpace: 'nowrap' }}>
          {parts.map((t, i) => <span key={i} style={{ marginLeft: i ? Math.round(SIGN.gap * size) : 0 }}>{t}</span>)}
        </div>
      </div>
    </div>,
    F
  );
}
