/* eslint-disable @next/next/no-img-element, jsx-a11y/alt-text -- 这里的 <img> 是给 next/og 出图用的，不是网页 */
/**
 * 指令 188 祝福图新落款（东哥 12/26 21:42 看过 4 张样张：「那 4 张行」；样张和源码在 给东哥_只给东哥看/祝福新落款_1226/）：
 * - 底图换成「去掉牌匾」的新底图（lib/org/greetbase，参数见 greetingBase.ts）；原底图对不上（模板换过图）就不走这里，还用老的牌匾排法。
 * - 底部压暗：y1300 到底部渐变，颜色取这张图下部自己的深色（shade），浓度逐张定（a）。
 * - 落款一行居中，中心 y1497（主体靠下的图 1535）：公司名楷体（霞鹜文楷）58、字距 7；姓名毛笔字（马善政）86、「敬贺」78、字距 4；
 *   淡金渐变字加柔和投影，两边各一条 96 宽、往外渐隐的细线。毛笔字体缺字（繁体、英文）的名字整个用楷体，不混两种字体。
 * - 放不下（指令 189-2）：细线缩到 44 → 字距收到 1 → 整体缩小（公司名最小 34）→ 去公司后缀（指令 178 的规则）
 *   → 公司名、姓名各自缩到 24 → 还放不下：公司版只写公司、个人版只写姓名。一行、不换行，任何情况不切断字。
 *   「个人」「自由职业」当没填公司。
 * - 上下对齐（指令 189-1）：毛笔字（马善政）的字身比楷体高一截（约 0.15 个字号），往下挪 0.168 个字号，和公司名视觉居中。
 * - 纯祝福：没有落款（只有新底图和压暗）。
 * - 个人版 / 大照片版：人像放大到样张大小（脸宽 210 / 280），左右位置沿用量好的（greetingPortraitPos / Fix），
 *   头顶在祝福语下面至少 95、不高于 y700；y1325 到 y1430 渐隐融进前景。底图中间是手、人的（CENTER_SUBJECT）照旧不放人像。
 * 字体：霞鹜文楷 Medium、马善政，都是 SIL OFL 1.1（授权 lib/org/greetfonts/OFL-*.txt），指挥窗口给的文件原样用。
 */
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { ImageResponse } from 'next/og';
import { parseMetrics, type Metrics } from './fontMetrics';
import { dataUrl, type Portrait } from './greetingArt';
import { GREET_BASE, type GreetBase } from './greetingBase';
import { CENTER_SUBJECT } from './greetingPlaque';
import { shortCompany } from './greetingPlaqueArt';
import { TEXT_BOTTOM, TEXT_BOTTOM_DEFAULT } from './greetingTextBottom';
import { PORTRAIT_POS } from './greetingPortraitPos';
import { PORTRAIT_FIX } from './greetingPortraitFix';
import { LARGE } from './posterTemplates';

const W = LARGE.w;
const H = LARGE.h;
export const SIGN2 = {
  co: 58, coSpacing: 7, name: 86, jh: 78, nameSpacing: 4, namePad: 6, gap: 26, line: 96, lineShort: 44,
  lineAt: 980, maxW: 1000, coMin: 34, minPx: 24, step: 0.02, brushDy: 0.168
} as const;
export const PIC2 = { faceW: 210, photoFaceW: 280, topMin: 700, headGap: 95, fadeFrom: 1325, fadeTo: 1430, cx: 540 } as const;
const GOLD = 'linear-gradient(180deg,#fff7d8 8%,#f7dc94 48%,#dca24a 92%)';

// ── 字体 ─────────────────────────────────────────────────────────────
type Fonts2 = { kai: Buffer; q: Buffer; mKai: Metrics; mQ: Metrics };
let fontsCache: Promise<Fonts2> | null = null;
export function signFonts(): Promise<Fonts2> {
  if (!fontsCache) {
    const dir = path.join(process.cwd(), 'lib/org/greetfonts');
    fontsCache = Promise.all([readFile(path.join(dir, 'LXGWWenKai-Medium.ttf')), readFile(path.join(dir, 'MaShanZheng-Regular.ttf'))])
      .then(([kai, q]) => ({ kai, q, mKai: parseMetrics(kai), mQ: parseMetrics(q) }))
      .catch((e) => { fontsCache = null; throw e; });
  }
  return fontsCache;
}

