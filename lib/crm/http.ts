/**
 * /api/v1 公共工具：统一 JSON 返回、错误码、身份解析（cookie 或 Bearer）、工作人员权限。
 * 返回格式：成功 { ok: true, ...data }；失败 { ok: false, error: { code, message } }。
 */
import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { CrmError } from './events';
import { SESSION_COOKIE, SESSION_DAYS, sessionContact, sha256, staffCan, staffFor, type Staff, type StaffRole } from './auth';
import { getPool } from '@/lib/db/client';

export function ok(data: Record<string, unknown> = {}, status = 200) {
  return NextResponse.json({ ok: true, ...data }, { status, headers: { 'Cache-Control': 'no-store' } });
}

export function fail(code: string, message: string, status = 400) {
  return NextResponse.json({ ok: false, error: { code, message } }, { status, headers: { 'Cache-Control': 'no-store' } });
}

const STATUS_BY_CODE: Record<string, number> = {
  unauthorized: 401,
  forbidden: 403,
  not_found: 404,
  no_official: 404,
  too_soon: 429,
  too_many_attempts: 429,
  sms_unavailable: 503,
  email_unavailable: 503,
  wechat_unconfigured: 503,
  wx_error: 502,
  merge_needed: 409,
  already_checked_in: 409,
  conflict: 409,
  not_open: 403,
  not_eligible: 403,
  quota_used_up: 403,
  post_quota_used_up: 403
};

/** 包一层：CrmError → 对应状态码的大白话错误；其他异常 → 500（不泄露内部信息）。 */
export function handler<A extends unknown[]>(fn: (...args: A) => Promise<Response>) {
  return async (...args: A): Promise<Response> => {
    try {
      return await fn(...args);
    } catch (e) {
      if (e instanceof CrmError) return fail(e.code, e.message, STATUS_BY_CODE[e.code] ?? 400);
      // 链接里的编号是乱码（不是合法 uuid）：Postgres 22P02。只对 GET 按“找不到”处理；
      // 写操作（POST / PATCH 等）里的 22P02 多半是字段格式问题，照常走 500，方便发现 bug。都记一行日志。
      if ((e as { code?: string })?.code === '22P02') {
        const req = args[0];
        const method = req instanceof Request ? req.method : '';
        console.warn('[api/v1] 22P02', method, e instanceof Error ? e.message : '');
        if (method === 'GET' || method === 'HEAD') return fail('not_found', '链接有误，找不到对应的内容', 404);
      }
      console.error('[api/v1]', e instanceof Error ? e.message : 'unknown error');
      return fail('server_error', '系统忙，请稍后再试。您填写的内容还在页面上，不会丢。', 500);
    }
  };
}

export async function body<T = Record<string, unknown>>(req: Request): Promise<T> {
  try {
    return (await req.json()) as T;
  } catch {
    throw new CrmError('bad_request', '请求格式有误');
  }
}

export function tokenFrom(req: Request): string | null {
  const auth = req.headers.get('authorization');
  const m = auth?.match(/^Bearer\s+(.+)$/i);
  if (m) return m[1].trim();
  return cookies().get(SESSION_COOKIE)?.value ?? null;
}

export async function optionalContact(req: Request): Promise<string | null> {
  return sessionContact(tokenFrom(req));
}

/**
 * 是不是 1.2 小程序的请求：带 X-Sarec-Client: mp-1.2 头，或这个会话曾经被 1.2 用过（标记会话，之后不带头也算）。
 * 1.2 的会话一律不返回订单、金额、付款方式（合规：小程序不出现付费引导）。
 */
// 1.2 及以后的小程序（mp-1.2、mp-1.3……）都按 1.2 的合规规则处理
const NEW_MP = /^mp-1\.([2-9]|\d{2,})(\b|$)/;
export async function isMp12(req: Request): Promise<boolean> {
  const token = tokenFrom(req);
  const header = (req.headers.get('x-sarec-client') ?? '').toLowerCase();
  if (!token) return NEW_MP.test(header);
  const hash = sha256(token);
  try {
    if (NEW_MP.test(header)) {
      await getPool().query(`UPDATE sessions SET client = 'mp-1.2' WHERE token_hash = $1 AND client IS DISTINCT FROM 'mp-1.2'`, [hash]);
      return true;
    }
    const { rows } = await getPool().query<{ client: string | null }>(`SELECT client FROM sessions WHERE token_hash = $1`, [hash]);
    return rows[0]?.client === 'mp-1.2';
  } catch {
    // 迁移还没跑（没有 client 列）：只看请求头
    return NEW_MP.test(header);
  }
}

