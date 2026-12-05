/**
 * POST /api/v1/org/guest-photo（multipart: file, org? 主办方 id）—— 1.7.5 发活动页嘉宾栏的照片（指令 144 ④；迁移 0068）。
 * 主办方（负责人 / 帮手）登录。返回 { ok, photo, url }；发布 / 改活动时把 photo 放进 guests[i].photo 带上。
 * 照片过微信图片检测（imageGate，target = org_guest:<照片 id>），不通过的不上海报。
 */
import { CrmError } from '@/lib/crm/events';
import { handler, ok, requireContact, siteUrl } from '@/lib/crm/http';
import { uploadGuestPhoto } from '@/lib/org/orgGuests';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;
export const POST = handler(async (req: Request) => {
  const me = await requireContact(req);
  const form = await req.formData().catch(() => null);
  const f = form?.get('file');
  if (!f || typeof f === 'string') throw new CrmError('bad_request', '请选一张照片');
  const org = form?.get('org');
  return ok(await uploadGuestPhoto(me, { file: Buffer.from(await f.arrayBuffer()), org: typeof org === 'string' && org ? org : null }, siteUrl(req)));
});
