/** POST /api/v1/staff/events/:id/guests/photo（multipart: file, guestId）—— 嘉宾照片：压缩存图、交给微信图片检测（指令 133） */
import { CrmError } from '@/lib/crm/events';
import { handler, ok, requireStaff } from '@/lib/crm/http';
import { uploadImage } from '@/lib/crm/photos';
import { setGuestPhoto } from '@/lib/crm/lecturePoster';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const POST = handler(async (req: Request, { params }: { params: { id: string } }) => {
  const s = await requireStaff(req, 'ops');
  const form = await req.formData().catch(() => null);
  const f = form?.get('file');
  const guestId = String(form?.get('guestId') ?? '');
  if (!guestId) throw new CrmError('bad_request', '请先选是哪位嘉宾');
  if (!f || typeof f === 'string') throw new CrmError('bad_request', '请选一张照片');
  if (f.size > 10 * 1024 * 1024) throw new CrmError('bad_request', '照片太大了（最多 10MB）');
  if (f.type && !f.type.startsWith('image/')) throw new CrmError('bad_request', '这不是图片，请选 JPG / PNG');
  const url = await uploadImage('cover', Buffer.from(await f.arrayBuffer()), { maxSide: 1200 }).catch((e) => {
    if (e instanceof CrmError) throw e;
    throw new CrmError('bad_request', '这张照片打不开，请换一张 JPG / PNG');
  });
  return ok(await setGuestPhoto(s, params.id, guestId, url));
});
