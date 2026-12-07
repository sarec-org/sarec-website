/**
 * 1.7.3「会员企业名录」（指令 113 B，迁移 0060）
 * ------------------------------------------------------------------
 * - 只有有效会员能登记、本人填（小程序「我的」→「会员企业登记」）；一人一条。联系人 = 他自己的电子名片（member_cards，含本人微信码）。
 * - 工作人员一键放行才上架：待审的进「等你处理」（lib/crm/today/providers/directory.ts），卡片上「放行 / 不放行」；后台 /zh/staff/directory 管置顶、排序、下架。
 * - logo 过图片检测（image_checks，target = dir_logo:<联系人id>，和名片 logo 同一套"检测完才公开"）；没传就用名片上已通过检测的公司 logo。
 * - 公司名、一句话、服务地区、执照号过微信文本检测（risky 不让存），并且不许出现价格 / 付款字样（小程序和接口里都不出现价格、付款）。
 * - 本人改过资料 → 回到待审（对外的内容先审后发）；没改动不回待审。
 * - 展示时实时看会籍：会籍过期的条目不出（不改状态，续费后自动回来）；名片被工作人员下架的也不出。
 *
 * 和「找工人 · 接活儿」的分工（两边都有律师、会计、保险、设计这类，按这条分）：
 *   · 名录 = 商会会员的公司（会员才能登记），按公司展示、长期挂着，别人自己翻、点开看联系人名片自己联系；不派活、不核验执照（执照号本人填、写明商会未核验）。
 *   · 接活儿 = 师傅 / 施工队 / 专业人士按工种登记，执照核验通过才上列表，房主发的活儿按工种和城市通知到他；不要求是会员。
 *   · 同一家公司两边都可以登记，互不影响。
 */
import { getPool } from '@/lib/db/client';
import { CrmError } from './events';
import { memberStatus } from './membership';
import { msgSecCheck } from './contentSec';
import { gateReady, gateSlot, passTarget, pendingSlots, rejectTarget, wechatOpenidOf } from './imageGate';
import { bannedWord } from '@/lib/org/texts';
import { findForbiddenWords } from '@/lib/compliance/forbiddenWords';
import { REGIONS } from './regions';
import { audit } from './staff';
import type { Staff } from './auth';

// ── 分类（名录自己的一套，按"公司做哪一行专业服务"分；和接活儿的工种表分开，见文件头） ──────────────
export const DIR_CATEGORIES: { key: string; label: string; hint: string }[] = [
  { key: 'lawyer', label: '律师', hint: '地产、公司、移民、诉讼等律师事务所' },
  { key: 'accounting', label: '会计税务', hint: '会计师事务所、报税、审计' },
  { key: 'loan', label: '贷款', hint: '房贷、商业贷款、贷款经纪' },
  { key: 'insurance', label: '保险', hint: '房屋、商业、人寿保险' },
  { key: 'realty', label: '地产经纪', hint: '买卖、租赁、商业地产经纪' },
  { key: 'escrow', label: '过户产权', hint: 'Escrow、产权保险' },
  { key: 'design', label: '设计', hint: '室内设计、景观设计、平面设计' },
  { key: 'architecture', label: '建筑', hint: '建筑设计、结构工程、开发建设' },
  { key: 'property', label: '物业管理', hint: '出租房、商业物业管理' },
  { key: 'other', label: '其他专业服务', hint: '以上都不是的专业服务公司' }
];
const CAT = new Map(DIR_CATEGORIES.map((c) => [c.key, c]));
export const catLabel = (k: string) => CAT.get(k)?.label ?? '其他专业服务';

/** 服务地区：常住地区那一套，另加「全美」 */
export const DIR_AREAS: string[] = ['全美', ...REGIONS];

export const STATUS_LABEL: Record<string, string> = { pending: '待审核', listed: '已上架', hidden: '已下架' };
export const REJECT_REASON = '资料不完整或不符合名录要求，请修改后再提交';
export const HIDE_REASON = '工作人员已下架';
export const SELF_HIDE_REASON = '你自己撤下的';
export const LICENSE_NOTE = '执照号由本人填写，商会未核验';
export const DIVIDE_NOTE = '这里是商会会员的公司（律师、会计、贷款、保险、地产经纪、设计、建筑等）。找水电、装修师傅请到首页「找工人／施工队」。';

