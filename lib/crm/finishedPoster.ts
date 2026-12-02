/**
 * 活动「成品海报」（指令 136；迁移 0066）。东哥原话：上传一张竖版成品图，小程序活动详情页顶部整张原样显示，不裁切、不叠加任何文字和二维码；
 * 设了成品海报后，邀请海报和转发卡片也直接用这张图（转发卡片取上半部分）。没传的活动保持现在的逻辑不变。
 * - 只收竖版（高 > 宽）；太大自动压缩（宽最多 1440，按原比例），不裁切、不改比例。
 * - 另外按 5:4 裁好上半部分一张，给转发卡片用。
 * - 过微信图片检测（image_checks.target = 'event_poster:<活动 id>'）；没通过（risky / rejected）的不用，回到原逻辑；
 *   检测中照常用（工作人员自己传的，先发后管，和活动封面、嘉宾照片一样）。
 * - 「本图含 AI 生成内容」勾选只记下来、提醒工作人员图上要自带标识；我们不在图上叠任何东西。
 * - 迁移 0066 没跑时：读到「没有」，一切照旧。
 */
import { randomUUID } from 'node:crypto';
import { put } from '@vercel/blob';
import sharp from 'sharp';
import { getPool } from '@/lib/db/client';
import { CrmError } from '@/lib/crm/events';
import { audit } from '@/lib/crm/staff';
import type { Staff } from '@/lib/crm/auth';
import { BLOB_PREFIX, blobConfigured } from './photos';
import { gateReady, submitImage, urlStates } from './imageGate';

const TARGET = (eventId: string) => `event_poster:${eventId}`;
const MAX_W = 1440;

let ready: boolean | null = null;
async function isReady(): Promise<boolean> {
  if (ready) return true;
  const { rows } = await getPool().query<{ c: number }>(
    `SELECT count(*)::int AS c FROM information_schema.columns WHERE table_name = 'events' AND column_name = 'finished_poster_url'`
  ).catch(() => ({ rows: [{ c: 0 }] }));
  ready = (rows[0]?.c ?? 0) > 0;
  return ready;
}

export type FinishedPoster = { url: string; shareUrl: string; ai: boolean; at: string | null; state: 'pass' | 'pending' | 'risky' | 'rejected' | 'none' };

/** 后台看：这场有没有成品海报（含检测状态）；没有返回 null */
export async function finishedState(eventId: string): Promise<{ ready: boolean; poster: FinishedPoster | null }> {
  if (!(await isReady())) return { ready: false, poster: null };
  const { rows } = await getPool().query<{ u: string | null; s: string | null; ai: boolean | null; at: Date | null }>(
    `SELECT finished_poster_url AS u, finished_share_url AS s, finished_poster_ai AS ai, finished_poster_at AS at FROM events WHERE id = $1`, [eventId]
  );
  if (!rows[0]) throw new CrmError('not_found', '找不到这场活动');
  const r = rows[0];
  if (!r.u || !r.s) return { ready: true, poster: null };
  const st = (await gateReady()) ? await urlStates([r.u]) : new Map();
  return { ready: true, poster: { url: r.u, shareUrl: r.s, ai: !!r.ai, at: r.at ? new Date(r.at).toISOString() : null, state: (st.get(r.u) as FinishedPoster['state'] | undefined) ?? 'pass' } };
}

/** 小程序 / 邀请海报用：按活动 slug 取能用的成品海报（没传、没跑迁移、检测没通过 → null，一切照旧） */
export async function activeFinished(slug: string): Promise<{ url: string; shareUrl: string; at: string } | null> {
  if (!(await isReady())) return null;
  const { rows } = await getPool().query<{ u: string | null; s: string | null; at: Date | null }>(
    `SELECT finished_poster_url AS u, finished_share_url AS s, finished_poster_at AS at FROM events WHERE slug = $1`, [slug]
  ).catch(() => ({ rows: [] as { u: string | null; s: string | null; at: Date | null }[] }));
  const r = rows[0];
  if (!r?.u || !r.s) return null;
  if (await gateReady()) {
    const st = (await urlStates([r.u])).get(r.u);
    if (st === 'risky' || st === 'rejected') return null;
  }
  return { url: r.u, shareUrl: r.s, at: r.at ? new Date(r.at).toISOString() : '' };
}

