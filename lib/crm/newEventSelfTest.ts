/**
 * 指令 112 补充 3：「新活动通知」给**自己**发一条测试（后台「设置 › 订阅消息模板：新活动通知」里的按钮）。
 * ------------------------------------------------------------------
 * 为什么：要验证新活动通知真能到手机，但不能发测试公开活动（会通知所有订阅的人），开发也不替人给真人发消息。
 * 所以：工作人员在后台点按钮，服务器只给"点按钮的这个人自己"发一条。
 *
 * 后台账号 → 小程序账号（只用代码里现成的关联，不按手机号 / 名字猜，不接受前端传 openid / contact）：
 *   ① 这位工作人员在后台扫过「我的手机工作台绑定码」→ staff_roles.mp_contact_id（1.3 N，一个微信只绑一位工作人员）；
 *   ② 不然，就是当前登录的这个账号本身（用小程序登录后台的 / 网站账号已和小程序账号合并的，requireContact 已按 merged_into 取主档案）。
 *   合并过的档案一律按主档案（merged_into）算。正式站要这个账号有微信 openid 才算"对上"。对不上就不发，返回提示。
 * 发之前要求本人在 new_event_subs 里开着、次数 ≥ 1；发一条扣 1 次（发不出去退回；微信说 43101 没次数 → 以微信为准清零）。
 * 内容：活动名称「测试通知·请忽略」、时间 = 现在、备注「洛杉矶 · 点开报名」；点开落到最近一场已公开、未结束的商会活动，没有就落活动列表。
 * 一人 10 分钟最多 1 次。每次记一笔 crm_audit_log（action = new_event_notify_test，after_value.test = true，带微信返回码）；
 * 不写 new_event_notices（那张表一人一场唯一，测试记录占了会挡掉以后这场的正式通知）。
 * 测试站 / 本机：照现有规矩一律不真发——测试身份记一笔 logged 并扣次数，别人 blocked（不记次数、不扣）。
 */
import { getPool, withTransaction } from '@/lib/db/client';
import type { Staff } from '@/lib/crm/auth';
import { wxConfigured } from '@/lib/crm/wechat';
import { isProduction } from '@/lib/email/resend-client';
import { MAX_CREDITS, isTestIdentity, newEventTemplate, sendRaw, type EventInfo } from '@/lib/crm/newEventNotify';

export const SELF_TEST_ACTION = 'new_event_notify_test';
export const SELF_TEST_WINDOW_MIN = 10;
export const SELF_TEST_TITLE = '测试通知·请忽略';
export const SELF_TEST_PLACE = '洛杉矶';

export type SelfTestStatus =
  | 'sent' | 'logged' | 'failed'
  | 'not_linked' | 'not_subscribed' | 'disabled' | 'no_credit' | 'too_soon' | 'not_configured' | 'blocked';

export type SelfTestResult = {
  status: SelfTestStatus;
  message: string;
  errcode: number | null; // 微信返回码；没调微信（测试站 / 没发）时 null
  credits: number | null; // 发完剩几次
  via: 'mp_bind' | 'login' | null; // 怎么对上的
  landing: 'event' | 'list' | null;
  testSite: boolean;
  waitMinutes?: number;
};

type Target = { contact_id: string; openid: string | null; phone: string | null; email: string | null; via: 'mp_bind' | 'login'; subscribed: boolean; enabled: boolean; credits: number };

/** 这位工作人员自己的小程序账号（候选按 ①绑定 ②登录账号 排；只有这两条路） */
export async function selfTargets(s: Pick<Staff, 'email' | 'contactId'>): Promise<Target[]> {
  const { rows } = await getPool().query<Target & { ord: number }>(
    `WITH cand AS (
       SELECT 1 AS ord, 'mp_bind'::text AS via, st.mp_contact_id AS id FROM staff_roles st
        WHERE lower(st.email) = lower($1) AND st.is_active AND st.mp_contact_id IS NOT NULL
       UNION ALL
       SELECT 2, 'login', $2::uuid
     )
     SELECT DISTINCT ON (r.id) r.id AS contact_id, r.wechat_openid AS openid, r.phone_e164 AS phone, r.email, cand.via, cand.ord,
            (ns.contact_id IS NOT NULL) AS subscribed, coalesce(ns.enabled, false) AS enabled, coalesce(ns.credits, 0)::int AS credits
       FROM cand
       JOIN contacts c0 ON c0.id = cand.id
       JOIN contacts r ON r.id = coalesce(c0.merged_into, c0.id)
       LEFT JOIN new_event_subs ns ON ns.contact_id = r.id
      WHERE r.merged_into IS NULL AND NOT coalesce(r.is_placeholder, false)
      ORDER BY r.id, cand.ord`,
    [s.email, s.contactId]
  );
  return rows.sort((a, b) => a.ord - b.ord).map(({ ord: _o, ...t }) => t);
}

