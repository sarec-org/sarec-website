/** GET /api/v1/staff/series —— 活动表单「属于哪个系列」的下拉候选（指令 148，迁移 0070 之后才有数据） */
import { handler, ok, requireStaff } from '@/lib/crm/http';
import { staffSeriesList } from '@/lib/courses';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const GET = handler(async (req: Request) => {
  await requireStaff(req, 'ops');
  return ok(await staffSeriesList());
});
