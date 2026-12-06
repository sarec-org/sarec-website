/* eslint-disable @next/next/no-img-element, jsx-a11y/alt-text -- 这里的 <img> 是给 next/og 出图用的，不是网页 */
/**
 * 周五会「嘉宾海报」（指令 133）：照东哥自己的周五海报（海报模板库/重做/东哥参考_1125/11_公开课_SAREC.jpg）的结构，全部程序排版，
 * 不用 AI 底图，所以不加「AI生成」小章。版式名 sarec_lecture。
 * 从上到下：深蓝顶栏（系列名 / 大标题 / 英文副标题 / 金线 / 副标题）→ 白底嘉宾卡 1–3 位并排（照片方形圆角、深蓝细框、姓名条、
 * 「嘉宾 / 主讲 / 主持」金色小标签、各自的分享题目两行内）→ 红色横幅（默认「火热报名中 · 扫码加入」）→ 带图标的信息行
 * （对象、日期含星期和时间、地点两行、联系电话）→ 深蓝底栏（商会 logo、商会名、口号、报名码「扫码报名」）。
 * 配色：商会深蓝＋金＋一点红（原海报的配色）。宽 1080，高按内容（最少 1920）。
 * 照片：按上 1/3 居中裁成框的比例（没有人脸检测库）；没传照片画姓名首字。
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { ImageResponse } from 'next/og';
import sharp from 'sharp';
import { measure } from './fontMetrics';
import { fitOne, fonts, serifFonts, timeText, wrapLines, type Face } from './posterFill';

const W = 1080;
const NAVY = '#12336B';
const BAND1 = '#1F4C91';
const BAND2 = '#123A78';
const GOLD = '#E8B740';
const GOLD_LINE = '#E2A92F';
const RED = '#C23E2B';
const INK = '#1D2B45';
const ICON_BG = '#1E56B0';

export type LectureGuest = { name: string; tag: string; topic: string; photo: Buffer | null };
export type LectureInfo = {
  series: string; title: string; titleEn: string; subtitle: string;
  guests: LectureGuest[];
  banner: string;
  audience: string; date: string; place: string[]; phone: string;
  orgName: string; orgEn: string; slogan: string; qrCaption: string;
  /** 1.7.5 主办方活动（指令 144 ④）：底栏左边的 logo。不给（undefined）= 商会 logo（周五会）；null = 主办方没传 logo，画主办方名字的第一个字 */
  orgLogo?: Buffer | null;
};

const WK = ['日', '一', '二', '三', '四', '五', '六'];
/** 「2026 年 8 月 14 日（星期五） 下午 2:00 – 5:00」 */
export function lectureDate(start: Date, end: Date | null, tz: string): string {
  const p = new Intl.DateTimeFormat('en-US', { timeZone: tz, year: 'numeric', month: 'numeric', day: 'numeric', weekday: 'short' }).formatToParts(new Date(start));
  const g = (k: string) => p.find((x) => x.type === k)?.value ?? '';
  const wk = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(g('weekday'));
  return `${g('year')} 年 ${g('month')} 月 ${g('day')} 日（星期${WK[wk]}）  ${timeText(start, end, tz, 'zh')}`;
}
/** 地点两行：有场地名就「场地名 / 地址」，没有就把地址在第一个逗号后断开 */
export function lecturePlace(name: string, address: string): string[] {
  const n = name.trim();
  const a = address.trim();
  if (n && a) return [n, a];
  const s = n || a;
  const i = s.indexOf(', ');
  return i > 0 ? [s.slice(0, i + 1), s.slice(i + 2)] : [s];
}

/** 照片裁成 w×h：取图的中间、偏上（上 1/3 居中，人脸一般在这儿） */
async function cropPhoto(buf: Buffer, w: number, h: number): Promise<string> {
  // 先按 EXIF 转正，再量宽高
  const upright = await sharp(buf, { failOn: 'none' }).rotate().toBuffer();
  const m = await sharp(upright).metadata();
  const iw = m.width ?? w;
  const ih = m.height ?? h;
  const ar = w / h;
  let cw = iw;
  let ch = Math.round(iw / ar);
  if (ch > ih) { ch = ih; cw = Math.round(ih * ar); }
  const left = Math.round((iw - cw) / 2);
  const top = Math.round((ih - ch) * 0.25);
  const out = await sharp(upright).extract({ left, top, width: cw, height: ch }).resize(w * 2, h * 2).jpeg({ quality: 88 }).toBuffer();
  return `data:image/jpeg;base64,${out.toString('base64')}`;
}