// ── 新底图 ───────────────────────────────────────────────────────────
export const baseOf = (templateId: string | null | undefined): GreetBase | null => (templateId && GREET_BASE[templateId]) || null;
const cleanCache = new Map<string, Promise<Buffer>>();
/** 原底图对得上（sha1 前 16 位）才给新底图，否则 null（调用方用老排法） */
export async function cleanBase(templateId: string | null | undefined, image: Buffer): Promise<{ img: Buffer; b: GreetBase } | null> {
  const b = baseOf(templateId);
  if (!b || !templateId) return null;
  if (createHash('sha1').update(image).digest('hex').slice(0, 16) !== b.src) return null;
  let p = cleanCache.get(templateId);
  if (!p) {
    p = readFile(path.join(process.cwd(), 'lib/org/greetbase', `${templateId}.jpg`));
    p.catch(() => cleanCache.delete(templateId));
    cleanCache.set(templateId, p);
  }
  try {
    return { img: await p, b };
  } catch {
    return null;
  }
}

// ── 落款：分段、量宽、定字号 ─────────────────────────────────────────
export type SignStyle2 = 'plain' | 'company' | 'personal';
export type Part = { t: string; kind: 'co' | 'name' | 'jh'; brush: boolean };
export type SignInput2 = { style: SignStyle2; card: { name: string | null; company: string | null }; line: string | null };

/** 理顺空格、连字符（「Sino -American」→「Sino-American」） */
export const tidy = (s: string) => s.replace(/\s+/g, ' ').replace(/\s*([-–—])\s*/g, '$1').trim();
/** 「个人」「自由职业」这类不是公司名：当没填 */
const NOT_CO = /^(个人|自由职业者?|自由职业人|无|没有|none|n\/?a|self[- ]?employed|freelancer?)$/i;
export const companyOf = (c: string | null | undefined) => {
  const t = c ? tidy(c) : '';
  return t && !NOT_CO.test(t) ? t : null;
};
const hasAll = (m: Metrics, s: string) => Array.from(s).every((ch) => /\s/.test(ch) || m.has(ch.codePointAt(0)!));

/** 名片默认落款（和 greetings.tsx defaultLine 同一个拼法；这里不引它，免得循环引用） */
const cardLine = (c: SignInput2['card']) => {
  const who = [c.company, c.name].filter(Boolean).join(' ');
  return who ? `${who} 敬贺` : null;
};
/** 小程序框里最多 30 个字：默认落款超长时它会截成前 30 个字当「改过的」传上来 */
const LINE_CAP = 30;
/** 落款结尾的客套词：前面有空格、在句尾才算 */
const CLOSING = /^(?:(.*)\s)?(敬贺|敬賀|恭贺|恭賀|敬上|拜年|谨贺|謹賀|贺|賀)$/;
const CLOSING_GLUED = /^(.+?)(敬贺|敬賀|恭贺|恭賀|敬上|拜年|谨贺|謹賀)$/;

/** 回归 R188-1/6：小程序框里没改（还是名片默认落款）时不传 line；被截到 30 字的默认落款、原样重打的默认落款也按没传 → 照名片排 */
export function effLine(o: SignInput2): string | null {
  const line = o.line ? tidy(o.line) : null;
  const dl = cardLine(o.card);
  if (line && dl) {
    const d = tidy(dl);
    // 回归 R188-11：小程序截的是名片原文（没理过空格、连字符），比对时去掉所有空白再比
    const sq = (x: string) => x.replace(/\s+/g, '');
    // 回归 R188-18：只认「和小程序截出来的前 30 个字一模一样」（去空白比）；会员自己删短的不算
    const cut = dl.trim().length > LINE_CAP && sq(o.line!) === sq(dl.trim().slice(0, LINE_CAP));
    if (line === d || cut) return null;
  }
  return line || null;
}

