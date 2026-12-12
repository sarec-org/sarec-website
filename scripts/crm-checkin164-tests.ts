/**
 * 指令 164：报过名的人扫门口签到码，不再被当新人（测试库）。
 * 只建 DEV164- 测试数据，结束按 ID 清掉。
 * 用法：DATABASE_URL=<测试库> pnpm dlx tsx scripts/crm-checkin164-tests.ts --i-know-this-is-not-production
 */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
delete process.env.TWILIO_ACCOUNT_SID;
delete process.env.TWILIO_AUTH_TOKEN;
delete process.env.TWILIO_VERIFY_SID;
delete process.env.TWILIO_VERIFY_SERVICE_SID;
import { getPool } from '@/lib/db/client';
import { guardNotProduction } from './_guard';

guardNotProduction();
const pool = getPool();
const sfx = randomBytes(3).toString('hex');
const made = { contacts: [] as string[], events: [] as string[] };
let passed = 0;
const ok = (n: string) => { passed++; console.log(`  ✓ ${n}`); };

async function contact(name: string, extra: Record<string, unknown> = {}) {
  const cols = ['name', 'wechat_openid', 'acquisition_source', ...Object.keys(extra)];
  const vals = [name, `dev164-openid-${randomBytes(4).toString('hex')}`, 'miniprogram', ...Object.values(extra)];
  const { rows } = await pool.query<{ id: string }>(`INSERT INTO contacts (${cols.join(',')}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(',')}) RETURNING id`, vals);
  made.contacts.push(rows[0].id);
  return rows[0].id;
}
async function event(tag: string) {
  const starts = new Date(Date.now() - 0.5 * 3600e3);
  const { rows } = await pool.query<{ id: string; slug: string }>(
    `INSERT INTO events (slug, title, starts_at, ends_at, fee_cents, capacity, event_status, is_listed) VALUES ($1, $2, $3, $4, 0, 30, 'scheduled', false) RETURNING id, slug`,
    [`dev164-${tag}-${sfx}`, `DEV164-${tag}-${sfx}`, starts, new Date(starts.getTime() + 3 * 3600e3)]
  );
  made.events.push(rows[0].id);
  return rows[0];
}
const reg = (ev: string, c: string, status = 'registered') =>
  pool.query(`INSERT INTO registrations (event_id, contact_id, status, source) VALUES ($1, $2, $3, 'online')`, [ev, c, status]);
const arrival = async (ev: string, c: string) =>
  (await pool.query<{ a: string }>(`SELECT arrival_status AS a FROM registrations WHERE event_id = $1 AND contact_id = $2`, [ev, c])).rows[0]?.a;
const phoneOf = async (c: string) => (await pool.query<{ p: string | null }>(`SELECT phone_e164 AS p FROM contacts WHERE id = $1`, [c])).rows[0]?.p;

async function main() {
  const ck = await import('@/lib/crm/checkin131');
  const ev = await event('today');

  console.log('A 报过名、没手机号 → 直接签到');
  const a = await contact('DEV164-报名无手机');
  await reg(ev.id, a);
  const s1 = await ck.scan(ev.slug, a);
  assert.notEqual(s1.kind, 'new', '报过名的人不能再被当新人');
  assert.equal(await arrival(ev.id, a), 'checked_in');
  assert.equal(s1.kind, 'questions');
  const qs = (s1 as { questions: { key: string }[] }).questions;
  assert.equal(qs[0].key, 'phone');
  assert.ok(qs.length <= ck.MAX_QUESTIONS);
  ok('扫码 → 已记到场，进签到后的题，第一题问手机号（最多 3 题）');
  await assert.rejects(ck.answer(ev.slug, a, { phone: { text: '123' } }), /手机号好像不对/);
  assert.equal(await arrival(ev.id, a), 'checked_in');
  ok('手机号填错 → 提示，到场记录不受影响');
  const w = await ck.answer(ev.slug, a, { phone: { text: '(626) 555-0164' } });
  assert.equal(w.kind, 'welcome');
  assert.equal(await phoneOf(a), '+16265550164');
  ok('填了手机号 → 记进档案（未验证），到欢迎页');
  const again = await ck.scan(ev.slug, a);
  assert.equal(again.kind, 'welcome');
  assert.equal((again as { already: boolean }).already, true);
  ok('再扫一次 → 直接“您已签到”，不重复问');

  console.log('跳过手机号');
  const b = await contact('微信用户');
  await reg(ev.id, b);
  const s2 = await ck.scan(ev.slug, b);
  assert.equal(s2.kind, 'questions');
  assert.equal(await arrival(ev.id, b), 'checked_in');
  const w2 = await ck.answer(ev.slug, b, {});
  assert.equal(w2.kind, 'welcome');
  assert.equal(await phoneOf(b), null);
  ok('没留名字也没手机号、但报过名 → 照样签到；“下次再答”跳过 → 欢迎页');

  console.log('其他人照旧');
  const c = await contact('DEV164-没报名无手机', { email: `dev164-${sfx}@example.com` });
  assert.equal((await ck.scan(ev.slug, c)).kind, 'new');
  ok('没报这场、没手机号 → 仍走新人那一屏');
  const d = await contact('DEV164-已取消');
  await reg(ev.id, d, 'cancelled');
  assert.equal((await ck.scan(ev.slug, d)).kind, 'new');
  ok('报名已取消、没手机号 → 仍走新人那一屏');
  const e = await contact('DEV164-有手机', { phone_e164: `+1626555${String(randomBytes(2).readUInt16BE(0) % 10000).padStart(4, '0')}` });
  await reg(ev.id, e);
  const s5 = await ck.scan(ev.slug, e);
  assert.ok(s5.kind === 'welcome' || (s5.kind === 'questions' && !(s5 as { questions: { key: string }[] }).questions.some((q) => q.key === 'phone')));
  ok('有手机号的报名者 → 照旧，不问手机号');

  console.log(`\n全部通过：${passed} 项`);
}

async function cleanup() {
  const ids = made.contacts;
  const q = (sql: string, args: unknown[]) => pool.query(sql, args);
  await q(`DELETE FROM points_ledger WHERE contact_id = ANY($1::uuid[])`, [ids]);
  await q(`DELETE FROM profile_answers WHERE contact_id = ANY($1::uuid[])`, [ids]);
  await q(`DELETE FROM registrations WHERE contact_id = ANY($1::uuid[]) OR event_id = ANY($2::uuid[])`, [ids, made.events]);
  await q(`DELETE FROM contact_methods WHERE contact_id = ANY($1::uuid[])`, [ids]);
  await q(`DELETE FROM track_events WHERE contact_id = ANY($1::uuid[])`, [ids]);
  await q(`DELETE FROM crm_audit_log WHERE target_id = ANY($1::text[])`, [ids]);
  await q(`DELETE FROM contacts WHERE id = ANY($1::uuid[])`, [ids]);
  await q(`DELETE FROM events WHERE id = ANY($1::uuid[])`, [made.events]);
  const { rows } = await pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM contacts WHERE name LIKE 'DEV164-%'`);
  console.log(`清理完成（剩余 DEV164- 档案：${rows[0].n}）`);
}

main()
  .catch((e) => { console.error('✗ 失败：', e); process.exitCode = 1; })
  .finally(async () => { await cleanup().catch((e) => console.error('清理出错', e)); await pool.end(); });
