/* eslint-disable @next/next/no-img-element, jsx-a11y/alt-text -- 这里的 <img> 是给 next/og 出图用的，不是网页 */
/**
 * 1.7.0 节日祝福（迁移 0054）。和海报模板库共用一个库：分类 / 模板 purpose = 'greeting' 的就是祝福图。
 * ------------------------------------------------------------------
 * - GET /api/v1/greetings（不登录）：上架的祝福分类和模板，按"离今天（洛杉矶时间）最近、还没过的节日"排前面。
 *   指令 83：日期从节日表（lib/org/festivals.ts）取这一次 / 下一次，不用每年手改；节后显示期（如春节到初七）里还算这一次。
 *   图片地址和模板库一样走本站 /api/v1/poster-img/<id>/<版本>/{t,l}.jpg。没有上架模板的分类不出现。
 * - GET /api/v1/greetings/me（登录）：落款用的名片资料（姓名、公司、职务、头像、公司标志；没有的给 null）+ 默认落款 defaultLine。
 *   头像 / 标志只用"别人看得到"的那张（contacts.avatar_url、member_cards.logo_url；还在检测中的新图不用）。名片被工作人员下架的，只用姓名和头像。
 * - GET /api/v1/greetings/<id>/render.png?style=plain|company|personal|photo&line=…（登录）：next/og 出 1080×1620 PNG。
 *   底图 = 模板大图；指令 167 起落款不再塞进 sig_box，底部画整宽落款带（排法、字号见 lib/org/greetingArt.tsx）：
 *   - plain 纯祝福：一行署名（line，没传用 defaultLine）
 *   - company 公司版：公司标志（白底圆角）＋ 公司名 ＋ 一行署名（line，没传用「姓名 敬贺」）
 *   - personal 个人版：大字姓名 ＋ 公司（line 传了就再加一行）；不印职务。有抠好的人像（指令 168，lib/crm/portrait.ts）画在左下，没有不画头像
 *   - photo 大照片版（指令 168）：抠好的人像在右、左边节日祝福语、底部姓名 / 公司 / 标志 / 电话；没有抠好的人像按个人版出
 *   名片里没有的就不画、不占位。祝福图不画「AI 生成」标识（活动海报照旧）。
 *   用户自己写的 line：最多 30 字，先过禁用词，再过微信文本检测（risky 拒收，400 中文提示）。
 */
import sharp from 'sharp';
import { getPool } from '@/lib/db/client';
import { CrmError } from '@/lib/crm/events';
import { msgSecCheck } from '@/lib/crm/contentSec';
import { profileCompany } from '@/lib/crm/cards';
import { bannedWord } from './texts';
import { LARGE, fetchTemplateImage, getTemplate, imgUrl, type PosterTemplate } from './posterTemplates';
import { dateLabel, daysBetween, festivalsAt, laToday, type FestivalAt } from './festivals';
import { clean } from './posterRender';
import { renderBand, renderPhoto, type Portrait } from './greetingArt';
import { plaqueOf, renderPlaque } from './greetingPlaqueArt';
import { baseOf, cleanBase, renderSign2 } from './greetingSignArt';
import { fetchPortrait, portraitOf } from '@/lib/crm/portrait';
import { getContactInfo } from '@/lib/crm/contactInfo';

const W = LARGE.w;
const H = LARGE.h;
export const LINE_MAX = 30;
/** V171-3：落款什么都没有（没名片、没改落款）时印这一行，免得画在底图里的落款框空着（以后可挪到后台设置） */
export const FALLBACK_LINE = '祝您节日快乐';
export const STYLES = ['plain', 'company', 'personal', 'photo'] as const;
export type GreetStyle = (typeof STYLES)[number];

