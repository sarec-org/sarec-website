/** POST { name, party, companions?, options?, note? } 报名 / 改（同一个人只有一行）；DELETE 取消自己的（后面的序号自动往前补） */
import { body, handler, ok, requireContact } from '@/lib/crm/http';
import { join, leave } from '@/lib/org/jielong';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
type P = { params: { code: string } };
export const POST = handler(async (req: Request, { params }: P) => ok(await join(params.code, await requireContact(req), await body(req))));
export const DELETE = handler(async (req: Request, { params }: P) => ok(await leave(params.code, await requireContact(req))));
