/**
 * 节日祝福邮件的祝福图（指令 171）：商会公司版——商会徽章 ＋「中美房地产商会 敬贺」。
 * 和小程序祝福图同一个出图函数（renderGreeting，company 版式），邮件里用 720 宽 JPEG（小、各家邮箱都能显示）。
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { renderGreeting, type GreetCard } from './greetings';
import { ORG_SIGN } from '@/lib/crm/holidayMail';

/** 商会自己的「名片」：不印个人姓名、公司；落款一行「中美房地产商会 敬贺」，标志用商会徽章 */
export const ORG_CARD: GreetCard = { name: null, company: null, title: null, avatarUrl: null, logoUrl: null, phone: null };
let badge: Promise<Buffer> | null = null;
export function orgBadge(): Promise<Buffer> {
  if (!badge) badge = readFile(path.join(process.cwd(), 'lib/org/fonts/sarec-badge.png')).catch((e) => { badge = null; throw e; });
  return badge;
}

/** 底图（模板大图）→ 商会公司版祝福图（1080×1620 PNG） */
export async function holidayGreetingPng(image: Buffer, categoryKey: string | null, templateId: string | null = null): Promise<Buffer> {
  return renderGreeting({ image, style: 'company', card: ORG_CARD, line: ORG_SIGN, logo: await orgBadge(), categoryKey, templateId });
}

/** 邮件用：720 宽 JPEG */
export async function holidayGreetingJpeg(image: Buffer, categoryKey: string | null, templateId: string | null = null): Promise<Buffer> {
  const png = await holidayGreetingPng(image, categoryKey, templateId);
  return sharp(png).resize(720).jpeg({ quality: 84, mozjpeg: true }).toBuffer();
}
