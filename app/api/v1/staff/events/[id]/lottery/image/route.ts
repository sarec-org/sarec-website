/** POST /api/v1/staff/events/:id/lottery/image（multipart: file）—— 现场抽奖的奖品图（可选）：压缩存图，交给微信图片检测，通过了才上投屏 */
import { CrmError } from '@/lib/crm/events';
import { handler, isMiniProgramRequest, ok, requireStaffAny } from '@/lib/crm/http';
import { uploadImage } from '@/lib/crm/photos';
import { submitPrizeImage } from '@/lib/crm/lottery';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const POST = handler(async (req: Request, { params }: { params: { id: string } }) => {
  if (await isMiniProgramRequest(req)) throw new CrmError('forbidden', '现场抽奖只在电脑网页后台用');
  const s = await requireStaffAny(req, ['ops', 'checkin']);
  const form = await req.formData().catch(() => null);
  const f = form?.get('file');
  if (!f || typeof f === 'string') throw new CrmError('bad_request', '请选一张奖品图片');
  if (f.size > 8 * 1024 * 1024) throw new CrmError('bad_request', '图片太大了（最多 8MB）');
  if (f.type && !f.type.startsWith('image/')) throw new CrmError('bad_request', '这不是图片，请选 JPG / PNG');
  const url = await uploadImage('cover', Buffer.from(await f.arrayBuffer()), { maxSide: 1200 }).catch((e) => {
    if (e instanceof CrmError) throw e;
    throw new CrmError('bad_request', '这张图打不开，请换一张 JPG / PNG');
  });
  return ok(await submitPrizeImage(s, params.id, url));
});