const LIMITS = { company: 60, tagline: 40, license: 40 };
/** 价格 / 付款字样：名录里一律不许出现 */
const PRICE_WORDS = /价格|报价|收费|付款|收款|付费|免费|折扣|优惠|佣金|返佣|费率|会费|票价|门票|[$＄￥¥€£]/;
/**
 * 金额写法（回归 R173-3，参照接龙 lib/org/jielong.ts 的修法）：
 * - 阿拉伯数字＋货币：200 元、50 美元、30 刀、RMB 100、USD 50；N 块 / N 块钱（「3 块地」「第 2 块」这类说地块的不算）；
 * - 按次 / 按人：每人 30、每小时 200、50/小时、30/人；
 * - 中文数字只认真金额写法：带十百千万的（三百元、两千美元、五十块钱），「三元地产」「九元素」「一元复始」这类公司名不算；
 * - 中文数字的「每人一对一」不算。
 */
const DIR_MONEY: RegExp[] = [
  /\d[\d,.]*\s*(?:元(?!素)|块钱|美元|美金|刀(?![具片])|人民币|港币|加币|RMB|USD|CNY|dollars?|bucks)/i,
  /(?:RMB|USD|CNY|US\$)\s*\d/i,
  /(?:^|[^第\d,.\s])\s*\d[\d,.]*\s*块(?!\s*(?:场地|空地|草坪|地|板|区|木板|白板|屏|牌|招牌))/,
  /(?:每小时|每人|每位|每次|每单)\s*\d/,
  /\d[\d,.]*\s*\/\s*(?:小时|人|位|次|单|h\b|hr\b)/i,
  /[一二两三四五六七八九十]*[十百千万][一二两三四五六七八九十百千万]*\s*(?:元(?![素复宝旦老气首件户])|块钱|美元|美金)/
];
export function dirMoneyHit(text: string): string | null {
  for (const re of DIR_MONEY) {
    const m = re.exec(text || '');
    if (m) return m[0].trim();
  }
  const w = PRICE_WORDS.exec(text || '');
  return w ? w[0] : null;
}

let ready: boolean | null = null;
/** 迁移 0060 跑过没有（有 member_directory 表）。只缓存"跑过了" */
export async function directoryReady(): Promise<boolean> {
  if (ready) return true;
  try {
    const { rows } = await getPool().query<{ t: string | null }>(`SELECT to_regclass('public.member_directory')::text AS t`);
    ready = !!rows[0]?.t;
  } catch {
    ready = false;
  }
  return ready;
}
async function needReady() {
  if (!(await directoryReady())) throw new CrmError('not_ready', '会员企业名录还没开通，请过几天再来');
}

/** 会籍有效（和 memberStatus 同一个判断：有生效的会费、到期日不早于洛杉矶今天） */
const MEMBER_SQL = (col: string) => `EXISTS (SELECT 1 FROM applications a WHERE a.contact_id = ${col} AND a.membership_end_date IS NOT NULL
    AND (a.application_status IN ('approved','paid','second_payment_due') OR (a.application_status = 'under_review' AND a.payment_status IN ('paid','partially_paid')))
    AND a.membership_end_date >= (now() AT TIME ZONE 'America/Los_Angeles')::date)`;
/** 对外能看到的：上架 + 名片没被下架 + 会籍有效 */
const PUBLIC_WHERE = `d.status = 'listed' AND m.hidden_at IS NULL AND ${MEMBER_SQL('d.contact_id')}`;

const clip = (v: unknown, n: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, n) : '');
const likeEsc = (s: string) => s.replace(/[\\%_]/g, (c) => '\\' + c);
const nameOf = (n: string | null) => (!n || n === '微信用户' ? 'SAREC 用户' : n);

// ── 小程序：列表 / 搜索 / 详情 ───────────────────────────────────────────

export type DirItem = { id: string; company: string; logoUrl: string | null; tagline: string | null; category: string; categoryLabel: string; areas: string[]; pinned: boolean };

