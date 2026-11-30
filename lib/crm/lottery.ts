/**
 * 现场抽奖（指令 113-A / 117）——只做网页后台版，小程序里不放任何抽奖内容（微信审核规则把"抽奖内容"列为禁止，见 1.7.3_样本/抽奖/微信规则核实.md）。
 * ------------------------------------------------------------------
 * - 只有工作人员能发起、能看（接口 requireStaff + 拒绝小程序请求）。不发订阅消息、短信、邮件；不涉及钱。
 * - 只从「这场已签到的人」里抽：registrations.arrival_status = 'checked_in'，不算内部 / 审核演示 / 测试账号。
 * - 服务器端随机（node:crypto randomInt，Fisher–Yates 抽前 N 个），结果存档（迁移 0061）：
 *   每轮记奖品、抽几个、当时可抽的人（快照）、谁点的、几点；中奖人记投屏上显示的名字、「已领」谁点的几点。
 * - 「中过的不再抽」默认开：同一场前几轮中过的人不进这轮名单；关掉就都进。
 * - 抽数超过可抽人数：不抽，直接告诉工作人员"可抽只有 N 人"（现场不出意外：不会悄悄少抽、也不会重复抽同一个人）。
 * - 同一场两个人同时点「开始抽奖」：事务里按活动加锁，一轮一轮排队，不会抽出同一轮号、不会把刚中的人再抽一次。
 * - 名字（投屏用，不露手机号）：名片名 ＞ 姓＋先生 / 女士 ＞「王 · 来宾」＞「来宾」。
 * - 奖品名、规则文字不许出现 现金 / 赢钱 / 开奖 / 彩票 等字样（微信规则核实第三节）。
 */
import { randomInt } from 'node:crypto';
import { getPool, withTransaction } from '@/lib/db/client';
import type { Staff } from './auth';
import { realContact } from './accountKind';
import { CrmError } from './events';
import { hasMoney } from '@/lib/noMoney';
import type { Db } from './profile';
import { actor, audit } from './staff';
import { applyPass, gateReady, submitImage, urlStates } from './imageGate';

export const MAX_DRAW = 50;
export const DEFAULT_RULES = { who: '本场已签到的人，不用转发、不用关注', claim: '现场到前台领，不发钱、不寄送' };
/** 投屏、奖品名、规则里都不许出现的字样（微信规则核实：不能让人误认为彩票开奖、不出现现金） */
export const LOTTERY_BAD_WORDS = ['现金', '赢钱', '赢现金', '开奖', '彩票', '彩金', '红包', '奖金', '中奖率', '概率', '赔率', '下注', '投注', '转发', '分享得', '关注'];

// ── 纯函数（node 模拟直接测）──────────────────────────────────────────

const COMPOUND = ['欧阳', '司马', '诸葛', '上官', '东方', '皇甫', '尉迟', '公孙', '慕容', '长孙', '宇文', '司徒', '令狐', '夏侯', '端木', '轩辕', '澹台', '单于', '呼延', '独孤', '南宫', '西门', '万俟', '闻人', '申屠', '太史', '钟离'];

