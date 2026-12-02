/**
 * 1.7.4 课件重设计（指令 124 样图 ①②④、指令 131）服务器部分：
 *   活动详情的 isLecture / slides 状态、「课件 ›」列表接口、没报名也能勾「课件上传后通知我」、手机上传分步进度记录。
 * 用法（本机一次性库，跑过 0001–0062）：DATABASE_URL=postgres://postgres@127.0.0.1:5874/s174 pnpm dlx tsx scripts/slides-174-tests.ts
 */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { getPool } from '@/lib/db/client';
import { eventSlidesState, listLectures } from '@/lib/docs/lectures';
import { saveSlidesSubscription } from '@/lib/docs/slidesNotify';
import { clearSlidesJob, getSlidesJob, setSlidesJob } from '@/lib/docs/slides';
import { guardNotProduction } from './_guard';

guardNotProduction();
const pool = getPool();
const sfx = randomBytes(3).toString('hex');
const evIds: string[] = [];
const contactIds: string[] = [];
let passed = 0;
const ok = (n: string) => { passed++; console.log(`  ✓ ${n}`); };
const PAGES = `'[{"url":"https://x/1.jpg","w":1,"h":1},{"url":"https://x/2.jpg","w":1,"h":1}]'::jsonb`;

async function ev(title: string, startDaysAgo: number, extra: { listed?: boolean; status?: string } = {}) {
  const { rows } = await pool.query<{ id: string; slug: string }>(
    `INSERT INTO events (slug, title, starts_at, ends_at, is_listed, event_status)
     VALUES ($1, $2, now() - make_interval(days => $3), now() - make_interval(days => $3) + interval '2 hours', $4, $5) RETURNING id, slug`,
    [`qa174-${sfx}-${evIds.length}`, title, startDaysAgo, extra.listed ?? true, extra.status ?? 'scheduled']
  );
  evIds.push(rows[0].id);
  return rows[0];
}
async function contact(name: string) {
  const { rows } = await pool.query<{ id: string }>(`INSERT INTO contacts (name, wechat_openid) VALUES ($1, $2) RETURNING id`, [name, `qa174-${sfx}-${contactIds.length}`]);
  contactIds.push(rows[0].id);
  return rows[0].id;
}
async function doc(eventId: string, isPublic: boolean, pages = true) {
  const { rows } = await pool.query<{ id: string; slug: string }>(
    `INSERT INTO chamber_docs (slug, title, is_public, event_id, pages, pdf_bytes) VALUES ($1, '课件｜验收174', $2, $3, ${pages ? PAGES : `'[]'::jsonb`}, 6400000) RETURNING id, slug`,
    [`qa174-${sfx}-d${Math.random().toString(36).slice(2, 7)}`, isPublic, eventId]
  );
  return rows[0];
}

