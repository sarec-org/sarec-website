/**
 * 1.7.4 发活动页＋海报（本机一次性库：正式库备份副本＋0062＋39 张入库＋0063；不连测试库 / 正式库；不调微信；不写 Blob）：
 *   DATABASE_URL=postgres://postgres@127.0.0.1:5877/e2e pnpm dlx tsx scripts/poster-174-form-e2e.ts <出图目录>
 * - 海报大字（posterTitle）：发活动带 / 不带、改活动清空、超过 12 字被拒、老包不带不动；出图大标题用它，活动名称印在主题行。
 * - 换海报模板也算「海报过时」（posterStale → 小程序「已保存」弹窗给「重新出海报」）。
 * - 效果图：每张新版式模板按示例字出一张（st / sl），清单里新版式模板带 fxThumb / fxLarge，旧模板不带。
 * 测试数据活动名带「验收174-」前缀，跑完删。
 */
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { getPool } from '@/lib/db/client';
import { createEvent, eventForEdit, updateEvent } from '@/lib/org/service';
import { eventPosterPng } from '@/lib/org/posterRender';
import { publicList, type PosterTemplate } from '@/lib/org/posterTemplates';
import { renderSample } from '@/lib/org/posterSample';
import { guardNotProduction } from './_guard';

guardNotProduction();
const pool = getPool();
const OUT = process.argv[2];

