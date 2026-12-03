/**
 * 周五会「嘉宾海报」的数据（指令 133；迁移 0064）——电脑后台活动页填，服务器出图（lib/org/lecturePoster.tsx）。
 * - 嘉宾最多 6 位（指令 135；迁移 0065 把 0064 的 1–3 放宽到 1–6）：照片（过微信图片检测，image_checks.target = 'event_guest:<嘉宾 id>'）、姓名、小标签（嘉宾 / 主讲 / 主持）、分享题目。
 * - 海报上的其他字（events.poster_extra）：系列名、英文副标题、副标题、对象、联系电话、横幅文字、口号。
 * - 所有字都过钱字样检查（lib/org/money.ts，和小程序发活动页同一套）。
 * - 照片：检测没通过（risky / rejected）的不上海报；检测中（测试站 / 没拿到微信身份时会一直检测中）的照常用——
 *   这张海报只在后台由工作人员生成，照片也是工作人员自己传的，先发后管（和活动封面一样）。
 * - 迁移 0064 没跑时：读到空、保存时提示「还没开通」。
 */
import { randomUUID } from 'node:crypto';
import { getPool, withTransaction } from '@/lib/db/client';
import { CrmError } from '@/lib/crm/events';
import { audit } from '@/lib/crm/staff';
import type { Staff } from '@/lib/crm/auth';
import { moneyHit } from '@/lib/org/money';
import { gateReady, submitImage, urlStates } from './imageGate';

export const GUEST_TAGS = ['嘉宾', '主讲', '主持'] as const;
export const MAX_GUESTS = 6;
export const DEFAULT_BANNER = '火热报名中 · 扫码加入';
export const DEFAULT_SLOGAN = '连接中美资本、项目与专业服务资源';
const TARGET = (id: string) => `event_guest:${id}`;

export type PosterExtra = { title: string; series: string; titleEn: string; subtitle: string; audience: string; phone: string; banner: string; slogan: string };
export type GuestRow = { id: string; sort: number; name: string; tag: string; topic: string; photoUrl: string | null; photoState: 'none' | 'pass' | 'pending' | 'risky' | 'rejected' };
const LIMITS: Record<keyof PosterExtra, [string, number]> = {
  title: ['海报大标题', 24], series: ['系列名', 30], titleEn: ['英文副标题', 60], subtitle: ['副标题', 40], audience: ['对象', 40], phone: ['联系电话', 30], banner: ['横幅文字', 20], slogan: ['口号', 30]
};

let ready: boolean | null = null;
async function isReady(): Promise<boolean> {
  if (ready) return true;
  const { rows } = await getPool().query<{ t: string | null; c: number }>(
    `SELECT to_regclass('public.event_guests')::text AS t, (SELECT count(*)::int FROM information_schema.columns WHERE table_name = 'events' AND column_name = 'poster_extra') AS c`
  ).catch(() => ({ rows: [{ t: null, c: 0 }] }));
  ready = !!rows[0]?.t && rows[0].c > 0;
  return ready;
}
async function needReady() {
  if (!(await isReady())) throw new CrmError('bad_request', '嘉宾海报还没开通（数据库还没升级），请等上线文件跑完再用');
}
const txt = (v: unknown) => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : '');
function checkMoney(label: string, t: string) {
  const hit = t ? moneyHit(t) : null;
  if (hit) throw new CrmError('bad_request', `「${label}」里有钱的字样「${hit}」。海报上不写金额和收款方式，请改一下`);
}
async function eventExists(id: string) {
  const { rows } = await getPool().query(`SELECT 1 FROM events WHERE id = $1`, [id]).catch(() => ({ rows: [] }));
  if (!rows[0]) throw new CrmError('not_found', '找不到这场活动');
}

export function normalizeExtra(v: unknown): PosterExtra {
  const o = v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
  const out = {} as PosterExtra;
  for (const k of Object.keys(LIMITS) as (keyof PosterExtra)[]) out[k] = txt(o[k]).slice(0, LIMITS[k][1]);
  return out;
}

