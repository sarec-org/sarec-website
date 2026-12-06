/**
 * 1.7.5 指令 144 ④ 主办方活动的嘉宾栏（迁移 0068）。
 * 用法（本机一次性库：正式库备份副本、脱敏、跑过 0066 / 0068）：
 *   DATABASE_URL=postgres://postgres@127.0.0.1:5875/<库> pnpm dlx tsx scripts/org-guests-144-tests.ts <出图目录>
 * 不连测试库 / 正式库；不调微信；不写图片存储（照片用本机临时网页服务给的假头像，照片记录直接写库）。
 * 测试数据活动名带「验收144-」前缀，跑完删。
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import sharp from 'sharp';
import { getPool } from '@/lib/db/client';
import { createEvent, eventForEdit, posterData, templates, updateEvent } from '@/lib/org/service';
import { eventPosterPng } from '@/lib/org/posterRender';
import { guardNotProduction } from './_guard';

guardNotProduction();
const pool = getPool();
const OUT = process.argv[2] || '.';
let passed = 0;
const ok = (n: string) => { passed++; console.log(`  ✓ ${n}`); };

// 假头像（程序画的剪影，不用真人照片）
const face = (bg: string, coat: string) => sharp(Buffer.from(
  `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="700"><rect width="600" height="700" fill="${bg}"/>
   <circle cx="300" cy="250" r="120" fill="#E9C9A8"/><path d="M80 700c0-150 100-260 220-260s220 110 220 260z" fill="${coat}"/></svg>`
)).jpeg().toBuffer();

async function main() {
  await mkdir(OUT, { recursive: true });
  const imgs: Record<string, Buffer> = { a: await face('#8AA4C8', '#1D2B45'), b: await face('#C8B48A', '#3A2A1D'), c: await face('#9CC8A4', '#21402A') };
  const srv = http.createServer((req, res) => {
    const k = /\/org-guest\/[0-9a-f-]+\.jpg\?k=(\w)/.exec(req.url || '')?.[1] ?? 'a';
    res.writeHead(200, { 'Content-Type': 'image/jpeg' }); res.end(imgs[k] ?? imgs.a);
  });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
  const port = (srv.address() as { port: number }).port;

  const { rows: m } = await pool.query<{ contact_id: string; organizer_id: string }>(
    `SELECT m.contact_id, m.organizer_id FROM organizer_members m JOIN organizers o ON o.id = m.organizer_id
      WHERE o.status = 'active' AND m.removed_at IS NULL ORDER BY m.role = 'owner' DESC LIMIT 1`
  );
  assert.ok(m[0], '本机库里要有一个开通的主办方成员');
  const me = m[0].contact_id;
  const orgId = m[0].organizer_id;
  const made: string[] = [];
  const photos: string[] = [];
  const { rows: pc0 } = await pool.query<{ c: string | null }>(`SELECT public_contact AS c FROM organizers WHERE id = $1`, [orgId]);
  await pool.query(`UPDATE organizers SET public_contact = '电话 949-555-0100' WHERE id = $1`, [orgId]); // 海报「联系」行（跑完改回去）
  const photo = async (k: string, org = orgId, who = me) => {
    const id = randomUUID();
    await pool.query(`INSERT INTO org_guest_photos (id, contact_id, organizer_id, url) VALUES ($1, $2, $3, $4)`, [id, who, org, `http://127.0.0.1:${port}/test/org-guest/${id}.jpg?k=${k}`]);
    photos.push(id);
    return id;
  };
  try {
    assert.equal((await templates(me)).guestsOn, true); ok('templates 给 guestsOn = true（0068 跑过）');
    const base = { startsAt: '2027-01-08T22:00:00Z', endsAt: '2027-01-09T01:00:00Z', locationName: 'SAREC 会议室', address: '18605 Gale Ave #220, City of Industry, CA 91748', capacity: null, formFields: [], timezone: 'America/Los_Angeles' };

    // ── 老包（不带 guests）照常发 ──
    const old = await createEvent(me, { ...base, title: '验收144-老包不带嘉宾' }, orgId);
    made.push(old.id);
    assert.deepEqual((await eventForEdit(me, old.id)).event.guests, []); ok('老包不带 guests：照常发，嘉宾为空');
    assert.equal((await posterData(me, old.id, 'https://x')).posterUrl, null); ok('没嘉宾、没模板：posterUrl 还是 null（小程序照旧画老海报）');

    // ── 新包带嘉宾 ──
    const pa = await photo('a');
    const pb = await photo('b');
    const g3 = [
      { name: '陈思远', tag: '主讲', topic: '利率回落后的机会：2027 南加州商业地产', photo: pa },
      { name: 'Linda Zhou', tag: '嘉宾', topic: '青年公寓｜AI 时代单身人士的美好家园', photo: pb },
      { name: '王主持', tag: '主持', topic: '', photo: '' }
    ];
    const a = await createEvent(me, { ...base, title: '验收144-高利率、AI 与资产市场', theme: '美国房地产下一轮重构与平台机会', guests: g3 }, orgId);
    made.push(a.id);
    let e = (await eventForEdit(me, a.id, 'https://x')).event as { guests: { name: string; tag: string; topic: string; photo: string | null; photoUrl: string | null }[] };
    assert.deepEqual(e.guests.map((g) => [g.name, g.tag, g.topic]), [['陈思远', '主讲', '利率回落后的机会：2027 南加州商业地产'], ['Linda Zhou', '嘉宾', '青年公寓｜AI 时代单身人士的美好家园'], ['王主持', '主持', '']]);
    assert.equal(e.guests[0].photo, pa); assert.equal(e.guests[2].photo, null); ok('发活动带 3 位嘉宾：顺序、标签、题目、照片编号都存对');
    const pd = await posterData(me, a.id, 'https://x');
    assert.match(String(pd.posterUrl), /\/api\/v1\/org\/events\/[0-9a-f-]+\/poster\.png\?v=\d+-g$/); ok('有嘉宾：posterData 给服务器成品海报地址（嘉宾版式）');
    await writeFile(path.join(OUT, '嘉宾海报_3位.png'), await eventPosterPng(me, a.id, 'https://x')); ok('出嘉宾海报（3 位）');
    await pool.query(`UPDATE org_events SET poster_version = info_version WHERE id = $1`, [a.id]);

    // 老包改活动（不带 guests）：嘉宾不动、海报不算过时
    let r = await updateEvent(me, a.id, { ...base, title: '验收144-高利率、AI 与资产市场', capacity: 80 });
    assert.equal(r.posterStale, false);
    assert.equal(((await eventForEdit(me, a.id)).event.guests as unknown[]).length, 3); ok('老包改活动不带 guests：嘉宾不动，海报不算过时');

    // 原样交回（照片编号原样）：不算改
    const back = e.guests.map((g) => ({ name: g.name, tag: g.tag, topic: g.topic, photo: g.photo }));
    r = await updateEvent(me, a.id, { ...base, title: '验收144-高利率、AI 与资产市场', capacity: 80, guests: back });
    assert.equal(r.posterStale, false); ok('原样交回嘉宾：不算改，海报不算过时');
    // 用读回来的地址当 photo 也认
    r = await updateEvent(me, a.id, { ...base, title: '验收144-高利率、AI 与资产市场', capacity: 80, guests: e.guests.map((g) => ({ ...g, photo: g.photoUrl })) });
    assert.equal(r.posterStale, false); ok('photo 用读回来的 /files/ 地址也认得');

    // 调顺序 → 改了、旧海报过时
    r = await updateEvent(me, a.id, { ...base, title: '验收144-高利率、AI 与资产市场', capacity: 80, guests: [back[1], back[0], back[2]] });
    assert.equal(r.posterStale, true); assert.match(String(r.message), /嘉宾/);
    e = (await eventForEdit(me, a.id)).event as typeof e;
    assert.deepEqual(e.guests.map((g) => g.name), ['Linda Zhou', '陈思远', '王主持']); ok('调顺序：按新顺序存，提示旧海报过时（写了「嘉宾」）');

    // 6 位（上 3 下 3）出图
    const pc = await photo('c');
    const g6 = [...back, { name: '李四', tag: '嘉宾', topic: '跨境资金合规', photo: pc }, { name: '赵五', tag: '嘉宾', topic: '商业地产估值', photo: '' }, { name: '钱六', tag: '嘉宾', topic: '物业管理：降本的三个办法', photo: pa }];
    await updateEvent(me, a.id, { ...base, title: '验收144-高利率、AI 与资产市场', capacity: 80, guests: g6 });
    await writeFile(path.join(OUT, '嘉宾海报_6位.png'), await eventPosterPng(me, a.id, 'https://x')); ok('6 位嘉宾出图');

    // ── 拦 ──
    const bad = async (guests: unknown, re: RegExp, name: string) => {
      await assert.rejects(updateEvent(me, a.id, { ...base, title: '验收144-高利率、AI 与资产市场', guests }), (x: Error) => re.test(x.message)); ok(name);
    };
    await bad([...g6, { name: '第七位', tag: '嘉宾' }], /最多 6 位/, '第 7 位拦下');
    await bad([{ name: '张三', tag: '嘉宾', topic: '入场费 $200' }], /题目里有「\$200」/, '题目写钱拦下');
    await bad([{ name: 'Zelle 张', tag: '嘉宾' }], /姓名里有「Zelle」/, '姓名写收款方式拦下');
    await bad([{ name: '', tag: '嘉宾' }], /第 1 位嘉宾还没写姓名/, '没写姓名拦下');
    await bad([{ name: '张三', tag: '老师' }], /只能是 嘉宾 \/ 主讲 \/ 主持/, '标签不在三种里拦下');
    await bad([{ name: '张三', topic: 'x'.repeat(41) }], /最多 40 个字/, '题目超过 40 字拦下');
    const other = await photo('a', randomUUID(), randomUUID());
    await bad([{ name: '张三', photo: other }], /照片找不到了/, '别家主办方的照片不认');
    await pool.query(`INSERT INTO image_checks (url, target, contact_id, status) SELECT url, 'org_guest:' || id, contact_id, 'risky' FROM org_guest_photos WHERE id = $1`, [pc]);
    await bad([{ name: '张三', photo: pc }], /没通过微信的图片检测/, '检测没通过的照片发布时拦下');
    assert.equal((await eventForEdit(me, a.id)).event.guests.find((g: { name: string }) => g.name === '李四')?.photoState, 'risky'); ok('读回来标出照片没通过检测（photoState = risky）');

    // 清空
    r = await updateEvent(me, a.id, { ...base, title: '验收144-高利率、AI 与资产市场', guests: [] });
    assert.deepEqual((await eventForEdit(me, a.id)).event.guests, []);
    assert.equal((await posterData(me, a.id, 'https://x')).posterUrl, null); ok('空数组 = 清空嘉宾；海报回到原来的（没模板 = 老海报）');
  } finally {
    srv.close();
    await pool.query(`UPDATE organizers SET public_contact = $2 WHERE id = $1`, [orgId, pc0[0]?.c ?? null]);
    if (made.length) {
      await pool.query(`DELETE FROM event_guests WHERE event_kind = 'org_event' AND event_id = ANY($1::uuid[])`, [made]);
      await pool.query(`DELETE FROM org_events WHERE id = ANY($1::uuid[])`, [made]);
    }
    if (photos.length) {
      await pool.query(`DELETE FROM image_checks WHERE target = ANY($1::text[])`, [photos.map((p) => 'org_guest:' + p)]);
      await pool.query(`DELETE FROM org_guest_photos WHERE id = ANY($1::uuid[])`, [photos]);
    }
  }
  console.log(`\n全部通过：${passed} 条`);
  await pool.end();
}
main().catch(async (e) => { console.error(e); await pool.end().catch(() => {}); process.exit(1); });
