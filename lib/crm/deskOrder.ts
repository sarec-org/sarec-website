/**
 * 1.7.5 指令 144 补充（东哥 12/5）：小程序首页功能格按点击率每月 1 号自动排序。迁移 0069。
 * - 前两排 8 格（FIXED_TOP）固定不动，「全部服务」永远第 2 排最后；
 * - 第 3 排以后按「上个月」点击数从高到低排（同样多按默认顺序），每个月第一次有人要顺序时算一次、存进 home_desk_order，当月不再变；
 *   不每次请求现算，也不定时敲数据库（Neon 免费额度出过事故）；
 * - 后台可锁定某格在第几位（锁定的重排时不动）、立即按上月重排、一键恢复默认（清掉排序结果和锁定）。
 * - 只计数不记个人：home_desk_clicks 只有（月份, key, 次数），不存 openid / IP / 联系人。
 * 月份按洛杉矶时间。key 和小程序 utils/entries.js 的 DESK_ORDER 对齐（'@guandan' 在这里写成 guandan；「我的会员卡」member 算 join）。
 */
import { getPool } from '@/lib/db/client';
import { CrmError } from './events';
import { getSetting } from './orders';

/** 小程序 utils/entries.js DESK_ORDER（1.7.5，12/5 指令 144 补充版）——那边改了，这里跟着改 */
export const DESK_DEFAULT = [
  'events', 'checkin', 'lectures', 'album',
  'card', 'meetup', 'directory', 'allservices',
  'myevents', 'myphotos', 'cardbook', 'wechat',
  'join', 'launch', 'greet', 'invite',
  'past', 'guandan', 'clubs',
  'intro', 'rooms', 'contact', 'benefits'
];
/** 前两排固定（顺序也固定） */
export const FIXED_TOP = DESK_DEFAULT.slice(0, 8);
/** 有时才摆的格子：商会风采（showcaseEntry=true 时跟在商会介绍后面）、商会邀请卡（凑 4 的倍数时补在全部俱乐部前面） */
const OPTIONAL_AFTER: Record<string, string> = { showcase: 'intro' };
const OPTIONAL_BEFORE: Record<string, string> = { invitecard: 'clubs' };
/** 后成立的俱乐部（掼蛋以外）默认排在「全部俱乐部」前面；已知的先写死，后台新开的从 clubs 表认 */
const KNOWN_CLUBS = ['mahjong'];

export const DESK_LABELS: Record<string, string> = {
  events: '活动报名', checkin: '现场签到', lectures: '讲座课件', album: '活动相册',
  card: '我的名片', meetup: '摇人儿组局', directory: '会员企业', allservices: '全部服务',
  myevents: '我的报名', myphotos: '我的照片', cardbook: '名片夹', wechat: '加商会微信',
  join: '加入商会 / 我的会员卡', launch: '办活动', greet: '节日祝福', invite: '邀请好友',
  past: '往期活动', guandan: '掼蛋俱乐部', clubs: '全部俱乐部', mahjong: '麻将俱乐部',
  intro: '商会介绍', rooms: '会议室', contact: '联系商会', benefits: '会员权益',
  showcase: '商会风采', invitecard: '商会邀请卡'
};

/** 点击上报的 key → 存的 key（小程序已经把 member 换成 join，这里再兜一次） */
export function normKey(k: unknown): string | null {
  if (typeof k !== 'string') return null;
  const s = k.trim();
  if (!s || s.length > 32) return null;
  if (s === 'member') return 'join';
  if (s === '@guandan') return 'guandan';
  return s;
}
/** 不用查库就认的 key（白名单）。后台新开的俱乐部 key 另外查 clubs 表（见 recordClick） */
export const STATIC_KEYS = new Set<string>([...DESK_DEFAULT, ...KNOWN_CLUBS, ...Object.keys(OPTIONAL_AFTER), ...Object.keys(OPTIONAL_BEFORE)]);

/** 洛杉矶当月 YYYY-MM */
export function laMonth(d: Date = new Date()): string {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit' }).formatToParts(d);
  const g = (t: string) => p.find((x) => x.type === t)?.value ?? '';
  return `${g('year')}-${g('month')}`;
}
export function prevMonth(m: string): string {
  const [y, mo] = m.split('-').map(Number);
  return mo === 1 ? `${y - 1}-12` : `${y}-${String(mo - 1).padStart(2, '0')}`;
}

