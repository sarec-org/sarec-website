/**
 * 指令 103 / 104「讲座课件」：每场讲座的课件挂到活动上，大家能看、能下、能转发。
 * - 课件就是 chamber_docs 里挂了 event_id 的那份（后台「内容 › 商会资料」同一张表），默认所有人能看能下（audience = all），
 *   每份保留「仅会员看完整版」开关（audience = members，口径不变：注册用户看前几页、不给 PDF）。
 * - 1.7.2（迁移 0057）：原稿 / 手机版 / 小程序码 / 渠道 / 上传时间记在 lecture_slides（每份一行，资料删了自动删）；
 *   chamber_docs.pdf_url = 手机版（压缩过、最后加了扫码页），原稿留给电脑下载。
 *   1.7.1 时这些存在 crm_settings.doc_files / slides_skip，0057 已搬进新表；旧键留底不删，代码不再读写。
 *   （0057 还没跑的库：读的时候退回读旧键，不报错；写要等 0057 跑完。）
 * - 小程序码用渠道码那一套：channels 表一条「课件·标题」（note = doc:<id>），码进这份课件页并带 channel，扫码人数在「渠道码」里看。
 *   测试站没配微信时出测试码（SAREC-TEST:…），和渠道码一样。
 * - 讲座结束 2 小时后、14 天内还没挂课件 → 工作台「今天」出「上传这场的课件」；点「这场没有课件」记在 lecture_slides_skips，不再提醒。
 * - 上传后看板自动出「11/27 讲座课件已上传 · 可下载」（board.ts 的 docs_new，7 天后撤，后台看板开关能关）。
 * - 1.7.2 指令 105-3：课件公开后给这场报了名 / 签到、并订阅了「讲座后把课件发给我」（event_reminder_subs.kind = slides）的人发一次订阅消息，
 *   见 ./slidesNotify.ts。
 */
import { randomUUID } from 'node:crypto';
import { del, list, put } from '@vercel/blob';
import QRCode from 'qrcode';
import { getPool, withTransaction } from '@/lib/db/client';
import { CrmError } from '@/lib/crm/events';
import { getSetting } from '@/lib/crm/orders';
import { BLOB_PREFIX, blobConfigured } from '@/lib/crm/photos';
import { createChannel } from '@/lib/crm/channels';
import { wxConfigured } from '@/lib/crm/wechat';
import type { Staff } from '@/lib/crm/auth';
import { processPdf, siteFileUrl, type DocRow } from './service';
import { appendQrPage, mobilePdf } from './lecturePdf';
import { hiddenSlidesSql, noPublicSlidesSql } from './lectureSql';

/** 1.7.1 的旧存法（0057 搬完后只在新表还没建时退回去读） */
export const FILES_KEY = 'doc_files';
export const SKIP_KEY = 'slides_skip';
export type DocFiles = { full?: string; fullBytes?: number; mobile?: string; mobileBytes?: number; qr?: string; channel?: string; at?: string; by?: string; compressed?: boolean };
const TZ = 'America/Los_Angeles';
/** 表还没建（0057 没跑） */
const noTable = (e: unknown) => (e as { code?: string })?.code === '42P01';

type FileRow = { doc_id: string; full_url: string | null; full_bytes: string | null; mobile_url: string | null; mobile_bytes: string | null; qr_url: string | null; channel_code: string | null; uploaded_at: Date | null; uploaded_by: string | null; compressed: boolean };
const toFiles = (r: FileRow): DocFiles => ({
  full: r.full_url ?? undefined, fullBytes: r.full_bytes == null ? undefined : Number(r.full_bytes),
  mobile: r.mobile_url ?? undefined, mobileBytes: r.mobile_bytes == null ? undefined : Number(r.mobile_bytes),
  qr: r.qr_url ?? undefined, channel: r.channel_code ?? undefined, at: r.uploaded_at ? new Date(r.uploaded_at).toISOString() : undefined,
  by: r.uploaded_by ?? undefined, compressed: r.compressed
});
async function legacyFiles(): Promise<Record<string, DocFiles>> {
  const v = await getSetting<Record<string, DocFiles>>(getPool(), FILES_KEY, {});
  return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
}

