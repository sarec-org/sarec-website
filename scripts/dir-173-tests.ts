/**
 * 1.7.3 会员企业名录（指令 113 B，迁移 0060，lib/crm/directory.ts）测试。
 * 覆盖：非会员不能登记（只给"会员可以登记"）/ 没名片不能登记 / 价格字样被拦 / 会员登记 → 待审 → 「等你处理」出现带放行的卡片 →
 *       放行 → 列表、搜索、分类、详情（联系人 = 本人名片 token）→ 看板「会员企业上新」（旧版小程序看不到）→ 改资料回待审、没改不回 →
 *       logo 检测中本人看得到别人看不到、放行时一起放行 → 置顶排序 → 下架 / 不放行（本人看到原因）→ 会籍过期自动不出 → 名片下架不出 → 本人撤下。
 * 用法（本机一次性库，跑过 0001–0060；不连测试库 / 正式库；不调真的微信接口——测试环境没有微信密钥，文本检测返回 skipped）：
 *   DATABASE_URL=postgres://postgres@127.0.0.1:5773/dir173 pnpm dlx tsx scripts/dir-173-tests.ts
 * 测试数据带「验收名录-」前缀，跑完按 ID 删。
 */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { getPool } from '@/lib/db/client';
import * as dir from '@/lib/crm/directory';
import { DIRECTORY_PROVIDERS } from '@/lib/crm/today/providers/directory';
import { REVIEW_KINDS } from '@/lib/crm/today/types';
import { forMiniProgram } from '@/lib/crm/today/mp';
import { buildBoard, withoutDirectory } from '@/lib/crm/board';
import { gateSlot, pendingSlots } from '@/lib/crm/imageGate';
import { todayContext } from '@/lib/crm/today/registry';
import type { Staff } from '@/lib/crm/auth';
import { guardNotProduction } from './_guard';

guardNotProduction();
const pool = getPool();
const sfx = randomBytes(3).toString('hex');
const P = `验收名录-${sfx}`;
const staff = { email: 'qa@example.com', name: '验收名录-工作人员', roles: ['ops'] } as unknown as Staff;
let passed = 0;
const ok = (n: string) => { passed++; console.log(`  ✓ ${n}`); };
const ids: string[] = [];
const rejects = async (p: Promise<unknown>, re: RegExp) => { await assert.rejects(p, (e: Error) => re.test(e.message)); };

async function person(name: string, opts: { member?: boolean; card?: boolean; company?: string } = {}) {
  const { rows } = await pool.query<{ id: string }>(`INSERT INTO contacts (name) VALUES ($1) RETURNING id`, [`${P}-${name}`]);
  const id = rows[0].id;
  ids.push(id);
  if (opts.card !== false) await pool.query(`INSERT INTO member_cards (contact_id, company, title, industry) VALUES ($1, $2, '合伙人', '律师') ON CONFLICT DO NOTHING`, [id, opts.company ?? null]);
  if (opts.member) {
    await pool.query(
      `INSERT INTO applications (application_type, email, contact_id, application_status, payment_status, membership_start_date, membership_end_date, selected_tier_slug)
       VALUES ('membership', $1, $2, 'approved', 'paid', current_date - 30, current_date + 300, 'member')`,
      [`${sfx}-${name}@example.com`, id]
    );
  }
  return id;
}
const st = async (cid: string) => (await pool.query<{ status: string; hidden_reason: string | null }>(`SELECT status, hidden_reason FROM member_directory WHERE contact_id = $1`, [cid])).rows[0];
const good = { company: `${P}律师事务所`, tagline: '专做商业地产交易和租约审阅', category: 'lawyer', areas: ['洛杉矶/橙县', '全美'], licenseNo: 'CA SBN 123456' };