/** 后台读：嘉宾（含照片检测状态）＋海报上的其他字 */
export async function lectureState(eventId: string): Promise<{ ready: boolean; extra: PosterExtra; guests: GuestRow[] }> {
  if (!(await isReady())) return { ready: false, extra: normalizeExtra(null), guests: [] };
  const pool = getPool();
  const { rows: ev } = await pool.query<{ poster_extra: unknown }>(`SELECT poster_extra FROM events WHERE id = $1`, [eventId]);
  if (!ev[0]) throw new CrmError('not_found', '找不到这场活动');
  const { rows } = await pool.query<{ id: string; sort: number; name: string; tag: string; topic: string | null; photo_url: string | null }>(
    `SELECT id, sort, name, tag, topic, photo_url FROM event_guests WHERE event_kind = 'event' AND event_id = $1 ORDER BY sort, created_at`,
    [eventId]
  );
  const urls = rows.map((r) => r.photo_url).filter((u): u is string => !!u);
  const st = urls.length && (await gateReady()) ? await urlStates(urls) : new Map();
  return {
    ready: true,
    extra: normalizeExtra(ev[0].poster_extra),
    guests: rows.map((r) => ({
      id: r.id, sort: r.sort, name: r.name, tag: r.tag, topic: r.topic ?? '', photoUrl: r.photo_url,
      photoState: !r.photo_url ? 'none' : ((st.get(r.photo_url) as GuestRow['photoState'] | undefined) ?? 'pass')
    }))
  };
}

export async function saveExtra(s: Staff, eventId: string, b: Record<string, unknown>) {
  await needReady();
  await eventExists(eventId);
  const raw = b.extra && typeof b.extra === 'object' ? (b.extra as Record<string, unknown>) : b;
  for (const k of Object.keys(LIMITS) as (keyof PosterExtra)[]) {
    const v = txt(raw[k]);
    if (v.length > LIMITS[k][1]) throw new CrmError('bad_request', `「${LIMITS[k][0]}」最多 ${LIMITS[k][1]} 个字`);
    checkMoney(LIMITS[k][0], v);
  }
  const extra = normalizeExtra(raw);
  const pool = getPool();
  await pool.query(`UPDATE events SET poster_extra = $2::jsonb, updated_at = now() WHERE id = $1`, [eventId, JSON.stringify(extra)]);
  await audit(pool, s, 'event_poster_extra', 'event', eventId, { after: extra });
  return { message: '已保存海报上的字' };
}

function guestInput(b: Record<string, unknown>) {
  const name = txt(b.name);
  const tag = txt(b.tag) || '嘉宾';
  const topic = txt(b.topic);
  if (!name) throw new CrmError('bad_request', '请写嘉宾姓名');
  if (name.length > 20) throw new CrmError('bad_request', '姓名最多 20 个字');
  if (!(GUEST_TAGS as readonly string[]).includes(tag)) throw new CrmError('bad_request', '小标签只能是 嘉宾 / 主讲 / 主持');
  if (topic.length > 40) throw new CrmError('bad_request', '分享题目最多 40 个字（海报上排两行）');
  checkMoney('姓名', name);
  checkMoney('分享题目', topic);
  return { name, tag, topic: topic || null };
}

/** 嘉宾的各种操作：add / update / delete / up / down / photo（照片地址由上传接口给） */
export async function guestAction(s: Staff, eventId: string, b: Record<string, unknown>) {
  await needReady();
  await eventExists(eventId);
  const act = String(b.action ?? '');
  return withTransaction(async (db) => {
    const { rows } = await db.query<{ id: string; sort: number; name: string; photo_url: string | null }>(
      `SELECT id, sort, name, photo_url FROM event_guests WHERE event_kind = 'event' AND event_id = $1 ORDER BY sort, created_at FOR UPDATE`,
      [eventId]
    );
    const renumber = async (ids: string[]) => {
      // 按现在的顺序重新编 1..n（没有唯一约束，逐行改不会撞）
      for (let i = 0; i < ids.length; i++) await db.query(`UPDATE event_guests SET sort = $2 WHERE id = $1`, [ids[i], 1 + i]);
    };
    if (act === 'add') {
      if (rows.length >= MAX_GUESTS) throw new CrmError('bad_request', `嘉宾最多 ${MAX_GUESTS} 位，请把其余写进副标题`);
      const g = guestInput(b);
      const id = randomUUID();
      await db.query(`INSERT INTO event_guests (id, event_kind, event_id, sort, name, tag, topic, created_by) VALUES ($1, 'event', $2, $3, $4, $5, $6, $7)`,
        [id, eventId, rows.length + 1, g.name, g.tag, g.topic, s.name || s.email]);
      await audit(db, s, 'event_guest_add', 'event', eventId, { after: { id, ...g } });
      return { id, message: `已加嘉宾「${g.name}」` };
    }
    const id = String(b.id ?? '');
    const cur = rows.find((r) => r.id === id);
    if (!cur) throw new CrmError('not_found', '找不到这位嘉宾，请刷新再试');
    if (act === 'update') {
      const g = guestInput(b);
      await db.query(`UPDATE event_guests SET name = $2, tag = $3, topic = $4, updated_at = now() WHERE id = $1`, [id, g.name, g.tag, g.topic]);
      await audit(db, s, 'event_guest_update', 'event', eventId, { after: { id, ...g } });
      return { message: `已保存「${g.name}」` };
    }
    if (act === 'delete') {
      await db.query(`DELETE FROM event_guests WHERE id = $1`, [id]);
      await renumber(rows.filter((r) => r.id !== id).map((r) => r.id));
      await audit(db, s, 'event_guest_delete', 'event', eventId, { before: { id, name: cur.name } });
      return { message: `已删掉「${cur.name}」` };
    }
    if (act === 'up' || act === 'down') {
      const ids = rows.map((r) => r.id);
      const i = ids.indexOf(id);
      const j = act === 'up' ? i - 1 : i + 1;
      if (j < 0 || j >= ids.length) return { message: act === 'up' ? '已经是第一位了' : '已经是最后一位了' };
      [ids[i], ids[j]] = [ids[j], ids[i]];
      await renumber(ids);
      return { message: '已调整顺序' };
    }
    if (act === 'clear_photo') {
      await db.query(`UPDATE event_guests SET photo_url = NULL, updated_at = now() WHERE id = $1`, [id]);
      return { message: '已去掉照片（海报上画姓名首字）' };
    }
    throw new CrmError('bad_request', '请选择操作');
  });
}