export async function docFilesAll(): Promise<Record<string, DocFiles>> {
  try {
    const { rows } = await getPool().query<FileRow>(`SELECT * FROM lecture_slides`);
    return Object.fromEntries(rows.map((r) => [r.doc_id, toFiles(r)]));
  } catch (e) {
    if (noTable(e)) return legacyFiles();
    throw e;
  }
}
export async function docFiles(id: string): Promise<DocFiles> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return {};
  try {
    const { rows } = await getPool().query<FileRow>(`SELECT * FROM lecture_slides WHERE doc_id = $1`, [id]);
    return rows[0] ? toFiles(rows[0]) : {};
  } catch (e) {
    if (noTable(e)) return (await legacyFiles())[id] ?? {};
    throw e;
  }
}
/** 写一份课件的记录：只改传进来的字段，其余保留（资料删了，这行跟着删：外键 ON DELETE CASCADE） */
async function setDocFiles(id: string, patch: DocFiles, by: string) {
  await getPool().query(
    `INSERT INTO lecture_slides (doc_id, full_url, full_bytes, mobile_url, mobile_bytes, compressed, qr_url, channel_code, uploaded_at, uploaded_by)
     VALUES ($1, $2, $3, $4, $5, COALESCE($6, false), $7, $8, $9, $10)
     ON CONFLICT (doc_id) DO UPDATE SET
       full_url = COALESCE(EXCLUDED.full_url, lecture_slides.full_url),
       full_bytes = COALESCE(EXCLUDED.full_bytes, lecture_slides.full_bytes),
       mobile_url = COALESCE(EXCLUDED.mobile_url, lecture_slides.mobile_url),
       mobile_bytes = COALESCE(EXCLUDED.mobile_bytes, lecture_slides.mobile_bytes),
       compressed = COALESCE($6, lecture_slides.compressed),
       qr_url = COALESCE(EXCLUDED.qr_url, lecture_slides.qr_url),
       channel_code = COALESCE(EXCLUDED.channel_code, lecture_slides.channel_code),
       uploaded_at = COALESCE(EXCLUDED.uploaded_at, lecture_slides.uploaded_at),
       uploaded_by = COALESCE(EXCLUDED.uploaded_by, lecture_slides.uploaded_by),
       updated_at = now()`,
    [id, patch.full ?? null, patch.fullBytes ?? null, patch.mobile ?? null, patch.mobileBytes ?? null, typeof patch.compressed === 'boolean' ? patch.compressed : null,
     patch.qr ?? null, patch.channel ?? null, patch.at ?? null, patch.at ? by : null]
  );
}

/** 点过「这场没有课件」的活动 id */
async function skippedEvents(): Promise<string[]> {
  try {
    const { rows } = await getPool().query<{ id: string }>(`SELECT event_id::text AS id FROM lecture_slides_skips`);
    return rows.map((r) => r.id);
  } catch (e) {
    if (!noTable(e)) throw e;
    const v = await getSetting<string[]>(getPool(), SKIP_KEY, []);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  }
}

const cut = (s: string, n: number) => (Array.from(s).length > n ? Array.from(s).slice(0, n - 1).join('') + '…' : s);
export const md = (d: Date | string) => new Intl.DateTimeFormat('en-US', { timeZone: TZ, month: 'numeric', day: 'numeric' }).format(new Date(d));
/** 转发卡片 / 文件名：「课件｜讲座名」 */
export const shareTitleFor = (eventTitle: string) => `课件｜${cut(eventTitle.trim(), 30)}`;

type Ev = { id: string; slug: string; title: string; starts_at: Date; ends_at: Date | null; event_status: string };
async function eventById(id: string): Promise<Ev> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new CrmError('not_found', '找不到这场活动');
  const { rows } = await getPool().query<Ev>(`SELECT id, slug, title, starts_at, ends_at, event_status FROM events WHERE id = $1`, [id]);
  if (!rows[0]) throw new CrmError('not_found', '找不到这场活动');
  return rows[0];
}
const endOf = (e: Pick<Ev, 'starts_at' | 'ends_at'>) => e.ends_at ?? new Date(new Date(e.starts_at).getTime() + 2 * 3600_000);

