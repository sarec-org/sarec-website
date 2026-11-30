/**
 * 指令 114：电子名片「先发后管」测试（lib/crm/cardModeration.ts、cards.ts updateMyCard、cardReview、今天页、举报）。
 * 假微信：文本检测 通过 / 不通过 / 拿不准 / 微信报错（抛错）/ 没有微信身份；图片检测用 imageGate 的替身。
 * 用法（本机一次性库，跑过 0001–0059；不连测试库 / 正式库；不调真的微信接口）：
 *   DATABASE_URL=postgres://postgres@127.0.0.1:5791/pm114 pnpm dlx tsx scripts/card-postmod-tests.ts
 * 测试数据带「验收114-」前缀，跑完按 ID 删。
 */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { getPool } from '@/lib/db/client';
import * as gate from '@/lib/crm/imageGate';
import { handleMediaCheckResult } from '@/lib/crm/mediaCheck';
import { __setCardCheckerForTest, cardPendingSql, worstSec } from '@/lib/crm/cardModeration';
import { markCardContentChanged, publicCard, updateMyCard } from '@/lib/crm/cards';
import { listCardsForReview, reviewCard } from '@/lib/crm/cardReview';
import { report } from '@/lib/crm/ugc';
import { contentAction, contentBoard } from '@/lib/crm/contentAdmin';
import { C_PROVIDERS } from '@/lib/crm/today/providers/c';
import { V150_PROVIDERS } from '@/lib/crm/today/providers/v150';
import type { TodayContext } from '@/lib/crm/today/types';
import type { SecResult } from '@/lib/crm/contentSec';
import type { Staff } from '@/lib/crm/auth';
import { guardNotProduction } from './_guard';

guardNotProduction();
const pool = getPool();
const sfx = randomBytes(3).toString('hex');
const P = `验收114-${sfx}`;
const staff = { email: 'qa@example.com', name: '验收114-工作人员', roles: ['ops'] } as unknown as Staff;
let passed = 0;
const ok = (n: string) => { passed++; console.log(`  ✓ ${n}`); };
const ids: string[] = [];

// 假微信文本检测：mode 决定结果；没有 openid 时和真的一样返回 skipped
let mode: SecResult | 'throw' = 'pass';
let calls = 0;
__setCardCheckerForTest(async (_t, openid) => {
  calls++;
  if (!openid) return 'skipped';
  if (mode === 'throw') throw new Error('wx 500');
  return mode;
});

async function contact(name: string, openid: string | null) {
  const { rows } = await pool.query<{ id: string }>(`INSERT INTO contacts (name, wechat_openid) VALUES ($1, $2) RETURNING id`, [`${P}-${name}`, openid]);
  ids.push(rows[0].id);
  return rows[0].id;
}
const card = async (cid: string) =>
  (await pool.query<{ token: string; sec_check: string | null; pending: boolean; reviewed_by: string | null; hidden_at: Date | null; company: string | null }>(
    `SELECT m.token, m.sec_check, (${cardPendingSql('m')}) AS pending, m.reviewed_by, m.hidden_at, m.company FROM member_cards m WHERE contact_id = $1`, [cid]
  )).rows[0];
const ctx = { now: new Date(), today: new Date().toISOString().slice(0, 10) } as unknown as TodayContext;
const reviewItems = async () => (await C_PROVIDERS.find((p) => p.kind === 'media_review')!.list(ctx)).filter((i) => i.id.startsWith('media_review:card'));
const itemFor = async (cid: string) => (await reviewItems()).find((i) => i.id === `media_review:card:${cid}`);

