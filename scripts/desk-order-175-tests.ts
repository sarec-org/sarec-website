/**
 * 1.7.5 指令 144 补充：首页功能格按点击率每月自动排序（迁移 0069，lib/crm/deskOrder.ts）测试。
 * 覆盖：前两排永远固定 / 锁定的不动 / 同月不变、跨月才变 / 白名单拦非法 key / 计数不存个人信息 / 恢复默认 / 后台接口要管理员；
 *       另给 BASE 时打本机网站的 HTTP 接口（GET 缓存头和返回格式、POST 204 / 400、按 IP 限速、IP 和令牌不落库）。
 * 用法（本机一次性库，恢复备份后先脱敏、再跑 0069；不连测试库 / 正式库）：
 *   DATABASE_URL=postgres://postgres@127.0.0.1:5893/d175o [BASE=http://localhost:3175] pnpm dlx tsx scripts/desk-order-175-tests.ts
 * 库内测试用 2031 年的月份（不碰当月）；跑完清掉测试写进去的行和锁定。
 */
import assert from 'node:assert/strict';
import { getPool } from '@/lib/db/client';
import * as D from '@/lib/crm/deskOrder';
import { guardNotProduction } from './_guard';

guardNotProduction();
const pool = getPool();
const BASE = process.env.BASE ?? '';
let passed = 0;
const ok = (n: string) => { passed++; console.log(`  ✓ ${n}`); };
const at = (s: string) => new Date(`${s}T12:00:00-08:00`); // 洛杉矶中午
const TEST_MONTHS = ['2031-01', '2031-02', '2031-03', '2031-04'];

async function clean() {
  await pool.query(`DELETE FROM home_desk_clicks WHERE month = ANY($1)`, [TEST_MONTHS]);
  await pool.query(`DELETE FROM home_desk_order WHERE month = ANY($1)`, [TEST_MONTHS]);
  await pool.query(`DELETE FROM home_desk_locks`);
}
async function setClicks(month: string, m: Record<string, number>) {
  for (const [k, n] of Object.entries(m)) await pool.query(`INSERT INTO home_desk_clicks (month, key, n) VALUES ($1, $2, $3) ON CONFLICT (month, key) DO UPDATE SET n = EXCLUDED.n`, [month, k, n]);
}