// ── 小程序码（渠道码那一套） ─────────────────────────────────────────
async function channelFor(doc: Pick<DocRow, 'id' | 'title'>, actor: string): Promise<string> {
  const note = `doc:${doc.id}`;
  const { rows } = await getPool().query<{ code: string }>(`SELECT code FROM channels WHERE note = $1 ORDER BY id LIMIT 1`, [note]);
  if (rows[0]) return rows[0].code;
  return (await createChannel(actor, { name: cut(`课件·${doc.title.replace(/^课件｜/, '')}`, 60), kind: 'other', note })).code;
}
export function docCodePath(slug: string, channel: string) {
  return `pages/doc/doc?slug=${encodeURIComponent(slug)}&channel=${channel}`;
}
async function docCodePng(slug: string, channel: string): Promise<Buffer> {
  const p = docCodePath(slug, channel);
  if (!wxConfigured()) return QRCode.toBuffer(`SAREC-TEST:${p}`, { margin: 1, width: 900 });
  const { miniProgramPathCode } = await import('@/lib/crm/wechat');
  return miniProgramPathCode(p, `doc ${channel}`);
}
/** 这份课件的小程序码（PNG）：有存的直接给；没有现生成并存起来 */
export async function ensureQr(doc: Pick<DocRow, 'id' | 'slug' | 'title'>, actor: string): Promise<{ png: Buffer; url: string | null; channel: string }> {
  const f = await docFiles(doc.id);
  const channel = f.channel || (await channelFor(doc, actor));
  if (f.qr && f.channel === channel) {
    const r = await fetch(f.qr).catch(() => null);
    if (r?.ok) return { png: Buffer.from(await r.arrayBuffer()), url: f.qr, channel };
  }
  const png = await docCodePng(doc.slug, channel);
  let url: string | null = null;
  if (blobConfigured()) {
    url = (await put(`${BLOB_PREFIX}/docs/${doc.id}/qr-${channel}.png`, png, { access: 'public', contentType: 'image/png', addRandomSuffix: true })).url;
    await setDocFiles(doc.id, { qr: url, channel }, actor);
  }
  return { png, url, channel };
}

// ── 课件 PDF 加工：原稿留着 → 手机版（压图）→ 最后加扫码页 → 逐页转图 ───────────
/** 1.7.4 手机上传分步进度：mobile 转手机版 → qr 加小程序码页 → pages 逐页整理（done / total）→ publish 公开并通知 */
export type SlidesStage = { stage: 'mobile' | 'qr' | 'pages' | 'publish'; done?: number; total?: number };
type OnStage = (s: SlidesStage) => unknown;
const report = async (on: OnStage | undefined, s: SlidesStage) => { if (on) await Promise.resolve(on(s)).catch(() => undefined); };

export async function processLecture(doc: DocRow, pdf: Buffer, fullUrl: string, actor: string, eventTitle: string, onStage?: OnStage) {
  const notes: string[] = [];
  await report(onStage, { stage: 'mobile' });
  const m = await mobilePdf(pdf).catch(() => ({ buf: pdf, compressed: false, images: 0 }));
  let mobile = m.buf;
  if (m.compressed) notes.push(`手机版已压到 ${(mobile.length / 1048576).toFixed(1)} MB（原稿 ${(pdf.length / 1048576).toFixed(1)} MB 留给电脑下载）`);
  await report(onStage, { stage: 'qr' });
  try {
    const qr = await ensureQr(doc, actor);
    mobile = await appendQrPage(mobile, qr.png, eventTitle);
    notes.push('最后加了一页「扫码下载本场课件」');
  } catch (e) {
    console.error('[slides] qr page', e instanceof Error ? e.message : 'error');
    notes.push('扫码页没加上（小程序码暂时生成不了），课件本身照常');
  }
  const mobileUrl = (await put(`${BLOB_PREFIX}/docs/${doc.id}/${randomUUID().slice(0, 8)}-mobile.pdf`, mobile, { access: 'public', contentType: 'application/pdf', addRandomSuffix: false })).url;
  // 逐页整理：每 3 页记一次进度（最后一页也记），不每页都写库
  const out = await processPdf(doc.id, mobile, mobileUrl, onStage ? (k, n) => (k === n || k % 3 === 0 ? report(onStage, { stage: 'pages', done: k, total: n }) : undefined) : undefined);
  await setDocFiles(doc.id, { full: fullUrl, fullBytes: pdf.length, mobile: mobileUrl, mobileBytes: mobile.length, at: new Date().toISOString(), compressed: m.compressed }, actor);
  return { doc: out, notes };
}