export async function listDirectory(opts: { category?: string | null; q?: string | null } = {}): Promise<{ ready: boolean; categories: { key: string; label: string; n: number }[]; items: DirItem[]; total: number; note: string }> {
  if (!(await directoryReady())) return { ready: false, categories: DIR_CATEGORIES.map((c) => ({ key: c.key, label: c.label, n: 0 })), items: [], total: 0, note: DIVIDE_NOTE };
  const pool = getPool();
  const q = clip(opts.q, 30);
  const cat = opts.category && CAT.has(opts.category) ? opts.category : null;
  const args: unknown[] = [];
  let search = '';
  if (q) {
    args.push(`%${likeEsc(q)}%`);
    // 搜分类名也算（搜"律师"出律师这一类）
    const cats = DIR_CATEGORIES.filter((c) => c.label.includes(q) || q.includes(c.label)).map((c) => c.key);
    args.push(cats);
    search = ` AND (d.company ILIKE $1 OR coalesce(d.tagline, '') ILIKE $1 OR array_to_string(d.areas, ' ') ILIKE $1 OR d.category = ANY($2::text[]))`;
  }
  const { rows: counts } = await pool.query<{ category: string; n: number }>(
    `SELECT d.category, count(*)::int AS n FROM member_directory d JOIN member_cards m ON m.contact_id = d.contact_id WHERE ${PUBLIC_WHERE}${search} GROUP BY d.category`,
    args
  );
  const nBy = new Map(counts.map((r) => [r.category, r.n]));
  const listArgs = [...args];
  let catWhere = '';
  if (cat) {
    listArgs.push(cat);
    catWhere = ` AND d.category = $${listArgs.length}`;
  }
  const { rows } = await pool.query<{ id: string; company: string; logo: string | null; tagline: string | null; category: string; areas: string[]; pinned: boolean }>(
    `SELECT d.id, d.company, coalesce(d.logo_url, m.logo_url) AS logo, d.tagline, d.category, d.areas, d.pinned
       FROM member_directory d JOIN member_cards m ON m.contact_id = d.contact_id
      WHERE ${PUBLIC_WHERE}${search}${catWhere}
      ORDER BY d.pinned DESC, d.sort_order, d.first_listed_at NULLS LAST, d.company LIMIT 300`,
    listArgs
  );
  return {
    ready: true,
    categories: DIR_CATEGORIES.map((c) => ({ key: c.key, label: c.label, n: nBy.get(c.key) ?? 0 })),
    items: rows.map((r) => ({ id: r.id, company: r.company, logoUrl: r.logo, tagline: r.tagline, category: r.category, categoryLabel: catLabel(r.category), areas: r.areas ?? [], pinned: r.pinned })),
    total: counts.reduce((s, r) => s + r.n, 0),
    note: DIVIDE_NOTE
  };
}

let webOk: boolean | null = null;
/** 0070 跑过没有（member_directory.web_visible） */
export async function webVisibleReady(): Promise<boolean> {
  if (webOk) return true;
  if (!(await directoryReady())) return false;
  try {
    const { rows } = await getPool().query<{ ok: boolean }>(
      `SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'member_directory' AND column_name = 'web_visible') AS ok`
    );
    webOk = !!rows[0]?.ok;
  } catch {
    webOk = false;
  }
  return webOk;
}

/** 官网「会员企业名录」（指令 148）：和小程序同样的上架条件，另外只出本人同意在官网展示的（web_visible）。没有就是空数组。 */
export async function listWebDirectory(): Promise<{ items: DirItem[]; note: string }> {
  if (!(await webVisibleReady())) return { items: [], note: DIVIDE_NOTE };
  const { rows } = await getPool().query<{ id: string; company: string; logo: string | null; tagline: string | null; category: string; areas: string[]; pinned: boolean }>(
    `SELECT d.id, d.company, coalesce(d.logo_url, m.logo_url) AS logo, d.tagline, d.category, d.areas, d.pinned
       FROM member_directory d JOIN member_cards m ON m.contact_id = d.contact_id
      WHERE ${PUBLIC_WHERE} AND d.web_visible
      ORDER BY d.pinned DESC, d.sort_order, d.first_listed_at NULLS LAST, d.company LIMIT 300`
  );
  return {
    items: rows.map((r) => ({ id: r.id, company: r.company, logoUrl: r.logo, tagline: r.tagline, category: r.category, categoryLabel: catLabel(r.category), areas: r.areas ?? [], pinned: r.pinned })),
    note: DIVIDE_NOTE
  };
}

