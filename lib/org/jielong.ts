/**
 * 1.7.2「报名接龙」（指令 101 + 101 补充 + 106 第 1 条；样本 ~/WeChatProjects/活动工具开放_样本/报名接龙_样本/，10 个待定点按开发窗口建议定）。
 * 迁移 0056（jielongs / jielong_entries / jielong_subs / jielong_notices；org_exports 加 jielong_id；举报加 jielong）。
 *
 * 规矩（活动工具开放方案 第三节第 2 条）：
 * - 只做"活动报名接龙"：必须有时间、地点（线下地点 / 线上会议）；只有名字＋人数＋选项＋短留言；无图、无评论、无奖励。
 * - 只有主办方（「办活动」开通的负责人 / 帮手）能发起；发起、留言都过微信文本检测；可举报（ugc_reports kind = jielong）、后台可下架。
 * - 小程序不收钱：说明文字里写了钱数（$200、300 元…）或收款方式 / 账号（转账、Zelle、收款码…）一律拦下，
 *   提示"交费的事请写在活动海报上"；"费用和交法见活动海报"这种句子放行。"提醒主办方核对"只是给主办方一个提醒，不经手钱。
 * - 名单只显示本人写的名字、人数、勾的项、留言；不显示手机号、微信昵称（本表根本不存）。名字默认带资料里的称呼，没有就空着让填。
 * - 线上：会议号 / 密码 / 链接只给已报名的人和主办方；群卡片、名单、复制到群的文字都不带。
 * - 满 N 人才开：到人数自动通知所有已报名的人；截止还不够只提醒主办方，主办方一键「取消并通知大家」。
 * - 双时区：服务器给发起人城市＋另一边（洛杉矶 ↔ 北京）两个时间和各自的 UTC 偏移，小程序按手机时区把看的人那边放前面。
 * - 群卡片标题「标题 · 已报 N 人」：转发那一刻带最新数（不用动态消息）。
 * - 复制到群的文字：只有主办方复制时带「✓」（已确认），别人复制不带。
 * - 通知用现有「活动开始提醒」订阅模板（WX_SUBSCRIBE_TEMPLATES.reminder / two_hours）；只在正式站、配了微信密钥时真发，其他环境只记录。
 */
import { randomBytes } from 'node:crypto';
import { getPool, withTransaction } from '@/lib/db/client';
import { CrmError } from '@/lib/crm/events';
import { msgSecCheck } from '@/lib/crm/contentSec';
import { subscribeTemplates } from '@/lib/crm/reminders';
import { withWxToken, wxConfigured } from '@/lib/crm/wechat';
import type { Db } from '@/lib/crm/profile';
import type { Staff } from '@/lib/crm/auth';
import { audit } from '@/lib/crm/staff';
import { markGuestIfNew } from './guest';
import { bannedWord } from './texts';
import { EXPORT_TTL_MIN, eventAccess, myOrgs, openMode, randCode, toolOn, whenText } from './service';

// ── 常量 ─────────────────────────────────────────────────────────────
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const PAGE = 'pages/jielong/view';
export const MAX_OPTIONS = 6;
const LA = 'America/Los_Angeles';
const BJ = 'Asia/Shanghai';
/** 发起人可选的城市（双时区里的第一个） */
export const CITIES: { tz: string; city: string }[] = [
  { tz: LA, city: '洛杉矶' }, { tz: 'America/New_York', city: '纽约' }, { tz: 'America/Chicago', city: '芝加哥' }, { tz: BJ, city: '北京' }
];
const cityOf = (tz: string) => CITIES.find((c) => c.tz === tz)?.city ?? '洛杉矶';

type Input = Record<string, unknown>;
const str = (v: unknown, max: number) => (typeof v === 'string' ? Array.from(v.trim()).slice(0, max).join('') : '');
function parseDate(v: unknown): Date | null {
  if (v == null || v === '') return null;
  const d = new Date(String(v));
  return Number.isNaN(d.getTime()) ? null : d;
}
const sha = async (s: string) => (await import('node:crypto')).createHash('sha256').update(s, 'utf8').digest('hex');

// ── 钱的字样（说明、选项、留言里都不许出现） ──────────────────────────
// 拦：钱数（$200、¥300、200 元、50 美元、RMB 100、30 刀…）、收款方式 / 账号（转账、汇款、Zelle、Venmo、支付宝、收款码、卡号…）、AA 制。
// 放行："费用和交法见活动海报"、"费用自理"这种不带数字、不带收款方式的句子。
const MONEY: RegExp[] = [
  /[$¥￥€£]\s*\d[\d,.]*/,
  /\d[\d,.]*\s*(?:元|块钱|美元|美金|刀|人民币|港币|加币|RMB|USD|CNY|dollars?|bucks)/i,
  /(?:RMB|USD|CNY|US\$)\s*\d[\d,.]*/i,
  /收款|转账|汇款|打款|付款|代收|红包|支付宝|微信支付|Zelle|Venmo|PayPal|Cash\s?App|收款码|付款码|账号|帐号|卡号|银行卡/i,
  // AA 只认大写、前后不挨着英文字母（Isaac / Aaron / Bazaar 不算）
  /(?:^|[^A-Za-z])(AA制?)(?![A-Za-z])/i,
  // 「N 块」照拦；只放行「第 N 块」和「N 块场地 / 地 / 板 / 区」这类说场地的（回归 R172-14）
  /(?:^\s*|[^第\d,.\s]\s*)(\d[\d,.]*\s*块)(?!\s*(?:场地|空地|草坪|地|板|区|木板|白板|屏))/
];
export function moneyHit(text: string): string | null {
  for (const re of MONEY) {
    const m = re.exec(text || '');
    if (m) return (m[1] || m[0]).trim();
  }
  return null;
}

// ── 时间：发起人城市＋另一边 ───────────────────────────────────────────
const WD = ['日', '一', '二', '三', '四', '五', '六'];
function wall(d: Date, tz: string) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit', weekday: 'short' })
      .formatToParts(d).map((x) => [x.type, x.value])
  );
  return { y: +p.year, m: +p.month, d: +p.day, h: +p.hour % 24, mi: +p.minute, wd: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday) };
}
const two = (n: number) => (n < 10 ? '0' : '') + n;
export function dayTime(d: Date, tz: string) {
  const w = wall(new Date(d), tz);
  return `${w.m}/${w.d} 周${WD[w.wd]} ${w.h}:${two(w.mi)}`;
}
/** 这个时区在这一刻比 UTC 早多少分钟（夏令时自动算） */
export function offsetMin(d: Date, tz: string) {
  const w = wall(new Date(d), tz);
  const asUtc = Date.UTC(w.y, w.m - 1, w.d, w.h, w.mi);
  return Math.round((asUtc - Math.floor(new Date(d).getTime() / 60000) * 60000) / 60000);
}
export function timesOf(d: Date, tz: string) {
  const other = tz === BJ ? LA : BJ;
  return [tz, other].map((z) => ({ city: cityOf(z), tz: z, text: dayTime(d, z), offset: offsetMin(d, z) }));
}

