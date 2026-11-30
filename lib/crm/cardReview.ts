/**
 * 电子名片审核（后台“名片审核”）：先发后管。
 * - 待审核（指令 114 起）：名片文字改过、微信检测拿不准（review / 没检测上 / 复检不通过）、还没被工作人员看过的。
 *   检测通过的直接生效，不进这里；换图走图片检测（「机器拦下的」），也不进这里。口径见 lib/crm/cardModeration.ts cardPendingSql。
 * - 操作：没问题（审核通过）/ 下架（必须写原因，随时可下架已上线名片）/ 恢复 / 清除头像 / 重新检测（这一张或全部待审的）。每一步记审计日志。
 */
import { getPool, withTransaction } from '@/lib/db/client';
import { CrmError } from './events';
import { audit } from './staff';
import type { Staff } from './auth';
import { cardPendingSql, recheckCard, recheckPendingCards } from './cardModeration';

export type CardRow = {
  contact_id: string; token: string; name: string; member_no: number; avatar_url: string | null;
  company: string | null; title: string | null; intro: string | null; wechat_id: string | null;
  content_updated_at: string | null; reviewed_at: string | null; reviewed_by: string | null; sec_check: string | null;
  hidden_at: string | null; hidden_reason: string | null; hidden_by: string | null; pending: boolean;
};

const PENDING_SQL = cardPendingSql('m');

export async function listCardsForReview(filter: string | null, q: string | null) {
  // 「全部」：所有名片都列（工作人员随时能下架任何一张已上线的名片），按最近修改排
  const where: string[] = ['TRUE'];
  const args: unknown[] = [];
  if (filter === 'pending') where.push(PENDING_SQL);
  else if (filter === 'hidden') where.push('m.hidden_at IS NOT NULL');
  const kw = typeof q === 'string' ? q.trim().slice(0, 60) : '';
  if (kw) {
    args.push(`%${kw}%`);
    const i = args.length;
    where.push(`(c.name ILIKE $${i} OR m.company ILIKE $${i} OR m.intro ILIKE $${i} OR m.title ILIKE $${i})`);
  }
  const pool = getPool();
  const { rows } = await pool.query<CardRow>(
    `SELECT m.contact_id, m.token, c.name, c.member_no::int AS member_no, c.avatar_url, m.company, m.title, m.intro, m.wechat_id,
            m.content_updated_at, m.reviewed_at, m.reviewed_by, m.sec_check, m.hidden_at, m.hidden_reason, m.hidden_by,
            (${PENDING_SQL}) AS pending
       FROM member_cards m JOIN contacts c ON c.id = m.contact_id
      WHERE ${where.join(' AND ')}
      ORDER BY pending DESC, COALESCE(m.content_updated_at, m.hidden_at, m.updated_at) DESC NULLS LAST
      LIMIT 300`,
    args
  );
  const { rows: cnt } = await pool.query<{ pending: number; hidden: number }>(
    `SELECT count(*) FILTER (WHERE ${PENDING_SQL})::int AS pending, count(*) FILTER (WHERE m.hidden_at IS NOT NULL)::int AS hidden
       FROM member_cards m`
  );
  return { cards: rows, counts: cnt[0] ?? { pending: 0, hidden: 0 } };
}

export async function reviewCard(s: Staff, contactId: string, action: string, reason?: unknown) {
  // 指令 114：「重新检测待审的名片」——不用 contactId，所有待审的一起重跑（过的放行）
  if (action === 'recheck_pending') return recheckPendingCards(s);
  if (!/^[0-9a-f-]{36}$/.test(contactId)) throw new CrmError('bad_request', '名片不存在');
  if (action === 'recheck') {
    const r = await recheckCard(contactId, `机器复检（${s.name || s.email}点的）`);
    await audit(getPool(), s, 'card_recheck', 'contact', contactId, { after: { result: r.result } });
    const msg: Record<string, string> = {
      pass: '重新检测通过，已放行', review: '微信还是建议人工看一眼', risky: '微信判为不通过，建议下架', skipped: '没拿到本人微信身份，微信没检测上',
      error: '微信没出结果（本人近两小时没打开小程序时会这样），本人下次打开小程序会自动再测', not_pending: '这张名片不在待审里', changed: '本人刚改过名片，以新保存的检测结果为准'
    };
    return { done: 'recheck', result: r.result, message: msg[r.result] ?? '已重新检测' };
  }
  const why = typeof reason === 'string' ? reason.trim().slice(0, 200) : '';
  return withTransaction(async (db) => {
    const { rows } = await db.query<{ contact_id: string }>(`SELECT contact_id FROM member_cards WHERE contact_id = $1 FOR UPDATE`, [contactId]);
    if (!rows[0]) throw new CrmError('not_found', '名片不存在');
    if (action === 'approve') {
      await db.query(`UPDATE member_cards SET reviewed_at = now(), reviewed_by = $2 WHERE contact_id = $1`, [contactId, s.name]);
    } else if (action === 'hide') {
      if (!why) throw new CrmError('bad_request', '请写下架原因（会记录在案）');
      await db.query(
        `UPDATE member_cards SET hidden_at = now(), hidden_reason = $2, hidden_by = $3, reviewed_at = now(), reviewed_by = $3 WHERE contact_id = $1`,
        [contactId, why, s.name]
      );
    } else if (action === 'restore') {
      await db.query(
        `UPDATE member_cards SET hidden_at = NULL, hidden_reason = NULL, hidden_by = NULL, reviewed_at = now(), reviewed_by = $2 WHERE contact_id = $1`,
        [contactId, s.name]
      );
    } else if (action === 'clear_avatar') {
      await db.query(`UPDATE contacts SET avatar_url = NULL, updated_at = now() WHERE id = $1`, [contactId]);
    } else {
      throw new CrmError('bad_request', '不支持的操作');
    }
    await audit(db, s, `card_${action}`, 'contact', contactId, { reason: why || null });
    return { done: action };
  });
}