/** 全部格子的默认顺序：DESK_DEFAULT ＋ 其他俱乐部（全部俱乐部前面）＋ 有时才摆的两格 */
export function universe(extraClubs: string[] = []): string[] {
  const clubs = [...KNOWN_CLUBS, ...extraClubs.filter((k) => !KNOWN_CLUBS.includes(k) && !STATIC_KEYS.has(k))];
  const out: string[] = [];
  for (const k of DESK_DEFAULT) {
    if (k === 'clubs') out.push(...clubs);
    for (const [o, before] of Object.entries(OPTIONAL_BEFORE)) if (before === k) out.push(o);
    out.push(k);
    for (const [o, after] of Object.entries(OPTIONAL_AFTER)) if (after === k) out.push(o);
  }
  return out;
}

export type Lock = { key: string; pos: number };

/**
 * 摆位置（纯函数，测试直接调）：
 * - 前 8 位 = FIXED_TOP，永远不动；
 * - 锁定的格子放在它锁的位置（1 起算，必须 ≥ 9；超出总数的放到最后；两个锁同一位，先锁的那个算）；
 * - 剩下的位置按 ranked 的先后填。
 */
export function arrange(all: string[], ranked: string[], locks: Lock[]): string[] {
  const set = new Set(all);
  const top = FIXED_TOP.filter((k) => set.has(k));
  const restAll = all.filter((k) => !FIXED_TOP.includes(k));
  const n = top.length + restAll.length;
  const slots: (string | null)[] = new Array(n).fill(null);
  top.forEach((k, i) => (slots[i] = k));
  const locked = new Set<string>();
  for (const l of locks) {
    if (!restAll.includes(l.key) || locked.has(l.key)) continue;
    let i = Math.min(Math.max(Math.floor(l.pos), top.length + 1), n) - 1;
    while (i < n && slots[i] !== null) i++;
    if (i >= n) continue;
    slots[i] = l.key;
    locked.add(l.key);
  }
  const seen = new Set<string>();
  const queue = [...ranked, ...restAll].filter((k) => restAll.includes(k) && !locked.has(k) && !seen.has(k) && (seen.add(k), true));
  let q = 0;
  for (let i = 0; i < n; i++) if (slots[i] === null) slots[i] = queue[q++] ?? null;
  return slots.filter((x): x is string => !!x);
}

/** 按点击数从高到低（同样多按默认顺序） */
export function rankByClicks(all: string[], clicks: Record<string, number>): string[] {
  const idx = new Map(all.map((k, i) => [k, i]));
  return all.filter((k) => !FIXED_TOP.includes(k)).sort((a, b) => (clicks[b] ?? 0) - (clicks[a] ?? 0) || idx.get(a)! - idx.get(b)!);
}

export function computeOrder(all: string[], clicks: Record<string, number>, locks: Lock[]): string[] {
  return arrange(all, rankByClicks(all, clicks), locks);
}

type Q = { query: <R = Record<string, unknown>>(sql: string, params?: unknown[]) => Promise<{ rows: R[]; rowCount: number | null }> };
const db = () => getPool() as unknown as Q;