// ── 手机分块上传（函数请求体限 4.5MB；每块 ≤ 3.5MB 先存图片存储，传完拼起来） ─────────
const UP_RE = /^[a-z0-9]{16,32}$/;
const MAX_PARTS = 24;
export async function putChunk(up: string, i: number, buf: Buffer) {
  if (!UP_RE.test(up) || !Number.isInteger(i) || i < 0 || i >= MAX_PARTS) throw new CrmError('bad_request', '上传编号不对，请重新选文件');
  if (!buf.length || buf.length > 3.6 * 1024 * 1024) throw new CrmError('bad_request', '这一段太大了，请更新小程序后再传');
  if (!blobConfigured()) throw new CrmError('storage_unconfigured', '图片存储还没有配置');
  await put(`${BLOB_PREFIX}/docs/tmp/${up}/${String(i).padStart(3, '0')}`, buf, { access: 'public', contentType: 'application/octet-stream', addRandomSuffix: false });
}
export async function joinChunks(up: string, parts: number): Promise<Buffer> {
  if (!UP_RE.test(up) || !Number.isInteger(parts) || parts < 1 || parts > MAX_PARTS) throw new CrmError('bad_request', '上传编号不对，请重新选文件');
  const { blobs } = await list({ prefix: `${BLOB_PREFIX}/docs/tmp/${up}/`, limit: 100 });
  const byName = new Map(blobs.map((b) => [b.pathname.split('/').pop()!, b.url]));
  const bufs: Buffer[] = [];
  for (let i = 0; i < parts; i++) {
    const u = byName.get(String(i).padStart(3, '0'));
    if (!u) throw new CrmError('bad_request', `第 ${i + 1} 段没传上，请重新传`);
    const r = await fetch(u, { cache: 'no-store' });
    if (!r.ok) throw new CrmError('bad_request', `第 ${i + 1} 段取不到，请重新传`);
    bufs.push(Buffer.from(await r.arrayBuffer()));
  }
  del(blobs.map((b) => b.url)).catch(() => undefined);
  return Buffer.concat(bufs);
}

export function isPdf(buf: Buffer) {
  return buf.length > 5 && buf.subarray(0, 5).toString('latin1') === '%PDF-';
}
export function pptHint(name: string): string | null {
  return /\.(pptx?|key|potx?)$/i.test(name) ? '这是 PPT：请先另存为 PDF 再传（Mac 上用桌面的『双击我_PPT转PDF』，或 PowerPoint「文件 › 导出 › PDF」）。' : null;
}

// ── 活动页「传课件」 ───────────────────────────────────────────────
/** 指令 141：一场最多几份课件 */
export const MAX_SLIDES = 10;
export type SlideItem = { id: string; slug: string; title: string; isPublic: boolean; audience: 'all' | 'members'; pageCount: number; pdfBytes: number | null; fullBytes: number | null; qrUrl: string | null; pdfUrl: string | null; fullUrl: string | null; redFlags: DocRow['red_flags']; textReadable: boolean | null; createdAt: string };
export async function eventSlides(eventId: string, base: string) {
  const e = await eventById(eventId);
  // 指令 141：一场多份，按 sort_order（后台能上移 / 下移）再按上传时间排；老数据 sort_order 都是 0，顺序和以前一样
  const { rows } = await getPool().query<DocRow>(`SELECT * FROM chamber_docs WHERE event_id = $1 ORDER BY sort_order, created_at`, [eventId]);
  const files = await docFilesAll();
  const skip = await skippedEvents();
  const docs: SlideItem[] = rows.map((d) => ({
    id: d.id, slug: d.slug, title: d.title, isPublic: d.is_public, audience: d.audience === 'members' ? 'members' : 'all', pageCount: d.pages.length,
    pdfBytes: d.pdf_bytes, fullBytes: files[d.id]?.fullBytes ?? null, qrUrl: d.pages.length ? `/api/v1/staff/docs/${d.id}/qr` : null,
    pdfUrl: siteFileUrl(d.pdf_url, base), fullUrl: siteFileUrl(files[d.id]?.full ?? null, base), redFlags: d.red_flags, textReadable: d.text_readable, createdAt: new Date(d.created_at).toISOString()
  }));
  return {
    event: { id: e.id, slug: e.slug, title: e.title, startsAt: new Date(e.starts_at).toISOString(), ended: endOf(e).getTime() < Date.now(), skipped: skip.includes(e.id) },
    docs
  };
}

