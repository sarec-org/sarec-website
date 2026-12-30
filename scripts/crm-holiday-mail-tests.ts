/**
 * 指令 171 节日祝福邮件回归测试（只连本机一次性测试库；不真发信：发送换成假的 setHolidayTransportForTest）。
 * 覆盖：总开关关 → 0 封；节日开关关 → 0 封；不是洛杉矶 9 点 → 0 封；夏令时 UTC16 / 冬令时 UTC17 都是 9 点；
 *      重跑 / 并发不重复；退订、退信、未验证、占位、审核账号不发；额度不够整次不发；先发给我自己看一封只发管理员自己；
 *      邮件里有退订链接、地址、称呼、祝福图，没有推广词；webhook 送达 / 退信统计。
 * 用法：DATABASE_URL='postgresql://t@/hm1?host=<本机 socket 目录>&port=55468' npx -y tsx scripts/crm-holiday-mail-tests.ts
 */
import assert from 'node:assert/strict';

process.env.NEWSLETTER_SECRET = 'hm171-local-only';
process.env.CRM_REVIEW_EMAIL = 'hm171-review@example.com';
delete process.env.RESEND_API_KEY; // 本机没有、也不许有：真发送一律不可能
delete process.env.VERCEL_ENV;

let passed = 0;
const ok = (n: string) => { passed++; console.log(`  ✓ ${n}`); };

