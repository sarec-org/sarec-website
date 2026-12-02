/* eslint-disable @next/next/no-img-element, jsx-a11y/alt-text -- 这里的 <img> 是给 next/og 出图用的，不是网页 */
/**
 * 海报新版式（迁移 0062 poster_templates.fill_layout；指令 115 第 3 步＋指令 126；视觉规范 v1.1 §3.3–§3.5）。
 * ------------------------------------------------------------------
 * AI 只出底图（下 38% 安静），填字区全部程序画：托底渐变 / 白色浮卡、本期主题＋嘉宾、分隔线、日期时间、地点＋地址、码卡、底部主办方条、
 * A / C 方向的程序标题、「AI生成」小章（一律深蓝底金字金边，位置和字高照全局设置，≥ 最短边 5%）。
 * 参照实现：海报模板库/重做/周五例会样张_1130/脚本/填字.py（PIL）。尺寸、颜色、断行规则照它抄，坐标都是 1080×1620 画布像素。
 *
 * 三种版式（fill_layout）：a_leftcode 左文右码 / b_bigdate 大日期 / c_card 白色浮卡。
 * 配色（fill_opts.palette）：A 深蓝 / B 深红 / C 白卡松石绿 / D 深蓝＋暖红点睛；不写就跟版式（a→A、b→B、c→C）。
 * 程序标题（fill_opts.title）：{ text, en, font: 'serif' | 'sans' }。
 *   TODO(思源宋体)：A 方向标题规范要思源宋体 Heavy，等东哥同意下载 Noto Serif SC 前先用思源黑体 Bold 顶（font: 'serif' 现在也画黑体 Bold）。
 * 字体：思源黑体 Regular（400）/ Bold（700），lib/org/fonts/，SIL OFL。量字用字体文件里的真实字宽（fontMetrics.ts）。
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { ImageResponse } from 'next/og';
import sharp from 'sharp';
import { AI_BADGE_DEFAULT, type AiBadgeCfg, type BadgePlace } from './aiBadge';
import { measure, parseMetrics, type Metrics } from './fontMetrics';
import { AiBadge, planBadge } from './posterRender';

export const FILL_LAYOUTS = ['a_leftcode', 'b_bigdate', 'c_card'] as const;
export type FillLayout = (typeof FILL_LAYOUTS)[number];
export const isFillLayout = (v: unknown): v is FillLayout => typeof v === 'string' && (FILL_LAYOUTS as readonly string[]).includes(v);
export type Palette = 'A' | 'B' | 'C' | 'D';
/** painted：AI 画死在底图上的标题字（B / D 方向），活动名和它一样就不再当主题印一遍 */
/** 大标题字体（指令 130）：serif 思源宋体 Black（默认给 A 方向）/ serif-bold 思源宋体 Bold / sans 思源黑体 Bold（其他方向默认） */
export type TitleFont = 'serif' | 'serif-bold' | 'sans';
export type FillOpts = { palette?: Palette; title?: { text: string; en?: string; font?: 'serif' | 'sans' } | null; painted?: string; lang?: 'zh' | 'en'; titleFont?: TitleFont };

/** fill_opts 校验：只留认识的字段 */
export function parseFillOpts(v: unknown): FillOpts | null {
  let o = v;
  if (typeof v === 'string') { try { o = JSON.parse(v); } catch { return null; } }
  if (!o || typeof o !== 'object' || Array.isArray(o)) return null;
  const x = o as Record<string, unknown>;
  const out: FillOpts = {};
  if (x.palette === 'A' || x.palette === 'B' || x.palette === 'C' || x.palette === 'D') out.palette = x.palette;
  if (x.lang === 'zh' || x.lang === 'en') out.lang = x.lang;
  if (typeof x.painted === 'string' && x.painted.trim()) out.painted = x.painted.trim().slice(0, 12);
  if (x.titleFont === 'serif' || x.titleFont === 'serif-bold' || x.titleFont === 'sans') out.titleFont = x.titleFont;
  const t = x.title as Record<string, unknown> | null | undefined;
  if (t && typeof t === 'object' && typeof t.text === 'string' && t.text.trim()) {
    out.title = { text: t.text.trim().slice(0, 8), ...(typeof t.en === 'string' ? { en: t.en.trim().slice(0, 40) } : {}), font: t.font === 'serif' ? 'serif' : 'sans' };
  }
  return out;
}

const W = 1080;
const H = 1620;
const M = 64;
const BAR_H = 112;
const BAR_Y = H - BAR_H;
const QS = 232;

const NAVY = '#0F1F33';
const GOLD = '#C9A567';
const IVORY = '#F2EAD6';
const TEAL = '#0B7A6C';
const WARM_RED = '#E0604F';
const DEEP_RED = '#8E1F1F';
const PALE_GOLD = '#F3DFA8';
const SLATE = '#5B6B7F';
const LINE = '#E6ECEF';

type Style = { plate: string | null; bar: string; barLine: string | null; ink: string; sub: string; label: string; rule: string; barInk: string; barLabel: string; accent?: string; qrBorder: string | null };
const STYLE: Record<Palette, Style> = {
  A: { plate: NAVY, bar: '#0A1626', barLine: GOLD, ink: IVORY, sub: IVORY, label: GOLD, rule: GOLD, barInk: IVORY, barLabel: GOLD, qrBorder: GOLD },
  B: { plate: DEEP_RED, bar: '#6A1212', barLine: GOLD, ink: '#FFF6E0', sub: '#FFF6E0', label: PALE_GOLD, rule: PALE_GOLD, barInk: '#FFF6E0', barLabel: PALE_GOLD, qrBorder: PALE_GOLD },
  // D：A 的深蓝底 ＋ B 的暖红点睛（红只在标签前的短条、分隔线菱形、主办方条顶线）
  D: { plate: NAVY, bar: '#0A1626', barLine: WARM_RED, ink: IVORY, sub: IVORY, label: GOLD, rule: GOLD, barInk: IVORY, barLabel: GOLD, accent: WARM_RED, qrBorder: GOLD },
  C: { plate: null, bar: TEAL, barLine: null, ink: NAVY, sub: SLATE, label: TEAL, rule: LINE, barInk: '#FFFFFF', barLabel: '#D9F0EB', qrBorder: null }
};
const DEFAULT_PALETTE: Record<FillLayout, Palette> = { a_leftcode: 'A', b_bigdate: 'B', c_card: 'C' };