export async function directoryDetail(id: string) {
  await needReady();
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new CrmError('not_found', '这家公司的介绍已经下线了');
  const { rows } = await getPool().query<{
    id: string; company: string; logo: string | null; tagline: string | null; category: string; areas: string[]; license_no: string | null; pinned: boolean;
    token: string; name: string | null; title: string | null; avatar_url: string | null; wxqr: string | null; card_company: string | null;
  }>(
    `SELECT d.id, d.company, coalesce(d.logo_url, m.logo_url) AS logo, d.tagline, d.category, d.areas, d.license_no, d.pinned,
            m.token, c.name, m.title, c.avatar_url, to_jsonb(m)->>'wechat_qr_url' AS wxqr, m.company AS card_company
       FROM member_directory d JOIN member_cards m ON m.contact_id = d.contact_id JOIN contacts c ON c.id = d.contact_id
      WHERE d.id = $1 AND ${PUBLIC_WHERE}`,
    [id]
  );
  const r = rows[0];
  if (!r) throw new CrmError('not_found', '这家公司的介绍已经下线了，可以回到「会员企业」看看别的');
  return {
    id: r.id, company: r.company, logoUrl: r.logo, tagline: r.tagline, category: r.category, categoryLabel: catLabel(r.category), areas: r.areas ?? [],
    licenseNo: r.license_no, licenseNote: r.license_no ? LICENSE_NOTE : null,
    // 联系人 = 他的电子名片（点开就是名片页，带他自己的微信码）
    contact: { token: r.token, name: nameOf(r.name), title: r.title, company: r.card_company, avatarUrl: r.avatar_url, hasWechatQr: !!r.wxqr },
    note: DIVIDE_NOTE
  };
}

// ── 本人：登记 / 修改 / 撤下 ─────────────────────────────────────────────

type EntryRow = {
  id: string; contact_id: string; company: string; logo_url: string | null; tagline: string | null; category: string; areas: string[]; license_no: string | null;
  status: string; hidden_reason: string | null; sec_status: string | null; pinned: boolean; sort_order: number; submitted_at: Date; reviewed_at: Date | null; reviewed_by: string | null; first_listed_at: Date | null;
  web_visible?: boolean; // 0070：本人同意在官网展示（迁移前没有这一列）
};
async function entryOf(contactId: string): Promise<EntryRow | null> {
  const { rows } = await getPool().query<EntryRow>(`SELECT * FROM member_directory WHERE contact_id = $1`, [contactId]);
  return rows[0] ?? null;
}

async function cardOf(contactId: string) {
  const { rows } = await getPool().query<{ token: string; company: string | null; logo_url: string | null; hidden_at: Date | null; industry: string | null }>(
    `SELECT token, company, logo_url, hidden_at, industry FROM member_cards WHERE contact_id = $1`,
    [contactId]
  );
  return rows[0] ?? null;
}

/** 名片行业 → 名录分类（只用来给第一次登记的人预选，本人可改） */
function guessCategory(industry: string | null): string {
  const s = industry ?? '';
  if (/律师|法律/.test(s)) return 'lawyer';
  if (/会计|税/.test(s)) return 'accounting';
  if (/贷款|房贷|金融/.test(s)) return 'loan';
  if (/保险/.test(s)) return 'insurance';
  if (/经纪|地产|房产|realtor/i.test(s)) return 'realty';
  if (/产权|过户|escrow|title/i.test(s)) return 'escrow';
  if (/建筑|工程|开发/.test(s)) return 'architecture';
  if (/设计/.test(s)) return 'design';
  if (/物业/.test(s)) return 'property';
  return '';
}