/** 嘉宾照片：上传接口存好图以后调这里——记到嘉宾上、交给微信图片检测 */
export async function setGuestPhoto(s: Staff, eventId: string, guestId: string, url: string) {
  await needReady();
  const pool = getPool();
  const { rows } = await pool.query<{ name: string }>(`SELECT name FROM event_guests WHERE id = $1 AND event_kind = 'event' AND event_id = $2`, [guestId, eventId]);
  if (!rows[0]) throw new CrmError('not_found', '找不到这位嘉宾，请刷新再试');
  await pool.query(`UPDATE event_guests SET photo_url = $2, updated_at = now() WHERE id = $1`, [guestId, url]);
  let note: string | null = null;
  if (await gateReady()) note = (await submitImage(url, TARGET(guestId), s.contactId, { eventId, kind: 'event_guest' })).note;
  await audit(pool, s, 'event_guest_photo', 'event', eventId, { after: { id: guestId, url } });
  return { url, message: `已换上「${rows[0].name}」的照片`, note };
}

/** 出嘉宾海报（后台「嘉宾海报」那一块、下载都走这里） */
export async function lecturePosterPng(eventId: string): Promise<{ png: Buffer; slug: string }> {
  const pool = getPool();
  const { rows } = await pool.query<{ slug: string; title: string; starts_at: Date; ends_at: Date | null; timezone: string | null; location_name: string | null; address: string | null }>(
    `SELECT slug, title, starts_at, ends_at, timezone, location_name, address FROM events WHERE id = $1`, [eventId]
  );
  const e = rows[0];
  if (!e) throw new CrmError('not_found', '找不到这场活动');
  const st = await lectureState(eventId);
  const tz = e.timezone || 'America/Los_Angeles';
  const guests = await Promise.all(st.guests.map(async (g) => {
    let photo: Buffer | null = null;
    if (g.photoUrl && g.photoState !== 'risky' && g.photoState !== 'rejected') {
      const r = await fetch(g.photoUrl, { cache: 'no-store' }).catch(() => null);
      if (r?.ok) photo = Buffer.from(await r.arrayBuffer());
    }
    return { name: g.name, tag: g.tag, topic: g.topic, photo };
  }));
  const { wxConfigured, eventRegisterCode } = await import('./wechat');
  const qr = wxConfigured() ? await eventRegisterCode(e.slug) : await (await import('qrcode')).default.toBuffer(`SAREC-TEST:pages/event/event?slug=${e.slug}`, { margin: 1, width: 480 });
  const { renderLecturePoster, lectureDate, lecturePlace } = await import('@/lib/org/lecturePoster');
  const x = st.extra;
  const png = await renderLecturePoster({
    series: x.series, title: x.title || e.title, titleEn: x.titleEn, subtitle: x.subtitle, guests,
    banner: x.banner || DEFAULT_BANNER, audience: x.audience,
    date: lectureDate(e.starts_at, e.ends_at, tz), place: lecturePlace(e.location_name ?? '', e.address ?? ''), phone: x.phone,
    orgName: '中美房地产商会', orgEn: 'SINO-AMERICAN REAL ESTATE CHAMBER', slogan: x.slogan || DEFAULT_SLOGAN, qrCaption: '扫码报名'
  }, qr);
  return { png, slug: e.slug };
}
