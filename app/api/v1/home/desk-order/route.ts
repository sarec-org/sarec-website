/**
 * GET /api/v1/home/desk-order → { ok, order: string[], month: 'YYYY-MM' } —— 1.7.5 指令 144 补充：小程序首页功能格顺序。
 * 公开、不要登录、不看是谁（人人同一份），所以能让 CDN 缓存 1 小时：数据库一小时最多被问一次。
 * 当月顺序在当月第一次请求时按上月点击数算好存起来，当月不变（lib/crm/deskOrder.ts）。
 */
import { NextResponse } from 'next/server';
import { handler } from '@/lib/crm/http';
import { deskOrder } from '@/lib/crm/deskOrder';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const GET = handler(async () => {
  const { order, month } = await deskOrder();
  return NextResponse.json(
    { ok: true, order, month },
    { headers: { 'Cache-Control': 'public, max-age=0, s-maxage=3600, stale-while-revalidate=600' } }
  );
});