// ── 行 ───────────────────────────────────────────────────────────────
export type Opt = { key: string; label: string; note: string };
export type Jl = {
  id: string; code: string; organizer_id: string; event_id: string | null; mode: 'full' | 'names'; title: string; starts_at: Date; timezone: string;
  online: boolean; location_name: string | null; address: string | null; meeting_id: string | null; meeting_pwd: string | null; meeting_link: string | null;
  options: Opt[]; max_party: number; allow_note: boolean; deadline_at: Date | null; capacity: number | null; min_people: number | null; description: string | null;
  status: 'open' | 'review' | 'cancelled' | 'taken_down'; sec_status: string | null; taken_down_reason: string | null; min_reached_at: Date | null;
  deadline_warned_at: Date | null; short_warned_at: Date | null; cancelled_at: Date | null; created_by: string | null; created_at: Date; updated_at: Date;
};
type JlPub = Jl & { org_name: string; org_status: string; ev_title: string | null; ev_status: string | null };
type Entry = { id: string; contact_id: string; name: string; party: number; companions: string[]; options: string[]; note: string | null; confirmed_at: Date | null; nudged_at: Date | null; joined_at: Date };

const deadlineOf = (j: Pick<Jl, 'deadline_at' | 'starts_at'>) => new Date(j.deadline_at ?? j.starts_at);
const placeText = (j: Pick<Jl, 'online' | 'location_name'>) => (j.online ? `线上 · ${j.location_name || '会议'}` : j.location_name || '');

async function byCode(db: Db, code: string, lock = false): Promise<JlPub> {
  const c = String(code || '').trim().toUpperCase();
  if (!/^[A-Z0-9]{10}$/.test(c)) throw new CrmError('not_found', '链接有误，找不到这个报名接龙');
  const { rows } = await db.query<JlPub>(
    `SELECT j.*, o.name AS org_name, o.status AS org_status, e.title AS ev_title, e.status AS ev_status
       FROM jielongs j JOIN organizers o ON o.id = j.organizer_id LEFT JOIN org_events e ON e.id = j.event_id
      WHERE j.code = $1 ${lock ? 'FOR UPDATE OF j' : ''}`,
    [c]
  );
  if (!rows[0]) throw new CrmError('not_found', '找不到这个报名接龙');
  return rows[0];
}

/** 这个人在这个接龙的主办方里是什么角色（不是 = null） */
async function roleIn(contactId: string | null, orgId: string): Promise<'owner' | 'helper' | null> {
  if (!contactId) return null;
  const m = (await myOrgs(contactId)).find((o) => o.id === orgId);
  return m ? m.role : null;
}
async function requireOrganizer(contactId: string, j: Pick<Jl, 'organizer_id'>, need: 'helper' | 'owner' = 'helper') {
  const r = await roleIn(contactId, j.organizer_id);
  if (!r) throw new CrmError('not_found', '找不到这个报名接龙，或者您不是主办方');
  if (need === 'owner' && r !== 'owner') throw new CrmError('forbidden', '这项只有负责人能做（帮手不能）');
  return r;
}

async function openidOf(contactId: string): Promise<string | null> {
  const { rows } = await getPool().query<{ o: string | null }>(`SELECT wechat_openid AS o FROM contacts WHERE id = $1`, [contactId]);
  const o = rows[0]?.o ?? null;
  return o && !o.startsWith('dev-openid-') ? o : null;
}
async function secCheck(contactId: string, text: string): Promise<string> {
  if (!text.trim()) return 'pass';
  const r = await msgSecCheck(text, await openidOf(contactId), 1);
  if (r === 'risky') throw new CrmError('bad_request', '内容没通过微信的内容检测，请改一下文字');
  return r;
}
/** 机器检测算不算过（和主办方活动同一个口径）：pass 算；测试站没配微信密钥时 skipped 也算 */
const machineOk = (r: string | null) => r === 'pass' || (r === 'skipped' && process.env.VERCEL_ENV !== 'production');

function noMoney(what: string, text: string) {
  const hit = moneyHit(text);
  if (hit) throw new CrmError('bad_request', `${what}里有「${hit}」。小程序里不写费用数字、交费方式和账号，交费的事请写在活动海报上；删掉这几个字才能${what === '留言' ? '报名' : '发起'}`);
  const bad = bannedWord(text);
  if (bad) throw new CrmError('bad_request', `${what}里有不能用的字「${bad}」，请改一下`);
}

// ── 发起 / 改 ────────────────────────────────────────────────────────
/** 发起页要的：我是哪个主办方、能挂哪几场活动、挂了的那场带过来的时间地点 */
export async function setup(contactId: string, eventId?: string | null) {
  if (!(await toolOn())) throw new CrmError('org_off', '活动工具暂停使用，请稍后再来');
  const orgs = await myOrgs(contactId);
  if (!orgs.length) throw new CrmError('not_organizer', '先在「我的 → 办活动」开通主办方，就能发起报名接龙');
  const ids = orgs.map((o) => o.id);
  const { rows: evs } = await getPool().query<{ id: string; organizer_id: string; title: string; starts_at: Date; ends_at: Date | null; timezone: string; location_name: string | null; address: string | null; jl: string | null }>(
    `SELECT e.id, e.organizer_id, e.title, e.starts_at, e.ends_at, e.timezone, e.location_name, e.address,
            (SELECT j.code FROM jielongs j WHERE j.event_id = e.id AND j.status IN ('open', 'review') ORDER BY j.created_at DESC LIMIT 1) AS jl
       FROM org_events e WHERE e.organizer_id = ANY($1::uuid[]) AND e.status IN ('published', 'review') AND e.starts_at > now()
      ORDER BY e.starts_at LIMIT 30`,
    [ids]
  );
  const ev = (e: (typeof evs)[number]) => ({
    id: e.id, title: e.title, when: whenText(e), startsAt: e.starts_at, timezone: e.timezone, locationName: e.location_name, address: e.address,
    times: timesOf(e.starts_at, e.timezone), jielong: e.jl, org: e.organizer_id
  });
  let picked = null;
  if (eventId) {
    const found = evs.find((e) => e.id === eventId);
    if (!found) await eventAccess(getPool(), contactId, eventId, 'helper'); // 别家 / 乱填 → "找不到"；自己的但已过期 → 下面说清
    if (!found) throw new CrmError('bad_request', '这场活动已经开始、取消或下架了，不能再挂接龙');
    picked = ev(found);
  }
  const { rows: last } = await getPool().query<{ timezone: string }>(`SELECT timezone FROM jielongs WHERE created_by = $1 ORDER BY created_at DESC LIMIT 1`, [contactId]);
  return {
    orgs: orgs.map((o) => ({ id: o.id, name: o.name, role: o.role })),
    events: evs.map(ev), picked, cities: CITIES, timezone: last[0]?.timezone ?? LA, maxOptions: MAX_OPTIONS
  };
}

type Clean = {
  mode: 'full' | 'names'; title: string; eventId: string | null; startsAt: Date; timezone: string; online: boolean; locationName: string; address: string | null;
  meetingId: string | null; meetingPwd: string | null; meetingLink: string | null; options: Opt[]; maxParty: number; allowNote: boolean;
  deadlineAt: Date | null; capacity: number | null; minPeople: number | null; description: string | null;
};

