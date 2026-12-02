/** GET /api/v1/staff/events/:id/guest-poster[?inline=1] —— 周五会嘉宾海报 PNG（照东哥 11 号海报的结构，全部程序排版；指令 133） */
import { handler, requireStaffAny } from '@/lib/crm/http';
import { lecturePosterPng } from '@/lib/crm/lecturePoster';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const GET = handler(async (req: Request, { params }: { params: { id: string } }) => {
  await requireStaffAny(req, ['ops', 'checkin']);
  const { png, slug } = await lecturePosterPng(params.id);
  const inline = new URL(req.url).searchParams.get('inline');
  return new Response(new Uint8Array(png), {
    headers: { 'Content-Type': 'image/png', 'Cache-Control': 'no-store', ...(inline ? {} : { 'Content-Disposition': `attachment; filename="guest-poster-${slug}.png"` }) }
  });
});