/** 新传一份课件：建资料（挂这场、默认所有人能看能下、直接公开）→ 加工 → 返回 */
export async function uploadSlides(s: Staff, eventId: string, pdf: Buffer, fullUrl: string | null, name: string, opts: { isPublic?: boolean; audience?: 'all' | 'members'; onStage?: OnStage } = {}) {
  const e = await eventById(eventId);
  if (!isPdf(pdf)) throw new CrmError('bad_request', pptHint(name) ?? '只能传 PDF（PPT 请先另存为 PDF）');
  if (pdf.length > 60 * 1024 * 1024) throw new CrmError('bad_request', 'PDF 太大了（最多 60MB）');
  if (!blobConfigured()) throw new CrmError('storage_unconfigured', '图片存储还没有配置');
  const db = getPool();
  // 指令 141：一场最多 10 份；一次多选同时传几份时，锁住这场排队编号（标题「（2）（3）」、排序不会撞）
  const doc = await withTransaction(async (tx) => {
    await tx.query(`SELECT id FROM events WHERE id = $1 FOR UPDATE`, [eventId]);
    const { rows: same } = await tx.query<{ n: number; mx: number }>(`SELECT count(*)::int AS n, coalesce(max(sort_order), 0)::int AS mx FROM chamber_docs WHERE event_id = $1`, [eventId]);
    if (same[0].n >= MAX_SLIDES) throw new CrmError('bad_request', `一场最多 ${MAX_SLIDES} 份课件，已经有 ${same[0].n} 份了。要换就先删掉一份`);
    // 第 2 份起标题用文件名（东哥视角审查：几份都叫「课件｜讲座名（2）（3）」分不清哪份是哪份）；没有文件名还是「（2）」
    const base = name.replace(/\.pdf$/i, '').replace(/[_]+/g, ' ').trim();
    const title = same[0].n ? cut(base ? `课件｜${base}` : shareTitleFor(e.title) + `（${same[0].n + 1}）`, 40) : cut(shareTitleFor(e.title), 40);
    const slug = `slides-${randomUUID().replace(/-/g, '').slice(0, 10)}`;
    const { rows } = await tx.query<DocRow>(
      `INSERT INTO chamber_docs (slug, title, summary, sort_order, is_public, created_by, audience, event_id, preview_pages)
       VALUES ($1, $2, $3, $7, false, $4, $5, $6, 3) RETURNING *`,
      [slug, title, `${md(e.starts_at)} 讲座课件`, s.contactId, opts.audience === 'members' ? 'members' : 'all', eventId, same[0].n ? same[0].mx + 1 : 0]
    );
    return rows[0];
  });
  try {
    if (!fullUrl) fullUrl = (await put(`${BLOB_PREFIX}/docs/${doc.id}/${randomUUID().slice(0, 8)}-full.pdf`, pdf, { access: 'public', contentType: 'application/pdf', addRandomSuffix: false })).url;
    const r = await processLecture(doc, pdf, fullUrl, s.name || s.email, e.title, opts.onStage);
    const pub = opts.isPublic !== false;
    await report(opts.onStage, { stage: 'publish' });
    const { rows: fin } = await db.query<DocRow>(`UPDATE chamber_docs SET is_public = $2, updated_at = now() WHERE id = $1 RETURNING *`, [doc.id, pub]);
    (await import('@/lib/crm/board')).clearBoardCache();
    const fl = fin[0].red_flags;
    // 105-3：公开了就给订阅了「讲座后把课件发给我」的报名者发（没配模板 = 不发）
    const nd = pub ? await notifyAfterPublishDetail(eventId) : null;
    const nt = nd?.text ?? null;
    const message = [
      `课件已${pub ? '上传并公开' : '上传（还没公开）'}：${fin[0].pages.length} 页。`,
      r.notes.length ? r.notes.join('；') + '。' : '',
      pub ? '小程序活动页、「讲座课件」列表、看板都能看到了。' : '',
      nt ? nt : '',
      fl.length ? `注意：这几页有可能影响小程序审核的字样（金额 / 会费 / 收益等）——${fl.map((x) => `第 ${x.page} 页：${x.words.join('、')}`).join('；')}。要撤下就点「先不公开」。` : '',
      fin[0].text_readable === false ? '这份是图片做的 PDF，系统读不到字，请自己翻一遍有没有金额、会费、收款方式、收益承诺。' : ''
    ].filter(Boolean).join('');
    // 1.7.4 完成页「已上传，已公开，已通知 N 位」：notified = 这次发出去的人数；null = 没配通知模板（小程序不提通知）
    return { doc: fin[0], message, notified: nd && nd.configured ? nd.sent : null };
  } catch (err) {
    // 加工失败：这份半成品删掉，不留空壳
    await db.query(`DELETE FROM chamber_docs WHERE id = $1`, [doc.id]).catch(() => undefined);
    throw err;
  }
}

