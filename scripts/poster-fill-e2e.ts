/**
 * 海报新版式（0062）端到端（本机一次性库，跑过 0001–0062 ＋ 周五例会入库 SQL；不连测试库 / 正式库；不调微信）：
 *   DATABASE_URL=postgres://postgres@127.0.0.1:5874/e2e TPL_IMG_BASE=http://127.0.0.1:5875 pnpm dlx tsx scripts/poster-fill-e2e.ts <出图目录>
 * - 模板图地址临时改到本机（TPL_IMG_BASE 下 <编号>_l.jpg），跑完改回。
 * - 发活动（带 / 不带主题嘉宾）→ 出图 → 改活动（老包不带 theme 字段不动；新包清空）→ 再办一场读回 → 小程序清单有「周五例会」且 15 张、D6 D4 在最前、带 fill。
 * - legacy 模板出图走老路（renderPoster），新版式模板走 renderFillPoster。
 * 测试数据活动名带「验收新版式-」前缀，跑完删。
 */
import assert from 'node:assert/strict';
import { writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { getPool } from '@/lib/db/client';
import { createEvent, eventForEdit, updateEvent } from '@/lib/org/service';
import { eventPosterPng } from '@/lib/org/posterRender';
import { publicList } from '@/lib/org/posterTemplates';
import { guardNotProduction } from './_guard';

guardNotProduction();
const pool = getPool();
const OUT = process.argv[2];
const BASE = process.env.TPL_IMG_BASE!;

async function main() {
  await mkdir(OUT, { recursive: true });
  const { rows: m } = await pool.query<{ contact_id: string; organizer_id: string }>(
    `SELECT m.contact_id, m.organizer_id FROM organizer_members m JOIN organizers o ON o.id = m.organizer_id
      WHERE o.name = '中美房地产商会' AND o.status = 'active' AND m.removed_at IS NULL ORDER BY m.role = 'owner' DESC LIMIT 1`
  );
  assert.ok(m[0], '本机库里要有「中美房地产商会」主办方成员');
  const me = m[0].contact_id;
  const orgId = m[0].organizer_id;
  const { rows: tpls } = await pool.query<{ id: string; code: string; image_url: string; thumb_url: string }>(
    `SELECT id, code, image_url, thumb_url FROM poster_templates WHERE category_key = 'friday_meeting' ORDER BY sort`
  );
  assert.equal(tpls.length, 15);
  const saved = tpls.map((t) => ({ id: t.id, image_url: t.image_url, thumb_url: t.thumb_url }));
  for (const t of tpls) await pool.query(`UPDATE poster_templates SET image_url = $2 WHERE id = $1`, [t.id, `${BASE}/${t.code}_l.jpg`]);
  const made: string[] = [];
  try {
    // 小程序清单
    const list = await publicList('https://example.test', '2026-12-01');
    const fm = list.categories.find((c) => c.key === 'friday_meeting');
    assert.ok(fm, '清单里要有周五例会');
    assert.equal(fm!.items.length, 15);
    assert.deepEqual(fm!.items.slice(0, 2).map((i) => i.name), ['周五例会·圆桌热议', '周五例会·举杯交流']);
    assert.ok(fm!.items.every((i) => (i as { fill?: string }).fill), '新版式模板带 fill');
    assert.ok(!list.categories.some((c) => c.items.some((i) => /周五分享会|周五下午茶|会员交流会·(城市落日|红金欢聚)/.test(i.name))), '旧 6 张周五会已下架');
    console.log('清单：周五例会 15 张，前两张', fm!.items.slice(0, 2).map((i) => i.name).join('、'), '；旧 6 张不在清单');

    const base = { startsAt: '2026-12-04T22:00:00Z', endsAt: '2026-12-05T01:00:00Z', locationName: '商会会所', address: '500 S Hacienda Blvd, City of Industry, CA 91745', capacity: null, formFields: [], timezone: 'America/Los_Angeles' };
    // 1 新包：带主题＋嘉宾，选 D6
    const a = await createEvent(me, { ...base, title: '验收新版式-周五例会', theme: '2027 南加州商业地产：利率回落后的机会', guest: '陈思远 · 资深商业地产投资人', posterTpl: tpls[0].id }, orgId);
    made.push(a.id);
    let e = (await eventForEdit(me, a.id)).event;
    assert.equal(e.theme, '2027 南加州商业地产：利率回落后的机会');
    assert.equal(e.guest, '陈思远 · 资深商业地产投资人');
    await writeFile(path.join(OUT, 'e2e_D6_带主题嘉宾.png'), await eventPosterPng(me, a.id, 'https://example.test'));
    // 2 老包改活动（不带 theme / guest 字段）：主题嘉宾不动
    await updateEvent(me, a.id, { ...base, title: '验收新版式-周五例会', posterTpl: tpls[1].id });
    e = (await eventForEdit(me, a.id)).event;
    assert.equal(e.theme, '2027 南加州商业地产：利率回落后的机会', '老包改活动不清主题');
    await writeFile(path.join(OUT, 'e2e_D4_老包改活动后.png'), await eventPosterPng(me, a.id, 'https://example.test'));
    // 3 新包清空嘉宾
    await updateEvent(me, a.id, { ...base, title: '验收新版式-周五例会', theme: '2027 南加州商业地产：利率回落后的机会', guest: '', posterTpl: tpls[9].id });
    e = (await eventForEdit(me, a.id)).event;
    assert.equal(e.guest, null, '新包清空嘉宾');
    await writeFile(path.join(OUT, 'e2e_A1_清空嘉宾.png'), await eventPosterPng(me, a.id, 'https://example.test'));
    // 4 老包发活动（没有主题嘉宾字段），选 C2
    const b = await createEvent(me, { ...base, title: '验收新版式-老包', posterTpl: tpls[13].id }, orgId);
    made.push(b.id);
    e = (await eventForEdit(me, b.id)).event;
    assert.equal(e.theme, null);
    await writeFile(path.join(OUT, 'e2e_C2_老包没主题.png'), await eventPosterPng(me, b.id, 'https://example.test'));
    // 5 legacy 模板照样出图（走老路）：e3-bbq-01（三处空条）
    const { rows: lg } = await pool.query<{ id: string }>(`SELECT id FROM poster_templates WHERE code = 'e3-bbq-01'`);
    await pool.query(`UPDATE org_events SET poster_tpl = $2 WHERE id = $1`, [b.id, lg[0].id]);
    const png = await eventPosterPng(me, b.id, 'https://example.test').catch((err) => err as Error);
    console.log('legacy e3-bbq-01：', png instanceof Error ? `取图失败（本机没有这张图，预期）：${png.message}` : `出图 ${png.length} 字节`);
    console.log('全部通过');
  } finally {
    for (const id of made) {
      await pool.query(`DELETE FROM registrations WHERE org_event_id = $1`, [id]).catch(() => undefined);
      await pool.query(`DELETE FROM org_events WHERE id = $1`, [id]);
    }
    for (const t of saved) await pool.query(`UPDATE poster_templates SET image_url = $2, thumb_url = $3 WHERE id = $1`, [t.id, t.image_url, t.thumb_url]);
    await pool.end();
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