/** 付款、订单、会议室下单、月卡、入会报价：1.2 小程序不提供（请到网站办理） */
/** 商会 AI 助手只在网站上提供：任何小程序来源（1.2 版本头 / 1.2 会话 / 微信小程序请求的 servicewechat.com Referer）一律拒绝 */
export async function denyMiniProgram(req: Request): Promise<void> {
  const referer = (req.headers.get('referer') ?? '').toLowerCase();
  const fromMp = referer.startsWith('https://servicewechat.com/') || (await isMp12(req));
  if (fromMp) throw new CrmError('forbidden', '小程序不提供 AI 助手功能');
}

export async function denyMp12(req: Request): Promise<void> {
  if (await isMp12(req)) throw new CrmError('forbidden', '这项服务请在商会网站办理，或联系商会工作人员');
}

export async function requireContact(req: Request): Promise<string> {
  const id = await optionalContact(req);
  if (!id) throw new CrmError('unauthorized', '请先登录（用邮箱或手机号收验证码即可）');
  return id;
}

/**
 * 1.3 N：小程序工作台合规——收款、订单、会费、价格相关的后台接口不给小程序会话用（收款数据只在网站后台）。
 */
const STAFF_MONEY_PATH = /^\/api\/v1\/staff\/(orders|settings|rooms|bookings|points|screen-ads|display|offers|room-info|agent|contacts\/[^/]+$|events(\/[^/]+)?$)/;
/** 是不是小程序的请求（版本头、servicewechat.com 来源、或 1.2+ 小程序会话） */
export async function isMiniProgramRequest(req: Request): Promise<boolean> {
  const referer = (req.headers.get('referer') ?? '').toLowerCase();
  const header = (req.headers.get('x-sarec-client') ?? '').toLowerCase();
  return referer.startsWith('https://servicewechat.com/') || header.startsWith('mp-') || (await isMp12(req));
}

export async function denyMpStaffMoney(req: Request): Promise<void> {
  let path = '';
  try { path = new URL(req.url).pathname; } catch { return; }
  if (!STAFF_MONEY_PATH.test(path)) return;
  const referer = (req.headers.get('referer') ?? '').toLowerCase();
  const header = (req.headers.get('x-sarec-client') ?? '').toLowerCase();
  if (referer.startsWith('https://servicewechat.com/') || header.startsWith('mp-') || (await isMp12(req))) {
    throw new CrmError('forbidden', '收款、订单和会费请在手机浏览器打开商会后台：sinoamericanrec.org/zh/staff');
  }
}

export async function requireStaff(req: Request, role: StaffRole): Promise<Staff> {
  await denyMpStaffMoney(req);
  const id = await requireContact(req);
  const s = await staffFor(id);
  if (!staffCan(s, role)) throw new CrmError('forbidden', '您没有这个操作的权限，请联系管理员开通');
  await regionScope(req, s);
  return s!;
}

export function withSessionCookie(res: NextResponse, token: string): NextResponse {
  res.cookies.set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: SESSION_DAYS * 24 * 3600
  });
  // 指令 148：官网顶上细栏的「我的」只在登录后出现。会话 cookie 是 httpOnly 读不到，另给一个不含任何身份信息的标记（值只是 1）
  res.cookies.set(LOGGED_IN_FLAG, '1', { httpOnly: false, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: '/', maxAge: SESSION_DAYS * 24 * 3600 });
  return res;
}
/** 官网「我的」显示标记（不是凭证；只决定要不要显示入口） */
export const LOGGED_IN_FLAG = 'sarec_li';

export function siteUrl(req: Request): string {
  const env = process.env.NEXT_PUBLIC_SITE_URL;
  if (env && process.env.VERCEL_ENV === 'production') return env.replace(/\/$/, '');
  // 预览 / 本地：用请求自身的域名，避免跳回正式站
  const u = new URL(req.url);
  const host = req.headers.get('x-forwarded-host') ?? u.host;
  const proto = req.headers.get('x-forwarded-proto') ?? u.protocol.replace(':', '');
  return `${proto}://${host}`;
}


/** 1.3：订单页的身份——已登录用本人；邮件 / 短信里的付款链接带签名 ?t=，不用登录也能打开本人这张订单 */
export async function orderContact(req: Request, orderNo: string): Promise<string> {
  const t = new URL(req.url).searchParams.get('t') || req.headers.get('x-pay-token');
  if (t) {
    const { payTokenOk } = await import('./payLinks');
    if (payTokenOk(orderNo, t)) {
      const { rows } = await getPool().query<{ contact_id: string }>(`SELECT contact_id FROM orders WHERE order_no = $1`, [orderNo]);
      if (rows[0]) return rows[0].contact_id;
    }
  }
  return requireContact(req);
}


/** 运营或现场签到人员（1.3 筹备清单：工作人员在现场用手机打勾） */
export async function requireStaffAny(req: Request, roles: StaffRole[]): Promise<Staff> {
  await denyMpStaffMoney(req);
  const id = await requireContact(req);
  const s = await staffFor(id);
  if (!s || !roles.some((r) => staffCan(s, r))) throw new CrmError('forbidden', '您没有这个操作的权限，请联系管理员开通');
  await regionScope(req, s);
  return s;
}

