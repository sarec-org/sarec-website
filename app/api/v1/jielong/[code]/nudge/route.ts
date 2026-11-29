/** POST 报名的人「提醒主办方核对」（只是提醒，不经手钱） */
import { handler, ok, requireContact } from '@/lib/crm/http';
import { nudge } from '@/lib/org/jielong';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const POST = handler(async (req: Request, { params }: { params: { code: string } }) => ok(await nudge(params.code, await requireContact(req))));
