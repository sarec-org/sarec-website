/**
 * 1.7.2 指令 107「新活动通知我」本机模拟测试：0059 新表 + 攒次数 + 发布时按地区发 + 不重发 + 关掉不发 + 测试站只记录。
 * 只连本机一次性 Postgres（已跑过全部迁移的空库），微信接口全部用假 fetch 拦下，不发任何真消息。
 * 用法：NEWEVT_TEST_DB=postgres://postgres@localhost:55439/t pnpm dlx tsx scripts/newevent-172-tests.ts
 */
import assert from 'node:assert/strict';

const url = process.env.NEWEVT_TEST_DB || '';
if (!/^postgres(ql)?:\/\/[^@]*@(localhost|127\.0\.0\.1)[:/]/.test(url)) {
  console.error('只允许连本机库：NEWEVT_TEST_DB=postgres://postgres@localhost:55439/t');
  process.exit(1);
}
process.env.DATABASE_URL = url;
process.env.CRMPREVIEW_DATABASE_URL = url;
process.env.VERCEL_ENV = 'preview';
process.env.WX_APPID = 'wx-test';
process.env.WX_SECRET = 'test-secret';
delete process.env.WX_SUBSCRIBE_TEMPLATES;

const TMPL = 'TestTmplNewEvent_abcdefghijklmnopqrstuvwxyz01';
const sent: { touser: string; template_id: string; page: string; data: Record<string, { value: string }> }[] = [];
let failNext: number | null = null;
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const u = String(input);
  const json = (o: unknown) => new Response(JSON.stringify(o), { status: 200, headers: { 'content-type': 'application/json' } });
  if (u.includes('/cgi-bin/stable_token') || u.includes('/cgi-bin/token')) return json({ access_token: 'tok', expires_in: 7200 });
  if (u.includes('/wxaapi/newtmpl/gettemplate')) {
    return json({ errcode: 0, data: [{ priTmplId: TMPL, title: '新活动通知', content: '活动名称:{{thing1.DATA}}\n活动时间:{{time2.DATA}}\n活动地点:{{thing3.DATA}}\n温馨提示:{{thing4.DATA}}\n', example: '', type: 2 }] });
  }
  if (u.includes('/cgi-bin/message/subscribe/send')) {
    if (failNext) {
      const c = failNext;
      failNext = null;
      return json({ errcode: c, errmsg: 'x' });
    }
    sent.push(JSON.parse(String(init?.body)));
    return json({ errcode: 0 });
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
  const ne = await import('@/lib/crm/newEventNotify');
  const db = getPool();
  const one = async <T>(q: string, p: unknown[] = []) => (await db.query(q, p)).rows[0] as T;
  const credits = async (id: string) => (await one<{ credits: number } | undefined>(`SELECT credits FROM new_event_subs WHERE contact_id = $1`, [id]))?.credits ?? null;
  const mkEvent = async (region: string, scope: string, listed = true) =>
    (await one<{ id: string }>(
      `INSERT INTO events (slug, title, starts_at, region, notify_scope, is_listed, location_name) VALUES ('ne-' || substr(md5(random()::text),1,8), $1, now() + interval '7 days', $2, $3, $4, '商会会议室') RETURNING id`,
      [`新活动测试 ${region} ${scope}`, region, scope, listed]
    )).id;
  const mk = async (phone: string | null, openid: string | null, region: string | null) =>
    (await one<{ id: string }>(`INSERT INTO contacts (phone_e164, wechat_openid, name, region_self) VALUES ($1, $2, '测试', $3) RETURNING id`, [phone, openid, region])).id;

  await db.query(`DELETE FROM crm_settings WHERE key = 'wx_tmpl_new_event'`);
  const la = await mk('+16265550131', 'o-la-1', '洛杉矶/橙县'); // 555-01xx 测试号，洛杉矶
  const ny = await mk('+16265550132', 'o-ny-1', '纽约'); // 测试号，纽约
  const laReal = await mk('+16265559871', 'o-la-real', '洛杉矶/橙县'); // 不是测试号
  const laNoReg = await mk('+16265550133', 'o-la-2', null); // 没填地区 → 默认洛杉矶/橙县
  const nyFocusLa = await mk('+16265550134', 'o-ny-2', '纽约'); // 常驻纽约，关注洛杉矶
  await db.query(`UPDATE contacts SET focus_regions = ARRAY['洛杉矶/橙县'] WHERE id = $1`, [nyFocusLa]);

  // 1) 没填模板：/me 返回 templateId null；accept 不记
  {
    const s = await ne.mySub(la);
    assert.equal(s.templateId, null);
    const r = await ne.acceptOnce(la);
    assert.equal(r.saved, false);
    assert.equal(await credits(la), null);
    const p = await ne.previewCount({ region: '洛杉矶/橙县', notify_scope: 'local', notify_regions: [] });
    assert.equal(p.configured, false);
    ok('没填模板：不显示、不记次数、预览说没配');
  }
  // 没填模板时发布：记一行 configured=false，一条不发；以后填了模板也不补发这一场
  const evNoTmpl = await mkEvent('洛杉矶/橙县', 'local');
  {
    const r = await ne.pushNewEvent(evNoTmpl, 'tester');
    assert.equal(r.configured, false);
    assert.equal(r.sent + r.logged, 0);
    const st = await ne.pushState(evNoTmpl);
    assert.equal(st?.configured, false);
    ok('没填模板发布：不发、不报错、记 configured=false');
  }

  await db.query(`INSERT INTO crm_settings (key, value, updated_by) VALUES ('wx_tmpl_new_event', to_jsonb($1::text), 'test') ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [TMPL]);

  // 2) 攒次数：允许一次 +1，两次 +2
  for (const id of [la, ny, laReal, laNoReg, nyFocusLa]) await ne.acceptOnce(id);
  await ne.acceptOnce(la);
  assert.equal(await credits(la), 2);
  assert.equal(await credits(ny), 1);
  assert.equal((await ne.mySub(la)).templateId, TMPL);
  ok('同意一次加 1（la=2, ny=1）');

  // 没填模板时发布过的那场，填了模板再调也不补发
  {
    const r = await ne.pushNewEvent(evNoTmpl, 'tester');
    assert.equal(r.status, 'already');
    assert.equal(await credits(la), 2);
    ok('没填模板时发布过的场次，填了模板也不补发');
  }

  // 3) 预览：洛杉矶本地区 = la、laReal、laNoReg（默认地区）、nyFocusLa（关注洛杉矶）= 4；测试站测试身份 3
  {
    const p = await ne.previewCount({ region: '洛杉矶/橙县', notify_scope: 'local', notify_regions: [] });
    assert.equal(p.configured, true);
    assert.equal(p.count, 4);
    assert.equal(p.testCount, 3);
    const pAll = await ne.previewCount({ region: '洛杉矶/橙县', notify_scope: 'all', notify_regions: [] });
    assert.equal(pAll.count, 5);
    const pNy = await ne.previewCount({ region: '纽约', notify_scope: 'local', notify_regions: [] });
    assert.equal(pNy.count, 2);
    const pReg = await ne.previewCount({ region: '纽约', notify_scope: 'regions', notify_regions: ['旧金山湾区'] });
    assert.equal(pReg.count, 2);
    ok('预览人数：洛杉矶本地 4（含默认地区、关注洛杉矶）、所有地区 5、纽约 2');
  }

  // 4) 测试站发布洛杉矶活动：只记录不真发；测试身份扣次数，真人不发不扣
  const ev1 = await mkEvent('洛杉矶/橙县', 'local');
  {
    const r = await ne.pushNewEvent(ev1, 'tester');
    assert.equal(r.status, 'done');
    assert.equal(r.logged, 3);
    assert.equal(r.blocked, 1);
    assert.equal(r.sent, 0);
    assert.equal(sent.length, 0, '测试站不调微信');
    assert.equal(await credits(la), 1);
    assert.equal(await credits(laReal), 1, '真人不扣');
    assert.equal(await credits(ny), 1, '纽约的人不发');
    const rc = await ne.pushRecipients(ev1);
    assert.equal(rc.length, 3);
    assert.ok(rc.every((x) => x.status === 'logged'));
    ok('测试站：洛杉矶活动记录 3 个测试身份、真人拦下、纽约不发、微信一条没调');
  }
  // 5) 同一场再调 = 不重发
  {
    const r = await ne.pushNewEvent(ev1, 'tester');
    assert.equal(r.status, 'already');
    assert.equal(await credits(la), 1);
    ok('同一场再发布 / 改活动：不重发');
  }
  // 6) 关掉不发、次数保留
  await ne.setEnabled(la, false);
  {
    const ev2 = await mkEvent('洛杉矶/橙县', 'local');
    const r = await ne.pushNewEvent(ev2, 'tester');
    assert.equal(await credits(la), 1, '关掉后次数保留');
    assert.equal((await ne.mySub(la)).enabled, false);
    // la 关掉；laNoReg / nyFocusLa 次数已用完 → 这场只剩 laReal（真人，测试站拦）
    assert.equal(r.logged, 0);
    assert.equal(r.blocked, 1);
    ok('用户关掉：不发、次数保留；次数用完的人不发');
  }
  // 7) 重新允许 = 打开 + 次数加 1
  await ne.acceptOnce(la);
  assert.equal(await credits(la), 2);
  assert.equal((await ne.mySub(la)).enabled, true);
  ok('点「有新活动通知我」重新打开、次数 +1');

  // 8) 正式站：真发，内容对、链接对、扣次数；43101 清零；别的错退回次数
  process.env.VERCEL_ENV = 'production';
  {
    await ne.acceptOnce(ny);
    const evAll = await mkEvent('洛杉矶/橙县', 'all'); // 大活动：发全部
    failNext = null;
    const r = await ne.pushNewEvent(evAll, 'tester');
    // 有次数、开着的：la(2) ny(2) laReal(1) → 3 人
    assert.equal(r.audience, 3);
    assert.equal(r.sent, 3);
    assert.equal(sent.length, 3);
    const m = sent[0];
    assert.equal(m.template_id, TMPL);
    assert.match(m.page, /^pages\/event\/event\?slug=ne-/);
    assert.ok(m.data.thing1.value.startsWith('新活动测试'));
    assert.match(m.data.time2.value, /^\d{4}年\d{2}月\d{2}日 \d{2}:\d{2}$/);
    assert.equal(m.data.thing3.value, '商会会议室');
    assert.ok(!/[$¥￥元]|价格|费用|付款|金额/.test(JSON.stringify(sent)), '通知里没有金额 / 价格 / 付款字样');
    assert.equal(await credits(laReal), 0);
    assert.equal(await credits(ny), 1);
    ok('正式站：大活动发全部 3 人，字段自动对上，链接到活动页，次数各减 1，没有金额字样');

    const evNy = await mkEvent('纽约', 'local');
    failNext = 43101;
    const r2 = await ne.pushNewEvent(evNy, 'tester');
    assert.equal(r2.failed, 1);
    assert.equal(await credits(ny), 0, '43101 = 微信说没次数了，清零');
    ok('微信 43101：记 skipped、次数清零');

    await ne.acceptOnce(ny);
    await ne.acceptOnce(ny);
    const evNy2 = await mkEvent('纽约', 'local');
    failNext = 40003;
    await ne.pushNewEvent(evNy2, 'tester');
    assert.equal(await credits(ny), 2, '其他错误退回次数');
    ok('其他错误：记 failed、次数退回');

    // 不公开 / 已过去的活动不发
    const evHidden = await mkEvent('纽约', 'local', false);
    const r3 = await ne.pushNewEvent(evHidden, 'tester');
    assert.equal(r3.status, 'not_listed');
    assert.equal(await ne.pushState(evHidden), null);
    ok('不公开的活动不发、不占位（以后设为公开时再发）');
  }
  // 9) 正式站没有 openid 的人不发
  {
    const noOpen = await mk('+16265550139', null, '纽约');
    await ne.acceptOnce(noOpen);
    const p = await ne.previewCount({ region: '纽约', notify_scope: 'local', notify_regions: [] });
    assert.equal(p.count, 1, '只算 ny（有 openid）');
    ok('正式站没有微信 openid 的人不算');
  }

  // 清理：按 ID 删
  process.env.VERCEL_ENV = 'preview';
  await db.query(`DELETE FROM events WHERE slug LIKE 'ne-%'`);
  await db.query(`DELETE FROM contacts WHERE id = ANY($1::uuid[]) OR phone_e164 = '+16265550139'`, [[la, ny, laReal, laNoReg, nyFocusLa]]);
  await db.query(`DELETE FROM crm_settings WHERE key = 'wx_tmpl_new_event'`);
  console.log(`\n全部通过：${passed} 项`);
  await db.end();
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