async function clean(contactId: string, orgId: string, b: Input, isNew: boolean): Promise<Clean> {
  const mode = b.mode === 'names' ? 'names' : 'full';
  const title = str(b.title, 30);
  if (Array.from(title).length < 2) throw new CrmError('bad_request', '标题至少写 2 个字');
  let eventId: string | null = typeof b.eventId === 'string' && UUID.test(b.eventId) ? b.eventId : null;
  let startsAt = parseDate(b.startsAt);
  let timezone = CITIES.some((c) => c.tz === b.timezone) ? String(b.timezone) : LA;
  let locationName = str(b.locationName, 40);
  let address: string | null = str(b.address, 120) || null;
  const online = b.online === true;
  if (eventId) {
    // 挂已有活动：时间地点从那场带过来（只认自己主办方的活动）
    const { ev } = await eventAccess(getPool(), contactId, eventId, 'helper');
    if (ev.organizer_id !== orgId) throw new CrmError('bad_request', '只能挂同一个主办方的活动');
    if (['cancelled', 'taken_down', 'rejected'].includes(ev.status)) throw new CrmError('bad_request', '这场活动已取消或下架，不能挂接龙');
    startsAt = new Date(ev.starts_at);
    timezone = CITIES.some((c) => c.tz === ev.timezone) ? ev.timezone : timezone;
    if (!online) { locationName = ev.location_name || locationName; address = ev.address || address; }
  } else eventId = null;
  if (!startsAt) throw new CrmError('bad_request', '请选活动时间');
  if (isNew && startsAt.getTime() < Date.now() - 3600_000) throw new CrmError('bad_request', '活动时间已经过了，请改一下日期');
  let meetingId: string | null = null, meetingPwd: string | null = null, meetingLink: string | null = null;
  if (online) {
    locationName = locationName || '线上会议';
    address = null;
    meetingId = str(b.meetingId, 40) || null;
    meetingPwd = str(b.meetingPwd, 20) || null;
    meetingLink = str(b.meetingLink, 300) || null;
    if (meetingLink && !/^https?:\/\/\S+$/i.test(meetingLink)) throw new CrmError('bad_request', '进会链接要以 https:// 开头');
    if (!meetingId && !meetingLink) throw new CrmError('bad_request', '线上活动请写会议号或进会链接（只有报了名的人看得到）');
  } else if (!locationName) throw new CrmError('bad_request', '请写地点（线上活动选「线上」）');
  // 选项：最多 6 个，每个名字 ≤ 10 字、备注 ≤ 30 字；只报名字模式没有选项
  let options: Opt[] = [];
  if (mode === 'full' && Array.isArray(b.options)) {
    const seen = new Set<string>();
    for (const o of b.options as unknown[]) {
      const x = (o && typeof o === 'object' ? o : {}) as Record<string, unknown>;
      const label = str(x.label, 10);
      if (!label || seen.has(label)) continue;
      seen.add(label);
      const key = typeof x.key === 'string' && /^o\d{1,3}$/.test(x.key) ? x.key : '';
      options.push({ key, label, note: str(x.note, 30) });
    }
    if (options.length > MAX_OPTIONS) throw new CrmError('bad_request', `选项最多 ${MAX_OPTIONS} 个`);
    // 补 key（老的 key 不变，名单上勾过的还认得）
    let n = Math.max(0, ...options.map((o) => Number(o.key.slice(1)) || 0));
    const used = new Set(options.map((o) => o.key).filter(Boolean));
    options = options.map((o) => (o.key && used.has(o.key) ? o : { ...o, key: `o${++n}` }));
  }
  const maxParty = mode === 'names' ? 1 : Number(b.maxParty ?? 1);
  if (!Number.isInteger(maxParty) || maxParty < 1 || maxParty > 10) throw new CrmError('bad_request', '每人可报几位写 1–10');
  const allowNote = mode === 'full' && b.allowNote === true;
  const deadlineAt = parseDate(b.deadlineAt);
  if (deadlineAt && deadlineAt.getTime() > startsAt.getTime()) throw new CrmError('bad_request', '截止时间要早于活动开始');
  const capRaw = b.capacity == null || b.capacity === '' || b.capacity === 0 ? null : Number(b.capacity);
  if (capRaw != null && (!Number.isInteger(capRaw) || capRaw < 1 || capRaw > 2000)) throw new CrmError('bad_request', '人数上限写 1–2000，或选「不设」');
  const minRaw = b.minPeople == null || b.minPeople === '' || b.minPeople === 0 ? null : Number(b.minPeople);
  if (minRaw != null && (!Number.isInteger(minRaw) || minRaw < 2 || minRaw > 500)) throw new CrmError('bad_request', '「满几人才开」写 2–500');
  if (minRaw != null && capRaw != null && minRaw > capRaw) throw new CrmError('bad_request', '「满几人才开」不能比人数上限还多');
  const description = str(b.description, 500) || null;
  noMoney('标题', title);
  noMoney('说明', description ?? '');
  noMoney('地点', [locationName, address].filter(Boolean).join(' '));
  noMoney('选项', options.map((o) => `${o.label} ${o.note}`).join(' '));
  return { mode, title, eventId, startsAt, timezone, online, locationName, address, meetingId, meetingPwd, meetingLink, options, maxParty, allowNote, deadlineAt, capacity: capRaw, minPeople: minRaw, description };
}
const secText = (x: Clean) => [x.title, x.description, x.locationName, x.address, ...x.options.map((o) => `${o.label} ${o.note}`)].filter(Boolean).join('\n');

export async function create(contactId: string, b: Input) {
  if (!(await toolOn())) throw new CrmError('org_off', '活动工具暂停使用，请稍后再来');
  const orgs = await myOrgs(contactId);
  const m = (typeof b.org === 'string' && orgs.find((o) => o.id === b.org)) || orgs[0];
  if (!m) throw new CrmError('not_organizer', '先在「我的 → 办活动」开通主办方，就能发起报名接龙');
  if (m.status !== 'active') throw new CrmError('forbidden', '主办方已停用，不能发起报名接龙');
  const x = await clean(contactId, m.id, b, true);
  const sec = await secCheck(contactId, secText(x));
  // 先发后审（和主办方活动一样）：机器检测过了直接公开；没出结果的（正式站 skipped / review / error）等商会看一眼
  const status = machineOk(sec) && (await openMode()) === 'auto' ? 'open' : machineOk(sec) && m.review_left <= 0 ? 'open' : 'review';
  const { rows } = await getPool().query<{ id: string; code: string }>(
    `INSERT INTO jielongs (code, organizer_id, event_id, mode, title, starts_at, timezone, online, location_name, address, meeting_id, meeting_pwd, meeting_link,
        options, max_party, allow_note, deadline_at, capacity, min_people, description, status, sec_status, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23) RETURNING id, code`,
    [randCode(10), m.id, x.eventId, x.mode, x.title, x.startsAt, x.timezone, x.online, x.locationName, x.address, x.meetingId, x.meetingPwd, x.meetingLink,
      JSON.stringify(x.options), x.maxParty, x.allowNote, x.deadlineAt, x.capacity, x.minPeople, x.description, status, sec, contactId]
  );
  return {
    id: rows[0].id, code: rows[0].code, status,
    message: status === 'open' ? '已发起。下一步：点「发到群」转给大家' : '已提交。内容检测还没出结果，商会看一眼就公开（通常当天）；公开前只有您和帮手看得到'
  };
}

