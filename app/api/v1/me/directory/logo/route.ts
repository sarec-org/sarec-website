/**
 * POST（multipart: file）—— 1.7.3 会员企业名录的 logo（本人）。走"检测完才公开"（image_checks，target = dir_logo:<本人>）：
 * 检测通过或工作人员放行这条登记之前，对外还是原来的（没有就用名片 logo），本人看到新图。换 logo 后这条登记回到待审。
 */
import { CrmError } from '@/lib/crm/events';
import { handler, ok, requireContact } from '@/lib/crm/http';
import { uploadImage } from '@/lib/crm/photos';
import { gateReady } from '@/lib/crm/imageGate';
import { setMyDirectoryLogo } from '@/lib/crm/directory';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const POST = handler(async (req: Request) => {
  const me = await requireContact(req);
  // 必须检测完才公开：迁移 0048 没跑时不收
  if (!(await gateReady())) throw new CrmError('not_ready', '这个功能还没开通，请过几天再试');
  const form = await req.formData().catch(() => null);
  const f = form?.get('file');
  if (!f || typeof f === 'string') throw new CrmError('bad_request', '请选择公司 logo 图片');
  if (f.size > 6 * 1024 * 1024) throw new CrmError('bad_request', '图片太大了，请换一张');
  const url = await uploadImage('card', Buffer.from(await f.arrayBuffer()), { maxSide: 600 });
  return ok(await setMyDirectoryLogo(me, url));
});
