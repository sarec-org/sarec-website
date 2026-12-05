/**
 * 指令 141「一场讲座多份课件」服务器部分：排序、上移下移、一次多选后按选的顺序排、删除、一场最多 10 份、通知一人一场只发一次。
 * 用法（本机一次性库，跑过 0001–0066）：DATABASE_URL=postgres://postgres@127.0.0.1:5874/<库> pnpm dlx tsx scripts/slides-141-tests.ts
 * 不连测试库 / 正式库；不传图片存储（最多 10 份那一条在存图之前就拦下）；测试数据带 qa141 前缀，跑完删。
 */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { getPool } from '@/lib/db/client';
import { eventSlidesState } from '@/lib/docs/lectures';
import { eventSlides, moveSlide, MAX_SLIDES, removeHiddenSlide, removeSlide, reorderSlides, uploadSlides } from '@/lib/docs/slides';
import { slidesDue } from '@/lib/docs/slidesNotify';
import type { Staff } from '@/lib/crm/auth';
import { guardNotProduction } from './_guard';

guardNotProduction();
const pool = getPool();
const sfx = randomBytes(3).toString('hex');
let passed = 0;
const ok = (n: string) => { passed++; console.log(`  ✓ ${n}`); };
const PAGES = `'[{"url":"https://x/1.jpg","w":1,"h":1}]'::jsonb`;
const evIds: string[] = [];
const cIds: string[] = [];

async function main() {
  const { rows: e } = await pool.query<{ id: string; slug: string }>(
    `INSERT INTO events (slug, title, starts_at, ends_at, is_listed, event_status) VALUES ($1, '公开讲座：多份课件（验收141）', now() - interval '1 day', now() - interval '22 hours', true, 'scheduled') RETURNING id, slug`,
    [`qa141-${sfx}`]
  );
  const ev = e[0];
  evIds.push(ev.id);
  const mk = async (t: string, pub = true, sort = 0) => (await pool.query<{ id: string }>(
    `INSERT INTO chamber_docs (slug, title, is_public, event_id, pages, sort_order) VALUES ($1, $2, $3, $4, ${PAGES}, $5) RETURNING id`, [`qa141-${sfx}-${t}`, t, pub, ev.id, sort]
  )).rows[0].id;
  const a = await mk('A');
  const b = await mk('B', true, 1);
  const c = await mk('C', true, 2);
  const titles = async () => (await eventSlides(ev.id, 'https://x')).docs.map((d) => d.title);
  assert.deepEqual(await titles(), ['A', 'B', 'C']); ok('三份按排序列出');
  const st = await eventSlidesState(ev.slug, null);
  assert.deepEqual(st.slides?.docs.map((d) => d.slug), [`qa141-${sfx}-A`, `qa141-${sfx}-B`, `qa141-${sfx}-C`]); ok('小程序活动页接口按同样顺序给全部三份');
  await moveSlide(ev.id, c, 'up'); assert.deepEqual(await titles(), ['A', 'C', 'B']); ok('C 上移');
  await moveSlide(ev.id, a, 'down'); assert.deepEqual(await titles(), ['C', 'A', 'B']); ok('A 下移');
  assert.equal((await moveSlide(ev.id, c, 'up')).message, '已经是第一份了'); ok('第一份不能再上移');
  await reorderSlides(ev.id, [b, a]); assert.deepEqual(await titles(), ['C', 'B', 'A']); ok('一次多选传完按选的顺序排到最后');
  // 撤回一份：活动页接口只给公开的
  await pool.query(`UPDATE chamber_docs SET is_public = false WHERE id = $1`, [b]);
  assert.deepEqual((await eventSlidesState(ev.slug, null)).slides?.docs.map((d) => d.slug), [`qa141-${sfx}-C`, `qa141-${sfx}-A`]); ok('撤回的一份小程序里不给');
  await assert.rejects(removeHiddenSlide(ev.id, a), /先点「撤回」再删/); ok('小程序的删除仍只能删撤回了的');
  await removeHiddenSlide(ev.id, b); assert.deepEqual(await titles(), ['C', 'A']); ok('删掉撤回的那份');
  await removeSlide(ev.id, a); assert.deepEqual(await titles(), ['C']); ok('电脑后台能直接删公开的（前端先确认）');
  // 一场最多 10 份：已有 10 份时第 11 份在存图之前就拦下
  for (let i = 0; i < 9; i++) await mk(`N${i}`, true, 10 + i);
  process.env.BLOB_READ_WRITE_TOKEN ||= 'test-only-not-a-real-token';
  const pdf = Buffer.from('%PDF-1.4\n%%EOF');
  const s: Staff = { contactId: cIds[0] ?? '00000000-0000-0000-0000-000000000000', email: 'qa141@example.invalid', name: '验收141', roles: ['ops'] };
  await assert.rejects(uploadSlides(s, ev.id, pdf, null, 'x.pdf'), new RegExp(`一场最多 ${MAX_SLIDES} 份课件`)); ok('第 11 份拦下：一场最多 10 份');
  // 通知：一人一场只发一次（第一份公开时发过 = sent，再传第 2、3 份不在待发名单里）
  for (const n of ['甲', '乙']) {
    const { rows } = await pool.query<{ id: string }>(`INSERT INTO contacts (name, wechat_openid) VALUES ($1, $2) RETURNING id`, [`验收141${n}`, `qa141-${sfx}-${n}`]);
    cIds.push(rows[0].id);
    await pool.query(`INSERT INTO event_reminder_subs (event_id, contact_id, kind, openid, status) VALUES ($1, $2, 'slides', $3, 'pending')`, [ev.id, rows[0].id, `qa141-${sfx}-${n}`]);
  }
  assert.equal((await slidesDue(ev.id)).length, 2); ok('第一份公开前：两人都在待发名单');
  await pool.query(`UPDATE event_reminder_subs SET status = 'sent', sent_at = now() WHERE event_id = $1 AND contact_id = $2`, [ev.id, cIds[0]]);
  assert.deepEqual((await slidesDue(ev.id)).map((x) => x.contact_id), [cIds[1]]); ok('发过的人（sent）不再出现');
  await pool.query(`UPDATE event_reminder_subs SET status = 'sent', sent_at = now() WHERE event_id = $1`, [ev.id]);
  await mk('第2份'); await mk('第3份');
  assert.equal((await slidesDue(ev.id)).length, 0); ok('再传第 2、3 份：待发名单为空，不重发');
  console.log(`\n全部通过：${passed} 条`);
}
main().catch((e) => { console.error(e); process.exitCode = 1; }).finally(async () => {
  for (const id of evIds) await pool.query(`DELETE FROM chamber_docs WHERE event_id = $1`, [id]).catch(() => undefined);
  await pool.query(`DELETE FROM event_reminder_subs WHERE event_id = ANY($1::uuid[])`, [evIds]).catch(() => undefined);
  await pool.query(`DELETE FROM events WHERE id = ANY($1::uuid[])`, [evIds]).catch(() => undefined);
  await pool.query(`DELETE FROM contacts WHERE id = ANY($1::uuid[])`, [cIds]).catch(() => undefined);
  await pool.end();
});
