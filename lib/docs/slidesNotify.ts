/**
 * 1.7.2 指令 105-3「课件上传后通知报名的人」
 * ------------------------------------------------------------------
 * - 小程序报名成功页 / 签到成功页有一项「讲座后把课件发给我」（wx.requestSubscribeMessage，一次性订阅）。
 *   1.7.4：活动页「课件上传后通知我」、「课件 ›」列表「好了通知我」也走这里，没报名的人也能勾（取消了报名的不发）。
 *   用户允许了 → event_reminder_subs 记一行 kind = 'slides'（0057 加的种类），每人每场一行。
 * - 这场的课件公开（活动页「传课件」传完直接公开，或「先不公开」改回公开）→ 给这场报了名（没取消）/ 签了到、
 *   并订阅了 slides 的人各发一次。发过的行 status = sent，再传第二份课件也不重发。
 *   课件已经公开之后才勾的人，勾完马上发。
 * - 模板 ID 在后台「设置 › 订阅消息模板：讲座课件已上传」填（crm_settings.wx_tmpl_slides；东哥在公众平台申请到以后填）。
 *   也认环境变量 WX_SUBSCRIBE_TEMPLATES.slides（{id, fields}）。都没填 = 小程序不显示这项、服务器不发，不报错。
 * - 字段：后台只填模板 ID；字段代号（thing1 / time2 …）发之前从微信「我的模板」接口读出来，按字段名自动对上
 *   （课件 / 资料名、活动 / 讲座名、时间、备注……），不用人对代号。也可以在设置里写 {id, fields} 手动指定。
 * - 测试站 / 本机：只发给测试身份（555-01xx 测试号 / test_fixed_code_phones / 邮件白名单），别人一律不发、行保持 pending。
 * 不打日志里的个人信息和密钥。
 */
import { getPool } from '@/lib/db/client';
import { getSetting } from '@/lib/crm/orders';
import { withWxToken, wxConfigured } from '@/lib/crm/wechat';
import { titleRef, resolveTemplateTitle } from '@/lib/crm/wxTemplates';
import { isProduction, testRecipientAllowed } from '@/lib/email/resend-client';
import { testPhoneAllowed } from '@/lib/crm/testPhones';

export const SLIDES_TMPL_KEY = 'wx_tmpl_slides';
/** 我们能填的几样：课件名、讲座名、讲座时间、上传时间、备注、发布方、状态 */
export type SlidesField = 'doc' | 'title' | 'time' | 'uploaded' | 'note' | 'org' | 'status';
export type SlidesTmpl = { id: string; fields?: Record<string, SlidesField> };
export const TMPL_ID_RE = /^[A-Za-z0-9_-]{20,64}$/;

/** 模板：后台设置优先（字符串 = 模板 ID；对象 = {id, fields}），没有再看环境变量 */
export async function slidesTemplate(): Promise<SlidesTmpl | null> {
  const v = await getSetting<unknown>(getPool(), SLIDES_TMPL_KEY, null).catch(() => null);
  // 指令 112：设置里写的是模板标题（title:xxx），按标题向微信取完整 ID
  const byTitle = titleRef(v);
  if (byTitle) { const id = await resolveTemplateTitle(byTitle); return id ? { id } : null; }
  if (typeof v === 'string' && TMPL_ID_RE.test(v.trim())) return { id: v.trim() };
  if (v && typeof v === 'object' && typeof (v as SlidesTmpl).id === 'string' && TMPL_ID_RE.test((v as SlidesTmpl).id)) return v as SlidesTmpl;
  try {
    const env = JSON.parse(process.env.WX_SUBSCRIBE_TEMPLATES || '{}') as Record<string, { id?: string; fields?: Record<string, string> }>;
    const e = env.slides;
    if (e?.id && TMPL_ID_RE.test(e.id)) {
      // 旧写法 fields 是 {语义: 代号}，这里翻成 {代号: 语义}
      const f = e.fields ? Object.fromEntries(Object.entries(e.fields).map(([sem, key]) => [key, sem as SlidesField])) : undefined;
      return { id: e.id, fields: f };
    }
  } catch {
    /* 环境变量格式不对 = 没配 */
  }
  return null;
}