async function main() {
  assert.equal(await dir.directoryReady(), true, '先在本机库跑 0060');

  console.log('谁能登记');
  const visitor = await person('访客');
  const mv = await dir.myDirectory(visitor);
  assert.equal(mv.eligible, false);
  assert.equal(mv.message, '会员可以登记');
  await rejects(dir.saveMyDirectory(visitor, good), /只收会员/);
  ok('非会员：eligible=false、提示"会员可以登记"、保存被拒');
  const noCard = await person('没名片', { member: true, card: false });
  await rejects(dir.saveMyDirectory(noCard, good), /先做一张电子名片/);
  ok('会员没名片：先做名片');

  console.log('内容检查');
  const m1 = await person('会员甲', { member: true, company: '名片上的公司' });
  const m1me = await dir.myDirectory(m1);
  assert.equal(m1me.eligible, true);
  assert.equal(m1me.card?.suggestCategory, 'lawyer');
  for (const bad of ['首次咨询免费', '每小时 $300', '收费合理', '律师费 500 美元起']) {
    await rejects(dir.saveMyDirectory(m1, { ...good, tagline: bad }), /只写公司做什么业务/);
  }
  await rejects(dir.saveMyDirectory(m1, { ...good, category: 'plumber' }), /请选分类/);
  await rejects(dir.saveMyDirectory(m1, { ...good, areas: ['火星'] }), /服务地区/);
  await rejects(dir.saveMyDirectory(m1, { ...good, licenseNo: '执照<script>' }), /执照号/);
  await rejects(dir.saveMyDirectory(m1, { ...good, tagline: '' }), /一句话/);
  ok('价格 / 收费 / 免费 / 金额字样、乱分类、乱地区、执照号格式都被拦');

  // 回归 R173-3：金额只认阿拉伯数字和真金额写法；中文数字跟「元素 / 地产 / 复始」这类公司名不算（参照接龙 lib/org/jielong.ts）
  const MONEY_PASS = ['三元地产律师事务所', '一元复始投资', '九元素设计', '每人一对一咨询', '洛杉矶 3 块地开发', 'Isaac 律师事务所', '24/7 服务', '第 2 块招牌',
    '万元户也能买得起的好房（社区服务）', '十年经验，服务 300 多个家庭', '专做 1031 交换', '千万豪宅设计'];
  const MONEY_BLOCK = ['首次咨询 200 元', '每小时 $300', '50 美元起', 'RMB 100 一次', '30 刀一次', '五十块钱', '三百元一次', '两千美元', '每人 30', '50/小时', '首次咨询免费', '律师费 500 块'];
  for (const t of MONEY_PASS) assert.equal(dir.dirMoneyHit(t), null, `不该拦：${t}`);
  for (const t of MONEY_BLOCK) assert.ok(dir.dirMoneyHit(t), `该拦：${t}`);
  const okName = await dir.saveMyDirectory(m1, { ...good, company: `${P}三元地产律师事务所`, tagline: '每人一对一咨询' });
  assert.match(okName.message, /已提交/);
  await pool.query(`DELETE FROM member_directory WHERE contact_id = $1`, [m1]);
  ok(`金额字样 ${MONEY_PASS.length + MONEY_BLOCK.length} 个例子：三元地产 / 九元素 / 一元复始 / 每人一对一不拦，真金额照拦；「三元地产律师事务所」能登记`);

  console.log('登记 → 等你处理 → 放行');
  const r1 = await dir.saveMyDirectory(m1, good);
  assert.match(r1.message, /已提交/);
  assert.equal((await st(m1)).status, 'pending');
  assert.equal((await dir.listDirectory()).items.some((x) => x.company === good.company), false);
  ok('登记后是待审，列表里还看不到');
  const ctx = todayContext(staff);
  const items = await DIRECTORY_PROVIDERS[0].list(ctx);
  const card = items.find((x) => x.title.includes(good.company));
  assert.ok(card, '等你处理里有这一条');
  assert.ok(REVIEW_KINDS.includes('directory_review'));
  assert.equal(card!.actions[0].type, 'post');
  assert.equal((card!.actions[0] as { label: string }).label, '放行');
  const mp = forMiniProgram({ today: ctx.today, live: [], items, failed: [], yesterday: null });
  assert.ok(mp.items.find((x) => x.id === card!.id)?.actions.some((a) => a.type === 'post' && a.label === '放行'), '小程序工作台也有放行按钮（没被当成收款的去掉）');
  ok('「等你处理」出现「放行 / 不放行 / 打开」，小程序工作台同样能放行');

  // logo：检测中本人看到新图、别人看不到；放行时一起放行
  const logo = `https://abc123.public.blob.vercel-storage.com/test/card/${sfx}-dirlogo.jpg`;
  const lg = await dir.setMyDirectoryLogo(m1, logo);
  assert.equal(lg.checking, true, '测试站没有微信密钥：挂成检测中等放行');
  assert.equal((await dir.myDirectory(m1)).entry?.logoUrl, logo);
  assert.equal((await dir.myDirectory(m1)).entry?.logoChecking, true);
  ok('logo 检测中：本人看到新图');

  const entryId = (await dir.myDirectory(m1)).entry!.id;
  const ap = await dir.staffDirectoryAction(staff, { op: 'approve', id: entryId });
  assert.match(ap.message, /已放行/);
  assert.equal((await st(m1)).status, 'listed');
  assert.equal((await pendingSlots([`dir_logo:${m1}`])).size, 0, 'logo 跟着放行了');
  const list = await dir.listDirectory();
  const li = list.items.find((x) => x.id === entryId)!;
  assert.ok(li, '放行后列表里有');
  assert.equal(li.logoUrl, logo);
  assert.equal(li.categoryLabel, '律师');
  assert.equal(list.categories.find((c) => c.key === 'lawyer')!.n >= 1, true);
  assert.equal((await DIRECTORY_PROVIDERS[0].list(ctx)).some((x) => x.id === card!.id), false, '办完就从等你处理消失');
  ok('放行 → 上架、logo 一起放行、等你处理里消失');

  console.log('列表 / 搜索 / 详情');
  assert.ok((await dir.listDirectory({ q: '商业地产' })).items.some((x) => x.id === entryId), '搜一句话');
  assert.ok((await dir.listDirectory({ q: '律师' })).items.some((x) => x.id === entryId), '搜分类名');
  assert.ok((await dir.listDirectory({ q: '橙县' })).items.some((x) => x.id === entryId), '搜地区');
  assert.equal((await dir.listDirectory({ q: '100%_' })).items.length, 0, '通配符不乱匹配');
  assert.equal((await dir.listDirectory({ category: 'loan' })).items.some((x) => x.id === entryId), false, '分类筛选');
  const d = await dir.directoryDetail(entryId);
  const tok = (await pool.query<{ token: string }>(`SELECT token FROM member_cards WHERE contact_id = $1`, [m1])).rows[0].token;
  assert.equal(d.contact.token, tok, '联系人 = 本人名片');
  assert.equal(d.licenseNote, dir.LICENSE_NOTE);
  assert.ok(!/价格|付款|收费/.test(JSON.stringify(d)) && !/价格|付款|收费/.test(JSON.stringify(list)), '接口里没有价格、付款');
  ok('搜索（公司 / 一句话 / 分类名 / 地区）、分类筛选、详情带名片 token、执照号注明未核验、接口无价格付款');

  console.log('看板');
  const b = await buildBoard();
  const bi = b.ticker.concat(b.days.flatMap((x) => x.items)).find((x) => x.id === `directory_new:${entryId}`);
  assert.ok(bi, '看板有会员企业上新');
  assert.match(bi!.text, /^会员企业上新：/);
  assert.equal(bi!.link, `/pages/directory/detail?id=${entryId}`);
  const old = withoutDirectory(b);
  assert.equal(old.ticker.concat(old.days.flatMap((x) => x.items)).some((x) => x.kind === 'directory_new'), false);
  ok('看板「会员企业上新」，旧版小程序（不带 ?dir=1）看不到');

  console.log('修改');
  const same = await dir.saveMyDirectory(m1, good);
  assert.match(same.message, /没有改动/);
  assert.equal((await st(m1)).status, 'listed');
  await dir.saveMyDirectory(m1, { ...good, tagline: '商业地产交易、租约、1031 交换' });
  assert.equal((await st(m1)).status, 'pending');
  assert.equal((await dir.listDirectory()).items.some((x) => x.id === entryId), false);
  await dir.staffDirectoryAction(staff, { op: 'approve', id: entryId });
  const fl = (await pool.query<{ a: Date; b: Date }>(`SELECT first_listed_at AS a, reviewed_at AS b FROM member_directory WHERE id = $1`, [entryId])).rows[0];
  assert.ok(fl.a < fl.b, '重新放行不改第一次上架时间（看板不重复"上新"）');
  ok('没改不回待审；改了回待审、重新放行；第一次上架时间不变');

  console.log('置顶、排序');
  const m2 = await person('会员乙', { member: true });
  await dir.saveMyDirectory(m2, { ...good, company: `${P}贷款公司`, tagline: '房贷、商业贷款', category: 'loan', licenseNo: '' });
  const id2 = (await dir.myDirectory(m2)).entry!.id;
  await dir.staffDirectoryAction(staff, { op: 'approve', id: id2 });
  await dir.staffDirectoryAction(staff, { op: 'sort', id: id2, sortOrder: -5 });
  let order = (await dir.listDirectory()).items.map((x) => x.id).filter((x) => x === entryId || x === id2);
  assert.deepEqual(order, [id2, entryId]);
  await dir.staffDirectoryAction(staff, { op: 'pin', id: entryId });
  order = (await dir.listDirectory()).items.map((x) => x.id).filter((x) => x === entryId || x === id2);
  assert.deepEqual(order, [entryId, id2]);
  await rejects(dir.staffDirectoryAction(staff, { op: 'sort', id: id2, sortOrder: 1.5 }), /整数/);
  ok('排序小的在前，置顶排最前');

  console.log('下架 / 不放行 / 撤下 / 会籍过期 / 名片下架');
  await dir.staffDirectoryAction(staff, { op: 'hide', id: id2, reason: '公司名和执照不符' });
  assert.deepEqual(await st(m2), { status: 'hidden', hidden_reason: '公司名和执照不符' });
  assert.equal((await dir.myDirectory(m2)).entry?.hiddenReason, '公司名和执照不符');
  await rejects(dir.directoryDetail(id2), /下线/);
  ok('下架：列表、详情都没了，本人看到原因');
  await dir.saveMyDirectory(m2, { ...good, company: `${P}贷款公司`, tagline: '房贷、商业贷款、再融资', category: 'loan' });
  assert.equal((await st(m2)).status, 'pending');
  await dir.staffDirectoryAction(staff, { op: 'reject', id: id2 });
  assert.equal((await st(m2)).hidden_reason, dir.REJECT_REASON);
  ok('下架后本人改了重新提交 → 待审；不放行用默认原因');
  const w = await dir.saveMyDirectory(m1, { op: 'withdraw' });
  assert.match(w.message, /已撤下/);
  assert.equal((await st(m1)).hidden_reason, dir.SELF_HIDE_REASON);
  await dir.staffDirectoryAction(staff, { op: 'approve', id: entryId });
  await pool.query(`UPDATE applications SET membership_end_date = current_date - 1 WHERE contact_id = $1`, [m1]);
  assert.equal((await dir.listDirectory()).items.some((x) => x.id === entryId), false, '会籍过期不出');
  assert.equal((await st(m1)).status, 'listed', '状态不改');
  const sd = await dir.staffDirectory();
  assert.equal(sd.items.find((x) => x.id === entryId)?.invisible, '会籍已过期，暂时不显示');
  await rejects(dir.staffDirectoryAction(staff, { op: 'approve', id: entryId }), /会籍已经过期/);
  assert.match((await dir.myDirectory(m1)).message ?? '', /续费/);
  await pool.query(`UPDATE applications SET membership_end_date = current_date + 300 WHERE contact_id = $1`, [m1]);
  assert.ok((await dir.listDirectory()).items.some((x) => x.id === entryId), '续费后自动回来');
  await pool.query(`UPDATE member_cards SET hidden_at = now() WHERE contact_id = $1`, [m1]);
  assert.equal((await dir.listDirectory()).items.some((x) => x.id === entryId), false, '名片下架不出');
  await pool.query(`UPDATE member_cards SET hidden_at = NULL WHERE contact_id = $1`, [m1]);
  ok('本人撤下；会籍过期自动不出（后台写明原因、不让放行）、续费回来；名片下架不出');

  // 名录 logo 不在「机器拦下的」里重复列（SLOT_KINDS 不含 dir_logo）
  const { SLOT_KINDS } = await import('@/lib/crm/imageGate');
  assert.equal((SLOT_KINDS as string[]).includes('dir_logo'), false);
  const g2 = await gateSlot('dir_logo', m2, `https://abc123.public.blob.vercel-storage.com/test/card/${sfx}-x.jpg`, m2);
  assert.equal(g2.checking, true);
  ok('名录 logo 走 image_checks（dir_logo），不在「机器拦下的」重复出现');

  console.log(`\n全部通过：${passed} 项`);
}

main()
  .catch((e) => { console.error(e); process.exitCode = 1; })
  .finally(async () => {
    await pool.query(`DELETE FROM image_checks WHERE contact_id = ANY($1::uuid[])`, [ids]).catch(() => undefined);
    await pool.query(`DELETE FROM crm_audit_log WHERE target_type = 'member_directory' AND target_id IN (SELECT id::text FROM member_directory WHERE contact_id = ANY($1::uuid[]))`, [ids]).catch(() => undefined);
    await pool.query(`DELETE FROM applications WHERE contact_id = ANY($1::uuid[])`, [ids]).catch(() => undefined);
    await pool.query(`DELETE FROM contacts WHERE id = ANY($1::uuid[])`, [ids]).catch(() => undefined);
    await pool.end();
  });
