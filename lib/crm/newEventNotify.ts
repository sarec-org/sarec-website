/**
 * 1.7.2 指令 107「新活动通知我」
 * ------------------------------------------------------------------
 * 小程序只有"一次性订阅"：用户每点一次"允许"攒 1 次，发一条消 1 次，次数能累计。
 * - 小程序在报名成功、签到成功、看板页、活动列表页顶上一条、我的页开关这几处顺手请求「新活动通知」模板
 *   （和已有的报名 / 提醒 / 课件模板一起弹，一次最多 3 个）。用户点了"允许" → POST /api/v1/me/new-event-notify → 这里 credits + 1。
 * - 商会发布新活动（events 表；主办方的活动在 org_events，碰不到）时：按地区挑开着、有次数的人，一人一条。
 *   - "发布" = 新建时勾了「公开」，或者原来不公开、改成公开的那一次。改活动不重发（new_event_pushes 每场一行，有了就不再发）。
 *   - 同一场同一人只发一次（new_event_notices UNIQUE）。次数用完不发；用户在「我的」关掉不发、次数保留。
 * - 地区：照现有的活动推广规则（lib/crm/regions.ts promoRegions，1.3.1 E 定的）：
 *   活动「在小程序首页显示在」= 本地区 → 只发常驻地区（本人填的优先，没有用推断，再没有按默认洛杉矶/橙县）是这个地区、
 *   或关注地区里有这个地区的人；= 本地区＋指定几个 → 这几个地区；= 所有地区（高峰论坛等大活动，只有管理员能选）→ 全部。
 *   即东哥 11/08「洛杉矶的活动只发洛杉矶，大活动发全部」。
 * - 模板 ID：后台「设置 › 订阅消息模板：新活动通知」（crm_settings.wx_tmpl_new_event），也认环境变量 WX_SUBSCRIBE_TEMPLATES.newEvent。
 *   没填：小程序不显示、不请求；服务器不发、不报错（这场记一行 configured=false，以后填了模板也不补发老活动）。
 * - 测试站 / 本机（VERCEL_ENV 不是 production）：一律不真发。测试身份（555-01xx / test_fixed_code_phones / 邮件白名单）
 *   以及测试机登录的 dev-openid-… 身份）记一行 status=logged 并扣次数（好走完整流程）；别人不记、不扣，只数 blocked。
 * 不打日志里的个人信息和密钥。
 */
import { getPool } from '@/lib/db/client';
import { getSetting } from '@/lib/crm/orders';
import { withWxToken, wxConfigured } from '@/lib/crm/wechat';
import { titleRef, resolveTemplateTitle } from '@/lib/crm/wxTemplates';
import { isProduction, testRecipientAllowed } from '@/lib/email/resend-client';
import { testPhoneAllowed } from '@/lib/crm/testPhones';
import { DEFAULT_REGION, promoRegions } from '@/lib/crm/regions';
import { parseTemplateContent } from '@/lib/docs/slidesNotify';

export const NEW_EVENT_TMPL_KEY = 'wx_tmpl_new_event';
export const TMPL_ID_RE = /^[A-Za-z0-9_-]{20,64}$/;
/** 一个人最多攒多少次（防刷；微信本身不限，正常人点不到这么多） */
export const MAX_CREDITS = 100;

export type NewEventField = 'title' | 'time' | 'place' | 'org' | 'note' | 'status' | 'kind' | 'region';
export type NewEventTmpl = { id: string; fields?: Record<string, NewEventField> };

/** 模板：后台设置优先（字符串 = 模板 ID；对象 = {id, fields}），没有再看环境变量 */
export async function newEventTemplate(): Promise<NewEventTmpl | null> {
  const v = await getSetting<unknown>(getPool(), NEW_EVENT_TMPL_KEY, null).catch(() => null);
  // 指令 112：设置里写的是模板标题（title:xxx），按标题向微信取完整 ID
  const byTitle = titleRef(v);
  if (byTitle) { const id = await resolveTemplateTitle(byTitle); return id ? { id } : null; }
  if (typeof v === 'string' && TMPL_ID_RE.test(v.trim())) return { id: v.trim() };
  if (v && typeof v === 'object' && typeof (v as NewEventTmpl).id === 'string' && TMPL_ID_RE.test((v as NewEventTmpl).id)) return v as NewEventTmpl;
  try {
    const env = JSON.parse(process.env.WX_SUBSCRIBE_TEMPLATES || '{}') as Record<string, { id?: string; fields?: Record<string, string> }>;
    const e = env.newEvent;
    if (e?.id && TMPL_ID_RE.test(e.id)) {
      const f = e.fields ? Object.fromEntries(Object.entries(e.fields).map(([sem, key]) => [key, sem as NewEventField])) : undefined;
      return { id: e.id, fields: f };
    }
  } catch {
    /* 环境变量格式不对 = 没配 */
  }
  return null;
}