/** 活动页上改一份课件：公开 / 先不公开、所有人 / 仅会员（ops 能改；只改挂在这场上的） */
export async function updateSlide(eventId: string, docId: string, b: { isPublic?: unknown; audience?: unknown }) {
  const db = getPool();
  const { rows } = await db.query<DocRow>(
    `UPDATE chamber_docs SET is_public = CASE WHEN $3::boolean IS NULL THEN is_public ELSE $3 AND jsonb_array_length(pages) > 0 END,
            audience = COALESCE($4, audience), updated_at = now()
      WHERE id = $1 AND event_id = $2 RETURNING *`,
    [docId, eventId, typeof b.isPublic === 'boolean' ? b.isPublic : null, b.audience === 'members' || b.audience === 'all' ? b.audience : null]
  );
  if (!rows[0]) throw new CrmError('not_found', '找不到这份课件');
  (await import('@/lib/crm/board')).clearBoardCache();
  const notice = b.isPublic === true && rows[0].is_public ? await notifyAfterPublish(eventId) : null;
  return Object.assign(rows[0], { notice });
}

/** 课件公开后发订阅消息；返回给工作人员看的一句话（没人要发 / 没配模板 = null）。出错不影响上传。 */
export async function notifyAfterPublish(eventId: string): Promise<string | null> {
  return (await notifyAfterPublishDetail(eventId)).text;
}
/** 同上，另外给人数（1.7.4 手机上传完成页用） */
export async function notifyAfterPublishDetail(eventId: string): Promise<{ text: string | null; configured: boolean; sent: number }> {
  try {
    const { notifySlides } = await import('./slidesNotify');
    const r = await notifySlides(eventId);
    if (!r.configured || !r.due) return { text: null, configured: r.configured, sent: 0 };
    const text = [
      r.sent ? `已给 ${r.sent} 位勾了「课件上传后通知我」的人发了通知。` : '',
      r.failed ? `${r.failed} 条通知没发出去。` : '',
      r.blocked ? `测试站只发测试身份，${r.blocked} 位没发。` : ''
    ].join('') || null;
    return { text, configured: true, sent: r.sent };
  } catch (e) {
    console.error('[slides] notify', e instanceof Error ? e.message.slice(0, 80) : 'error');
    return { text: null, configured: false, sent: 0 };
  }
}

export async function skipSlides(s: Staff, eventId: string) {
  await eventById(eventId);
  await getPool().query(
    `INSERT INTO lecture_slides_skips (event_id, skipped_by) VALUES ($1, $2) ON CONFLICT (event_id) DO NOTHING`,
    [eventId, s.name || s.email]
  );
  return { message: '好的，这场不再提醒传课件' };
}

/** 讲座结束 2 小时后、14 天内、还没有已公开课件（指令 124：挂了一份没公开的也照样出）、没点过「这场没有课件」的活动（工作台「今天」用） */
export async function eventsNeedingSlides(now = new Date()) {
  const skip = await skippedEvents();
  const { rows } = await getPool().query<{ id: string; title: string; starts_at: Date; has_hidden: boolean }>(
    `SELECT e.id, e.title, e.starts_at, ${hiddenSlidesSql('e')} AS has_hidden FROM events e
      WHERE e.is_listed AND e.event_status <> 'cancelled'
        AND coalesce(e.ends_at, e.starts_at + interval '2 hours') + interval '2 hours' <= $1
        AND coalesce(e.ends_at, e.starts_at + interval '2 hours') > $1::timestamptz - interval '14 days'
        AND ${noPublicSlidesSql('e')}
        AND NOT (e.id::text = ANY($2::text[]))
      ORDER BY e.starts_at DESC LIMIT 10`,
    [now, skip]
  );
  return rows;
}

