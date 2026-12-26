/**
 * GET /api/v1/holiday-mail/img/<祝福模板 id>/<版本>.jpg（不登录：邮件客户端直接取图）
 * —— 指令 171 节日祝福邮件里的祝福图：商会公司版（商会徽章 ＋「中美房地产商会 敬贺」），720 宽 JPEG。
 * 只出上架的祝福模板，图里没有任何个人信息；地址带模板版本号，CDN 长缓存（模板换图版本号会变）。
 */
import { fail, handler, siteUrl } from '@/lib/crm/http';
import { fetchTemplateImage, getTemplate } from '@/lib/org/posterTemplates';
import { holidayGreetingJpeg } from '@/lib/org/holidayMailArt';
import { getPool } from '@/lib/db/client';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 30;

export const GET = handler(async (req: Request, { params }: { params: { id: string; v: string } }) => {
  const m = /^(\d{1,6})\.jpg$/.exec(params.v);
  if (!m) return fail('not_found', '没有这张图', 404);
  const tpl = await getTemplate(params.id);
  if (!tpl || tpl.purpose !== 'greeting' || tpl.status !== 'active' || tpl.version !== Number(m[1])) return fail('not_found', '没有这张图', 404);
  const { rows } = await getPool().query<{ ok: boolean }>(`SELECT active AND purpose = 'greeting' AS ok FROM poster_categories WHERE key = $1`, [tpl.category_key]);
  if (!rows[0]?.ok) return fail('not_found', '没有这张图', 404);
  let jpg: Buffer;
  try {
    jpg = await holidayGreetingJpeg(await fetchTemplateImage(tpl, 'l', siteUrl(req)), tpl.category_key, tpl.id);
  } catch (e) {
    console.error('[holiday-mail img]', e instanceof Error ? e.message : 'unknown');
    return fail('greeting_failed', '祝福图暂时出不来', 500);
  }
  return new Response(new Uint8Array(jpg), {
    headers: { 'Content-Type': 'image/jpeg', 'Content-Length': String(jpg.length), 'Cache-Control': 'public, max-age=86400, s-maxage=31536000, immutable' }
  });
});