async function main() {
  assert.equal(worstSec(['pass', 'skipped', 'review']), 'review');
  assert.equal(worstSec([]), 'pass');
  ok('worstSec 取最不放心的结果');

  console.log('1 微信检测通过 → 立刻生效，不进「等你处理」');
  const a = await contact('甲', `oT${sfx}a`);
  mode = 'pass';
  await updateMyCard(a, { company: `${P}公司甲`, title: '经理', intro: '做商业地产' });
  let c = await card(a);
  assert.equal(c.sec_check, 'pass');
  assert.equal(c.pending, false);
  assert.equal((await publicCard(c.token)).company, `${P}公司甲`);
  assert.equal(await itemFor(a), undefined);
  assert.equal((await listCardsForReview('pending', P)).cards.length, 0);
  ok('pass：别人马上看到新文字；名片审核待审 0；今天页没有这张');

  console.log('2 微信拿不准（review）→ 照常显示，进工作台，带「没问题 / 下架 / 重新检测」');
  mode = 'review';
  await updateMyCard(a, { intro: '做商业地产，拿不准的话' });
  c = await card(a);
  assert.equal(c.sec_check, 'review');
  assert.equal(c.pending, true);
  assert.match((await publicCard(c.token)).intro ?? '', /拿不准/);
  const it = await itemFor(a);
  assert.ok(it, '今天页有这张名片');
  assert.match(it!.suggestion, /建议人工看一眼/);
  assert.deepEqual(it!.actions.map((x) => x.label), ['没问题', '下架', '重新检测待审的名片', '看一眼']);
  ok('review：照常显示 + 今天页一张一条、按钮齐');

  console.log('3 微信判不通过（risky）→ 不让存，原文字不变');
  mode = 'risky';
  await assert.rejects(updateMyCard(a, { intro: '违规内容' }), /未通过内容安全检查/);
  assert.match((await publicCard(c.token)).intro ?? '', /拿不准/);
  ok('risky：拒绝保存');

  console.log('4 「没问题」后再改：通过的不再进；又拿不准的再进');
  await reviewCard(staff, a, 'approve');
  assert.equal((await card(a)).pending, false);
  mode = 'pass';
  await updateMyCard(a, { title: '总经理' });
  assert.equal((await card(a)).pending, false);
  mode = 'review';
  await updateMyCard(a, { title: '董事' });
  assert.equal((await card(a)).pending, true);
  await reviewCard(staff, a, 'approve');
  ok('审过再改：pass 不进、review 再进');

  console.log('5 微信报错 / 没有微信身份 → 照常显示，进工作台');
  const b = await contact('乙', `oT${sfx}b`);
  mode = 'throw';
  await updateMyCard(b, { company: `${P}公司乙` });
  let cb = await card(b);
  assert.equal(cb.sec_check, 'error');
  assert.equal(cb.pending, true);
  assert.equal((await publicCard(cb.token)).company, `${P}公司乙`);
  const d = await contact('丁', null);
  mode = 'pass';
  await updateMyCard(d, { company: `${P}公司丁` });
  const cd = await card(d);
  assert.equal(cd.sec_check, 'skipped');
  assert.equal(cd.pending, true);
  assert.match((await itemFor(d))!.suggestion, /没拿到本人的微信身份/);
  ok('error / skipped：照常显示 + 进工作台（原因写清）');

  console.log('6 合并过的档案：微信身份在旧档案上，也能检测');
  const m1 = await contact('合并主', null);
  const m0 = await contact('合并旧', `oT${sfx}m0`);
  await pool.query(`UPDATE contacts SET merged_into = $1 WHERE id = $2`, [m1, m0]);
  mode = 'pass';
  await updateMyCard(m1, { company: `${P}公司合并` });
  assert.equal((await card(m1)).sec_check, 'pass');
  ok('顺着 merged_into 找到微信身份 → pass，不进工作台');

  console.log('7 只改英文 / 地址（主文字没变）：上次没检测上又没人看的，不被这次 pass 盖掉');
  await updateMyCard(d, { nameEn: 'Ding', address: '123 Main St' });
  assert.equal((await card(d)).sec_check, 'skipped');
  assert.equal((await card(d)).pending, true);
  ok('保留"拿不准"');

  console.log('8 换头像 / logo / 微信码：不再把名片刷成待审');
  await markCardContentChanged(a);
  assert.equal((await card(a)).pending, false);
  ok('markCardContentChanged 不动待审');

  console.log('9 「重新检测待审的名片」：过的放行，没测上的留着，卡住的新图重交微信');
  // 乙（error）这次能测、通过；丁（没有微信身份）还是测不上
  let traceN = 0;
  gate.__setForTest(async () => `trace114-${sfx}-${++traceN}`, () => true);
  const { rows: img } = await pool.query<{ id: string }>(
    `INSERT INTO image_checks (url, target, contact_id, status, trace_id, note) VALUES ($1, $2, $3, 'pending', NULL, '微信图片检测没提交上') RETURNING id`,
    [`https://abc123.public.blob.vercel-storage.com/test/${sfx}-av.jpg`, `avatar:${b}`, b]
  );
  mode = 'pass';
  const r9 = await reviewCard(staff, '', 'recheck_pending') as { message: string; counts: Record<string, number> };
  cb = await card(b);
  assert.equal(cb.pending, false);
  assert.equal(cb.sec_check, 'pass');
  assert.match(cb.reviewed_by ?? '', /机器复检/);
  assert.equal((await card(d)).pending, true);
  assert.ok(r9.counts.passed >= 1 && r9.counts.notChecked >= 1, JSON.stringify(r9.counts));
  assert.match(r9.message, /通过，已放行/);
  assert.match(r9.message, /重新交给微信检测/);
  const { rows: im } = await pool.query<{ trace_id: string | null }>(`SELECT trace_id FROM image_checks WHERE id = $1`, [img[0].id]);
  assert.ok(im[0].trace_id?.startsWith('trace114-'));
  await handleMediaCheckResult(im[0].trace_id!, 'pass');
  const { rows: av } = await pool.query<{ avatar_url: string | null }>(`SELECT avatar_url FROM contacts WHERE id = $1`, [b]);
  assert.match(av[0].avatar_url ?? '', /-av\.jpg$/);
  const { rows: au } = await pool.query(`SELECT 1 FROM crm_audit_log WHERE action = 'card_recheck_pending' AND (actor LIKE '%验收114%' OR actor = 'qa@example.com')`);
  assert.ok(au.length >= 1);
  ok(`重新检测：${r9.message}`);

  console.log('10 重新检测时微信报错 / 判不通过：留在工作台、不重复记');
  const e = await contact('戊', `oT${sfx}e`);
  mode = 'review';
  await updateMyCard(e, { company: `${P}公司戊` });
  mode = 'throw';
  const r10 = await reviewCard(staff, e, 'recheck') as { result: string; message: string };
  assert.equal(r10.result, 'error');
  assert.equal((await card(e)).pending, true);
  mode = 'risky';
  await reviewCard(staff, e, 'recheck');
  assert.equal((await card(e)).sec_check, 'risky');
  assert.match((await itemFor(e))!.suggestion, /建议下架/);
  const before = (await pool.query(`SELECT count(*)::int AS n FROM ugc_actions WHERE target_id = $1 AND action = 'machine_recheck'`, [e])).rows[0].n;
  await reviewCard(staff, e, 'recheck');
  const after = (await pool.query(`SELECT count(*)::int AS n FROM ugc_actions WHERE target_id = $1 AND action = 'machine_recheck'`, [e])).rows[0].n;
  assert.equal(after, before);
  ok('报错 / 不通过都留着；同样结果不重复记');

  console.log('11 本人打开小程序时自动复检');
  mode = 'pass';
  await gate.retryPendingSoon(e);
  assert.equal((await card(e)).pending, false);
  ok('retryPendingSoon 顺手复检名片 → 放行');

  console.log('12 工作人员随时下架已上线名片（检测通过的也能），能恢复');
  await reviewCard(staff, a, 'hide', '信息不实');
  await assert.rejects(publicCard((await card(a)).token), /已下架/);
  assert.ok((await listCardsForReview('hidden', P)).cards.some((x) => x.contact_id === a));
  await reviewCard(staff, a, 'restore');
  assert.equal((await publicCard((await card(a)).token)).company, `${P}公司甲`);
  const neverEdited = await contact('没改过', null);
  await pool.query(`INSERT INTO member_cards (contact_id) VALUES ($1)`, [neverEdited]);
  assert.ok((await listCardsForReview('all', null)).cards.some((x) => x.contact_id === neverEdited));
  ok('下架 / 恢复；「全部名片」里没改过的名片也列出来');

  console.log('13 名片页举报（kind = profile、target = token）→ 等你处理有「下架名片」，处理后举报关掉，别人的举报不受影响');
  const rep = await contact('举报人', `oT${sfx}r`);
  await report(rep, { kind: 'profile', targetId: (await card(a)).token, reason: '广告推销' });
  await report(rep, { kind: 'card', targetId: (await card(b)).token, reason: '冒充他人' });
  const repItems = await V150_PROVIDERS.find((p) => p.kind === 'ugc_report')!.list(ctx);
  const ri = repItems.find((x) => x.id === `ugc_report:profile:${a}`);
  assert.ok(ri, '举报进了等你处理');
  const takeCard = ri!.actions.find((x) => x.label === '下架名片');
  assert.ok(takeCard && takeCard.type === 'post');
  await contentAction(staff, (takeCard as { body: Record<string, string> }).body);
  assert.ok((await card(a)).hidden_at);
  const { rows: open } = await pool.query<{ kind: string; target_id: string }>(`SELECT kind, target_id FROM ugc_reports WHERE reporter_id = $1 AND status = 'open'`, [rep]);
  assert.deepEqual(open.map((o) => o.kind), ['card'], '只剩乙那条名片举报');
  assert.ok(!(await contentBoard('reported')).items.some((x) => x.id === a));
  ok('举报 → 下架名片 → 举报关闭；乙的举报还开着');

  console.log('14 计数口径：工作台 / 结果页 / 汇总都只数拿不准的');
  const { rows: cnt } = await pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM member_cards m JOIN contacts c ON c.id = m.contact_id WHERE c.name LIKE $1 AND ${cardPendingSql('m')}`, [`${P}%`]);
  const pendingNow = (await Promise.all(ids.map(card))).filter((x) => x?.pending).length;
  assert.equal(cnt[0].n, pendingNow);
  ok(`待审 ${pendingNow} 张（只剩没检测上的丁${pendingNow > 1 ? '等' : ''}）`);

  console.log(`\n全部通过：${passed} 项；假微信文本检测被调了 ${calls} 次`);
}

main()
  .catch((e) => { console.error('✗ 失败：', e); process.exitCode = 1; })
  .finally(async () => {
    await pool.query(`DELETE FROM ugc_reports WHERE reporter_id = ANY($1::uuid[])`, [ids]).catch(() => undefined);
    await pool.query(`DELETE FROM ugc_actions WHERE target_id = ANY($1::text[]) OR target_id LIKE ANY($2::text[])`, [ids, ids.map((i) => `%:${i}`)]).catch(() => undefined);
    await pool.query(`DELETE FROM image_checks WHERE contact_id = ANY($1::uuid[])`, [ids]).catch(() => undefined);
    await pool.query(`DELETE FROM crm_audit_log WHERE target_id = ANY($1::text[]) OR (action LIKE 'card_%' AND (actor LIKE '%验收114%' OR actor = 'qa@example.com'))`, [ids]).catch(() => undefined);
    await pool.query(`DELETE FROM member_cards WHERE contact_id = ANY($1::uuid[])`, [ids]).catch(() => undefined);
    await pool.query(`UPDATE contacts SET merged_into = NULL WHERE id = ANY($1::uuid[])`, [ids]).catch(() => undefined);
    await pool.query(`DELETE FROM contacts WHERE id = ANY($1::uuid[])`, [ids]).catch((e) => console.error('清理 contacts 失败', e.message));
    await pool.end();
  });