// ── 发到我的邮箱（104-4）：只发登记并验证过的邮箱；同一份每人每天最多 3 次 ─────────
export async function emailDoc(contactId: string, slug: string, base: string) {
  const db = getPool();
  const { rows } = await db.query<DocRow & { event_title: string | null }>(
    `SELECT d.*, e.title AS event_title FROM chamber_docs d LEFT JOIN events e ON e.id = d.event_id WHERE d.slug = $1 AND d.is_public AND jsonb_array_length(d.pages) > 0`,
    [slug]
  );
  const d = rows[0];
  if (!d) throw new CrmError('not_found', '这份资料不存在或还没公开');
  const { rows: c } = await db.query<{ name: string | null; email: string | null; email_verified_at: Date | null }>(`SELECT name, email, email_verified_at FROM contacts WHERE id = $1`, [contactId]);
  const me = c[0];
  if (!me?.email || !me.email_verified_at) throw new CrmError('email_unverified', '先验证一下邮箱，课件就能发到你的邮箱');
  if (d.audience === 'members') {
    const { memberStatus } = await import('@/lib/crm/membership');
    const { staffFor } = await import('@/lib/crm/auth');
    if (!(await memberStatus(db, contactId)).isMember && !(await staffFor(contactId))) throw new CrmError('locked', '这份是会员资料，入会后可以下载完整版');
  }
  const { rows: n } = await db.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM chamber_doc_events WHERE doc_id = $1 AND contact_id = $2 AND kind = 'pdf' AND channel = 'email' AND created_at > now() - interval '1 day'`,
    [d.id, contactId]
  );
  if (n[0].n >= 3) throw new CrmError('rate_limited', '今天已经发过几次了，请到邮箱里找一找（也看看垃圾邮件）');
  const { getResend, getFromAddress, isEmailConfigured } = await import('@/lib/email/resend-client');
  if (!isEmailConfigured()) throw new CrmError('email_unconfigured', '邮件暂时发不出去，请稍后再试');
  const files = await docFiles(d.id);
  const full = siteFileUrl(files.full ?? d.pdf_url, base);
  const mobile = siteFileUrl(d.pdf_url, base);
  const name = d.event_title ? shareTitleFor(d.event_title) : d.title;
  const res = await getResend().emails.send({
    from: getFromAddress(), to: me.email,
    subject: `【SAREC】${name}`,
    text: `${me.name || ''}您好，\n\n这是您在商会小程序里要的「${name}」：\n\nPDF 下载（原稿，电脑上看）：${full}\n${mobile && mobile !== full ? `手机版（小一些）：${mobile}\n` : ''}\n欢迎转发给朋友。\n\n中美房地产商会 SAREC`
  });
  if (res.error) throw new CrmError('send_failed', '邮件没发出去，请稍后再试');
  await db.query(`INSERT INTO chamber_doc_events (doc_id, kind, contact_id, channel) VALUES ($1, 'pdf', $2, 'email')`, [d.id, contactId]);
  await db.query(`UPDATE chamber_docs SET pdf_count = pdf_count + 1 WHERE id = $1`, [d.id]);
  const masked = me.email.replace(/^(.)[^@]*(@.*)$/, '$1***$2');
  return { to: masked, message: `已发到 ${masked}，几分钟内收到（没看到请看看垃圾邮件）` };
}

// ── 1.7.4 手机上传分步进度：上传那一个请求边做边记（crm_settings 里一行 slides_job:<上传编号>），小程序另开请求每 2 秒看一次 ─────
// 做完 / 出错就删；顺手删掉一小时前没删掉的。只记阶段和页数，不记文件内容、不记个人信息。
const JOB_PREFIX = 'slides_job:';
export type SlidesJob = SlidesStage & { at: string; eventId: string };
export async function setSlidesJob(up: string, eventId: string, st: SlidesStage) {
  if (!UP_RE.test(up)) return;
  await getPool().query(
    `INSERT INTO crm_settings (key, value, updated_by, updated_at) VALUES ($1, $2, 'slides-upload', now())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
    [JOB_PREFIX + up, JSON.stringify({ ...st, at: new Date().toISOString(), eventId })]
  );
}
export async function getSlidesJob(up: string, eventId: string): Promise<SlidesJob | null> {
  if (!UP_RE.test(up)) return null;
  const { rows } = await getPool().query<{ value: SlidesJob }>(`SELECT value FROM crm_settings WHERE key = $1`, [JOB_PREFIX + up]);
  const v = rows[0]?.value;
  return v && v.eventId === eventId ? v : null;
}
export async function clearSlidesJob(up: string) {
  await getPool().query(
    `DELETE FROM crm_settings WHERE key = $1 OR (key LIKE 'slides\\_job:%' AND updated_at < now() - interval '1 hour')`,
    [JOB_PREFIX + up]
  ).catch(() => undefined);
}