// ── 字段对照：从「我的模板」读出 "活动名称:{{thing1.DATA}}" 这种，按字段名猜是哪一样 ─────────
export function guessField(label: string, used: Set<NewEventField>): NewEventField {
  const pick = (f: NewEventField) => (used.add(f), f);
  if (/时间|日期/.test(label)) return pick('time');
  if (/地点|地址|场地|位置/.test(label)) return pick('place');
  if (/地区|城市|区域/.test(label)) return pick('region');
  if (/状态|进度/.test(label)) return pick('status');
  if (/类型|类别|分类/.test(label)) return pick('kind');
  if (/主办|发布|机构|单位|发起|来源|商会|组织/.test(label)) return pick('org');
  if (/备注|说明|提示|温馨|内容|详情|简介/.test(label)) return pick('note');
  if (/活动|讲座|课程|会议|主题|名称|标题/.test(label)) return pick(used.has('title') ? 'note' : 'title');
  return pick(used.has('note') ? 'title' : 'note');
}
export function mapFields(label: { key: string; label: string }[]): Record<string, NewEventField> {
  const used = new Set<NewEventField>();
  return Object.fromEntries(label.map((k) => [k.key, guessField(k.label, used)]));
}

const fieldCache = new Map<string, { at: number; fields: Record<string, NewEventField> }>();
export async function fieldsFor(tm: NewEventTmpl): Promise<Record<string, NewEventField>> {
  if (tm.fields && Object.keys(tm.fields).length) return tm.fields;
  const hit = fieldCache.get(tm.id);
  if (hit && hit.at > Date.now() - 3600_000) return hit.fields;
  const j = await withWxToken(async (token) => {
    const r = await fetch(`https://api.weixin.qq.com/wxaapi/newtmpl/gettemplate?access_token=${token}`, { cache: 'no-store' });
    return (await r.json()) as { errcode?: number; data?: { priTmplId: string; content: string }[] };
  }, (r) => r.errcode);
  if (j.errcode) throw new Error(`gettemplate errcode ${j.errcode}`);
  const t = (j.data ?? []).find((x) => x.priTmplId === tm.id);
  if (!t) throw new Error('template_not_in_account');
  const fields = mapFields(parseTemplateContent(t.content));
  fieldCache.set(tm.id, { at: Date.now(), fields });
  return fields;
}

// ── 按字段类型裁剪（微信对每种类型有长度 / 格式限制） ─────────────────────────
const cut = (s: string, n: number) => (Array.from(s).length > n ? Array.from(s).slice(0, n - 1).join('') + '…' : s);
function fmt(d: Date, tz: string, withTime: boolean) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(d).map((x) => [x.type, x.value])
  );
  return `${p.year}年${p.month}月${p.day}日` + (withTime ? ` ${p.hour === '24' ? '00' : p.hour}:${p.minute}` : '');
}
export type EventInfo = { slug: string; title: string; startsAt: Date; timezone: string | null; place: string | null; region: string };
/** 一条通知的内容（不写金额、价格、付款） */
export function buildData(fields: Record<string, NewEventField>, v: EventInfo): Record<string, { value: string }> {
  const tz = v.timezone || 'America/Los_Angeles';
  const text: Record<NewEventField, string> = {
    title: v.title, place: v.place || '详见活动页', org: '中美房地产商会', note: (v.place ? v.place + ' · ' : '') + '点开报名', status: '报名中', kind: '商会活动', region: v.region,
    time: ''
  };
  const data: Record<string, { value: string }> = {};
  for (const [key, sem] of Object.entries(fields)) {
    const type = key.replace(/\d+$/, '');
    let value: string;
    if (type === 'time') value = fmt(v.startsAt, tz, true);
    else if (type === 'date') value = fmt(v.startsAt, tz, false);
    else if (type === 'phrase') value = sem === 'kind' ? '商会活动' : '报名中';
    else if (type === 'character_string') value = cut((text[sem] || '').replace(/[^\x20-\x7e]/g, '') || 'SAREC', 32);
    else if (type === 'name') value = cut(text[sem] || '商会', 10);
    else if (type === 'number') value = '1';
    else value = cut(text[sem] || (sem === 'time' ? fmt(v.startsAt, tz, true) : v.title), 20);
    data[key] = { value };
  }
  return data;
}

