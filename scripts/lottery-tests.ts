/**
 * 现场抽奖（指令 113-A / 117）＋ 主办方活动 / 接龙举报进「等你处理」（指令 114 小缺口）的 node 模拟。
 * 用法（本机一次性库，跑过 0001–0061；不连测试库 / 正式库；不调微信）：
 *   DATABASE_URL=postgres://postgres@127.0.0.1:5861/lot pnpm dlx tsx scripts/lottery-tests.ts
 * 测试数据带「验收抽奖-」前缀，跑完按 ID 删。
 */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { getPool } from '@/lib/db/client';
import { badLotteryText, drawFrom, drawRound, lotteryName, lotteryState, markClaimed, surnameOf } from '@/lib/crm/lottery';
import { contentAction, contentBoard } from '@/lib/crm/contentAdmin';
import { report } from '@/lib/crm/ugc';
import { V150_PROVIDERS } from '@/lib/crm/today/providers/v150';
import { REVIEW_KINDS, type TodayContext } from '@/lib/crm/today/types';
import type { Staff } from '@/lib/crm/auth';
import { guardNotProduction } from './_guard';

guardNotProduction();
const pool = getPool();
const sfx = randomBytes(3).toString('hex');
const P = `验收抽奖-${sfx}`;
let passed = 0;
const ok = (n: string) => { passed++; console.log(`  ✓ ${n}`); };
const contacts: string[] = [];
const events: string[] = [];
const orgs: string[] = [];

async function contact(name: string, o: { gender?: string; card?: boolean; kind?: string; phone?: string } = {}) {
  const { rows } = await pool.query<{ id: string }>(`INSERT INTO contacts (name, gender, account_kind, phone_e164) VALUES ($1, $2, $3, $4) RETURNING id`, [name, o.gender ?? null, o.kind ?? null, o.phone ?? null]);
  contacts.push(rows[0].id);
  if (o.card) await pool.query(`INSERT INTO member_cards (contact_id) VALUES ($1)`, [rows[0].id]);
  return rows[0].id;
}
async function event(title: string) {
  const { rows } = await pool.query<{ id: string }>(`INSERT INTO events (slug, title, starts_at) VALUES ($1, $2, now()) RETURNING id`, [`lt-${sfx}-${events.length}`, `${P}${title}`]);
  events.push(rows[0].id);
  return rows[0].id;
}
async function reg(eventId: string, contactId: string, arrived: boolean, status = 'registered') {
  await pool.query(`INSERT INTO registrations (event_id, contact_id, status, arrival_status, checked_in_at) VALUES ($1, $2, $3, $4, $5)`, [eventId, contactId, status, arrived ? 'checked_in' : 'none', arrived ? new Date() : null]);
}

