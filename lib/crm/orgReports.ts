/**
 * 指令 114 / 117 小缺口：主办方活动（org_event）、报名接龙（jielong）被举报，也进「等你处理」和「内容管理 › 被举报的」，卡片上能直接下架 / 不用处理。
 * ------------------------------------------------------------------
 * 以前这两种举报只在「举报」页（/zh/staff/reports）里有一行，contentAdmin 的 loadItem 认不出这两种，所以「等你处理」看不到。
 * 这里补两件事（contentAdmin.ts 只加了两行转过来，和 PR #128 改的那几段不碰）：
 *  - loadOrgItem：把被举报的主办方活动 / 接龙变成内容卡（举报里记的是对外编号 code，也认 id）。
 *  - orgContentAction：下架 / 恢复走主办方后台原来那套（lib/org/admin eventAction、lib/org/jielong staffAction，主办方能看到原因），
 *    关举报时 id 和 code 都关（举报记的是 code，按 id 关不掉）。不提供"禁止此人"（主办方在「主办方」页里暂停）。
 */
import { getPool } from '@/lib/db/client';
import type { Staff } from './auth';
import { CrmError } from './events';

export const ORG_KINDS = ['org_event', 'jielong'] as const;
export type OrgKind = (typeof ORG_KINDS)[number];
export const isOrgKind = (k: string): k is OrgKind => (ORG_KINDS as readonly string[]).includes(k);

type OrgItem = {
  kind: OrgKind; id: string; ownerId: string | null; owner: string | null; title: string; text: string | null; images: string[];
  state: 'live' | 'machine' | 'down'; note: string | null; at: Date;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** 被举报的主办方活动 / 接龙（idOrCode：举报里记的对外编号，或 id） */
export async function loadOrgItem(kind: OrgKind, idOrCode: string): Promise<OrgItem | null> {
  const table = kind === 'org_event' ? 'org_events' : 'jielongs';
  const { rows } = await getPool()
    .query<{ id: string; title: string; status: string; description: string | null; created_by: string | null; creator: string | null; org: string; starts_at: Date; created_at: Date; taken_down_reason: string | null }>(
      `SELECT x.id, x.title, x.status, x.description, x.created_by, NULLIF(c.name, '微信用户') AS creator, o.name AS org, x.starts_at, x.created_at, x.taken_down_reason
         FROM ${table} x JOIN organizers o ON o.id = x.organizer_id LEFT JOIN contacts c ON c.id = x.created_by
        WHERE x.code = $1 OR x.id::text = $1 LIMIT 1`,
      [idOrCode]
    )
    .catch(() => ({ rows: [] })); // 表还没建（迁移 0050 / 0056 没跑）
  const r = rows[0];
  if (!r) return null;
  const what = kind === 'org_event' ? '活动' : '报名接龙';
  const down = ['taken_down', 'rejected', 'cancelled'].includes(r.status);
  return {
    kind, id: r.id,
    // 不给 ownerId：卡片上不出「禁止此人」（主办方要停用请在「主办方」页里暂停）
    ownerId: null,
    owner: `主办方「${r.org}」${r.creator ? `（${r.creator} 发的）` : ''}`,
    title: `主办方「${r.org}」的${what}「${r.title}」`,
    text: r.description ? (r.description.length > 300 ? r.description.slice(0, 300) + '…' : r.description) : null,
    images: [],
    state: down ? 'down' : r.status === 'review' ? 'machine' : 'live',
    note: r.status === 'cancelled' ? '主办方已取消' : r.taken_down_reason ? `下架原因：${r.taken_down_reason}` : null,
    at: r.created_at
  };
}

/** 内容管理 / 等你处理 卡片上的按钮：下架 / 恢复 / 不用处理 */
export async function orgContentAction(s: Staff, b: { kind?: string; id?: string; action?: string; reason?: string }) {
  const kind = String(b.kind ?? '');
  if (!isOrgKind(kind)) throw new CrmError('bad_request', '找不到这条内容');
  const raw = String(b.id ?? '').trim();
  const it = raw ? await loadOrgItem(kind, raw) : null;
  if (!it || !UUID.test(it.id)) throw new CrmError('bad_request', '找不到这条内容');
  const act = String(b.action ?? '');
  const who = s.name || s.email;
  const given = String(b.reason ?? '').trim().slice(0, 80);
  // 主办方能看到这句：写清是被举报、工作人员看过才下的
  const reason = !given ? '被举报，工作人员看过后下架' : given.startsWith('被举报') ? given : `被举报（${given}），工作人员看过后下架`;
  const what = kind === 'org_event' ? '活动' : '报名接龙';
  const pool = getPool();
  const closeReports = async (status: 'done' | 'dismissed') => {
    const { rows } = await pool.query<{ code: string }>(`SELECT code FROM ${kind === 'org_event' ? 'org_events' : 'jielongs'} WHERE id = $1`, [it.id]);
    await pool.query(
      `UPDATE ugc_reports SET status = $3, handled_by = $2, handled_at = now() WHERE status = 'open' AND kind = $1 AND target_id = ANY($4::text[])`,
      [kind, who, status, [it.id, rows[0]?.code].filter(Boolean)]
    );
  };
  const log = (action: string, note?: string | null) =>
    pool.query(`INSERT INTO ugc_actions (kind, target_id, action, actor, note) VALUES ($1, $2, $3, $4, $5)`, [kind, it.id, action, who, note ?? null]);
  if (act === 'take_down' || act === 'restore') {
    const on = act === 'take_down';
    if (on && it.state === 'down') {
      await closeReports('done');
      return { message: `这个${what}之前已经下架了，举报已标为处理完` };
    }
    if (!on && it.state === 'live') return { message: `这个${what}现在照常显示，不用恢复` };
    if (kind === 'org_event') {
      const { eventAction } = await import('@/lib/org/admin');
      await eventAction(s, it.id, on ? { action: 'takedown', reason } : { action: it.state === 'machine' ? 'approve' : 'restore' });
    } else {
      const { staffAction } = await import('@/lib/org/jielong');
      await staffAction(s, it.id, on ? { action: 'takedown', reason } : { action: 'restore' });
    }
    await closeReports(on ? 'done' : 'dismissed');
    await log(act, on ? reason : null);
    return { message: on ? `已下架，别人看不到这个${what}了，主办方能看到原因（在「主办方」页里能恢复）` : `已恢复，大家又能看到这个${what}了` };
  }
  if (act === 'dismiss') {
    await closeReports('dismissed');
    await log('dismiss_reports', String(b.reason ?? '').trim().slice(0, 100) || null);
    return { message: '已标为不用处理，内容照常显示' };
  }
  if (act === 'ban') throw new CrmError('bad_request', '主办方要停用，请到「主办方」页里暂停这个主办方');
  throw new CrmError('bad_request', '不支持的操作');
}
