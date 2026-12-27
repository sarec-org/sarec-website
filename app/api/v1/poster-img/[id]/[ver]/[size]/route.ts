/**
 * GET /api/v1/poster-img/<模板 id>/<版本>/<t.jpg | l.jpg> —— 1.7.0 模板图（小图 / 大图），从 Blob 取出原样返回。
 * 小程序只能下载本站域名的图，所以不直接给 Blob 地址。地址带版本号：版本对得上就长期缓存；对不上（换过图）给现在的图、只缓存 1 分钟。
 * 1.7.4：GET /api/v1/poster-img/<模板 id>/<版本>-<效果图版本>/<st.jpg | sl.jpg> —— 新版式模板的效果图（按示例字出的成品样子，
 * 按模板出一次存进 Blob，见 lib/org/posterSample.ts）。旧模板（legacy）没有效果图，404。
 * 指令 190-4：祝福模板版本带 g（如 3g）→ 新底图样子的小图 / 大图（lib/org/greetings.tsx greetPreview）。
 */
import { fail, siteUrl } from '@/lib/crm/http';
import { fetchTemplateImage, getTemplate, sampleVer } from '@/lib/org/posterTemplates';
import { isFillLayout } from '@/lib/org/posterFill';
import { getSample } from '@/lib/org/posterSample';
import { greetImgVer, greetPreview } from '@/lib/org/greetings';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 30;
type P = { params: { id: string; ver: string; size: string } };
const SIZES: Record<string, 't' | 'l' | 'st' | 'sl'> = { 't.jpg': 't', 'l.jpg': 'l', 'st.jpg': 'st', 'sl.jpg': 'sl' };
export async function GET(req: Request, { params }: P) {
  const size = SIZES[params.size];
  if (!size) return fail('not_found', '找不到这张图', 404);
  try {
    const t = await getTemplate(params.id);
    if (!t) return fail('not_found', '找不到这张图', 404);
    const fx = size === 'st' || size === 'sl';
    if (fx && !isFillLayout(t.fill_layout)) return fail('not_found', '这张模板没有效果图', 404);
    // 指令 190-4：祝福模板地址版本带「g」→ 新底图样子的选图图（对不上新底图就给老图）
    const greet = !fx && params.ver.endsWith('g') && t.purpose === 'greeting';
    const buf = fx ? await getSample(t, size, siteUrl(req)) : (greet && (await greetPreview(t, size as 't' | 'l'))) || (await fetchTemplateImage(t, size as 't' | 'l'));
    const same = fx ? sampleVer(t) === params.ver : greet ? greetImgVer(t) === params.ver : String(t.version) === params.ver;
    return new Response(new Uint8Array(buf), {
      headers: {
        'Content-Type': 'image/jpeg',
        'Content-Length': String(buf.length),
        'Cache-Control': same ? 'public, max-age=31536000, s-maxage=31536000, immutable' : 'public, max-age=60'
      }
    });
  } catch (e) {
    console.error('[poster-img]', size, e instanceof Error ? e.message : 'unknown');
    return fail('server_error', '图片暂时取不到，请稍后再试', 500);
  }
}
