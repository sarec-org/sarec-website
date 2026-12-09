/**
 * 指令 160：活动回顾「本场要点」＋ 回顾页 SEO 用的文字整理。纯函数，不连数据库、不调 AI，服务端和后台页面共用。
 *
 * 要点怎么来：
 *  - 后台「本场要点」框填过（event_recaps.highlights，非空）→ 用填的，原样（每条去掉首尾空白、最多 5 条）。
 *  - 没填 → 从已发布的回顾正文按规则抽：
 *      1. 先去掉带人数的句子（和回顾页同一条规则 stripCounts，人数不上官网）；
 *      2. 去掉只有「**」「#」之类符号的行、没有句号的短行（小标题、生成提示语那种，例如「300 字以内的活动回顾文章」）；
 *      3. 按 。！？；切句，去掉客套话（感谢、期待、欢迎、圆满结束、气氛热烈、搭建平台、持续关注……）和电话、费用、名额；
 *      4. 带内容词（探讨、聚焦、分享、讲解、分析、围绕、介绍、包括、指出……）的句子优先，按原文顺序取，最多 5 条；
 *      5. 不够 3 条再用活动简介里的句子补（同样过滤）；最后少于 2 条就不出「本场要点」这一块。
 *  - 句子太长（> 80 字）在 80 字内最后一个逗号处截断，补句号。
 */

const COUNT_WORDS = /(报名|到场|签到|参加|出席|来了|人次|位朋友|位嘉宾|名额)/;

/** 回顾页原有规则（指令 148）：带数字又带人数字样的句子不上官网。 */
export function stripCounts(text: string | null): string | null {
  if (!text) return text;
  const out = text
    .split(/\n/)
    .map((line) =>
      line
        .split(/(?<=[。！？!?；;])/)
        .filter((sen) => !(/\d/.test(sen) && COUNT_WORDS.test(sen)))
        .join('')
    )
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return out || null;
}

const PHONE = /(\+?1[\s-]?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}|\+\d{8,}/;
/** 公开文字（标题、描述、结构化数据）里不出现：人数 / 名额、电话、费用、报名事务。 */
const PRIVATE_BITS = /(名额|报名|到场|签到|人次|咨询[：:]|电话|微信号|免费参加|费用|收费|\$\s?\d|\d+\s*美元|\d+\s*元)/;
/** 整句不要：客套、通知、吃喝玩乐、平台套话。 */
const FLUFF = /(感谢|谢谢|期待|欢迎|敬请|第一时间|通知大家|相册|转发|查看照片|下一场|下次活动|未来的活动|持续关注|致力于|交流平台|联谊|晚餐|掼蛋|新老朋友|共同进步|再次相聚|浓厚兴趣|一致好评|收获满满|受益匪浅|轻松的氛围|拓展了.{0,6}人脉)/;
/** 逗号分句里不要的那一小段（整句其他部分留下）：「近日」「成功举办了…」「吸引了…」「现场气氛热烈」。 */
const FLUFF_CLAUSE = /^(近日|日前|此前|今天|昨天)$|成功举办|圆满(结束|落幕|举行)|吸引了|气氛(热烈|活跃)|现场气氛|座无虚席|反响热烈/;
const CONTENT = /(探讨|聚焦|分享|讲解|解读|分析|围绕|介绍|包括|指出|提出|阐述|剖析|梳理|讨论|带来|演示|案例|风险|趋势|策略|影响|机遇|机会|方法|建议|如何|为什么|实战)/;
const LEAD = /^(此外|同时|另外|随后|最后|其次|首先|然后|并且|而且|本次活动中|活动中|会上|现场)[，,、\s]*/;
const OPEN = '“「《（(【‘"';
const CLOSE = '”」》）)】’"';