async function main() {
  const staffId = await contact(`${P}工作人员`, { kind: 'internal' });
  const staff = { contactId: staffId, email: 'qa-lottery@example.invalid', name: `${P}前台`, roles: ['ops'] } as Staff;

  console.log('一、名字规则（名片名 ＞ 姓＋先生 / 女士 ＞「王 · 来宾」）');
  assert.equal(lotteryName({ name: '周大伟', gender: '男', hasCard: true }), '周大伟'); ok('有名片：名片名「周大伟」');
  assert.equal(lotteryName({ name: '刘建国', gender: '男', hasCard: false }), '刘先生'); ok('没名片、男：刘先生');
  assert.equal(lotteryName({ name: '张敏', gender: '女', hasCard: false }), '张女士'); ok('没名片、女：张女士');
  assert.equal(lotteryName({ name: '王强', gender: null, hasCard: false }), '王 · 来宾'); ok('没名片、没性别：王 · 来宾');
  assert.equal(lotteryName({ name: '欧阳娜娜', gender: '女', hasCard: false }), '欧阳女士'); ok('复姓：欧阳女士');
  assert.equal(lotteryName({ name: 'John Wang', gender: '男', hasCard: false }), 'Wang 先生'); ok('英文名：Wang 先生');
  assert.equal(lotteryName({ name: '微信用户', gender: '男', hasCard: true }), '来宾'); ok('没留名字：来宾');
  assert.equal(lotteryName({ name: '626-555-0188', gender: null, hasCard: true }), '来宾'); ok('名字栏写成手机号：不显示号码，只写来宾');
  assert.equal(surnameOf(''), null);
  for (const n of ['周大伟', '刘先生', '王 · 来宾', 'Wang 先生']) assert.ok(!/\d{3}/.test(n));
  ok('名字里没有手机号');

  console.log('二、抽签算法（公平、不重复、抽数超过人数）');
  const pool10 = Array.from({ length: 10 }, (_, i) => i);
  for (let t = 0; t < 2000; t++) {
    const got = drawFrom(pool10, 4);
    assert.equal(new Set(got).size, 4);
    assert.ok(got.every((x) => pool10.includes(x)));
  }
  ok('2000 次抽 4 个：每次 4 个都不同、都在名单里');
  const N = 12, K = 3, T = 60000;
  const hits = new Array(N).fill(0);
  for (let t = 0; t < T; t++) for (const x of drawFrom(Array.from({ length: N }, (_, i) => i), K)) hits[x]++;
  const expect = (T * K) / N;
  const chi = hits.reduce((s, h) => s + (h - expect) ** 2 / expect, 0);
  console.log(`    12 人抽 3 个 × ${T} 次：每人中签次数 ${Math.min(...hits)}–${Math.max(...hits)}（期望 ${expect}），卡方 ${chi.toFixed(1)}（自由度 11，> 31.3 才算 0.1% 水平下不均匀）`);
  assert.ok(chi < 31.3);
  ok('每个人被抽中的机会一样（卡方检验过）');
  assert.throws(() => drawFrom([1, 2, 3], 4), /可抽只有 3 人/); ok('抽数超过可抽人数：不抽，提示「可抽只有 3 人」');
  assert.throws(() => drawFrom([], 1), /没有可抽的人/); ok('没人可抽：提示先等大家签到');
  assert.deepEqual(drawFrom([7, 8, 9], 3).sort(), [7, 8, 9]); ok('抽数 = 人数：全部抽出，一个不少');
  assert.throws(() => drawFrom([1, 2], 0), /至少 1 个/); ok('抽 0 个：拦下');

  console.log('三、字样（不出现 现金 / 赢钱 / 开奖 / 彩票，不写金额）');
  for (const w of ['现金 100', '赢钱大奖', '开奖啦', '彩票一张', '$50 礼品卡', '50 美元购物卡', '红包']) assert.ok(badLotteryText(w), w);
  assert.equal(badLotteryText('商会定制保温杯'), null);
  assert.equal(badLotteryText('示例书《南加州置业指南》'), null);
  ok('奖品名里有现金 / 开奖 / 彩票 / 红包 / 金额都拦下；实物名字放行');

  console.log('四、只从这场已签到的人里抽（数据库）');
  const ev = await event('周五会员月会');
  const other = await event('另一场');
  const arrived: string[] = [];
  const people: [string, { gender?: string; card?: boolean }][] = [
    ['刘建国', { gender: '男' }], ['张敏', { gender: '女' }], ['周大伟', { gender: '男', card: true }], ['王强', {}], ['李娜', { gender: '女', card: true }], ['陈伟', { gender: '男' }]
  ];
  for (const [n, o] of people) { const id = await contact(n, { ...o, phone: '+16265550' + String(100 + arrived.length) }); arrived.push(id); await reg(ev, id, true); }
  const notArrived = await contact('赵没来', { gender: '男' }); await reg(ev, notArrived, false);
  const otherEv = await contact('孙别场', { gender: '男' }); await reg(other, otherEv, true);
  const tester = await contact('验收测试号', { kind: 'test' }); await reg(ev, tester, true);
  const staffArrived = await contact('东哥内部号', { kind: 'internal' }); await reg(ev, staffArrived, true);
  const st0 = await lotteryState(ev);
  assert.equal(st0.checkedIn, 6); assert.equal(st0.eligible, 6);
  ok('已签到 6 人（没签到的、别场的、测试号、内部号都不算）');

  const r1 = await drawRound(staff, ev, { prize: '商会定制保温杯', count: 3 });
  assert.equal(r1.winners.length, 3); assert.equal(r1.poolSize, 6); assert.equal(r1.roundNo, 1);
  assert.ok(r1.winners.every((w) => arrived.includes(w.contactId)));
  ok(`第 1 轮抽 3 个：${r1.winners.map((w) => w.name).join('、')}，都是这场已签到的`);
  const st1 = await lotteryState(ev);
  assert.equal(st1.eligible, 3); assert.equal(st1.wonBefore, 3);
  ok('中过的 3 人下一轮不参加（可抽剩 3 人）');
  await assert.rejects(drawRound(staff, ev, { prize: '示例书', count: 4 }), /可抽只有 3 人/);
  ok('下一轮要抽 4 个、可抽只有 3 个：不抽，提示改数字');
  const r2 = await drawRound(staff, ev, { prize: '示例书', count: 3 });
  const all = [...r1.winners, ...r2.winners].map((w) => w.contactId);
  assert.equal(new Set(all).size, 6);
  ok('第 2 轮抽完剩下 3 人：两轮 6 人没有重复');
  await assert.rejects(drawRound(staff, ev, { prize: '示例咖啡券', count: 1 }), /没有可抽的人/);
  ok('人都中过了、还开「中过的不再抽」：提示没有可抽的人');
  const r3 = await drawRound(staff, ev, { prize: '示例咖啡券', count: 2, excludePrior: false });
  assert.equal(r3.poolSize, 6); assert.equal(new Set(r3.winners.map((w) => w.contactId)).size, 2);
  ok('关掉「中过的不再抽」：6 人都进名单，同一轮里也不会重复');
  await assert.rejects(drawRound(staff, ev, { prize: '现金大奖', count: 1, excludePrior: false }), /现金/);
  await assert.rejects(drawRound(staff, ev, { prize: '', count: 1 }), /奖品名/);
  await assert.rejects(drawRound(staff, ev, { prize: '杯子', count: 51, excludePrior: false }), /最多抽 50/);
  ok('奖品名空 / 带现金字样 / 一轮超过 50 个：都拦下');

  // 并发：两个人同时点（中过的不再抽），不会抽出同一个人、不会撞轮号
  const ev2 = await event('并发');
  for (let i = 0; i < 8; i++) { const id = await contact(`并发${i}`, { gender: i % 2 ? '女' : '男' }); await reg(ev2, id, true); }
  const [a, b] = await Promise.all([drawRound(staff, ev2, { prize: '杯子', count: 4 }), drawRound(staff, ev2, { prize: '书', count: 4 })]);
  assert.notEqual(a.roundNo, b.roundNo);
  assert.equal(new Set([...a.winners, ...b.winners].map((w) => w.contactId)).size, 8);
  ok('两个人同时点「开始抽奖」：排队抽，轮号 1、2，8 个人不重复');

  console.log('五、存档、「已领」记一笔');
  const st2 = await lotteryState(ev, { withNames: true });
  assert.equal(st2.rounds.length, 3);
  assert.equal(st2.rounds[0].roundNo, 3);
  const round1 = st2.rounds.find((r) => r.roundNo === 1)!;
  assert.equal(round1.claimed, 0); assert.equal(round1.winners.length, 3);
  const { rows: snap } = await pool.query<{ pool_ids: string[]; created_by: string }>(`SELECT pool_ids, created_by FROM event_lottery_rounds WHERE id = $1`, [round1.id]);
  assert.equal(snap[0].pool_ids.length, 6); assert.ok(snap[0].created_by.includes('前台'));
  ok('每轮存档：奖品、抽几个、当时可抽的 6 人快照、谁点的');
  assert.ok(st2.poolNames && st2.poolNames.length === 6);
  const blob = JSON.stringify(st2);
  assert.ok(!/555|\+1626|phone/i.test(blob));
  ok('投屏要的数据里只有名字，没有手机号');
  const w0 = round1.winners[0];
  const m1 = await markClaimed(staff, ev, w0.id);
  assert.match(m1.message, /已记/);
  const m2 = await markClaimed(staff, ev, w0.id);
  assert.match(m2.message, /已经记过/);
  const { rows: cl } = await pool.query<{ claimed_by: string; claimed_at: Date }>(`SELECT claimed_by, claimed_at FROM event_lottery_winners WHERE id = $1`, [w0.id]);
  assert.ok(cl[0].claimed_by.includes('前台') && cl[0].claimed_at);
  const st3 = await lotteryState(ev);
  assert.equal(st3.rounds.find((r) => r.roundNo === 1)!.claimed, 1);
  ok('前台点「已领」：记谁点的、几点；往期结果显示「已领 1/3」；重复点不重复记');
  await markClaimed(staff, ev, w0.id, true);
  assert.equal((await lotteryState(ev)).rounds.find((r) => r.roundNo === 1)!.claimed, 0);
  ok('点错了能撤回（已领 0/3）');
  await assert.rejects(markClaimed(staff, other, w0.id), /找不到/);
  ok('别场的中奖记录点不了');
  const { rows: au } = await pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM crm_audit_log WHERE target_id = $1 AND action = 'lottery_draw'`, [ev]);
  assert.equal(au[0].n, 3);
  ok('每轮都写了后台操作记录');

  console.log('六、主办方活动 / 报名接龙被举报 → 等你处理（指令 114 小缺口）');
  const { rows: og } = await pool.query<{ id: string }>(`INSERT INTO organizers (name, created_by, status) VALUES ($1, 'qa', 'active') RETURNING id`, [`${P}主办方`]);
  orgs.push(og[0].id);
  const code1 = 'lt' + randomBytes(4).toString('hex');
  const code2 = 'jl' + randomBytes(4).toString('hex');
  const { rows: oe } = await pool.query<{ id: string }>(`INSERT INTO org_events (organizer_id, code, title, starts_at, checkin_secret, status, description) VALUES ($1, $2, '周末徒步', now() + interval '3 days', 'x', 'published', '一起爬山') RETURNING id`, [og[0].id, code1]);
  const { rows: jl } = await pool.query<{ id: string }>(`INSERT INTO jielongs (organizer_id, code, title, starts_at, status, description) VALUES ($1, $2, '掼蛋接龙', now() + interval '2 days', 'open', '周六下午') RETURNING id`, [og[0].id, code2]);
  const reporter = await contact('举报人', { gender: '女' });
  await report(reporter, { kind: 'org_event', targetId: code1, reason: '广告推销' });
  await report(reporter, { kind: 'jielong', targetId: code2, reason: '其他', detail: '像在收钱' });
  const board = await contentBoard('reported');
  const bOe = board.items.find((i) => i.id === oe[0].id);
  const bJl = board.items.find((i) => i.id === jl[0].id);
  assert.ok(bOe && bJl);
  assert.equal(bOe!.kindLabel, '主办方活动'); assert.equal(bJl!.kindLabel, '报名接龙');
  assert.equal(bOe!.ownerId, null);
  ok('内容管理「被举报的」出现主办方活动和接龙（举报里记的是对外编号也认得）');
  const ctx = { staff, now: new Date(), today: new Date().toISOString().slice(0, 10) } as unknown as TodayContext;
  const items = (await Promise.all(V150_PROVIDERS.map((p) => p.list(ctx)))).flat();
  const cOe = items.find((i) => i.id === `ugc_report:org_event:${oe[0].id}`);
  const cJl = items.find((i) => i.id === `ugc_report:jielong:${jl[0].id}`);
  assert.ok(cOe && cJl);
  assert.ok(REVIEW_KINDS.includes(cOe!.kind));
  assert.ok(cOe!.actions.some((x) => x.type === 'post' && x.label === '下架'));
  assert.ok(cJl!.actions.some((x) => x.type === 'post' && x.label === '不用处理'));
  ok('「等你处理」有两张卡，卡上直接有「下架」「不用处理」');
  const down = cOe!.actions.find((x) => x.type === 'post' && x.label === '下架') as { body: Record<string, unknown> };
  const r = await contentAction(staff, down.body as { kind: string; id: string; action: string; reason: string });
  assert.match(String(r.message), /已下架/);
  const { rows: oe2 } = await pool.query<{ status: string; taken_down_reason: string }>(`SELECT status, taken_down_reason FROM org_events WHERE id = $1`, [oe[0].id]);
  assert.equal(oe2[0].status, 'taken_down'); assert.match(oe2[0].taken_down_reason, /被举报/);
  const { rows: rp } = await pool.query<{ status: string }>(`SELECT status FROM ugc_reports WHERE kind = 'org_event' AND target_id = $1`, [code1]);
  assert.equal(rp[0].status, 'done');
  ok('点「下架」：主办方活动下架（主办方看到"被举报（广告推销）…"），这条举报关掉');
  const dis = cJl!.actions.find((x) => x.type === 'post' && x.label === '不用处理') as { body: Record<string, unknown> };
  await contentAction(staff, dis.body as { kind: string; id: string; action: string });
  const { rows: jl2 } = await pool.query<{ status: string }>(`SELECT status FROM jielongs WHERE id = $1`, [jl[0].id]);
  const { rows: rp2 } = await pool.query<{ status: string }>(`SELECT status FROM ugc_reports WHERE kind = 'jielong' AND target_id = $1`, [code2]);
  assert.equal(jl2[0].status, 'open'); assert.equal(rp2[0].status, 'dismissed');
  ok('接龙点「不用处理」：照常报名，举报标为不用处理');
  const after = (await Promise.all(V150_PROVIDERS.map((p) => p.list(ctx)))).flat();
  assert.ok(!after.some((i) => i.id.includes(oe[0].id) || i.id.includes(jl[0].id)));
  ok('处理完两张卡都从「等你处理」消失');
  await contentAction(staff, { kind: 'org_event', id: oe[0].id, action: 'restore' });
  const { rows: oe3 } = await pool.query<{ status: string }>(`SELECT status FROM org_events WHERE id = $1`, [oe[0].id]);
  assert.equal(oe3[0].status, 'published');
  await contentAction(staff, { kind: 'jielong', id: jl[0].id, action: 'take_down', reason: '' });
  const { rows: jl3 } = await pool.query<{ status: string; taken_down_reason: string }>(`SELECT status, taken_down_reason FROM jielongs WHERE id = $1`, [jl[0].id]);
  assert.equal(jl3[0].status, 'taken_down');
  ok('「已下架的」里能恢复；接龙也能下架');
  await assert.rejects(contentAction(staff, { kind: 'org_event', id: oe[0].id, action: 'ban' }), /主办方/);
  ok('不给「禁止此人」（主办方在「主办方」页里暂停）');
  await pool.query(`DELETE FROM ugc_reports WHERE target_id = ANY($1::text[])`, [[code1, code2]]);
  await pool.query(`DELETE FROM ugc_actions WHERE target_id = ANY($1::text[])`, [[oe[0].id, jl[0].id]]);
}

main()
  .then(() => console.log(`\n全部通过：${passed} 项`))
  .catch((e) => { console.error('\n✗ 失败：', e); process.exitCode = 1; })
  .finally(async () => {
    await pool.query(`DELETE FROM crm_audit_log WHERE target_id = ANY($1::text[]) OR actor LIKE $2`, [events, `%${P}%`]);
    await pool.query(`DELETE FROM events WHERE id = ANY($1::uuid[])`, [events]);
    await pool.query(`DELETE FROM organizers WHERE id = ANY($1::uuid[])`, [orgs]);
    await pool.query(`DELETE FROM contacts WHERE id = ANY($1::uuid[])`, [contacts]);
    const { rows } = await pool.query<{ n: number }>(`SELECT (SELECT count(*) FROM event_lottery_rounds WHERE event_id = ANY($1::uuid[])) + (SELECT count(*) FROM contacts WHERE id = ANY($2::uuid[]))::int AS n`, [events, contacts]);
    console.log(`清理：剩 ${rows[0].n} 行`);
    await pool.end();
  });
