/**
 * GET /api/v1/courses —— 官网「课程」页（指令 148）：即将开讲 / 商会系列课 / 往期讲座与课件。不用登录。
 * 只给网站用；小程序的「课件 ›」照旧走 /api/v1/docs/lectures，这里不影响它。
 */
import { handler, ok, optionalContact } from '@/lib/crm/http';
import { listCourses } from '@/lib/courses';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const GET = handler(async (req: Request) => ok(await listCourses(await optionalContact(req))));
