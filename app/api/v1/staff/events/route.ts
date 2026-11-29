/** GET /api/v1/staff/events —— 活动列表含人数（ops/checkin）；POST —— 新建活动（ops） */
import { createEvent, listStaffEvents, type EventInput } from '@/lib/crm/staff';
import { staffCan } from '@/lib/crm/auth';
import { CrmError } from '@/lib/crm/events';
import { body, denyMpStaffMoney, handler, ok, requireContact, requireStaff, regionScope } from '@/lib/crm/http';
import { staffFor } from '@/lib/crm/auth';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const GET = handler(async (req: Request) => {
  await denyMpStaffMoney(req); // 1.3 N（测试 P1-N2）：小程序会话不返回活动费用
  const s = await staffFor(await requireContact(req));
  await regionScope(req, s); // 1.3.1 F：地区管理员只能碰自己地区的活动
  if (!staffCan(s, 'ops') && !staffCan(s, 'checkin')) throw new CrmError('forbidden', '您没有这个操作的权限，请联系管理员开通');
  // 1.3.1 F：地区管理员只看自己地区的活动
  const all = (await listStaffEvents()) as { region?: string }[];
  const mine = s && !s.roles.includes('admin') && s.regions?.length ? all.filter((e) => !e.region || s.regions!.includes(e.region)) : all;
  return ok({ events: mine });
});
export const POST = handler(async (req: Request) => {
  const s = await requireStaff(req, 'ops');
  const b = await body<EventInput & { prepTemplate?: string }>(req);
  // 1.3 M：选了活动类型、本场没填名额 / 费用时，用这个类型在后台设的默认值（本场仍可再改）
  if (b.prepTemplate && typeof b.prepTemplate === 'string' && (b.capacity === undefined || b.feeCents === undefined)) {
    const { listTemplates } = await import('@/lib/crm/prep');
    const t = (await listTemplates()).find((x) => x.key === b.prepTemplate);
    if (t) {
      if (b.capacity === undefined && t.default_capacity != null) b.capacity = t.default_capacity;
      if (b.feeCents === undefined && t.default_fee_cents != null) b.feeCents = t.default_fee_cents;
      const hard = (t as { default_hard_capacity?: number | null }).default_hard_capacity;
      if (b.hardCapacity === undefined && hard != null) b.hardCapacity = Math.max(hard, Number(b.capacity ?? 0));
    }
  }
  const event = await createEvent(s, b);
  // 1.3 M：建活动时选了活动类型 → 自动生成筹备清单（按活动日期倒推截止日）
  if (b.prepTemplate && typeof b.prepTemplate === 'string') {
    const { createEventPrep } = await import('@/lib/crm/prep');
    await createEventPrep(String((event as { id: string }).id), b.prepTemplate).catch(() => undefined);
  }
  // 1.7.2 指令 107：新建时勾了「公开」= 发布 → 给订阅了「新活动通知」、有次数的人发（按地区；出错不影响建活动）
  let newEventNotify: unknown = null;
  if (b.listed !== false) {
    const { pushNewEvent } = await import('@/lib/crm/newEventNotify');
    newEventNotify = await pushNewEvent(String((event as { id: string }).id), s.name).catch((e) => {
      console.log(`[new-event] push error=${e instanceof Error ? e.message.slice(0, 80) : 'error'}`);
      return null;
    });
  }
  return ok({ event, newEventNotify });
});
