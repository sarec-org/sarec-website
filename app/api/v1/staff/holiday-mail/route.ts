/** 节日祝福邮件（指令 171；只有管理员）
 *  GET  ?key=<节日>  —— 总开关、额度、收件人数、每个节日的开关 / 文字 / 祝福图 / 统计，key 那个节日（不传 = 下一个开着的）带一封预览
 *  POST { action: 'live', on }                 —— 总开关
 *       { action: 'switch', key, on }          —— 某个节日的开关
 *       { action: 'text', key, subject, body } —— 改文字（都空 = 恢复默认）
 *       { action: 'test', key }                —— 先发给我自己看一封（只发当前登录管理员自己的邮箱） */
import { body, handler, ok, requireStaff } from '@/lib/crm/http';
import { holidayMailAction, holidayMailOverview } from '@/lib/crm/holidayMail';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;
export const GET = handler(async (req: Request) => {
  const s = await requireStaff(req, 'admin');
  return ok(await holidayMailOverview(s, new URL(req.url).searchParams.get('key')));
});
export const POST = handler(async (req: Request) => {
  const s = await requireStaff(req, 'admin');
  return ok(await holidayMailAction(s, await body(req)));
});
