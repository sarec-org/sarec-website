/** POST { action: 'confirm' | 'unconfirm', entryId } 主办方一点「已确认 ✓」；{ action: 'cancel_all' } 取消并通知大家 */
import { body, handler, ok, requireContact } from '@/lib/crm/http';
import { manage } from '@/lib/org/jielong';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const POST = handler(async (req: Request, { params }: { params: { code: string } }) => ok(await manage(params.code, await requireContact(req), await body(req))));