async function main() {
  const url = process.env.DATABASE_URL ?? '';
  if (!/^postgresql:\/\/t@\/hm\d+\?host=\/private\/tmp\//.test(url)) throw new Error('只许连本机一次性测试库（postgresql://t@/hmN?host=/private/tmp/…）');
  const { getPool } = await import('@/lib/db/client');
  const hm = await import('@/lib/crm/holidayMail');
  const nl = await import('@/lib/crm/newsletter');
  const pool = getPool();

  type Out = { to: string; subject: string; html: string; text: string; headers: Record<string, string> };
  const sent: Out[] = [];
  const tests: Out[] = [];
  let seq = 0;
  hm.setHolidayTransportForTest({
    one: async (m) => { tests.push(m); return { id: `hm-test-${++seq}` }; },
    batch: async (ms) => { sent.push(...ms); return { ids: ms.map(() => `hm-r-${++seq}`) }; }
  });
  let imgOk = true; // 测试库的模板底图是假地址：祝福图检查换成可控的
  hm.setHolidayImageCheckForTest(async () => imgOk);

  // ── 测试数据（全是 example.com 假人）────────────────────────────────
  await pool.query(`DELETE FROM holiday_mail_sends`);
  await pool.query(`DELETE FROM crm_settings WHERE key LIKE 'holiday_mail_%' OR key IN ('resend_daily_quota','resend_monthly_quota')`);
  await pool.query(`DELETE FROM email_send_counts`);
  // 上一次跑剩下的测试人（只删 hm171 开头的假邮箱）
  await pool.query(`DELETE FROM contact_touches WHERE contact_id IN (SELECT id FROM contacts WHERE email LIKE 'hm171%' OR acquisition_source = 'test')`);
  await pool.query(`DELETE FROM contact_methods WHERE value LIKE 'hm171%' OR contact_id IN (SELECT id FROM contacts WHERE email LIKE 'hm171%' OR acquisition_source = 'test')`);
  await pool.query(`DELETE FROM contacts WHERE email LIKE 'hm171%' OR acquisition_source = 'test'`);
  await pool.query(`DELETE FROM email_unsubscribes WHERE email LIKE 'hm171%'`);
  const mk = async (name: string, email: string | null, verified: boolean, placeholder = false) => {
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO contacts (name, email, email_verified_at, acquisition_source, is_placeholder) VALUES ($1, $2, $3, 'test', $4) RETURNING id`,
      [name, email, verified ? new Date() : null, placeholder]
    );
    return rows[0].id;
  };
  const em = (t: string) => `hm171+${t}@example.com`;
  await mk('王东', em('wang'), true);
  await mk('微信用户', em('noname'), true);
  const cm = await mk('李明', null, false);
  await pool.query(`INSERT INTO contact_methods (contact_id, kind, value, status, is_current, source) VALUES ($1, 'email', $2, 'confirmed', true, 'test')`, [cm, em('cm')]);
  await mk('未验证', em('unv'), false);
  await mk('退订的', em('unsub'), true);
  await nl.unsubscribe(nl.unsubToken(em('unsub')));
  const bad = await mk('退信的', em('bounce'), true);
  await pool.query(`INSERT INTO contact_methods (contact_id, kind, value, status, is_current, source) VALUES ($1, 'email', $2, 'invalid', true, 'test')`, [bad, em('bounce')]);
  await mk('退信二', em('bounce2'), true);
  await pool.query(`INSERT INTO email_unsubscribes (email, reason) VALUES ($1, 'bounce') ON CONFLICT DO NOTHING`, [em('bounce2')]);
  await mk('占位档案', em('ph'), true, true);
  await mk('审核账号', 'hm171-review@example.com', true);
  const adminId = await mk('王东', em('admin-unverified'), false);
  const admin = { contactId: adminId, email: 'hm171-admin@example.com', name: '东哥', roles: ['admin'] } as Parameters<typeof hm.holidayMailOverview>[0];
  const opsOnly = { ...admin, roles: ['ops'] } as typeof admin;
  const WANT = [em('cm'), em('noname'), em('wang')].sort();

  // 祝福图：元旦挂 greet_newyear；独立日没挂，走 greet_july4；圣诞挂 greet_christmas
  await pool.query(`INSERT INTO poster_categories (key, name, purpose, active) VALUES ('greet_july4', '独立日祝福', 'greeting', true) ON CONFLICT (key) DO NOTHING`);
  await pool.query(`DELETE FROM poster_templates WHERE name LIKE 'hm171-%'`);
  for (const c of ['greet_newyear', 'greet_july4', 'greet_christmas']) {
    await pool.query(`INSERT INTO poster_templates (category_key, name, image_url, thumb_url, purpose, status, version) VALUES ($1, $2, 'https://hm171.invalid/l.jpg', 'https://hm171.invalid/t.jpg', 'greeting', 'active', 3)`, [c, `hm171-${c}`]);
  }

  const T = (iso: string) => new Date(iso);
  const WINTER_9 = T('2027-01-01T17:00:00Z'); // 元旦，PST（UTC−8）
  const WINTER_8 = T('2027-01-01T16:00:00Z');
  const SUMMER_9 = T('2027-07-04T16:00:00Z'); // 独立日，PDT（UTC−7）
  const SUMMER_10 = T('2027-07-04T17:00:00Z');

  // 1 时间
  assert.equal(hm.laHour(WINTER_9), 9); assert.equal(hm.laHour(SUMMER_9), 9);
  assert.equal(hm.laHour(WINTER_8), 8); assert.equal(hm.laHour(SUMMER_10), 10);
  assert.equal(hm.laHour(T('2027-03-14T16:00:00Z')), 9, '夏令时开始当天（3/14）UTC16 = 9 点');
  assert.equal(hm.laHour(T('2027-11-07T17:00:00Z')), 9, '冬令时开始当天（11/7）UTC17 = 9 点');
  ok('夏令时：UTC 16:00 = 洛杉矶 9 点；冬令时：UTC 17:00 = 9 点（另一次是 8 / 10 点）');

  // 2 默认开关
  for (const k of hm.DEFAULT_ON) assert.equal(hm.isOn({}, k), true, k);
  for (const k of ['memorial_day', 'veterans_day', 'valentines', 'qixi', 'halloween', 'easter']) assert.equal(hm.isOn({}, k), false, k);
  assert.equal(hm.isOn({ memorial_day: true }, 'memorial_day'), true);
  ok('默认开：元旦 春节 元宵 端午 中秋 独立日 感恩节 圣诞；其它默认关；后台改了以后台为准');

  // 3 总开关没有这一行 = 关 → 0 封
  assert.equal(await hm.masterOn(), false);
  let r = await hm.runHolidayMail(WINTER_9);
  assert.equal(r.skipped, 'master_off'); assert.equal(sent.length, 0);
  await pool.query(`INSERT INTO crm_settings (key, value) VALUES ('notify_live', 'true') ON CONFLICT (key) DO UPDATE SET value = 'true'`);
  r = await hm.runHolidayMail(WINTER_9);
  assert.equal(r.skipped, 'master_off', 'notify_live 打开也不算'); assert.equal(sent.length, 0);
  await hm.holidayMailAction(admin, { action: 'live', on: false });
  assert.equal((await hm.runHolidayMail(WINTER_9)).skipped, 'master_off'); assert.equal(sent.length, 0);
  ok('总开关没设 / 关着 → 0 封（notify_live 是 true 也不发）');

  // 4 非管理员不能动
  await assert.rejects(() => hm.holidayMailAction(opsOnly, { action: 'live', on: true }), /只有管理员/);
  await assert.rejects(() => hm.holidayMailOverview(opsOnly), /只有管理员/);
  ok('只有管理员能看、能改');

  // 5 节日开关关 → 0 封
  await hm.holidayMailAction(admin, { action: 'live', on: true });
  assert.equal(await hm.masterOn(), true);
  await hm.holidayMailAction(admin, { action: 'switch', key: 'new_year', on: false });
  r = await hm.runHolidayMail(WINTER_9);
  assert.equal(r.skipped, 'holiday_off'); assert.equal(sent.length, 0);
  ok('这个节日关着 → 0 封');

  // 6 不是洛杉矶 9 点 → 0 封
  await hm.holidayMailAction(admin, { action: 'switch', key: 'new_year', on: true });
  for (const t of [WINTER_8, SUMMER_10, T('2027-01-01T18:00:00Z'), T('2027-01-02T17:00:00Z')]) {
    const x = await hm.runHolidayMail(t);
    assert.ok(x.skipped === 'not_9am' || x.skipped === 'no_holiday', JSON.stringify(x));
  }
  assert.equal(sent.length, 0);
  ok('不是洛杉矶 9 点（冬天 UTC16、夏天 UTC17）、不是节日当天 → 0 封');

  // 7 元旦 9 点：只发给该发的人
  r = await hm.runHolidayMail(WINTER_9);
  assert.equal(r.holiday, 'new_year'); assert.equal(r.year, 2027); assert.equal(r.sent, 3);
  assert.deepEqual(sent.map((m) => m.to).sort(), WANT);
  ok('元旦冬令时 UTC17 发出：只有验证过邮箱、没退订 / 退信 / 投诉的人；未验证、占位档案、审核账号不发');

  // 8 邮件内容
  const wang = sent.find((m) => m.to === em('wang'))!;
  const nn = sent.find((m) => m.to === em('noname'))!;
  // 指令 196：称呼只取姓称「总」，不猜男女；没有名字称「朋友」
  assert.ok(wang.html.includes('>尊敬的王总：您好！<'), '有名字的称呼：王总'); assert.ok(!wang.html.includes('王东'), '不直呼全名');
  assert.ok(wang.text.startsWith('尊敬的王总：您好！'));
  assert.ok(nn.html.includes('>尊敬的朋友：您好！<'), '没名字用「尊敬的朋友」'); assert.ok(!nn.html.includes('{姓名}')); assert.ok(!nn.html.includes('>您好，<'));
  assert.ok(sent.find((m) => m.to === em('cm'))!.html.includes('>尊敬的李总：您好！<'));
  for (const m of sent) assert.ok(!/先生|女士/.test(m.html), '不用先生、女士');
  assert.match(wang.html, /\/zh\/unsubscribe\?t=[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{24}/, '一键退订链接');
  assert.equal(nl.emailFromToken(/t=([^"&]+)/.exec(wang.html)![1]), em('wang'), '退订链接对得上本人');
  assert.match(wang.headers['List-Unsubscribe'], /\/api\/v1\/newsletter\/unsubscribe\?t=/); assert.equal(wang.headers['List-Unsubscribe-Post'], 'List-Unsubscribe=One-Click');
  assert.ok(wang.html.includes(nl.ORG_ADDRESS_DEFAULT.replace(/&/g, '&amp;')), '商会地址'); assert.ok(wang.text.includes(nl.ORG_ADDRESS_DEFAULT));
  assert.match(wang.html, /<img src="https:\/\/[^"]+\/api\/v1\/holiday-mail\/img\/[0-9a-f-]{36}\/3\.jpg"/, '祝福图');
  assert.ok(wang.html.includes('元旦快乐'));
  for (const w of ['报名', '活动', '讲座', '优惠', '折扣', '价格', '费用', '收费', '付款', '缴费', '支付', '会费', '购买', '促销', '广告', '$', '¥', '美元']) {
    assert.ok(!wang.html.includes(w) && !wang.text.includes(w) && !wang.subject.includes(w), `不该有「${w}」`);
  }
  for (const [k, n] of [['new_year', '元旦'], ['spring_festival', '春节'], ['mid_autumn', '中秋节'], ['christmas', '圣诞节'], ['some_new', '新节日']]) {
    const d = hm.defaultText(k, n);
    assert.equal(hm.promoWord(d.subject + d.body), null, k);
    assert.ok(d.body.startsWith('{姓名}，您好：'));
  }
  ok('邮件：称呼（指令 196：尊敬的王总 / 李总；没名字「尊敬的朋友」；不用先生女士）、祝福图、一键退订链接 ＋ List-Unsubscribe 头、商会地址；没有广告 / 活动 / 价格 / 付款');

  // 9 重跑、并发都不重复
  const n0 = sent.length;
  r = await hm.runHolidayMail(WINTER_9);
  assert.equal(r.sent, 0); assert.equal(r.already, 3); assert.equal(sent.length, n0);
  const [a, b] = await Promise.all([hm.runHolidayMail(SUMMER_9), hm.runHolidayMail(SUMMER_9)]);
  assert.equal((a.sent ?? 0) + (b.sent ?? 0), 3, '并发两次合起来只发 3 封');
  const jul = sent.slice(n0).map((m) => m.to).sort();
  assert.deepEqual(jul, WANT, '独立日每人一封');
  await hm.runHolidayMail(SUMMER_9);
  assert.equal(sent.length, n0 + 3);
  const { rows: dup } = await pool.query(`SELECT holiday_key, year, email, count(*) FROM holiday_mail_sends GROUP BY 1, 2, 3 HAVING count(*) > 1`);
  assert.equal(dup.length, 0);
  await assert.rejects(() => pool.query(`INSERT INTO holiday_mail_sends (holiday_key, year, email) VALUES ('new_year', 2027, $1)`, [em('wang')]), /duplicate key/);
  ok('重跑不重复；两个任务同时跑也只发一次（夏令时 UTC16 独立日）；数据库唯一键挡住重复');

  // 10 额度不够：整次不发
  await pool.query(`INSERT INTO crm_settings (key, value) VALUES ('resend_daily_quota', '3') ON CONFLICT (key) DO UPDATE SET value = '3'`);
  const n1 = sent.length;
  r = await hm.runHolidayMail(T('2027-12-25T17:00:00Z'));
  assert.equal(r.blocked, 'quota'); assert.equal(sent.length, n1);
  assert.equal((await pool.query(`SELECT 1 FROM holiday_mail_sends WHERE holiday_key = 'christmas'`)).rows.length, 0, '额度不够不占位');
  await pool.query(`DELETE FROM crm_settings WHERE key = 'resend_daily_quota'`);
  ok('额度（quotaState）不够 → 整次不发、不占位，留到能发');

  // 10b 祝福图出不来：整次不发、不占位
  imgOk = false;
  r = await hm.runHolidayMail(T('2027-12-25T17:00:00Z'));
  assert.equal(r.blocked, 'image_failed'); assert.equal(sent.length, n1);
  assert.equal((await pool.query(`SELECT 1 FROM holiday_mail_sends WHERE holiday_key = 'christmas'`)).rows.length, 0, '图出不来不占位');
  imgOk = true;
  ok('祝福图出不来 → 整次不发、不占位（不会发出破图邮件）');

  // 11 没有祝福图的节日不发
  await hm.holidayMailAction(admin, { action: 'switch', key: 'memorial_day', on: true });
  r = await hm.runHolidayMail(T('2027-05-31T16:00:00Z'));
  assert.equal(r.blocked, 'no_image'); assert.equal(sent.length, n1);
  ok('没有上架祝福图的节日 → 不发、记待处理');

  // 12 先发给我自己看一封：总开关关着也只发管理员自己
  await hm.holidayMailAction(admin, { action: 'live', on: false });
  const before = (await pool.query(`SELECT count(*)::int AS n FROM holiday_mail_sends`)).rows[0].n;
  const t1 = await hm.holidayMailAction(admin, { action: 'test', key: 'new_year' });
  assert.match(String(t1.message), /hm\*\*\*@example\.com/);
  assert.equal(tests.length, 1); assert.equal(tests[0].to, 'hm171-admin@example.com');
  assert.ok(tests[0].subject.startsWith('【测试】')); assert.ok(tests[0].html.includes('尊敬的王总：您好！'), '发给自己和正式发信同一套称呼');
  assert.equal(sent.length, n1, '群发一封没多');
  assert.equal((await pool.query(`SELECT count(*)::int AS n FROM holiday_mail_sends`)).rows[0].n, before, '不占名额');
  await assert.rejects(() => hm.holidayMailAction(admin, { action: 'test', key: 'memorial_day' }), /没有上架的祝福图/);
  ok('「先发给我自己看一封」只发当前登录管理员自己的邮箱，不看总开关、不占名额');

  // 13 改文字：推广词拦下；改了以后发的是新文字；都清空恢复默认
  await assert.rejects(() => hm.holidayMailAction(admin, { action: 'text', key: 'new_year', subject: '新年快乐', body: '{姓名}，您好：\n\n欢迎报名新年活动！' }), /报名/);
  await assert.rejects(() => hm.holidayMailAction(admin, { action: 'text', key: 'new_year', subject: '新年快乐', body: '会费八折 http://x' }), /不放报名/);
  // 指令 172：「活动」放宽
  await hm.holidayMailAction(admin, { action: 'text', key: 'new_year', subject: '新年快乐', body: '{姓名}，您好：\n\n感谢您一年来对商会活动的支持，新年快乐！' });
  await hm.holidayMailAction(admin, { action: 'text', key: 'new_year', subject: '商会恭贺新禧', body: '{姓名}，您好：\n\n恭贺新禧，万事如意！' });
  await hm.holidayMailAction(admin, { action: 'test', key: 'new_year' });
  assert.equal(tests[1].subject, '【测试】商会恭贺新禧'); assert.ok(tests[1].html.includes('恭贺新禧，万事如意！'));
  await hm.holidayMailAction(admin, { action: 'text', key: 'new_year', subject: '', body: '' });
  await hm.holidayMailAction(admin, { action: 'test', key: 'new_year' });
  assert.equal(tests[2].subject, '【测试】' + hm.defaultText('new_year', '元旦').subject);
  ok('改文字：报名 / 价格 / 付款 / 链接拦下，「活动」放行；保存后发新文字；清空恢复默认');

  // 14 webhook：送达 / 退信统计；退信的以后不再发
  const { rows: ids } = await pool.query<{ resend_id: string; email: string }>(`SELECT resend_id, email FROM holiday_mail_sends WHERE holiday_key = 'new_year' AND year = 2027 ORDER BY email`);
  for (const x of ids) await nl.recordEmailEvent('email.delivered', x.resend_id, [x.email]);
  await nl.recordEmailEvent('email.bounced', ids[0].resend_id, [ids[0].email]);
  const ov = await hm.holidayMailOverview(admin, 'new_year');
  const ny = ov.festivals.find((x) => x.key === 'new_year')!;
  assert.equal(ny.stats?.sent, 3); assert.equal(ny.stats?.delivered, 3); assert.equal(ny.stats?.bounced, 1); assert.equal(ny.stats?.year, 2027);
  assert.equal(ov.recipients, 2, '退信的人从收件人里去掉');
  assert.equal(ov.live, false); assert.equal(ov.preview?.key, 'new_year'); assert.ok(ov.preview?.html.includes('尊敬的王总：您好！'));
  // 指令 196-5：后台给每个收件人显示最终称呼（不带邮箱）
  assert.equal(ov.salutes.length, ov.recipients);
  assert.ok(ov.salutes.some((x) => x.line === '尊敬的王总：您好！' && x.kind === '姓＋总'));
  assert.ok(ov.salutes.some((x) => x.line === '尊敬的朋友：您好！' && x.kind === '没有名字'));
  assert.ok(!JSON.stringify(ov.salutes).includes('@'), '称呼清单不带邮箱');
  assert.ok(ov.preview?.html.includes('href="#"'), '后台预览不放真退订链接');
  assert.equal(ov.festivals.find((x) => x.key === 'memorial_day')?.image, null);
  ok('后台：送达 / 退信统计（Resend webhook 回写）、收件人数、这一次的预览');

  // 15a 指令 196：名片职务栏「会长」→「王会长」；后台预览、发给自己同一套；名片隐藏了 / 职务对不准 → 回到「王总」
  await pool.query(`INSERT INTO member_cards (contact_id, title) VALUES ($1, '会长') ON CONFLICT (contact_id) DO UPDATE SET title = '会长', hidden_at = NULL`, [adminId]);
  assert.ok((await hm.holidayMailOverview(admin, 'new_year')).preview?.html.includes('>尊敬的王会长：您好！<'), '预览按名片职务');
  await hm.holidayMailAction(admin, { action: 'test', key: 'new_year' });
  assert.ok(tests[tests.length - 1].html.includes('>尊敬的王会长：您好！<'), '发给自己按名片职务');
  await pool.query(`UPDATE member_cards SET title = '副会长' WHERE contact_id = $1`, [adminId]);
  assert.ok((await hm.holidayMailOverview(admin, 'new_year')).preview?.html.includes('>尊敬的王总：您好！<'), '副会长退回总');
  await pool.query(`UPDATE member_cards SET title = '会长', hidden_at = now() WHERE contact_id = $1`, [adminId]);
  assert.ok((await hm.holidayMailOverview(admin, 'new_year')).preview?.html.includes('>尊敬的王总：您好！<'), '名片隐藏了不算');
  await pool.query(`DELETE FROM member_cards WHERE contact_id = $1`, [adminId]);
  // 手写的正文第一行不是称呼（没有 {姓名}、没有「您好」）→ 照样在最前面加称呼，原文不丢
  const own = hm.renderHolidayMail({ subject: 's', body: '新年快乐，万事如意！', festName: '元旦', image: 'https://x/y.jpg', address: 'addr' }, { email: 'a@b.c', name: '谭晓梅' }, { preview: true });
  assert.ok(own.html.includes('>尊敬的谭总：您好！<') && own.html.includes('新年快乐，万事如意！'));
  const old = hm.renderHolidayMail({ subject: 's', body: '{姓名}您好！\n\n新年快乐！', festName: '元旦', image: 'https://x/y.jpg', address: 'addr' }, { email: 'a@b.c', name: 'Rocco Xue' }, { preview: true });
  assert.ok(old.html.includes('>尊敬的 Rocco Xue：您好！<') && !old.html.includes('Rocco Xue您好'));
  const lucky = hm.renderHolidayMail({ subject: 's', body: '值此新年之际，祝您好运连连、阖家幸福！', festName: '元旦', image: 'https://x/y.jpg', address: 'addr' }, { email: 'a@b.c', name: '陳大文' }, { preview: true });
  assert.ok(lucky.html.includes('>尊敬的陳总：您好！<') && lucky.html.includes('祝您好运连连') && lucky.text.includes('祝您好运连连'), '回归 R161 P2-1/P2-2');
  ok('名片职务「会长」→ 王会长（预览 / 发给自己同一套）；副会长、名片隐藏 → 王总；手写正文也加称呼、原文不丢');

  // 15 默认选中的「这一次」= 下一个开着的节日
  const ov2 = await hm.holidayMailOverview(admin);
  const sel = ov2.festivals.find((x) => x.key === ov2.selected)!;
  assert.ok(sel.on && (sel.days ?? -1) >= 0, JSON.stringify({ k: sel.key, d: sel.days }));
  ok(`不指定节日时，「这一次」是下一个开着的节日（今天起：${sel.name} ${sel.next}）`);

  // 16 定时任务接口：没带 / 带错密钥 401；带对了也只是按规则跑（总开关关着 → 不发）
  process.env.CRON_SECRET = 'hm171-cron-local';
  const cron = await import('@/app/api/cron/holiday-mail/route');
  const u = 'http://localhost/api/cron/holiday-mail?slot=16';
  assert.equal((await cron.GET(new Request(u))).status, 401);
  assert.equal((await cron.GET(new Request(u, { headers: { authorization: 'Bearer wrong' } }))).status, 401);
  const good = await cron.GET(new Request(u, { headers: { authorization: 'Bearer hm171-cron-local' } }));
  assert.equal(good.status, 200);
  const gj = (await good.json()) as { skipped?: string };
  assert.ok(gj.skipped === 'not_9am' || gj.skipped === 'master_off', JSON.stringify(gj));
  assert.equal(sent.length, n1);
  ok(`定时任务接口：不带 / 带错密钥 401；带对了按规则跑（这次：${gj.skipped}）`);

  hm.setHolidayTransportForTest(null);
  hm.setHolidayImageCheckForTest(null);
  console.log(`\n全部通过：${passed} 项`);
  await pool.end();
}

main().catch(async (e) => {
  console.error('✗', e);
  process.exit(1);
});
