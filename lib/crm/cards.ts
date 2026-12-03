/**
 * SAREC 1.2：电子名片 + 邀请海报素材
 * ------------------------------------------------------------------
 * - 名片：姓名、公司、职位、业务介绍、本人选择公开的联系方式，商会品牌底。
 *   只有有效缴费会员显示“SAREC 正式会员”+ 等级 + 有效期；其余显示“SAREC 注册用户”。
 *   扫名片码打开的页面实时查当前会员状态：过期了就显示已过期，旧截图不能一直代表有效会籍。
 * - 邀请海报：活动信息 + 本人头像、姓名 + 专属小程序码（scene 带推荐码）。注册用户也能生成。
 * - 1.7.2（指令 106-4）：名片图上的码 = 名片主人自己的微信二维码（wechat_qr_url，检测通过才有），没传就不画码；名片图不再画小程序码。
 * - 小程序码：正式站调微信接口生成并缓存到 Blob；预览 / 本地没有 AppSecret 时生成普通二维码代替（仅测试用）。
 */
import { createHash } from 'node:crypto';
import { head, put } from '@vercel/blob';
import QRCode from 'qrcode';
import { getPool } from '@/lib/db/client';
import { CrmError } from './events';
import { memberStatus } from './membership';
import { getContactInfo } from './contactInfo';
import { findRoleSub } from './questionBank';
import { BLOB_PREFIX, blobConfigured } from './photos';
import { getSetting } from './orders';
import { cardCode, chamberInviteCode, inviteCode, wxConfigured } from './wechat';
import { CHECKING_SLOT_NOTE, gateSlot, ownerOverlay, wechatOpenidOf } from './imageGate';
import { cardSecCheck, worstSec } from './cardModeration';
import type { SecResult } from './contentSec';
import { findTemplate } from '@/lib/cardtpl/registry';
import type { Db } from './profile';

export type CardStatus = { label: string; isMember: boolean; tierName: string | null; endDate: string | null; expired: boolean };

/** 1.3.1 真机修正 1：名片左上角的等级徽标（注册用户 / 会员 / 理事单位 / 常务理事 / 副会长 / 常务副会长 / 战略合作伙伴） */
export function tierBadge(st: Pick<CardStatus, 'isMember' | 'tierName'>): string {
  if (!st.isMember) return '注册用户';
  const t = st.tierName ?? '';
  if (!t) return '会员';
  if (t === '理事单位' || t === '战略合作伙伴' || t === '会员') return t;
  return t.replace(/单位$/, '');
}

async function statusOf(db: Db, contactId: string): Promise<CardStatus> {
  const ms = await memberStatus(db, contactId);
  if (ms.isMember) return { label: 'SAREC 正式会员', isMember: true, tierName: ms.tierName, endDate: ms.endDate, expired: false };
  if (ms.expired) return { label: 'SAREC 注册用户', isMember: false, tierName: null, endDate: ms.endDate, expired: true };
  return { label: 'SAREC 注册用户', isMember: false, tierName: null, endDate: null, expired: false };
}

/** 名片模板库（迁移 0030）新增的列：用 to_jsonb 读，迁移没跑时为空，不影响现有功能 */
const CARD_LIB_COLS = (a: string) =>
  `to_jsonb(${a})->>'address' AS address, coalesce((to_jsonb(${a})->>'show_address')::boolean, true) AS show_address, to_jsonb(${a})->>'logo_url' AS logo_url, to_jsonb(${a})->>'wechat_qr_url' AS wechat_qr_url`;

/**
 * 1.7.2（指令 106-4，迁移 0058）：名片上的二维码 = 名片主人自己的微信码。wechat_qr_url 只在图片检测通过后才写入；
 * 迁移 0058 或 0048（image_checks）没跑时不接受上传（名片照旧不画码）。只缓存"跑过了"。
 */
let wxQrCol: boolean | null = null;
export async function wechatQrReady(): Promise<boolean> {
  if (wxQrCol) return true;
  try {
    const { rows } = await getPool().query<{ ok: boolean }>(
      `SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'member_cards' AND column_name = 'wechat_qr_url') AND to_regclass('public.image_checks') IS NOT NULL AS ok`
    );
    wxQrCol = !!rows[0]?.ok;
  } catch {
    wxQrCol = false;
  }
  return wxQrCol;
}
export const WXQR_CHECKING_NOTE = '检测中，过了才会出现在名片上';
export const WXQR_REJECTED_NOTE = '这张二维码没通过图片检测，没有放到名片上，请换一张';

