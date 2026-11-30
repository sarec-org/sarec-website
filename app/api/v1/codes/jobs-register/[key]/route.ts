/**
 * GET /api/v1/codes/jobs-register/:key.png —— 指令 116「登记接活」正式版小程序码（公开只读）。
 * key 只认 lib/crm/jobs-register-codes.ts 里固定的 4 个（家政保洁 / 装修 / 设计 / 工人通用），别的 404；不接受任意 path。
 * 生成一次永久存 Blob（miniProgramCode），以后直接用存好的；没有微信配置时报错，不换成网页码。
 */
import { CrmError } from '@/lib/crm/events';
import { handler } from '@/lib/crm/http';
import { findJobsRegisterCode, jobsRegisterPath } from '@/lib/crm/jobs-register-codes';
import { miniProgramPathCode } from '@/lib/crm/wechat';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const GET = handler(async (_req: Request, { params }: { params: { key: string } }) => {
  const c = findJobsRegisterCode(params.key);
  if (!c) throw new CrmError('not_found', '没有这个登记码');
  const png = await miniProgramPathCode(jobsRegisterPath(c), `jobs_register ${c.key}`);
  return new Response(new Uint8Array(png), { headers: { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=86400, s-maxage=604800' } });
});
