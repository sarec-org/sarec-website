/**
 * 周五会「嘉宾海报」（指令 133）：后台活动页「嘉宾海报」那一块。
 * GET  → { ready, extra, guests }
 * POST { action: 'extra', extra: { series, titleEn, subtitle, audience, phone, banner, slogan } }  保存海报上的其他字
 *      { action: 'add' | 'update', id?, name, tag, topic }  /  { action: 'delete' | 'up' | 'down' | 'clear_photo', id }
 * 只有运营能改（和改活动同一个权限）。
 */
import { body, handler, ok, requireStaff } from '@/lib/crm/http';
import { guestAction, lectureState, saveExtra } from '@/lib/crm/lecturePoster';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const GET = handler(async (req: Request, { params }: { params: { id: string } }) => {
  await requireStaff(req, 'ops');
  return ok(await lectureState(params.id));
});

export const POST = handler(async (req: Request, { params }: { params: { id: string } }) => {
  const s = await requireStaff(req, 'ops');
  const b = await body<Record<string, unknown>>(req);
  if (b.action === 'extra') return ok(await saveExtra(s, params.id, b));
  return ok(await guestAction(s, params.id, b));
});