/** 本人看的：个人微信码的状态（通过的 / 检测中的 / 最近一张没通过） */
async function wechatQrOwnerState(contactId: string, passed: string | null, pending: string | undefined) {
  let rejected = false;
  if (!pending) {
    const { rows } = await getPool()
      .query<{ url: string; status: string }>(`SELECT url, status FROM image_checks WHERE target = $1 AND status <> 'superseded' ORDER BY created_at DESC LIMIT 1`, [`card_wxqr:${contactId}`])
      .catch(() => ({ rows: [] as { url: string; status: string }[] }));
    rejected = !!rows[0] && (rows[0].status === 'risky' || rows[0].status === 'rejected') && rows[0].url !== passed;
  }
  return {
    wechatQrUrl: pending ?? passed ?? null,
    wechatQrState: (pending ? 'checking' : passed ? 'pass' : rejected ? 'rejected' : 'none') as 'checking' | 'pass' | 'rejected' | 'none',
    wechatQrNote: pending ? WXQR_CHECKING_NOTE : rejected ? WXQR_REJECTED_NOTE : null,
    wechatQrLive: passed ?? null
  };
}

async function ensureCard(db: Db, contactId: string) {
  await db.query(`INSERT INTO member_cards (contact_id) VALUES ($1) ON CONFLICT (contact_id) DO NOTHING`, [contactId]);
  const { rows } = await db.query<{
    token: string; company: string | null; title: string | null; intro: string | null; wechat_id: string | null;
    show_phone: boolean; show_email: boolean; show_wechat: boolean; hidden_at: Date | null; hidden_reason: string | null;
    template: string; name_en: string | null; company_en: string | null; title_en: string | null; industry: string | null; project_photo_url: string | null;
    website: string | null; show_website: boolean; show_region: boolean; address: string | null; show_address: boolean; logo_url: string | null; wechat_qr_url: string | null;
  }>(`SELECT token, company, title, intro, wechat_id, show_phone, show_email, show_wechat, hidden_at, hidden_reason,
             template, name_en, company_en, title_en, industry, project_photo_url, website, show_website, show_region, ${CARD_LIB_COLS('m')}
        FROM member_cards m WHERE contact_id = $1`, [contactId]);
  return rows[0];
}

/** 名片资料：未填公司职位时，用资料题 Q12（公司和职位）的回答预填 */
export async function profileCompany(db: Db, contactId: string): Promise<string | null> {
  const { rows } = await db.query<{ value: { text?: string } }>(
    `SELECT value FROM profile_answers WHERE contact_id = $1 AND item_code = 'Q12' AND status = 'current' AND NOT is_unknown`,
    [contactId]
  );
  return rows[0]?.value?.text ?? null;
}

async function profileIndustry(db: Db, contactId: string): Promise<string | null> {
  const { rows } = await db.query<{ v: string | null }>(
    `SELECT value->>'choice' AS v FROM profile_answers WHERE contact_id = $1 AND item_code = 'CK:profession' AND status = 'current' LIMIT 1`,
    [contactId]
  ).catch(() => ({ rows: [] as { v: string | null }[] }));
  return rows[0]?.v ?? null;
}

/** 1.3.1 的四个旧模板名仍接受（旧版小程序）；新版传模板编号，只能选已上线批次里的 */
const LEGACY_TEMPLATE_KEYS = ['navy', 'white', 'bilingual', 'estate'];
export async function cardTplBatches(db: Db): Promise<number> {
  const n = Number(await getSetting(db, 'card_tpl_batches', 1));
  return n >= 2 ? 2 : 1;
}

