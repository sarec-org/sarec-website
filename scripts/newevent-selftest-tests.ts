/**
 * 指令 112 补充 3「新活动通知 · 给我自己发一条测试」本机模拟测试。
 * 只连本机一次性 Postgres（已跑过全部迁移的空库），微信接口全部用假 fetch 拦下，不发任何真消息。
 * 覆盖：对得上（扫码绑定 / 登录账号本身）/ 对不上 / 没订阅 / 关掉 / 没次数 / 10 分钟一次 / 不能发给别人（接口不收收件人参数）/
 *       微信返回非 0 退次数、43101 清零 / 落地页 / 测试站只记录不真发 / 非工作人员 403。
 * 用法：NEWEVT_TEST_DB=postgres://postgres@localhost:55439/t pnpm dlx tsx scripts/newevent-selftest-tests.ts
 */
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';

const url = process.env.NEWEVT_TEST_DB || '';
if (!/^postgres(ql)?:\/\/[^@]*@(localhost|127\.0\.0\.1)[:/]/.test(url)) {
  console.error('只允许连本机库：NEWEVT_TEST_DB=postgres://postgres@localhost:55439/t');
  process.exit(1);
}
process.env.DATABASE_URL = url;
process.env.CRMPREVIEW_DATABASE_URL = url;
process.env.VERCEL_ENV = 'production'; // 先按正式站跑（走真发送路径，但微信是假的）
process.env.WX_APPID = 'wx-test';
process.env.WX_SECRET = 'test-secret';
process.env.PREVIEW_EMAIL_ALLOW = '';
delete process.env.WX_SUBSCRIBE_TEMPLATES;

const TMPL = 'TestTmplNewEvent_abcdefghijklmnopqrstuvwxyz01';
const sent: { touser: string; template_id: string; page: string; data: Record<string, { value: string }> }[] = [];
let failNext: number | null = null;
let sendCalls = 0;
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const u = String(input);
  const json = (o: unknown) => new Response(JSON.stringify(o), { status: 200, headers: { 'content-type': 'application/json' } });
  if (u.includes('/cgi-bin/stable_token') || u.includes('/cgi-bin/token')) return json({ access_token: 'tok', expires_in: 7200 });
  if (u.includes('/wxaapi/newtmpl/gettemplate')) {
    // 东哥的「活动开始预告提醒」16981：thing4 活动名称、time1 开始时间、thing3 备注
    return json({ errcode: 0, data: [{ priTmplId: TMPL, title: '活动开始预告提醒', content: '活动名称:{{thing4.DATA}}\n开始时间:{{time1.DATA}}\n备注:{{thing3.DATA}}\n', example: '', type: 2 }] });
  }
  if (u.includes('/cgi-bin/message/subscribe/send')) {
    sendCalls++;
    if (failNext) {
      const c = failNext;
      failNext = null;
      return json({ errcode: c, errmsg: 'x' });
    }
    sent.push(JSON.parse(String(init?.body)));
    return json({ errcode: 0, errmsg: 'ok' });
  }
  throw new Error(`unexpected fetch ${u}`);
}) as typeof fetch;

let passed = 0;
const ok = (n: string) => {
  passed++;
  console.log(`  ✓ ${n}`);
};

