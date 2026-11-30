/**
 * POST（multipart: file）—— 1.7.3 会员企业名录的 logo（本人）。走"检测完才公开"（image_checks，target = dir_logo:<本人>）：
 * 检测通过或工作人员放行这条登记之前，对外还是原来的（没有就用名片 logo），本人看到新图。换 logo 后这条登记回到待审。
 * 回归 R173-2：先查资格（会员、已登记）再收图，非会员的图不进存储；不是图片的返回 400「这不是图片」，不再 500。
 */
import sharp from 'sharp';
import { CrmError } from '@/lib/crm/events';
import { handler, ok, requireContact } from '@/lib/crm/http';
import { uploadImage } from '@/lib/crm/photos';
import { gateReady } from '@/lib/crm/imageGate';
import { assertLogoAllowed, setMyDirectoryLogo } from '@/lib/crm/directory';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const NOT_IMAGE = '这不是图片，请从相册选公司 logo 图片';
export const POST = handler(async (req: Request) => {
  const me = await requireContact(req);
  // 必须检测完才公开：迁移 0048 没跑时不收
  if (!(await gateReady())) throw new CrmError('not_ready', '这个功能还没开通，请过几天再试');
  await assertLogoAllowed(me);
  const form = await req.formData().catch(() => null);
  const f = form?.get('file');
  if (!f || typeof f === 'string') throw new CrmError('bad_request', '请选择公司 logo 图片');
  if (f.size > 6 * 1024 * 1024) throw new CrmError('bad_request', '图片太大了，请换一张');
  if (f.size === 0) throw new CrmError('bad_request', NOT_IMAGE);
  const buf = Buffer.from(await f.arrayBuffer());
  try {
    const meta = await sharp(buf, { failOn: 'error' }).metadata();
    if (!meta.width || !meta.height || !meta.format || !['jpeg', 'png', 'webp', 'heif', 'gif'].includes(meta.format)) throw new Error('bad');
  } catch {
    throw new CrmError('bad_request', NOT_IMAGE);
  }
  const url = await uploadImage('card', buf, { maxSide: 600 });
  return ok(await setMyDirectoryLogo(me, url));
});