export function signParts(o: SignInput2, F: Pick<Fonts2, 'mQ'>, shortCo = false): Part[] {
  const name = o.card.name ? tidy(o.card.name) || null : null;
  let co = companyOf(o.card.company);
  if (co && shortCo) co = shortCompany(co) ?? co;
  const brush = (t: string) => hasAll(F.mQ, t);
  const nm = (t: string): Part => ({ t, kind: 'name', brush: brush(t) });
  const coP = (t: string): Part => ({ t: shortCo ? shortCompany(t) ?? t : t, kind: 'co', brush: false });
  const JH: Part = { t: '敬贺', kind: 'jh', brush: true };
  const line = effLine(o);
  if (line) {
    // 会员自己写的（回归 R188-10）：末尾「敬贺／敬賀／恭贺／敬上／拜年…」单拎出来用毛笔；姓名只认名片上的名字（在句尾、英文整段不拆），
    // 认不出就整句一个字号（楷体），不猜哪个词是名字
    // 回归 R188-16：结尾的标点（「敬贺！」「敬贺。」）跟着客套词走；名片名字后面不带空格直接接客套词（「王东敬贺」）也认
    let head = line;
    let tail: Part[] = [];
    const pm = head.match(/^(.*?)([！!。.，,~～…]+)$/);
    const punct = pm ? pm[2] : '';
    if (pm) head = pm[1].trim();
    if (name) {
      const g = head.match(CLOSING_GLUED);
      if (g && (g[1] === name || g[1].endsWith(' ' + name))) head = `${g[1]} ${g[2]}`;
    }
    const m = head.match(CLOSING);
    if (m) {
      const w = m[2] + punct;
      if (!m[1]) return [{ t: w, kind: 'jh', brush: brush(m[2]) }];
      head = m[1].trim();
      tail = [{ t: w, kind: 'jh', brush: brush(m[2]) }];   // 回归 R188-19：毛笔看客套词本身，结尾半角标点不拖成楷体
    } else if (punct) head = line;
    if (name && head === name) return [nm(name), ...tail];
    if (name && head.endsWith(' ' + name)) return [coP(head.slice(0, -name.length - 1).trim()), nm(name), ...tail];
    return [coP(head), ...tail];
  }
  // 没传 line：按名片排。只署名（plain）、公司版有公司写公司；只署名、个人版写姓名
  if (o.style === 'company') {
    if (co) return [{ t: co, kind: 'co', brush: false }, JH];
    if (name) return [nm(name), JH];
    return [];
  }
  const out: Part[] = [];
  if (co) out.push({ t: co, kind: 'co', brush: false });
  if (name) out.push(nm(name));
  if (o.style === 'plain' && out.length) out.push(JH);
  return out;
}

