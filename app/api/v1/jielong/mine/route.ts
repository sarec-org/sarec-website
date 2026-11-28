/** GET 「我办的活动」用：我这些主办方发起的报名接龙（最近 30 天和以后的） */
import { handler, ok, requireContact } from '@/lib/crm/http';
import { mine } from '@/lib/org/jielong';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const GET = handler(async (req: Request) => ok(await mine(await requireContact(req))));
