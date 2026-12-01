/**
 * 海报新版式（0062）本机出图对比（不连库、不连网）：db/seed/friday_meeting_174.json 的 15 张底图 × 4 组数据，走服务器同一个出图函数 renderFillPoster。
 * 用法（在仓库根目录）：pnpm dlx tsx scripts/poster-fill-samples.ts [输出目录]
 * 输出：<输出目录>/<编号>_<数据>.png；码用 海报模板库 里的商会小程序码。
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { fillInfoOf, isFillLayout, parseFillOpts, renderFillPoster } from '@/lib/org/posterFill';
import { clean } from '@/lib/org/posterRender';

const LIB = path.join(homedir(), 'WeChatProjects/海报模板库');
const OUT = process.argv[2] || path.join(LIB, '重做/第3步_服务器出图对比/服务器出图');
const QR = path.join(LIB, '给东哥手机看/感恩节祝福_1126/商务款_带地址二维码/小程序码.png');
const ORG = '中美房地产商会';
const at = (s: string) => new Date(s);
const ADDR = '500 S Hacienda Blvd, City of Industry, CA 91745';

const DATA: Record<string, Parameters<typeof fillInfoOf>[0]> = {
  // 1 和样张同一套字（对比用）
  '1样张同款': { title: '周五例会', theme: '2027 南加州商业地产：利率回落后的机会', guest: '陈思远 · 资深商业地产投资人', starts_at: at('2026-12-04T22:00:00Z'), ends_at: at('2026-12-05T01:00:00Z'), timezone: 'America/Los_Angeles', location_name: '商会会所', address: ADDR },
  // 2 没嘉宾、主题两行、长地点名、长地址、跨中午
  '2没嘉宾长地址': { title: '周五例会', theme: '从洛杉矶到尔湾：2027 年南加州华人社区商业物业租售趋势与贷款新规全解读', guest: null, starts_at: at('2026-12-04T18:00:00Z'), ends_at: at('2026-12-04T22:00:00Z'), timezone: 'America/Los_Angeles', location_name: '太平洋棕榈度假酒店二楼大宴会厅（Grand Ballroom）', address: 'One Industry Hills Parkway, Grand Ballroom Level 2, City of Industry, CA 91744' },
  // 3 英文
  '3英文': { title: 'Friday Members Meeting', theme: 'Commercial Real Estate Outlook 2027: Opportunities After Rate Cuts', guest: 'David Chen · Senior CRE Investor', starts_at: at('2026-12-04T22:00:00Z'), ends_at: at('2026-12-05T01:00:00Z'), timezone: 'America/Los_Angeles', location_name: 'SAREC Clubhouse', address: ADDR },
  // 4 没主题没嘉宾、地点名就是主办方（地址第一段升成地点行）、晚上、没结束时间
  '4没主题没嘉宾': { title: '周五例会', theme: null, guest: null, starts_at: at('2026-12-05T02:30:00Z'), ends_at: null, timezone: 'America/Los_Angeles', location_name: ORG, address: ADDR }
};

async function main() {
  await mkdir(OUT, { recursive: true });
  const seed = JSON.parse(await readFile(path.join(process.cwd(), 'db/seed/friday_meeting_174.json'), 'utf8')) as { templates: { code: string; slot: string; src: string; fill_layout: string; fill_opts: unknown }[] };
  const qr = await readFile(QR);
  const only = process.env.ONLY?.split(',');
  for (const t of seed.templates) {
    if (only && !only.includes(t.slot)) continue;
    if (!isFillLayout(t.fill_layout)) throw new Error(t.code);
    // 和上架时一样：底图裁成 1080×1620 JPEG（posterTemplates.makeImages 同参数）
    const image = await sharp(path.join(LIB, t.src)).rotate().resize(1080, 1620, { fit: 'cover', position: 'centre' }).jpeg({ quality: 86, mozjpeg: true }).toBuffer();
    const opts = parseFillOpts(t.fill_opts);
    for (const [k, ev] of Object.entries(DATA)) {
      if (process.env.DATA && !k.startsWith(process.env.DATA)) continue;
      const t0 = Date.now();
      const png = await renderFillPoster({ image, layout: t.fill_layout, opts, qr, info: fillInfoOf(ev, ORG, opts, clean, null) });
      await writeFile(path.join(OUT, `${t.slot}_${k}.png`), png);
      console.log(t.slot, k, `${Date.now() - t0}ms`, `${Math.round(png.length / 1024)}KB`);
    }
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