async function main() {
  await mkdir(path.join(OUT, '效果图'), { recursive: true });
  const { rows: m } = await pool.query<{ contact_id: string; organizer_id: string }>(
    `SELECT m.contact_id, m.organizer_id FROM organizer_members m JOIN organizers o ON o.id = m.organizer_id
      WHERE o.name = '中美房地产商会' AND o.status = 'active' AND m.removed_at IS NULL ORDER BY m.role = 'owner' DESC LIMIT 1`
  );
  assert.ok(m[0], '本机库里要有「中美房地产商会」主办方成员');
  const me = m[0].contact_id;
  const orgId = m[0].organizer_id;
  const { rows: fills } = await pool.query<PosterTemplate>(
    `SELECT t.* FROM poster_templates t WHERE t.status = 'active' AND t.fill_layout <> 'legacy' ORDER BY t.category_key, t.sort`
  );
  const d6 = fills.find((t) => t.category_key === 'friday_meeting')!;
  const other = fills.find((t) => t.category_key === 'friday_meeting' && t.id !== d6.id)!;
  const made: string[] = [];
  try {
    // ── 清单：新版式带效果图地址，旧模板不带 ──
    const list = await publicList('https://example.test', '2026-12-01');
    const items = list.categories.flatMap((c) => c.items) as { id: string; fill?: string; fxThumb?: string; fxLarge?: string; thumb: string }[];
    const fx = items.filter((i) => i.fill);
    assert.ok(fx.length >= 39 && fx.every((i) => /\/api\/v1\/poster-img\/[0-9a-f-]+\/\d+-\d+\/st\.jpg$/.test(i.fxThumb!) && /\/sl\.jpg$/.test(i.fxLarge!)), '新版式模板都带 fxThumb / fxLarge');
    assert.ok(items.filter((i) => !i.fill).every((i) => !i.fxThumb && !i.fxLarge), '旧模板不带效果图');
    assert.ok(items.every((i) => /\/t\.jpg$/.test(i.thumb)), 'thumb 不变（老包照旧）');
    console.log(`清单：新版式 ${fx.length} 张带效果图地址，旧模板 ${items.length - fx.length} 张不带`);

    // ── 海报大字 ──
    const base = { startsAt: '2027-01-08T22:00:00Z', endsAt: '2027-01-09T01:00:00Z', locationName: '太平洋棕榈度假酒店 宴会厅', address: 'One Industry Hills Parkway, City of Industry, CA 91744', capacity: null, formFields: [], timezone: 'America/Los_Angeles' };
    const longTitle = '验收174-2027 南加州商业地产展望大会';
    const a = await createEvent(me, { ...base, title: longTitle, theme: '', guest: '陈思远 · 资深商业地产投资人', posterTitle: '新春投资讲座', posterTpl: d6.id }, orgId);
    made.push(a.id);
    let e = (await eventForEdit(me, a.id)).event as Record<string, unknown>;
    assert.equal(e.posterTitle, '新春投资讲座');
    await writeFile(path.join(OUT, '1_海报大字_新春投资讲座.png'), await eventPosterPng(me, a.id, 'https://example.test'));
    await pool.query(`UPDATE org_events SET poster_version = info_version WHERE id = $1`, [a.id]); // 当作已经出过海报

    // 老包改活动（不带 posterTitle）：不动；只改时间 → posterStale
    let r = await updateEvent(me, a.id, { ...base, startsAt: '2027-01-15T23:00:00Z', endsAt: '2027-01-16T02:00:00Z', title: longTitle, posterTpl: d6.id });
    e = (await eventForEdit(me, a.id)).event as Record<string, unknown>;
    assert.equal(e.posterTitle, '新春投资讲座', '老包改活动不清海报大字');
    assert.equal(r.posterStale, true, '改时间 → 海报过时');
    await pool.query(`UPDATE org_events SET poster_version = info_version WHERE id = $1`, [a.id]);
    // 只换模板 → 也算过时
    r = await updateEvent(me, a.id, { ...base, startsAt: '2027-01-15T23:00:00Z', endsAt: '2027-01-16T02:00:00Z', title: longTitle, posterTpl: other.id });
    assert.equal(r.posterStale, true, '换模板 → 海报过时');
    await pool.query(`UPDATE org_events SET poster_version = info_version WHERE id = $1`, [a.id]);
    // 什么都没改 → 不过时
    r = await updateEvent(me, a.id, { ...base, startsAt: '2027-01-15T23:00:00Z', endsAt: '2027-01-16T02:00:00Z', title: longTitle, posterTpl: other.id });
    assert.equal(r.posterStale, false, '没改 → 不过时');
    // 新包清空海报大字 → 回到「超过 12 字用分类名」
    r = await updateEvent(me, a.id, { ...base, title: longTitle, posterTitle: '', theme: '', guest: '', posterTpl: d6.id });
    e = (await eventForEdit(me, a.id)).event as Record<string, unknown>;
    assert.equal(e.posterTitle, null, '清空海报大字');
    assert.equal(r.posterStale, true);
    await writeFile(path.join(OUT, '2_清空海报大字_标题太长用分类名.png'), await eventPosterPng(me, a.id, 'https://example.test'));
    // 超过 12 字被拒；英文算半个（Annual Investment Forum = 11.5）可以
    await assert.rejects(updateEvent(me, a.id, { ...base, title: longTitle, posterTitle: '二零二七年南加州商业地产展望', posterTpl: d6.id }), /海报大字最多 12 个字/);
    await updateEvent(me, a.id, { ...base, title: longTitle, posterTitle: 'Annual Investment Forum', posterTpl: d6.id });
    // 带主题时：主题行印主题（不印活动名称）
    await updateEvent(me, a.id, { ...base, title: longTitle, posterTitle: '新春投资讲座', theme: '2027 南加州商业地产：利率回落后的机会', guest: '陈思远 · 资深商业地产投资人', posterTpl: d6.id });
    await writeFile(path.join(OUT, '3_海报大字＋主题＋嘉宾.png'), await eventPosterPng(me, a.id, 'https://example.test'));
    // 老包发活动（不带 posterTitle）：照旧
    const b = await createEvent(me, { ...base, title: '验收174-老包', posterTpl: d6.id }, orgId);
    made.push(b.id);
    assert.equal(((await eventForEdit(me, b.id)).event as Record<string, unknown>).posterTitle, null);
    console.log('海报大字：发 / 改 / 清空 / 超长拒 / 老包不动 / 换模板算过时 —— 通过');

    // ── 效果图：每张新版式模板出一张 ──
    const thumbs: Buffer[] = [];
    for (const t of fills) {
      const t0 = Date.now();
      const imgs = await renderSample(t);
      const meta = await sharp(imgs.st).metadata();
      assert.equal(meta.width, 360);
      assert.equal(meta.height, 540);
      await writeFile(path.join(OUT, '效果图', `${t.category_key}_${t.code}.jpg`), imgs.sl);
      thumbs.push(imgs.st);
      console.log('效果图', t.category_key, t.code, `${Date.now() - t0}ms`, `st ${imgs.st.length} / sl ${imgs.sl.length} 字节`);
    }
    // 总览（一行 8 张）
    const cols = 8;
    const rows = Math.ceil(thumbs.length / cols);
    await sharp({ create: { width: cols * 370 + 10, height: rows * 550 + 10, channels: 3, background: '#222' } })
      .composite(thumbs.map((input, i) => ({ input, left: 10 + (i % cols) * 370, top: 10 + Math.floor(i / cols) * 550 })))
      .jpeg({ quality: 82 }).toFile(path.join(OUT, '效果图_总览.jpg'));
    console.log('全部通过');
  } finally {
    for (const id of made) {
      await pool.query(`DELETE FROM registrations WHERE org_event_id = $1`, [id]).catch(() => undefined);
      await pool.query(`DELETE FROM org_events WHERE id = $1`, [id]);
    }
    await pool.end();
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
