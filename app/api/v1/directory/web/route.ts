/**
 * GET /api/v1/directory/web（不用登录）—— 官网「会员企业名录」（指令 148）。
 * 只出上架、会籍有效、名片没下架、并且本人同意在官网展示（member_directory.web_visible，迁移 0070）的。
 * 小程序的 /api/v1/directory 不变。
 */
import { handler, ok } from '@/lib/crm/http';
import { listWebDirectory } from '@/lib/crm/directory';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const GET = handler(async () => ok(await listWebDirectory()));