let logoCache: Promise<Buffer> | null = null;
const logo = () => (logoCache ??= readFile(path.join(process.cwd(), 'lib/org/fonts/sarec-logo-480.png')).catch((e) => { logoCache = null; throw e; }));

export async function renderLecturePoster(info: LectureInfo, qr: Buffer): Promise<Buffer> {
  const F = await fonts();
  const S = await serifFonts();
  const R: Face = { m: F.mr, bold: false };
  const B: Face = { m: F.mb, bold: true };
  // 宋体子集没有的字（生僻字）量宽回退黑体；出图时字体列表里黑体排后面顶上
  const SB: Face = { m: S.mBold, bold: true, fb: F.mb };
  const SK: Face = { m: S.mBlack, bold: true, fb: F.mb };
  const els: JSX.Element[] = [];
  let k = 0;
  const lhOf = (f: Face, size: number) => (f.m.ascent + f.m.descent) * size;
  /** 一行字：y 是字的上沿（基线 = y + 上升）；align c 居中于 x，l 左对齐 */
  const T = (x: number, y: number, text: string, f: Face, size: number, color: string, o: { track?: number; align?: 'c' | 'l'; family?: string; weight?: number } = {}) => {
    const lh = lhOf(f, size);
    const tw = measureW(f, text, size, o.track ?? 0);
    const left = o.align === 'c' ? x - tw / 2 : x;
    els.push(
      <div key={k++} style={{ position: 'absolute', left, top: y, height: Math.round(lh), lineHeight: `${lh}px`, display: 'flex', whiteSpace: 'pre', fontFamily: o.family ?? 'NotoSansSC', fontWeight: o.weight ?? (f.bold ? 700 : 400), fontSize: size, color, ...(o.track ? { letterSpacing: o.track * size } : {}) }}>{text}</div>
    );
  };
  const box = (s: Record<string, unknown>, child?: JSX.Element | JSX.Element[] | null) => els.push(<div key={k++} style={{ position: 'absolute', display: 'flex', ...s }}>{child}</div>);

  // ── 顶栏 ──
  let y = 96;
  const bg: JSX.Element[] = [];
  if (info.series) {
    const s = fitOne(info.series, SB, 30, 22, 920, 0.16);
    T(W / 2, y, s.text, SB, s.size, GOLD, { track: 0.16, align: 'c', family: 'NotoSerifSC, NotoSansSC', weight: 700 });
    y += Math.round(s.size * 1.9);
  }
  // 大标题：宋体特粗，一行放得下最大 96；放不下两行（最小 60）
  const tSize1 = Math.min(96, Math.floor(920 / Math.max(1e-6, measureW(SK, info.title, 1, 0.02))));
  const tLines = tSize1 >= 64 ? [info.title] : wrapLines(info.title, SK, 80, 920, 0.02, 2);
  const tSize = tSize1 >= 64 ? tSize1 : Math.max(56, Math.min(80, Math.floor(920 / Math.max(...tLines.map((l) => measureW(SK, l, 1, 0.02))))));
  for (const l of tLines) {
    T(W / 2, y, l, SK, tSize, '#FFFFFF', { track: 0.02, align: 'c', family: 'NotoSerifSC, NotoSansSC', weight: 900 });
    y += Math.round(tSize * 1.25);
  }
  y += 22;
  if (info.titleEn) {
    const e = fitOne(info.titleEn, SB, 30, 22, 920, 0.02);
    T(W / 2, y, e.text, SB, e.size, '#D8E2F2', { track: 0.02, align: 'c', family: 'NotoSerifSC, NotoSansSC', weight: 700 });
    y += Math.round(e.size * 1.7);
  }
  y += 18;
  box({ left: W / 2 - 70, top: y, width: 140, height: 4, background: GOLD_LINE });
  y += 30;
  if (info.subtitle) {
    const s = fitOne(info.subtitle, R, 27, 22, 960, 0.02);
    T(W / 2, y, s.text, R, s.size, '#FFFFFF', { track: 0.02, align: 'c' });
    y += Math.round(s.size * 1.6);
  }
  const bandBottom = Math.max(440, y + 36);
  bg.push(<div key="band" style={{ position: 'absolute', left: 0, top: 0, width: W, height: bandBottom, display: 'flex', backgroundImage: `linear-gradient(165deg, ${BAND1} 0%, ${BAND2} 62%, #0F3068 100%)` }} />);
  // 光感：右上一团很淡的亮光（程序画，不用图片）
  bg.push(<div key="tex" style={{ position: 'absolute', left: 0, top: 0, width: W, height: bandBottom, display: 'flex', backgroundImage: 'radial-gradient(circle at 82% 0%, rgba(255,255,255,0.14), rgba(255,255,255,0) 55%)' }} />);

  // ── 嘉宾卡 ──
  y = bandBottom + 62;
  const n = info.guests.length;
  if (n) {
    // 指令 135：最多 6 位。1–3 人一排（和以前一模一样）；4 人 2×2；5 人上 3 下 2（下排居中）；6 人 3×2。
    // 4–6 人的卡片和 3 人时同一个尺寸（照片边长 = 3 人时的 100%），海报按行数自动加长。
    const m = Math.min(n, 3); // 卡片尺寸按「一排几个」的 3 人规格
    const rowsSpec = n <= 3 ? [n] : n === 4 ? [2, 2] : n === 5 ? [3, 2] : [3, 3];
    const cw = m === 1 ? 460 : m === 2 ? 420 : 292;
    const ph = Math.round(cw * 0.87);
    const barH = m === 3 ? 56 : 62;
    const nameSize = m === 3 ? 30 : 34;
    const topicSize = m === 3 ? 21 : 23;
    const topicLH = Math.round(topicSize * 1.5);
    let gi = 0;
    for (let ri = 0; ri < rowsSpec.length; ri++) {
      const rn = rowsSpec[ri];
      const gap = n <= 3 ? (n === 1 ? 0 : n === 2 ? 80 : 30) : rn === 2 ? 80 : 30;
      const x0 = Math.round((W - (cw * rn + gap * (rn - 1))) / 2);
      for (let i = 0; i < rn; i++) {
        const g = info.guests[gi++];
        const x = x0 + i * (cw + gap);
        const img = g.photo ? await cropPhoto(g.photo, cw - 8, ph - 4).catch(() => null) : null;
        // 照片框：深蓝细框、方形圆角；照片在上，姓名条在下
        box({ left: x, top: y, width: cw, height: ph + barH, borderRadius: 14, background: NAVY, boxShadow: '0 10px 26px rgba(18,51,107,0.18)', flexDirection: 'column', overflow: 'hidden', padding: 4 },
          img
            ? <img src={img} width={cw - 8} height={ph - 4} style={{ borderRadius: 10 }} />
            : <div style={{ width: cw - 8, height: ph - 4, borderRadius: 10, display: 'flex', alignItems: 'center', justifyContent: 'center', backgroundImage: 'linear-gradient(160deg, #24508F, #12336B)' }}>
                <div style={{ display: 'flex', fontFamily: 'NotoSerifSC, NotoSansSC', fontWeight: 900, fontSize: Math.round(cw * 0.36), color: GOLD }}>{Array.from(g.name || '嘉')[0]}</div>
              </div>);
        const nm = fitOne(g.name, B, nameSize, 22, cw - 24, 0.04);
        T(x + cw / 2, y + ph + Math.round((barH + 4 - lhOf(B, nm.size)) / 2), nm.text, B, nm.size, '#FFFFFF', { track: 0.04, align: 'c' });
        // 小标签（金色胶囊）
        const tagW = 92;
        const tagY = y + ph + barH + 22;
        box({ left: x + cw / 2 - tagW / 2, top: tagY, width: tagW, height: 34, borderRadius: 17, background: GOLD_LINE });
        T(x + cw / 2, tagY + Math.round((34 - lhOf(B, 19)) / 2), g.tag || '嘉宾', B, 19, '#FFFFFF', { track: 0.1, align: 'c' });
        // 分享题目：两行内（超出省略），居中
        // 题目两行：写了「｜」按它断；有「：」就在冒号处分成主题 / 副题两行（像原海报「青年公寓 / AI 时代单身人士的美好家园」）；否则自动断
        const tl = topicLines(g.topic, R, topicSize, cw - (m === 3 ? 28 : 8));
        tl.forEach((l, j) => T(x + cw / 2, tagY + 34 + 18 + j * topicLH, l, R, topicSize, INK, { track: 0.01, align: 'c' }));
      }
      y += ph + barH + 22 + 34 + 18 + topicLH * 2 + 22;
      if (ri < rowsSpec.length - 1) y += 26; // 两排之间多留一点
    }
    if (n > 3) y += 14; // 两排时和下面红色横幅多隔一点
  }

  // ── 红色横幅 ──
  const bnH = 72;
  box({ left: 80, top: y, width: W - 160, height: bnH, borderRadius: bnH / 2, backgroundImage: `linear-gradient(180deg, #CF4A33, ${RED})`, boxShadow: '0 8px 20px rgba(194,62,43,0.28)' });
  // 「·」前后的空格去掉（字距已经拉开，再加空格中间会空一大截）
  const bn = fitOne((info.banner || '火热报名中 · 扫码加入').replace(/\s*[·•・]\s*/g, '·'), B, 40, 28, W - 240, 0.22);
  T(W / 2, y + Math.round((bnH - lhOf(B, bn.size)) / 2), bn.text, B, bn.size, '#FFFFFF', { track: 0.22, align: 'c' });
  y += bnH + 50;

  // ── 信息行（带图标）──
  const rows: [Icon, string, string[]][] = [];
  if (info.audience) rows.push(['people', '对象：', wrapLines(info.audience, R, 29, 660, 0.01, 2)]);
  rows.push(['cal', '日期：', [info.date]]);
  if (info.place.length) rows.push(['pin', '地点：', info.place.slice(0, 2)]);
  if (info.phone) rows.push(['phone', '联系：', [info.phone]]);
  for (const [ic, label, vals] of rows) {
    const rowH = Math.max(64, vals.length * 44);
    box({ left: 104, top: y + Math.round((rowH - 64) / 2) - 2, width: 64, height: 64, borderRadius: 32, background: ICON_BG, alignItems: 'center', justifyContent: 'center' }, icon(ic));
    T(200, y + Math.round((Math.min(rowH, 64) - lhOf(B, 30)) / 2) - (vals.length > 1 ? 0 : 0), label, B, 30, NAVY);
    vals.forEach((v, j) => {
      const f = fitOne(v, R, 29, 22, 680, 0.01);
      T(310, y + (vals.length > 1 ? j * 44 : Math.round((64 - lhOf(R, f.size)) / 2)), f.text, R, f.size, '#2A3547', { track: 0.01 });
    });
    y += rowH + 22;
  }

  // ── 底栏 ──
  // 主办方活动（orgLogo 给了）信息行一般只有日期、地点：不撑到周五会的最小高度，免得中间空一大块
  const fTop = Math.max(y + 28, info.orgLogo !== undefined ? 1240 : 1578);
  const H = fTop + 372;
  const foot: JSX.Element[] = [];
  foot.push(<div key="foot" style={{ position: 'absolute', left: 0, top: fTop, width: W, height: H - fTop, display: 'flex', backgroundImage: `linear-gradient(180deg, ${BAND2}, #0E2C5F)` }} />);
  const ownLogo = info.orgLogo ? await sharp(info.orgLogo, { failOn: 'none' }).rotate().flatten({ background: '#FFFFFF' }).resize(456, 456, { fit: 'contain', background: '#FFFFFF' }).png().toBuffer().catch(() => null) : null;
  const lg = info.orgLogo === undefined ? `data:image/png;base64,${(await logo()).toString('base64')}` : ownLogo ? `data:image/png;base64,${ownLogo.toString('base64')}` : null;
  box({ left: 84, top: fTop + 46, width: 250, height: 250, borderRadius: 10, background: '#FFFFFF', alignItems: 'center', justifyContent: 'center' },
    lg ? <img src={lg} width={228} height={228} />
      : <div style={{ display: 'flex', fontFamily: 'NotoSerifSC, NotoSansSC', fontWeight: 900, fontSize: 132, color: NAVY }}>{Array.from(info.orgName || '办')[0]}</div>);
  box({ left: 392, top: fTop + 66, width: 1, height: 210, background: 'rgba(255,255,255,0.22)' });
  const cx = 560;
  if (info.orgLogo !== undefined) {
    // 主办方活动：上面一行小字「主办方」，下面主办方名字（最多两行），整块在底栏里上下居中
    const nl = wrapLines(info.orgName || '主办方', SB, 36, 300, 0.04, 2);
    const top = fTop + 168 - Math.round((34 + 14 + nl.length * 52) / 2);
    T(cx, top, '主办方', R, 24, GOLD, { track: 0.3, align: 'c' });
    nl.forEach((l, j) => T(cx, top + 48 + j * 52, l, SB, 36, '#FFFFFF', { track: 0.04, align: 'c', family: 'NotoSerifSC, NotoSansSC', weight: 700 }));
  } else {
    const on = fitOne(info.orgName, SB, 38, 26, 300, 0.04);
    T(cx, fTop + 72, on.text, SB, on.size, '#FFFFFF', { track: 0.04, align: 'c', family: 'NotoSerifSC, NotoSansSC', weight: 700 });
  }
  if (info.orgEn) {
    const oe = fitOne(info.orgEn, R, 13, 10, 320, 0.1);
    T(cx, fTop + 134, oe.text, R, oe.size, 'rgba(255,255,255,0.62)', { track: 0.1, align: 'c' });
  }
  if (info.slogan) wrapLines(info.slogan, R, 21, 280, 0.02, 2).forEach((l, j) => T(cx, fTop + 182 + j * 34, l, R, 21, '#D7DEEA', { track: 0.02, align: 'c' }));
  const qs = 248;
  box({ left: 744, top: fTop + 46, width: qs, height: qs, borderRadius: 12, background: '#FFFFFF', alignItems: 'center', justifyContent: 'center' },
    <img src={`data:image/png;base64,${(await sharp(qr).flatten({ background: '#FFFFFF' }).resize(216, 216).png().toBuffer()).toString('base64')}`} width={216} height={216} />);
  T(744 + qs / 2, fTop + 46 + qs + 10, info.qrCaption || '扫码报名', B, 24, GOLD, { track: 0.08, align: 'c' });

  const res = new ImageResponse(
    (
      <div style={{ width: W, height: H, display: 'flex', position: 'relative', background: '#FFFFFF', fontFamily: 'NotoSansSC' }}>
        {bg}
        {foot}
        {els}
      </div>
    ),
    {
      width: W, height: H,
      fonts: [
        { name: 'NotoSerifSC', data: S.black, weight: 900, style: 'normal' },
        { name: 'NotoSerifSC', data: S.bold, weight: 700, style: 'normal' },
        { name: 'NotoSansSC', data: F.r, weight: 400, style: 'normal' },
        { name: 'NotoSansSC', data: F.b, weight: 700, style: 'normal' }
      ]
    }
  );
  return Buffer.from(await res.arrayBuffer());
}