export async function myDirectory(contactId: string) {
  const base = { categories: DIR_CATEGORIES, areas: DIR_AREAS, licenseNote: LICENSE_NOTE, note: DIVIDE_NOTE };
  if (!(await directoryReady())) return { ready: false, eligible: false, ...base, entry: null, card: null, message: '会员企业名录还没开通，请过几天再来' };
  const pool = getPool();
  const ms = await memberStatus(pool, contactId);
  const card = await cardOf(contactId);
  const e = await entryOf(contactId);
  const pend = e ? (await pendingSlots([`dir_logo:${contactId}`])).get(`dir_logo:${contactId}`) : undefined;
  return {
    ready: true,
    eligible: ms.isMember,
    // 非会员：不给表单，只说"会员可以登记"
    message: ms.isMember ? null : ms.expired ? '会籍已到期，续费后可以登记（原来登记的会自动回来）' : '会员可以登记',
    ...base,
    card: card ? { token: card.token, company: card.company, logoUrl: card.logo_url, hidden: !!card.hidden_at, suggestCategory: guessCategory(card.industry) } : null,
    entry: e
      ? {
          id: e.id, company: e.company, tagline: e.tagline, category: e.category, categoryLabel: catLabel(e.category), areas: e.areas ?? [], licenseNo: e.license_no,
          status: e.status, statusLabel: STATUS_LABEL[e.status] ?? e.status, hiddenReason: e.status === 'hidden' ? e.hidden_reason : null,
          // 本人看到检测中的新 logo；没有就是已通过的 logo；都没有用名片 logo
          logoUrl: pend ?? e.logo_url ?? card?.logo_url ?? null, ownLogo: !!(pend || e.logo_url), logoChecking: !!pend,
          showing: e.status === 'listed' && ms.isMember && !card?.hidden_at
        }
      : null
  };
}

async function textCheck(contactId: string, parts: string[]): Promise<string> {
  const all = parts.filter(Boolean).join('\n');
  if (dirMoneyHit(all)) throw new CrmError('bad_request', '这句话里有名录里不能写的内容（比如金额），请只写公司做什么业务');
  const bw = bannedWord(all);
  if (bw) throw new CrmError('bad_request', `内容里有不能出现的字「${bw}」，请改一下`);
  const fw = findForbiddenWords(all, 'universal');
  if (fw.length) throw new CrmError('bad_request', `内容里有不能出现的说法「${fw[0]}」，请改一下`);
  const r = await msgSecCheck(all, await wechatOpenidOf(contactId), 1);
  if (r === 'risky') throw new CrmError('content_risky', '内容没通过微信内容安全检查，请修改后再保存');
  return r;
}