// ── 字体 ─────────────────────────────────────────────────────────────
export type Fonts = { r: Buffer; b: Buffer; mr: Metrics; mb: Metrics };
let fontsCache: Promise<Fonts> | null = null;
export function fonts(): Promise<Fonts> {
  if (!fontsCache) {
    const dir = path.join(process.cwd(), 'lib/org/fonts');
    fontsCache = Promise.all([readFile(path.join(dir, 'NotoSansSC-Regular.otf')), readFile(path.join(dir, 'NotoSansSC-Bold.otf'))])
      .then(([r, b]) => ({ r, b, mr: parseMetrics(r), mb: parseMetrics(b) }))
      .catch((e) => {
        fontsCache = null;
        throw e;
      });
  }
  return fontsCache;
}
/**
 * 思源宋体（Noto Serif SC，SIL OFL 1.1，授权 lib/org/fonts/NotoSerifSC_OFL.txt；指令 130 东哥同意）：
 * 官方 Serif2.003 的 Black / Bold 两个字重，做了子集（GB2312 一二级＋常用标点＋ASCII＋全角字符，字表 NotoSerifSC_subset_chars.txt），
 * 每个约 2.1 MB。原字体没有声明保留字体名（Reserved Font Name），子集保留原名。子集里没有的字（生僻字）回退思源黑体 Bold，不会出方框。
 * 只有要画宋体标题时才读。
 */
export type Serif = { black: Buffer; bold: Buffer; mBlack: Metrics; mBold: Metrics };
let serifCache: Promise<Serif> | null = null;
export function serifFonts(): Promise<Serif> {
  if (!serifCache) {
    const dir = path.join(process.cwd(), 'lib/org/fonts');
    serifCache = Promise.all([readFile(path.join(dir, 'NotoSerifSC-Black-GB2312.otf')), readFile(path.join(dir, 'NotoSerifSC-Bold-GB2312.otf'))])
      .then(([black, bold]) => ({ black, bold, mBlack: parseMetrics(black), mBold: parseMetrics(bold) }))
      .catch((e) => {
        serifCache = null;
        throw e;
      });
  }
  return serifCache;
}
let badgeCache: Promise<Buffer> | null = null;
/** 商会徽章（白圆底，整枚完整；144 px）。主办方没传标志、又是商会自己办的活动时用 */
function sarecBadge(): Promise<Buffer> {
  if (!badgeCache) badgeCache = readFile(path.join(process.cwd(), 'lib/org/fonts/sarec-badge.png')).catch((e) => { badgeCache = null; throw e; });
  return badgeCache;
}

// ── 断行（照 填字.py 的 wrap / fit_one / address_lines）────────────────
/** fb：这个字体里没有的字，按哪个字体量宽（宋体子集 → 黑体 Bold） */
export type Face = { m: Metrics; bold: boolean; fb?: Metrics };
const tw = (f: Face, text: string, size: number, track = 0) => measure(f.m, text, size, track, f.fb);
const NO_HEAD = new Set(Array.from('，。、；：！？）」』》〉】,.;:!?)%'));
const NO_TAIL = new Set(Array.from('（「『《〈【('));
const rstrip = (s: string) => s.replace(/\s+$/, '');
const lstrip = (s: string) => s.replace(/^\s+/, '');
const TOKEN = new RegExp("[A-Za-z0-9\\-'’.&/@#:]+ ?|\\s|[\\s\\S]", 'gu');
const tokens = (s: string) => s.match(TOKEN) ?? [];
const COMMA_SPLIT = new RegExp('(?<=,)\\s+');

export function wrapLines(text: string, f: Face, size: number, maxw: number, track = 0, maxlines = 2, balance = true): string[] {
  let lines: string[] = [];
  let cur = '';
  for (const t of tokens(text)) {
    if (cur && tw(f, rstrip(cur + t), size, track) > maxw) {
      const ch = Array.from(cur);
      const lastCh = ch[ch.length - 1];
      if (NO_HEAD.has(t[0]) && ch.length > 1) {
        lines.push(rstrip(ch.slice(0, -1).join('')));
        cur = lastCh + t;
      } else if (NO_TAIL.has(lastCh)) {
        lines.push(rstrip(ch.slice(0, -1).join('')));
        cur = lastCh + t;
      } else {
        lines.push(rstrip(cur));
        cur = lstrip(t);
      }
    } else cur += t;
  }
  if (cur.trim()) lines.push(rstrip(cur));
  if (lines.length > maxlines) {
    const keep = lines.slice(0, maxlines);
    let last = keep[maxlines - 1];
    while (last && tw(f, last + '…', size, track) > maxw) last = Array.from(last).slice(0, -1).join('');
    keep[maxlines - 1] = rstrip(last) + '…';
    return keep;
  }
  if (balance && lines.length === 2 && !/[A-Za-z]{4}/.test(text)) {
    // 两行尽量等长；优先在「：，、；」或空格后断
    const s = Array.from(lines.join(''));
    const half = Math.floor(s.length / 2);
    let best: { d: number; l: string[] } | null = null;
    for (let i = Math.max(1, half - 7); i < Math.min(s.length - 1, half + 7); i++) {
      const a = rstrip(s.slice(0, i).join(''));
      const b = lstrip(s.slice(i).join(''));
      if (!a || !b || NO_HEAD.has(b[0]) || NO_TAIL.has(a[a.length - 1])) continue;
      if (/[A-Za-z0-9]/.test(a[a.length - 1]) && /[A-Za-z0-9]/.test(b[0])) continue;
      const wa = tw(f, a, size, track);
      const wb = tw(f, b, size, track);
      if (wa > maxw || wb > maxw) continue;
      const d = Math.abs(wa - wb) - ('：，、；:, '.includes(a[a.length - 1]) || s[i - 1] === ' ' ? size * 4 : 0);
      if (!best || d < best.d) best = { d, l: [a, b] };
    }
    if (best) lines = best.l;
  }
  return lines;
}

