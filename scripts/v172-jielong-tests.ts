/**
 * 1.7.2 报名接龙 —— 接口自测（只连测试库 / 测试站）。
 *   BASE=https://sarec-crm-preview.vercel.app DATABASE_URL=<测试库> pnpm dlx tsx scripts/v172-jielong-tests.ts --i-know-this-is-not-production
 * 测试身份：dev 微信登录新建（测试站没有 AppSecret）；主办方名「验收接龙-」开头。收尾按 ID 删干净（--keep 不删，给小程序截图用；之后 --clean-only <ids 文件> 删）。
 * 不发任何真消息：测试站 VERCEL_ENV=preview，通知只记录（jielong_notices.status = skipped / not_live）。
 */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { getPool } from '@/lib/db/client';
import { guardNotProduction } from './_guard';

guardNotProduction();
const BASE = (process.env.BASE || 'https://sarec-crm-preview.vercel.app').replace(/\/$/, '');
const pool = getPool();
const MP = { 'X-Sarec-Client': 'mp-1.7.2' };
const uniq = randomBytes(3).toString('hex');
const KEEP = process.argv.includes('--keep');
const IDS_FILE = process.env.IDS_FILE || '';
const made = { contacts: [] as string[], orgs: [] as string[], jielongs: [] as string[], events: [] as string[] };
let passed = 0;
const ok = (n: string) => { passed++; console.log(`  ✓ ${n}`); };
type Who = { id: string; token: string };
type Res = { status: number; j: Record<string, any>; buf?: Buffer };

async function call(method: string, path: string, who?: Who | null, b?: unknown): Promise<Res> {
  const res = await fetch(`${BASE}/api/v1${path}`, {
    method, headers: { ...(b ? { 'Content-Type': 'application/json' } : {}), ...(who ? { Authorization: `Bearer ${who.token}` } : {}), ...MP },
    body: b ? JSON.stringify(b) : undefined
  });
  const type = res.headers.get('content-type') ?? '';
  if (!type.includes('json')) return { status: res.status, j: {}, buf: Buffer.from(await res.arrayBuffer()) };
  return { status: res.status, j: (await res.json().catch(() => ({}))) as Record<string, any> };
}
const data = (r: Res) => (r.j.data ?? r.j) as Record<string, any>;
async function wxUser(): Promise<Who> {
  const r = await call('POST', '/auth/wechat', null, { code: `dev-v172jl${uniq}${made.contacts.length}${randomBytes(3).toString('hex')}` });
  assert.equal(r.status, 200, JSON.stringify(r.j));
  const d = data(r);
  made.contacts.push(d.contactId);
  return { id: d.contactId, token: d.token };
}
const iso = (h: number) => new Date(Date.now() + h * 3600_000).toISOString();

async function clean(ids = made) {
  const q = (sql: string, p: unknown[]) => pool.query(sql, p).catch((e) => console.log('  清理出错（继续）：', e.message));
  await q(`DELETE FROM crm_audit_log WHERE target_type = 'jielong' AND target_id = ANY($1::text[])`, [ids.jielongs]);
  await q(`DELETE FROM ugc_reports WHERE kind = 'jielong' AND reporter_id = ANY($1::uuid[])`, [ids.contacts]);
  await q(`DELETE FROM org_exports WHERE organizer_id = ANY($1::uuid[])`, [ids.orgs]);
  await q(`DELETE FROM jielongs WHERE id = ANY($1::uuid[]) OR organizer_id = ANY($2::uuid[])`, [ids.jielongs, ids.orgs]);
  await q(`DELETE FROM org_events WHERE organizer_id = ANY($1::uuid[])`, [ids.orgs]);
  await q(`DELETE FROM organizers WHERE id = ANY($1::uuid[])`, [ids.orgs]);
  await q(`DELETE FROM contacts WHERE id = ANY($1::uuid[])`, [ids.contacts]);
  const left = await pool.query<{ n: number }>(
    `SELECT (SELECT count(*) FROM contacts WHERE id = ANY($1::uuid[])) + (SELECT count(*) FROM organizers WHERE id = ANY($2::uuid[])) + (SELECT count(*) FROM jielongs WHERE id = ANY($3::uuid[])) AS n`,
    [ids.contacts, ids.orgs, ids.jielongs]);
  console.log(`清理完：剩 ${left.rows[0].n} 行（应为 0）`);
}

