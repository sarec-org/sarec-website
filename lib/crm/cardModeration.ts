/**
 * 指令 114（11/29，东哥：「别人改自己的名片，为什么需要我同意呢」）：电子名片「先发后管」。
 * ------------------------------------------------------------------
 * - 名片文字保存时过微信文本检测（msgSecCheck）：risky 不让存（原来就这样）；其余照常保存、马上生效。
 * - 以前：只要改过、工作人员没点「审核通过」就算"待审"（不管检测结果）。现在：只有机器拿不准的才进工作台——
 *   sec_check = review（微信建议人工看一眼）/ skipped（没拿到本人微信身份、测试站没密钥）/ error（接口出错）/ risky（复检说不通过）。
 *   检测 pass 的不进「等你处理」。
 * - 头像 / logo / 名片项目照片 / 本人微信码：各自走图片检测（imageGate，pass 自动生效、拿不准进「机器拦下的」），
 *   换图不再把整张名片刷成待审（markCardContentChanged 不再动 content_updated_at）。
 * - 「重新检测待审的名片」（工作人员按钮 / 接口）：把现在待审的名片文字重跑 msgSecCheck，过的直接放行（记 reviewed_by = 机器复检）；
 *   名片上卡住没检测上的新图重新交给微信图片检测（异步，结果推回来自动生效）。
 *   注意：微信文本检测要求本人近两小时打开过小程序，否则报错 → 那张还留在工作台；本人下次打开小程序时服务器会自动再测一次。
 * - 不改表结构（不用跑迁移）：只用 0010 已有的 sec_check / reviewed_at / content_updated_at。
 */
import { getPool } from '@/lib/db/client';
import { msgSecCheck, type SecResult } from './contentSec';
import { resubmitPendingImages, wechatOpenidOf } from './imageGate';
import { audit } from './staff';
import type { Staff } from './auth';

/** 进工作台的检测结果（pass 不进；老数据 sec_check 为空 = 只换过图、没改过文字，也不进） */
export const CARD_REVIEW_SEC = ['review', 'skipped', 'error', 'risky'] as const;

/** "名片待审"的 SQL 条件（所有数待审名片的地方共用这一处）。a = member_cards 的别名，空串 = 不带别名 */
export function cardPendingSql(a = 'm'): string {
  const p = a ? `${a}.` : '';
  return `${p}hidden_at IS NULL AND ${p}content_updated_at IS NOT NULL AND (${p}reviewed_at IS NULL OR ${p}reviewed_at < ${p}content_updated_at) AND ${p}sec_check IN ('review', 'skipped', 'error', 'risky')`;
}

/** 名片上换图要检测的那几格（imageGate 的 target 前缀） */
export const CARD_IMAGE_KINDS = ['avatar', 'logo', 'card_photo', 'card_wxqr'];

/** 人话：为什么这张名片要工作人员看一眼 */
export const CARD_SEC_REASON: Record<string, string> = {
  review: '微信文本检测建议人工看一眼',
  skipped: '没拿到本人的微信身份（或测试站没有微信密钥），微信没检测上',
  error: '微信检测没出结果（接口出错，或本人近两小时没打开小程序）',
  risky: '重新检测时微信判为不通过，建议下架'
};

// ── 文本检测（单元测试可以换成替身，不调真的微信） ─────────────────────
type Checker = (text: string, openid: string | null) => Promise<SecResult>;
const realChecker: Checker = (text, openid) => msgSecCheck(text, openid, 1);
let checker: Checker = realChecker;
export function __setCardCheckerForTest(c: Checker | null) {
  checker = c ?? realChecker;
}
export async function cardSecCheck(text: string, openid: string | null): Promise<SecResult> {
  try {
    return await checker(text, openid);
  } catch {
    return 'error';
  }
}

const RANK: Record<SecResult, number> = { pass: 0, skipped: 1, error: 2, review: 3, risky: 4 };
/** 几次检测里最"不放心"的那个（全没测 = pass） */
export function worstSec(list: (SecResult | string | null | undefined)[]): SecResult {
  let out: SecResult = 'pass';
  for (const r of list) if (r && r in RANK && RANK[r as SecResult] > RANK[out]) out = r as SecResult;
  return out;
}

/** 名片上对外显示的全部文字（复检用；新列用 to_jsonb 读，迁移没跑也不报错） */
async function cardText(contactId: string): Promise<string | null> {
  const { rows } = await getPool().query<{ t: string | null }>(
    `SELECT concat_ws(E'\\n', NULLIF(c.name, ''), m.company, m.title, m.intro, m.wechat_id,
              to_jsonb(m)->>'name_en', to_jsonb(m)->>'company_en', to_jsonb(m)->>'title_en', to_jsonb(m)->>'industry', to_jsonb(m)->>'website', to_jsonb(m)->>'address') AS t
       FROM member_cards m JOIN contacts c ON c.id = m.contact_id WHERE m.contact_id = $1`,
    [contactId]
  );
  return rows[0] ? rows[0].t ?? '' : null;
}

