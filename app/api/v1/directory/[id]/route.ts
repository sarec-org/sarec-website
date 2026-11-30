/**
 * GET /api/v1/directory/<id>（不用登录）—— 1.7.3 会员企业详情：公司名、logo、一句话、分类、服务地区、执照号（本人填写、商会未核验），
 * contact = 联系人名片（token：小程序 /pages/card/card?t=… 打开就是他的名片，带他自己的微信码）。下架 / 会籍过期 → 404。
 */
import { handler, ok } from '@/lib/crm/http';
import { directoryDetail } from '@/lib/crm/directory';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const GET = handler(async (_req: Request, { params }: { params: { id: string } }) => ok({ item: await directoryDetail(params.id) }));
