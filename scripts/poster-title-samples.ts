/**
 * 程序大标题（指令 128）本机效果：标题 2 / 6 / 12 字（＋超 12 字退回分类名）× 几张底图，走 renderFillPoster。
 * 现有底图里 B / D 方向画了标题字，这里先不管（opts 去掉 painted 硬画一层，看位置和质感）；无字底图到了再换素材重出。
 * 用法：pnpm dlx tsx scripts/poster-title-samples.ts <输出目录>
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { fillInfoOf, isFillLayout, parseFillOpts, renderFillPoster } from '@/lib/org/posterFill';
import { clean } from '@/lib/org/posterRender';

const LIB = path.join(homedir(), 'WeChatProjects/海报模板库');
const QR = path.join(LIB, '给东哥手机看/感恩节祝福_1126/商务款_带地址二维码/小程序码.png');
const TITLES: Record<string, string> = {
  '2字': '例会', '6字': '新春投资讲座', '12字': '南加州商业地产投资分享会', '超长退回分类名': '2027 年南加州华人社区商业物业租售趋势与贷款新规讲座', '英文': 'Friday Members Meeting'
};
async function main() {
  const out = process.argv[2];
  await mkdir(out, { recursive: true });
  const seed = JSON.parse(await readFile(path.join(process.cwd(), 'db/seed/friday_meeting_174.json'), 'utf8')) as { templates: { slot: string; src: string; fill_layout: string; fill_opts: Record<string, unknown> }[] };
  const qr = await readFile(QR);
  for (const t of seed.templates.filter((x) => (process.env.ONLY ?? 'A1,A2,C1,D6,D1,B1').split(',').includes(x.slot))) {
    if (!isFillLayout(t.fill_layout)) continue;
    const image = await sharp(path.join(LIB, t.src)).resize(1080, 1620, { fit: 'cover' }).jpeg({ quality: 86 }).toBuffer();
    const { painted: _p, ...rest } = t.fill_opts;
    const opts = parseFillOpts(rest);
    for (const [k, title] of Object.entries(TITLES)) {
      const ev = { title, theme: k === '超长退回分类名' ? null : '2027 南加州商业地产：利率回落后的机会', guest: '陈思远 · 资深商业地产投资人', starts_at: new Date('2026-12-04T22:00:00Z'), ends_at: new Date('2026-12-05T01:00:00Z'), timezone: 'America/Los_Angeles', location_name: '商会会所', address: '500 S Hacienda Blvd, City of Industry, CA 91745' };
      const png = await renderFillPoster({ image, layout: t.fill_layout, opts, qr, info: fillInfoOf(ev, '中美房地产商会', opts, clean, null, '周五例会') });
      await writeFile(path.join(out, `${t.slot}_${k}.png`), png);
      console.log(t.slot, k);
    }
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