/** 1.7.4：删掉这场里一份已经撤回（没公开）的课件；公开着的先撤回再删，免得手滑删掉大家正在看的 */
export async function removeHiddenSlide(eventId: string, docId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(docId)) throw new CrmError('not_found', '找不到这份课件');
  const { rows } = await getPool().query<{ is_public: boolean }>(`SELECT is_public FROM chamber_docs WHERE id = $1 AND event_id = $2`, [docId, eventId]);
  if (!rows[0]) throw new CrmError('not_found', '找不到这份课件');
  if (rows[0].is_public) throw new CrmError('bad_request', '这份还公开着，先点「撤回」再删');
  await getPool().query(`DELETE FROM chamber_docs WHERE id = $1 AND event_id = $2 AND NOT is_public`, [docId, eventId]);
  (await import('@/lib/crm/board')).clearBoardCache();
  return { message: '已删掉这份课件' };
}

// ── 指令 141：一场多份——排序、删除 ─────────────────────────────────────
/** 上移 / 下移一份（这场里按现在的顺序重新编号 1..n） */
export async function moveSlide(eventId: string, docId: string, dir: 'up' | 'down') {
  return withTransaction(async (db) => {
    const { rows } = await db.query<{ id: string }>(`SELECT id FROM chamber_docs WHERE event_id = $1 ORDER BY sort_order, created_at FOR UPDATE`, [eventId]);
    const ids = rows.map((r) => r.id);
    const i = ids.indexOf(docId);
    if (i < 0) throw new CrmError('not_found', '找不到这份课件');
    const j = dir === 'up' ? i - 1 : i + 1;
    if (j < 0 || j >= ids.length) return { message: dir === 'up' ? '已经是第一份了' : '已经是最后一份了' };
    [ids[i], ids[j]] = [ids[j], ids[i]];
    await db.query(`UPDATE chamber_docs d SET sort_order = x.n, updated_at = now() FROM unnest($1::uuid[]) WITH ORDINALITY AS x(id, n) WHERE d.id = x.id`, [ids]);
    (await import('@/lib/crm/board')).clearBoardCache();
    return { message: dir === 'up' ? '已上移' : '已下移' };
  });
}
/** 一次多选传完以后，按选的顺序排好：ids 里的几份按给的顺序排在最后，其余保持原顺序 */
export async function reorderSlides(eventId: string, order: string[]) {
  return withTransaction(async (db) => {
    const { rows } = await db.query<{ id: string }>(`SELECT id FROM chamber_docs WHERE event_id = $1 ORDER BY sort_order, created_at FOR UPDATE`, [eventId]);
    const have = rows.map((r) => r.id);
    const want = order.filter((x, k) => have.includes(x) && order.indexOf(x) === k);
    const ids = [...have.filter((x) => !want.includes(x)), ...want];
    await db.query(`UPDATE chamber_docs d SET sort_order = x.n, updated_at = now() FROM unnest($1::uuid[]) WITH ORDINALITY AS x(id, n) WHERE d.id = x.id`, [ids]);
    (await import('@/lib/crm/board')).clearBoardCache();
    return { message: '已按选的顺序排好' };
  });
}
/** 电脑后台删一份（公开着的也能删；前端先弹确认）。小程序 1.7.4 还是走 removeHiddenSlide（只能删撤回了的） */
export async function removeSlide(eventId: string, docId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(docId)) throw new CrmError('not_found', '找不到这份课件');
  const { rowCount } = await getPool().query(`DELETE FROM chamber_docs WHERE id = $1 AND event_id = $2`, [docId, eventId]);
  if (!rowCount) throw new CrmError('not_found', '找不到这份课件');
  (await import('@/lib/crm/board')).clearBoardCache();
  return { message: '已删掉这份课件' };
}
