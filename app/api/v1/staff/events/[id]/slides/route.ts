/**
 * 指令 103「传课件」（网站活动页、小程序工作台活动页都用；运营能用）：
 * GET  → 这场的课件列表 { event, docs, uploadPrefix }
 * POST { url, name?, isPublic?, audience? }   网站：浏览器已直传图片存储的 PDF
 *      { up, parts, name, isPublic?, audience? } 小程序：分块传完（/api/v1/staff/docs/chunk）后拼起来
 *      { skip: true }                          「这场没有课件」，工作台不再提醒
 *      { docId, isPublic?, audience? }         改一份：公开 / 先不公开、所有人 / 仅会员
 *      { docId, remove: true }                 1.7.4：删掉撤回了的那份（公开着的不能删，先撤回）
 *      { docId, remove: true, force: true }    指令 141 电脑后台：删掉一份（公开着的也能删，网页上先弹确认）
 *      { docId, move: 'up' | 'down' }          指令 141：上移 / 下移
 *      { reorder: [docId, …] }                 指令 141：一次多选传完，按选的顺序排好
 * 一场最多 10 份（指令 141）。
 * GET ?job=<上传编号>                          1.7.4：这次上传做到哪一步 { job: {stage, done, total} | null }
 * 传完的回复多一个 notified：这次通知了几位（null = 没配通知模板）
 * 只收 PDF；PPT 给提示"先另存为 PDF"（服务器转 PPT 要付费服务，没做）。
 */
import { CrmError } from '@/lib/crm/events';
import { body, handler, ok, requireStaff, siteUrl } from '@/lib/crm/http';
import { BLOB_PREFIX } from '@/lib/crm/photos';
import { clearSlidesJob, eventSlides, moveSlide, removeHiddenSlide, removeSlide, reorderSlides, getSlidesJob, joinChunks, pptHint, setSlidesJob, skipSlides, updateSlide, uploadSlides, type SlidesStage } from '@/lib/docs/slides';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;
const OURS = /^https:\/\/[a-z0-9]+\.public\.blob\.vercel-storage\.com\//i;

export const GET = handler(async (req: Request, { params }: { params: { id: string } }) => {
  await requireStaff(req, 'ops');
  // 1.7.4：?job=<上传编号> 只看这次上传做到哪一步（小程序分步进度，每 2 秒一次，不取整张列表）
  const job = new URL(req.url).searchParams.get('job');
  if (job) return ok({ job: await getSlidesJob(job, params.id) });
  return ok({ ...(await eventSlides(params.id, siteUrl(req))), uploadPrefix: BLOB_PREFIX });
});

export const POST = handler(async (req: Request, { params }: { params: { id: string } }) => {
  const s = await requireStaff(req, 'ops');
  const b = await body<{ url?: string; up?: string; parts?: number; name?: string; isPublic?: boolean; audience?: string; skip?: boolean; docId?: string; remove?: boolean; force?: boolean; move?: string; reorder?: unknown }>(req);
  if (b.skip === true) return ok(await skipSlides(s, params.id));
  const opts = { isPublic: b.isPublic !== false, audience: b.audience === 'members' ? 'members' as const : 'all' as const };
  // 1.7.4（东哥视角审查）：传错了能删——只删挂在这场、已经撤回（没公开）的那份；运营能删
  if (b.docId && b.remove === true) return ok({ ...(await (b.force === true ? removeSlide(params.id, String(b.docId)) : removeHiddenSlide(params.id, String(b.docId)))), ...(await eventSlides(params.id, siteUrl(req))) });
  if (b.docId && (b.move === 'up' || b.move === 'down')) return ok({ ...(await moveSlide(params.id, String(b.docId), b.move)), ...(await eventSlides(params.id, siteUrl(req))) });
  if (Array.isArray(b.reorder)) return ok({ ...(await reorderSlides(params.id, b.reorder.map(String).slice(0, 20))), ...(await eventSlides(params.id, siteUrl(req))) });
  if (b.docId) {
    const d = await updateSlide(params.id, b.docId, { isPublic: b.isPublic, audience: b.audience });
    return ok({ message: d.is_public ? `已改好：公开 · ${d.audience === 'members' ? '仅会员看完整版' : '所有人能看能下'}${d.notice ? `。${d.notice}` : ''}` : '已撤回：小程序里看不到了（只有后台看得到）', ...(await eventSlides(params.id, siteUrl(req))) });
  }
  const name = typeof b.name === 'string' ? b.name.slice(0, 120) : '';
  const hint = pptHint(name);
  if (hint) throw new CrmError('bad_request', hint);
  let pdf: Buffer;
  let url: string | null = null;
  if (b.url) {
    if (!OURS.test(b.url)) throw new CrmError('bad_request', 'PDF 地址不对，请重新上传');
    const r = await fetch(b.url, { cache: 'no-store' });
    if (!r.ok) throw new CrmError('bad_request', 'PDF 取不到，请重新上传');
    pdf = Buffer.from(await r.arrayBuffer());
    url = b.url;
  } else if (b.up) {
    pdf = await joinChunks(String(b.up), Number(b.parts));
  } else throw new CrmError('bad_request', '请先选一个 PDF');
  // 1.7.4：小程序分块上传时边做边记进度（转手机版 → 加小程序码页 → 逐页整理 → 公开并通知）
  const up = b.up ? String(b.up) : null;
  const onStage = up ? (st: SlidesStage) => setSlidesJob(up, params.id, st) : undefined;
  try {
    const r = await uploadSlides(s, params.id, pdf, url, name, { ...opts, onStage });
    return ok({ doc: { id: r.doc.id, slug: r.doc.slug, title: r.doc.title, pageCount: r.doc.pages.length, isPublic: r.doc.is_public, pdfBytes: r.doc.pdf_bytes }, message: r.message, notified: r.notified, ...(await eventSlides(params.id, siteUrl(req))) });
  } finally {
    if (up) await clearSlidesJob(up);
  }
});