/** 调一次 subscribeMessage.send，返回微信的 errcode（0 = 发出） */
export async function sendRaw(tm: NewEventTmpl, openid: string, v: EventInfo, page: string): Promise<number> {
  const fields = await fieldsFor(tm);
  const data = buildData(fields, v);
  const j = await withWxToken(async (token) => {
    const res = await fetch(`https://api.weixin.qq.com/cgi-bin/message/subscribe/send?access_token=${token}`, {
      method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ touser: openid, template_id: tm.id, page, data, miniprogram_state: 'formal', lang: 'zh_CN' })
    });
    return (await res.json()) as { errcode?: number };
  }, (r) => r.errcode);
  return Number(j.errcode ?? 0);
}

async function pushOne(tm: NewEventTmpl, openid: string, v: EventInfo) {
  const code = await sendRaw(tm, openid, v, `pages/event/event?slug=${encodeURIComponent(v.slug)}&from=newevent`);
  if (code) throw new Error(`errcode ${code}`);
}

/** 测试站 / 本机：是不是测试身份（只有测试身份记录、扣次数）。dev-openid-… 是测试站没有 AppSecret 时测试机登录出来的身份 */
export async function isTestIdentity(phone: string | null, email: string | null, openid?: string | null): Promise<boolean> {
  if (openid && openid.startsWith('dev-openid-')) return true;
  if (phone && (await testPhoneAllowed(phone).catch(() => false))) return true;
  if (email && testRecipientAllowed(email)) return true;
  return false;
}

// ── 挑人 ──────────────────────────────────────────────────────────────
export type Scope = { region: string; notify_scope: string; notify_regions: string[] };
type Person = { contact_id: string; openid: string | null; phone: string | null; email: string | null };

/** 按地区挑开着、有次数的人（正式站还要有微信 openid 才发得出去）；excludeEvent：这场已经发过的人不算 */
async function audience(scope: Scope, excludeEvent: string | null): Promise<Person[]> {
  const target = promoRegions({ region: scope.region, notify_scope: scope.notify_scope, notify_regions: scope.notify_regions ?? [] });
  const { rows } = await getPool().query<Person>(
    `SELECT s.contact_id, c.wechat_openid AS openid, c.phone_e164 AS phone, c.email
       FROM new_event_subs s JOIN contacts c ON c.id = s.contact_id
      WHERE s.enabled AND s.credits > 0
        AND c.merged_into IS NULL AND NOT coalesce(c.is_placeholder, false)
        AND ($4::boolean OR c.wechat_openid IS NOT NULL)
        AND ($1::boolean OR coalesce(c.region_self, c.region_inferred, $3) = ANY($2::text[]) OR c.focus_regions && $2::text[])
        AND ($5::uuid IS NULL OR NOT EXISTS (SELECT 1 FROM new_event_notices n WHERE n.event_id = $5 AND n.contact_id = s.contact_id))
      ORDER BY s.last_accepted_at DESC NULLS LAST
      LIMIT 5000`,
    [target === 'all', target === 'all' ? [] : target, DEFAULT_REGION, !isProduction(), excludeEvent]
  );
  return rows;
}

/** 工作台发活动页「这场会通知 N 人」：按表单里选的地区 / 范围算 */
export async function previewCount(scope: Scope): Promise<{ configured: boolean; count: number; testSite: boolean; testCount?: number }> {
  const tm = await newEventTemplate();
  const people = await audience(scope, null);
  const out: { configured: boolean; count: number; testSite: boolean; testCount?: number } = {
    configured: !!tm && (wxConfigured() || !isProduction()), count: people.length, testSite: !isProduction()
  };
  if (!isProduction()) {
    let n = 0;
    for (const p of people) if (await isTestIdentity(p.phone, p.email, p.openid)) n++;
    out.testCount = n;
  }
  return out;
}

export type PushResult = {
  status: 'done' | 'already' | 'not_listed' | 'not_found' | 'busy';
  configured: boolean; audience: number; sent: number; logged: number; failed: number; blocked: number; testSite: boolean;
};

/**
 * 商会发布了一场新活动 → 发「新活动通知」。可重复调用：发过的场次直接返回上次的数（status=already），不会重发。
 * 只发：公开（is_listed）、没取消、还没开始的活动。
 */