async function main() {
  const me = await contact('验收174 用户');
  const ops = await contact('验收174 运营');
  const chk = await contact('验收174 签到');
  await pool.query(`INSERT INTO staff_roles (email, name, roles, mp_contact_id) VALUES ($1, '验收174 运营', '{ops}', $2), ($3, '验收174 签到', '{checkin}', $4)`,
    [`qa174-ops-${sfx}@example.invalid`, ops, `qa174-chk-${sfx}@example.invalid`, chk]);

  // ① 还没传
  const lec = await ev('公开讲座：美国房地产变局（验收174）', 3);
  let st = await eventSlidesState(lec.slug, me);
  assert.equal(st.isLecture, true);
  assert.equal(st.slides?.status, 'pending');
  assert.deepEqual(st.slides?.docs, []);
  assert.equal(st.slides?.notifyOn, false);
  assert.equal(st.slides?.canUpload, false);
  assert.ok(!('eventId' in (st.slides ?? {})));
  ok('讲座、没传：isLecture、status=pending（整理中），普通用户 canUpload=false、不给活动 id');
  st = await eventSlidesState(lec.slug, null);
  assert.equal(st.slides?.status, 'pending');
  ok('没登录也给「课件」块');
  st = await eventSlidesState(lec.slug, chk);
  assert.equal(st.slides?.canUpload, false);
  ok('只有签到权限的工作人员：看不到「上传课件」');
  st = await eventSlidesState(lec.slug, ops);
  assert.equal(st.slides?.canUpload, true);
  assert.equal((st.slides as { eventId?: string }).eventId, lec.id);
  ok('运营：canUpload=true，给活动 id（手机上传用）');

  // 普通活动
  const plain = await ev('周五掼蛋（验收174）', 3);
  st = await eventSlidesState(plain.slug, me);
  assert.equal(st.isLecture, false);
  assert.equal(st.slides, null);
  ok('普通活动：isLecture=false、没有「课件」块');
  st = await eventSlidesState(plain.slug, ops);
  assert.equal(st.isLecture, false);
  assert.equal(st.slides?.canUpload, true);
  assert.equal((st.slides as { notLecture?: boolean }).notLecture, true);
  assert.equal((await eventSlidesState(plain.slug, chk)).slides, null);
  ok('认不出是讲座的活动：运营看到细细一行「上传课件」（notLecture），签到权限的看不到');
  const prepEv = await ev('周五例会（验收174）', 4);
  await pool.query(`INSERT INTO event_prep (event_id, template_key) VALUES ($1, 'lecture')`, [prepEv.id]).catch(() => undefined);
  const { rows: pr } = await pool.query(`SELECT 1 FROM event_prep WHERE event_id = $1`, [prepEv.id]);
  if (pr.length) {
    assert.equal((await eventSlidesState(prepEv.slug, me)).isLecture, true);
    ok('标题没关键词、筹备清单选了讲座模板：也算讲座');
  }

  // 挂了没公开的
  const hidden = await doc(lec.id, false);
  st = await eventSlidesState(lec.slug, me);
  assert.equal(st.slides?.status, 'pending');
  st = await eventSlidesState(lec.slug, ops);
  assert.equal((st.slides as { staffDocs?: { id: string; isPublic: boolean }[] }).staffDocs?.find((d) => d.id === hidden.id)?.isPublic, false);
  ok('挂了一份没公开的：用户看还是「整理中」，运营能看到那份（没公开）');

  // ② 已传
  const pub = await doc(lec.id, true);
  st = await eventSlidesState(lec.slug, me);
  assert.equal(st.slides?.status, 'ready');
  assert.equal(st.slides?.docs.length, 1);
  assert.equal(st.slides?.docs[0].slug, pub.slug);
  assert.equal(st.slides?.docs[0].pageCount, 2);
  assert.equal(st.slides?.docs[0].pdfBytes, 6400000);
  ok('公开了：status=ready，只给公开的那份（页数、大小）');
  st = await eventSlidesState(plain.slug, me);
  const pubPlain = await doc(plain.id, true);
  st = await eventSlidesState(plain.slug, me);
  assert.equal(st.isLecture, true);
  assert.equal(st.slides?.status, 'ready');
  ok('标题不像讲座、但挂了公开课件：也出「课件」块');
  await pool.query(`DELETE FROM chamber_docs WHERE id = $1`, [pubPlain.id]);

  // 本场无课件
  const skip = await ev('讲座：没有课件的一场（验收174）', 5);
  await pool.query(`INSERT INTO lecture_slides_skips (event_id, skipped_by) VALUES ($1, 'qa')`, [skip.id]);
  assert.equal((await eventSlidesState(skip.slug, me)).slides?.status, 'none');
  ok('点过「这场没有课件」：status=none（本场无课件）');

  // ④ 列表
  const future = await ev('讲座：还没开始（验收174）', -3);
  const unlisted = await ev('讲座：不公开的活动（验收174）', 2, { listed: false });
  const cancelled = await ev('讲座：取消了（验收174）', 2, { status: 'cancelled' });
  const all: { eventSlug: string; status: string; date: string; docs: unknown[]; notifyOn: boolean }[] = [];
  let before: string | null = null;
  for (let i = 0; i < 50; i++) {
    const r = await listLectures(me, { before, limit: 2 });
    all.push(...r.lectures);
    if (!r.nextBefore) break;
    before = r.nextBefore;
  }
  const mine = all.filter((x) => x.eventSlug.startsWith(`qa174-${sfx}`));
  assert.deepEqual(mine.map((x) => x.eventSlug), [lec.slug, prepEv.slug, skip.slug].filter((s) => s !== prepEv.slug || pr.length));
  ok('列表：已开始的讲座，新的在前；没开始的、不公开的、取消的、普通活动都不列；按 2 场一页翻得完');
  assert.ok(![future.slug, unlisted.slug, cancelled.slug, plain.slug].some((s) => all.some((x) => x.eventSlug === s)));
  assert.equal(mine.find((x) => x.eventSlug === lec.slug)?.status, 'ready');
  assert.equal(mine.find((x) => x.eventSlug === skip.slug)?.status, 'none');
  ok('列表里每场带状态：有课件 ready、本场无课件 none');

  // 「好了通知我」：没报名也能勾
  await pool.query(`INSERT INTO crm_settings (key, value, updated_by) VALUES ('wx_tmpl_slides', '"qa174TemplateIdAbcdefghij12345"', 'qa') ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`);
  const pend = await ev('讲座：整理中（验收174）', 1);
  const r1 = await saveSlidesSubscription(me, pend.slug, ['qa174TemplateIdAbcdefghij12345']);
  assert.equal(r1.saved, true);
  assert.equal((await eventSlidesState(pend.slug, me)).slides?.notifyOn, true);
  const l2 = await listLectures(me, { limit: 50 });
  assert.equal(l2.lectures.find((x) => x.eventSlug === pend.slug)?.notifyOn, true);
  assert.equal((await listLectures(null, { limit: 50 })).lectures.find((x) => x.eventSlug === pend.slug)?.notifyOn, false);
  ok('没报名的人勾「好了通知我」：存下了，活动页和列表都显示已勾（没登录的看是没勾）');
  await pool.query(`INSERT INTO registrations (event_id, contact_id, status) VALUES ($1, $2, 'cancelled')`, [pend.id, ops]).catch(() => undefined);
  const { rows: rc } = await pool.query(`SELECT 1 FROM registrations WHERE event_id = $1 AND contact_id = $2`, [pend.id, ops]);
  if (rc.length) {
    assert.equal((await saveSlidesSubscription(ops, pend.slug, ['slides'])).saved, false);
    ok('取消了报名的人：不存');
  }
  assert.equal((await saveSlidesSubscription(me, cancelled.slug, ['slides'])).saved, false);
  ok('取消了的活动：不存');

  // 删撤回了的
  const { removeHiddenSlide } = await import('@/lib/docs/slides');
  await assert.rejects(removeHiddenSlide(lec.id, pub.id), /先点「撤回」/);
  await assert.rejects(removeHiddenSlide(plain.id, hidden.id), /找不到/);
  await removeHiddenSlide(lec.id, hidden.id);
  assert.equal((await pool.query(`SELECT 1 FROM chamber_docs WHERE id = $1`, [hidden.id])).rowCount, 0);
  ok('删课件：只删这场里撤回了的；公开着的不让删；别场的找不到');

  // 分步进度
  const up = randomBytes(10).toString('hex');
  await setSlidesJob(up, lec.id, { stage: 'pages', done: 6, total: 29 });
  const j = await getSlidesJob(up, lec.id);
  assert.equal(j?.stage, 'pages');
  assert.equal(j?.done, 6);
  assert.equal(await getSlidesJob(up, plain.id), null);
  await clearSlidesJob(up);
  assert.equal(await getSlidesJob(up, lec.id), null);
  assert.equal(await getSlidesJob('../x', lec.id), null);
  ok('分步进度：记下阶段和页数，别场看不到，做完删掉，乱填编号返回 null');
  void hidden;
}

main()
  .then(() => console.log(`\n全部通过：${passed} 项`))
  .catch((e) => { console.error('\n✗ 失败：', e); process.exitCode = 1; })
  .finally(async () => {
    await pool.query(`DELETE FROM crm_settings WHERE key = 'wx_tmpl_slides' AND updated_by = 'qa'`);
    await pool.query(`DELETE FROM chamber_docs WHERE event_id = ANY($1::uuid[])`, [evIds]);
    await pool.query(`DELETE FROM events WHERE id = ANY($1::uuid[])`, [evIds]);
    await pool.query(`DELETE FROM staff_roles WHERE mp_contact_id = ANY($1::uuid[])`, [contactIds]);
    await pool.query(`DELETE FROM contacts WHERE id = ANY($1::uuid[])`, [contactIds]);
    await pool.end();
  });