async function main() {
  await clean();
  const U = D.universe(['mahjong']);

  console.log('纯函数：前两排固定');
  for (let t = 0; t < 200; t++) {
    const clicks = Object.fromEntries(U.map((k) => [k, Math.floor(Math.random() * 1000)]));
    const locks: D.Lock[] = t % 3 ? [] : [{ key: U[10 + (t % 12)], pos: 9 + (t % 10) }];
    const o = D.computeOrder(U, clicks, locks);
    assert.deepEqual(o.slice(0, 8), D.FIXED_TOP);
    assert.equal(o[7], 'allservices');
    assert.equal(new Set(o).size, U.length);
    assert.deepEqual([...o].sort(), [...U].sort());
  }
  ok('200 组随机点击数（有的带锁定）：前 8 格永远是 活动报名…全部服务，「全部服务」第 8 位；格子不多不少不重复');
  const huge = D.computeOrder(U, { benefits: 99999, events: 0, allservices: 0 }, []);
  assert.deepEqual(huge.slice(0, 8), D.FIXED_TOP);
  assert.equal(huge[8], 'benefits');
  ok('第 3 排以后按点击数排：会员权益点得最多 → 第 9 位（第 3 排最左）；前两排点得再少也不动');
  const tie = D.computeOrder(U, {}, []);
  assert.deepEqual(tie, U);
  ok('没人点（或一样多）= 默认顺序（DESK_ORDER）');
  const lk = D.computeOrder(U, { benefits: 500, rooms: 400, contact: 300 }, [{ key: 'contact', pos: 9 }, { key: 'myevents', pos: 20 }]);
  assert.equal(lk[8], 'contact');
  assert.equal(lk[19], 'myevents');
  assert.equal(lk[9], 'benefits');
  assert.equal(lk[10], 'rooms');
  ok('锁定的不动：联系商会锁第 9 位、我的报名锁第 20 位，其余按点击数填空位');
  assert.deepEqual(D.computeOrder(U, {}, [{ key: 'events', pos: 15 }]).slice(0, 8), D.FIXED_TOP);
  ok('锁前两排的格子无效（纯函数层也挡）');

  console.log('库：同月不变、跨月才变');
  await setClicks('2031-01', { rooms: 50, intro: 10 });
  const feb1 = await D.deskOrder(at('2031-02-01'));
  assert.equal(feb1.month, '2031-02');
  assert.equal(feb1.order[8], 'rooms');
  assert.equal(feb1.order[9], 'intro');
  ok('2 月第一次要顺序：按 1 月点击数算（会议室 50 > 商会介绍 10）并存起来');
  await setClicks('2031-01', { benefits: 999 });
  await setClicks('2031-02', { benefits: 999, past: 500 });
  const feb20 = await D.deskOrder(at('2031-02-20'));
  assert.deepEqual(feb20.order, feb1.order);
  const n = (await pool.query(`SELECT count(*)::int AS n FROM home_desk_order WHERE month = '2031-02'`)).rows[0].n;
  assert.equal(n, 1);
  ok('2 月中再要：点击数变了顺序也不变（读存好的那一行，不现算）');
  const mar = await D.deskOrder(at('2031-03-01'));
  assert.equal(mar.month, '2031-03');
  assert.equal(mar.order[8], 'benefits');
  assert.equal(mar.order[9], 'past');
  assert.deepEqual(mar.order.slice(0, 8), D.FIXED_TOP);
  ok('3 月 1 号：按 2 月点击数重排（会员权益、往期活动到第 3 排最前），前两排照旧');
  const [a, b] = await Promise.all([D.deskOrder(at('2031-04-01')), D.deskOrder(at('2031-04-01'))]);
  assert.deepEqual(a.order, b.order);
  ok('月初两个请求同时来：只存一份，两边拿到的一样');

  console.log('锁定 / 立即重排 / 恢复默认');
  const now = at('2031-03-10');
  await D.lockTile('contact', 9, 'staff:测试', now);
  let o = (await D.deskOrder(now)).order;
  assert.equal(o[8], 'contact');
  assert.equal(o[9], 'benefits');
  ok('锁定马上用到本月：联系商会到第 9 位，其余相对次序不变');
  await assert.rejects(D.lockTile('rooms', 9, 'staff:测试', now), /已经锁了/);
  await assert.rejects(D.lockTile('events', 12, 'staff:测试', now), /固定/);
  await assert.rejects(D.lockTile('rooms', 3, 'staff:测试', now), /只能锁在/);
  await assert.rejects(D.lockTile('nope', 12, 'staff:测试', now), /没有这个功能格/);
  ok('同一位不能锁两格；前两排不用锁；不能锁到前 8 位；不认识的格子拒绝');
  await setClicks('2031-02', { contact: 0, benefits: 1, past: 1, rooms: 99999 });
  o = await D.rerankNow('staff:测试', now);
  assert.equal(o[8], 'contact');
  assert.equal(o[9], 'rooms');
  assert.deepEqual(o.slice(0, 8), D.FIXED_TOP);
  ok('立即按上月重排：会议室点得最多，但第 9 位锁给了联系商会 → 会议室排第 10 位');
  await D.unlockTile('contact');
  assert.equal((await D.deskOrder(now)).order[8], 'contact');
  ok('解锁：先留在原位，等下次重排');
  await D.lockTile('wechat', 12, 'staff:测试', now);
  const def = await D.resetDefault('staff:测试', now);
  assert.equal((await pool.query(`SELECT count(*)::int AS n FROM home_desk_locks`)).rows[0].n, 0);
  assert.deepEqual(def, D.universe(['mahjong']));
  assert.deepEqual((await D.deskOrder(now)).order, def);
  assert.equal((await pool.query(`SELECT count(*)::int AS n FROM home_desk_order`)).rows[0].n, 1);
  assert.ok((await pool.query(`SELECT count(*)::int AS n FROM home_desk_clicks WHERE month = '2031-02'`)).rows[0].n > 0);
  ok('恢复默认：锁定清空、排序结果只剩本月一行 = 默认顺序；点击数保留');

  console.log('白名单 / 不存个人信息');
  for (const bad of ['hack', '<script>', '', 'events; DROP TABLE x', 'x'.repeat(40), 123, null, 'golf2']) {
    await assert.rejects(D.recordClick(bad as unknown, at('2031-04-05')), /没有这个功能格/);
  }
  ok('白名单外的 key、乱码、空、超长、非字符串、不存在的俱乐部 → 拒绝');
  await D.recordClick('member', at('2031-04-05'));
  await D.recordClick('@guandan', at('2031-04-05'));
  await D.recordClick('mahjong', at('2031-04-05'));
  await D.recordClick('mahjong', at('2031-04-05'));
  const r = (await pool.query<{ key: string; n: number }>(`SELECT key, n FROM home_desk_clicks WHERE month = '2031-04' ORDER BY key`)).rows;
  assert.deepEqual(r, [{ key: 'guandan', n: 1 }, { key: 'join', n: 1 }, { key: 'mahjong', n: 2 }]);
  ok('「我的会员卡」算加入商会、@guandan 算掼蛋；同一格累加');
  const cols = (await pool.query<{ column_name: string }>(`SELECT column_name FROM information_schema.columns WHERE table_name = 'home_desk_clicks' ORDER BY ordinal_position`)).rows.map((x) => x.column_name);
  assert.deepEqual(cols, ['month', 'key', 'n']);
  ok('点击表只有 月份 / key / 次数 三列：没有 openid、IP、联系人、时间');

  if (BASE) {
    console.log(`HTTP（${BASE}）`);
    const g = await fetch(`${BASE}/api/v1/home/desk-order`);
    assert.equal(g.status, 200);
    assert.match(g.headers.get('cache-control') ?? '', /s-maxage=3600/);
    const j = (await g.json()) as { order: string[]; month: string };
    assert.ok(Array.isArray(j.order) && j.order.length >= 23);
    assert.match(j.month, /^\d{4}-\d{2}$/);
    assert.deepEqual(j.order.slice(0, 8), D.FIXED_TOP);
    console.log('    GET 返回：', JSON.stringify(j));
    ok('GET /api/v1/home/desk-order：200、s-maxage=3600、{ order, month }、前 8 格固定，不用登录');
    const ip = '203.0.113.77';
    const tok = 'tok-should-not-be-stored-' + Date.now();
    const month = D.laMonth();
    const before = (await pool.query(`SELECT coalesce(sum(n), 0)::int AS n FROM home_desk_clicks WHERE month = $1 AND key = 'rooms'`, [month])).rows[0].n;
    const post = (key: unknown, from = ip) => fetch(`${BASE}/api/v1/home/desk-click`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': from, authorization: `Bearer ${tok}` }, body: JSON.stringify({ key }) });
    const p1 = await post('rooms');
    assert.equal(p1.status, 204);
    assert.equal((await post('hack')).status, 400);
    assert.equal((await post('../../etc')).status, 400);
    ok('POST /api/v1/home/desk-click：合法 key → 204；非法 key → 400');
    const mid = (await pool.query(`SELECT n FROM home_desk_clicks WHERE month = $1 AND key = 'rooms'`, [month])).rows[0].n;
    assert.equal(mid - before, 1);
    for (let i = 0; i < 41; i++) assert.equal((await post('rooms', '203.0.113.78')).status, 204);
    const after = (await pool.query(`SELECT n FROM home_desk_clicks WHERE month = $1 AND key = 'rooms'`, [month])).rows[0].n;
    assert.equal(after - mid, 30);
    assert.equal((await post('rooms', '198.51.100.9')).status, 204);
    assert.equal((await pool.query(`SELECT n FROM home_desk_clicks WHERE month = $1 AND key = 'rooms'`, [month])).rows[0].n, after + 1);
    ok('同一个 IP 1 分钟最多计 30 次（连点 41 次全回 204，只计 30）；别的 IP 不受影响');
    const leak = await pool.query(
      `SELECT 1 FROM home_desk_clicks t WHERE t::text ~ $1 UNION ALL SELECT 1 FROM home_desk_order t WHERE t::text ~ $1 UNION ALL SELECT 1 FROM home_desk_locks t WHERE t::text ~ $1`,
      [`203\\.0\\.113|198\\.51\\.100|${tok}`]
    );
    assert.equal(leak.rowCount, 0);
    ok('三张表里都找不到请求的 IP 和登录令牌');
    const s1 = await fetch(`${BASE}/api/v1/staff/desk-order`);
    assert.equal(s1.status, 401);
    const s2 = await fetch(`${BASE}/api/v1/staff/desk-order`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'reset' }) });
    assert.equal(s2.status, 401);
    ok('后台接口没登录 → 401（重排、恢复默认都动不了）');
    if (process.env.STAFF_TOKEN) {
      const h = { authorization: `Bearer ${process.env.STAFF_TOKEN}`, 'content-type': 'application/json' };
      const a1 = await fetch(`${BASE}/api/v1/staff/desk-order`, { headers: h });
      assert.equal(a1.status, 200);
      ok('管理员能看后台数据');
    }
    if (process.env.OPS_TOKEN) {
      const a2 = await fetch(`${BASE}/api/v1/staff/desk-order`, { headers: { authorization: `Bearer ${process.env.OPS_TOKEN}` } });
      assert.equal(a2.status, 403);
      ok('只有运营权限（不是管理员）→ 403');
    }
    await pool.query(`DELETE FROM home_desk_clicks WHERE month = $1 AND key = 'rooms'`, [month]);
  }

  await clean();
  console.log(`\n全部通过：${passed} 项`);
  await pool.end();
}
main().catch(async (e) => {
  console.error('✗', e);
  await clean().catch(() => {});
  process.exit(1);
});