export async function pushNewEvent(eventId: string, by: string): Promise<PushResult> {
  const pool = getPool();
  const testSite = !isProduction();
  const res: PushResult = { status: 'done', configured: false, audience: 0, sent: 0, logged: 0, failed: 0, blocked: 0, testSite };
  const { rows: ev } = await pool.query<{ slug: string; title: string; starts_at: Date; timezone: string | null; location_name: string | null; region: string; notify_scope: string; notify_regions: string[]; is_listed: boolean; event_status: string }>(
    `SELECT slug, title, starts_at, timezone, location_name, region, notify_scope, notify_regions, is_listed, event_status FROM events WHERE id = $1`,
    [eventId]
  );
  const e = ev[0];
  if (!e) return { ...res, status: 'not_found' };
  if (!e.is_listed || e.event_status === 'cancelled' || e.event_status === 'completed' || new Date(e.starts_at).getTime() < Date.now()) return { ...res, status: 'not_listed' };

  const tm = await newEventTemplate();
  res.configured = !!tm && (testSite || wxConfigured());
  // 占这一场：没发过 → 插一行；发过（finished）→ 返回上次的数；上次发到一半断了（10 分钟没收尾）→ 接着发（每人仍只发一次）
  const claim = await pool.query(
    `INSERT INTO new_event_pushes (event_id, configured, started_by) VALUES ($1, $2, $3)
     ON CONFLICT (event_id) DO UPDATE SET started_at = now(), started_by = EXCLUDED.started_by
       WHERE new_event_pushes.finished_at IS NULL AND new_event_pushes.started_at < now() - interval '10 minutes'
     RETURNING event_id`,
    [eventId, res.configured, by.slice(0, 80)]
  );
  if (!claim.rowCount) {
    const st = await pushState(eventId);
    return { ...res, ...(st ?? {}), status: st?.finishedAt ? 'already' : 'busy', testSite };
  }
  if (!res.configured || !tm) {
    await pool.query(`UPDATE new_event_pushes SET finished_at = now() WHERE event_id = $1`, [eventId]);
    console.log(`[new-event] event=${eventId} configured=false（模板没填 / 微信没配，不发）`);
    return res;
  }

  const people = await audience({ region: e.region, notify_scope: e.notify_scope, notify_regions: e.notify_regions }, eventId);
  res.audience = people.length;
  const info: EventInfo = { slug: e.slug, title: e.title, startsAt: new Date(e.starts_at), timezone: e.timezone, place: e.location_name, region: e.region };
  const { recordTouch } = await import('@/lib/crm/touch');

  const one = async (p: Person) => {
    if (testSite && !(await isTestIdentity(p.phone, p.email, p.openid))) {
      res.blocked++;
      return;
    }
    // 先占位（一人一场一行），再扣次数；扣不到（刚好用完 / 刚关掉）就把占位改成 skipped
    const lock = await pool.query(
      `INSERT INTO new_event_notices (event_id, contact_id, status) VALUES ($1, $2, $3) ON CONFLICT (event_id, contact_id) DO NOTHING RETURNING id`,
      [eventId, p.contact_id, testSite ? 'logged' : 'sent']
    );
    if (!lock.rowCount) return;
    const spend = await pool.query(
      `UPDATE new_event_subs SET credits = credits - 1, sent_total = sent_total + 1, updated_at = now()
        WHERE contact_id = $1 AND enabled AND credits > 0 RETURNING credits`,
      [p.contact_id]
    );
    if (!spend.rowCount) {
      await pool.query(`UPDATE new_event_notices SET status = 'skipped', error = 'no_credit' WHERE id = $1`, [lock.rows[0].id]);
      return;
    }
    if (testSite) {
      res.logged++;
      return;
    }
    try {
      await pushOne(tm, p.openid as string, info);
      await recordTouch(pool, p.contact_id, 'new_event', 'wx', false);
      res.sent++;
    } catch (err) {
      const msg = (err instanceof Error ? err.message : 'error').slice(0, 200);
      const noQuota = /errcode 43101/.test(msg); // 微信说这个人没有可用次数了：以微信为准，清零
      await pool.query(`UPDATE new_event_notices SET status = $2, error = $3 WHERE id = $1`, [lock.rows[0].id, noQuota ? 'skipped' : 'failed', msg]);
      await pool.query(
        noQuota
          ? `UPDATE new_event_subs SET credits = 0, sent_total = greatest(sent_total - 1, 0), updated_at = now() WHERE contact_id = $1`
          : `UPDATE new_event_subs SET credits = least(credits + 1, ${MAX_CREDITS}), sent_total = greatest(sent_total - 1, 0), updated_at = now() WHERE contact_id = $1`,
        [p.contact_id]
      );
      res.failed++;
    }
  };
  // 一次 8 个并发，几百人几秒内发完
  for (let i = 0; i < people.length; i += 8) await Promise.all(people.slice(i, i + 8).map((p) => one(p).catch(() => { res.failed++; })));

  await pool.query(
    `UPDATE new_event_pushes SET audience = audience + $2, sent = sent + $3, logged = logged + $4, failed = failed + $5, blocked = blocked + $6, finished_at = now() WHERE event_id = $1`,
    [eventId, res.audience, res.sent, res.logged, res.failed, res.blocked]
  );
  console.log(`[new-event] event=${eventId} audience=${res.audience} sent=${res.sent} logged=${res.logged} failed=${res.failed} blocked=${res.blocked}`);
  return res;
}

