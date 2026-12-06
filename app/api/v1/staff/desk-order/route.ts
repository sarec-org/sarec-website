/**
 * 后台「设置 › 首页功能格顺序」（1.7.5 指令 144 补充；管理员）。
 * GET → 本月顺序：每格的位置、本月 / 上月点击数、是否锁定、是不是前两排固定格。
 * POST { action: 'lock', key, pos } 锁到第几位（马上生效到本月顺序，其余不重排）
 *      { action: 'unlock', key }    解锁（留在原位，下次重排跟着点击数走）
 *      { action: 'rerank' }         立即按上月点击数重排本月（锁定的不动）
 *      { action: 'reset' }          恢复默认顺序：清掉排序结果和所有锁定（点击数不清）
 * 小程序那边的顺序接口有 CDN 缓存，改完最晚 1 小时看到。
 */
import { CrmError } from '@/lib/crm/events';
import { body, handler, ok, requireStaff } from '@/lib/crm/http';
import { actor, audit } from '@/lib/crm/staff';
import { getPool } from '@/lib/db/client';
import { deskAdmin, lockTile, rerankNow, resetDefault, unlockTile } from '@/lib/crm/deskOrder';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const GET = handler(async (req: Request) => {
  await requireStaff(req, 'admin');
  return ok({ ...(await deskAdmin()) });
});

export const POST = handler(async (req: Request) => {
  const s = await requireStaff(req, 'admin');
  const b = await body<{ action?: string; key?: string; pos?: number }>(req);
  const who = actor(s);
  const key = typeof b.key === 'string' ? b.key : '';
  switch (b.action) {
    case 'lock':
      await lockTile(key, Number(b.pos), who);
      break;
    case 'unlock':
      await unlockTile(key);
      break;
    case 'rerank':
      await rerankNow(who);
      break;
    case 'reset':
      await resetDefault(who);
      break;
    default:
      throw new CrmError('bad_request', '请选择操作');
  }
  await audit(getPool() as never, s, `home_desk_${b.action}`, 'home_desk', key || 'all', { after: b.action === 'lock' ? { key, pos: b.pos } : { key: key || undefined } });
  return ok({ ...(await deskAdmin()) });
});
