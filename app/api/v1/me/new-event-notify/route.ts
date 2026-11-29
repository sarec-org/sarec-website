/** 1.7.2 指令 107「新活动通知我」
 *  GET  /api/v1/me/new-event-notify —— { templateId, enabled, credits, subscribed }（templateId 为 null = 后台没填模板，小程序不显示）
 *  POST /api/v1/me/new-event-notify { action: 'accept' } —— 用户在微信订阅框点了"允许"：还能收的条数 + 1（并打开）
 *                                   { action: 'off' | 'on' } —— 「我的」里关掉 / 打开（关掉不发、条数保留） */
import { acceptOnce, mySub, setEnabled } from '@/lib/crm/newEventNotify';
import { body, handler, ok, requireContact } from '@/lib/crm/http';
import { CrmError } from '@/lib/crm/events';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const GET = handler(async (req: Request) => ok(await mySub(await requireContact(req))));
export const POST = handler(async (req: Request) => {
  const me = await requireContact(req);
  const b = await body<{ action?: unknown }>(req);
  if (b.action === 'accept') {
    const r = await acceptOnce(me);
    console.log(`[new-event] accept saved=${r.saved}`);
    return ok(r);
  }
  if (b.action === 'off' || b.action === 'on') return ok(await setEnabled(me, b.action === 'on'));
  throw new CrmError('bad_request', '未知操作');
});