export async function update(contactId: string, code: string, b: Input) {
  const j = await byCode(getPool(), code);
  await requireOrganizer(contactId, j);
  if (j.status === 'taken_down' || j.status === 'cancelled') throw new CrmError('bad_request', '这个接龙已取消或下架，不能再改');
  const x = await clean(contactId, j.organizer_id, { ...b, eventId: b.eventId === undefined ? j.event_id : b.eventId }, false);
  const textChanged = secText(x) !== secText({ ...x, title: j.title, description: j.description, locationName: j.location_name ?? '', address: j.address, options: j.options });
  let { status, sec_status: sec } = j;
  if (textChanged) {
    sec = await secCheck(contactId, secText(x));
    if (!machineOk(sec)) status = 'review';
  }
  const { rows: cnt } = await getPool().query<{ n: number; maxp: number }>(`SELECT coalesce(sum(party), 0)::int AS n, coalesce(max(party), 0)::int AS maxp FROM jielong_entries WHERE jielong_id = $1 AND status = 'in'`, [j.id]);
  if (x.capacity != null && cnt[0].n > x.capacity) throw new CrmError('bad_request', `已经报了 ${cnt[0].n} 人，人数上限不能比这个少`);
  if (x.maxParty < cnt[0].maxp) throw new CrmError('bad_request', `已经有人报了 ${cnt[0].maxp} 位，「每人可报几位」不能比这个少`);
  await getPool().query(
    `UPDATE jielongs SET event_id=$2, mode=$3, title=$4, starts_at=$5, timezone=$6, online=$7, location_name=$8, address=$9, meeting_id=$10, meeting_pwd=$11, meeting_link=$12,
            options=$13, max_party=$14, allow_note=$15, deadline_at=$16, capacity=$17, min_people=$18, description=$19, status=$20, sec_status=$21,
            deadline_warned_at = CASE WHEN deadline_at IS DISTINCT FROM $16 THEN NULL ELSE deadline_warned_at END,
            short_warned_at = CASE WHEN deadline_at IS DISTINCT FROM $16 OR min_people IS DISTINCT FROM $18 THEN NULL ELSE short_warned_at END,
            updated_at = now() WHERE id = $1`,
    [j.id, x.eventId, x.mode, x.title, x.startsAt, x.timezone, x.online, x.locationName, x.address, x.meetingId, x.meetingPwd, x.meetingLink,
      JSON.stringify(x.options), x.maxParty, x.allowNote, x.deadlineAt, x.capacity, x.minPeople, x.description, status, sec]
  );
  await checkMinReached(j.id);
  return { ok: true, status, message: status === 'review' && j.status !== 'review' ? '已保存。改过的文字要等商会看一眼再公开' : '已保存，大家看到的已经是新的了' };
}

/** 改的时候取原来的（发起页回填） */
export async function forEdit(contactId: string, code: string) {
  const j = await byCode(getPool(), code);
  await requireOrganizer(contactId, j);
  return {
    jielong: {
      code: j.code, mode: j.mode, title: j.title, eventId: j.event_id, eventTitle: j.ev_title, startsAt: j.starts_at, timezone: j.timezone, online: j.online,
      locationName: j.location_name, address: j.address, meetingId: j.meeting_id, meetingPwd: j.meeting_pwd, meetingLink: j.meeting_link, options: j.options,
      maxParty: j.max_party, allowNote: j.allow_note, deadlineAt: j.deadline_at, capacity: j.capacity, minPeople: j.min_people, description: j.description, status: j.status
    }
  };
}

// ── 看 / 报名（任何人） ───────────────────────────────────────────────
async function visibility(j: JlPub, isOrg: boolean): Promise<string | null> {
  if (!(await toolOn())) return '活动工具暂停使用，请稍后再来，或直接联系主办方';
  if (j.org_status !== 'active' || j.status === 'taken_down' || ['taken_down', 'rejected'].includes(j.ev_status ?? '')) return '这个报名接龙已下架';
  if (j.status === 'review' && !isOrg) return '这个报名接龙正在等商会看一眼，好了就能报名';
  return null;
}

async function entries(db: Db, jlId: string): Promise<Entry[]> {
  const { rows } = await db.query<Entry>(
    `SELECT id, contact_id, name, party, companions, options, note, confirmed_at, nudged_at, joined_at FROM jielong_entries
      WHERE jielong_id = $1 AND status = 'in' ORDER BY joined_at, created_at`,
    [jlId]
  );
  return rows;
}

function totals(j: Jl, es: Entry[]) {
  const people = es.reduce((a, e) => a + e.party, 0);
  const confirmed = es.filter((e) => e.confirmed_at).reduce((a, e) => a + e.party, 0);
  const perOption = j.options.map((o) => ({ key: o.key, label: o.label, n: es.filter((e) => e.options.includes(o.key)).reduce((a, e) => a + e.party, 0) }));
  return { people, entries: es.length, confirmed, perOption };
}

/** 复制到群的文字：和群里手打的接龙一个样子（标题＋时间地点＋序号名单＋合计）。✓ 只有主办方复制时带 */
export function groupText(j: Jl & { ev_title?: string | null }, es: Entry[], withConfirm: boolean): string {
  const t = timesOf(j.starts_at, j.timezone);
  const lbl = new Map(j.options.map((o) => [o.key, o.label]));
  const s = totals(j, es);
  const lines: string[] = [`【报名接龙】${j.title}`];
  if (j.ev_title && j.ev_title !== j.title) lines.push(j.ev_title);
  lines.push(`时间：${t[0].city} ${t[0].text}`, `　　　${t[1].city} ${t[1].text}`);
  lines.push(`地点：${j.online ? `线上 · ${j.location_name || '会议'}（报名后可见进会方式）` : [j.location_name, j.address].filter(Boolean).join(' · ')}`);
  if (j.options.length) lines.push(`选项：${j.options.map((o) => o.label).join(' / ')}`);
  if (j.min_people) lines.push(`满 ${j.min_people} 人开${s.people >= j.min_people ? '（已满，确定开）' : `（还差 ${j.min_people - s.people} 人）`}`);
  lines.push('');
  if (!es.length) lines.push('（还没有人报名）');
  es.forEach((e, i) => {
    const opts = e.options.map((k) => lbl.get(k)).filter(Boolean).join('+');
    const who = e.companions.length ? `${e.name}（${e.companions.join('、')}）` : e.name;
    lines.push([`${i + 1}. ${who}`, j.mode === 'full' ? `${e.party}人` : '', opts, e.note ? `「${e.note}」` : '', withConfirm && e.confirmed_at ? '✓' : ''].filter(Boolean).join('  '));
  });
  lines.push('');
  lines.push(`合计：共 ${s.people} 人${s.perOption.map((o) => ` | ${o.label} ${o.n}`).join('')}`);
  if (withConfirm) lines.push(`已确认 ${s.confirmed} / ${s.people}`);
  lines.push(`截止：${cityOf(j.timezone)} ${dayTime(deadlineOf(j), j.timezone)}`);
  lines.push('报名、改人数、取消请点群里的「报名接龙」卡片，序号自动排');
  return lines.join('\n');
}