const sizeOf = (p: Part) => (p.kind === 'co' ? SIGN2.co : p.kind === 'jh' ? SIGN2.jh : SIGN2.name);
/** 第 k 档的字号：按比例缩，但缩到 24 就停（k 只在 ≥ 34 的那段之后才会让它触底） */
export const pxOf = (p: Part, k: number, clamp: boolean) => Math.round((clamp ? Math.max(SIGN2.minPx, sizeOf(p) * k) : sizeOf(p) * k) * 10) / 10;
const spacingOf = (p: Part) => (p.kind === 'co' ? SIGN2.coSpacing : SIGN2.nameSpacing);
function textW(F: Fonts2, p: Part, size: number, spacing: number) {
  const m = p.brush ? F.mQ : F.mKai;
  let w = 0;
  for (const ch of Array.from(p.t)) {
    const cp = ch.codePointAt(0)!;
    w += (m.has(cp) ? m.adv(cp) : F.mKai.adv(cp)) * size + spacing;
  }
  return w + (p.kind === 'co' ? 0 : SIGN2.namePad);
}
export type SignPlan = {
  parts: Part[]; k: number; clamp: boolean; spacing: number | null; line: number; width: number; short: boolean; dropped: boolean; needShort: boolean;
};
export function lineWidth(F: Fonts2, parts: Part[], k: number, spacing: number | null, line: number, clamp = false) {
  return parts.reduce((w, p) => w + textW(F, p, pxOf(p, k, clamp), spacing ?? spacingOf(p)) + SIGN2.gap, 0) + 2 * line + SIGN2.gap;
}
type Fit = Pick<SignPlan, 'parts' | 'k' | 'clamp' | 'spacing' | 'line' | 'width'>;
function fit(F: Fonts2, parts: Part[], kMin: number, clamp = false): Fit | null {
  let line: number = SIGN2.line;
  let spacing: number | null = null;
  if (lineWidth(F, parts, 1, spacing, line) > SIGN2.lineAt) line = SIGN2.lineShort;
  if (lineWidth(F, parts, 1, spacing, line) > SIGN2.maxW) spacing = 1;
  for (let k = 1; k >= kMin - 1e-9; k = Math.round((k - SIGN2.step) * 100) / 100) {
    const w = lineWidth(F, parts, k, spacing, line, clamp);
    if (w <= SIGN2.maxW) return { parts, k, clamp, spacing, line, width: w };
  }
  return null;
}
/** 定落款（指令 189-2）：全称 → 缩（公司名 ≥ 34）→ 去后缀 → 各自缩到 24 → 公司版只留公司 / 个人版只留姓名 */
export function planSign2(F: Fonts2, o0: SignInput2): SignPlan {
  const o = { ...o0, line: effLine(o0) };
  const full = signParts(o, F);
  const none = { k: 1, clamp: false, spacing: null, line: SIGN2.line, width: 0, short: false, dropped: false, needShort: false };
  if (!full.length) return { parts: [], ...none };
  const hasCo = full.some((p) => p.kind === 'co');
  // 回归 R188-17：没公司时按最小的那段（敬贺 78）定下限，敬贺不缩到 24 以下
  const a = fit(F, full, hasCo ? SIGN2.coMin / SIGN2.co : SIGN2.minPx / Math.min(...full.map(sizeOf)));
  if (a) return { ...none, ...a };
  const sh = signParts(o, F, true);
  const changed = sh.map((p) => p.t).join('|') !== full.map((p) => p.t).join('|');
  const parts = changed ? sh : full;
  if (changed) {
    const b = fit(F, sh, hasCo ? SIGN2.coMin / SIGN2.co : SIGN2.minPx / Math.min(...sh.map(sizeOf)));
    if (b) return { ...none, ...b, short: true };
  }
  // 各自缩到 24（k 一直降到最大的字也到 24）
  const kAll = SIGN2.minPx / Math.max(...parts.map(sizeOf));
  const c = fit(F, parts, kAll, true);
  if (c) return { ...none, ...c, short: changed, needShort: true };
  // 还放不下：公司版只写公司、个人版只写姓名（只剩一段的不再删）
  // 只署名照名片落款时（公司＋姓名＋敬贺）去掉公司、留「姓名 敬贺」（回归 R188-12）
  const keep = parts.length > 1 ? parts.filter((p) => (o.style === 'company' || o.line ? p.kind === 'co' : p.kind === 'name' || (o.style === 'plain' && p.kind === 'jh'))) : parts;
  const one = keep.length ? keep : parts.slice(0, 1);
  let d = fit(F, one, SIGN2.minPx / Math.max(...one.map(sizeOf)), true);
  // 回归 R188-15：「姓名 敬贺」24 号也放不下（极长英文名）→ 只留姓名，别让两段都缩到 24 以下
  if (!d && one.length > 1 && one.some((p) => p.kind === 'name')) {
    const nameOnly = one.filter((p) => p.kind === 'name');
    const d2 = fit(F, nameOnly, SIGN2.minPx / Math.max(...nameOnly.map(sizeOf)), true);
    if (d2) { one.splice(0, one.length, ...nameOnly); d = d2; }
  }
  if (d) return { ...none, ...d, short: changed, dropped: one.length < parts.length, needShort: true };
  // 一段 24 号还放不下（几乎不会：中文约 38 字、英文约 70 字）：再往下缩，不切字
  // 回归 R188-17：到这一步还剩「姓名 敬贺」两段 → 只留姓名再缩
  if (one.length > 1 && one.some((p) => p.kind === 'name')) one.splice(0, one.length, ...one.filter((p) => p.kind === 'name'));
  let k = SIGN2.minPx / Math.max(...one.map(sizeOf));
  while (k > 0.05 && lineWidth(F, one, k, 1, SIGN2.lineShort) > SIGN2.maxW) k = Math.round((k - 0.01) * 100) / 100;
  return { ...none, parts: one, k, spacing: 1, line: SIGN2.lineShort, width: lineWidth(F, one, k, 1, SIGN2.lineShort), short: changed, dropped: one.length < parts.length, needShort: true };
}

