/**
 * 1.7.5 主办方活动的嘉宾（指令 144 ④；迁移 0068）——小程序「发活动 / 改活动」页的嘉宾栏。
 * ------------------------------------------------------------------
 * - 和电脑后台周五会嘉宾海报同一套字段、同一套规矩（lib/crm/lecturePoster.ts）：照片、姓名（≤20）、小标签（嘉宾 / 主讲 / 主持）、
 *   分享题目（≤40，海报上两行内），最多 6 位。存在同一张 event_guests 表里，event_kind = 'org_event'。
 * - 照片：小程序先传（POST /api/v1/org/guest-photo）拿照片编号，发布 / 改活动时连同嘉宾整份交上来。
 *   照片过微信图片检测（image_checks，target = 'org_guest:<照片 id>'，和头像、自己的海报同一套）；不通过（risky / rejected）的不上海报，
 *   发布时也拦；检测中（测试站没有微信密钥时一直检测中）照常用——和「自己的海报」一样先发后管。
 * - 文字过钱字样检查（lib/org/money.ts）和禁用字；整段交微信文字检测（service.ts 里和活动名称一起查）。
 * - 老包（1.7.4）不带 guests：一律不动。带了 guests（数组，可以是空的 = 清空）才整份替换。
 * - 有嘉宾时海报用嘉宾海报版式（照东哥 11 号海报的结构，lib/org/lecturePoster.tsx），见 posterRender.eventPosterPng。
 * - 迁移 0068 没跑时：读到空、小程序不出嘉宾栏（templates 接口给 guestsOn = false）；带了非空的嘉宾就提示「还没开通」。
 */
import { randomUUID } from 'node:crypto';
import { put } from '@vercel/blob';
import sharp from 'sharp';
import { getPool } from '@/lib/db/client';
import { CrmError } from '@/lib/crm/events';
import { BLOB_PREFIX } from '@/lib/crm/photos';
import { submitImage, urlStates } from '@/lib/crm/imageGate';
import type { Db } from '@/lib/crm/profile';
import { moneyHit } from './money';
import { bannedWord } from './texts';
import { ownPublicUrl } from './posterOwn';

export const ORG_GUEST_TAGS = ['嘉宾', '主讲', '主持'] as const;
export const MAX_ORG_GUESTS = 6;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PHOTO_IN_URL = /\/org-guest\/([0-9a-f-]{36})\.jpg/i;

export type OrgGuestIn = { name: string; tag: string; topic: string | null; photoUrl: string | null };
export type OrgGuestOut = { id: string; name: string; tag: string; topic: string; photo: string | null; photoUrl: string | null; photoState: 'none' | 'pass' | 'pending' | 'risky' | 'rejected' };

let ready: boolean | null = null;
/** 迁移 0064 + 0068 跑过没有。只缓存"跑过了"（迁移跑完不用重新部署） */
export async function orgGuestsReady(db: Db = getPool()): Promise<boolean> {
  if (ready) return true;
  const { rows } = await db.query<{ a: string | null; b: string | null }>(
    `SELECT to_regclass('public.event_guests')::text AS a, to_regclass('public.org_guest_photos')::text AS b`
  ).catch(() => ({ rows: [{ a: null, b: null }] }));
  ready = !!rows[0]?.a && !!rows[0]?.b;
  return ready;
}

const txt = (v: unknown) => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : '');

/** 传一张嘉宾照片：压到 900 宽以内存图片存储，交微信图片检测。返回照片编号（发布时带上）和给小程序显示的地址 */
export async function uploadGuestPhoto(contactId: string, f: { file: Buffer; org?: string | null }, base: string) {
  if (!(await orgGuestsReady())) throw new CrmError('bad_request', '嘉宾栏还没开通（数据库还没升级），请稍后再试');
  const { myOrgs } = await import('./service');
  const orgs = await myOrgs(contactId);
  const m = f.org ? orgs.find((o) => o.id === f.org) : orgs[0];
  if (!m) throw new CrmError('forbidden', '您还不是开通的主办方');
  if (m.status !== 'active') throw new CrmError('forbidden', '主办方已停用，不能传照片');
  if (!process.env.BLOB_READ_WRITE_TOKEN) throw new CrmError('storage_unconfigured', '图片存储还没有配置');
  const meta = await sharp(f.file, { failOn: 'none' }).metadata().catch(() => null);
  if (!meta?.width || !meta?.height) throw new CrmError('bad_request', '这不是能识别的图片，请换一张（JPG / PNG）');
  if (Math.min(meta.width, meta.height) < 200) throw new CrmError('bad_request', '照片太小，请换一张清楚一点的（短边至少 200 像素）');
  const { data, info } = await sharp(f.file, { failOn: 'none' }).rotate().resize({ width: 900, height: 1200, fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 86, mozjpeg: true }).toBuffer({ resolveWithObject: true });
  const id = randomUUID();
  const r = await put(`${BLOB_PREFIX}/org-guest/${id}.jpg`, data, { access: 'public', contentType: 'image/jpeg', addRandomSuffix: false });
  await getPool().query(`INSERT INTO org_guest_photos (id, contact_id, organizer_id, url, width, height) VALUES ($1, $2, $3, $4, $5, $6)`, [id, contactId, m.id, r.url, info.width, info.height]);
  await submitImage(r.url, `org_guest:${id}`, contactId).catch((e) => console.error('[guest-photo] 检测没交上', e instanceof Error ? e.message : ''));
  return { photo: id, url: ownPublicUrl(base, r.url) };
}