/** 我的名片（编辑用） */
export async function myCard(contactId: string) {
  const pool = getPool();
  const card = await ensureCard(pool, contactId);
  const { rows: c } = await pool.query<{ name: string; member_no: number; role_sub: string | null; avatar_url: string | null; region_self: string | null }>(
    `SELECT name, member_no::int AS member_no, role_sub, avatar_url, region_self FROM contacts WHERE id = $1`,
    [contactId]
  );
  const info = await getContactInfo(pool, contactId);
  const status = await statusOf(pool, contactId);
  // 指令 36：还在检测的新头像 / logo / 项目照片，本人看新图（别人看到的还是原来那张）；imageChecking 是新字段，老小程序不认也不出错
  const ov = await ownerOverlay(contactId).catch(() => ({} as Awaited<ReturnType<typeof ownerOverlay>>));
  const checking = (['avatar', 'logo', 'card_photo', 'card_wxqr'] as const).filter((k) => ov[k]);
  return {
    imageChecking: checking.length ? { items: checking, note: CHECKING_SLOT_NOTE } : null,
    token: card.token,
    name: c[0]?.name && c[0].name !== '微信用户' ? c[0].name : '',
    memberNo: c[0]?.member_no ?? null,
    avatarUrl: ov.avatar ?? c[0]?.avatar_url ?? null,
    roleLabel: findRoleSub(c[0]?.role_sub)?.label ?? null,
    company: card.company ?? (await profileCompany(pool, contactId)),
    title: card.title,
    intro: card.intro,
    wechatId: card.wechat_id,
    showPhone: card.show_phone,
    showEmail: card.show_email,
    showWechat: card.show_wechat,
    // 1.3.1 真机修正 1：网站、地区（地区用本人在“我的”里选的常住地区）及公开开关
    website: card.website, showWebsite: card.show_website, region: c[0]?.region_self ?? null, showRegion: card.show_region,
    phone: info.phone?.value ?? null,
    email: info.email?.value ?? null,
    // 被工作人员下架时：本人仍可修改，别人打开显示“已下架”
    hidden: card.hidden_at ? { at: card.hidden_at, reason: card.hidden_reason } : null,
    status,
    badge: tierBadge(status),
    // 1.3.1 D：4 款模板 + 中英双语 + 行业 + 项目照片（行业没填时用签到时选的职业）
    template: card.template,
    nameEn: card.name_en, companyEn: card.company_en, titleEn: card.title_en,
    industry: card.industry ?? (await profileIndustry(pool, contactId)),
    projectPhotoUrl: ov.card_photo ?? card.project_photo_url,
    // 名片模板库：地址、公司 logo；会员等级（非会员为空，卡面不出现任何等级字样）
    address: card.address, showAddress: card.show_address, logoUrl: ov.logo ?? card.logo_url,
    tierName: status.isMember ? tierBadge(status) : null,
    // 1.4.1 找人：让商会里的人能搜到我（null = 还没问过）
    searchable: await cardSearchable(contactId),
    // 1.7.2：我的微信二维码（选填）。wechatQrUrl 本人看（检测中的新图也显示）；wechatQrLive = 名片上现在画的那张（别人看到的）
    wechatQrEnabled: await wechatQrReady(),
    ...(await wechatQrOwnerState(contactId, card.wechat_qr_url ?? null, ov.card_wxqr))
  };
}

/** 1.4.1 “让商会里的人能搜到我”：null = 还没问过；没有这一列（迁移 0036 没跑）时也当没问过 */
export async function cardSearchable(contactId: string): Promise<boolean | null> {
  try {
    const { rows } = await getPool().query<{ searchable: boolean | null }>(`SELECT searchable FROM member_cards WHERE contact_id = $1`, [contactId]);
    return rows[0]?.searchable ?? null;
  } catch {
    return null;
  }
}

export async function setCardSearchable(contactId: string, on: boolean) {
  const { rowCount } = await getPool().query(`UPDATE member_cards SET searchable = $2, updated_at = now() WHERE contact_id = $1`, [contactId, on]);
  if (!rowCount) throw new CrmError('no_card', '先做一张电子名片，别人才能搜到您');
  return { searchable: on };
}

/**
 * 头像 / logo / 名片项目照片 / 本人微信码换了。
 * 指令 114 起：图片各自走图片检测（imageGate，pass 自动生效、拿不准进「机器拦下的」），不再把整张名片刷成"待审"
 * （以前这里会改 content_updated_at，名片就进「N 张电子名片待审」要人点头）。只记一下名片更新时间。
 */
export async function markCardContentChanged(contactId: string) {
  const pool = getPool();
  await ensureCard(pool, contactId);
  await pool.query(`UPDATE member_cards SET updated_at = now() WHERE contact_id = $1`, [contactId]);
}

const clip = (v: unknown, n: number) => (typeof v === 'string' ? v.trim().slice(0, n) : undefined);

