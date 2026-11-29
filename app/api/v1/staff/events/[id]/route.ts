/** GET /api/v1/staff/events/:id —— 活动详情 + 报名名单 + 签到码（ops/checkin）；PATCH —— 修改 / 关闭报名 / 改状态（ops）；
 *  POST { action: 'regenerate_code' } —— 重新生成签到码（ops，旧码立即失效） */
import { getStaffEvent, regenerateCheckinSecret, updateEvent, type EventInput } from '@/lib/crm/staff';
import { staffCan, staffFor } from '@/lib/crm/auth';
import { CrmError } from '@/lib/crm/events';
import { getPool } from '@/lib/db/client';
import { body, denyMpStaffMoney, handler, ok, requireContact, requireStaff, regionScope } from '@/lib/crm/http';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
type P = { params: { id: string } };
export const GET = handler(async (req: Request, { params }: P) => {
  await denyMpStaffMoney(req); // 1.3 N（测试 P1-N2）：小程序会话不返回活动费用
  const s = await staffFor(await requireContact(req));
  await regionScope(req, s); // 1.3.1 F：地区管理员只能碰自己地区的活动
  if (!staffCan(s, 'ops') && !staffCan(s, 'checkin')) throw new CrmError('forbidden', '您没有这个操作的权限，请联系管理员开通');
  return ok(await getStaffEvent(params.id));
});
export const PATCH = handler(async (req: Request, { params }: P) => {
  const s = await requireStaff(req, 'ops');
  const b = await body<EventInput>(req);
  // 1.7.2 指令 107：原来不公开、这次改成公开 = 发布 → 发「新活动通知」（每场只发一次；改活动不重发）
  const { rows: before } = await getPool().query<{ is_listed: boolean }>(`SELECT is_listed FROM events WHERE id = $1`, [params.id]).catch(() => ({ rows: [] as { is_listed: boolean }[] }));
  const r = await updateEvent(s, params.id, b);
  let newEventNotify: unknown = null;
  if (before[0] && before[0].is_listed === false && b.listed === true) {
    const { pushNewEvent } = await import('@/lib/crm/newEventNotify');
    newEventNotify = await pushNewEvent(params.id, s.name).catch((e) => {
      console.log(`[new-event] push error=${e instanceof Error ? e.message.slice(0, 80) : 'error'}`);
      return null;
    });
  }
  return ok({ ...r, newEventNotify });
});
export const POST = handler(async (req: Request, { params }: P) => {
  const s = await requireStaff(req, 'ops');
  const b = await body<{ action?: string }>(req);
  if (b.action !== 'regenerate_code') throw new CrmError('bad_request', '未知操作');
  return ok(await regenerateCheckinSecret(s, params.id));
});
