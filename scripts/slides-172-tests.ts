/**
 * 1.7.2 课件：0057 新表（lecture_slides / lecture_slides_skips）＋「讲座后把课件发给我」订阅消息 的本机模拟测试。
 * 只连本机一次性 Postgres（已跑过 0001–0057 的空库），微信接口全部用假 fetch 拦下，不发任何真消息。
 * 用法：SLIDES_TEST_DB=postgres://postgres@localhost:55432/t pnpm dlx tsx scripts/slides-172-tests.ts
 */
import assert from 'node:assert/strict';

const url = process.env.SLIDES_TEST_DB || '';
if (!/^postgres(ql)?:\/\/[^@]*@(localhost|127\.0\.0\.1)[:/]/.test(url)) {
  console.error('只允许连本机库：SLIDES_TEST_DB=postgres://postgres@localhost:55432/t');
  process.exit(1);
}
process.env.DATABASE_URL = url;
process.env.CRMPREVIEW_DATABASE_URL = url;
process.env.VERCEL_ENV = 'preview';
process.env.WX_APPID = 'wx-test';
process.env.WX_SECRET = 'test-secret';
delete process.env.WX_SUBSCRIBE_TEMPLATES;

const TMPL = 'TestTmplSlides_abcdefghijklmnopqrstuvwxyz0123';
const sent: { touser: string; template_id: string; page: string; data: Record<string, { value: string }> }[] = [];
let failNext: number | null = null;
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const u = String(input);
  const json = (o: unknown) => new Response(JSON.stringify(o), { status: 200, headers: { 'content-type': 'application/json' } });
  if (u.includes('/cgi-bin/stable_token')) return json({ access_token: 'tok', expires_in: 7200 });
  if (u.includes('/wxaapi/newtmpl/gettemplate')) {
    return json({ errcode: 0, data: [{ priTmplId: TMPL, title: '课件上传通知', content: '课程名称:{{thing1.DATA}}\n资料名称:{{thing2.DATA}}\n上传时间:{{time3.DATA}}\n温馨提示:{{thing4.DATA}}\n', example: '', type: 2 }] });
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
  const slides = await import('@/lib/docs/slides');
  const nt = await import('@/lib/docs/slidesNotify');
  const db = getPool();
  const one = async <T>(q: string, p: unknown[] = []) => (await db.query(q, p)).rows[0] as T;

  // ── 准备：一场已结束的讲座、一份公开课件、四个人 ──
  await db.query(`DELETE FROM crm_settings WHERE key = 'wx_tmpl_slides'`);
  const ev = await one<{ id: string }>(`INSERT INTO events (slug, title, starts_at, ends_at, is_listed) VALUES ('t172-' || substr(md5(random()::text),1,6), '美国房地产测试讲座（1.7.2 模拟）', now() - interval '5 hours', now() - interval '3 hours', true) RETURNING id`);
  const mk = async (phone: string | null, openid: string) => (await one<{ id: string }>(`INSERT INTO contacts (phone_e164, wechat_openid, name) VALUES ($1, $2, '测试') RETURNING id`, [phone, openid])).id;
  const tester = await mk('+16265550123', 'o-test-1'); // 555-01xx 测试号
  const other = await mk('+16265559876', 'o-other-2'); // 不是测试号
  const cancelled = await mk('+16265550124', 'o-test-3'); // 测试号但取消了报名
  const late = await mk('+16265550125', 'o-test-4'); // 课件公开后才勾
  for (const [c, st] of [[tester, 'registered'], [other, 'registered'], [cancelled, 'cancelled'], [late, 'registered']] as const) {
    await db.query(`INSERT INTO registrations (event_id, contact_id, status) VALUES ($1, $2, $3)`, [ev.id, c, st]);
  }
  const slug = (await one<{ slug: string }>(`SELECT slug FROM events WHERE id = $1`, [ev.id])).slug;

  // ── 1. 0057 表：读到搬过来的记录、跳过记录写进新表 ──
  const files = await slides.docFilesAll();
  assert.ok(files['22222222-2222-2222-2222-222222222222']?.full === 'https://x/f.pdf');
  assert.equal(files['22222222-2222-2222-2222-222222222222'].fullBytes, 12300000);
  assert.equal(files['22222222-2222-2222-2222-222222222222'].channel, 'abc123');
  assert.equal(files['22222222-2222-2222-2222-222222222222'].mobile, 'https://x/m.pdf');
  ok('docFilesAll 读 lecture_slides（0057 从 doc_files 搬来的那条：原稿 / 手机版 / 渠道都在）');
  assert.equal((await slides.docFiles('22222222-2222-2222-2222-222222222222')).qr, 'https://x/q.png');
  assert.deepEqual(await slides.docFiles('not-a-uuid'), {});
  ok('docFiles 单份读、乱 id 返回空');

  const needBefore = await slides.eventsNeedingSlides();
  assert.ok(needBefore.some((r) => r.id === ev.id));
  ok('讲座结束 2 小时后、没课件 → 出现在「上传这场的课件」');
  const staff = { contactId: tester, name: '测试运营', email: 'ops@test' } as unknown as Parameters<typeof slides.skipSlides>[0];
  assert.equal((await slides.skipSlides(staff, ev.id)).message, '好的，这场不再提醒传课件');
  await slides.skipSlides(staff, ev.id); // 再点一次不报错
  assert.equal((await one<{ n: number }>(`SELECT count(*)::int n FROM lecture_slides_skips WHERE event_id = $1`, [ev.id])).n, 1);
  assert.ok(!(await slides.eventsNeedingSlides()).some((r) => r.id === ev.id));
  ok('「这场没有课件」写进 lecture_slides_skips（点两次只一行），提醒消失');
  const before = (await one<{ value: unknown }>(`SELECT value FROM crm_settings WHERE key = 'slides_skip'`)).value as string[];
  assert.ok(!before.includes(ev.id));
  ok('不再写旧键 crm_settings.slides_skip（旧键留底不动）');
  await db.query(`DELETE FROM lecture_slides_skips WHERE event_id = $1`, [ev.id]);

  // ── 2. 没配模板：meta 给 null、订阅不存、通知不发不报错 ──
  assert.equal(await nt.slidesTemplate(), null);
  await db.query(`INSERT INTO event_reminder_subs (event_id, contact_id, kind, openid) VALUES ($1, $2, 'slides', 'o-test-1')`, [ev.id, tester]);
  ok("event_reminder_subs 能存 kind = 'slides'（0057 的 CHECK）");
  await db.query(`DELETE FROM event_reminder_subs WHERE event_id = $1`, [ev.id]);
  assert.deepEqual(await nt.saveSlidesSubscription(tester, slug, ['slides']), { saved: false, sentNow: false });
  const r0 = await nt.notifySlides(ev.id);
  assert.equal(r0.configured, false);
  assert.equal(sent.length, 0);
  ok('没填模板：订阅不存、通知不发、不报错');

  // ── 3. 填模板（乱填被拦），订阅 ──
  await db.query(`INSERT INTO crm_settings (key, value, updated_by) VALUES ('wx_tmpl_slides', to_jsonb('bad id'::text), 't')`);
  assert.equal(await nt.slidesTemplate(), null);
  await db.query(`UPDATE crm_settings SET value = to_jsonb($1::text) WHERE key = 'wx_tmpl_slides'`, [TMPL]);
  assert.equal((await nt.slidesTemplate())?.id, TMPL);
  ok('模板 ID 格式不对当没填；填对了能读到');
  for (const c of [tester, other, cancelled]) {
    const r = await nt.saveSlidesSubscription(c, slug, [TMPL]);
    assert.equal(r.saved, c !== cancelled);
    assert.equal(r.sentNow, false); // 还没有课件
  }
  ok('报名的人能订阅（取消报名的不存）；还没课件时不发');

  // ── 4. 课件公开 → 通知（测试站只发测试身份） ──
  const doc = await one<{ id: string; slug: string }>(
    `INSERT INTO chamber_docs (slug, title, event_id, is_public, pages, pdf_url) VALUES ('slides-t172' || substr(md5(random()::text),1,6), '课件｜美国房地产测试讲座（1.7.2 模拟）', $1, true, '[{"url":"https://x/1.jpg"}]', 'https://x/m.pdf') RETURNING id, slug`,
    [ev.id]
  );
  const r1 = await nt.notifySlides(ev.id);
  assert.deepEqual({ ...r1 }, { configured: true, due: 2, sent: 1, failed: 0, blocked: 1 });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].touser, 'o-test-1');
  assert.equal(sent[0].template_id, TMPL);
  assert.equal(sent[0].page, `pages/doc/doc?slug=${doc.slug}&from=subscribe`);
  assert.equal(sent[0].data.thing1.value, '美国房地产测试讲座（1.7.2 模拟）');
  assert.ok(sent[0].data.thing2.value.startsWith('课件｜'));
  assert.ok(Array.from(sent[0].data.thing2.value).length <= 20);
  assert.match(sent[0].data.time3.value, /^\d{4}年\d{2}月\d{2}日 \d{2}:\d{2}$/);
  assert.ok(sent[0].data.thing4.value.length <= 20);
  ok('测试站：只发测试身份（1 条），非测试身份拦下（blocked=1，行还是 pending）；字段按「我的模板」自动对上、长度合规、点开进这份课件');
  const r2 = await nt.notifySlides(ev.id);
  assert.equal(r2.sent, 0);
  assert.equal(sent.length, 1);
  ok('再触发一次（例如又传一份课件）不重发');
  const st = await one<{ status: string }>(`SELECT status FROM event_reminder_subs WHERE event_id = $1 AND contact_id = $2 AND kind = 'slides'`, [ev.id, other]);
  assert.equal(st.status, 'pending');

  // ── 5. 课件已公开后才勾 → 马上发给这个人 ──
  const r3 = await nt.saveSlidesSubscription(late, slug, ['slides']);
  assert.deepEqual(r3, { saved: true, sentNow: true });
  assert.equal(sent.length, 2);
  assert.equal(sent[1].touser, 'o-test-4');
  ok('课件公开后才勾「讲座后把课件发给我」：勾完马上发');

  // ── 6. 发送失败：43101 不再重试；其他错误下次重试 ──
  await db.query(`UPDATE event_reminder_subs SET status = 'pending' WHERE event_id = $1 AND contact_id = $2`, [ev.id, late]);
  failNext = 43101;
  await nt.notifySlides(ev.id, late);
  assert.equal((await one<{ status: string }>(`SELECT status FROM event_reminder_subs WHERE event_id = $1 AND contact_id = $2 AND kind = 'slides'`, [ev.id, late])).status, 'skipped');
  ok('微信回 43101（没授权 / 授权用掉）→ skipped，不再重试');

  // ── 7. 正式站：不限测试身份 ──
  process.env.VERCEL_ENV = 'production';
  const r4 = await nt.notifySlides(ev.id);
  process.env.VERCEL_ENV = 'preview';
  assert.equal(r4.sent, 1);
  assert.equal(sent.at(-1)!.touser, 'o-other-2');
  ok('正式站：发给所有订阅了的报名者（每人一次）');

  // ── 8. 字段对照 / 类型裁剪 ──
  const f = nt.mapFields(nt.parseTemplateContent('活动名称:{{thing1.DATA}}\n课件名称:{{thing5.DATA}}\n活动时间:{{date2.DATA}}\n状态:{{phrase3.DATA}}\n发布人:{{name4.DATA}}\n'));
  assert.deepEqual(f, { thing1: 'title', thing5: 'doc', date2: 'time', phrase3: 'status', name4: 'org' });
  const data = nt.buildData(f, { docTitle: '课件｜' + '很长的讲座名'.repeat(6), eventTitle: '讲座', startsAt: new Date('2026-11-27T22:00:00Z'), timezone: 'America/Los_Angeles', uploadedAt: new Date() });
  assert.equal(data.date2.value, '2026年11月27日');
  assert.equal(data.phrase3.value, '已上传');
  assert.ok(Array.from(data.name4.value).length <= 10);
  assert.ok(Array.from(data.thing5.value).length <= 20);
  ok('字段名猜得对（活动 / 课件 / 日期 / 状态 / 发布人），date / phrase / name / thing 长度格式合规');

  // ── 9. 0057 没跑的库：读退回旧键 ──
  await db.query(`ALTER TABLE lecture_slides RENAME TO lecture_slides_x`);
  try {
    const legacy = await slides.docFilesAll();
    assert.equal(legacy['22222222-2222-2222-2222-222222222222']?.full, 'https://x/f.pdf');
    ok('新表还没建时 docFilesAll 退回读 crm_settings.doc_files，不报错');
  } finally {
    await db.query(`ALTER TABLE lecture_slides_x RENAME TO lecture_slides`);
  }

  // 收尾
  await db.query(`DELETE FROM chamber_docs WHERE id = $1`, [doc.id]);
  await db.query(`DELETE FROM events WHERE id = $1`, [ev.id]);
  await db.query(`DELETE FROM contacts WHERE id = ANY($1::uuid[])`, [[tester, other, cancelled, late]]);
  await db.query(`DELETE FROM crm_settings WHERE key = 'wx_tmpl_slides'`);
  console.log(`\n${passed} 项全过`);
  await db.end();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