/** 去掉 markdown 符号、全角空白，按行返回有内容的行；只有符号或「小标题」样子的短行丢掉。 */
function bodyLines(text: string): string[] {
  return text
    .split(/\n/)
    .map((l) => l.replace(/\*\*|__|^#+\s*|^[-*•·]\s+|^>\s*/g, '').replace(/[\u3000\s]+/g, ' ').trim())
    .filter((l) => l && /[A-Za-z0-9\u3400-\u9fff]/.test(l))
    .filter((l) => /[。！？!?；;]/.test(l) || l.length > 30);
}

/** 按 。！？；切句，引号 / 书名号 / 括号里面的问号不切。 */
function splitSentences(line: string): string[] {
  const out: string[] = [];
  let buf = '';
  let depth = 0;
  for (const ch of Array.from(line)) {
    buf += ch;
    if (ch === '"') depth = depth ? depth - 1 : depth + 1;
    else if (OPEN.includes(ch)) depth++;
    else if (CLOSE.includes(ch)) depth = Math.max(0, depth - 1);
    else if (!depth && /[。！？!?；;]/.test(ch)) { out.push(buf); buf = ''; }
  }
  if (buf.trim()) out.push(buf);
  return out;
}

/** 句子里逗号分开的小段，去掉套话那几段。 */
function dropFluffClauses(s: string): string {
  const end = /[。！？!?；;]$/.test(s) ? s.slice(-1) : '';
  const body = end ? s.slice(0, -1) : s;
  const parts: string[] = [];
  let buf = '';
  let depth = 0;
  for (const ch of Array.from(body)) {
    if (OPEN.includes(ch)) depth++;
    else if (CLOSE.includes(ch)) depth = Math.max(0, depth - 1);
    if (!depth && (ch === '，' || ch === ',')) { parts.push(buf); buf = ''; continue; }
    buf += ch;
  }
  parts.push(buf);
  const kept = parts.map((p) => p.trim()).filter((p) => p && !FLUFF_CLAUSE.test(p));
  return kept.length ? kept.join('，') + (end || '。') : '';
}

function sentences(text: string): string[] {
  const out: string[] = [];
  for (const line of bodyLines(text)) {
    for (const s of splitSentences(line)) {
      let t = s.trim().replace(/[；;]$/, '。');
      if (!t) continue;
      t = dropFluffClauses(t).replace(LEAD, '');
      if (!t || FLUFF.test(t)) continue;
      if (/^(探讨|聚焦|围绕|分享|解读)/.test(t)) t = '本场' + t;
      t = t.replace(/([？！?!][”」』"])。$/, '$1');
      if (!/[。！？!?][”」』"]?$/.test(t)) t += '。';
      out.push(t);
    }
  }
  return out;
}

function shorten(s: string, max = 80): string {
  if (s.length <= max) return s;
  const cut = s.slice(0, max);
  const i = Math.max(cut.lastIndexOf('，'), cut.lastIndexOf(','), cut.lastIndexOf('、'));
  return (i > 20 ? cut.slice(0, i) : cut.slice(0, max - 1)) + '。';
}

function usable(s: string): boolean {
  const core = s.replace(/[。！？!?]$/, '');
  if (core.length < 10) return false;
  if (PRIVATE_BITS.test(s) || PHONE.test(s)) return false;
  if (/\d/.test(s) && COUNT_WORDS.test(s)) return false;
  return true;
}

function pick(cands: string[], need: number, taken: string[]): string[] {
  const seen = new Set(taken);
  const ok = cands.filter((s) => usable(s) && !seen.has(s));
  const strong = ok.filter((s) => CONTENT.test(s));
  const chosen = new Set(strong.slice(0, need));
  for (const s of ok) {
    if (chosen.size >= need) break;
    chosen.add(s);
  }
  return ok.filter((s) => chosen.has(s)); // 保持原文顺序
}

/** 从回顾正文（+ 活动简介兜底）自动抽 3–5 条要点；抽不到 2 条返回 []。 */
export function autoHighlights(recap: string | null, summary?: string | null): string[] {
  const body = stripCounts(recap) ?? '';
  let out = pick(sentences(body), 5, []).map((s) => shorten(s));
  if (out.length < 3 && summary) {
    const more = pick(sentences(stripCounts(summary) ?? ''), 3 - out.length, out).map((s) => shorten(s));
    out = [...out, ...more];
  }
  out = Array.from(new Set(out)).slice(0, 5);
  return out.length >= 2 ? out : [];
}

/** 后台填写的要点：每行一条（也接受数组），去空、去重，最多 5 条、每条最多 120 字。 */
export function normalizeHighlights(v: unknown): string[] {
  const arr = Array.isArray(v) ? v : typeof v === 'string' ? v.split(/\n/) : [];
  const out: string[] = [];
  for (const x of arr) {
    if (typeof x !== 'string') continue;
    const t = x.replace(/^\s*(?:[-*•·]|\d+[.、)）])\s*/, '').replace(/\s+/g, ' ').trim().slice(0, 120);
    if (t && !out.includes(t)) out.push(t);
    if (out.length >= 5) break;
  }
  return out;
}

/** 回顾页实际显示的要点：后台填过用填的，否则自动抽。 */
export function recapHighlights(manual: unknown, recap: string | null, summary?: string | null): { items: string[]; manual: boolean } {
  const m = normalizeHighlights(manual);
  if (m.length) return { items: m, manual: true };
  return { items: autoHighlights(recap, summary), manual: false };
}

/** 公开文字清洗：去掉人数、名额、电话、费用、报名事务那几句，合并空白。用于 description、结构化数据。 */
export function publicText(text: string | null | undefined): string {
  if (!text) return '';
  return (stripCounts(text) ?? '')
    .split(/\n/)
    .map((l) => l.replace(/\*\*|__|^#+\s*/g, '').trim())
    .filter((l) => /[。！？!?；;]/.test(l) || l.length > 30)
    .join('\n')
    .split(/(?<=[。！？!?；;\n])/)
    .filter((s) => s.trim() && !PRIVATE_BITS.test(s) && !PHONE.test(s) && !/^【[^】]*】/.test(s.trim()))
    .join('')
    .replace(/\s+/g, ' ')
    .trim();
}

/** 主讲人：先用后台「嘉宾」里标「主讲」的，再用活动简介里「主讲：xxx」。 */
export function speakersFrom(guests: { name: string; tag: string }[], summary: string | null): string[] {
  const g = guests.filter((x) => x.tag === '主讲').map((x) => x.name.trim()).filter(Boolean);
  if (g.length) return Array.from(new Set(g)).slice(0, 3);
  const m = (summary ?? '').match(/主讲(?:人|嘉宾)?\s*[：:]\s*([^；;。，,\n（(]{1,30})/);
  return m ? [m[1].trim()] : [];
}

/** 主题关键词：活动标签 + 简介第一句里的「、」分隔短语（过滤后、每个 ≤ 16 字）。 */
export function keywordsFrom(title: string, tags: string[] | null, summary: string | null): string[] {
  const out: string[] = [];
  const add = (k: string) => {
    const t = k.replace(/[「」“”"《》【】]/g, '').trim();
    if (t && t.length <= 16 && !out.some((x) => x.toLowerCase() === t.toLowerCase())) out.push(t);
  };
  for (const t of tags ?? []) add(/^[a-z]{1,4}$/.test(t) ? t.toUpperCase() : t);
  const first = publicText(summary).split(/[。！？!?；;]/)[0] ?? '';
  if (first && first.length <= 40 && /、/.test(first) && !/主讲|特邀|嘉宾/.test(first)) {
    for (const p of first.split(/[、，,]|与|和/)) add(p.replace(/（[^）]*）|\([^)]*\)/g, ''));
  }
  if (!out.length) add(title.length <= 16 ? title : '');
  add('房地产');
  return out.slice(0, 8);
}

/** 从地址里取「城市, 州」；取不到返回 null。 */
export function cityFrom(address: string | null): string | null {
  const m = (address ?? '').match(/,\s*([^,]+?),\s*([A-Z]{2})\s*\d{5}/);
  return m ? `${m[1].trim()}, ${m[2]}` : null;
}

/** 美国地址拆成 schema.org PostalAddress（拆不开就原样给 streetAddress）。 */
export function postalAddress(address: string | null): Record<string, string> | undefined {
  if (!address) return undefined;
  const m = address.match(/^(.+?),\s*([^,]+?),\s*([A-Z]{2})\s*(\d{5})(?:-\d{4})?\s*(?:,\s*(USA|US|United States))?$/);
  if (!m) return { '@type': 'PostalAddress', streetAddress: address, addressCountry: 'US' };
  return { '@type': 'PostalAddress', streetAddress: m[1].trim(), addressLocality: m[2].trim(), addressRegion: m[3], postalCode: m[4], addressCountry: 'US' };
}

export function clip(s: string, n: number): string {
  const a = Array.from(s);
  return a.length <= n ? s : a.slice(0, n - 1).join('') + '…';
}
