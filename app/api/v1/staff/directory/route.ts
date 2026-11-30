/**
 * 1.7.3 后台「会员企业名录」（运营）：
 *   GET  → { ready, categories, items }（全部：待审在前，含下架的；上架了但对外看不到的写原因）
 *   POST { op: approve 放行 | reject 不放行 | hide 下架 | pin 置顶 | unpin 取消置顶 | sort 排序, id, reason?, sortOrder? }
 * 「等你处理」卡片上的「放行 / 不放行」也 POST 到这里。小程序工作台同样能用（这里没有任何收款内容）。
 */
import { body, handler, ok, requireStaff } from '@/lib/crm/http';
import { staffDirectory, staffDirectoryAction } from '@/lib/crm/directory';
import { clearBoardCache } from '@/lib/crm/board';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const GET = handler(async (req: Request) => {
  await requireStaff(req, 'ops');
  return ok(await staffDirectory());
});
export const POST = handler(async (req: Request) => {
  const s = await requireStaff(req, 'ops');
  const r = await staffDirectoryAction(s, await body<Record<string, unknown>>(req));
  clearBoardCache();
  return ok(r);
});
