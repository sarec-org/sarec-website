/**
 * 1.3.1 D：POST（multipart: file）—— “地产项目”名片模板的项目照片；?kind=logo（1.3.2 名片模板库）—— 公司 logo；
 * ?kind=wxqr（1.7.2 指令 106-4）—— 名片主人自己的微信二维码（名片上画它 + 「扫码加我微信」；没传就不画码）。上传后名片进入待审核。
 * 三种图都走"检测完才公开"：检测通过之前名片上还是原来那张（微信码 = 不画），本人看到新图。
 * DELETE ?kind=wxqr —— 删掉个人微信二维码（名片上不再画码）。只能动本人的。
 */
import { getPool } from '@/lib/db/client';
import { CrmError } from '@/lib/crm/events';
import { handler, ok, requireContact } from '@/lib/crm/http';
import { uploadImage } from '@/lib/crm/photos';
import { markCardContentChanged, myCard, updateMyCard, wechatQrReady, WXQR_CHECKING_NOTE } from '@/lib/crm/cards';
import { CHECKING_SLOT_NOTE, gateSlot } from '@/lib/crm/imageGate';
import { normalizeQr } from '@/lib/crm/wechatQr';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const POST = handler(async (req: Request) => {
  const me = await requireContact(req);
  const form = await req.formData().catch(() => null);
  const f = form?.get('file');
  const kind = new URL(req.url).searchParams.get('kind');
  const logo = kind === 'logo';
  const wxqr = kind === 'wxqr';
  if (!f || typeof f === 'string') throw new CrmError('bad_request', wxqr ? '请选择微信二维码图片' : logo ? '请选择公司 logo 图片' : '请选择项目照片');
  if (f.size > 6 * 1024 * 1024) throw new CrmError('bad_request', '图片太大了，请换一张');
  if (wxqr) {
    // 必须检测完才上名片：迁移 0058 / 0048 没跑时不收
    if (!(await wechatQrReady())) throw new CrmError('not_ready', '这个功能还没开通，请过几天再试');
    const buf = await normalizeQr(Buffer.from(await f.arrayBuffer()));
    const url = await uploadImage('card', buf, { maxSide: 800, png: true });
    await getPool().query(`INSERT INTO member_cards (contact_id) VALUES ($1) ON CONFLICT (contact_id) DO NOTHING`, [me]);
    const g = await gateSlot('card_wxqr', me, url, me);
    if (g.risky) throw new CrmError('content_risky', '这张图片没通过微信内容检测，请换一张');
    // 以前检测通过过的同一张图（几乎不会发生，地址每次都是新的）才直接上名片
    if (!g.checking) await getPool().query(`UPDATE member_cards SET wechat_qr_url = $2, updated_at = now() WHERE contact_id = $1`, [me, url]);
    await markCardContentChanged(me);
    return ok({ wechatQrUrl: url, checking: g.checking, message: g.checking ? WXQR_CHECKING_NOTE : '已放到名片上', card: await myCard(me) });
  }
  const url = await uploadImage('card', Buffer.from(await f.arrayBuffer()), { maxSide: logo ? 600 : 1200 });
  await getPool().query(`INSERT INTO member_cards (contact_id) VALUES ($1) ON CONFLICT (contact_id) DO NOTHING`, [me]);
  // 指令 36：新图检测完才对别人显示（原来那张先不换）；本人看到新图。老字段不变，新加 checking / message
  const g = await gateSlot(logo ? 'logo' : 'card_photo', me, url, me);
  const extra = g.checking ? { checking: true, message: CHECKING_SLOT_NOTE } : {};
  if (logo) {
    if (!g.checking) await getPool().query(`UPDATE member_cards SET logo_url = $2, updated_at = now() WHERE contact_id = $1`, [me, url]);
    await markCardContentChanged(me);
    return ok({ logoUrl: url, ...extra });
  }
  if (!g.checking) await getPool().query(`UPDATE member_cards SET project_photo_url = $2, updated_at = now() WHERE contact_id = $1`, [me, url]);
  await markCardContentChanged(me);
  return ok({ projectPhotoUrl: url, ...extra });
});

export const DELETE = handler(async (req: Request) => {
  const me = await requireContact(req);
  if (new URL(req.url).searchParams.get('kind') !== 'wxqr') throw new CrmError('bad_request', '只能在这里删微信二维码');
  const card = await updateMyCard(me, { wechatQrUrl: null });
  return ok({ card, message: '已删掉，名片上不再显示二维码' });
});