export async function view(code: string, contactId: string | null) {
  const pool = getPool();
  const j = await byCode(pool, code);
  const role = await roleIn(contactId, j.organizer_id);
  const isOrg = !!role;
  const why = await visibility(j, isOrg);
  if (why) return { closed: true, reason: why, organizer: { name: j.org_name } };
  const es = await entries(pool, j.id);
  const s = totals(j, es);
  const lbl = new Map(j.options.map((o) => [o.key, o.label]));
  const now = Date.now();
  const started = new Date(j.starts_at).getTime() <= now;
  const deadlinePassed = deadlineOf(j).getTime() <= now;
  const mineIdx = contactId ? es.findIndex((e) => e.contact_id === contactId) : -1;
  const mine = mineIdx >= 0 ? es[mineIdx] : null;
  // 名字默认：上次在接龙里写的 → 资料里的称呼（不用微信昵称；没有就空着让填）
  let prefill = '';
  if (contactId && !mine) {
    const { rows } = await pool.query<{ n: string | null }>(
      `SELECT coalesce((SELECT name FROM jielong_entries WHERE contact_id = $1 ORDER BY updated_at DESC LIMIT 1),
                       (SELECT NULLIF(NULLIF(trim(name), ''), '微信用户') FROM contacts WHERE id = $1)) AS n`, [contactId]);
    prefill = rows[0]?.n ?? '';
  }
  const entitled = !!mine || isOrg;
  const t = timesOf(j.starts_at, j.timezone);
  return {
    closed: false,
    jielong: {
      code: j.code, mode: j.mode, title: j.title, eventTitle: j.ev_title && j.ev_title !== j.title ? j.ev_title : null,
      startsAt: j.starts_at, times: t, deadline: `${cityOf(j.timezone)} ${dayTime(deadlineOf(j), j.timezone)}`, deadlineIso: deadlineOf(j),
      online: j.online, place: placeText(j), address: j.online ? null : j.address,
      options: j.options, maxParty: j.max_party, allowNote: j.allow_note, capacity: j.capacity, minPeople: j.min_people, description: j.description,
      status: j.status, cancelled: j.status === 'cancelled', reviewing: j.status === 'review', started, deadlinePassed,
      canJoin: j.status === 'open' && !started && !deadlinePassed,
      hoursLeft: deadlinePassed ? 0 : Math.max(1, Math.round((deadlineOf(j).getTime() - now) / 3600_000)),
      organizer: j.org_name
    },
    stats: {
      ...s,
      left: j.capacity == null ? null : Math.max(0, j.capacity - s.people),
      minReached: j.min_people ? s.people >= j.min_people : null,
      minLeft: j.min_people ? Math.max(0, j.min_people - s.people) : null
    },
    list: es.map((e, i) => ({
      no: i + 1, id: isOrg ? e.id : undefined, name: e.name, party: e.party, companions: e.companions,
      opts: e.options.map((k) => lbl.get(k)).filter(Boolean), note: e.note, confirmed: !!e.confirmed_at, nudged: isOrg ? !!e.nudged_at && !e.confirmed_at : undefined,
      mine: !!mine && e.id === mine.id
    })),
    mine: mine ? { no: mineIdx + 1, name: mine.name, party: mine.party, companions: mine.companions, options: mine.options, note: mine.note, confirmed: !!mine.confirmed_at, nudged: !!mine.nudged_at } : null,
    prefill: { name: prefill },
    meeting: j.online && entitled ? { app: j.location_name, id: j.meeting_id, pwd: j.meeting_pwd, link: j.meeting_link } : null,
    meetingLocked: j.online && !entitled,
    isOrganizer: isOrg, canExport: role === 'owner', canEdit: isOrg && (j.status === 'open' || j.status === 'review'),
    groupText: groupText(j, es, isOrg),
    share: { title: `${j.title} · 已报 ${s.people} 人` }
  };
}

function cleanJoin(j: Jl, b: Input) {
  const name = str(b.name, 20);
  if (!name) throw new CrmError('bad_request', '请写名字（名单上显示的就是这个）');
  const party = j.mode === 'names' ? 1 : Number(b.party ?? 1);
  if (!Number.isInteger(party) || party < 1 || party > j.max_party) throw new CrmError('bad_request', `人数写 1–${j.max_party}（含自己）`);
  const companions = Array.isArray(b.companions) ? (b.companions as unknown[]).map((c) => str(c, 12)).filter(Boolean).slice(0, party - 1) : [];
  const keys = new Set(j.options.map((o) => o.key));
  const options = Array.isArray(b.options) ? Array.from(new Set((b.options as unknown[]).map(String).filter((k) => keys.has(k)))) : [];
  if (j.mode === 'full' && j.options.length && !options.length) throw new CrmError('bad_request', '请勾一下参加哪几项');
  const note = j.allow_note ? str(b.note, 30) || null : null;
  const all = [name, ...companions, note ?? ''].join(' ');
  noMoney('留言', all);
  return { name, party, companions, options, note };
}

export async function join(code: string, contactId: string, b: Input) {
  const res = await withTransaction(async (db) => {
    const j = await byCode(db, code, true);
    const isOrg = !!(await roleIn(contactId, j.organizer_id));
    const why = await visibility(j, isOrg);
    if (why) throw new CrmError('event_closed', why);
    if (j.status === 'review') throw new CrmError('event_closed', '这个报名接龙还在等商会看一眼，好了才能报名');
    if (j.status === 'cancelled') throw new CrmError('event_closed', '这个报名接龙已取消');
    if (new Date(j.starts_at).getTime() <= Date.now()) throw new CrmError('event_closed', '活动已经开始了，不能再报名');
    if (deadlineOf(j).getTime() <= Date.now()) throw new CrmError('event_closed', '报名已截止，可以直接联系主办方');
    const x = cleanJoin(j, b);
    const { rows: ex } = await db.query<{ id: string; status: string; party: number; name: string; note: string | null; companions: string[] }>(
      `SELECT id, status, party, name, note, companions FROM jielong_entries WHERE jielong_id = $1 AND contact_id = $2 FOR UPDATE`, [j.id, contactId]);
    const cur = ex[0] && ex[0].status === 'in' ? ex[0] : null;
    if (j.capacity != null) {
      const { rows: t } = await db.query<{ n: number }>(`SELECT coalesce(sum(party), 0)::int AS n FROM jielong_entries WHERE jielong_id = $1 AND status = 'in' AND contact_id <> $2`, [j.id, contactId]);
      if (t[0].n + x.party > j.capacity) {
        const left = Math.max(0, j.capacity - t[0].n);
        throw new CrmError('bad_request', left ? `名额只剩 ${left} 位了，请改一下人数` : '名额已经满了');
      }
    }
    // 名字、留言、同行人变了才过文本检测
    const textNow = [x.name, ...x.companions, x.note ?? ''].join('\n');
    const textBefore = cur ? [cur.name, ...cur.companions, cur.note ?? ''].join('\n') : '';
    if (textNow !== textBefore) await secCheck(contactId, textNow);
    await db.query(
      `INSERT INTO jielong_entries (jielong_id, contact_id, name, party, companions, options, note, status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,'in')
       ON CONFLICT (jielong_id, contact_id) DO UPDATE SET name=$3, party=$4, companions=$5, options=$6, note=$7, status='in', updated_at=now(), cancelled_at=NULL,
              joined_at = CASE WHEN jielong_entries.status = 'cancelled' THEN now() ELSE jielong_entries.joined_at END,
              confirmed_at = CASE WHEN jielong_entries.status = 'cancelled' OR jielong_entries.party <> $4 THEN NULL ELSE jielong_entries.confirmed_at END,
              nudged_at = CASE WHEN jielong_entries.status = 'cancelled' THEN NULL ELSE jielong_entries.nudged_at END`,
      [j.id, contactId, x.name, x.party, x.companions, x.options, x.note]
    );
    await markGuestIfNew(db, contactId);
    const es = await entries(db, j.id);
    const no = es.findIndex((e) => e.contact_id === contactId) + 1;
    return { id: j.id, no, changed: !!cur, people: es.reduce((a, e) => a + e.party, 0) };
  });
  const reached = await checkMinReached(res.id);
  return {
    no: res.no, people: res.people, minJustReached: reached,
    message: res.changed ? '已改好' : `报名成功，你排第 ${res.no} 位`
  };
}