/** 工作台：这场发没发过、发了多少 */
export async function pushState(eventId: string) {
  const { rows } = await getPool().query<{ configured: boolean; audience: number; sent: number; logged: number; failed: number; blocked: number; started_by: string | null; started_at: Date; finished_at: Date | null }>(
    `SELECT configured, audience, sent, logged, failed, blocked, started_by, started_at, finished_at FROM new_event_pushes WHERE event_id = $1`,
    [eventId]
  );
  const r = rows[0];
  if (!r) return null;
  return { configured: r.configured, audience: r.audience, sent: r.sent, logged: r.logged, failed: r.failed, blocked: r.blocked, startedBy: r.started_by, startedAt: r.started_at, finishedAt: r.finished_at };
}

/** 工作台：这场发给了谁（名字 + 结果；不给手机号、openid） */
export async function pushRecipients(eventId: string) {
  const { rows } = await getPool().query<{ name: string | null; member_no: number; status: string; created_at: Date }>(
    `SELECT NULLIF(c.name, '微信用户') AS name, c.member_no::int AS member_no, n.status, n.created_at
       FROM new_event_notices n JOIN contacts c ON c.id = n.contact_id WHERE n.event_id = $1 ORDER BY n.created_at LIMIT 500`,
    [eventId]
  );
  return rows;
}

// ── 用户自己 ──────────────────────────────────────────────────────────
export async function mySub(contactId: string) {
  const tm = await newEventTemplate();
  const { rows } = await getPool().query<{ credits: number; enabled: boolean }>(`SELECT credits, enabled FROM new_event_subs WHERE contact_id = $1`, [contactId]);
  return { templateId: tm?.id ?? null, enabled: rows[0] ? rows[0].enabled : false, credits: rows[0]?.credits ?? 0, subscribed: !!rows[0] };
}

/** 用户点了"允许"：次数 + 1，并打开（在「我的」关掉过的，点"有新活动通知我"等于重新打开） */
export async function acceptOnce(contactId: string) {
  const tm = await newEventTemplate();
  if (!tm) return { ...(await mySub(contactId)), saved: false };
  await getPool().query(
    `INSERT INTO new_event_subs (contact_id, credits, enabled, accepted_total, last_accepted_at) VALUES ($1, 1, true, 1, now())
     ON CONFLICT (contact_id) DO UPDATE SET credits = least(new_event_subs.credits + 1, ${MAX_CREDITS}), enabled = true, disabled_at = NULL,
       accepted_total = new_event_subs.accepted_total + 1, last_accepted_at = now(), updated_at = now()`,
    [contactId]
  );
  return { ...(await mySub(contactId)), saved: true };
}

/** 「我的」里关掉 / 打开（关掉不发、次数保留） */
export async function setEnabled(contactId: string, on: boolean) {
  await getPool().query(
    `INSERT INTO new_event_subs (contact_id, enabled, disabled_at) VALUES ($1, $2, CASE WHEN $2 THEN NULL ELSE now() END)
     ON CONFLICT (contact_id) DO UPDATE SET enabled = $2, disabled_at = CASE WHEN $2 THEN NULL ELSE now() END, updated_at = now()`,
    [contactId, on]
  );
  return mySub(contactId);
}

/** 后台「设置」页显示用 */
export async function newEventTemplateState() {
  const tm = await newEventTemplate();
  return { id: tm?.id ?? null, wx: wxConfigured() };
}
