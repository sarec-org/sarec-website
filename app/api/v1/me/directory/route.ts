/**
 * 1.7.3 会员企业登记（本人，小程序「我的」→「会员企业登记」）：
 *   GET  → { ready, eligible, message, categories, areas, card, entry, licenseNote, note }（非会员 eligible=false、message="会员可以登记"，不给表单）
 *   POST { company, tagline, category, areas[], licenseNo?, clearLogo? } 保存（改过就回到待审）；{ op: 'withdraw' } 本人撤下
 * 只能动本人的。只有有效会员能保存；要先有电子名片（联系人就是名片）。
 */
import { body, handler, ok, requireContact } from '@/lib/crm/http';
import { myDirectory, saveMyDirectory } from '@/lib/crm/directory';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const GET = handler(async (req: Request) => ok(await myDirectory(await requireContact(req))));
export const POST = handler(async (req: Request) => {
  const me = await requireContact(req);
  return ok(await saveMyDirectory(me, await body<Record<string, unknown>>(req)));
});