const measureW = (f: Face, text: string, size: number, track: number) => measure(f.m, text, size, track, f.fb);

function topicLines(topic: string, f: Face, size: number, maxw: number): string[] {
  const t = (topic || '').trim();
  if (!t) return [];
  const m = /^(.{1,14}?)[｜|：:]\s*(.+)$/.exec(t);
  if (m) return [fitOne(m[1].trim(), f, size, size - 4, maxw, 0.01).text, fitOne(m[2].trim(), f, size, size - 4, maxw, 0.01).text];
  return wrapLines(t, f, size, maxw, 0.01, 2);
}

type Icon = 'people' | 'cal' | 'pin' | 'phone';
function icon(kind: Icon) {
  const c = '#FFFFFF';
  const sw = 3;
  const s = 34;
  if (kind === 'people') {
    return (
      <svg width={s} height={s} viewBox="0 0 34 34">
        <circle cx="12" cy="11" r="5" fill="none" stroke={c} strokeWidth={sw} />
        <circle cx="23" cy="11" r="5" fill="none" stroke={c} strokeWidth={sw} />
        <path d="M3 29c0-6 4-10 9-10s9 4 9 10M14 29c0-6 4-10 9-10s9 4 9 10" fill="none" stroke={c} strokeWidth={sw} strokeLinecap="round" />
      </svg>
    );
  }
  if (kind === 'cal') {
    return (
      <svg width={s} height={s} viewBox="0 0 34 34">
        <rect x="4" y="7" width="26" height="23" rx="4" fill="none" stroke={c} strokeWidth={sw} />
        <line x1="4" y1="14" x2="30" y2="14" stroke={c} strokeWidth={sw} />
        <line x1="11" y1="3" x2="11" y2="10" stroke={c} strokeWidth={sw} strokeLinecap="round" />
        <line x1="23" y1="3" x2="23" y2="10" stroke={c} strokeWidth={sw} strokeLinecap="round" />
      </svg>
    );
  }
  if (kind === 'pin') {
    return (
      <svg width={s} height={s} viewBox="0 0 34 34">
        <path d="M17 31c-6-8-10-13-10-18a10 10 0 0 1 20 0c0 5-4 10-10 18z" fill="none" stroke={c} strokeWidth={sw} strokeLinejoin="round" />
        <circle cx="17" cy="13" r="4" fill="none" stroke={c} strokeWidth={sw} />
      </svg>
    );
  }
  return (
    <svg width={s} height={s} viewBox="0 0 34 34">
      <path d="M8 4l5 1 2 7-3 3c2 4 5 7 9 9l3-3 7 2 1 5c-1 2-3 3-5 3C15 31 3 19 3 9c0-2 2-4 5-5z" fill="none" stroke={c} strokeWidth={sw} strokeLinejoin="round" />
    </svg>
  );
}