// ── 字段对照：从「我的模板」读出 "课件名称:{{thing1.DATA}}" 这种，按字段名猜是哪一样 ─────────
type Kw = { key: string; label: string };
export function parseTemplateContent(content: string): Kw[] {
  const out: Kw[] = [];
  for (const line of content.split(/\n/)) {
    const m = line.match(/^\s*([^:：{]+)[:：]\s*\{\{\s*([a-z_]+\d+)\.DATA\s*\}\}/);
    if (m) out.push({ label: m[1].trim(), key: m[2] });
  }
  return out;
}
export function guessField(label: string, used: Set<SlidesField>): SlidesField {
  const pick = (f: SlidesField) => (used.add(f), f);
  if (/课件|资料|文件|文档|讲义|附件/.test(label)) return pick('doc');
  // 指令 112：模板「线下活动更新提醒」的「时间」填上传时间；写明开始 / 举办 / 讲座时间的才填讲座时间
  if (/时间|日期/.test(label)) return pick(/开始|举办|讲座|活动/.test(label) ? 'time' : 'uploaded');
  if (/状态|进度|结果/.test(label)) return pick('status');
  if (/发布|上传人|主办|机构|单位|发起|来源|商会|讲师|作者/.test(label)) return pick('org');
  if (/备注|说明|提示|温馨|内容|详情/.test(label)) return pick('note');
  if (/活动|讲座|课程|会议|主题|名称|标题/.test(label)) return pick(used.has('title') ? 'doc' : 'title');
  return pick(used.has('note') ? 'doc' : 'note');
}
export function mapFields(kws: Kw[]): Record<string, SlidesField> {
  const used = new Set<SlidesField>();
  return Object.fromEntries(kws.map((k) => [k.key, guessField(k.label, used)]));
}

const fieldCache = new Map<string, { at: number; fields: Record<string, SlidesField> }>();
async function fieldsFor(tm: SlidesTmpl): Promise<Record<string, SlidesField>> {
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
export type NoticeInput = { docTitle: string; eventTitle: string; startsAt: Date; timezone: string | null; uploadedAt: Date };
export function buildData(fields: Record<string, SlidesField>, v: NoticeInput): Record<string, { value: string }> {
  const tz = v.timezone || 'America/Los_Angeles';
  const text: Record<SlidesField, string> = {
    doc: v.docTitle, title: v.eventTitle, note: '讲座课件已上传，点开可下载', org: '中美房地产商会', status: '已上传',
    time: '', uploaded: ''
  };
  const data: Record<string, { value: string }> = {};
  for (const [key, sem] of Object.entries(fields)) {
    const type = key.replace(/\d+$/, '');
    const when = sem === 'uploaded' ? v.uploadedAt : v.startsAt;
    let value: string;
    if (type === 'time') value = fmt(when, tz, true);
    else if (type === 'date') value = fmt(when, tz, false);
    else if (type === 'phrase') value = sem === 'status' || sem === 'doc' ? '已上传' : '课件';
    else if (type === 'character_string') value = cut((text[sem] || '').replace(/[^\x20-\x7e]/g, '') || 'SAREC', 32);
    else if (type === 'name') value = cut(text[sem] || '商会', 10);
    else if (type === 'number') value = '1';
    else value = cut(text[sem] || (sem === 'time' || sem === 'uploaded' ? fmt(when, tz, true) : v.docTitle), 20);
    data[key] = { value };
  }
  return data;
}

async function pushSlides(tm: SlidesTmpl, openid: string, slug: string, v: NoticeInput) {
  const fields = await fieldsFor(tm);
  const data = buildData(fields, v);
  const j = await withWxToken(async (token) => {
    const res = await fetch(`https://api.weixin.qq.com/cgi-bin/message/subscribe/send?access_token=${token}`, {
      method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ touser: openid, template_id: tm.id, page: `pages/doc/doc?slug=${encodeURIComponent(slug)}&from=subscribe`, data, miniprogram_state: 'formal', lang: 'zh_CN' })
    });
    return (await res.json()) as { errcode?: number };
  }, (r) => r.errcode);
  if (j.errcode) throw new Error(`errcode ${j.errcode}`);
}

/** 测试站 / 本机只发测试身份 */
async function allowedHere(phone: string | null, email: string | null): Promise<boolean> {
  if (isProduction()) return true;
  if (phone && (await testPhoneAllowed(phone).catch(() => false))) return true;
  if (email && testRecipientAllowed(email)) return true;
  return false;
}

export type SlidesNoticeResult = { configured: boolean; due: number; sent: number; failed: number; blocked: number };

/**
 * 这场有公开的课件 → 给订阅了 slides、报名没取消的人各发一次（onlyContact：只发这一个人，勾选后马上补发用）。
 * 没配模板 / 没配微信：什么都不改，返回 configured=false。
 */
