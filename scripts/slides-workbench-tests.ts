/**
 * 指令 124（改法说明第 7、8 条）：结束 3 天的讲座、没课件 → 手机工作台活动列表还在、「今天」出「上传这场的课件」；
 * 挂了没公开的 → 待办照样出（「课件已传、还没公开」）；公开了 → 都消失；普通活动结束 3 天 → 不在列表。
 * 用法（本机一次性库，跑过 0001–0061）：DATABASE_URL=postgres://postgres@127.0.0.1:5861/lot pnpm dlx tsx scripts/slides-workbench-tests.ts
 */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { getPool } from '@/lib/db/client';
import { workbenchHome } from '@/lib/crm/workbench';
import { slidesProvider } from '@/lib/crm/today/providers/slides';
import type { Staff } from '@/lib/crm/auth';
import type { TodayContext } from '@/lib/crm/today/types';
import { guardNotProduction } from './_guard';

guardNotProduction();
const pool = getPool();
const sfx = randomBytes(3).toString('hex');
const ids: string[] = [];
let passed = 0;
const ok = (n: string) => { passed++; console.log(`  ✓ ${n}`); };
const staff = { contactId: '00000000-0000-4000-8000-000000000000', email: 'qa@example.invalid', name: '验收124', roles: ['admin', 'ops', 'checkin'] } as Staff;
const ctx = { now: new Date(), today: new Date().toISOString().slice(0, 10), staff } as unknown as TodayContext;

async function ev(title: string, endedDaysAgo: number) {
  const { rows } = await pool.query<{ id: string }>(
    `INSERT INTO events (slug, title, starts_at, ends_at, is_listed) VALUES ($1, $2, now() - make_interval(days => $3) - interval '2 hours', now() - make_interval(days => $3), true) RETURNING id`,
    [`qa124-${sfx}-${ids.length}`, title, endedDaysAgo]
  );
  ids.push(rows[0].id);
  return rows[0].id;
}
const inList = async (id: string) => ((await workbenchHome(staff)).events as { id: string; needs_slides: boolean }[]).find((e) => e.id === id);
const todo = async (id: string) => (await slidesProvider.list(ctx)).find((i) => i.id === `slides:${id}`);

async function main() {
  const lecture = await ev('11/27 公开讲座：南加州房市（验收124）', 3);
  const plain = await ev('周五掼蛋（验收124）', 3);
  const old = await ev('老讲座（验收124）', 20);
  const w = await inList(lecture);
  assert.ok(w && w.needs_slides);
  ok('结束 3 天的讲座、没课件：手机工作台活动列表里还在，标「待传课件」(needs_slides)');
  assert.ok(!(await inList(plain)));
  ok('普通活动结束 3 天：照旧不在列表');
  assert.ok(!(await inList(old)));
  ok('讲座结束 20 天：不在列表（只留 14 天）');
  const t = await todo(lecture);
  assert.ok(t && /上传这场的课件/.test(t.title));
  ok('「今天要办的事」出「上传这场的课件」');
  const { rows: d } = await pool.query<{ id: string }>(`INSERT INTO chamber_docs (slug, title, is_public, event_id) VALUES ($1, '课件（验收124）', false, $2) RETURNING id`, [`qa124-${sfx}`, lecture]);
  const t2 = await todo(lecture);
  assert.ok(t2 && /还没公开/.test(t2.title));
  assert.ok((await inList(lecture))?.needs_slides);
  ok('挂了一份没公开的：待办照样出（「课件已传、还没公开」），列表里还在');
  await pool.query(`UPDATE chamber_docs SET is_public = true, pages = '[{"url":"https://x/1.jpg","w":1,"h":1}]'::jsonb WHERE id = $1`, [d[0].id]);
  assert.ok(!(await todo(lecture)));
  assert.ok(!(await inList(lecture)));
  ok('公开了：待办消失、列表里也不再多留');
  await pool.query(`DELETE FROM chamber_docs WHERE id = $1`, [d[0].id]);
  await pool.query(`INSERT INTO lecture_slides_skips (event_id, skipped_by) VALUES ($1, 'qa')`, [lecture]);
  assert.ok(!(await inList(lecture)) && !(await todo(lecture)));
  ok('点过「这场没有课件」：列表、待办都不再出');
}

main()
  .then(() => console.log(`\n全部通过：${passed} 项`))
  .catch((e) => { console.error('\n✗ 失败：', e); process.exitCode = 1; })
  .finally(async () => {
    await pool.query(`DELETE FROM events WHERE id = ANY($1::uuid[])`, [ids]);
    await pool.end();
  });
