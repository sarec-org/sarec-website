/**
 * GET 报名接龙页 / 名单（任何人；名单只有本人写的名字、人数、选项、留言；会议号只给已报名的人和主办方）。?edit=1 主办方取原来的（发起页回填）。
 * PATCH 主办方改。
 */
import { body, handler, ok, optionalContact, requireContact } from '@/lib/crm/http';
import { forEdit, update, view } from '@/lib/org/jielong';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
type P = { params: { code: string } };
export const GET = handler(async (req: Request, { params }: P) => {
  if (new URL(req.url).searchParams.get('edit') === '1') return ok(await forEdit(await requireContact(req), params.code));
  return ok(await view(params.code, await optionalContact(req)));
});
export const PATCH = handler(async (req: Request, { params }: P) => ok(await update(await requireContact(req), params.code, await body(req))));
