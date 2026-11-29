/** POST { accepted: [模板 ID] } 用户允许了订阅消息（活动开始提醒模板）：每允许一次记 1 次额度 */
import { body, handler, ok, requireContact } from '@/lib/crm/http';
import { subscribe } from '@/lib/org/jielong';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const POST = handler(async (req: Request, { params }: { params: { code: string } }) => {
  const b = await body<{ accepted?: unknown }>(req);
  return ok(await subscribe(params.code, await requireContact(req), b.accepted));
});