/** 1.3.1 及以后的小程序（X-Sarec-Client: mp-1.3.1 …）：不给任何人数、金额（只给“名额状态”和“免费 / 收费”） */
/** 小程序请求头里的版本号（mp-1.4.1 → [1,4,1]）；不是小程序（网站）返回 null */
export function mpVersion(req: Request): number[] | null {
  const m = /^mp-(\d+)\.(\d+)(?:\.(\d+))?/.exec((req.headers.get('x-sarec-client') ?? '').toLowerCase());
  return m ? [Number(m[1]), Number(m[2]), Number(m[3] ?? 0)] : null;
}
/** 是不是“比 v 旧的小程序”（网站请求、没带版本号的不算旧） */
export function isMpOlderThan(req: Request, v: [number, number, number]): boolean {
  const x = mpVersion(req);
  if (!x) return false;
  for (let i = 0; i < 3; i++) if (x[i] !== v[i]) return x[i] < v[i];
  return false;
}
/** 1.4 及以后的小程序（X-Sarec-Client: mp-1.4.0 …）：新的首页待办按钮等 */
const MP14 = /^mp-(1\.([4-9]|\d{2,})|[2-9])(\b|\.|$)/;
export function isMp14(req: Request): boolean {
  return MP14.test((req.headers.get('x-sarec-client') ?? '').toLowerCase());
}
const MP131 = /^mp-1\.(3\.[1-9]\d*|[4-9]|\d{2,})(\b|$)/;
export function isMp131(req: Request): boolean {
  return MP131.test((req.headers.get('x-sarec-client') ?? '').toLowerCase());
}
const DROP = new Set(['registered', 'capacity', 'hardCapacity', 'hard_capacity', 'seatsLeft', 'amountCents', 'amount_cents', 'grossCents', 'checked_in', 'attended']);
/** 递归去掉人数和金额；feeCents 只留“收不收费”（1 / 0），小程序按它显示“免费 / 收费活动” */
export function mp131Safe<T>(v: T): T {
  if (Array.isArray(v)) return v.map((x) => mp131Safe(x)) as unknown as T;
  if (v && typeof v === 'object' && !(v instanceof Date)) {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
      if (DROP.has(k)) continue;
      if (k === 'feeCents' || k === 'fee_cents') out[k] = Number(x) > 0 ? 1 : 0;
      else out[k] = mp131Safe(x);
    }
    return out as T;
  }
  return v;
}

/**
 * 1.3.1 F（测试 P1-F1）：地区管理员（非管理员、staff_roles.regions 不为空）只能碰自己地区的活动。
 * - 只开放：活动（列表按地区过滤；单场按地区核对）、工作台、签到台、筹备清单、工作人员本人信息；
 *   客户查询、通讯、合并、入会申请、首页轮播、题库、设置、团队、数据等全站页面一律不开放。
 * - 路径里的活动编号、?eventId=、请求体里的 eventId，都核对活动所在地区。
 * - 签到台查人必须带 eventId（只在自己地区的活动里查）。
 */
const REGION_OK = ['/api/v1/staff/me', '/api/v1/staff/events', '/api/v1/staff/checkin', '/api/v1/staff/prep', '/api/v1/staff/mp-bind', '/api/v1/workbench'];
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
export async function regionScope(req: Request, s: Staff | null): Promise<void> {
  if (!s || s.roles.includes('admin') || !s.regions?.length) return;
  const u = new URL(req.url);
  const path = u.pathname;
  const deny = () => { throw new CrmError('forbidden', `您是 ${s.regions!.join('、')} 地区管理员，只能管理自己地区的活动`); };
  if (!REGION_OK.some((p) => path === p || path.startsWith(p + '/'))) deny();
  const ids = new Set<string>();
  const m = path.match(new RegExp(`/(?:staff/events|workbench/event|staff/prep)/(${UUID})`));
  if (m) ids.add(m[1]);
  const q = u.searchParams.get('eventId');
  if (q) ids.add(q);
  if (req.method !== 'GET' && !req.bodyUsed && (req.headers.get('content-type') ?? '').includes('application/json')) {
    let b: { eventId?: string } | null = null;
    try {
      b = (await req.clone().json()) as { eventId?: string } | null;
    } catch {
      b = null;
    }
    if (b?.eventId) ids.add(String(b.eventId));
  }
  if (path.startsWith('/api/v1/staff/checkin/search') && !q) deny();
  for (const id of Array.from(ids)) {
    if (!new RegExp(`^${UUID}$`).test(id)) deny();
    const { rows } = await getPool().query<{ region: string | null }>(`SELECT region FROM events WHERE id = $1`, [id]);
    if (!rows[0] || !rows[0].region || !s.regions.includes(rows[0].region)) deny();
  }
}