/** 已成立、没关的俱乐部（掼蛋以外）——首页只摆已成立的（crm_settings.committees 里 status = active，指令 27） */
async function openClubKeys(): Promise<string[]> {
  const [{ rows }, list] = await Promise.all([
    db().query<{ key: string }>(`SELECT key FROM clubs WHERE closed_at IS NULL ORDER BY sort_order, created_at`).catch(() => ({ rows: [] as { key: string }[], rowCount: 0 })),
    getSetting<{ key: string; status: string }[]>(getPool(), 'committees', []).catch(() => [] as { key: string; status: string }[])
  ]);
  const active = new Set((Array.isArray(list) ? list : []).filter((c) => c && c.status === 'active').map((c) => c.key));
  return rows.map((r) => r.key).filter((k) => k !== 'guandan' && active.has(k));
}
async function clicksOf(month: string): Promise<Record<string, number>> {
  const { rows } = await db().query<{ key: string; n: number }>(`SELECT key, n FROM home_desk_clicks WHERE month = $1`, [month]);
  return Object.fromEntries(rows.map((r) => [r.key, Number(r.n)]));
}
async function locksAll(): Promise<Lock[]> {
  const { rows } = await db().query<{ key: string; pos: number }>(`SELECT key, pos FROM home_desk_locks ORDER BY locked_at, key`);
  return rows.map((r) => ({ key: r.key, pos: Number(r.pos) }));
}
async function saveOrder(month: string, keys: string[], source: 'auto' | 'manual' | 'default' | 'lock', by: string | null, overwrite: boolean): Promise<string[]> {
  const { rows } = await db().query<{ keys: string[] }>(
    overwrite
      ? `INSERT INTO home_desk_order (month, keys, source, computed_by) VALUES ($1, $2, $3, $4)
         ON CONFLICT (month) DO UPDATE SET keys = EXCLUDED.keys, source = EXCLUDED.source, computed_by = EXCLUDED.computed_by, computed_at = now()
         RETURNING keys`
      : `INSERT INTO home_desk_order (month, keys, source, computed_by) VALUES ($1, $2, $3, $4) ON CONFLICT (month) DO NOTHING RETURNING keys`,
    [month, keys, source, by]
  );
  if (rows[0]) return rows[0].keys;
  const again = await db().query<{ keys: string[] }>(`SELECT keys FROM home_desk_order WHERE month = $1`, [month]);
  return again.rows[0]?.keys ?? keys;
}

/** 存的顺序补齐：后来新加进 DESK_DEFAULT 的格子按默认位置接上（不查库） */
function patch(keys: string[]): string[] {
  const have = new Set(keys);
  const out = [...keys];
  for (const k of universe()) if (!have.has(k)) out.push(k);
  return out;
}

/**
 * 小程序要的顺序。当月已经算过就直接读（一句查询）；当月第一次 → 按上月点击＋锁定算好存起来（并发时以先存进去的为准）。
 * now 可传进来（测试跨月用）。
 */
export async function deskOrder(now: Date = new Date()): Promise<{ order: string[]; month: string }> {
  const month = laMonth(now);
  const { rows } = await db().query<{ keys: string[] }>(`SELECT keys FROM home_desk_order WHERE month = $1`, [month]);
  if (rows[0]) return { order: patch(rows[0].keys), month };
  const [clubs, clicks, locks] = await Promise.all([openClubKeys(), clicksOf(prevMonth(month)), locksAll()]);
  const keys = await saveOrder(month, computeOrder(universe(clubs), clicks, locks), 'auto', null, false);
  return { order: patch(keys), month };
}

/** 记一次点击：只按（月份, key）加 1。白名单外的 key（也不是已开的俱乐部）→ 400 */
export async function recordClick(rawKey: unknown, now: Date = new Date()): Promise<void> {
  const key = normKey(rawKey);
  if (!key || !/^[a-z0-9_-]+$/.test(key)) throw new CrmError('bad_request', '没有这个功能格');
  const month = laMonth(now);
  if (STATIC_KEYS.has(key)) {
    await db().query(`INSERT INTO home_desk_clicks (month, key, n) VALUES ($1, $2, 1) ON CONFLICT (month, key) DO UPDATE SET n = home_desk_clicks.n + 1`, [month, key]);
    return;
  }
  const r = await db().query(
    `INSERT INTO home_desk_clicks (month, key, n)
     SELECT $1, $2, 1 WHERE EXISTS (SELECT 1 FROM clubs WHERE key = $2 AND closed_at IS NULL)
     ON CONFLICT (month, key) DO UPDATE SET n = home_desk_clicks.n + 1`,
    [month, key]
  );
  if (!r.rowCount) throw new CrmError('bad_request', '没有这个功能格');
}

/* ───────── 后台 ───────── */

export type DeskRow = { key: string; label: string; position: number; fixed: boolean; locked: number | null; thisMonth: number; lastMonth: number };
export type DeskAdmin = { month: string; lastMonth: string; source: string | null; computedAt: string | null; computedBy: string | null; rows: DeskRow[] };

