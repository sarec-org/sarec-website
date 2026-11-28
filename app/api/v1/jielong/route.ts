/**
 * 1.7.2 报名接龙（lib/org/jielong.ts）：GET ?event=<主办方活动 id> 发起页要的（我是哪个主办方、能挂哪几场、挂的那场时间地点）；
 * POST 发起（只有主办方；过文本检测；说明里不许写钱数和收款方式）。
 */
import { body, handler, ok, requireContact } from '@/lib/crm/http';
import { create, setup } from '@/lib/org/jielong';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const GET = handler(async (req: Request) => ok(await setup(await requireContact(req), new URL(req.url).searchParams.get('event'))));
export const POST = handler(async (req: Request) => ok(await create(await requireContact(req), await body(req))));
