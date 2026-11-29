/** 1.7.2（指令 106-4）：名片主人自己的微信二维码——上传时的图片整理 */
import sharp from 'sharp';
import { CrmError } from './events';

/**
 * 微信二维码图：必须是能解开的图片；去掉四周的纯色白边，补成正方形白底 PNG（名片上的码框是正方形）。
 * 不在服务器上认码（没有解码库）：小程序那边选图后让本人框住二维码那一块再传。
 */
export async function normalizeQr(input: Buffer): Promise<Buffer> {
  let meta: sharp.Metadata;
  try {
    meta = await sharp(input, { failOn: 'error' }).metadata();
  } catch {
    throw new CrmError('bad_request', '这不是图片，请从相册选微信二维码图片');
  }
  if (!meta.width || !meta.height || !meta.format || !['jpeg', 'png', 'webp', 'heif', 'gif'].includes(meta.format)) throw new CrmError('bad_request', '这不是图片，请从相册选微信二维码图片');
  if (Math.min(meta.width, meta.height) < 120) throw new CrmError('bad_request', '图片太小了，扫不出来，请换一张清楚的二维码图片');
  const flat = await sharp(input, { failOn: 'none' }).rotate().flatten({ background: '#FFFFFF' }).png().toBuffer();
  let trimmed = flat;
  try {
    trimmed = await sharp(flat).trim({ background: '#FFFFFF', threshold: 18 }).png().toBuffer();
  } catch {
    trimmed = flat; // 整张都是一个颜色：不裁
  }
  const m2 = await sharp(trimmed).metadata();
  const side = Math.max(m2.width ?? 0, m2.height ?? 0);
  const pad = Math.round(side * 0.06); // 二维码四周要留一点白（静区），不然不好扫
  const full = side + pad * 2;
  return sharp(trimmed)
    .extend({ top: Math.floor((full - (m2.height ?? 0)) / 2), bottom: Math.ceil((full - (m2.height ?? 0)) / 2), left: Math.floor((full - (m2.width ?? 0)) / 2), right: Math.ceil((full - (m2.width ?? 0)) / 2), background: '#FFFFFF' })
    .png()
    .toBuffer();
}