// ── 人像 ─────────────────────────────────────────────────────────────
/**
 * 放大以后挡住主体的图逐张挪 / 缩（指令 189-3：以不挡主体为准，最小缩到样张的 85%；挪不开就不放人像）。
 * cx：脸中心横坐标；scale：相对样张大小；none：这一版不放人像。personal 个人版、big 大照片版。
 */
type PicAdj = { cx?: number; scale?: number; none?: boolean };
export const PIC2_ADJ: Record<string, { personal?: PicAdj; big?: PicAdj }> = {
  'e1522515-df73-4f74-b0f2-3d5157a3c881': { personal: { cx: 200 }, big: { cx: 200 } }, // springfest-1：往左挪，露出羊后腿
  'c8f8a3dc-7614-4e1a-9be8-92081a0719f9': { personal: { cx: 900, scale: 0.85 }, big: { cx: 930, scale: 0.85 } }, // springfest-3：往右挪、缩小，羊头整个露出来
  '4dbe9526-1545-42a5-bfed-a3cf4bb9c315': { personal: { cx: 900, scale: 0.85 }, big: { cx: 900, scale: 0.85 } }, // dragon-boat-1：往右挪，露出粽子篮（指令 190-3）
  '70b1cb87-16bd-48b0-b81b-d8665b558ab5': { personal: { cx: 900, scale: 0.85 }, big: { cx: 900, scale: 0.85 } }, // lantern-1：往右挪，露出汤圆碗（指令 190-3）
  '00866e3b-d1e8-4952-8a46-a83a9628979c': { personal: { cx: 180, scale: 0.85 }, big: { cx: 180, scale: 0.85 } }, // lantern-3：往左挪，露出汤圆碗（指令 190-3）
  '21411fca-2741-46ce-8c27-8e2a4a309223': { personal: { cx: 960, scale: 0.85 }, big: { cx: 960, scale: 0.85 } }, // mid-autumn-1：往右挪，露出月饼和月亮（指令 190-3）
  'f170a0c9-0b7d-47a4-8f9f-112e68c3c4ca': { personal: { cx: 130, scale: 0.85 }, big: { cx: 130, scale: 0.85 } }, // mid-autumn-3：往左挪，露出月饼盒（指令 190-3）
  '0e27075f-2468-4fb0-9de8-b2426e257c6c': { personal: { cx: 900, scale: 0.85 }, big: { cx: 900, scale: 0.85 } }, // prenewyear-1：往右挪，露出腊八粥碗（指令 190-3）
  '96d50413-b9f4-4312-994e-51dfe9193993': { personal: { cx: 920, scale: 0.85 }, big: { cx: 920, scale: 0.85 } }, // prenewyear-2：往右挪，露出粥罐（指令 190-3）
  'b032fcc2-ff04-4098-b27f-2cff55c8c682': { personal: { cx: 920, scale: 0.85 }, big: { cx: 920, scale: 0.85 } }, // mothers-day-1：往右挪，露出花束（指令 190-3）
  'fde6fcd8-2b57-43fd-8e77-22c4a41003a3': { personal: { cx: 920, scale: 0.85 }, big: { cx: 920, scale: 0.85 } }, // mothers-day-3：往右挪，露出花瓶（指令 190-3）
  'd941f2bb-9a33-4aa3-b0ab-47a836d5aa9e': { personal: { cx: 930, scale: 0.85 }, big: { cx: 930, scale: 0.85 } }, // mothers-day-5：往右挪，露出花瓶（指令 190-3）
  'c8520623-6398-479c-bfbf-95eb355dd3ce': { personal: { cx: 930, scale: 0.85 }, big: { cx: 930, scale: 0.85 } }, // womens-day-4：往右挪，露出花瓶（指令 190-3）
  '0a8d6c95-9ee2-47a1-a6b6-dfca9cd9438b': { personal: { cx: 150, scale: 0.85 }, big: { cx: 150, scale: 0.85 } }, // valentines-6：往左挪，露出巧克力和玫瑰（指令 190-3）
  '747371e2-74ce-45e6-be04-45d6691807ea': { personal: { cx: 930, scale: 0.85 }, big: { cx: 930, scale: 0.85 } }, // thanks-1：往右挪，露出花束（指令 190-3）
  '59721af8-958c-4788-9ad3-5e8a04e3c9e0': { personal: { cx: 940, scale: 0.85 }, big: { cx: 940, scale: 0.85 } }, // memorial-day-4：往右挪，露出花环（指令 190-3）
  'da46537c-b60a-4f16-9040-62d2c9814ceb': { personal: { none: true }, big: { none: true } }, // winter-solstice-3：汤圆碗、饺子占满两边，挪不开，不放人像（指令 190-3）
  'e928c9e1-9986-434d-857a-e2447b2992f3': { personal: { cx: 940, scale: 0.85 }, big: { cx: 940, scale: 0.85 } }, // veterans-day-2：往右挪，露出花束（指令 190-3）
  'ae4d3727-97fd-43c3-adc7-aec349e942e1': { personal: { none: true }, big: { none: true } }, // housewarming-2：盆栽、钥匙、小房子占满，挪不开，不放人像（指令 190-3）
  'b533ec0a-04e5-43da-8d77-67982de9f86d': { personal: { cx: 960, scale: 0.85 }, big: { cx: 930, scale: 0.85 } }, // easter-2：往右挪，露出两只兔子；脸整个在画面里（指令 190-3，回归 R160-1：cx 1010 头被右边切掉）
  'a28db072-61de-456b-b1fe-17a48e2186a4': { personal: { cx: 140, scale: 0.85 }, big: { cx: 140, scale: 0.85 } }, // childrens-day-4：往左挪，露出小熊（指令 190-3）
  '0317ad63-9a1d-4c17-9754-055cebdb1722': { personal: { cx: 950, scale: 0.85 }, big: { cx: 950, scale: 0.85 } }, // opening-3：往右挪，露出狮头（指令 190-3）
  '6f058a36-7806-4e69-9c5f-a014d8966f0a': { personal: { cx: 640, scale: 0.85 }, big: { cx: 640, scale: 0.85 } }, // double-ninth-5：放到花瓶和茶壶中间（指令 190-3）
  'd635a8c5-8d74-4eae-9e63-5efd6541c9f6': { personal: { cx: 900, scale: 0.85 }, big: { cx: 900, scale: 0.85 } }, // easter-5：往右挪，露出兔子（指令 190-3）
};
export function picAdj(templateId: string, big = false): PicAdj {
  return PIC2_ADJ[templateId]?.[big ? 'big' : 'personal'] ?? {};
}
export function planPortrait2(templateId: string, p: Pick<Portrait, 'w' | 'h' | 'face'>, big = false) {
  const adj = picAdj(templateId, big);
  const pos: number[] | null = adj.cx != null ? [adj.cx] : PORTRAIT_FIX[templateId] ?? PORTRAIT_POS[templateId] ?? null;
  const faceW = Math.round((big ? PIC2.photoFaceW : PIC2.faceW) * (adj.scale ?? 1));
  const k = faceW / p.face.w;
  const width = Math.round(p.w * k);
  const height = Math.round(p.h * k);
  const tb = TEXT_BOTTOM[templateId] ?? TEXT_BOTTOM_DEFAULT;
  let top = Math.max(PIC2.topMin, tb + PIC2.headGap);
  // 人像下沿要过渐隐线（y1430），不然看得到切口：短的往下放
  if (top + height < PIC2.fadeTo + 10) top = PIC2.fadeTo + 10 - height;
  const cx = pos?.[0] ?? PIC2.cx;
  return { left: Math.round(cx - (p.face.x + p.face.w / 2) * k), top, width, height, faceW };
}
/** 人像图层（整张 1080×1620 透明 PNG）：清残影、缩放、加柔和投影，y1325–1430 渐隐 */
export async function portraitLayer(png: Buffer, at: { left: number; top: number; width: number; height: number }): Promise<Buffer> {
  const { data, info } = await sharp(png).resize(at.width, at.height, { fit: 'fill' }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  for (let i = 3; i < data.length; i += 4) if (data[i] < 60) data[i] = 0; // 清半透明残影（和老排法一样）
  const pic = await sharp(data, { raw: { width: info.width, height: info.height, channels: 4 } }).png().toBuffer();
  // 放进整张画布（超出画面的自然裁掉）
  const L = Math.max(0, at.left), T = Math.max(0, at.top);
  const cropL = L - at.left, cropT = T - at.top;
  const cw = Math.min(at.width - cropL, W - L), ch = Math.min(at.height - cropT, H - T);
  if (cw <= 0 || ch <= 0) return sharp({ create: { width: W, height: H, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).png().toBuffer();
  const cut = await sharp(pic).extract({ left: cropL, top: cropT, width: cw, height: ch }).png().toBuffer();
  const canvas = () => sharp({ create: { width: W, height: H, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } });
  const person = await canvas().composite([{ input: cut, left: L, top: T }]).raw().toBuffer();
  // 投影：人像轮廓往下 8px、模糊 13、40% 黑（样张 drop-shadow(0 8px 26px rgba(0,0,0,.4))）
  const sh = Buffer.alloc(W * H * 4);
  for (let y = 8; y < H; y++) for (let x = 0; x < W; x++) sh[(y * W + x) * 4 + 3] = person[((y - 8) * W + x) * 4 + 3];
  const shadow = await sharp(sh, { raw: { width: W, height: H, channels: 4 } }).blur(13).raw().toBuffer();
  const out = Buffer.alloc(W * H * 4);
  for (let y = 0; y < H; y++) {
    const f = y <= PIC2.fadeFrom ? 1 : y >= PIC2.fadeTo ? 0 : (PIC2.fadeTo - y) / (PIC2.fadeTo - PIC2.fadeFrom);
    if (!f) continue;
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      const pa = person[i + 3] / 255, sa = (shadow[i + 3] / 255) * 0.4;
      const a = pa + sa * (1 - pa);
      if (a <= 0) continue;
      out[i] = Math.round((person[i] * pa) / a);
      out[i + 1] = Math.round((person[i + 1] * pa) / a);
      out[i + 2] = Math.round((person[i + 2] * pa) / a);
      out[i + 3] = Math.round(a * f * 255);
    }
  }
  return sharp(out, { raw: { width: W, height: H, channels: 4 } }).png().toBuffer();
}

// ── 出图 ─────────────────────────────────────────────────────────────
export type Sign2Input = SignInput2 & { image: Buffer; b: GreetBase; templateId: string; portrait: Portrait | null; big?: boolean };
const rgba = (c: readonly number[], a: number) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;

const FONT_FILES = (F: Fonts2) => [
  { name: 'LXGWWenKai', data: F.kai, weight: 500 as const, style: 'normal' as const },
  { name: 'MaShanZheng', data: F.q, weight: 400 as const, style: 'normal' as const }
];
type Ink = { dark: boolean; darkInk: string; lineC: string; lineC0: string };
/** 落款一行。mode：shadow 投影层 / gold 字层 / probe 测试用（只把第 visible 段画成白字，其余透明，不画细线） */
function signRow(plan: SignPlan, y: number, ink: Ink, mode: 'shadow' | 'gold' | 'probe', visible = -1) {
  const plainStyle = (p: Part) => ({
    flexShrink: 0, fontFamily: p.brush ? 'MaShanZheng, LXGWWenKai' : 'LXGWWenKai', fontSize: pxOf(p, plan.k, plan.clamp), lineHeight: 1.3, whiteSpace: 'nowrap' as const,
    letterSpacing: plan.spacing ?? spacingOf(p), paddingRight: p.kind === 'co' ? 0 : SIGN2.namePad,
    // 毛笔字往下挪，和楷体公司名上下居中（指令 189-1）
    ...(p.brush ? { position: 'relative' as const, top: Math.round(pxOf(p, plan.k, plan.clamp) * SIGN2.brushDy) } : {})
  });
  const textStyle = (p: Part, i: number) => {
    const base = plainStyle(p);
    if (mode === 'probe') return { ...base, color: i === visible ? '#ffffff' : 'transparent' };
    // 投影单独一层画在金字下面（样张 drop-shadow(0 2px 3px rgba(0,0,0,.55)) drop-shadow(0 0 14px rgba(0,0,0,.35))）：satori 的渐变字不带投影
    if (mode === 'shadow') return { ...base, color: 'transparent', textShadow: '0 2px 3px rgba(0,0,0,0.55), 0 0 14px rgba(0,0,0,0.35)' };
    return ink.dark
      ? { ...base, color: ink.darkInk, textShadow: '0 0 10px rgba(255,255,255,0.75), 0 0 3px rgba(255,255,255,0.6)' }
      : { ...base, backgroundImage: GOLD, backgroundClip: 'text' as const, color: 'transparent' };
  };
  const bar = (grad: string) => (mode === 'gold' ? { backgroundImage: grad } : {});
  return (
    <div style={{ position: 'absolute', left: 0, top: y - 60, width: W, height: 120, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <div style={{ width: plan.line, height: 2, marginRight: SIGN2.gap, flexShrink: 0, display: 'flex', ...bar(`linear-gradient(90deg,${ink.lineC0},${ink.lineC})`) }} />
      {plan.parts.map((p, i) => (
        <span key={i} style={{ ...textStyle(p, i), marginRight: SIGN2.gap }}>{p.t}</span>
      ))}
      <div style={{ width: plan.line, height: 2, flexShrink: 0, display: 'flex', ...bar(`linear-gradient(90deg,${ink.lineC},${ink.lineC0})`) }} />
    </div>
  );
}
/** 测试用：落款那条（1080×120，黑底）只画第 visible 段白字，量真实墨迹宽度（指令 189-2：超出容器、被切就不过） */
export async function renderSignProbe(plan: SignPlan, visible: number): Promise<Buffer> {
  const F = await signFonts();
  const ink: Ink = { dark: false, darkInk: '#000', lineC: '#fff', lineC0: '#fff' };
  const node = <div style={{ width: W, height: 120, display: 'flex', position: 'relative', background: '#000' }}>{signRow(plan, 60, ink, 'probe', visible)}</div>;
  return Buffer.from(await new ImageResponse(node, { width: W, height: 120, fonts: FONT_FILES(F) }).arrayBuffer());
}

export async function renderSign2(o: Sign2Input): Promise<Buffer> {
  const F = await signFonts();
  const plan = planSign2(F, o);
  const usePic = !!o.portrait && o.style === 'personal' && !CENTER_SUBJECT.includes(o.templateId) && !picAdj(o.templateId, o.big).none;
  const at = usePic && o.portrait ? planPortrait2(o.templateId, o.portrait, o.big) : null;
  const pic = at && o.portrait ? await portraitLayer(o.portrait.png, at) : null;
  const { shade, a, ink, y } = o.b;
  const dark = ink === 'dark';
  const darkInk = rgba(shade.map((v) => Math.round(v * 0.6)), 1);
  const colors: Ink = {
    dark, darkInk, lineC: dark ? darkInk : '#f3d58c', lineC0: dark ? rgba(shade.map((v) => Math.round(v * 0.6)), 0) : 'rgba(243,213,140,0)'
  };
  const node = (
    <div style={{ width: W, height: H, display: 'flex', position: 'relative' }}>
      <img src={dataUrl(o.image, 'image/jpeg')} width={W} height={H} style={{ position: 'absolute', left: 0, top: 0, width: W, height: H }} />
      {pic && <img src={dataUrl(pic, 'image/png')} width={W} height={H} style={{ position: 'absolute', left: 0, top: 0, width: W, height: H }} />}
      <div style={{ position: 'absolute', left: 0, top: 0, width: W, height: H, display: 'flex', backgroundImage: `linear-gradient(180deg,${rgba(shade, 0)} 1300px,${rgba(shade, a[0])} 1490px,${rgba(shade, a[1])} 1620px)` }} />
      {plan.parts.length > 0 && !dark && signRow(plan, y, colors, 'shadow')}
      {plan.parts.length > 0 && signRow(plan, y, colors, 'gold')}
    </div>
  );
  const res = new ImageResponse(node, { width: W, height: H, fonts: FONT_FILES(F) });
  return Buffer.from(await res.arrayBuffer());
}
