/** POST /api/v1/events/:slug/subscribe { accepted: [模板ID 或 'day_before' / 'two_hours' / 'photos' / 'slides'] } —— 小程序：用户允许的活动提醒 */
import { savePhotoSubscription, saveSubscriptions, subscribeTemplates } from '@/lib/crm/reminders';
import { saveSlidesSubscription, slidesTemplate } from '@/lib/docs/slidesNotify';
import { newEventTemplate } from '@/lib/crm/newEventNotify';
import { body, handler, ok, requireContact } from '@/lib/crm/http';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const POST = handler(async (req: Request, { params }: { params: { slug: string } }) => {
  const me = await requireContact(req);
  const b = await body<{ accepted?: unknown }>(req);
  let accepted = Array.isArray(b.accepted) ? b.accepted.filter((x): x is string => typeof x === 'string').slice(0, 5) : [];
  // 1.7.2 指令 107：「新活动通知」不是某一场的提醒，小程序另走 /api/v1/me/new-event-notify 记次数；这里混进来了就拿掉（不重复记）
  const ne = await newEventTemplate();
  if (ne || accepted.includes('newEvent')) {
    accepted = accepted.filter((a) => a !== 'newEvent' && a !== ne?.id);
    if (!accepted.length) return ok({ saved: [], confirmSent: false });
  }
  // 1.7.2：「讲座后把课件发给我」（slides 模板）——单独存，从 accepted 里拿掉再走下面的老逻辑
  const sl = await slidesTemplate();
  const isSlides = (a: string) => a === 'slides' || (!!sl && a === sl.id);
  if (accepted.some(isSlides)) {
    const r = await saveSlidesSubscription(me, params.slug, accepted);
    console.log(`[subscribe] slides saved=${r.saved} sentNow=${r.sentNow}`);
    accepted = accepted.filter((a) => !isSlides(a));
    if (!accepted.length) return ok({ saved: r.saved ? ['slides'] : [], confirmSent: false });
  }
  // 日志只记模板 ID、结果和错误码，不记个人信息
  // 1.2：签到后“照片上传时通知我”（photos 模板）
  const ph = subscribeTemplates().photos;
  if (accepted.includes('photos') || (ph && accepted.includes(ph.id))) {
    const r = await savePhotoSubscription(me, params.slug, accepted);
    console.log(`[subscribe] photos saved=${r.saved}`);
    if (accepted.every((a) => a === 'photos' || a === ph?.id)) return ok({ saved: r.saved ? ['photos'] : [], confirmSent: false });
  }
  try {
    const r = await saveSubscriptions(me, params.slug, accepted);
    console.log(`[subscribe] accepted=${JSON.stringify(accepted)} saved=${JSON.stringify(r.saved)} confirmSent=${r.confirmSent}${r.confirmError ? ` confirmError=${r.confirmError}` : ''}`);
    return ok({ saved: r.saved, confirmSent: r.confirmSent });
  } catch (e) {
    console.log(`[subscribe] accepted=${JSON.stringify(accepted)} error=${(e as { code?: string }).code ?? (e instanceof Error ? e.message.slice(0, 80) : 'error')}`);
    throw e;
  }
});