/** 姓：中文名取第一个字（复姓取两个字）；英文名取最后一个词（Wang / Li） */
export function surnameOf(raw: string | null | undefined): string | null {
  const name = (raw ?? '').trim();
  if (!name || name === '微信用户') return null;
  if (/^[\u3400-\u9fff]/.test(name)) {
    const c2 = name.slice(0, 2);
    return COMPOUND.includes(c2) && name.length > 2 ? c2 : name.slice(0, 1);
  }
  const words = name.split(/[\s,，.]+/).filter((w) => /^[A-Za-z][A-Za-z'-]*$/.test(w));
  if (!words.length) return null;
  const w = words.length > 1 ? words[words.length - 1] : words[0];
  return w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
}

/** 投屏上的名字：名片名 ＞ 姓＋先生 / 女士 ＞「王 · 来宾」＞「来宾」。绝不带手机号、邮箱。 */
export function lotteryName(p: { name: string | null; gender: string | null; hasCard: boolean }): string {
  const name = (p.name ?? '').trim();
  const clean = name && name !== '微信用户' && !/\d{3}/.test(name) && !name.includes('@') ? name : '';
  if (p.hasCard && clean) return clean.length > 12 ? clean.slice(0, 12) : clean;
  const sur = surnameOf(clean);
  if (sur && (p.gender === '男' || p.gender === '女')) {
    const tail = p.gender === '男' ? '先生' : '女士';
    return /^[A-Za-z]/.test(sur) ? `${sur} ${tail}` : `${sur}${tail}`;
  }
  if (sur) return `${sur} · 来宾`;
  return '来宾';
}

/** 从 pool 里不重复地随机抽 n 个（部分 Fisher–Yates）。rand(k) 返回 [0, k) 的整数，默认用 crypto.randomInt。 */
export function drawFrom<T>(pool: readonly T[], n: number, rand: (k: number) => number = (k) => randomInt(k)): T[] {
  if (!Number.isInteger(n) || n < 1) throw new CrmError('bad_request', '抽几个至少 1 个');
  if (n > pool.length) throw new CrmError('bad_request', pool.length ? `可抽只有 ${pool.length} 人，抽几个请改成 ${pool.length} 或更少` : '现在没有可抽的人（这场还没人签到，或签到的人都中过了）');
  const a = pool.slice();
  for (let i = 0; i < n; i++) {
    const j = i + rand(a.length - i);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a.slice(0, n);
}

/** 奖品名、规则文字检查：不许出现金额和"现金 / 开奖 / 彩票"这类字样 */
export function badLotteryText(text: string): string | null {
  const hit = LOTTERY_BAD_WORDS.find((w) => text.includes(w));
  if (hit) return `不能写「${hit}」：投屏上不出现现金、开奖、彩票这类字样，奖品写实物名字就行`;
  if (hasMoney(text) || /[$＄￥¥]/.test(text)) return '奖品和规则里不写金额，写实物名字就行（例如「商会定制保温杯」）';
  return null;
}

// ── 数据库 ────────────────────────────────────────────────────────────

let ready: boolean | null = null;
/** 迁移 0061 跑过没有（只缓存"跑过了"） */
export async function lotteryReady(): Promise<boolean> {
  if (ready) return true;
  try {
    const { rows } = await getPool().query<{ t: string | null }>(`SELECT to_regclass('public.event_lottery_winners')::text AS t`);
    ready = !!rows[0]?.t;
  } catch {
    ready = false;
  }
  return ready;
}
async function needReady() {
  if (!(await lotteryReady())) throw new CrmError('not_ready', '现场抽奖还没开通（数据库迁移 0061 还没跑），请联系开发');
}

/** 商会自己（和 lib/org/service.ts 的 CHAMBER_ORG_NAME 同一个名字；这里不引那个大文件） */
const CHAMBER_ORG_NAME = '中美房地产商会';
type Person = { contact_id: string; name: string | null; gender: string | null; has_card: boolean };

/** 这场已签到的真实客户（每人一行） */
async function checkedIn(db: Db, eventId: string): Promise<Person[]> {
  const { rows } = await db.query<Person>(
    `SELECT DISTINCT ON (c.id) c.id AS contact_id, c.name, c.gender,
            (m.contact_id IS NOT NULL AND m.hidden_at IS NULL) AS has_card
       FROM registrations r JOIN contacts c ON c.id = r.contact_id LEFT JOIN member_cards m ON m.contact_id = c.id
      WHERE r.event_id = $1 AND r.arrival_status = 'checked_in' AND ${realContact('c')}
      ORDER BY c.id`,
    [eventId]
  );
  return rows;
}

async function priorWinners(db: Db, eventId: string): Promise<Set<string>> {
  const { rows } = await db.query<{ contact_id: string }>(`SELECT DISTINCT contact_id FROM event_lottery_winners WHERE event_id = $1`, [eventId]);
  return new Set(rows.map((r) => r.contact_id));
}

async function eventRow(db: Db, eventId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(eventId)) throw new CrmError('not_found', '找不到这场活动');
  const { rows } = await db.query<{ id: string; title: string; starts_at: Date }>(`SELECT id, title, starts_at FROM events WHERE id = $1`, [eventId]);
  if (!rows[0]) throw new CrmError('not_found', '找不到这场活动');
  return rows[0];
}

const PRIZE_TARGET = (eventId: string) => `lottery_prize:${eventId}`;

type RoundRow = {
  id: string; round_no: number; prize: string; prize_image_url: string | null; draw_count: number; exclude_prior: boolean; organizer: string;
  rules: { who?: string; claim?: string }; pool_size: number; pool_ids: string[]; created_by: string; created_at: Date;
};
type WinnerRow = { id: string; round_id: string; contact_id: string; seq: number; display_name: string; claimed_at: Date | null; claimed_by: string | null };

/** 后台面板 / 投屏用：这场的抽奖状态。withNames = 投屏要的"最近一轮的候选名字"（滚动用，只有名字） */
export async function lotteryState(eventId: string, opts: { withNames?: boolean } = {}) {
  const pool = getPool();
  const ev = await eventRow(pool, eventId);
  if (!(await lotteryReady())) return { ready: false, event: { id: ev.id, title: ev.title, startsAt: ev.starts_at }, rounds: [], checkedIn: 0, eligible: 0, wonBefore: 0, defaults: { organizer: CHAMBER_ORG_NAME, ...DEFAULT_RULES } };
  const people = await checkedIn(pool, eventId);
  const prior = await priorWinners(pool, eventId);
  const { rows: rounds } = await pool.query<RoundRow>(`SELECT * FROM event_lottery_rounds WHERE event_id = $1 ORDER BY round_no DESC`, [eventId]);
  const { rows: winners } = await pool.query<WinnerRow>(`SELECT id, round_id, contact_id, seq, display_name, claimed_at, claimed_by FROM event_lottery_winners WHERE event_id = $1 ORDER BY seq`, [eventId]);
  const imgs = rounds.map((r) => r.prize_image_url).filter((u): u is string => !!u);
  const st = imgs.length && (await gateReady()) ? await urlStates(imgs) : new Map<string, string>();
  const imgOk = (u: string | null) => !!u && (!st.size || st.get(u) === 'pass');
  let poolNames: string[] | undefined;
  if (opts.withNames) {
    // 投屏滚动用：最近一轮当时的候选人；还没抽过就用现在可抽的人（中过的不再抽的口径）
    const ids = rounds[0] ? rounds[0].pool_ids : people.filter((p) => !prior.has(p.contact_id)).map((p) => p.contact_id);
    const byId = new Map(people.map((p) => [p.contact_id, p]));
    const missing = ids.filter((id) => !byId.has(id));
    if (missing.length) {
      const { rows } = await pool.query<Person>(
        `SELECT c.id AS contact_id, c.name, c.gender, (m.contact_id IS NOT NULL AND m.hidden_at IS NULL) AS has_card FROM contacts c LEFT JOIN member_cards m ON m.contact_id = c.id WHERE c.id = ANY($1::uuid[])`,
        [missing]
      );
      for (const r of rows) byId.set(r.contact_id, r);
    }
    poolNames = ids.slice(0, 400).map((id) => byId.get(id)).filter((p): p is Person => !!p).map((p) => lotteryName({ name: p.name, gender: p.gender, hasCard: p.has_card }));
  }
  return {
    ready: true,
    event: { id: ev.id, title: ev.title, startsAt: ev.starts_at },
    checkedIn: people.length,
    eligible: people.filter((p) => !prior.has(p.contact_id)).length,
    wonBefore: people.filter((p) => prior.has(p.contact_id)).length,
    defaults: { organizer: rounds[0]?.organizer ?? CHAMBER_ORG_NAME, ...DEFAULT_RULES },
    rounds: rounds.map((r) => {
      const ws = winners.filter((w) => w.round_id === r.id);
      return {
        id: r.id, roundNo: r.round_no, prize: r.prize, count: r.draw_count, excludePrior: r.exclude_prior, organizer: r.organizer,
        rules: { who: r.rules?.who ?? DEFAULT_RULES.who, claim: r.rules?.claim ?? DEFAULT_RULES.claim },
        prizeImage: imgOk(r.prize_image_url) ? r.prize_image_url : null,
        prizeImagePending: !!r.prize_image_url && !imgOk(r.prize_image_url),
        poolSize: r.pool_size, createdBy: r.created_by, createdAt: r.created_at,
        claimed: ws.filter((w) => w.claimed_at).length,
        winners: ws.map((w) => ({ id: w.id, seq: w.seq, name: w.display_name, claimedAt: w.claimed_at, claimedBy: w.claimed_by }))
      };
    }),
    ...(poolNames ? { poolNames } : {})
  };
}

export type DrawInput = { prize?: unknown; count?: unknown; excludePrior?: unknown; organizer?: unknown; prizeImageUrl?: unknown };

/** 抽一轮（服务器端随机，存档）。rand 只给测试用。 */
export async function drawRound(s: Staff, eventId: string, b: DrawInput, rand?: (k: number) => number) {
  await needReady();
  const prize = typeof b.prize === 'string' ? b.prize.trim().replace(/\s+/g, ' ') : '';
  if (!prize) throw new CrmError('bad_request', '请先写奖品名（例如「商会定制保温杯」）');
  if (prize.length > 40) throw new CrmError('bad_request', '奖品名太长了（最多 40 个字）');
  const organizer = (typeof b.organizer === 'string' ? b.organizer.trim() : '') || CHAMBER_ORG_NAME;
  if (organizer.length > 40) throw new CrmError('bad_request', '主办方名字太长了（最多 40 个字）');
  for (const t of [prize, organizer]) {
    const bad = badLotteryText(t);
    if (bad) throw new CrmError('bad_request', bad);
  }
  const count = Number(b.count);
  if (!Number.isInteger(count) || count < 1) throw new CrmError('bad_request', '抽几个至少 1 个');
  if (count > MAX_DRAW) throw new CrmError('bad_request', `一轮最多抽 ${MAX_DRAW} 个`);
  const excludePrior = b.excludePrior !== false;
  let img: string | null = null;
  if (typeof b.prizeImageUrl === 'string' && b.prizeImageUrl) {
    // 只认这场传过、记过检测的图（不收别的地址）
    const { rows } = (await gateReady())
      ? await getPool().query(`SELECT 1 FROM image_checks WHERE url = $1 AND target = $2 LIMIT 1`, [b.prizeImageUrl, PRIZE_TARGET(eventId)])
      : { rows: [{}] };
    if (!rows[0] || !/^https:\/\/[a-z0-9]+\.public\.blob\.vercel-storage\.com\//i.test(b.prizeImageUrl)) throw new CrmError('bad_request', '奖品图不对，请重新传一张');
    img = b.prizeImageUrl;
  }
  const result = await withTransaction(async (db) => {
    await eventRow(db, eventId);
    // 同一场排队抽：两个工作人员同时点也不会抽出同一轮号、不会把刚中的人再抽一次
    await db.query(`SELECT pg_advisory_xact_lock(hashtext('event_lottery:' || $1))`, [eventId]);
    const people = await checkedIn(db, eventId);
    const prior = excludePrior ? await priorWinners(db, eventId) : new Set<string>();
    const pool = people.filter((p) => !prior.has(p.contact_id));
    const picked = drawFrom(pool, count, rand);
    const { rows: nr } = await db.query<{ n: number }>(`SELECT coalesce(max(round_no), 0)::int + 1 AS n FROM event_lottery_rounds WHERE event_id = $1`, [eventId]);
    const roundNo = nr[0].n;
    const { rows: rr } = await db.query<{ id: string; created_at: Date }>(
      `INSERT INTO event_lottery_rounds (event_id, round_no, prize, prize_image_url, draw_count, exclude_prior, organizer, rules, pool_size, pool_ids, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10::uuid[], $11) RETURNING id, created_at`,
      [eventId, roundNo, prize, img, count, excludePrior, organizer, JSON.stringify(DEFAULT_RULES), pool.length, pool.map((p) => p.contact_id), actor(s)]
    );
    const roundId = rr[0].id;
    const winners = picked.map((p, i) => ({ contactId: p.contact_id, seq: i + 1, name: lotteryName({ name: p.name, gender: p.gender, hasCard: p.has_card }) }));
    for (const w of winners) {
      await db.query(`INSERT INTO event_lottery_winners (round_id, event_id, contact_id, seq, display_name) VALUES ($1, $2, $3, $4, $5)`, [roundId, eventId, w.contactId, w.seq, w.name]);
    }
    await audit(db, s, 'lottery_draw', 'event', eventId, { after: { roundNo, prize, count, excludePrior, poolSize: pool.length, winners: winners.map((w) => w.contactId) } });
    return { roundId, roundNo, poolSize: pool.length, winners };
  });
  return { ...result, message: `第 ${result.roundNo} 轮抽好了：${result.winners.map((w) => w.name).join('、')}（从 ${result.poolSize} 人里抽 ${result.winners.length} 个）` };
}

/** 前台「已领」记一笔（谁点的、几点）；undo = 点错了撤回 */
export async function markClaimed(s: Staff, eventId: string, winnerId: string, undo = false) {
  await needReady();
  if (!/^[0-9a-f-]{36}$/i.test(winnerId)) throw new CrmError('not_found', '找不到这个中奖记录');
  const pool = getPool();
  const { rows } = await pool.query<{ display_name: string; claimed_at: Date | null }>(`SELECT display_name, claimed_at FROM event_lottery_winners WHERE id = $1 AND event_id = $2`, [winnerId, eventId]);
  const w = rows[0];
  if (!w) throw new CrmError('not_found', '找不到这个中奖记录');
  if (undo) {
    await pool.query(`UPDATE event_lottery_winners SET claimed_at = NULL, claimed_by = NULL WHERE id = $1`, [winnerId]);
    await audit(pool, s, 'lottery_unclaim', 'lottery_winner', winnerId, { before: { claimedAt: w.claimed_at } });
    return { message: `已撤回：${w.display_name} 还没领` };
  }
  if (w.claimed_at) return { message: `${w.display_name} 之前已经记过「已领」了` };
  await pool.query(`UPDATE event_lottery_winners SET claimed_at = now(), claimed_by = $2 WHERE id = $1 AND claimed_at IS NULL`, [winnerId, actor(s)]);
  await audit(pool, s, 'lottery_claim', 'lottery_winner', winnerId, {});
  return { message: `已记：${w.display_name} 领了` };
}

/** 奖品图：传上来后交给微信图片检测；通过了才上投屏。微信没检测上（测试站、没有本人微信身份）时，工作人员看过可以点"没问题"。 */
export async function submitPrizeImage(s: Staff, eventId: string, url: string) {
  await eventRow(getPool(), eventId);
  if (!(await gateReady())) return { url, state: 'pass' as const, note: null };
  const r = await submitImage(url, PRIZE_TARGET(eventId), s.contactId, { by: actor(s) });
  return { url, state: 'pending' as const, note: r.note };
}

export async function prizeImageState(eventId: string, url: string) {
  if (!(await gateReady())) return { state: 'pass', note: null };
  const { rows } = await getPool().query<{ status: string; note: string | null }>(
    `SELECT status, note FROM image_checks WHERE url = $1 AND target = $2 AND status <> 'superseded' ORDER BY created_at DESC LIMIT 1`,
    [url, PRIZE_TARGET(eventId)]
  );
  if (!rows[0]) throw new CrmError('not_found', '找不到这张奖品图，请重新传');
  return { state: rows[0].status, note: rows[0].note };
}

/** 工作人员看过奖品图，放行上投屏（只对还没检测出结果的；微信判过不通过的不让放） */
export async function passPrizeImage(s: Staff, eventId: string, url: string) {
  if (!(await gateReady())) return { state: 'pass', message: '可以上投屏了' };
  const { rows } = await getPool().query<{ id: string; status: string }>(
    `SELECT id, status FROM image_checks WHERE url = $1 AND target = $2 AND status <> 'superseded' ORDER BY created_at DESC LIMIT 1`,
    [url, PRIZE_TARGET(eventId)]
  );
  const r = rows[0];
  if (!r) throw new CrmError('not_found', '找不到这张奖品图，请重新传');
  if (r.status === 'risky' || r.status === 'rejected') throw new CrmError('bad_request', '这张图没通过微信图片检测，请换一张');
  if (r.status !== 'pass') await applyPass(r.id, actor(s));
  return { state: 'pass', message: '好的，这张奖品图可以上投屏了' };
}