/** 处理上传的图：只收竖版；宽最多 1440 按原比例压缩（不裁切）；另裁上半部分 5:4 给转发卡片 */
export async function processFinished(input: Buffer): Promise<{ full: Buffer; share: Buffer; w: number; h: number }> {
  let upright: Buffer;
  try {
    upright = await sharp(input, { failOn: 'none' }).rotate().toBuffer();
  } catch {
    throw new CrmError('bad_request', '这张图打不开，请换一张 JPG / PNG');
  }
  const m = await sharp(upright).metadata();
  const w = m.width ?? 0;
  const h = m.height ?? 0;
  if (!w || !h) throw new CrmError('bad_request', '这张图打不开，请换一张 JPG / PNG');
  if (h <= w) throw new CrmError('bad_request', `只收竖版成品图（高要大于宽）。这张是 ${w}×${h}`);
  if (w < 600) throw new CrmError('bad_request', `图太小了（${w}×${h}），宽至少 600，建议 1080×1920`);
  // 太大自动压缩：宽最多 1440，按原比例缩，不裁切
  const full = await sharp(upright).resize({ width: Math.min(w, MAX_W), withoutEnlargement: true }).flatten({ background: '#FFFFFF' }).jpeg({ quality: 88, mozjpeg: true }).toBuffer();
  // 转发卡片：上半部分按 5:4 裁好（宽 = 原宽，高 = 宽 × 4/5，从最上面开始）
  const fm = await sharp(full).metadata();
  const fw = fm.width ?? Math.min(w, MAX_W);
  const share = await sharp(full).extract({ left: 0, top: 0, width: fw, height: Math.round((fw * 4) / 5) }).resize(1000, 800).jpeg({ quality: 86, mozjpeg: true }).toBuffer();
  return { full, share, w: fw, h: fm.height ?? 0 };
}

/** 上传 / 替换成品海报 */
export async function uploadFinished(s: Staff, eventId: string, input: Buffer, ai: boolean) {
  if (!(await isReady())) throw new CrmError('bad_request', '成品海报还没开通（数据库还没升级），请等上线文件跑完再用');
  if (!blobConfigured()) throw new CrmError('storage_unconfigured', '图片存储还没有配置');
  const pool = getPool();
  const { rows: ev } = await pool.query<{ id: string }>(`SELECT id FROM events WHERE id = $1`, [eventId]);
  if (!ev[0]) throw new CrmError('not_found', '找不到这场活动');
  const { full, share, w: fw, h: fh } = await processFinished(input);
  const id = randomUUID();
  const opt = { access: 'public' as const, contentType: 'image/jpeg', addRandomSuffix: false };
  const [a, b] = await Promise.all([
    put(`${BLOB_PREFIX}/finished-poster/${eventId}/${id}.jpg`, full, opt),
    put(`${BLOB_PREFIX}/finished-poster/${eventId}/${id}-share.jpg`, share, opt)
  ]);
  await pool.query(
    `UPDATE events SET finished_poster_url = $2, finished_share_url = $3, finished_poster_ai = $4, finished_poster_at = now(), updated_at = now() WHERE id = $1`,
    [eventId, a.url, b.url, ai]
  );
  let note: string | null = null;
  if (await gateReady()) note = (await submitImage(a.url, TARGET(eventId), s.contactId, { eventId, kind: 'finished_poster', ai })).note;
  await audit(pool, s, 'event_finished_poster', 'event', eventId, { after: { url: a.url, ai, w: fw, h: fh } });
  return { message: '已换上成品海报。小程序活动页、邀请海报、转发卡片都会用这张', note, url: a.url, shareUrl: b.url };
}

/** 改「本图含 AI 生成内容」勾选 */
export async function setFinishedAi(s: Staff, eventId: string, ai: boolean) {
  if (!(await isReady())) throw new CrmError('bad_request', '成品海报还没开通');
  const pool = getPool();
  await pool.query(`UPDATE events SET finished_poster_ai = $2, updated_at = now() WHERE id = $1 AND finished_poster_url IS NOT NULL`, [eventId, ai]);
  await audit(pool, s, 'event_finished_poster_ai', 'event', eventId, { after: { ai } });
  return { message: ai ? '已记下：本图含 AI 生成内容' : '已记下：本图不含 AI 生成内容' };
}

/** 删掉成品海报：回到原来的逻辑 */
export async function removeFinished(s: Staff, eventId: string) {
  if (!(await isReady())) throw new CrmError('bad_request', '成品海报还没开通');
  const pool = getPool();
  await pool.query(`UPDATE events SET finished_poster_url = NULL, finished_share_url = NULL, finished_poster_ai = NULL, finished_poster_at = NULL, updated_at = now() WHERE id = $1`, [eventId]);
  await audit(pool, s, 'event_finished_poster_remove', 'event', eventId, {});
  return { message: '已删掉成品海报，小程序回到原来的样子' };
}
