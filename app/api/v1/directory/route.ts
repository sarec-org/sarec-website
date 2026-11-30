/**
 * GET /api/v1/directory?cat=<分类>&q=<搜索>（不用登录）—— 1.7.3 会员企业名录列表（指令 113 B）。
 * 返回 { ready, categories:[{key,label,n}], items:[{id,company,logoUrl,tagline,category,categoryLabel,areas,pinned}], total, note }。
 * 只出上架、会籍有效、名片没下架的；置顶在前，再按后台排序。不出现价格、付款。
 */
import { handler, ok } from '@/lib/crm/http';
import { listDirectory } from '@/lib/crm/directory';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const GET = handler(async (req: Request) => {
  const u = new URL(req.url);
  return ok(await listDirectory({ category: u.searchParams.get('cat'), q: u.searchParams.get('q') }));
});