export async function leave(code: string, contactId: string) {
  const j = await byCode(getPool(), code);
  const { rowCount } = await getPool().query(
    `UPDATE jielong_entries SET status = 'cancelled', cancelled_at = now(), updated_at = now() WHERE jielong_id = $1 AND contact_id = $2 AND status = 'in'`, [j.id, contactId]);
  if (!rowCount) return { message: '你没有报这个接龙' };
  return { message: '已取消报名，后面的序号自动往前补' };
}

/** 报名的人点「提醒主办方核对」：只记一下时间，给主办方发一条提醒（有额度才发）。不经手钱 */
export async function nudge(code: string, contactId: string) {
  const j = await byCode(getPool(), code);
  const { rows } = await getPool().query<{ id: string; confirmed_at: Date | null; nudged_at: Date | null; name: string }>(
    `SELECT id, confirmed_at, nudged_at, name FROM jielong_entries WHERE jielong_id = $1 AND contact_id = $2 AND status = 'in'`, [j.id, contactId]);
  const e = rows[0];
  if (!e) throw new CrmError('bad_request', '先报名，才能提醒主办方核对');
  if (e.confirmed_at) return { message: '主办方已经确认过了' };
  if (e.nudged_at && Date.now() - new Date(e.nudged_at).getTime() < 6 * 3600_000) return { message: '已经提醒过了，主办方打开名单就能看到' };
  await getPool().query(`UPDATE jielong_entries SET nudged_at = now() WHERE id = $1`, [e.id]);
  await notifyOrganizers(j, `nudge:${e.id}:${Math.floor(Date.now() / (6 * 3600_000))}`, `${e.name} 请你核对一下`);
  return { message: '已提醒主办方，他打开名单就能看到你这行标着「请核对」' };
}

/** 小程序报名 / 发起后用户允许了订阅：每允许一次 +1 次额度 */
export async function subscribe(code: string, contactId: string, accepted: unknown) {
  const j = await byCode(getPool(), code);
  const t = subscribeTemplates();
  const ids = new Set([t.two_hours?.id, t.day_before?.id].filter(Boolean) as string[]);
  const n = Array.isArray(accepted) ? (accepted as unknown[]).filter((a) => ids.has(String(a)) || a === 'reminder').length : 0;
  if (!n) return { credits: 0 };
  const { rows } = await getPool().query<{ credits: number }>(
    `INSERT INTO jielong_subs (jielong_id, contact_id, openid, credits) VALUES ($1, $2, (SELECT wechat_openid FROM contacts WHERE id = $2), $3)
     ON CONFLICT (jielong_id, contact_id) DO UPDATE SET credits = least(jielong_subs.credits + $3, 5), openid = EXCLUDED.openid, updated_at = now() RETURNING credits`,
    [j.id, contactId, n]
  );
  return { credits: rows[0].credits };
}

// ── 主办方：确认 ✓、取消并通知大家 ────────────────────────────────────
export async function manage(code: string, contactId: string, b: Input) {
  const j = await byCode(getPool(), code);
  await requireOrganizer(contactId, j);
  const action = String(b.action ?? '');
  if (action === 'confirm' || action === 'unconfirm') {
    const id = String(b.entryId ?? '');
    if (!UUID.test(id)) throw new CrmError('not_found', '找不到这一行');
    const { rowCount } = await getPool().query(
      `UPDATE jielong_entries SET confirmed_at = CASE WHEN $3 THEN now() END, confirmed_by = CASE WHEN $3 THEN $4::uuid END, updated_at = now()
        WHERE id = $1 AND jielong_id = $2 AND status = 'in'`,
      [id, j.id, action === 'confirm', contactId]
    );
    if (!rowCount) throw new CrmError('not_found', '找不到这一行（可能刚取消了），请下拉刷新');
    return { ok: true, message: action === 'confirm' ? '已确认 ✓' : '已取消确认' };
  }
  if (action === 'cancel_all') {
    if (j.status === 'cancelled') return { message: '这个接龙已经取消了' };
    await getPool().query(`UPDATE jielongs SET status = 'cancelled', cancelled_at = now(), updated_at = now() WHERE id = $1`, [j.id]);
    const sent = await notifyEntrants(j, 'cancelled', '活动取消了，不用来了');
    return { message: `已取消，并通知了报名的人（${sent.total} 位里 ${sent.sent} 位开了提醒，收到了微信通知；其余的请在群里说一声）`, ...sent };
  }
  throw new CrmError('bad_request', '操作不对，请刷新后再试');
}

/** 「我办的活动」用：我这些主办方发起的接龙 */
export async function mine(contactId: string) {
  const orgs = await myOrgs(contactId);
  if (!orgs.length) return { jielongs: [] };
  const { rows } = await getPool().query<Jl & { people: number }>(
    `SELECT j.*, (SELECT coalesce(sum(party), 0)::int FROM jielong_entries e WHERE e.jielong_id = j.id AND e.status = 'in') AS people
       FROM jielongs j WHERE j.organizer_id = ANY($1::uuid[]) AND (j.starts_at > now() - interval '30 days') ORDER BY j.starts_at DESC LIMIT 60`,
    [orgs.map((o) => o.id)]
  );
  return {
    jielongs: rows.map((j) => ({
      code: j.code, title: j.title, eventId: j.event_id, people: j.people, status: j.status, when: `${cityOf(j.timezone)} ${dayTime(j.starts_at, j.timezone)}`,
      ended: new Date(j.starts_at).getTime() < Date.now(),
      statusLabel: j.status === 'review' ? '等商会看一眼' : j.status === 'cancelled' ? '已取消' : j.status === 'taken_down' ? '已下架' : new Date(j.starts_at).getTime() < Date.now() ? '已结束' : '报名中'
    }))
  };
}

// ── 导出（复用主办方的导出：只限负责人；文件地址 10 分钟有效、只能下一次；每次记一笔） ──
export async function exportRows(db: Db, jlId: string) {
  const { rows } = await db.query<Jl>(`SELECT * FROM jielongs WHERE id = $1`, [jlId]);
  const j = rows[0];
  const es = await entries(db, jlId);
  const lbl = new Map(j.options.map((o) => [o.key, o.label]));
  const t = (d: Date) => dayTime(d, j.timezone);
  const head = ['序号', '名字', ...(j.mode === 'full' ? ['几位', '同行人'] : []), ...j.options.map((o) => o.label), ...(j.allow_note ? ['留言'] : []), '已确认', '报名时间'];
  const body = es.map((e, i) => [i + 1, e.name, ...(j.mode === 'full' ? [e.party, e.companions.join('、')] : []), ...j.options.map((o) => (e.options.includes(o.key) ? '✓' : '')),
    ...(j.allow_note ? [e.note ?? ''] : []), e.confirmed_at ? '✓' : '', t(e.joined_at)]);
  void lbl;
  return { j, head, body };
}