export type RecheckOne = { contactId: string; result: SecResult | 'not_pending' | 'changed' };

/**
 * 重新检测一张待审名片的文字。pass → 放行（reviewed_at = now()，不再进工作台）；其他 → 更新 sec_check，留在工作台。
 * 检测期间本人又改了名片（content_updated_at 变了）就不动，交给那次保存自己的检测结果。
 */
export async function recheckCard(contactId: string, by: string): Promise<RecheckOne> {
  const pool = getPool();
  // 修改时间按文本取（JS 的 Date 只到毫秒，库里到微秒，拿 Date 比会永远对不上）
  const { rows } = await pool.query<{ cu: string; sec: string | null; pending: boolean }>(
    `SELECT m.content_updated_at::text AS cu, m.sec_check AS sec, (${cardPendingSql('m')}) AS pending FROM member_cards m WHERE m.contact_id = $1`,
    [contactId]
  );
  if (!rows[0]?.pending) return { contactId, result: 'not_pending' };
  const text = await cardText(contactId);
  const r = await cardSecCheck(text ?? '', await wechatOpenidOf(contactId));
  // 结果没变（还是没检测上 / 还是建议看一眼）就不重复写、不重复记
  if (r !== 'pass' && r === rows[0].sec) return { contactId, result: r };
  const { rowCount } =
    r === 'pass'
      ? await pool.query(`UPDATE member_cards SET sec_check = 'pass', reviewed_at = now(), reviewed_by = $3 WHERE contact_id = $1 AND content_updated_at = $2::timestamptz`, [contactId, rows[0].cu, by])
      : await pool.query(`UPDATE member_cards SET sec_check = $3 WHERE contact_id = $1 AND content_updated_at = $2::timestamptz`, [contactId, rows[0].cu, r]);
  if (!rowCount) return { contactId, result: 'changed' };
  await pool.query(`INSERT INTO ugc_actions (kind, target_id, action, actor, note) VALUES ('card', $1, 'machine_recheck', 'machine', $2)`, [contactId, `${r}（${by}）`]);
  return { contactId, result: r };
}

/**
 * 「重新检测待审的名片」：所有待审名片的文字重跑检测（过的放行），名片上卡住的新图重新交给微信图片检测。
 * 只走服务器逻辑；每次记一条审计。最多一次 100 张。
 */
export async function recheckPendingCards(s: Staff | string) {
  const pool = getPool();
  const by = `机器复检（${typeof s === 'string' ? s : s.name || s.email}点的）`;
  const { rows } = await pool.query<{ contact_id: string }>(
    `SELECT m.contact_id FROM member_cards m WHERE ${cardPendingSql('m')} ORDER BY m.content_updated_at LIMIT 100`
  );
  const out: RecheckOne[] = [];
  for (const r of rows) out.push(await recheckCard(r.contact_id, by));
  const passed = out.filter((x) => x.result === 'pass').length;
  const left = out.filter((x) => x.result !== 'pass' && x.result !== 'not_pending' && x.result !== 'changed');
  const img = await resubmitPendingImages(CARD_IMAGE_KINDS);
  const counts = {
    checked: out.length,
    passed,
    review: left.filter((x) => x.result === 'review').length,
    risky: left.filter((x) => x.result === 'risky').length,
    notChecked: left.filter((x) => x.result === 'skipped' || x.result === 'error').length,
    imagesResubmitted: img.submitted,
    imagesNotSubmitted: img.failed
  };
  await audit(pool, s, 'card_recheck_pending', 'member_cards', 'pending', { after: counts });
  const parts: string[] = [];
  if (!out.length && !img.submitted && !img.failed) parts.push('现在没有待审的名片');
  if (out.length) parts.push(`重新检测了 ${out.length} 张名片：${passed} 张通过，已放行`);
  if (counts.review) parts.push(`${counts.review} 张微信建议人工看一眼`);
  if (counts.risky) parts.push(`${counts.risky} 张微信判为不通过（建议下架）`);
  if (counts.notChecked) parts.push(`${counts.notChecked} 张微信没检测上（没拿到本人微信身份，或本人近两小时没打开小程序；本人下次打开小程序会自动再测）`);
  if (img.submitted) parts.push(`${img.submitted} 张名片上的新图已重新交给微信检测，结果出来自动生效`);
  if (img.failed) parts.push(`${img.failed} 张新图还是交不上（没拿到本人微信身份或测试站），要人看一眼放行`);
  return { message: parts.join('；'), counts, cards: out };
}

/** 本人打开小程序时顺手复检自己卡住的名片文字（这时他刚访问过小程序，微信文本检测能用）。出错不影响页面 */
export async function recheckMyCardIfPending(contactId: string): Promise<void> {
  try {
    await recheckCard(contactId, '机器复检（本人打开小程序）');
  } catch {
    /* 不影响页面 */
  }
}