/** 一行：先缩字到 min，还放不下截断加「…」 */
export function fitOne(text: string, f: Face, size: number, min: number, maxw: number, track = 0): { text: string; size: number } {
  let s = size;
  while (s > min && tw(f, text, s, track) > maxw) s -= 2;
  if (tw(f, text, s, track) <= maxw) return { text, size: s };
  let t = text;
  while (t && tw(f, t + '…', s, track) > maxw) t = Array.from(t).slice(0, -1).join('');
  return { text: rstrip(t) + '…', size: s };
}

/** 英文地址先在「, 」处断，再在空格处断；不在单词中间断；不整段丢 */
export function addressLines(addr: string, f: Face, size: number, maxw: number, maxlines = 2): string[] {
  if (tw(f, addr, size) <= maxw) return [addr];
  const parts = addr.split(COMMA_SPLIT);
  if (parts.length >= 2 && tw(f, parts[0], size) <= maxw && tw(f, parts.slice(1).join(' '), size) <= maxw) return [parts[0], parts.slice(1).join(' ')];
  const lines: string[] = [];
  let cur = '';
  for (const p of parts) {
    const cand = cur ? (cur + ' ' + p).trim() : p;
    if (tw(f, cand, size) <= maxw) cur = cand;
    else {
      if (cur) lines.push(cur);
      cur = p;
    }
  }
  if (cur) lines.push(cur);
  let out: string[] = [];
  for (const l of lines) out = out.concat(tw(f, l, size) > maxw ? wrapLines(l, f, size, maxw, 0, 9, false) : [l]);
  if (out.length > maxlines) {
    out = [...out.slice(0, maxlines - 1), out.slice(maxlines - 1).join(' ')];
    out[out.length - 1] = wrapLines(out[out.length - 1], f, size, maxw, 0, 1)[0];
  }
  return out;
}

