/**
 * POST /api/v1/home/desk-click { key } → 204 —— 1.7.5 指令 144 补充：小程序首页点了哪一格，只计数。
 * 公开、不要登录。不存 openid / IP / 联系人：只按（洛杉矶月份, key）加 1（home_desk_clicks）。
 * key 不在白名单（也不是已开的俱乐部）→ 400。
 * 防刷：同一个 IP 1 分钟最多计 30 次（计数只在本函数实例的内存里，IP 不落库）；超了照样回 204，只是不计。
 */
import { NextResponse } from 'next/server';
import { body, handler } from '@/lib/crm/http';
import { recordClick } from '@/lib/crm/deskOrder';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const WINDOW_MS = 60_000;
const MAX_PER_WINDOW = 30;
const hits = new Map<string, { n: number; at: number }>();
function limited(ip: string): boolean {
  const now = Date.now();
  if (hits.size > 5000) hits.forEach((v, k) => { if (now - v.at > WINDOW_MS) hits.delete(k); });
  const h = hits.get(ip);
  if (!h || now - h.at > WINDOW_MS) { hits.set(ip, { n: 1, at: now }); return false; }
  h.n += 1;
  return h.n > MAX_PER_WINDOW;
}
const noContent = () => new NextResponse(null, { status: 204, headers: { 'Cache-Control': 'no-store' } });

export const POST = handler(async (req: Request) => {
  const b = await body<{ key?: unknown }>(req);
  const ip = (req.headers.get('x-forwarded-for') || '').split(',')[0].trim() || 'unknown';
  if (limited(ip)) return noContent();
  await recordClick(b?.key);
  return noContent();
});
