/** 指令 112 补充 3：POST —— 工作人员给**自己**发一条「新活动通知」测试（后台「设置」页按钮）。
 *  只发给点按钮的这个人自己的小程序账号（后台扫码绑定的，或当前登录账号本身）；不收任何 openid / contact / 收件人参数。
 *  返回 { result: { status, message, errcode, credits, via, landing, testSite } }；规则见 lib/crm/newEventSelfTest.ts */
import { sendSelfTest } from '@/lib/crm/newEventSelfTest';
import { handler, ok, requireStaffAny } from '@/lib/crm/http';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const POST = handler(async (req: Request) => {
  const s = await requireStaffAny(req, ['checkin', 'ops', 'finance']);
  return ok({ result: await sendSelfTest(s) });
});
