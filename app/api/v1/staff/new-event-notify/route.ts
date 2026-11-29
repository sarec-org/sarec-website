/** 1.7.2 指令 107「新活动通知」——工作台发活动页用
 *  GET  ?region=洛杉矶/橙县&scope=local|regions|all&regions=纽约,旧金山湾区 —— 发布前「这场会通知 N 人」
 *  GET  ?eventId=… —— 发布后「已通知 N 人」＋发给了谁（名字、结果）
 *  POST { eventId } —— 补发（同一场只发一次；已发过直接返回上次的数，不会重发） */
import { previewCount, pushNewEvent, pushRecipients, pushState } from '@/lib/crm/newEventNotify';
import { isRegion } from '@/lib/crm/regions';
import { CrmError } from '@/lib/crm/events';
import { body, handler, ok, requireStaff } from '@/lib/crm/http';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const UUID = /^[0-9a-f-]{36}$/i;
export const GET = handler(async (req: Request) => {
  await requireStaff(req, 'ops');
  const q = new URL(req.url).searchParams;
  const eventId = q.get('eventId');
  if (eventId) {
    if (!UUID.test(eventId)) throw new CrmError('bad_request', '活动编号不对');
    return ok({ state: await pushState(eventId), recipients: await pushRecipients(eventId) });
  }
  const region = q.get('region') || '';
  if (!isRegion(region)) throw new CrmError('bad_request', '请选择活动所在地区');
  const scope = ['local', 'regions', 'all'].includes(q.get('scope') || '') ? (q.get('scope') as string) : 'local';
  const regions = (q.get('regions') || '').split(',').map((x) => x.trim()).filter(isRegion);
  return ok(await previewCount({ region, notify_scope: scope, notify_regions: regions }));
});
export const POST = handler(async (req: Request) => {
  const s = await requireStaff(req, 'ops');
  const b = await body<{ eventId?: unknown }>(req);
  if (typeof b.eventId !== 'string' || !UUID.test(b.eventId)) throw new CrmError('bad_request', '活动编号不对');
  return ok({ result: await pushNewEvent(b.eventId, s.name) });
});