/**
 * 发布 / 改活动带来的 guests。不是数组（老包没带）→ undefined（不动）。
 * 每位：{ name, tag?, topic?, photo? }（photo = 上传给的照片编号，或改活动时读回来的地址；空 = 没照片，海报上画姓名首字）。
 */
export async function cleanGuests(raw: unknown, contactId: string, organizerId: string, db: Db = getPool()): Promise<OrgGuestIn[] | undefined> {
  if (!Array.isArray(raw)) return undefined;
  if (raw.length > MAX_ORG_GUESTS) throw new CrmError('bad_request', `嘉宾最多 ${MAX_ORG_GUESTS} 位`);
  if (raw.length && !(await orgGuestsReady(db))) throw new CrmError('bad_request', '嘉宾栏还没开通（数据库还没升级），请先不填嘉宾');
  const out: OrgGuestIn[] = [];
  for (let i = 0; i < raw.length; i++) {
    const g = raw[i] && typeof raw[i] === 'object' ? (raw[i] as Record<string, unknown>) : {};
    const who = `第 ${i + 1} 位嘉宾`;
    const name = txt(g.name);
    const tag = txt(g.tag) || '嘉宾';
    const topic = txt(g.topic);
    if (!name) throw new CrmError('bad_request', `${who}还没写姓名（不要这位就点「删掉」）`);
    if (name.length > 20) throw new CrmError('bad_request', `${who}的姓名最多 20 个字`);
    if (!(ORG_GUEST_TAGS as readonly string[]).includes(tag)) throw new CrmError('bad_request', '嘉宾的小标签只能是 嘉宾 / 主讲 / 主持');
    if (topic.length > 40) throw new CrmError('bad_request', `${who}的题目最多 40 个字（海报上排两行）`);
    for (const [label, v] of [['姓名', name], ['题目', topic]] as const) {
      const hit = v ? moneyHit(v) : null;
      if (hit) throw new CrmError('bad_request', `${who}的${label}里有「${hit}」。小程序和海报上不写费用数字、交费方式和账号，请删掉这几个字`);
    }
    const bad = bannedWord(`${name} ${topic}`);
    if (bad) throw new CrmError('bad_request', `${who}里有不能用的字「${bad}」，请改一下`);
    out.push({ name, tag, topic: topic || null, photoUrl: await photoUrlOf(g.photo, contactId, organizerId, who, db) });
  }
  return out;
}

async function photoUrlOf(raw: unknown, contactId: string, organizerId: string, who: string, db: Db): Promise<string | null> {
  const v = typeof raw === 'string' ? raw.trim() : '';
  if (!v) return null;
  const id = UUID.test(v) ? v : PHOTO_IN_URL.exec(v)?.[1] ?? '';
  const { rows } = id ? await db.query<{ url: string; contact_id: string; organizer_id: string | null }>(`SELECT url, contact_id, organizer_id FROM org_guest_photos WHERE id = $1`, [id]) : { rows: [] };
  const p = rows[0];
  if (!p || (p.organizer_id !== organizerId && p.contact_id !== contactId)) throw new CrmError('bad_request', `${who}的照片找不到了，请重新选一张`);
  const st = (await urlStates([p.url]).catch(() => new Map())).get(p.url);
  if (st === 'risky' || st === 'rejected') throw new CrmError('bad_request', `${who}的照片没通过微信的图片检测，请换一张`);
  return p.url;
}