export async function startExport(code: string, contactId: string, kind: 'file' | 'copy', base: string) {
  const pool = getPool();
  const j = await byCode(pool, code);
  await requireOrganizer(contactId, j, 'owner');
  const { head, body } = await exportRows(pool, j.id);
  if (kind === 'copy') {
    await pool.query(`INSERT INTO org_exports (organizer_id, event_id, jielong_id, contact_id, kind, row_count) VALUES ($1, $2, $3, $4, 'copy', $5)`, [j.organizer_id, j.event_id, j.id, contactId, body.length]);
    return { kind, text: groupText(j, await entries(pool, j.id), true), rows: body.length };
  }
  const token = randomBytes(24).toString('base64url');
  await pool.query(
    `INSERT INTO org_exports (organizer_id, event_id, jielong_id, contact_id, kind, row_count, token_hash, expires_at) VALUES ($1, $2, $3, $4, 'file', $5, $6, now() + make_interval(mins => $7))`,
    [j.organizer_id, j.event_id, j.id, contactId, body.length, await sha(token), EXPORT_TTL_MIN]
  );
  void head;
  return { kind, url: `${base.replace(/\/$/, '')}/api/v1/org/export/${token}`, rows: body.length, expiresMin: EXPORT_TTL_MIN, fileName: `${j.title.replace(/[\\/:*?"<>|]/g, '')}-接龙名单.xlsx` };
}

// ── 通知（订阅消息；只在正式站真发） ──────────────────────────────────
const cut = (s: string, n: number) => (Array.from(s).length > n ? Array.from(s).slice(0, n - 1).join('') + '…' : s);
function fmtTime(d: Date, tz: string): string {
  const w = wall(new Date(d), tz);
  return `${w.y}年${two(w.m)}月${two(w.d)}日 ${two(w.h)}:${two(w.mi)}`;
}
let sender: ((openid: string, j: Jl, note: string) => Promise<void>) | null = null;
/** 测试用：换成假的发送 */
export function setSenderForTest(f: typeof sender) { sender = f; }

async function pushOne(openid: string, j: Jl, note: string) {
  if (sender) return sender(openid, j, note);
  const t = subscribeTemplates();
  const tm = t.two_hours ?? t.day_before;
  if (!tm) throw new Error('no_template');
  const values: Record<string, string> = {
    title: cut(j.title, 20), time: fmtTime(j.starts_at, j.timezone), place: cut(placeText(j) || '详见接龙', 20), note: cut(note, 20)
  };
  const data: Record<string, { value: string }> = {};
  for (const [k, key] of Object.entries(tm.fields)) if (key) data[key] = { value: values[k] };
  const r = await withWxToken(async (token) => {
    const res = await fetch(`https://api.weixin.qq.com/cgi-bin/message/subscribe/send?access_token=${token}`, {
      method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ touser: openid, template_id: tm.id, page: `${PAGE}?j=${j.code}`, data, miniprogram_state: 'formal', lang: 'zh_CN' })
    });
    return (await res.json()) as { errcode?: number };
  }, (x) => x.errcode);
  if (r.errcode) throw new Error(`errcode ${r.errcode}`);
}
/** 能不能真发：正式站＋配了微信密钥＋有模板（测试替身除外） */
const canSend = () => !!sender || (process.env.VERCEL_ENV === 'production' && wxConfigured() && !!(subscribeTemplates().two_hours ?? subscribeTemplates().day_before));

/** 给一个人发一条（每种每人只一次）。返回 sent / skipped / failed / duplicate */
async function notifyOne(j: Jl, contactId: string, kind: string, note: string): Promise<string> {
  const pool = getPool();
  const ins = await pool.query<{ id: string }>(
    `INSERT INTO jielong_notices (jielong_id, contact_id, kind, status) VALUES ($1, $2, $3, 'pending') ON CONFLICT (jielong_id, contact_id, kind) DO NOTHING RETURNING id`,
    [j.id, contactId, kind]
  );
  const id = ins.rows[0]?.id;
  if (!id) return 'duplicate';
  const done = (status: string, error: string | null) => pool.query(`UPDATE jielong_notices SET status = $2, error = $3 WHERE id = $1`, [id, status, error]).then(() => status);
  if (!canSend()) return done('skipped', 'not_live');
  const { rows } = await pool.query<{ openid: string | null }>(
    `UPDATE jielong_subs SET credits = credits - 1, updated_at = now() WHERE jielong_id = $1 AND contact_id = $2 AND credits > 0 RETURNING openid`, [j.id, contactId]);
  const openid = rows[0]?.openid;
  if (!rows[0]) return done('skipped', 'no_credit');
  if (!openid) return done('skipped', 'no_openid');
  try {
    await pushOne(openid, j, note);
    return done('sent', null);
  } catch (e) {
    return done('failed', (e instanceof Error ? e.message : 'error').slice(0, 200));
  }
}
async function notifyEntrants(j: Jl, kind: string, note: string) {
  const { rows } = await getPool().query<{ contact_id: string }>(`SELECT contact_id FROM jielong_entries WHERE jielong_id = $1 AND status = 'in'`, [j.id]);
  let sent = 0;
  for (const r of rows) if ((await notifyOne(j, r.contact_id, kind, note)) === 'sent') sent++;
  return { total: rows.length, sent };
}
async function notifyOrganizers(j: Jl, kind: string, note: string) {
  const { rows } = await getPool().query<{ contact_id: string }>(
    `SELECT DISTINCT contact_id FROM (
       SELECT contact_id FROM organizer_members WHERE organizer_id = $1 AND removed_at IS NULL
       UNION SELECT $2::uuid WHERE $2::uuid IS NOT NULL) x
      WHERE EXISTS (SELECT 1 FROM jielong_subs s WHERE s.jielong_id = $3 AND s.contact_id = x.contact_id)
         OR x.contact_id = $2::uuid`,
    [j.organizer_id, j.created_by, j.id]
  );
  for (const r of rows) await notifyOne(j, r.contact_id, kind, note);
}

/** 到人数了：记下时间，通知所有已报名的人（只第一次）。返回这次是不是刚到 */
async function checkMinReached(jlId: string): Promise<boolean> {
  const { rows } = await getPool().query<Jl>(
    `UPDATE jielongs j SET min_reached_at = now()
      WHERE j.id = $1 AND j.min_people IS NOT NULL AND j.min_reached_at IS NULL AND j.status = 'open'
        AND (SELECT coalesce(sum(party), 0) FROM jielong_entries e WHERE e.jielong_id = j.id AND e.status = 'in') >= j.min_people
      RETURNING j.*`,
    [jlId]
  );
  if (!rows[0]) return false;
  await notifyEntrants(rows[0], 'min_reached', '人够了，确定开');
  return true;
}