// ── 清单（不要求登录） ───────────────────────────────────────────────
export async function greetingList(base: string, today: string = laToday()) {
  const pool = getPool();
  // 指令 83：日期从节日表算（festivals.greet_category_key → 这一次 / 下一次的日期）；没挂到节日表的祝福分类才用老的 festival_date 列
  const { rows: cats } = await pool.query<{ key: string; name: string; date: string | null; tier: number; sort: number }>(
    `SELECT key, name, to_char(festival_date, 'YYYY-MM-DD') AS date, tier, sort FROM poster_categories
      WHERE active AND purpose = 'greeting' ORDER BY tier, sort, key`
  );
  const fests = await festivalsAt(today, pool);
  const fest = new Map<string, FestivalAt>();
  for (const f of fests) {
    if (!f.greet_category_key || f.date == null || f.days == null) continue;
    const had = fest.get(f.greet_category_key);
    if (!had || f.days < had.days!) fest.set(f.greet_category_key, f);
  }
  const { rows: tpls } = await pool.query<{ id: string; name: string; version: number; category_key: string }>(
    `SELECT t.id, t.name, t.version, t.category_key FROM poster_templates t JOIN poster_categories c ON c.key = t.category_key
      WHERE t.status = 'active' AND c.active AND t.purpose = 'greeting' AND c.purpose = 'greeting' ORDER BY t.sort, t.created_at`
  );
  // version：祝福模板、祝福分类、节日表最后一次改动的时间（毫秒），小程序用来判断要不要刷新（日期跟着 today 变，today 也一起给）
  const { rows: v } = await pool.query<{ ms: string | null }>(
    `SELECT (extract(epoch FROM greatest(
        (SELECT max(updated_at) FROM poster_templates WHERE purpose = 'greeting'),
        (SELECT max(updated_at) FROM poster_categories WHERE purpose = 'greeting'),
        (SELECT max(updated_at) FROM festivals))) * 1000)::bigint::text AS ms`
  );
  const by = new Map<string, typeof tpls>();
  for (const t of tpls) by.set(t.category_key, [...(by.get(t.category_key) ?? []), t]);
  // 排序：挂了节日表的按"这一次 / 下一次"日期从近到远（节后显示期里的还算这一次，排最前）；
  // 没挂的用老列：还没过的按日期在后，已过的、没日期的最后
  const rank = (c: (typeof cats)[number]) => {
    const f = fest.get(c.key);
    if (f) return [0, f.days!];
    if (c.date && c.date >= today) return [1, daysBetween(today, c.date)];
    if (c.date) return [2, daysBetween(today, c.date)];
    return [3, 0];
  };
  const order = new Map(cats.map((c, i) => [c.key, i]));
  const festivals = cats
      .filter((c) => by.get(c.key)?.length)
      .sort((a, b) => {
        const [ra, da] = rank(a);
        const [rb, db] = rank(b);
        return ra - rb || da - db || order.get(a.key)! - order.get(b.key)!;
      })
      .map((c) => {
        const f = fest.get(c.key);
        return {
          key: c.key, name: c.name, date: f?.date ?? c.date, dateLabel: dateLabel(today, f?.date ?? c.date), festival: f?.key ?? null, inWindow: f?.inWindow ?? false,
          inHome: f?.inHome ?? false,
          items: (by.get(c.key) ?? []).map((t) => ({ id: t.id, name: t.name, thumb: imgUrl(base, t.id, greetImgVer(t), 't'), large: imgUrl(base, t.id, greetImgVer(t), 'l') }))
        };
      });
  // 指令 86 首页栏目「★ 节日祝福」：只在节日的首页窗口 [D − home_before_days, D + 节后天数] 里出现（V171-2）；
  // 几个同时在窗口里取离今天最近的；都不在 → null（首页整栏不出）
  const first = festivals
    .filter((x) => x.inHome)
    .sort((a, b) => Math.abs(fest.get(a.key)!.days!) - Math.abs(fest.get(b.key)!.days!) || fest.get(a.key)!.days! - fest.get(b.key)!.days!)[0];
  const home = first
    ? { title: '节日祝福', festival: first.festival ?? first.key, category: first.key, festivalName: fest.get(first.key)?.name ?? first.name, date: first.date, dateLabel: first.dateLabel, items: first.items.slice(0, 4).map((x) => ({ id: x.id, thumb: x.thumb })) }
    : null;
  return { version: Number(v[0]?.ms ?? 0), today, festivals, home };
}