/** 这场活动现在的嘉宾（按顺序） */
export async function orgGuests(eventId: string, base = '', db: Db = getPool()): Promise<OrgGuestOut[]> {
  if (!(await orgGuestsReady(db))) return [];
  const { rows } = await db.query<{ id: string; name: string; tag: string; topic: string | null; photo_url: string | null }>(
    `SELECT id, name, tag, topic, photo_url FROM event_guests WHERE event_kind = 'org_event' AND event_id = $1 ORDER BY sort, created_at`, [eventId]
  );
  const urls = rows.map((r) => r.photo_url).filter((u): u is string => !!u);
  const st = urls.length ? await urlStates(urls).catch(() => new Map()) : new Map();
  return rows.map((r) => ({
    id: r.id, name: r.name, tag: r.tag, topic: r.topic ?? '',
    photo: r.photo_url ? PHOTO_IN_URL.exec(r.photo_url)?.[1] ?? null : null,
    photoUrl: r.photo_url ? ownPublicUrl(base, r.photo_url) : null,
    photoState: !r.photo_url ? 'none' : ((st.get(r.photo_url) as OrgGuestOut['photoState'] | undefined) ?? 'pass')
  }));
}

/** 和现在存的比，有没有变（决定要不要重查文字、提示旧海报过时） */
export function guestsDiffer(next: OrgGuestIn[], cur: OrgGuestOut[], rawUrls: (string | null)[]): boolean {
  if (next.length !== cur.length) return true;
  return next.some((g, i) => g.name !== cur[i].name || g.tag !== cur[i].tag || (g.topic ?? '') !== cur[i].topic || (g.photoUrl ?? null) !== (rawUrls[i] ?? null));
}

/** 存的原始照片地址（图片存储地址，不是给小程序的 /files/ 地址） */
export async function rawPhotoUrls(eventId: string, db: Db = getPool()): Promise<(string | null)[]> {
  if (!(await orgGuestsReady(db))) return [];
  const { rows } = await db.query<{ photo_url: string | null }>(`SELECT photo_url FROM event_guests WHERE event_kind = 'org_event' AND event_id = $1 ORDER BY sort, created_at`, [eventId]);
  return rows.map((r) => r.photo_url);
}

/** 整份替换这场活动的嘉宾 */
export async function saveOrgGuests(db: Db, eventId: string, list: OrgGuestIn[], by: string): Promise<void> {
  if (!(await orgGuestsReady(db))) return;
  await db.query(`DELETE FROM event_guests WHERE event_kind = 'org_event' AND event_id = $1`, [eventId]);
  for (let i = 0; i < list.length; i++) {
    const g = list[i];
    await db.query(
      `INSERT INTO event_guests (event_kind, event_id, sort, name, tag, topic, photo_url, created_by) VALUES ('org_event', $1, $2, $3, $4, $5, $6, $7)`,
      [eventId, i + 1, g.name, g.tag, g.topic, g.photoUrl, by]
    );
  }
}

/** 文字检测用：嘉宾姓名＋题目拼成一段 */
export const guestsText = (list: OrgGuestIn[] | undefined) => (list ?? []).map((g) => [g.name, g.topic].filter(Boolean).join(' ')).join('\n');

/** 出海报用：嘉宾＋照片（检测没通过的不用） */
export async function guestsForPoster(eventId: string, db: Db = getPool()): Promise<{ name: string; tag: string; topic: string; photo: Buffer | null }[]> {
  if (!(await orgGuestsReady(db))) return [];
  const { rows } = await db.query<{ name: string; tag: string; topic: string | null; photo_url: string | null }>(
    `SELECT name, tag, topic, photo_url FROM event_guests WHERE event_kind = 'org_event' AND event_id = $1 ORDER BY sort, created_at`, [eventId]
  );
  const urls = rows.map((r) => r.photo_url).filter((u): u is string => !!u);
  const st = urls.length ? await urlStates(urls).catch(() => new Map()) : new Map();
  return Promise.all(rows.map(async (r) => {
    let photo: Buffer | null = null;
    const s = r.photo_url ? st.get(r.photo_url) : null;
    if (r.photo_url && s !== 'risky' && s !== 'rejected') {
      const res = await fetch(r.photo_url, { cache: 'no-store' }).catch(() => null);
      if (res?.ok) photo = Buffer.from(await res.arrayBuffer());
    }
    return { name: r.name, tag: r.tag, topic: r.topic ?? '', photo };
  }));
}

/** 有没有嘉宾（posterData 决定要不要给服务器成品海报地址） */
export async function hasOrgGuests(eventId: string, db: Db = getPool()): Promise<boolean> {
  if (!(await orgGuestsReady(db))) return false;
  const { rows } = await db.query(`SELECT 1 FROM event_guests WHERE event_kind = 'org_event' AND event_id = $1 LIMIT 1`, [eventId]);
  return !!rows[0];
}
