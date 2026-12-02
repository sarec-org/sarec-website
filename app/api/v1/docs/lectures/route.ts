/**
 * GET /api/v1/docs/lectures[?before=<ISO>] —— 1.7.4「课件 ›」列表：所有已开始的讲座（新的在前），每场的课件状态
 *   ready（有课件，可下载）/ pending（整理中，可勾「好了通知我」）/ none（运营标了「这场没有课件」）。
 * 不用登录；带登录令牌时多给 notifyOn（这个人勾过「好了通知我」没有）。
 */
import { handler, ok, optionalContact } from '@/lib/crm/http';
import { listLectures } from '@/lib/docs/lectures';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const GET = handler(async (req: Request) => {
  const q = new URL(req.url).searchParams;
  return ok(await listLectures(await optionalContact(req), { before: q.get('before') }));
});