export async function saveMyDirectory(contactId: string, b: Record<string, unknown>) {
  await needReady();
  const pool = getPool();
  const ms = await memberStatus(pool, contactId);
  if (!ms.isMember) throw new CrmError('not_eligible', ms.expired ? '会籍已到期，续费后可以登记' : '会员企业名录只收会员，入会后就能登记');
  const card = await cardOf(contactId);
  if (!card) throw new CrmError('bad_request', '先做一张电子名片（联系人就是你的名片），再来登记');
  if (card.hidden_at) throw new CrmError('bad_request', '你的名片现在是下架状态，名录里没法显示联系人；请联系商会工作人员');

  // 指令 148（迁移 0070）：本人同意 / 不同意在官网展示。现在的小程序不发这个操作，留给以后的登记页用
  if (b.op === 'web_visible') {
    const e = await entryOf(contactId);
    if (!e) throw new CrmError('not_found', '还没有登记');
    if (!(await webVisibleReady())) throw new CrmError('not_ready', '官网展示还没开通，请过几天再来');
    const v = b.webVisible === true;
    await pool.query(`UPDATE member_directory SET web_visible = $2, updated_at = now() WHERE id = $1`, [e.id, v]);
    await audit(pool, `self:${contactId}`, 'directory_web_visible', 'member_directory', e.id, { before: { web_visible: e.web_visible === true }, after: { web_visible: v } });
    return { message: v ? '已同意在商会官网展示（上架后显示）' : '已取消，商会官网不再显示', mine: await myDirectory(contactId) };
  }

  if (b.op === 'withdraw') {
    const e = await entryOf(contactId);
    if (!e) throw new CrmError('not_found', '还没有登记');
    await pool.query(`UPDATE member_directory SET status = 'hidden', hidden_reason = $2, updated_at = now() WHERE id = $1`, [e.id, SELF_HIDE_REASON]);
    await audit(pool, `self:${contactId}`, 'directory_withdraw', 'member_directory', e.id, { before: { status: e.status } });
    return { message: '已撤下，名录里不再显示；想重新上架点「重新提交」', mine: await myDirectory(contactId) };
  }

  const company = clip(b.company, LIMITS.company);
  if (!company) throw new CrmError('bad_request', '请填公司名');
  const tagline = clip(b.tagline, LIMITS.tagline) || null;
  if (!tagline) throw new CrmError('bad_request', `请写一句话介绍（${LIMITS.tagline} 字以内，例如：专做商业地产交易的律师事务所）`);
  const category = typeof b.category === 'string' && CAT.has(b.category) ? b.category : '';
  if (!category) throw new CrmError('bad_request', '请选分类');
  const areas = Array.from(new Set((Array.isArray(b.areas) ? b.areas : []).filter((x): x is string => typeof x === 'string' && DIR_AREAS.includes(x))));
  if (!areas.length) throw new CrmError('bad_request', '请选服务地区（可以多选）');
  const license = clip(b.licenseNo, LIMITS.license) || null;
  if (license && !/^[A-Za-z0-9#\-./ ]+$/.test(license)) throw new CrmError('bad_request', '执照号只填字母、数字（例如 CA DRE 01234567），不填也可以');

  const e = await entryOf(contactId);
  const same =
    e && e.company === company && (e.tagline ?? null) === tagline && e.category === category && (e.license_no ?? null) === license &&
    JSON.stringify([...(e.areas ?? [])].sort()) === JSON.stringify([...areas].sort());
  const clearLogo = b.clearLogo === true;
  if (same && !clearLogo && e!.status !== 'hidden') return { message: e!.status === 'listed' ? '没有改动，名录里照常显示' : '没有改动，还在等工作人员审核', mine: await myDirectory(contactId) };

  const sec = await textCheck(contactId, [company, tagline, license ?? '', areas.join(' ')]);
  if (clearLogo && (await gateReady())) {
    await pool.query(`UPDATE image_checks SET status = 'superseded', decided_at = now(), decided_by = 'cleared' WHERE target = $1 AND status = 'pending'`, [`dir_logo:${contactId}`]);
  }
  const { rows } = await pool.query<{ id: string }>(
    `INSERT INTO member_directory (contact_id, company, tagline, category, areas, license_no, sec_status, status, submitted_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, 'pending', now())
     ON CONFLICT (contact_id) DO UPDATE SET company = EXCLUDED.company, tagline = EXCLUDED.tagline, category = EXCLUDED.category, areas = EXCLUDED.areas,
       license_no = EXCLUDED.license_no, sec_status = EXCLUDED.sec_status, status = 'pending', hidden_reason = NULL, submitted_at = now(), updated_at = now()
       ${clearLogo ? ', logo_url = NULL' : ''}
     RETURNING id`,
    [contactId, company, tagline, category, areas, license, sec]
  );
  await audit(pool, `self:${contactId}`, e ? 'directory_update' : 'directory_create', 'member_directory', rows[0].id, {
    before: e ? { company: e.company, tagline: e.tagline, category: e.category, areas: e.areas, license_no: e.license_no, status: e.status } : undefined,
    after: { company, tagline, category, areas, license_no: license }
  });
  return {
    message: e?.status === 'listed' ? '已保存。改过的内容工作人员放行后再上架（一般一个工作日内）' : '已提交，工作人员放行后就会出现在「会员企业」里（一般一个工作日内）',
    mine: await myDirectory(contactId)
  };
}

/** 传 logo 前先查资格（回归 R173-2：非会员 / 没登记的图不进存储） */
export async function assertLogoAllowed(contactId: string) {
  await needReady();
  const ms = await memberStatus(getPool(), contactId);
  if (!ms.isMember) throw new CrmError('not_eligible', '会员企业名录只收会员');
  if (!(await entryOf(contactId))) throw new CrmError('bad_request', '先填好公司名、分类保存一次，再传 logo');
}

/** 本人传 logo：先挂成"检测中"，检测通过（或工作人员放行这条登记）才写进名录 */
export async function setMyDirectoryLogo(contactId: string, url: string) {
  await needReady();
  const pool = getPool();
  const ms = await memberStatus(pool, contactId);
  if (!ms.isMember) throw new CrmError('not_eligible', '会员企业名录只收会员');
  const e = await entryOf(contactId);
  if (!e) throw new CrmError('bad_request', '先填好公司名、分类保存一次，再传 logo');
  const g = await gateSlot('dir_logo', contactId, url, contactId);
  if (g.risky) throw new CrmError('content_risky', '这张图片没通过微信内容检测，请换一张');
  if (!g.checking) await pool.query(`UPDATE member_directory SET logo_url = $2, updated_at = now() WHERE id = $1`, [e.id, url]);
  // 换了 logo 也是改了对外的内容：已上架的回到待审
  if (e.status !== 'pending') await pool.query(`UPDATE member_directory SET status = 'pending', hidden_reason = NULL, submitted_at = now(), updated_at = now() WHERE id = $1`, [e.id]);
  return { checking: g.checking, message: g.checking ? '新 logo 检测中，工作人员放行后对外显示（你自己现在就能看到）' : '已换上新 logo，工作人员放行后对外显示', mine: await myDirectory(contactId) };
}

// ── 后台：审核、置顶、排序、下架 ──────────────────────────────────────────

export async function staffDirectory() {
  if (!(await directoryReady())) return { ready: false, items: [], categories: DIR_CATEGORIES };
  const pool = getPool();
  const { rows } = await pool.query<EntryRow & { name: string | null; token: string | null; card_logo: string | null; card_hidden: boolean; member: boolean; title: string | null }>(
    `SELECT d.*, c.name, m.token, m.logo_url AS card_logo, (m.hidden_at IS NOT NULL) AS card_hidden, m.title, ${MEMBER_SQL('d.contact_id')} AS member
       FROM member_directory d JOIN contacts c ON c.id = d.contact_id LEFT JOIN member_cards m ON m.contact_id = d.contact_id
      ORDER BY (d.status = 'pending') DESC, (d.status = 'listed') DESC, d.pinned DESC, d.sort_order, d.submitted_at`
  );
  const pend = await pendingSlots(rows.map((r) => `dir_logo:${r.contact_id}`));
  return {
    ready: true,
    categories: DIR_CATEGORIES,
    items: rows.map((r) => ({
      id: r.id, company: r.company, tagline: r.tagline, category: r.category, categoryLabel: catLabel(r.category), areas: r.areas ?? [], licenseNo: r.license_no,
      status: r.status, statusLabel: STATUS_LABEL[r.status] ?? r.status, hiddenReason: r.hidden_reason, secStatus: r.sec_status,
      pinned: r.pinned, sortOrder: r.sort_order, submittedAt: r.submitted_at, reviewedAt: r.reviewed_at, reviewedBy: r.reviewed_by, firstListedAt: r.first_listed_at,
      logoUrl: r.logo_url ?? r.card_logo, pendingLogo: pend.get(`dir_logo:${r.contact_id}`) ?? null,
      contact: { name: nameOf(r.name), title: r.title, token: r.token, cardHidden: r.card_hidden }, member: r.member,
      // 上架了但对外看不到的原因（会籍过期 / 名片下架）
      // 指令 148：本人是否同意在官网展示（只读；由本人在登记页勾选，工作人员不能代勾）
      webVisible: r.web_visible === true,
      invisible: r.status === 'listed' && (!r.member || r.card_hidden) ? (!r.member ? '会籍已过期，暂时不显示' : '名片已下架，暂时不显示') : null
    }))
  };
}

export async function staffDirectoryAction(s: Staff, b: Record<string, unknown>): Promise<{ message: string }> {
  await needReady();
  const pool = getPool();
  const id = typeof b.id === 'string' && /^[0-9a-f-]{36}$/i.test(b.id) ? b.id : '';
  if (!id) throw new CrmError('bad_request', '缺少名录编号');
  const { rows } = await pool.query<EntryRow & { member: boolean }>(`SELECT d.*, ${MEMBER_SQL('d.contact_id')} AS member FROM member_directory d WHERE d.id = $1`, [id]);
  const e = rows[0];
  if (!e) throw new CrmError('not_found', '这条登记已经不在了');
  const op = String(b.op ?? '');
  const reason = clip(b.reason, 100);
  const log = (action: string, after: unknown) => audit(pool, s, `directory_${action}`, 'member_directory', id, { before: { status: e.status, pinned: e.pinned, sort_order: e.sort_order }, after, reason: reason || null });
  switch (op) {
    case 'approve': {
      if (!e.member) throw new CrmError('not_eligible', '这位的会籍已经过期，上架了也不会显示；续费后再放行');
      await pool.query(
        `UPDATE member_directory SET status = 'listed', hidden_reason = NULL, reviewed_at = now(), reviewed_by = $2, first_listed_at = coalesce(first_listed_at, now()), updated_at = now() WHERE id = $1`,
        [id, s.name]
      );
      // 一键放行：一起放行还在检测的 logo（工作人员已经看过这张图）
      await passTarget(`dir_logo:${e.contact_id}`, s.name);
      await log('approve', { status: 'listed' });
      return { message: `已放行，「${e.company}」上架了` };
    }
    case 'reject':
    case 'hide': {
      const why = reason || (op === 'reject' ? REJECT_REASON : HIDE_REASON);
      await pool.query(`UPDATE member_directory SET status = 'hidden', hidden_reason = $2, reviewed_at = now(), reviewed_by = $3, updated_at = now() WHERE id = $1`, [id, why, s.name]);
      if (op === 'reject') await rejectTarget(`dir_logo:${e.contact_id}`, s.name);
      await log(op, { status: 'hidden', hidden_reason: why });
      return { message: op === 'reject' ? `已标为不放行，本人会看到原因：${why}` : `已下架「${e.company}」，本人会看到原因：${why}` };
    }
    case 'pin':
    case 'unpin': {
      await pool.query(`UPDATE member_directory SET pinned = $2, updated_at = now() WHERE id = $1`, [id, op === 'pin']);
      await log(op, { pinned: op === 'pin' });
      return { message: op === 'pin' ? `「${e.company}」已置顶` : `「${e.company}」已取消置顶` };
    }
    case 'sort': {
      const n = Number(b.sortOrder);
      if (!Number.isInteger(n) || n < -9999 || n > 9999) throw new CrmError('bad_request', '排序填 -9999 到 9999 的整数，数字小的在前');
      await pool.query(`UPDATE member_directory SET sort_order = $2, updated_at = now() WHERE id = $1`, [id, n]);
      await log('sort', { sort_order: n });
      return { message: `「${e.company}」排序改成 ${n}` };
    }
    default:
      throw new CrmError('bad_request', '不认识的操作');
  }
}

/** 「等你处理」用：待审的登记 */
export async function pendingDirectory(limit = 30) {
  if (!(await directoryReady())) return [];
  const { rows } = await getPool().query<{ id: string; contact_id: string; company: string; tagline: string | null; category: string; sec_status: string | null; submitted_at: Date; name: string | null; first_listed_at: Date | null }>(
    `SELECT d.id, d.contact_id, d.company, d.tagline, d.category, d.sec_status, d.submitted_at, d.first_listed_at, c.name
       FROM member_directory d JOIN contacts c ON c.id = d.contact_id
      WHERE d.status = 'pending' AND ${MEMBER_SQL('d.contact_id')} ORDER BY d.submitted_at LIMIT $1`,
    [limit]
  );
  return rows.map((r) => ({ ...r, name: nameOf(r.name), categoryLabel: catLabel(r.category) }));
}

/** 看板「会员企业上新」用：最近第一次上架、现在对外看得到的 */
export async function newlyListed(since: Date) {
  if (!(await directoryReady())) return [];
  const { rows } = await getPool().query<{ id: string; company: string; category: string; first_listed_at: Date }>(
    `SELECT d.id, d.company, d.category, d.first_listed_at FROM member_directory d JOIN member_cards m ON m.contact_id = d.contact_id
      WHERE ${PUBLIC_WHERE} AND d.first_listed_at >= $1 ORDER BY d.first_listed_at DESC LIMIT 30`,
    [since]
  );
  return rows;
}