export async function notifySlides(eventId: string, onlyContact?: string): Promise<SlidesNoticeResult> {
  const pool = getPool();
  const res: SlidesNoticeResult = { configured: false, due: 0, sent: 0, failed: 0, blocked: 0 };
  const tm = await slidesTemplate();
  if (!tm || !wxConfigured()) return res;
  res.configured = true;
  const { rows: d } = await pool.query<{ slug: string; title: string; event_title: string; starts_at: Date; timezone: string | null; uploaded_at: Date }>(
    `SELECT d.slug, d.title, e.title AS event_title, e.starts_at, e.timezone, COALESCE(ls.uploaded_at, d.created_at) AS uploaded_at
       FROM chamber_docs d JOIN events e ON e.id = d.event_id LEFT JOIN lecture_slides ls ON ls.doc_id = d.id
      WHERE d.event_id = $1 AND d.is_public AND jsonb_array_length(d.pages) > 0
      ORDER BY COALESCE(ls.uploaded_at, d.created_at) DESC LIMIT 1`,
    [eventId]
  );
  const doc = d[0];
  if (!doc) return res;
  const due = await slidesDue(eventId, onlyContact);
  res.due = due.length;
  const { recordTouch } = await import('@/lib/crm/touch');
  const input: NoticeInput = { docTitle: doc.title, eventTitle: doc.event_title, startsAt: doc.starts_at, timezone: doc.timezone, uploadedAt: new Date(doc.uploaded_at) };
  for (const x of due) {
    if (!(await allowedHere(x.phone_e164, x.email))) {
      res.blocked++;
      continue;
    }
    // 先占位再发，并发 / 重复触发都只发一次
    const lock = await pool.query(`UPDATE event_reminder_subs SET status = 'sent', sent_at = now(), error = NULL WHERE id = $1 AND status IN ('pending','failed') RETURNING id`, [x.id]);
    if (!lock.rowCount) continue;
    try {
      await pushSlides(tm, x.openid, doc.slug, input);
      await recordTouch(pool, x.contact_id, 'slides', 'wx', true);
      res.sent++;
    } catch (e) {
      const msg = (e instanceof Error ? e.message : 'error').slice(0, 200);
      // 43101 = 用户没授权 / 授权已用掉：不再重试
      await pool.query(`UPDATE event_reminder_subs SET status = $2, error = $3 WHERE id = $1`, [x.id, /errcode 43101/.test(msg) ? 'skipped' : 'failed', msg]);
      console.log(`[slides-notify] template=${tm.id} error=${msg.slice(0, 80)}`);
      res.failed++;
    }
  }
  if (res.due) console.log(`[slides-notify] event=${eventId} due=${res.due} sent=${res.sent} failed=${res.failed} blocked=${res.blocked}`);
  return res;
}

/**
 * 这场还该收课件通知的人：订阅了 slides、还没发过（pending / failed）、没取消报名。
 * 发过的是 sent——同一场传第 2、3 份课件时这里查不出来，所以一人一场只发一次（指令 141）。
 */
export async function slidesDue(eventId: string, onlyContact?: string) {
  const { rows } = await getPool().query<{ id: string; contact_id: string; openid: string; phone_e164: string | null; email: string | null }>(
    `SELECT s.id, s.contact_id, s.openid, c.phone_e164, c.email
       FROM event_reminder_subs s
       JOIN contacts c ON c.id = s.contact_id
      WHERE s.event_id = $1 AND s.kind = 'slides' AND s.status IN ('pending','failed') AND ($2::uuid IS NULL OR s.contact_id = $2)
        AND NOT EXISTS (SELECT 1 FROM registrations r WHERE r.event_id = s.event_id AND r.contact_id = s.contact_id AND r.status = 'cancelled')
      LIMIT 500`,
    [eventId, onlyContact ?? null]
  );
  return rows;
}

/** 报名成功页 / 签到成功页：用户允许了「讲座后把课件发给我」（accepted 里有模板 ID 或 'slides'） */
export async function saveSlidesSubscription(contactId: string, slug: string, accepted: string[]): Promise<{ saved: boolean; sentNow: boolean }> {
  const tm = await slidesTemplate();
  if (!tm || !(accepted.includes('slides') || accepted.includes(tm.id))) return { saved: false, sentNow: false };
  const pool = getPool();
  // 1.7.4：活动页「课件上传后通知我」、「课件 ›」列表「好了通知我」——没报名的人也能勾（自己要的，只发这一次）
  const { rows } = await pool.query<{ event_id: string; openid: string | null }>(
    `SELECT e.id AS event_id, c.wechat_openid AS openid FROM events e JOIN contacts c ON c.id = $2
      WHERE e.slug = $1 AND e.event_status <> 'cancelled'
        AND NOT EXISTS (SELECT 1 FROM registrations r WHERE r.event_id = e.id AND r.contact_id = $2 AND r.status = 'cancelled')`,
    [slug, contactId]
  );
  if (!rows[0]?.openid) return { saved: false, sentNow: false };
  await pool.query(
    `INSERT INTO event_reminder_subs (event_id, contact_id, kind, openid) VALUES ($1, $2, 'slides', $3)
     ON CONFLICT (event_id, contact_id, kind) DO UPDATE SET openid = EXCLUDED.openid, accepted_at = now(),
       status = CASE WHEN event_reminder_subs.status = 'sent' THEN 'sent' ELSE 'pending' END`,
    [rows[0].event_id, contactId, rows[0].openid]
  );
  // 课件已经公开了：马上发给这个人
  const r = await notifySlides(rows[0].event_id, contactId).catch(() => null);
  return { saved: true, sentNow: !!r?.sent };
}

/** 后台「设置」页显示用 */
export async function slidesTemplateState() {
  const tm = await slidesTemplate();
  return { id: tm?.id ?? null, wx: wxConfigured() };
}