async function main() {
  if (process.argv.includes('--clean-only')) { await clean(JSON.parse(readFileSync(IDS_FILE, 'utf8'))); return; }
  console.log(`BASE=${BASE}`);
  const A = await wxUser(); // 主办方负责人
  const B = await wxUser(), C = await wxUser(), D = await wxUser(), E = await wxUser(); // 报名的人 / 路人

  // 1) 不是主办方不能发起
  let r = await call('GET', '/jielong', E);
  assert.equal(r.status >= 400, true); assert.equal(r.j.error?.code, 'not_organizer'); ok('不是主办方：发起页说"先开通办活动"');

  // 开主办方（当场开通）
  r = await call('POST', '/org/apply', A, { agree: true, orgName: `验收接龙-${uniq}`, personName: '验收甲', phone: '2135550142' });
  assert.equal(r.status, 200, JSON.stringify(r.j));
  const orgId = data(r).organizer.id; made.orgs.push(orgId);
  // B 写过资料称呼（名字自动带）；C 没有（空着让填）
  await pool.query(`UPDATE contacts SET name = '张示例' WHERE id = $1`, [B.id]);

  // 2) 钱的字样拦截
  const base = { title: '企业家联盟方阵报名', startsAt: iso(72), timezone: 'America/Los_Angeles', locationName: '示例会场', address: '洛杉矶',
    options: [{ label: '入场方阵', note: '统一穿白上衣，早上 8:30 到场' }, { label: '联欢晚宴', note: '晚上 6:00' }], maxParty: 3, allowNote: true };
  for (const bad of ['报名费 $200 一位', '每人 300 元，请转账给张三', 'Zelle 到 abc@x.com', 'AA制']) {
    r = await call('POST', '/jielong', A, { ...base, description: bad });
    assert.equal(r.status, 400, bad); assert.match(r.j.error.message, /海报/);
  }
  ok('说明里写钱数 / 收款方式：拦下，提示写在海报上');
  r = await call('POST', '/jielong', A, { ...base, options: [{ label: '晚宴 $50' }] });
  assert.equal(r.status, 400); ok('选项里写钱数也拦');

  // 3) 发起完整报名（费用和交法见海报 放行）
  r = await call('POST', '/jielong', A, { ...base, description: '1. 方阵统一穿白上衣。\n2. 费用和交法见活动海报。', capacity: 8, deadlineAt: iso(48) });
  assert.equal(r.status, 200, JSON.stringify(r.j)); assert.equal(data(r).status, 'open');
  const J1 = data(r).code as string;
  made.jielongs.push((await pool.query(`SELECT id FROM jielongs WHERE code = $1`, [J1])).rows[0].id);
  ok(`发起完整报名接龙 ${J1}（"费用和交法见活动海报"放行，测试站检测 skipped 算过 → 直接公开）`);

  // 4) 看：双时区、名字自动带
  r = await call('GET', `/jielong/${J1}`, B);
  let v = data(r);
  assert.equal(v.jielong.times.length, 2); assert.equal(v.jielong.times[0].city, '洛杉矶'); assert.equal(v.jielong.times[1].city, '北京');
  assert.equal(v.prefill.name, '张示例'); assert.equal(v.isOrganizer, false); assert.equal(v.meeting, null);
  assert.equal(data(await call('GET', `/jielong/${J1}`, C)).prefill.name, '');
  ok('报名页：洛杉矶＋北京两个时间；名字带资料称呼，没有就空（不用微信昵称）');
  r = await call('GET', `/jielong/${J1}`, null);
  assert.equal(r.status, 200); assert.equal(data(r).closed, false); ok('没登录也能看（群卡片点进来）');

  // 5) 报名、序号、合计
  const opts = v.jielong.options as { key: string; label: string }[];
  r = await call('POST', `/jielong/${J1}/join`, B, { name: '张示例', party: 2, companions: ['李示例'], options: [opts[0].key, opts[1].key], note: '第二位是家属' });
  assert.equal(r.status, 200, JSON.stringify(r.j)); assert.equal(data(r).no, 1);
  r = await call('POST', `/jielong/${J1}/join`, C, { name: 'Ann 示例', party: 1, options: [opts[0].key] });
  assert.equal(data(r).no, 2);
  r = await call('POST', `/jielong/${J1}/join`, D, { name: '王示例', party: 3, options: [opts[0].key, opts[1].key] });
  assert.equal(data(r).no, 3);
  r = await call('POST', `/jielong/${J1}/join`, E, { name: '赵示例', party: 3, options: [opts[0].key] });
  assert.equal(r.status, 400); assert.match(r.j.error.message, /名额只剩 2 位/); ok('人数上限 8：第四位报 3 人被拦（只剩 2 位）');
  r = await call('POST', `/jielong/${J1}/join`, E, { name: '赵示例', party: 1, options: [] });
  assert.equal(r.status, 400); assert.match(r.j.error.message, /勾一下/); ok('有选项时必须勾一项');
  r = await call('POST', `/jielong/${J1}/join`, E, { name: '赵示例', party: 1, options: [opts[1].key], note: '我转账给你了' });
  assert.equal(r.status, 400); ok('留言里写转账也拦');
  r = await call('POST', `/jielong/${J1}/join`, E, { name: '赵示例', party: 4, options: [opts[1].key] });
  assert.equal(r.status, 400); ok('超过每人可报几位被拦');
  r = await call('POST', `/jielong/${J1}/join`, E, { name: '赵示例', party: 2, options: [opts[1].key] });
  assert.equal(data(r).no, 4);
  v = data(await call('GET', `/jielong/${J1}`, E));
  assert.equal(v.stats.people, 8); assert.deepEqual(v.stats.perOption.map((o: any) => o.n), [6, 7]); assert.equal(v.stats.left, 0);
  assert.equal(v.list[1].name, 'Ann 示例'); assert.equal(v.list[0].companions[0], '李示例'); assert.equal(v.list[0].id, undefined);
  assert.equal(v.share.title, '企业家联盟方阵报名 · 已报 8 人');
  ok('合计：共 8 人（方阵 6、晚宴 7）；卡片标题「企业家联盟方阵报名 · 已报 8 人」；非主办方拿不到行 id');

  // 6) 改 / 取消 → 序号往前补
  r = await call('POST', `/jielong/${J1}/join`, C, { name: 'Ann 示例', party: 1, options: [opts[0].key, opts[1].key] });
  assert.equal(data(r).message, '已改好');
  r = await call('DELETE', `/jielong/${J1}/join`, C);
  assert.equal(r.status, 200);
  v = data(await call('GET', `/jielong/${J1}`, D));
  assert.deepEqual(v.list.map((x: any) => `${x.no}${x.name}`), ['1张示例', '2王示例', '3赵示例']); assert.equal(v.mine.no, 2);
  ok('改了只说"已改好"；取消后后面的序号自动往前补（不留空号）');

  // 7) 主办方确认 ✓ / 提醒主办方核对
  r = await call('POST', `/jielong/${J1}/nudge`, D);
  assert.equal(r.status, 200); assert.match(data(r).message, /已提醒/);
  let org = data(await call('GET', `/jielong/${J1}`, A));
  assert.equal(org.isOrganizer, true); assert.equal(org.canExport, true);
  const rowB = org.list.find((x: any) => x.name === '张示例'); const rowD = org.list.find((x: any) => x.name === '王示例');
  assert.equal(rowD.nudged, true);
  r = await call('POST', `/jielong/${J1}/manage`, A, { action: 'confirm', entryId: rowB.id }); assert.equal(r.status, 200);
  r = await call('POST', `/jielong/${J1}/manage`, A, { action: 'confirm', entryId: rowD.id }); assert.equal(r.status, 200);
  org = data(await call('GET', `/jielong/${J1}`, A));
  assert.equal(org.stats.confirmed, 5); assert.equal(org.list.find((x: any) => x.name === '王示例').nudged, false);
  assert.match(org.groupText, /已确认 5 \/ 7/); assert.match(org.groupText, /✓/);
  const pub = data(await call('GET', `/jielong/${J1}`, E));
  assert.doesNotMatch(pub.groupText, /✓|已确认/);
  r = await call('POST', `/jielong/${J1}/manage`, B, { action: 'confirm', entryId: rowB.id }); assert.equal(r.status, 404);
  ok('提醒主办方核对 → 主办方那行标"请核对"；一点确认 ✓、已确认 5 / 7；复制到群的文字只有主办方的带 ✓；别人点不了确认');
  // 改人数 → 确认清掉
  await call('POST', `/jielong/${J1}/join`, B, { name: '张示例', party: 1, companions: [], options: [opts[0].key] });
  assert.equal(data(await call('GET', `/jielong/${J1}`, B)).mine.confirmed, false); ok('报名的人改了人数，主办方的 ✓ 自动去掉（要重新核对）');

  // 8) 导出（复用主办方导出：只限负责人；文件只能下一次）
  r = await call('POST', `/jielong/${J1}/export`, B, { kind: 'copy' }); assert.equal(r.status, 404);
  r = await call('POST', `/jielong/${J1}/export`, A, { kind: 'copy' }); assert.equal(data(r).rows, 3); assert.match(data(r).text, /【报名接龙】/);
  r = await call('POST', `/jielong/${J1}/export`, A, { kind: 'file' });
  const url = data(r).url as string; assert.match(url, /\/api\/v1\/org\/export\//);
  let dl = await fetch(url.replace(/^https?:\/\/[^/]+/, BASE)); assert.equal(dl.status, 200); const buf = Buffer.from(await dl.arrayBuffer()); assert.equal(buf.subarray(0, 2).toString(), 'PK');
  dl = await fetch(url.replace(/^https?:\/\/[^/]+/, BASE)); assert.equal(dl.status, 404);
  ok('导出：别人不能导；负责人复制 / 表格文件（xlsx），下载地址只能用一次');

  // 9) 挂已有活动：时间地点从活动带过来；同一场不重复开
  r = await call('POST', '/org/events', A, { title: '深圳人报到日示例', startsAt: iso(96), timezone: 'America/Los_Angeles', locationName: '示例酒店', address: 'Irvine', capacity: null, formFields: [] });
  assert.equal(r.status, 200, JSON.stringify(r.j)); const evId = data(r).id; made.events.push(evId);
  r = await call('GET', `/jielong?event=${evId}`, A); assert.equal(data(r).picked.locationName, '示例酒店');
  r = await call('POST', '/jielong', A, { title: '方阵报名', eventId: evId, startsAt: iso(1), locationName: '乱写的', options: [{ label: '方阵' }] });
  assert.equal(r.status, 200, JSON.stringify(r.j)); const J2 = data(r).code;
  made.jielongs.push((await pool.query(`SELECT id FROM jielongs WHERE code = $1`, [J2])).rows[0].id);
  v = data(await call('GET', `/jielong/${J2}`, B)); assert.equal(v.jielong.place, '示例酒店'); assert.equal(v.jielong.eventTitle, '深圳人报到日示例');
  assert.equal(data(await call('GET', `/jielong?event=${evId}`, A)).picked.jielong, J2);
  r = await call('GET', `/jielong?event=${evId}`, B); assert.equal(r.status >= 400, true);
  const mine = data(await call('GET', '/jielong/mine', A)).jielongs; assert.ok(mine.some((x: any) => x.code === J2 && x.eventId === evId));
  ok('挂已有活动：时间地点从活动带（乱写的被覆盖）；「我办的活动」里能找到；别人拿不到发起页');

  // 10) 线上讲座：只报名字、满 2 人开、会议号只给报了名的人
  r = await call('POST', '/jielong', A, { mode: 'names', title: 'AI 在投资领域的应用', startsAt: iso(30), timezone: 'America/Los_Angeles', online: true, locationName: 'Zoom',
    meetingId: '000 000 0000', meetingPwd: 'demo99', meetingLink: 'https://zoom.us/j/0000000000', minPeople: 2, options: [{ label: '不该存' }], maxParty: 5 });
  assert.equal(r.status, 200, JSON.stringify(r.j)); const J3 = data(r).code;
  made.jielongs.push((await pool.query(`SELECT id FROM jielongs WHERE code = $1`, [J3])).rows[0].id);
  v = data(await call('GET', `/jielong/${J3}`, B));
  assert.equal(v.jielong.mode, 'names'); assert.equal(v.jielong.options.length, 0); assert.equal(v.jielong.maxParty, 1);
  assert.equal(v.meeting, null); assert.equal(v.meetingLocked, true); assert.doesNotMatch(JSON.stringify(v), /demo99|0000000000/);
  await call('POST', `/jielong/${J3}/subscribe`, B, { accepted: ['reminder'] });
  r = await call('POST', `/jielong/${J3}/join`, B, { name: '示例甲', party: 4 }); assert.equal(r.status, 200); assert.equal(data(r).minJustReached, false);
  v = data(await call('GET', `/jielong/${J3}`, B));
  assert.equal(v.meeting.pwd, 'demo99'); assert.equal(v.mine.party, 1); assert.doesNotMatch(v.groupText, /demo99|000 000/);
  r = await call('POST', `/jielong/${J3}/join`, D, { name: '张示例' }); assert.equal(data(r).minJustReached, true);
  v = data(await call('GET', `/jielong/${J3}`, E)); assert.equal(v.stats.minReached, true); assert.equal(v.meeting, null);
  const nt = await pool.query<{ kind: string; status: string; error: string }>(`SELECT n.kind, n.status, n.error FROM jielong_notices n JOIN jielongs j ON j.id = n.jielong_id WHERE j.code = $1`, [J3]);
  assert.equal(nt.rows.filter((x) => x.kind === 'min_reached').length, 2); assert.ok(nt.rows.every((x) => x.status === 'skipped' && x.error === 'not_live'));
  ok('线上 + 只报名字：会议号 / 密码只给报了名的人（名单、复制文字、没报名的都不带）；到 2 人自动通知已报名的 2 位（测试站只记录不发）');

  // 11) 定时：前一天 / 开始前 15 分钟（直接跑函数，时间往后拨）
  const { runReminders } = await import('@/lib/org/jielong');
  const start = new Date((await pool.query<{ s: Date }>(`SELECT starts_at AS s FROM jielongs WHERE code = $1`, [J3])).rows[0].s);
  await runReminders(new Date(start.getTime() - 24 * 3600_000));
  await runReminders(new Date(start.getTime() - 15 * 60_000));
  const nt2 = await pool.query<{ kind: string }>(`SELECT n.kind FROM jielong_notices n JOIN jielongs j ON j.id = n.jielong_id WHERE j.code = $1`, [J3]);
  assert.equal(nt2.rows.filter((x) => x.kind === 'day_before').length, 2); assert.equal(nt2.rows.filter((x) => x.kind === 'start_15').length, 2);
  await runReminders(new Date(start.getTime() - 15 * 60_000));
  assert.equal((await pool.query(`SELECT 1 FROM jielong_notices n JOIN jielongs j ON j.id = n.jielong_id WHERE j.code = $1`, [J3])).rowCount, nt2.rowCount);
  ok('定时：前一天、开始前 15 分钟各给报名的人记一条；再跑不重复');
  // 截止前 6 小时 / 截止了不够人 → 给主办方
  const j1dl = new Date((await pool.query<{ d: Date }>(`SELECT deadline_at AS d FROM jielongs WHERE code = $1`, [J1])).rows[0].d);
  await runReminders(new Date(j1dl.getTime() - 5 * 3600_000));
  assert.ok((await pool.query(`SELECT 1 FROM jielong_notices n JOIN jielongs j ON j.id = n.jielong_id WHERE j.code = $1 AND n.kind = 'deadline_6h' AND n.contact_id = $2`, [J1, A.id])).rowCount);
  ok('截止前 6 小时给主办方记一条');

  // 12) 满 N 人不够 → 主办方一键取消并通知大家
  r = await call('POST', '/jielong', A, { title: '周末读书会', startsAt: iso(50), locationName: '示例书店', minPeople: 5, deadlineAt: iso(40) });
  const J4 = data(r).code; made.jielongs.push((await pool.query(`SELECT id FROM jielongs WHERE code = $1`, [J4])).rows[0].id);
  await call('POST', `/jielong/${J4}/join`, B, { name: '张示例' });
  const j4dl = new Date((await pool.query<{ d: Date }>(`SELECT deadline_at AS d FROM jielongs WHERE code = $1`, [J4])).rows[0].d);
  await runReminders(new Date(j4dl.getTime() + 60_000));
  assert.ok((await pool.query(`SELECT 1 FROM jielong_notices n JOIN jielongs j ON j.id = n.jielong_id WHERE j.code = $1 AND n.kind = 'short'`, [J4])).rowCount);
  r = await call('POST', `/jielong/${J4}/manage`, A, { action: 'cancel_all' }); assert.equal(r.status, 200); assert.match(data(r).message, /已取消/);
  assert.ok((await pool.query(`SELECT 1 FROM jielong_notices n JOIN jielongs j ON j.id = n.jielong_id WHERE j.code = $1 AND n.kind = 'cancelled' AND n.contact_id = $2`, [J4, B.id])).rowCount);
  r = await call('POST', `/jielong/${J4}/join`, C, { name: 'x' }); assert.equal(r.status >= 400, true);
  assert.equal(data(await call('GET', `/jielong/${J4}`, B)).jielong.cancelled, true);
  ok('截止不够人只提醒主办方；主办方「取消并通知大家」→ 报名的人记一条"取消了"，不能再报');

  // 13) 举报 → 后台摘要；下架 → 看不到
  r = await call('POST', '/reports', E, { kind: 'jielong', targetId: J1, reason: '广告推销' }); assert.equal(r.status, 200);
  const { staffAction, boardRows } = await import('@/lib/org/jielong');
  assert.ok((await boardRows()).some((x) => x.code === J1)); ok('举报能交（kind = jielong）；看板「××接龙 已报 N 人」里有这条');
  const j1id = made.jielongs[0];
  await staffAction({ name: '验收接龙', email: 'qa@test', roles: ['ops'] } as never, j1id, { op: 'takedown', reason: '验收下架' });
  v = data(await call('GET', `/jielong/${J1}`, B)); assert.equal(v.closed, true); assert.match(v.reason, /下架/);
  assert.ok(!(await boardRows()).some((x) => x.code === J1));
  await staffAction({ name: '验收接龙', email: 'qa@test', roles: ['ops'] } as never, j1id, { op: 'restore' });
  assert.equal(data(await call('GET', `/jielong/${J1}`, B)).closed, false);
  ok('后台下架 → 报名页显示"已下架"、看板撤掉；恢复后照常');

  // 14) 缺参数 / 乱填
  assert.equal((await call('GET', '/jielong/xx', B)).status, 404);
  assert.equal((await call('GET', '/jielong/ZZZZZZZZZZ', B)).status, 404);
  ok('编号乱填 / 不存在：友好的"找不到"');

  console.log(`\n全部通过：${passed} 项`);
  if (KEEP) {
    const f = IDS_FILE || '/tmp/jl-ids.json';
    writeFileSync(f, JSON.stringify(made));
    console.log(`--keep：没删，ID 存在 ${f}；codes: ${J1} ${J2} ${J3} ${J4}；主办方 token 写在 ${f}.tokens`);
    writeFileSync(`${f}.tokens`, JSON.stringify({ A, B, D, E, J1, J2, J3, J4 }));
  }
}

main().then(async () => { if (!KEEP) await clean(); await pool.end(); }).catch(async (e) => {
  console.error('✗ 失败：', e instanceof Error ? e.stack : e);
  await clean().catch(() => {}); await pool.end(); process.exit(1);
});
