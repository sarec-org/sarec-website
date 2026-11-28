/**
 * 1.7.2 报名接龙 —— 截图用测试数据（只连测试库 / 测试站；人名全是「示例」）。
 *   BASE=... DATABASE_URL=<测试库> IDS_FILE=/path/ids.json pnpm dlx tsx scripts/v172-jielong-seed.ts --i-know-this-is-not-production
 * 写出 IDS_FILE（给 v172-jielong-tests.ts --clean-only 按 ID 删）和 IDS_FILE.shots.json（小程序里用哪个 sarec_dev_id 登录、接龙编号）。
 */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { getPool } from '@/lib/db/client';
import { guardNotProduction } from './_guard';

guardNotProduction();
const BASE = (process.env.BASE || 'https://sarec-crm-preview.vercel.app').replace(/\/$/, '');
const IDS_FILE = process.env.IDS_FILE || '/tmp/jl-seed.json';
const pool = getPool();
const uniq = randomBytes(3).toString('hex');
const made = { contacts: [] as string[], orgs: [] as string[], jielongs: [] as string[], events: [] as string[] };
type Who = { id: string; token: string; dev: string };
async function call(method: string, path: string, who: Who | null, b?: unknown) {
  const res = await fetch(`${BASE}/api/v1${path}`, { method, headers: { 'Content-Type': 'application/json', 'X-Sarec-Client': 'mp-1.7.2', ...(who ? { Authorization: `Bearer ${who.token}` } : {}) }, body: b ? JSON.stringify(b) : undefined });
  const j = (await res.json()) as Record<string, any>;
  assert.ok(res.ok, `${path} ${res.status} ${JSON.stringify(j)}`);
  return (j.data ?? j) as Record<string, any>;
}
async function user(tag: string, name?: string): Promise<Who> {
  const dev = `v172shot${uniq}${tag}`;
  const d = await call('POST', '/auth/wechat', null, { code: `dev-${dev}` });
  made.contacts.push(d.contactId);
  if (name) await pool.query(`UPDATE contacts SET name = $2 WHERE id = $1`, [d.contactId, name]);
  return { id: d.contactId, token: d.token, dev };
}
const at = (days: number, hourLA: number) => {
  const d = new Date(Date.now() + days * 86400_000);
  const y = d.getUTCFullYear(), m = d.getUTCMonth(), dd = d.getUTCDate();
  return new Date(Date.UTC(y, m, dd, hourLA + 8)).toISOString(); // 洛杉矶冬令时 UTC-8
};

async function main() {
  const A = await user('A');
  const o = await call('POST', '/org/apply', A, { agree: true, orgName: '示例商会（验收接龙）', personName: '示例甲', phone: '2135550143' });
  made.orgs.push(o.organizer.id);
  const ev = await call('POST', '/org/events', A, { title: '深圳人报到日（示例）', startsAt: at(5, 9), timezone: 'America/Los_Angeles', locationName: '示例会场', address: '洛杉矶', capacity: null, formFields: [] });
  made.events.push(ev.id);
  const j1 = await call('POST', '/jielong', A, {
    title: '企业家联盟方阵报名', eventId: ev.id, options: [{ label: '入场方阵', note: '统一穿白上衣，早上 8:30 到场集合' }, { label: '联欢晚宴', note: '晚上 6:00，地点见海报' }],
    maxParty: 3, allowNote: true, deadlineAt: at(4, 20),
    description: '1. 方阵统一穿白上衣，早上 8:30 在示例会场东门集合，迟到请直接到方阵位置。\n2. 晚宴自愿参加，报名时勾选即可。\n3. 有变动请在小程序里自己改人数或取消，名额让给别人。\n4. 费用和交法见活动海报。'
  });
  const opt = (await call('GET', `/jielong/${j1.code}`, A)).jielong.options.map((x: { key: string }) => x.key);
  const people: [string, string, number, string[], string?, string[]?][] = [
    ['B1', '王示例', 2, opt], ['B2', '示例乙', 3, opt, '第二位是家属', ['示例丙', '示例丁']], ['B3', '张示例', 2, opt], ['B4', 'Ann 示例', 1, opt],
    ['B5', '李示例', 2, [opt[0]]], ['B6', '陈示例', 2, opt], ['B7', 'Ben 示例', 2, opt], ['B8', '周示例', 1, [opt[0]]], ['B9', 'Cindy 示例', 1, [opt[0]]]
  ];
  const who: Record<string, Who> = {};
  for (const [tag, name, party, options, note, comp] of people) {
    who[tag] = await user(tag);
    await call('POST', `/jielong/${j1.code}/join`, who[tag], { name, party, options, note, companions: comp });
  }
  const org = await call('GET', `/jielong/${j1.code}`, A);
  for (const r of org.list.slice(0, 5)) await call('POST', `/jielong/${j1.code}/manage`, A, { action: 'confirm', entryId: r.id });
  await call('POST', `/jielong/${j1.code}/nudge`, who.B7, {});
  // 线上讲座：只报名字、满 5 人开
  const j3 = await call('POST', '/jielong', A, {
    mode: 'names', title: 'AI 在投资领域的应用（示例）', startsAt: at(2, 9), timezone: 'America/Los_Angeles', online: true, locationName: 'Zoom',
    meetingId: '000 000 0000', meetingPwd: '示例码', meetingLink: 'https://zoom.us/j/0000000000', minPeople: 5, deadlineAt: at(2, 8),
    description: '主讲 示例甲。课件链接见说明，开讲后发在群里。'
  });
  for (const [tag, name] of [['B1', '示例甲'], ['B3', '张示例'], ['B4', 'Ann 示例'], ['B5', '李示例'], ['B7', 'Ben 示例'], ['B2', '示例乙']]) await call('POST', `/jielong/${j3.code}/join`, who[tag], { name });
  const V = await user('V', '刘示例'); // 没报名、资料里有称呼的人（看报名页：名字自动带）
  const ids = await pool.query<{ id: string }>(`SELECT id FROM jielongs WHERE code = ANY($1)`, [[j1.code, j3.code]]);
  made.jielongs.push(...ids.rows.map((r) => r.id));
  writeFileSync(IDS_FILE, JSON.stringify(made));
  writeFileSync(`${IDS_FILE}.shots.json`, JSON.stringify({ organizer: A.dev, viewer: V.dev, member: who.B7.dev, j1: j1.code, j3: j3.code, eventId: ev.id }, null, 1));
  console.log(`种好了：${j1.code}（完整）、${j3.code}（线上）；ID 在 ${IDS_FILE}`);
}
main().then(() => pool.end()).catch(async (e) => { console.error(e); writeFileSync(IDS_FILE, JSON.stringify(made)); await pool.end(); process.exit(1); });