// ── 我的落款资料 ─────────────────────────────────────────────────────
export type GreetCard = { name: string | null; company: string | null; title: string | null; avatarUrl: string | null; logoUrl: string | null; /** 名片公开的电话（大照片版印）；不公开 null */ phone: string | null };

const orNull = (s: string | null | undefined) => clean(s) || null;
const httpsOrNull = (u: string | null | undefined) => (u && /^https:\/\//i.test(u.trim()) ? u.trim() : null);

export async function greetingCard(contactId: string): Promise<GreetCard> {
  const pool = getPool();
  const { rows } = await pool.query<{
    name: string | null; avatar_url: string | null; company: string | null; title: string | null; logo_url: string | null; hidden: boolean | null; has_card: boolean; show_phone: boolean | null;
  }>(
    `SELECT c.name, c.avatar_url, m.company, m.title, to_jsonb(m)->>'logo_url' AS logo_url, m.hidden_at IS NOT NULL AS hidden, m.contact_id IS NOT NULL AS has_card, m.show_phone
       FROM contacts c LEFT JOIN member_cards m ON m.contact_id = c.id WHERE c.id = $1`,
    [contactId]
  );
  const r = rows[0];
  if (!r) throw new CrmError('unauthorized', '请先登录');
  const name = r.name && r.name !== '微信用户' ? orNull(r.name) : null;
  // 名片被工作人员下架：公司 / 职务 / 标志都不用（只用姓名、头像）
  if (r.hidden) return { name, company: null, title: null, avatarUrl: httpsOrNull(r.avatar_url), logoUrl: null, phone: null };
  // 公司和名片页一样：名片里没填时用资料题 Q12 的回答
  const company = orNull(r.company) ?? orNull(await profileCompany(pool, contactId).catch(() => null));
  // 电话：名片设了公开才给（和名片页一样）
  const phone = r.show_phone ? (await getContactInfo(pool, contactId).catch(() => null))?.phone?.value ?? null : null;
  return { name, company, title: orNull(r.title), avatarUrl: httpsOrNull(r.avatar_url), logoUrl: httpsOrNull(r.logo_url), phone };
}

/** 默认落款：有公司「XX公司 XXX 敬贺」；只有名字「XXX 敬贺」；只有公司「XX公司 敬贺」；什么都没有 null */
export function defaultLine(c: Pick<GreetCard, 'name' | 'company'>): string | null {
  const who = [c.company, c.name].filter(Boolean).join(' ');
  return who ? `${who} 敬贺` : null;
}

export async function greetingMe(contactId: string) {
  const [card, pr] = await Promise.all([greetingCard(contactId), portraitState(contactId)]);
  return { card, defaultLine: defaultLine(card), portrait: pr };
}

/** 指令 168：抠像人像的状态（小程序以后用来提示「人像处理中 / 没抠好」）：none / pending / ok / failed */
async function portraitState(contactId: string): Promise<{ state: 'none' | 'pending' | 'ok' | 'failed' }> {
  const { rows } = await getPool().query<{ s: string | null }>(`SELECT portrait_state AS s FROM contacts WHERE id = $1`, [contactId]);
  const s = rows[0]?.s;
  return { state: s === 'pending' || s === 'ok' || s === 'failed' ? s : 'none' };
}

// ── 用户自己写的落款：长度、禁用词、微信文本检测 ─────────────────────
export async function checkLine(contactId: string, raw: string | null): Promise<string | null> {
  const line = clean(raw);
  if (!line) return null;
  if (Array.from(line).length > LINE_MAX) throw new CrmError('bad_request', `落款最多 ${LINE_MAX} 个字，请删短一点`);
  const bad = bannedWord(line);
  if (bad) throw new CrmError('bad_request', `落款里有不能用的字「${bad}」，请改一下`);
  const { rows } = await getPool().query<{ o: string | null }>(`SELECT wechat_openid AS o FROM contacts WHERE id = $1`, [contactId]);
  const o = rows[0]?.o ?? null;
  const r = await msgSecCheck(line, o && !o.startsWith('dev-openid-') ? o : null, 1);
  if (r === 'risky') throw new CrmError('bad_request', '落款没通过微信的内容检测，请改一下文字');
  return line;
}

// ── 出图 ─────────────────────────────────────────────────────────────
/** 取名片里的公司标志，转成 PNG；取不到就当没有（不画、不占位） */
async function fetchLogo(url: string | null, px: number): Promise<Buffer | null> {
  if (!url) return null;
  try {
    const res = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(6000) });
    if (!res.ok) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    return await sharp(buf, { failOn: 'none' }).rotate().resize(px, px, { fit: 'contain', background: { r: 255, g: 255, b: 255, alpha: 0 } }).png().toBuffer();
  } catch {
    return null;
  }
}