export async function updateMyCard(contactId: string, b: Record<string, unknown>) {
  const pool = getPool();
  await ensureCard(pool, contactId);
  const wechat = clip(b.wechatId, 40);
  if (wechat && !/^[A-Za-z][-_A-Za-z0-9]{5,19}$|^1\d{10}$|^\+?\d{8,15}$/.test(wechat)) {
    throw new CrmError('bad_wechat', '微信号格式不对（6–20 位字母、数字、下划线或减号，以字母开头；也可以填手机号）');
  }
  // 内容审核（指令 114 先发后管）：文字有变化时先过微信内容安全——risky 不让存；其余照常保存、马上生效，
  // 只有拿不准的（review / skipped / error）记"待审"进工作台，pass 的不用工作人员点头。
  const { rows: cur } = await pool.query<{
    company: string | null; title: string | null; intro: string | null; wechat_id: string | null; name: string;
    sec_check: string | null; was_pending: boolean;
  }>(
    `SELECT m.company, m.title, m.intro, m.wechat_id, c.name, m.sec_check,
            (m.content_updated_at IS NOT NULL AND (m.reviewed_at IS NULL OR m.reviewed_at < m.content_updated_at)) AS was_pending
       FROM member_cards m JOIN contacts c ON c.id = m.contact_id WHERE m.contact_id = $1`,
    [contactId]
  );
  const before = cur[0] ? { ...cur[0], openid: await wechatOpenidOf(contactId) } : undefined;
  const secs: SecResult[] = [];
  const next = {
    company: b.company !== undefined ? clip(b.company, 80) || null : before?.company ?? null,
    title: b.title !== undefined ? clip(b.title, 60) || null : before?.title ?? null,
    intro: b.intro !== undefined ? clip(b.intro, 200) || null : before?.intro ?? null,
    wechat: b.wechatId !== undefined ? wechat || null : before?.wechat_id ?? null,
    name: typeof b.name === 'string' && b.name.trim() ? b.name.trim().slice(0, 100) : before?.name ?? ''
  };
  // 1.3.1 D：模板、英文、行业也走内容安全
  const website = clip(b.website, 120);
  if (website && !/^(https?:\/\/)?[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+(\/\S*)?$/.test(website)) throw new CrmError('bad_request', '网站格式不对，例如 www.example.com');
  const extra = [clip(b.nameEn, 60), clip(b.companyEn, 100), clip(b.titleEn, 60), clip(b.industry, 20), website].filter(Boolean).join('\n');
  if (extra) {
    const r0 = await cardSecCheck(extra, before?.openid ?? null);
    if (r0 === 'risky') throw new CrmError('content_risky', '名片内容未通过内容安全检查，请修改后再保存');
    secs.push(r0);
  }
  let template: string | null = null;
  if (b.template !== undefined) {
    const k = String(b.template);
    if (LEGACY_TEMPLATE_KEYS.includes(k)) template = k;
    else {
      const t = findTemplate(k);
      if (!t || t.batch > (await cardTplBatches(pool))) throw new CrmError('bad_request', '请选择名片模板');
      template = String(t.id);
    }
  }
  const address = clip(b.address, 120);
  if (b.logoUrl !== undefined && b.logoUrl !== null && !/^https:\/\/[a-z0-9.-]+\.(public\.blob\.vercel-storage\.com|vercel-storage\.com)\//i.test(String(b.logoUrl))) {
    throw new CrmError('bad_request', '公司 logo 请在名片页上传');
  }
  if (address) {
    const r1 = await cardSecCheck(address, before?.openid ?? null);
    if (r1 === 'risky') throw new CrmError('content_risky', '名片内容未通过内容安全检查，请修改后再保存');
    secs.push(r1);
  }
  // 指令 36：名片保存时带来的 logo / 项目照片是新图 → 检测完才写进去（本人在 myCard 里看到新图）；以前没通过的直接不让存
  const { rows: curImg } = await pool.query<{ logo_url: string | null; project_photo_url: string | null }>(`SELECT logo_url, project_photo_url FROM member_cards WHERE contact_id = $1`, [contactId]);
  for (const [field, kind] of [['logoUrl', 'logo'], ['projectPhotoUrl', 'card_photo']] as const) {
    const v = b[field];
    const cur = field === 'logoUrl' ? curImg[0]?.logo_url : curImg[0]?.project_photo_url;
    if (typeof v === 'string' && v && v !== cur && /^https:\/\/[a-z0-9.-]+\.(public\.blob\.vercel-storage\.com|vercel-storage\.com)\//i.test(v)) {
      const g = await gateSlot(kind, contactId, v, contactId);
      if (g.risky) throw new CrmError('content_risky', '这张图片没通过微信内容检测，请换一张');
      if (g.checking) delete b[field];
    } else if (v === null || v === '') {
      await pool.query(`UPDATE image_checks SET status = 'superseded', decided_at = now(), decided_by = 'cleared' WHERE target = $1 AND status = 'pending'`, [`${kind}:${contactId}`]).catch(() => undefined);
    }
  }
  // 1.7.2：删掉个人微信二维码（只能删；换图走上传接口 /api/v1/me/card/photo?kind=wxqr，过了检测才上名片）
  if ((b.wechatQrUrl === null || b.wechatQrUrl === '') && (await wechatQrReady())) {
    await pool.query(`UPDATE image_checks SET status = 'superseded', decided_at = now(), decided_by = 'cleared' WHERE target = $1 AND status = 'pending'`, [`card_wxqr:${contactId}`]);
    await pool.query(`UPDATE member_cards SET wechat_qr_url = NULL, updated_at = now() WHERE contact_id = $1`, [contactId]);
  }
  if (b.address !== undefined || b.logoUrl !== undefined || typeof b.showAddress === 'boolean') {
    await pool.query(
      `UPDATE member_cards SET
         address = CASE WHEN $2::boolean THEN $3 ELSE address END,
         logo_url = CASE WHEN $4::boolean THEN $5 ELSE logo_url END,
         show_address = COALESCE($6, show_address)
       WHERE contact_id = $1`,
      [contactId, b.address !== undefined, address || null, b.logoUrl !== undefined, (b.logoUrl as string | null) || null, typeof b.showAddress === 'boolean' ? b.showAddress : null]
    );
  }
  if (b.projectPhotoUrl !== undefined && b.projectPhotoUrl !== null && !/^https:\/\/[a-z0-9.-]+\.(public\.blob\.vercel-storage\.com|vercel-storage\.com)\//i.test(String(b.projectPhotoUrl))) {
    throw new CrmError('bad_request', '项目照片请在名片页上传');
  }
  await pool.query(
    `UPDATE member_cards SET
       template = coalesce($2, template),
       name_en = CASE WHEN $3::boolean THEN $4 ELSE name_en END,
       company_en = CASE WHEN $5::boolean THEN $6 ELSE company_en END,
       title_en = CASE WHEN $7::boolean THEN $8 ELSE title_en END,
       industry = CASE WHEN $9::boolean THEN $10 ELSE industry END,
       project_photo_url = CASE WHEN $11::boolean THEN $12 ELSE project_photo_url END,
       website = CASE WHEN $13::boolean THEN $14 ELSE website END,
       show_website = COALESCE($15, show_website), show_region = COALESCE($16, show_region)
     WHERE contact_id = $1`,
    [
      contactId, template,
      b.nameEn !== undefined, clip(b.nameEn, 60) || null,
      b.companyEn !== undefined, clip(b.companyEn, 100) || null,
      b.titleEn !== undefined, clip(b.titleEn, 60) || null,
      b.industry !== undefined, clip(b.industry, 20) || null,
      b.projectPhotoUrl !== undefined, (b.projectPhotoUrl as string | null) || null,
      b.website !== undefined, website || null,
      typeof b.showWebsite === 'boolean' ? b.showWebsite : null,
      typeof b.showRegion === 'boolean' ? b.showRegion : null
    ]
  );
  const changed =
    !before || next.company !== before.company || next.title !== before.title || next.intro !== before.intro || next.wechat !== before.wechat_id || next.name !== before.name;
  if (changed) {
    const r = await cardSecCheck([next.name, next.company, next.title, next.intro, next.wechat].filter(Boolean).join('\n'), before?.openid ?? null);
    if (r === 'risky') throw new CrmError('content_risky', '名片内容未通过内容安全检查，请修改后再保存');
    secs.push(r);
  }
  // 这次动了对外文字（主文字有变化，或带了英文 / 行业 / 网站 / 地址）才记修改时间和检测结果。
  // 主文字没变、而上次没检测上又没人看过的：保留那次"拿不准"，不被这次英文 / 地址的 pass 盖掉。
  const textTouched = changed || !!extra || !!address;
  const sec: SecResult | null = textTouched
    ? worstSec([...secs, !changed && before?.was_pending && before.sec_check !== 'pass' ? before.sec_check : null])
    : null;
  await pool.query(
    `UPDATE member_cards SET
       content_updated_at = CASE WHEN $13::boolean THEN now() ELSE content_updated_at END,
       sec_check = CASE WHEN $13::boolean THEN $14 ELSE sec_check END,
       company = CASE WHEN $2::boolean THEN $3 ELSE company END,
       title = CASE WHEN $4::boolean THEN $5 ELSE title END,
       intro = CASE WHEN $6::boolean THEN $7 ELSE intro END,
       wechat_id = CASE WHEN $8::boolean THEN $9 ELSE wechat_id END,
       show_phone = COALESCE($10, show_phone), show_email = COALESCE($11, show_email), show_wechat = COALESCE($12, show_wechat),
       updated_at = now()
     WHERE contact_id = $1`,
    [
      contactId,
      b.company !== undefined, clip(b.company, 80) || null,
      b.title !== undefined, clip(b.title, 60) || null,
      b.intro !== undefined, clip(b.intro, 200) || null,
      b.wechatId !== undefined, wechat || null,
      typeof b.showPhone === 'boolean' ? b.showPhone : null,
      typeof b.showEmail === 'boolean' ? b.showEmail : null,
      typeof b.showWechat === 'boolean' ? b.showWechat : null,
      textTouched,
      sec
    ]
  );
  if (typeof b.name === 'string' && b.name.trim()) {
    await pool.query(`UPDATE contacts SET name = $2, updated_at = now() WHERE id = $1`, [contactId, b.name.trim().slice(0, 100)]);
  }
  return myCard(contactId);
}

/** 扫名片码 / 打开分享的名片：公开信息 + 实时会员状态（只给本人选择公开的联系方式） */
export async function publicCard(token: string) {
  if (!/^[a-f0-9]{8,32}$/.test(token)) throw new CrmError('not_found', '名片不存在');
  const pool = getPool();
  const { rows } = await pool.query<{
    contact_id: string; company: string | null; title: string | null; intro: string | null; wechat_id: string | null;
    show_phone: boolean; show_email: boolean; show_wechat: boolean; name: string; avatar_url: string | null; role_sub: string | null; member_no: number; hidden_at: Date | null;
    template: string; name_en: string | null; company_en: string | null; title_en: string | null; industry: string | null; project_photo_url: string | null;
    website: string | null; show_website: boolean; show_region: boolean; region_self: string | null;
    address: string | null; show_address: boolean; logo_url: string | null; wechat_qr_url: string | null;
  }>(
    `SELECT m.contact_id, m.company, m.title, m.intro, m.wechat_id, m.show_phone, m.show_email, m.show_wechat,
            m.template, m.name_en, m.company_en, m.title_en, m.industry, m.project_photo_url, m.website, m.show_website, m.show_region, ${CARD_LIB_COLS('m')},
            c.name, c.avatar_url, c.role_sub, c.member_no::int AS member_no, c.region_self, m.hidden_at
       FROM member_cards m JOIN contacts c ON c.id = m.contact_id WHERE m.token = $1`,
    [token]
  );
  const r = rows[0];
  if (!r) throw new CrmError('not_found', '名片不存在或已停用');
  // 工作人员下架后，别人打开只显示“已下架”，不展示任何名片内容
  if (r.hidden_at) throw new CrmError('not_found', '这张名片已下架');
  const info = await getContactInfo(pool, r.contact_id);
  const st = await statusOf(pool, r.contact_id);
  return {
    token,
    ref: r.member_no,
    name: r.name !== '微信用户' ? r.name : 'SAREC 用户',
    avatarUrl: r.avatar_url,
    roleLabel: findRoleSub(r.role_sub)?.label ?? null,
    company: r.company ?? (await profileCompany(pool, r.contact_id)),
    title: r.title,
    intro: r.intro,
    phone: r.show_phone ? info.phone?.value ?? null : null,
    email: r.show_email ? info.email?.value ?? null : null,
    wechatId: r.show_wechat ? r.wechat_id : null,
    website: r.show_website ? r.website : null,
    region: r.show_region ? r.region_self : null,
    status: st,
    badge: tierBadge(st),
    template: r.template, nameEn: r.name_en, companyEn: r.company_en, titleEn: r.title_en, industry: r.industry, projectPhotoUrl: r.project_photo_url,
    address: r.show_address ? r.address : null, logoUrl: r.logo_url,
    // 1.7.2：名片主人自己的微信二维码（只有检测通过的才会写进这一列；没传 = null，名片上不画任何码）
    wechatQrUrl: r.wechat_qr_url || null,
    tierName: st.isMember ? tierBadge(st) : null,
    checkedAt: new Date().toISOString()
  };
}

// ── 小程序码（海报 / 名片）──────────────────────────────────────────────

const ENV_VERSION = (process.env.WX_CODE_ENV_VERSION as 'release' | 'trial' | 'develop' | undefined) ?? 'release';

async function cached(key: string, make: () => Promise<Buffer>): Promise<Buffer> {
  if (!blobConfigured()) return make();
  const pathname = `${BLOB_PREFIX}/codes/${createHash('sha256').update(key).digest('hex').slice(0, 32)}.png`;
  try {
    const h = await head(pathname);
    const res = await fetch(h.url);
    if (res.ok) return Buffer.from(await res.arrayBuffer());
  } catch {
    /* 没有缓存 */
  }
  const buf = await make();
  await put(pathname, buf, { access: 'public', contentType: 'image/png', addRandomSuffix: false }).catch(() => undefined);
  return buf;
}

/** 测试环境没有 AppSecret：生成普通二维码（内容是对应的小程序路径说明），保证海报、名片能完整测试 */
function testCode(text: string): Promise<Buffer> {
  return QRCode.toBuffer(`SAREC-TEST:${text}`, { margin: 1, width: 600, color: { dark: '#06111E', light: '#F2EAD6' } });
}

/** 1.3.3 邀请海报（服务器出图）上的邀请人：姓名、头像、身份（会员写等级，非会员只写名片里公开的公司 / 职位，不出现“注册用户”） */
export async function inviterInfo(contactId: string): Promise<{ name: string; memberNo: number; avatarUrl: string | null; label: string }> {
  const pool = getPool();
  const { rows: c } = await pool.query<{ name: string; member_no: number; avatar_url: string | null }>(`SELECT name, member_no::int AS member_no, avatar_url FROM contacts WHERE id = $1`, [contactId]);
  const card = await ensureCard(pool, contactId);
  const st = await statusOf(pool, contactId);
  const name = c[0]?.name && c[0].name !== '微信用户' ? c[0].name : '';
  const parts = [st.isMember ? `SAREC ${tierBadge(st)}` : '', card.company ?? '', card.title ?? ''].filter(Boolean);
  return { name, memberNo: c[0]?.member_no, avatarUrl: c[0]?.avatar_url ?? null, label: parts.join(' · ') };
}

export async function inviteCodePng(slug: string, memberNo: number): Promise<Buffer> {
  if (!wxConfigured()) return testCode(`pages/event/event?slug=${slug}&ref=${memberNo}&channel=poster`);
  return cached(`invite:${ENV_VERSION}:${slug}:${memberNo}`, () => inviteCode(slug, memberNo, ENV_VERSION));
}

export async function chamberCodePng(memberNo: number): Promise<Buffer> {
  if (!wxConfigured()) return testCode(`pages/intro/intro?ref=${memberNo}&channel=invite_card`);
  return cached(`chamber:${ENV_VERSION}:${memberNo}`, () => chamberInviteCode(memberNo, ENV_VERSION));
}

/** 1.3 P-2 “认识商会”邀请卡素材：邀请人姓名、公司（名片里公开的）、专属码、文案（后台可改，不含金额） */
export async function chamberInviteData(contactId: string, base: string) {
  const pool = getPool();
  const { rows: c } = await pool.query<{ name: string; member_no: number; avatar_url: string | null }>(`SELECT name, member_no::int AS member_no, avatar_url FROM contacts WHERE id = $1`, [contactId]);
  const card = await ensureCard(pool, contactId);
  const st = await statusOf(pool, contactId);
  const texts = await getSetting<Record<string, string>>(pool, 'invite_card_text', {});
  const b = base.replace(/\/$/, '');
  const proxied = (u: string | null) => (u ? `${b}/_next/image?url=${encodeURIComponent(u)}&w=1080&q=80` : null);
  return {
    inviter: {
      name: c[0]?.name && c[0].name !== '微信用户' ? c[0].name : '',
      memberNo: c[0]?.member_no,
      avatarUrl: proxied(c[0]?.avatar_url ?? null),
      company: card.company ?? null,
      // 1.4.0：和活动邀请海报口径一致，非会员不印“注册用户”字样
      label: [st.isMember ? 'SAREC 会员' : '', card.company ?? '', card.title ?? ''].filter(Boolean).join(' · ')
    },
    title: texts.title?.trim() || '邀请你认识中美房地产商会',
    intro: texts.intro?.trim() || '连接中美资本，重构房地产项目协作。商会定期举办讲座和企业家交流活动，扫码了解商会和近期活动。',
    codeUrl: `${b}/api/v1/codes/chamber/${c[0]?.member_no}.png`,
    isTestCode: !wxConfigured()
  };
}

export async function cardCodePng(token: string): Promise<Buffer> {
  if (!wxConfigured()) return testCode(`pages/card/card?t=${token}`);
  return cached(`card:${ENV_VERSION}:${token}`, () => cardCode(token, ENV_VERSION));
}

/** 邀请海报素材：活动信息、邀请人、码图地址（同域，小程序 canvas 可直接下载） */
export async function posterData(contactId: string, slug: string, base: string) {
  const pool = getPool();
  const { rows: ev } = await pool.query<{
    slug: string; title: string; starts_at: Date; ends_at: Date | null; location_name: string | null; address: string | null;
    fee_cents: number; cover_url: string | null; event_status: string; topic_tags: string[];
  }>(`SELECT slug, title, starts_at, ends_at, timezone, location_name, address, fee_cents, cover_url, event_status, topic_tags FROM events WHERE slug = $1`, [slug]);
  if (!ev[0]) throw new CrmError('not_found', '找不到这场活动');
  // 1.2 线上问题 P-1/P-2：已结束的活动不能再邀请
  const end = ev[0].ends_at ?? new Date(new Date(ev[0].starts_at).getTime() + 3 * 3600_000);
  if (ev[0].event_status !== 'scheduled' || new Date(end).getTime() <= Date.now()) throw new CrmError('event_closed', '这场活动已经结束了。下一场活动发布后，就可以邀请朋友一起参加');
  const { rows: c } = await pool.query<{ name: string; member_no: number; avatar_url: string | null }>(
    `SELECT name, member_no::int AS member_no, avatar_url FROM contacts WHERE id = $1`,
    [contactId]
  );
  const card = await ensureCard(pool, contactId);
  const st = await statusOf(pool, contactId);
  const b = base.replace(/\/$/, '');
  const proxied = (u: string | null) => (u ? `${b}/_next/image?url=${encodeURIComponent(u)}&w=1080&q=80` : null);
  // 指令 136：设了成品海报，转发卡片用它的上半部分（5:4，服务器上传时已裁好）
  const fp = await import('./finishedPoster').then((m) => m.activeFinished(ev[0].slug)).catch(() => null);
  return {
    event: {
      slug: ev[0].slug,
      title: ev[0].title,
      startsAt: ev[0].starts_at,
      timezone: (ev[0] as { timezone?: string }).timezone ?? 'America/Los_Angeles',
      endsAt: ev[0].ends_at,
      locationName: ev[0].location_name,
      address: ev[0].address,
      feeCents: ev[0].fee_cents,
      coverUrl: proxied(fp ? fp.shareUrl : ev[0].cover_url)
    },
    inviter: {
      name: c[0]?.name && c[0].name !== '微信用户' ? c[0].name : '',
      memberNo: c[0]?.member_no,
      avatarUrl: proxied(c[0]?.avatar_url ?? null),
      // 1.3 D：海报同时展示本人在名片里公开的公司、职位（名片本身就是对外展示的资料）
      // 1.4.0：和活动邀请海报口径一致，非会员不印“注册用户”字样
      label: [st.isMember ? 'SAREC 会员' : '', card.company ?? '', card.title ?? ''].filter(Boolean).join(' · ')
    },
    codeUrl: `${b}/api/v1/codes/invite/${encodeURIComponent(ev[0].slug)}/${c[0]?.member_no}.png`,
    isTestCode: !wxConfigured(),
    // 1.3.3：活动有官方海报时，小程序改用服务器出图（imageUrl 带登录头下载；version 变了才重新下载）
    official: await import('./invitePoster').then((m) => m.inviteVersion(contactId, ev[0].slug)).then((v) => (v ? { version: v, imageUrl: `${b}/api/v1/poster/${encodeURIComponent(ev[0].slug)}/image` } : null)).catch(() => null)
  };
}