/** 点开落到哪：最近一场已公开、没取消、没结束的商会活动（events 表；主办方的活动在 org_events，不在这里）；没有就活动列表 */
export async function landingPage(): Promise<{ page: string; landing: 'event' | 'list' }> {
  const { rows } = await getPool().query<{ slug: string }>(
    `SELECT slug FROM events
      WHERE is_listed AND event_status NOT IN ('cancelled', 'completed')
        AND coalesce(ends_at, starts_at + interval '4 hours') > now()
      ORDER BY starts_at LIMIT 1`
  );
  if (rows[0]) return { page: `pages/event/event?slug=${encodeURIComponent(rows[0].slug)}&from=newevent`, landing: 'event' };
  return { page: 'pages/events/events', landing: 'list' };
}

const base = (testSite: boolean): Omit<SelfTestResult, 'status' | 'message'> => ({ errcode: null, credits: null, via: null, landing: null, testSite });

export async function sendSelfTest(s: Staff): Promise<SelfTestResult> {
  const pool = getPool();
  const testSite = !isProduction();
  const r0 = base(testSite);

  const tm = await newEventTemplate();
  if (!tm || (!testSite && !wxConfigured())) {
    return { ...r0, status: 'not_configured', message: '新活动通知模板还没填好（或服务器微信没配好），发不了。先在上面填好模板再试。' };
  }

  // 对上：正式站要有 openid；测试站有 openid 或者是测试身份（测试站本来就不真发）
  const cands = await selfTargets(s);
  const linked: Target[] = [];
  for (const c of cands) if (c.openid || (testSite && (await isTestIdentity(c.phone, c.email, c.openid)))) linked.push(c);
  if (!linked.length) {
    return { ...r0, status: 'not_linked', message: '你的后台账号还没和小程序账号对上，没发。请在本页最下面「我的手机工作台绑定码」用自己的微信扫一下（或用小程序登录后台），再点一次。' };
  }
  const t = linked.find((c) => c.enabled && c.credits > 0) ?? linked[0];
  const r1 = { ...r0, via: t.via, credits: t.credits };
  if (!t.subscribed) return { ...r1, status: 'not_subscribed', message: '你的小程序账号还没点过「有新活动通知我」。在小程序活动列表顶上或「我的」里点一次并允许，再回来点。' };
  if (!t.enabled) return { ...r1, status: 'disabled', message: '你在小程序「我的」里把新活动通知关了。打开（或再点一次「有新活动通知我」）后再试。' };
  if (t.credits < 1) return { ...r1, status: 'no_credit', message: '你的新活动通知次数是 0，发不了。在小程序点一次「有新活动通知我」并允许（攒 1 次），再回来点。' };

  const identityOk = !testSite || (await isTestIdentity(t.phone, t.email, t.openid));
  const { page, landing } = await landingPage();
  const audit = (status: string, extra: Record<string, unknown> = {}) =>
    JSON.stringify({ test: true, staff: s.email.toLowerCase(), via: t.via, status, landing, page, testSite, ...extra });

  if (!identityOk) {
    // 测试站：不是测试身份 → 不真发、不扣次数，只记一笔（不算进 10 分钟）
    await pool.query(
      `INSERT INTO crm_audit_log (actor, action, target_type, target_id, after_value, reason) VALUES ($1, $2, 'contact', $3, $4::jsonb, $5)`,
      [`staff:${s.name}`.slice(0, 120), SELF_TEST_ACTION, t.contact_id, audit('blocked'), '给自己发一条新活动通知测试']
    );
    return { ...r1, landing, status: 'blocked', message: '测试站：你不是测试身份，照规矩没发、也没扣次数。' };
  }

  // 占名额：同一人 10 分钟一次（按小程序账号，也按后台账号）；扣 1 次；记一笔 pending
  const claim = await withTransaction(async (db) => {
    await db.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`new-event-selftest:${t.contact_id}`]);
    await db.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`new-event-selftest-staff:${s.email.toLowerCase()}`]);
    const { rows: recent } = await db.query<{ wait: number }>(
      `SELECT ceil(extract(epoch FROM (created_at + make_interval(mins => $3) - now())) / 60)::int AS wait
         FROM crm_audit_log
        WHERE action = '${SELF_TEST_ACTION}' AND created_at > now() - make_interval(mins => $3)
          AND (target_id = $1 OR after_value->>'staff' = $2)
          -- 指令 119-a：只有真发出去的（sent）才占 10 分钟；正在发的（pending）只挡 1 分钟防连点；没发成的（failed / skipped / blocked）不占
          AND (after_value->>'status' IN ('sent', 'logged') OR (after_value->>'status' = 'pending' AND created_at > now() - interval '1 minute'))
        ORDER BY created_at DESC LIMIT 1`,
      [t.contact_id, s.email.toLowerCase(), SELF_TEST_WINDOW_MIN]
    );
    if (recent[0]) return { kind: 'too_soon' as const, wait: Math.max(1, recent[0].wait) };
    const spend = await db.query<{ credits: number }>(
      `UPDATE new_event_subs SET credits = credits - 1, sent_total = sent_total + 1, updated_at = now()
        WHERE contact_id = $1 AND enabled AND credits > 0 RETURNING credits`,
      [t.contact_id]
    );
    if (!spend.rowCount) return { kind: 'no_credit' as const };
    const { rows: a } = await db.query<{ id: string }>(
      `INSERT INTO crm_audit_log (actor, action, target_type, target_id, after_value, reason) VALUES ($1, $2, 'contact', $3, $4::jsonb, $5) RETURNING id`,
      [`staff:${s.name}`.slice(0, 120), SELF_TEST_ACTION, t.contact_id, audit(testSite ? 'logged' : 'pending'), '给自己发一条新活动通知测试']
    );
    return { kind: 'ok' as const, credits: spend.rows[0].credits, auditId: a[0].id };
  });
  if (claim.kind === 'too_soon') {
    return { ...r1, landing, status: 'too_soon', waitMinutes: claim.wait, message: `10 分钟内只能发一次测试，请 ${claim.wait} 分钟后再点。` };
  }
  if (claim.kind === 'no_credit') return { ...r1, credits: 0, status: 'no_credit', message: '你的新活动通知次数是 0，发不了。在小程序点一次「有新活动通知我」并允许（攒 1 次），再回来点。' };

  if (testSite) {
    return { ...r1, landing, credits: claim.credits, status: 'logged', message: `测试站：照规矩只记录、没真发；已扣 1 次，剩 ${claim.credits} 次。` };
  }

  const info: EventInfo = { slug: '', title: SELF_TEST_TITLE, startsAt: new Date(), timezone: 'America/Los_Angeles', place: SELF_TEST_PLACE, region: '洛杉矶/橙县' };
  let errcode: number | null = null;
  let error: string | null = null;
  try {
    errcode = await sendRaw(tm, t.openid as string, info, page);
  } catch (err) {
    error = (err instanceof Error ? err.message : 'error').slice(0, 200);
  }
  if (errcode === 0) {
    await pool.query(`UPDATE crm_audit_log SET after_value = $2::jsonb WHERE id = $1`, [claim.auditId, audit('sent', { errcode: 0 })]);
    const { recordTouch } = await import('@/lib/crm/touch');
    await recordTouch(pool, t.contact_id, 'new_event_test', 'wx', false);
    return { ...r1, landing, errcode: 0, credits: claim.credits, status: 'sent', message: `已发出（微信返回码 0），剩 ${claim.credits} 次。请看手机微信「服务通知」。` };
  }
  // 没发出去：退回次数；微信说 43101（这个人没有可用次数）→ 以微信为准清零
  const noQuota = errcode === 43101;
  await pool.query(
    noQuota
      ? `UPDATE new_event_subs SET credits = 0, sent_total = greatest(sent_total - 1, 0), updated_at = now() WHERE contact_id = $1`
      : `UPDATE new_event_subs SET credits = least(credits + 1, ${MAX_CREDITS}), sent_total = greatest(sent_total - 1, 0), updated_at = now() WHERE contact_id = $1`,
    [t.contact_id]
  );
  await pool.query(`UPDATE crm_audit_log SET after_value = $2::jsonb WHERE id = $1`, [claim.auditId, audit(noQuota ? 'skipped' : 'failed', { errcode, error })]);
  const credits = noQuota ? 0 : claim.credits + 1;
  return {
    ...r1, landing, errcode, credits, status: 'failed',
    message: errcode === null
      ? `没发出去（${error ?? '调微信出错'}），次数已退回，剩 ${credits} 次。`
      : noQuota
        ? '没发出去：微信返回码 43101（微信那边你没有可用次数），已把次数清零。在小程序再点一次「有新活动通知我」并允许后再试。'
        : `没发出去：微信返回码 ${errcode}，次数已退回，剩 ${credits} 次。`
  };
}
