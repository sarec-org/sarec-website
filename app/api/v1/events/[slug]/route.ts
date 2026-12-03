/** GET /api/v1/events/:slug —— 活动详情 + 本人报名状态 + 本次需回答的必答题（预览，不写数据） */
import { previewRegistration } from '@/lib/crm/flow';
import { handler, isMiniProgramRequest, isMp12, isMp131, mp131Safe, ok, optionalContact } from '@/lib/crm/http';
import { getPool } from '@/lib/db/client';
import { seatStatus, takenSeats } from '@/lib/crm/seats';
import { noMoney } from '@/lib/noMoney';
import { geocode } from '@/lib/crm/geo';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const GET = handler(async (req: Request, { params }: { params: { slug: string } }) => {
  const data = await previewRegistration(params.slug, await optionalContact(req));
  if (await isMp12(req)) {
    const d = data as { event?: { summary?: string | null } };
    if (d.event && 'summary' in d.event) d.event.summary = noMoney(d.event.summary);
  }
  // 1.3.1 B：详情页也显示名额状态（名额充足 / 所剩不多 / 已满可候补）
  const d2 = data as { event?: { capacity?: number | null; seat?: unknown } };
  if (d2.event) {
    const { rows } = await getPool().query<{ id: string }>(`SELECT id FROM events WHERE slug = $1`, [params.slug]);
    if (rows[0]) {
      // 1.4.1：剩下的都是留给会员的座位时，对非会员显示“已满可候补”（不然页面说有名额、报名却进候补）
      const me = await optionalContact(req);
      const { reservedForMembersLeft } = await import('@/lib/crm/seats');
      const left = me ? await reservedForMembersLeft(getPool(), rows[0].id, me) : 0;
      const cap = d2.event.capacity ?? null;
      d2.event.seat = seatStatus(cap == null ? null : Math.max(0, cap - left), await takenSeats(getPool(), rows[0].id));
    }
    // 1.4.0：「导航」用的经纬度（按街道地址查一次存起来；查不到为 null，小程序退回复制地址）
    const d3 = data as { event?: { address?: string | null; geo?: unknown } };
    if (d3.event) d3.event.geo = await geocode(d3.event.address);
    // 1.7.4 课件重设计：讲座类活动永远有「课件」块（isLecture + 课件状态 + 我勾没勾通知 + 能不能传）
    const { eventSlidesState } = await import('@/lib/docs/lectures');
    const st = await eventSlidesState(params.slug, await optionalContact(req)).catch((e) => {
      console.error('[event] slides state', e instanceof Error ? e.message.slice(0, 80) : 'error');
      return null;
    });
    if (st) Object.assign(d2.event, { isLecture: st.isLecture, slides: st.slides });
  }
  // 指令 136：设了成品海报 → 多给 finishedPoster（原图＋转发用的上半部分 5:4）；小程序来的请求，封面换成转发用的那张
  // （1.7.4 的包顶部图和转发卡片都取 coverUrl；整张原样显示要等 1.7.5 读 finishedPoster）。没传成品海报的活动一个字都不变。
  if (d2.event) {
    const fp = await import('@/lib/crm/finishedPoster').then((m) => m.activeFinished(params.slug)).catch(() => null);
    if (fp) {
      const ev = d2.event as { coverUrl?: string | null; finishedPoster?: unknown };
      ev.finishedPoster = { url: fp.url, shareUrl: fp.shareUrl };
      if (await isMiniProgramRequest(req)) ev.coverUrl = fp.shareUrl;
    }
  }
  return ok(isMp131(req) ? mp131Safe(data) : data);
});