// ── 日期 / 时间写法（视觉规范 §3.4）──────────────────────────────────
const WK_ZH = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
const WK_EN = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
const MON_EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function partsAt(d: Date, tz: string) {
  const p = new Intl.DateTimeFormat('en-US', { timeZone: tz, year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit', hourCycle: 'h23', weekday: 'short' }).formatToParts(new Date(d));
  const g = (k: string) => p.find((x) => x.type === k)?.value ?? '';
  const wk = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(g('weekday'));
  return { year: Number(g('year')), month: Number(g('month')), day: Number(g('day')), hour: Number(g('hour')) % 24, minute: Number(g('minute')), wk };
}
const zhPeriod = (h: number) => (h < 12 ? '上午' : h < 13 ? '中午' : h < 18 ? '下午' : '晚上');
const h12 = (h: number, m: number) => `${h % 12 || 12}:${String(m).padStart(2, '0')}`;

/** 时间：中文「下午 2:00 – 5:00」「上午 10:00 – 下午 2:00」「下午 2:00 开始」；英文「2:00 – 5:00 PM」「10:00 AM – 2:00 PM」「Starts 2:00 PM」 */
export function timeText(start: Date, end: Date | null, tz: string, lang: 'zh' | 'en'): string {
  const a = partsAt(start, tz);
  const b = end ? partsAt(end, tz) : null;
  if (lang === 'en') {
    const ap = (h: number) => (h < 12 ? 'AM' : 'PM');
    if (!b) return `Starts ${h12(a.hour, a.minute)} ${ap(a.hour)}`;
    return ap(a.hour) === ap(b.hour) ? `${h12(a.hour, a.minute)} – ${h12(b.hour, b.minute)} ${ap(b.hour)}` : `${h12(a.hour, a.minute)} ${ap(a.hour)} – ${h12(b.hour, b.minute)} ${ap(b.hour)}`;
  }
  const pa = zhPeriod(a.hour);
  if (!b) return `${pa} ${h12(a.hour, a.minute)} 开始`;
  const pb = zhPeriod(b.hour);
  return pa === pb ? `${pa} ${h12(a.hour, a.minute)} – ${h12(b.hour, b.minute)}` : `${pa} ${h12(a.hour, a.minute)} – ${pb} ${h12(b.hour, b.minute)}`;
}
/** 日期：「12月4日 周五」/「Fri, Dec 4」；大号日期「12.04」＋星期「周五」/「FRI」 */
export function dateTexts(start: Date, tz: string, lang: 'zh' | 'en') {
  const a = partsAt(start, tz);
  return {
    date: lang === 'en' ? `${WK_EN[a.wk][0]}${WK_EN[a.wk].slice(1).toLowerCase()}, ${MON_EN[a.month - 1]} ${a.day}` : `${a.month}月${a.day}日 ${WK_ZH[a.wk]}`,
    dateBig: `${String(a.month).padStart(2, '0')}.${String(a.day).padStart(2, '0')}`,
    weekday: lang === 'en' ? WK_EN[a.wk] : WK_ZH[a.wk],
    /** 大日期版式星期前加年份（东哥视角审查：只写 12.04 转发后不知道哪年） */
    year: String(a.year)
  };
}

const CJK = /[\u3400-\u9fff\uf900-\ufaff]/;
const SAREC_NAMES = ['中美房地产商会', 'SAREC'];
export const SAREC_EN = 'SINO-AMERICAN REAL ESTATE CHAMBER';

export type FillInfo = {
  lang: 'zh' | 'en';
  /** 大标题（程序画）：活动标题；超过 12 字用分类名 */
  bigTitle: string;
  /** 本期主题（主办方填的）；没有就用活动名（和模板标题一样的不重复印） */
  theme: string; themeLabel: boolean;
  guest: string;
  date: string; dateBig: string; weekday: string; year?: string; time: string;
  place: string; address: string;
  organizer: string; organizerEn: string;
  logo: Buffer | null;
};

/** 活动 → 新版式要印的字 */
export function fillInfoOf(ev: { title: string; theme?: string | null; guest?: string | null; starts_at: Date; ends_at: Date | null; timezone: string; location_name: string | null; address: string | null },
  organizer: string, opts: FillOpts | null, clean: (s: string | null | undefined) => string, logo: Buffer | null, categoryName = ''): FillInfo {
  const title = clean(ev.title);
  const theme = clean(ev.theme);
  const lang: 'zh' | 'en' = opts?.lang ?? (CJK.test(`${title}${theme}`) || !/[A-Za-z]/.test(`${title}${theme}`) ? 'zh' : 'en');
  // 大标题（指令 128）：活动标题 2–12 字直接用；超过 12 字（或空）用分类名
  const fallback = clean(categoryName || opts?.title?.text || opts?.painted) || title;
  // 字数按「中文 1、英文 / 数字 / 空格 0.5」算（英文标题「Friday Members Meeting」算 11 字）
  const bigTitle = title && titleUnits(title) <= 12 ? title : fallback;
  // 已经当大标题印了的不再当主题印一遍；底图画死了标题的老素材（painted）：活动名和它一样、或只是加了日期 / 期数，也不重复
  const shown = opts?.painted ? clean(opts.painted) : bigTitle;
  const sameAsTitle = !title || title === shown || (shown && title.replace(/\s+/g, '').replace(shown, '').replace(/[\d\s.\-/月日号第期年（）()·:：]/g, '') === '');
  let guest = clean(ev.guest);
  if (guest && !/^(主讲|分享|特邀|嘉宾|主持|Speaker|Guest|Host)/i.test(guest)) guest = (lang === 'en' ? 'Speaker  ' : '主讲嘉宾  ') + guest;
  const tz = ev.timezone || 'America/Los_Angeles';
  const org = clean(organizer);
  return {
    lang, bigTitle,
    theme: theme || (sameAsTitle ? '' : title), themeLabel: !!theme,
    guest,
    ...dateTexts(ev.starts_at, tz, lang),
    time: timeText(ev.starts_at, ev.ends_at, tz, lang),
    place: clean(ev.location_name), address: clean(ev.address),
    organizer: org, organizerEn: SAREC_NAMES.includes(org) ? SAREC_EN : '',
    logo
  };
}

/**
 * 大标题排法（标题参数.md v2；参照 填字.py title_lines）：
 * - 标题区 y 132–372（高 240），最宽 952，字距 +3%，行距 1.18；
 * - 单行字号 = min(140, 952 ÷ 字宽)；2–6 字（不含空格）永远一行；单行字号 < 96 且超过 6 字 → 两行；
 * - 两行：标题里有「｜」按它断；否则在中间 ±7 字里按 §3 打分找断点（两行宽度差；空格 / 「：，、；」后 −8×字号；
 *   「州市县省国区年届期季会」后、或下一行以「论坛 讲座 峰会 沙龙 大会 年会 分享 交流 投资 商业 年度」开头 −4×字号；
 *   不拆英文单词、数字；避头尾）。字号从 140 往下每次 −2，到两行都放得下、总高 ≤ 240 为止（实际约 100），最小 60。
 */
const TZONE = [132, 372] as const;
const TMAXW = 952;
const TTRACK = 0.03;
const TGAP = 0.18;
const NEXT_WORDS = ['论坛', '讲座', '峰会', '沙龙', '大会', '年会', '分享', '交流', '投资', '商业', '年度'];
function splitTwo(text: string, f: Face, sz: number, track = TTRACK): string[] | null {
  const c = Array.from(text);
  const half = Math.floor(c.length / 2);
  let best: { sc: number; l: string[] } | null = null;
  for (let i = Math.max(1, half - 7); i <= Math.min(c.length - 1, half + 7); i++) {
    const a = rstrip(c.slice(0, i).join(''));
    const b = lstrip(c.slice(i).join(''));
    if (!a || !b || NO_HEAD.has(b[0]) || NO_TAIL.has(a[a.length - 1])) continue;
    if (/[A-Za-z0-9]/.test(c[i - 1]) && /[A-Za-z0-9]/.test(c[i])) continue;
    const wa = tw(f, a, sz, track);
    const wb = tw(f, b, sz, track);
    if (wa > TMAXW || wb > TMAXW) continue;
    let sc = Math.abs(wa - wb);
    if (/[\s：，、；:,;]/.test(c[i - 1])) sc -= sz * 8;
    else if ('州市县省国区年届期季会'.includes(a[a.length - 1]) || NEXT_WORDS.some((w) => b.startsWith(w))) sc -= sz * 4;
    if (!best || sc < best.sc) best = { sc, l: [a, b] };
  }
  return best ? best.l : null;
}
export function titleLines(text: string, f: Face, track = TTRACK): { lines: string[]; size: number } {
  const zh = TZONE[1] - TZONE[0];
  if (text.includes('｜')) {
    const ls = text.split('｜').map((x) => x.trim()).filter(Boolean).slice(0, 2);
    const w1 = Math.max(...ls.map((x) => tw(f, x, 1, track)));
    return { lines: ls, size: Math.max(60, Math.min(140, Math.floor(TMAXW / w1), Math.floor(zh / (ls.length * (1 + TGAP))))) };
  }
  const n = Array.from(text.replace(/\s/g, '')).length;
  const size = Math.min(140, Math.floor(TMAXW / Math.max(1e-6, tw(f, text, 1, track))));
  if (size >= 96 || n <= 6) return { lines: [text], size: Math.max(60, size) };
  for (let sz = 140; sz >= 60; sz -= 2) {
    const ls = splitTwo(text, f, sz, track);
    if (ls && 2 * sz * (1 + TGAP) <= zh) return { lines: ls, size: sz };
  }
  return { lines: wrapLines(text, f, 60, TMAXW, track, 2), size: 60 };
}

/** 标题字数：中文（含全角）算 1，其他（英文、数字、空格、半角标点）算 0.5 */
export function titleUnits(s: string): number {
  return Array.from(s.replace(/｜/g, '')).reduce((n, ch) => n + (/[\u2e80-\uffff]/.test(ch) ? 1 : 0.5), 0);
}


// ── 画 ───────────────────────────────────────────────────────────────
const smooth = (t: number) => t * t * (3 - 2 * t);
const rgba = (hex: string, a: number) => {
  const h = hex.replace('#', '');
  return `rgba(${parseInt(h.slice(0, 2), 16)},${parseInt(h.slice(2, 4), 16)},${parseInt(h.slice(4, 6), 16)},${+a.toFixed(4)})`;
};
/** 竖向渐变：从 y0 到 y1，透明度按 fn(y)（0–1） */
function vGradient(y0: number, y1: number, color: string, fn: (y: number) => number, steps = 16) {
  const stops: string[] = [];
  for (let i = 0; i <= steps; i++) {
    const y = y0 + ((y1 - y0) * i) / steps;
    stops.push(`${rgba(color, fn(y))} ${((i / steps) * 100).toFixed(2)}%`);
  }
  return <div style={{ position: 'absolute', left: 0, top: y0, width: W, height: y1 - y0, display: 'flex', backgroundImage: `linear-gradient(to bottom, ${stops.join(', ')})` }} />;
}

export async function renderFillPoster(o: {
  image: Buffer; layout: FillLayout; opts: FillOpts | null; info: FillInfo; qr: Buffer; badge?: AiBadgeCfg; badgePos?: string | null;
}): Promise<Buffer> {
  const F = await fonts();
  let serifUsed: { data: Buffer; weight: 700 | 900 } | null = null;
  const R: Face = { m: F.mr, bold: false };
  const B: Face = { m: F.mb, bold: true };
  const lay = o.layout;
  const pal = o.opts?.palette ?? DEFAULT_PALETTE[lay];
  const st = STYLE[pal];
  const t = o.info;
  const en = t.lang === 'en';
  const isC = lay === 'c_card';
  const els: JSX.Element[] = [];
  let k = 0;
  /** 一行字：(x, y) 是字的上沿（和 PIL 的 'la' 一样：基线 = y + 上升高度） */
  const T = (x: number, y: number, text: string, f: Face, size: number, color: string, track = 0, extra: Record<string, unknown> = {}) => {
    const m = f.m;
    els.push(
      <div key={k++} style={{ position: 'absolute', left: x, top: y, height: Math.round((m.ascent + m.descent) * size), lineHeight: `${(m.ascent + m.descent) * size}px`,
        display: 'flex', whiteSpace: 'pre', fontFamily: 'NotoSansSC', fontWeight: f.bold ? 700 : 400, fontSize: size, color,
        ...(track ? { letterSpacing: track * size } : {}), ...extra }}>{text}</div>
    );
  };
  const Tc = (cx: number, y: number, text: string, f: Face, size: number, color: string, track = 0) => T(cx - tw(f, text, size, track) / 2, y, text, f, size, color, track);

  const qx = W - M - QS;
  const colw = qx - 40 - M; // 680
  const bottom = BAR_Y - 32; // 1476

  // 地点：没填或和主办方同名 → 地址第一段升成地点行，后面作地址行（不重复印商会名）
  let place = t.place;
  let address = t.address;
  if (!place || place === t.organizer) {
    const parts = address.split(COMMA_SPLIT);
    place = (parts[0] ?? '').replace(/,$/, '');
    address = parts.slice(1).join(' ');
  }
  const ADDR = 30; // 标题参数 v2 / 东哥视角审查：手机上地址偏小，28 → 30
  // 地址最多 3 行（长地址宁可多一行也不把城市、邮编截掉）
  const addr = address ? addressLines(address, R, ADDR, isC ? colw - 80 : colw, 3) : [];
  const infoH = lay === 'b_bigdate' ? 112 + 18 + 44 + addr.length * 40 : lay === 'a_leftcode' ? 60 + 52 + 16 + 44 + addr.length * 38 : 52 + 52 + 16 + 44 + addr.length * 38;
  const infoTop = bottom - Math.max(infoH, QS + 40);
  const ruleY = infoTop - 28;
  const full = isC ? W - 2 * 48 - 88 : W - 2 * M;
  const themeLines = t.theme ? wrapLines(t.theme, B, 46, full, 0.02, 2) : [];
  const guestFit = t.guest ? fitOne(t.guest, R, 30, 26, full, 0.02) : null;
  const hasTheme = themeLines.length > 0 || !!guestFit;
  const th = hasTheme ? (t.themeLabel ? 40 : 0) + themeLines.length * 60 + (guestFit ? (themeLines.length ? 10 : 0) + 40 : 0) : 0;
  const themeTop = ruleY - 26 - th;
  const zoneTop = (hasTheme ? themeTop : ruleY) - 48;

  // 托底：A / B 版式同色渐变（上沿往上 120 开始，到上沿往下 70 实到 93%）；C 白色浮卡
  const bg = `data:image/jpeg;base64,${(await sharp(o.image).resize(W, H, { fit: 'fill' }).jpeg({ quality: 92 }).toBuffer()).toString('base64')}`;
  const under: JSX.Element[] = [];
  if (!isC) {
    const y0 = zoneTop - 120;
    const y1 = zoneTop + 70;
    under.push(<div key="fade" style={{ display: 'flex', position: 'absolute', left: 0, top: 0, width: W, height: H }}>{vGradient(y0, y1, st.plate!, (y) => 0.93 * smooth(Math.min(1, (y - y0) / (y1 - y0))))}<div style={{ position: 'absolute', left: 0, top: y1, width: W, height: H - y1, display: 'flex', background: rgba(st.plate!, 0.93) }} /></div>);
  } else {
    under.push(<div key="card" style={{ position: 'absolute', left: 48, top: zoneTop, width: W - 96, height: BAR_Y - 20 - zoneTop, borderRadius: 32, background: 'rgba(255,255,255,0.949)', boxShadow: '0 12px 40px rgba(15,31,51,0.18)', display: 'flex' }} />);
  }

  // 程序标题（A：深蓝托底＋金字居中；C：浅色托底＋深蓝字左对齐）
  // 大标题（指令 128；标题参数.md v2）：程序画，不画死在底图里。文字 = info.bigTitle（活动标题；超过 12 字用分类名；「｜」手动断行）。
  // 底图上已经画了标题字的老素材（fill_opts.painted）不再叠一层。
  const bt = o.opts?.painted ? '' : t.bigTitle;
  // 标题字体（指令 130）：模板 fill_opts.titleFont 指定；没指定时 A 方向用思源宋体 Black，其他用思源黑体 Bold
  const tf: TitleFont = o.opts?.titleFont ?? (pal === 'A' ? 'serif' : 'sans');
  const sf0 = bt && tf !== 'sans' ? await serifFonts() : null;
  // 标题里有宋体子集没有的字（生僻字，如「喆」「犇」）：整行改用黑体，不混排两套字（东哥视角替代审查：混排像打错字贴上去的）
  const sf = sf0 && Array.from(bt).every((ch) => /\s/.test(ch) || (tf === 'serif' ? sf0.mBlack : sf0.mBold).has(ch.codePointAt(0)!)) ? sf0 : null;
  const TF: Face = sf ? { m: tf === 'serif' ? sf.mBlack : sf.mBold, bold: true, fb: F.mb } : B;
  const serif = !!sf;
  if (sf) serifUsed = { data: tf === 'serif' ? sf.black : sf.bold, weight: tf === 'serif' ? 900 : 700 };
  if (bt) {
    const { lines, size: sz } = titleLines(bt, TF, serif ? 0.06 : TTRACK);
    const track = serif ? 0.06 : TTRACK;
    const lh = Math.round(sz * (1 + TGAP));
    // 「国」字形上下沿（距字的 la 顶）：黑体 0.35 / 1.26 em，宋体 0.30 / 1.26 em（按字形实测）
    const g1 = (serif ? 0.3 : 0.35) * sz;
    const g3 = 1.26 * sz;
    const blockH = (lines.length - 1) * lh + (g3 - g1);
    const top = TZONE[0] + Math.round((TZONE[1] - TZONE[0] - blockH) / 2 - g1);
    const lhPx = (TF.m.ascent + TF.m.descent) * sz;
    const PAD = 64; // 暖光、投影的模糊不被裁成方框：四周留白
    // 宋体：子集里没有的字由 NotoSansSC 顶上（字体列表里排第二）
    const fam = serif ? { fontFamily: 'NotoSerifSC, NotoSansSC', fontWeight: tf === 'serif' ? 900 : 700 } : { fontFamily: 'NotoSansSC', fontWeight: 700 };
    const lineBox = (line: string, y: number, extra: Record<string, unknown>) => {
      const w = tw(TF, line, sz, track);
      return (
        <div key={k++} style={{ position: 'absolute', left: Math.round(W / 2 - w / 2) - PAD, top: y - PAD, padding: PAD, display: 'flex' }}>
          <div style={{ display: 'flex', height: Math.round(lhPx), lineHeight: `${lhPx}px`, whiteSpace: 'pre', ...fam, fontSize: sz, letterSpacing: track * sz, ...extra }}>{line}</div>
        </div>
      );
    };
    if (isC) {
      // C（浅底）：浅色托底（y 0–440，250 起渐隐），深蓝黑体居中＋柔和投影，下面一条松石绿短线
      under.push(<div key="tplate" style={{ display: 'flex', position: 'absolute', left: 0, top: 0, width: W, height: 440 }}>{vGradient(0, 440, '#FAF8F3', (y) => 0.78 * smooth(1 - Math.max(0, (y - 250) / 190)), 16)}</div>);
      lines.forEach((line, i) => els.push(lineBox(line, top + i * lh, { color: NAVY, textShadow: '0 5px 8px rgba(15,31,51,0.28)' })));
      const yl = top + (lines.length - 1) * lh + Math.round(g3) + 22;
      els.push(<div key={k++} style={{ position: 'absolute', left: W / 2 - 60, top: yl, width: 120, height: 3, background: TEAL, display: 'flex' }} />);
    } else {
      // A / D 深蓝托底、B 深红托底：y 0 处 42%，到 y 430 渐隐到 0
      const scrim = pal === 'B' ? '#460C0C' : '#0A1424';
      under.push(<div key="tplate" style={{ display: 'flex', position: 'absolute', left: 0, top: 0, width: W, height: 430 }}>{vGradient(0, 430, scrim, (y) => 0.42 * smooth(1 - y / 430), 16)}</div>);
      // 宋体横细竖粗，描边、外圈、投影都收一点，细笔画不糊
      const st2 = serif ? Math.max(1, Math.round((1.4 * sz) / 140)) : Math.max(1, Math.round((2 * sz) / 140));
      const ring = (r: number, c: string) => [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]].map(([dx, dy]) => `${dx * r}px ${dy * r}px 0 ${c}`);
      // 金字形上下沿在行框里的位置（渐变按「国」字上下沿 0–1）
      const at = (r: number) => `${(((g1 + (g3 - g1) * r) / lhPx) * 100).toFixed(1)}%`;
      lines.forEach((line, i) => {
        const y = top + i * lh;
        // 底层：细描边（深金棕）→ 亮金外圈 → 投影 → 身后暖光（text-shadow 列表里越靠前越在上）
        els.push(lineBox(line, y, {
          color: 'rgb(92,60,20)',
          textShadow: (serif
            ? [...ring(st2, 'rgb(92,60,20)'), ...ring(st2 + 1, 'rgba(255,236,190,0.85)'), '0 4px 6px rgba(5,10,20,0.6)', '0 0 14px rgba(201,165,103,0.16)']
            : [...ring(st2, 'rgb(92,60,20)'), ...ring(st2 + 1, 'rgb(255,236,190)'), '0 6px 9px rgba(5,10,20,0.55)', '0 0 18px rgba(201,165,103,0.18)']).join(', ')
        }));
        // 字面：竖向五段金渐变
        els.push(lineBox(line, y, {
          color: 'transparent', backgroundClip: 'text',
          backgroundImage: `linear-gradient(180deg, rgb(255,241,200) ${at(0)}, rgb(233,200,128) ${at(0.38)}, rgb(196,150,72) ${at(0.62)}, rgb(150,104,40) ${at(0.82)}, rgb(214,176,108) ${at(1)})`
        }));
        // 斜面：上沿一道亮边、下沿一道暗边（只在字形内）
        els.push(lineBox(line, y, {
          color: 'transparent', backgroundClip: 'text',
          backgroundImage: `linear-gradient(180deg, rgba(255,246,214,0.75) ${at(0)}, rgba(255,246,214,0) ${at(0.08)}, rgba(110,72,24,0) ${at(0.92)}, rgba(110,72,24,0.45) ${at(1)})`
        }));
      });
      const yl = top + (lines.length - 1) * lh + Math.round(g3) + 22;
      const uc = pal === 'B' ? PALE_GOLD : '#C8473A';
      els.push(<div key={k++} style={{ position: 'absolute', left: W / 2 - 60, top: yl, width: 120, height: 3, background: uc, display: 'flex' }} />);
    }
  }

  // 本期主题块
  const tx0 = isC ? 48 + 44 : M;
  if (hasTheme) {
    let y = themeTop;
    if (t.themeLabel) {
      const label = en ? 'TOPIC' : '本期主题';
      if (st.accent) {
        els.push(<div key={k++} style={{ position: 'absolute', left: tx0, top: y + 11, width: 28, height: 4, background: st.accent, display: 'flex' }} />);
        T(tx0 + 40, y, label, R, 24, st.label, 0.12);
      } else T(tx0, y, label, R, 24, st.label, 0.12);
      y += 40;
    }
    for (const l of themeLines) {
      T(tx0, y, l, B, 46, st.ink, 0.02);
      y += 60;
    }
    if (guestFit) {
      if (themeLines.length) y += 10;
      T(tx0, y, guestFit.text, R, guestFit.size, st.sub, 0.02);
    }
  }
  // 分隔线（B 版式正中一个小菱形）
  const ruleX1 = isC ? W - 48 - 44 : qx + QS;
  els.push(<div key={k++} style={{ position: 'absolute', left: tx0, top: ruleY - 1, width: ruleX1 - tx0, height: 2, background: st.rule, display: 'flex' }} />);
  if (lay === 'b_bigdate') {
    const cx = (tx0 + qx + QS) / 2;
    els.push(<div key={k++} style={{ position: 'absolute', left: cx - 5, top: ruleY - 5, width: 10, height: 10, background: st.accent ?? st.rule, transform: 'rotate(45deg)', display: 'flex' }} />);
  }

  // 日期 / 时间 / 地点 / 地址
  let y = infoTop;
  let tx = tx0;
  if (lay === 'a_leftcode') {
    T(tx, y, t.date, B, 48, st.ink, 0.02); y += 60;
    T(tx, y, t.time, R, 40, st.ink, 0.02); y += 52 + 16;
  } else if (lay === 'b_bigdate') {
    T(tx, y - 18, t.dateBig, B, 112, PALE_GOLD, -0.02);
    const bx = tx + tw(B, t.dateBig, 112, -0.02) + 28;
    els.push(<div key={k++} style={{ position: 'absolute', left: bx - 15, top: y + 8, width: 2, height: 96, background: st.rule, display: 'flex' }} />);
    T(bx + 6, y + 6, (t.year ? `${t.year} · ` : '') + t.weekday, B, 36, st.ink, 0.04);
    const tm = fitOne(t.time, R, 34, 28, qx - 40 - (bx + 6), 0.02);
    T(bx + 6, y + 56, tm.text, R, tm.size, st.ink, 0.02);
    y += 112 + 18;
  } else {
    const s = 30;
    const ic = (kind: 'cal' | 'clock' | 'pin', iy: number) => els.push(<div key={k++} style={{ position: 'absolute', left: tx, top: iy, width: s, height: s, display: 'flex' }}>{icon(kind, s, TEAL)}</div>);
    ic('cal', y + 9); T(tx + 50, y, t.date, B, 40, st.ink, 0.02); y += 52;
    ic('clock', y + 9); T(tx + 50, y, t.time, R, 36, st.ink, 0.02); y += 52 + 16;
    ic('pin', y + 8);
    tx = tx + 50;
  }
  const pf = fitOne(place, B, 34, 30, colw - (isC ? 50 : 0), 0.02);
  T(tx, y, pf.text, B, pf.size, st.ink, 0.02); y += 44;
  for (const l of addr) { T(tx, y, l, R, ADDR, isC ? st.sub : st.ink, 0.01); y += 40; }

  // 码卡＋「扫码报名」
  const qy = infoTop - 6;
  // 码统一转成不透明 PNG 再放（小程序码是带透明通道的圆形图）
  const qrUri = `data:image/png;base64,${(await sharp(o.qr).flatten({ background: '#FFFFFF' }).resize(QS - 24, QS - 24).png().toBuffer()).toString('base64')}`;
  const border = st.qrBorder ? `2px solid ${st.qrBorder}` : `1px solid ${LINE}`;
  els.push(
    <div key={k++} style={{ position: 'absolute', left: qx, top: qy, width: QS, height: QS, borderRadius: 16, background: '#FFFFFF', border, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <img src={qrUri} width={QS - 24} height={QS - 24} />
    </div>
  );
  if (en) Tc(qx + QS / 2, qy + QS + 12, 'SCAN TO REGISTER', R, 22, isC ? NAVY : st.ink, 0.06);
  else Tc(qx + QS / 2, qy + QS + 12, '扫码报名', R, 24, isC ? NAVY : st.ink, 0.2);

  // 底部主办方条
  els.push(<div key={k++} style={{ position: 'absolute', left: 0, top: BAR_Y, width: W, height: BAR_H, background: st.bar, display: 'flex' }} />);
  if (st.barLine) els.push(<div key={k++} style={{ position: 'absolute', left: 0, top: BAR_Y - 1, width: W, height: 2, background: st.barLine, display: 'flex' }} />);
  const LS = 72;
  const logo = t.logo ?? (SAREC_NAMES.includes(t.organizer) ? await sarecBadge().catch(() => null) : null);
  els.push(
    <div key={k++} style={{ position: 'absolute', left: M, top: BAR_Y + (BAR_H - LS) / 2, width: LS, height: LS, borderRadius: LS / 2, background: '#FFFFFF', overflow: 'hidden', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      {logo
        ? <img src={`data:image/png;base64,${logo.toString('base64')}`} width={LS} height={LS} style={{ borderRadius: LS / 2 }} />
        : <div style={{ display: 'flex', fontFamily: 'NotoSansSC', fontWeight: 700, fontSize: 34, color: st.bar }}>{Array.from(t.organizer || '办')[0]}</div>}
    </div>
  );
  const ox = M + LS + 20;
  T(ox, BAR_Y + 22, en ? 'HOSTED BY' : '主办', R, 22, st.barLabel, 0.12);
  const enW = t.organizerEn ? tw(R, t.organizerEn, 18, 0.12) : 0;
  const of = fitOne(t.organizer, B, 32, 26, Math.min(560, W - M - ox - (enW ? enW + 32 : 0)), 0.06);
  T(ox, BAR_Y + 52, of.text, B, of.size, st.barInk, 0.06);
  if (t.organizerEn) T(W - M - enW, BAR_Y + (BAR_H - 24) / 2, t.organizerEn, R, 18, st.barLabel, 0.12);

  // 「AI生成」小章：位置、字高照全局设置（右上，≥ 最短边 5%）；下面两个角会压到主办方条，换到同侧上角。颜色一律深蓝底金字金边
  const cfg = o.badge ?? AI_BADGE_DEFAULT;
  const want = o.badgePos === 'tl' || o.badgePos === 'tr' ? o.badgePos : cfg.pos === 'tl' || cfg.pos === 'bl' ? 'tl' : 'tr';
  const bp = await planBadge({ cfg: { ...cfg, style: 'seal' }, img: o.image, cw: W, ch: H, place: want as BadgePlace, box: null, bar: null });
  const badge = bp ? { ...bp, bg: 'rgba(15,31,51,0.86)', color: '#EBC873', border: `${Math.max(2, Math.round(bp.fs * 0.045))}px solid rgba(222,186,104,0.95)`, radius: Math.round(bp.h * 0.12) } : null;

  const res = new ImageResponse(
    (
      <div style={{ width: W, height: H, display: 'flex', position: 'relative', fontFamily: 'NotoSansSC' }}>
        <img src={bg} width={W} height={H} style={{ position: 'absolute', left: 0, top: 0, width: W, height: H }} />
        {under}
        {els}
        <div style={{ display: 'flex', position: 'absolute', left: 0, top: 0, width: W, height: H, fontWeight: 700 }}><AiBadge p={badge} /></div>
      </div>
    ),
    {
      width: W, height: H,
      fonts: [
        ...(serifUsed ? [{ name: 'NotoSerifSC', data: serifUsed.data, weight: serifUsed.weight, style: 'normal' as const }] : []),
        { name: 'NotoSansSC', data: F.r, weight: 400, style: 'normal' },
        { name: 'NotoSansSC', data: F.b, weight: 700, style: 'normal' }
      ]
    }
  );
  return Buffer.from(await res.arrayBuffer());
}

/** 线性小图标（日历 / 钟 / 定位），3px 线宽，和 填字.py 的 icon() 同一个画法 */
function icon(kind: 'cal' | 'clock' | 'pin', s: number, c: string) {
  const sw = 3;
  if (kind === 'cal') {
    return (
      <svg width={s} height={s} viewBox={`0 0 ${s} ${s}`}>
        <rect x={sw / 2} y={s * 0.14 + sw / 2} width={s - sw} height={s * 0.86 - sw} rx={s * 0.14} fill="none" stroke={c} strokeWidth={sw} />
        <line x1={0} y1={s * 0.38} x2={s} y2={s * 0.38} stroke={c} strokeWidth={sw} />
        <line x1={s * 0.3} y1={0} x2={s * 0.3} y2={s * 0.26} stroke={c} strokeWidth={sw} />
        <line x1={s * 0.7} y1={0} x2={s * 0.7} y2={s * 0.26} stroke={c} strokeWidth={sw} />
      </svg>
    );
  }
  if (kind === 'clock') {
    return (
      <svg width={s} height={s} viewBox={`0 0 ${s} ${s}`}>
        <circle cx={s / 2} cy={s / 2} r={s / 2 - sw / 2} fill="none" stroke={c} strokeWidth={sw} />
        <polyline points={`${s / 2},${s * 0.22} ${s / 2},${s / 2} ${s * 0.72},${s * 0.62}`} fill="none" stroke={c} strokeWidth={sw} strokeLinejoin="round" strokeLinecap="round" />
      </svg>
    );
  }
  return (
    <svg width={s} height={s} viewBox={`0 0 ${s} ${s}`}>
      <ellipse cx={s / 2} cy={s * 0.38} rx={s * 0.38 - sw / 2} ry={s * 0.38 - sw / 2} fill="none" stroke={c} strokeWidth={sw} />
      <polygon points={`${s * 0.22},${s * 0.6} ${s / 2},${s - sw / 2} ${s * 0.78},${s * 0.6}`} fill="none" stroke={c} strokeWidth={sw} strokeLinejoin="round" />
      <circle cx={s / 2} cy={s * 0.38} r={s * 0.12} fill="none" stroke={c} strokeWidth={sw} />
    </svg>
  );
}