export async function deskAdmin(now: Date = new Date()): Promise<DeskAdmin> {
  const month = laMonth(now);
  const last = prevMonth(month);
  const { order } = await deskOrder(now);
  const [meta, cThis, cLast, locks, clubs] = await Promise.all([
    db().query<{ source: string; computed_at: string; computed_by: string | null }>(`SELECT source, computed_at, computed_by FROM home_desk_order WHERE month = $1`, [month]),
    clicksOf(month),
    clicksOf(last),
    locksAll(),
    db().query<{ key: string; name: string }>(`SELECT key, name FROM clubs`).catch(() => ({ rows: [] as { key: string; name: string }[], rowCount: 0 }))
  ]);
  const clubName = Object.fromEntries(clubs.rows.map((r) => [r.key, r.name]));
  const lockOf = Object.fromEntries(locks.map((l) => [l.key, l.pos]));
  const m = meta.rows[0];
  return {
    month,
    lastMonth: last,
    source: m?.source ?? null,
    computedAt: m?.computed_at ?? null,
    computedBy: m?.computed_by ?? null,
    rows: order.map((key, i) => ({
      key,
      label: DESK_LABELS[key] ?? clubName[key] ?? key,
      position: i + 1,
      fixed: FIXED_TOP.includes(key),
      locked: lockOf[key] ?? null,
      thisMonth: cThis[key] ?? 0,
      lastMonth: cLast[key] ?? 0
    }))
  };
}

/** 锁定 key 在第 pos 位，并马上用到本月顺序（其余格子相对次序不变，不重排） */
export async function lockTile(key: string, pos: number, by: string, now: Date = new Date()): Promise<void> {
  const { order, month } = await deskOrder(now);
  if (!order.includes(key)) throw new CrmError('bad_request', '没有这个功能格');
  if (FIXED_TOP.includes(key)) throw new CrmError('bad_request', '前两排 8 格本来就固定，不用锁');
  const p = Math.floor(Number(pos));
  if (!Number.isFinite(p) || p < FIXED_TOP.length + 1 || p > order.length) throw new CrmError('bad_request', `只能锁在第 ${FIXED_TOP.length + 1}–${order.length} 位（前两排 8 格固定）`);
  const taken = await db().query<{ key: string }>(`SELECT key FROM home_desk_locks WHERE pos = $1 AND key <> $2`, [p, key]);
  if (taken.rows[0]) throw new CrmError('conflict', `第 ${p} 位已经锁了「${DESK_LABELS[taken.rows[0].key] ?? taken.rows[0].key}」，先把它解锁`);
  await db().query(`INSERT INTO home_desk_locks (key, pos, locked_by) VALUES ($1, $2, $3) ON CONFLICT (key) DO UPDATE SET pos = EXCLUDED.pos, locked_by = EXCLUDED.locked_by, locked_at = now()`, [key, p, by]);
  await saveOrder(month, arrange(order, order, await locksAll()), 'lock', by, true);
}

/** 解锁：这一格留在现在的位置，下次重排才跟着点击数走 */
export async function unlockTile(key: string): Promise<void> {
  await db().query(`DELETE FROM home_desk_locks WHERE key = $1`, [key]);
}

/** 立即按上月点击数重排本月（锁定的不动） */
export async function rerankNow(by: string, now: Date = new Date()): Promise<string[]> {
  const month = laMonth(now);
  const [clubs, clicks, locks] = await Promise.all([openClubKeys(), clicksOf(prevMonth(month)), locksAll()]);
  return saveOrder(month, computeOrder(universe(clubs), clicks, locks), 'manual', by, true);
}

/** 恢复默认：清掉所有锁定和排序结果，本月用默认顺序（下个月 1 号起照常按点击数排）。点击数不清。 */
export async function resetDefault(by: string, now: Date = new Date()): Promise<string[]> {
  const month = laMonth(now);
  const clubs = await openClubKeys();
  await db().query(`DELETE FROM home_desk_locks`);
  await db().query(`DELETE FROM home_desk_order`);
  return saveOrder(month, universe(clubs), 'default', by, true);
}