/**
 * 指令 190-4：有去牌匾新底图的祝福模板，选图时的小图 / 大图换成新底图的样子（纯祝福版出图再缩到原尺寸），选的和出来的一致。
 * 地址里的版本号加「g」（如 3g）：小程序每次都重新取清单，拿到新地址就下新图；老地址的长期缓存不受影响。不改小程序、不改数据库。
 */
export const greetImgVer = (t: { id: string; version: number }) => (baseOf(t.id) ? `${t.version}g` : String(t.version));
const previewCache = new Map<string, Promise<Buffer | null>>();
/** 新底图样子的选图小图（t）/ 大图（l）；原底图对不上新底图（模板换过图）→ null，调用方给老图 */
export function greetPreview(t: Pick<PosterTemplate, 'id' | 'version' | 'image_url' | 'thumb_url'>, size: 't' | 'l'): Promise<Buffer | null> {
  const key = `${t.id}:${t.version}:${size}`;
  let p = previewCache.get(key);
  if (!p) {
    p = (async () => {
      if (!baseOf(t.id)) return null;
      const orig = await fetchTemplateImage(t, 'l');
      if (!(await cleanBase(t.id, orig))) return null;
      const png = await renderGreeting({ image: orig, style: 'plain', card: { name: null, company: null, title: null, avatarUrl: null, logoUrl: null, phone: null }, line: null, logo: null, portrait: null, templateId: t.id, categoryKey: null });
      const m = await sharp(await fetchTemplateImage(t, size)).metadata();
      return sharp(png).resize(m.width, m.height, { fit: 'cover' }).jpeg({ quality: size === 't' ? 82 : 88, mozjpeg: true }).toBuffer();
    })();
    p.catch(() => previewCache.delete(key));
    previewCache.set(key, p);
    if (previewCache.size > 64) previewCache.delete(previewCache.keys().next().value as string);
  }
  return p;
}

export type GreetRenderInput = { image: Buffer; style: GreetStyle; card: GreetCard; line: string | null; logo: Buffer | null; portrait?: Portrait | null; categoryKey?: string | null; templateId?: string | null };

