/**
 * 宋体大标题（指令 130）本机对比：A1–A3 × 标题 2 / 6 / 12 字＋生僻字 × 宋体（默认）vs 黑体，走 renderFillPoster。
 * 用法：pnpm dlx tsx scripts/poster-serif-samples.ts <输出目录>
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { fillInfoOf, isFillLayout, parseFillOpts, renderFillPoster } from '@/lib/org/posterFill';
import { clean } from '@/lib/org/posterRender';

const LIB = path.join(homedir(), 'WeChatProjects/海报模板库');
const QR = path.join(LIB, '给东哥手机看/感恩节祝福_1126/商务款_带地址二维码/小程序码.png');
const TITLES: Record<string, string> = { '2字': '例会', '6字': '新春投资讲座', '12字': '南加州商业地产投资分享会', '生僻字': '陈喆·犇龘分享会' };
async function main() {
  const out = process.argv[2];
  await mkdir(out, { recursive: true });
  const seed = JSON.parse(await readFile(path.join(process.cwd(), 'db/seed/friday_meeting_174.json'), 'utf8')) as { templates: { slot: string; src: string; fill_layout: string; fill_opts: Record<string, unknown> }[] };
  const qr = await readFile(QR);
  for (const t of seed.templates.filter((x) => ['A1', 'A2', 'A3'].includes(x.slot))) {
    if (!isFillLayout(t.fill_layout)) continue;
    const image = await sharp(path.join(LIB, t.src)).resize(1080, 1620, { fit: 'cover' }).jpeg({ quality: 86 }).toBuffer();
    for (const font of ['serif', 'sans'] as const) {
      const opts = parseFillOpts({ ...t.fill_opts, titleFont: font });
      for (const [k, title] of Object.entries(TITLES)) {
        const ev = { title, theme: '2027 南加州商业地产：利率变化中的机会', guest: '陈思远 · 资深商业地产投资人', starts_at: new Date('2026-12-04T22:00:00Z'), ends_at: new Date('2026-12-05T01:00:00Z'), timezone: 'America/Los_Angeles', location_name: '商会会所', address: '500 S Hacienda Blvd, City of Industry, CA 91745' };
        const t0 = Date.now();
        const png = await renderFillPoster({ image, layout: t.fill_layout, opts, qr, info: fillInfoOf(ev, '中美房地产商会', opts, clean, null, '周五例会') });
        await writeFile(path.join(out, `${t.slot}_${font === 'serif' ? '宋体' : '黑体'}_${k}.png`), png);
        console.log(t.slot, font, k, `${Date.now() - t0}ms`);
      }
    }
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