async function main() {
  const { getPool } = await import('@/lib/db/client');
  const st = await import('@/lib/crm/newEventSelfTest');
  const ne = await import('@/lib/crm/newEventNotify');
  const { staffFor } = await import('@/lib/crm/auth');
  const route = await import('@/app/api/v1/staff/new-event-notify/test/route');
  const db = getPool();
  const one = async <T>(q: string, p: unknown[] = []) => (await db.query(q, p)).rows[0] as T;
  const credits = async (id: string) => (await one<{ credits: number } | undefined>(`SELECT credits FROM new_event_subs WHERE contact_id = $1`, [id]))?.credits ?? null;
  const tag = randomBytes(3).toString('hex');
  const mk = async (o: { phone?: string | null; openid?: string | null; email?: string | null; verified?: boolean }) =>
    (await one<{ id: string }>(
      `INSERT INTO contacts (phone_e164, wechat_openid, email, email_verified_at, name) VALUES ($1, $2, $3, CASE WHEN $4 THEN now() END, '测试') RETURNING id`,
      [o.phone ?? null, o.openid ?? null, o.email ?? null, !!o.verified]
    )).id;
  const sub = (id: string, n: number, enabled = true) =>
    db.query(`INSERT INTO new_event_subs (contact_id, credits, enabled, accepted_total) VALUES ($1, $2, $3, $2) ON CONFLICT (contact_id) DO UPDATE SET credits = $2, enabled = $3`, [id, n, enabled]);
  const staffRow = (email: string, name: string, roles: string[]) =>
    db.query(`INSERT INTO staff_roles (email, name, roles) VALUES ($1, $2, $3) ON CONFLICT (email) DO UPDATE SET roles = $3, is_active = true`, [email, name, roles]);
  const staffOf = async (contactId: string) => {
    const s = await staffFor(contactId);
    assert.ok(s, '应是工作人员');
    return s!;
  };
  const backdate = (contactId: string) =>
    db.query(`UPDATE crm_audit_log SET created_at = created_at - interval '11 minutes' WHERE action = $1 AND target_id = $2`, [st.SELF_TEST_ACTION, contactId]);
  const session = async (contactId: string) => {
    const tok = randomBytes(16).toString('hex');
    await db.query(`INSERT INTO sessions (token_hash, contact_id, channel, expires_at) VALUES ($1, $2, 'web', now() + interval '1 day')`, [createHash('sha256').update(tok).digest('hex'), contactId]);
    return tok;
  };
  const callRoute = async (tok: string | null, body: unknown) => {
    const res = await route.POST(new Request('http://localhost/api/v1/staff/new-event-notify/test', {
      method: 'POST', headers: { 'content-type': 'application/json', ...(tok ? { authorization: `Bearer ${tok}` } : {}) }, body: JSON.stringify(body)
    }));
    return { status: res.status, json: (await res.json()) as { ok: boolean; result?: { status: string; message: string; errcode: number | null; credits: number | null; via: string | null; landing: string | null } } };
  };

  // 本机一次性库：清掉上一轮留下的测试人（级联删订阅、会话等）
  await db.query(`DELETE FROM staff_roles WHERE email ~ '^(mp:)?(alice|bob|tina)-'`);
  await db.query(`DELETE FROM contacts WHERE phone_e164 LIKE '+1626555%' OR email ~ '^(alice|carol|tina)-'`);

  // 活动：一场过去的、一场取消的、一场不公开的、一场公开未结束的（应落这场）
  await db.query(`UPDATE events SET is_listed = false`);
  const ev = async (slug: string, startsIn: string, listed: boolean, status = 'scheduled') =>
    db.query(`INSERT INTO events (slug, title, starts_at, region, is_listed, event_status) VALUES ($1, $1, now() + $2::interval, '洛杉矶/橙县', $3, $4)`, [slug, startsIn, listed, status]);
  await ev(`past-${tag}`, '-3 days', true);
  await ev(`cxl-${tag}`, '1 day', true, 'cancelled');
  await ev(`hidden-${tag}`, '1 day', false);
  await ev(`live-${tag}`, '5 days', true);

  // 人：
  const aliceWeb = await mk({ email: `alice-${tag}@example.com`, verified: true }); // 后台网站账号，没 openid
  const aliceMp = await mk({ openid: `o-alice-${tag}`, phone: '+16265559801' }); // 她的小程序账号
  const victim = await mk({ openid: `o-victim-${tag}`, phone: '+16265559802' }); // 别人，开着、有 5 次
  await sub(aliceMp, 2);
  await sub(victim, 5);
  await staffRow(`alice-${tag}@example.com`, 'Alice', ['ops']);
  const bobMp = await mk({ openid: `o-bob-${tag}`, phone: '+16265559803' }); // 用小程序登录后台的工作人员（登录账号本身有 openid）
  await staffRow(`mp:bob-${tag}`, 'Bob', ['checkin']);
  await db.query(`UPDATE staff_roles SET mp_contact_id = $2 WHERE email = $1`, [`mp:bob-${tag}`, bobMp]);
  const carol = await mk({ email: `carol-${tag}@example.com`, verified: true, openid: `o-carol-${tag}` }); // 普通会员
  await sub(carol, 3);

  // 0) 模板没填
  await db.query(`DELETE FROM crm_settings WHERE key = 'wx_tmpl_new_event'`);
  {
    const r = await st.sendSelfTest(await staffOf(aliceWeb));
    assert.equal(r.status, 'not_configured');
    ok('模板没填：not_configured，不发');
  }
  await db.query(`INSERT INTO crm_settings (key, value) VALUES ('wx_tmpl_new_event', to_jsonb($1::text)) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [TMPL]);

  // 1) 对不上：网站账号没 openid、没扫绑定码
  {
    const r = await st.sendSelfTest(await staffOf(aliceWeb));
    assert.equal(r.status, 'not_linked');
    assert.match(r.message, /还没和小程序账号对上/);
    assert.equal(sendCalls, 0);
    assert.equal(await credits(aliceMp), 2);
    assert.equal(await credits(victim), 5);
    ok('对不上：not_linked「你的后台账号还没和小程序账号对上」，没调微信、谁的次数都没动');
  }

  // 2) 扫了绑定码 → 按 mp_contact_id 对上；发出、扣 1 次、记一笔 test
  await db.query(`UPDATE staff_roles SET mp_contact_id = $2, mp_bound_at = now() WHERE email = $1`, [`alice-${tag}@example.com`, aliceMp]);
  const aliceTok = await session(aliceWeb);
  {
    // 走接口，并且故意塞别人的 openid / contact —— 接口不收这些参数，只发给自己
    const { status, json } = await callRoute(aliceTok, { openid: `o-victim-${tag}`, contactId: victim, touser: `o-victim-${tag}`, to: victim });
    assert.equal(status, 200);
    const r = json.result!;
    assert.equal(r.status, 'sent', r.message);
    assert.equal(r.errcode, 0);
    assert.equal(r.via, 'mp_bind');
    assert.equal(r.landing, 'event');
    assert.equal(sent.length, 1);
    const m = sent[0];
    assert.equal(m.touser, `o-alice-${tag}`);
    assert.equal(m.template_id, TMPL);
    assert.equal(m.page, `pages/event/event?slug=live-${tag}&from=newevent`);
    assert.equal(m.data.thing4.value, '测试通知·请忽略');
    assert.equal(m.data.thing3.value, '洛杉矶 · 点开报名');
    assert.match(m.data.time1.value, /^\d{4}年\d{2}月\d{2}日 \d{2}:\d{2}$/);
    assert.equal(await credits(aliceMp), 1);
    assert.equal(await credits(victim), 5);
    const a = await one<{ actor: string; target_id: string; after_value: Record<string, unknown> }>(`SELECT actor, target_id, after_value FROM crm_audit_log WHERE action = $1 AND target_id = $2`, [st.SELF_TEST_ACTION, aliceMp]);
    assert.equal(a.after_value.test, true);
    assert.equal(a.after_value.status, 'sent');
    assert.equal(a.after_value.errcode, 0);
    assert.equal(a.actor, 'staff:Alice');
    const n = await one<{ n: number }>(`SELECT count(*)::int AS n FROM new_event_notices WHERE contact_id = $1`, [aliceMp]);
    assert.equal(n.n, 0);
    console.log(`    样例：${JSON.stringify(m.data)}  page=${m.page}`);
    ok('扫码绑定的对上：发给自己 openid、内容三栏对、落最近一场公开未结束活动、扣 1 次、记一笔 test=true errcode=0；塞别人 openid/contact 无效');
  }

  // 3) 10 分钟一次
  {
    const r = await st.sendSelfTest(await staffOf(aliceWeb));
    assert.equal(r.status, 'too_soon');
    assert.ok((r.waitMinutes ?? 0) >= 9 && (r.waitMinutes ?? 0) <= 10, String(r.waitMinutes));
    assert.equal(await credits(aliceMp), 1);
    assert.equal(sent.length, 1);
    // 从小程序会话（同一个小程序账号）点也算同一个人
    const r2 = await st.sendSelfTest({ ...(await staffOf(aliceWeb)), contactId: aliceMp });
    assert.equal(r2.status, 'too_soon');
    ok(`10 分钟内第二次：too_soon（还要等 ${r.waitMinutes} 分钟），不扣不发`);
  }

  // 4) 过了 10 分钟；微信返回 40003 → 退次数；记 failed 带返回码
  await backdate(aliceMp);
  failNext = 40003;
  {
    const r = await st.sendSelfTest(await staffOf(aliceWeb));
    assert.equal(r.status, 'failed');
    assert.equal(r.errcode, 40003);
    assert.equal(await credits(aliceMp), 1);
    const a = await one<{ after_value: Record<string, unknown> }>(`SELECT after_value FROM crm_audit_log WHERE action = $1 AND target_id = $2 ORDER BY created_at DESC LIMIT 1`, [st.SELF_TEST_ACTION, aliceMp]);
    assert.equal(a.after_value.status, 'failed');
    assert.equal(a.after_value.errcode, 40003);
    ok('微信返回 40003：failed，返回码带回，次数退回');
  }
  // 4b) 指令 119-a：没发成的不占 10 分钟——紧接着再点不是 too_soon（这次让微信也返回 40003，确认又走到发送）
  failNext = 40003;
  {
    const r = await st.sendSelfTest(await staffOf(aliceWeb));
    assert.notEqual(r.status, 'too_soon', r.message);
    assert.equal(r.status, 'failed');
    ok('没发成（failed）紧接着再点：不被 10 分钟拦，照常再试');
  }
  await backdate(aliceMp);

  // 5) 43101 → 以微信为准清零；之后没次数
  await backdate(aliceMp);
  failNext = 43101;
  {
    const r = await st.sendSelfTest(await staffOf(aliceWeb));
    assert.equal(r.status, 'failed');
    assert.equal(r.errcode, 43101);
    assert.equal(await credits(aliceMp), 0);
    await backdate(aliceMp);
    const r2 = await st.sendSelfTest(await staffOf(aliceWeb));
    assert.equal(r2.status, 'no_credit');
    assert.equal(sent.length, 1);
    ok('微信 43101：清零；再点 → no_credit，不调微信');
  }

  // 6) 关掉 / 没订阅
  await sub(aliceMp, 3, false);
  {
    const r = await st.sendSelfTest(await staffOf(aliceWeb));
    assert.equal(r.status, 'disabled');
    assert.equal(await credits(aliceMp), 3);
    const r2 = await st.sendSelfTest(await staffOf(bobMp));
    assert.equal(r2.status, 'not_subscribed');
    assert.equal(r2.via, 'mp_bind');
    ok('在「我的」关掉：disabled 不扣；没点过「有新活动通知我」：not_subscribed');
  }

  // 7) 用小程序登录后台的工作人员（登录账号本身）：0 次 → no_credit；有次数 → 发给自己
  await sub(bobMp, 0);
  {
    const r = await st.sendSelfTest(await staffOf(bobMp));
    assert.equal(r.status, 'no_credit');
    await sub(bobMp, 1);
    const r2 = await st.sendSelfTest(await staffOf(bobMp));
    assert.equal(r2.status, 'sent');
    assert.equal(sent.at(-1)!.touser, `o-bob-${tag}`);
    assert.equal(await credits(bobMp), 0);
    ok('小程序登录的工作人员：没次数 no_credit；攒了 1 次 → 发给自己、扣到 0');
  }

  // 8) 没有公开未结束活动 → 落活动列表
  await db.query(`UPDATE events SET is_listed = false WHERE slug = $1`, [`live-${tag}`]);
  await sub(aliceMp, 1, true);
  await backdate(aliceMp);
  {
    const r = await st.sendSelfTest(await staffOf(aliceWeb));
    assert.equal(r.status, 'sent');
    assert.equal(r.landing, 'list');
    assert.equal(sent.at(-1)!.page, 'pages/events/events');
    ok('没有公开未结束的商会活动：点开落活动列表');
  }

  // 9) 非工作人员、没登录：接口拒绝；会员 carol 的次数不动
  {
    const t = await session(carol);
    const r = await callRoute(t, { openid: `o-victim-${tag}` });
    assert.equal(r.status, 403);
    const r2 = await callRoute('not-a-real-session-token', {}); // 本机没有 Next 请求上下文，用无效令牌代替"没登录"
    assert.equal(r2.status, 401);
    assert.equal(await credits(carol), 3);
    ok('普通会员调接口 403、没登录 401');
  }

  // 10) 测试站：不是测试身份 → blocked（不调微信、不扣、不占 10 分钟）；测试身份 → logged 扣次数、不调微信
  process.env.VERCEL_ENV = 'preview';
  {
    await sub(aliceMp, 2);
    await backdate(aliceMp);
    const before = sendCalls;
    const r = await st.sendSelfTest(await staffOf(aliceWeb));
    assert.equal(r.status, 'blocked');
    assert.equal(await credits(aliceMp), 2);
    const tinaWeb = await mk({ email: `tina-${tag}@example.com`, verified: true, phone: '+16265550140' }); // 555-01xx 测试号，没 openid
    await staffRow(`tina-${tag}@example.com`, 'Tina', ['ops']);
    let r2 = await st.sendSelfTest(await staffOf(tinaWeb));
    assert.equal(r2.status, 'not_subscribed');
    await sub(tinaWeb, 1);
    r2 = await st.sendSelfTest(await staffOf(tinaWeb));
    assert.equal(r2.status, 'logged', r2.message);
    assert.equal(r2.errcode, null);
    assert.equal(await credits(tinaWeb), 0);
    assert.equal(sendCalls, before);
    await sub(tinaWeb, 1);
    const r3 = await st.sendSelfTest(await staffOf(tinaWeb));
    assert.equal(r3.status, 'too_soon');
    assert.equal(await credits(tinaWeb), 1);
    // 正式站同一个人没 openid → 对不上
    process.env.VERCEL_ENV = 'production';
    await sub(tinaWeb, 1);
    await backdate(tinaWeb);
    const r4 = await st.sendSelfTest(await staffOf(tinaWeb));
    assert.equal(r4.status, 'not_linked');
    ok('测试站：非测试身份 blocked（不发不扣）；测试身份 logged（扣 1 次、没调微信）；正式站没 openid 照样对不上');
  }

  // 11) 别人从头到尾没收到、次数没动
  assert.ok(sent.every((m) => m.touser === `o-alice-${tag}` || m.touser === `o-bob-${tag}`));
  assert.equal(await credits(victim), 5);
  assert.equal(await credits(carol), 3);
  ok(`共调微信发送 ${sendCalls} 次，收件人只有点按钮的本人；别人（5 次、3 次）一次没动`);

  // 12) 正式发活动的路径没被改坏（sendRaw 抽出来后 pushNewEvent 照样发）
  {
    const e = await one<{ id: string }>(`INSERT INTO events (slug, title, starts_at, region, is_listed, location_name) VALUES ($1, '正式发布', now() + interval '3 days', '洛杉矶/橙县', true, '商会会议室') RETURNING id`, [`pub-${tag}`]);
    const n0 = sent.length;
    const r = await ne.pushNewEvent(e.id, 'test');
    assert.ok(r.sent >= 1, JSON.stringify(r));
    assert.ok(sent.slice(n0).every((m) => m.page === `pages/event/event?slug=pub-${tag}&from=newevent`));
    ok(`正式发布 pushNewEvent 仍正常（发 ${r.sent} 人，落这场活动页）`);
  }

  console.log(`\n全部通过：${passed} 项`);
  await db.end();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