/** 出图（不查库）：底图、落款 → PNG。指令 167/168：整宽落款带、大字、不印职务、不画「AI生成」；有抠好的人像才出大照片版（排法见 greetingArt.tsx） */
export async function renderGreeting(o: GreetRenderInput): Promise<Buffer> {
  // 指令 188：有去牌匾的新底图（原底图对得上）→ 新落款：压暗 ＋ 一行淡金落款，人像放大渐隐；纯祝福不落款
  const nb = o.templateId ? await cleanBase(o.templateId, o.image) : null;
  if (nb && o.templateId) {
    const style = o.style === 'photo' ? 'personal' : o.style;
    return renderSign2({
      image: nb.img, b: nb.b, templateId: o.templateId, style, card: { name: o.card.name, company: o.card.company },
      line: o.line, portrait: style === 'personal' ? o.portrait ?? null : null, big: o.style === 'photo'
    });
  }
  // 指令 173：底图有牌匾 → 署名写在牌匾里（一行），不盖色带；大照片版 = 人像更大的个人版
  if (o.templateId && plaqueOf(o.templateId)) {
    const style = o.style === 'photo' ? 'personal' : o.style;
    return renderPlaque({
      image: o.image, templateId: o.templateId, style, card: { name: o.card.name, company: o.card.company },
      line: o.line, fallbackLine: FALLBACK_LINE, portrait: style === 'personal' ? o.portrait ?? null : null, big: o.style === 'photo'
    });
  }
  if (o.style === 'photo' && o.portrait) {
    return renderPhoto({
      image: o.image, categoryKey: o.categoryKey ?? null, line: o.line, templateId: o.templateId ?? null,
      card: { name: o.card.name, company: o.card.company, phone: o.card.phone }, portrait: o.portrait, logo: o.logo
    });
  }
  const style = o.style === 'photo' ? 'personal' : o.style; // 大照片版没人像：按个人版出（只出姓名和公司）
  return renderBand({
    image: o.image, style, card: { name: o.card.name, company: o.card.company },
    line: o.line, defaultLine: defaultLine(o.card), fallbackLine: FALLBACK_LINE, logo: style === 'company' ? o.logo : null,
    portrait: style === 'personal' ? o.portrait ?? null : null
  });
}

/** 抠好的人像：取 PNG、量尺寸（取不到当没有） */
async function loadPortrait(contactId: string): Promise<Portrait | null> {
  const p = await portraitOf(contactId).catch(() => null);
  if (!p) return null;
  const png = await fetchPortrait(p.url);
  if (!png) return null;
  const m = await sharp(png).metadata().catch(() => null);
  return m?.width && m.height ? { png, w: m.width, h: m.height, face: p.face } : null;
}

/** 接口用：查模板（必须是上架的祝福模板）、取名片、检查落款、出图 */
export async function greetingPng(contactId: string, tplId: string, styleRaw: string | null, lineRaw: string | null, base?: string): Promise<Buffer> {
  const style = (styleRaw || 'plain') as GreetStyle;
  if (!STYLES.includes(style)) throw new CrmError('bad_request', '版式不对，只能是 plain / company / personal / photo');
  const pool = getPool();
  const tpl = await getTemplate(tplId, pool);
  if (!tpl || tpl.purpose !== 'greeting' || tpl.status !== 'active') throw new CrmError('not_found', '这张祝福图已经下架了，请换一张');
  const { rows: cat } = await pool.query<{ active: boolean; purpose: string }>(`SELECT active, purpose FROM poster_categories WHERE key = $1`, [tpl.category_key]);
  if (!cat[0]?.active || cat[0].purpose !== 'greeting') throw new CrmError('not_found', '这张祝福图已经下架了，请换一张');
  const card = await greetingCard(contactId);
  let line = await checkLine(contactId, lineRaw);
  // V171-1 兜底：老版小程序把默认落款（「公司 姓名 敬贺」）当 line 传；公司版 / 个人版收到它就按没传处理，免得公司名、名字印两遍
  if (line && style !== 'plain' && line === defaultLine(card)) line = null;
  const usesPic = style === 'personal' || style === 'photo';
  const [image, logo, portrait] = await Promise.all([
    fetchTemplateImage(tpl, 'l', base),
    style === 'company' || style === 'photo' ? fetchLogo(card.logoUrl, 360) : Promise.resolve(null),
    usesPic ? loadPortrait(contactId) : Promise.resolve(null)
  ]);
  return renderGreeting({ image, style, card, line, logo, portrait, categoryKey: tpl.category_key, templateId: tpl.id });
}
