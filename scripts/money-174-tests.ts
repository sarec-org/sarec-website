/**
 * 1.7.4 回归 R174-1：发活动页「活动名称 / 海报大字 / 本期主题 / 主讲嘉宾」不许写钱。
 * 一、规则对照：服务器 lib/org/money.ts 和小程序 utils/money.js 跑同一批例子（回归报告的例子＋1.7.2 接龙那 22 条），结果逐条一致、和预期一致。
 * 二、接口（有 DATABASE_URL 才跑；本机一次性库，不连测试库 / 正式库）：发 / 改活动这四栏写钱 → 400，提示说清哪一栏、命中什么；放行的例子能发。
 *   MP_DIR=<小程序目录> [DATABASE_URL=postgres://…本机] pnpm dlx tsx scripts/money-174-tests.ts
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';
import { moneyHit } from '@/lib/org/money';

const MP_DIR = process.env.MP_DIR ?? path.join(process.env.HOME ?? '', 'WeChatProjects/sarec-mp-174-form');
const mp = createRequire(import.meta.url)(path.join(MP_DIR, 'utils/money.js')) as { moneyHit: (t: string) => string };

// [文字, 该不该拦]
const CASES: [string, boolean][] = [
  // 回归报告 R174-1 的例子
  ['$200 每人', true], ['门票 $50', true], ['每人 $200 聚餐', true], ['陈思远 · 每位 300 元', true], ['报名费 50 美元', true], ['RMB 100 一位', true],
  ['会后转账给主办方', true], ['费用 Zelle 给张三', true], ['现场扫收款码', true],
  ['三元地产年会', false], ['一元复始投资讲座', false], ['第2块场地集合', false], ['2027 南加州商业地产展望', false], ['新春投资讲座', false],
  ['陈思远 · 资深商业地产投资人', false], ['利率回落后的机会', false], ['Isaac 律师事务所分享会', false], ['24/7 服务', false],
  // 1.7.2 接龙那 22 条（qa172_r3.js）
  ['每人20块一位', true], ['20 块现场交', true], ['门票 20 块/人', true], ['每人 15块', true], ['费用aa', true],
  ['第2块场地集合', false], ['第 12 块', false], ['2块场地', false], ['分3块区域', false], ['Isaac', false], ['Aaron Wang', false], ['Bazaar 圣诞集市', false],
  ['AA制', true], ['费用AA', true], ['每人20块', true], ['$20', true], ['30刀', true], ['请 Zelle 给我', true], ['现场扫收款码', true], ['20块钱', true], ['每人 300 元', true],
  ['主讲 Isaac、Aaron Wang，在 Bazaar 第2块场地集合', false]
];

async function apiTests() {
  const { getPool } = await import('@/lib/db/client');
  const { createEvent, updateEvent } = await import('@/lib/org/service');
  const { guardNotProduction } = await import('./_guard');
  guardNotProduction();
  const pool = getPool();
  const { rows: m } = await pool.query<{ contact_id: string; organizer_id: string }>(
    `SELECT m.contact_id, m.organizer_id FROM organizer_members m JOIN organizers o ON o.id = m.organizer_id
      WHERE o.status = 'active' AND m.removed_at IS NULL AND m.role = 'owner' ORDER BY o.created_at DESC LIMIT 1`
  );
  const me = m[0].contact_id;
  const { rows: t } = await pool.query<{ id: string }>(`SELECT id FROM poster_templates WHERE status = 'active' AND fill_layout <> 'legacy' LIMIT 1`);
  const base = { startsAt: '2027-01-08T22:00:00Z', endsAt: '2027-01-09T01:00:00Z', locationName: '商会会所', capacity: null, formFields: [], timezone: 'America/Los_Angeles', posterTpl: t[0].id };
  const made: string[] = [];
  try {
    const bad: [Record<string, string>, string, string][] = [
      [{ title: '验收R174-每人 $200 聚餐' }, '活动名称', '$200'],
      [{ title: '验收R174-讲座', posterTitle: '$200 每人' }, '海报大字', '$200'],
      [{ title: '验收R174-讲座', theme: '门票 $50' }, '本期主题', '$50'],
      [{ title: '验收R174-讲座', guest: '陈思远 · 每位 300 元' }, '主讲嘉宾', '300 元'],
      [{ title: '验收R174-讲座', theme: '每人20块一位' }, '本期主题', '20块']
    ];
    for (const [b, label, hit] of bad) {
      await assert.rejects(createEvent(me, { ...base, ...b }, m[0].organizer_id), (e: Error) => e.message.startsWith(`${label}里有「${hit}」`), `${label} ${hit}`);
    }
    const ok = await createEvent(me, { ...base, title: '验收R174-三元地产年会', posterTitle: '第2块场地集合', theme: 'Isaac 律师事务所分享会', guest: 'Aaron Wang' }, m[0].organizer_id);
    made.push(ok.id);
    // 改活动也拦
    await assert.rejects(updateEvent(me, ok.id, { ...base, title: '验收R174-三元地产年会', posterTitle: '$200 每人' }), /海报大字里有「\$200」/);
    console.log(`接口：${bad.length} 条写钱的发活动被拦（提示说清哪一栏、命中什么），放行的能发，改活动也拦`);
  } finally {
    for (const id of made) await pool.query(`DELETE FROM org_events WHERE id = $1`, [id]);
    await pool.end();
  }
}

async function main() {
  let n = 0;
  for (const [text, block] of CASES) {
    const s = moneyHit(text);
    const c = mp.moneyHit(text);
    assert.equal(!!s, block, `服务器：「${text}」应该${block ? '拦' : '放行'}，实际命中「${s ?? ''}」`);
    assert.equal(s ?? '', c, `服务器和小程序不一致：「${text}」 服务器「${s ?? ''}」 小程序「${c}」`);
    n++;
  }
  console.log(`规则：${n} 条，服务器和小程序结果一致、和预期一致`);
  if (process.env.DATABASE_URL) await apiTests();
  console.log('全部通过');
}
main().catch((e) => { console.error(e); process.exit(1); });