/** 定时（/api/cron/event-reminders，每 15 分钟）：前一天提醒、线上开始前 15 分钟、截止前 6 小时给主办方、截止了还不够人给主办方 */
export async function runReminders(now = new Date()) {
  const pool = getPool();
  const out = { dayBefore: 0, start15: 0, deadline6h: 0, short: 0 };
  const { rows } = await pool.query<Jl & { people: number }>(
    `SELECT j.*, (SELECT coalesce(sum(party), 0)::int FROM jielong_entries e WHERE e.jielong_id = j.id AND e.status = 'in') AS people
       FROM jielongs j JOIN organizers o ON o.id = j.organizer_id
      WHERE j.status = 'open' AND o.status = 'active' AND j.starts_at > $1::timestamptz - interval '1 hour' AND j.starts_at < $1::timestamptz + interval '30 hours'
         OR (j.status = 'open' AND j.min_people IS NOT NULL AND j.short_warned_at IS NULL AND coalesce(j.deadline_at, j.starts_at) < $1::timestamptz
             AND coalesce(j.deadline_at, j.starts_at) > $1::timestamptz - interval '1 day')
         OR (j.status = 'open' AND j.deadline_at IS NOT NULL AND j.deadline_warned_at IS NULL AND j.deadline_at > $1::timestamptz AND j.deadline_at < $1::timestamptz + interval '6 hours')`,
    [now]
  );
  const t = now.getTime();
  for (const j of rows) {
    const start = new Date(j.starts_at).getTime();
    const dl = deadlineOf(j).getTime();
    if (start - t <= 26 * 3600_000 && start - t >= 20 * 3600_000) out.dayBefore += (await notifyEntrants(j, 'day_before', j.online ? '明天开讲，进会方式在接龙里' : '明天的活动，记得来')).sent;
    if (j.online && start - t <= 30 * 60_000 && start > t) out.start15 += (await notifyEntrants(j, 'start_15', '马上开始，点进来复制进会链接')).sent;
    if (j.deadline_at && !j.deadline_warned_at && dl > t && dl - t <= 6 * 3600_000) {
      await pool.query(`UPDATE jielongs SET deadline_warned_at = now() WHERE id = $1`, [j.id]);
      await notifyOrganizers(j, 'deadline_6h', `还有 ${Math.max(1, Math.round((dl - t) / 3600_000))} 小时截止，已报 ${j.people} 人`);
      out.deadline6h++;
    }
    if (j.min_people && !j.min_reached_at && !j.short_warned_at && dl <= t && j.people < j.min_people) {
      await pool.query(`UPDATE jielongs SET short_warned_at = now() WHERE id = $1`, [j.id]);
      await notifyOrganizers(j, 'short', `截止了还差 ${j.min_people - j.people} 人，可一键取消`);
      out.short++;
    }
  }
  return out;
}

// ── 看板：「××接龙 已报 N 人」 ─────────────────────────────────────────
export async function boardRows(): Promise<{ code: string; title: string; people: number; starts_at: Date; until: Date; updated: Date }[]> {
  const { rows } = await getPool().query<{ code: string; title: string; people: number; starts_at: Date; until: Date; updated: Date; sec_status: string | null }>(
    `SELECT j.code, j.title, j.starts_at, coalesce(j.deadline_at, j.starts_at) AS until, j.sec_status,
            (SELECT coalesce(sum(party), 0)::int FROM jielong_entries e WHERE e.jielong_id = j.id AND e.status = 'in') AS people,
            greatest(j.created_at, coalesce((SELECT max(e.updated_at) FROM jielong_entries e WHERE e.jielong_id = j.id), j.created_at)) AS updated
       FROM jielongs j JOIN organizers o ON o.id = j.organizer_id LEFT JOIN org_events e ON e.id = j.event_id
      WHERE j.status = 'open' AND o.status = 'active' AND coalesce(e.status, 'published') NOT IN ('taken_down', 'rejected', 'cancelled')
        AND coalesce(j.deadline_at, j.starts_at) > now() AND j.starts_at < now() + interval '14 days'
        AND coalesce((to_jsonb(o)->>'is_demo')::boolean, false) = false
      ORDER BY j.starts_at LIMIT 20`
  );
  // 看板只放机器检测明确过了的（正式站 pass；测试站 skipped 也算）
  // 还没人报的不上看板（「已报 0 人」没意思）
  return rows.filter((r) => r.people > 0 && machineOk(r.sec_status) && !bannedWord(r.title) && !moneyHit(r.title));
}

// ── 后台：列表、下架 / 恢复 / 放行 ─────────────────────────────────────
export async function staffList() {
  const { rows } = await getPool().query(
    `SELECT j.id, j.code, j.title, j.status, j.sec_status, j.description, j.online, j.location_name, j.starts_at, j.timezone, j.taken_down_reason, j.created_at,
            o.name AS organizer, (SELECT coalesce(sum(party), 0)::int FROM jielong_entries e WHERE e.jielong_id = j.id AND e.status = 'in') AS people
       FROM jielongs j JOIN organizers o ON o.id = j.organizer_id
      WHERE j.status = 'review' OR j.created_at > now() - interval '60 days' OR j.starts_at > now()
      ORDER BY j.status = 'review' DESC, j.created_at DESC LIMIT 200`
  ).catch(() => ({ rows: [] as Record<string, unknown>[] })); // 0056 没跑：空
  return (rows as (Jl & { organizer: string; people: number })[]).map((j) => ({
    id: j.id, code: j.code, title: j.title, status: j.status, secStatus: j.sec_status, description: j.description, organizer: j.organizer, people: j.people,
    place: placeText(j), when: `${cityOf(j.timezone)} ${dayTime(j.starts_at, j.timezone)}`, takenDownReason: j.taken_down_reason, createdAt: j.created_at
  }));
}

export async function staffAction(s: Staff, id: string, b: Input) {
  if (!UUID.test(id)) throw new CrmError('not_found', '找不到这个接龙');
  return withTransaction(async (db) => {
    const { rows } = await db.query<Jl>(`SELECT * FROM jielongs WHERE id = $1 FOR UPDATE`, [id]);
    const j = rows[0];
    if (!j) throw new CrmError('not_found', '找不到这个接龙');
    const action = String(b.op ?? b.action ?? '');
    const reason = str(b.reason, 200);
    const who = s.name || s.email;
    if (action === 'takedown') {
      if (!reason) throw new CrmError('bad_request', '请写下架原因（主办方能看到）');
      await db.query(`UPDATE jielongs SET status = 'taken_down', taken_down_by = $2, taken_down_reason = $3, taken_down_at = now() WHERE id = $1`, [id, who, reason]);
    } else if (action === 'restore' || action === 'approve') {
      if (j.status !== 'taken_down' && j.status !== 'review') throw new CrmError('bad_request', '这个接龙没有下架，也不在等放行');
      await db.query(`UPDATE jielongs SET status = 'open', taken_down_by = NULL, taken_down_reason = NULL, taken_down_at = NULL WHERE id = $1`, [id]);
    } else throw new CrmError('bad_request', '操作不对，请刷新后再试');
    await audit(db, s, `jielong_${action}`, 'jielong', id, { before: { status: j.status }, reason: reason || null });
    return { message: { takedown: '已下架', restore: '已恢复', approve: '已放行' }[action] };
  });
}
