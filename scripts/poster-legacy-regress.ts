/**
 * legacy 模板回归（0062）：同一批模板图＋同一份活动信息，用当前代码出图，存 PNG 和 sha256。
 * 在改动前（origin/main）和改动后各跑一次，逐字节比。不连库、不连网（图和清单事先存本机）。
 * 用法：pnpm dlx tsx scripts/poster-legacy-regress.ts <清单.json> <图目录> <输出目录>
 */
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import QRCode from 'qrcode';
import { renderPoster, type PosterInfo } from '@/lib/org/posterRender';

async function main() {
  const [list, imgDir, out] = process.argv.slice(2);
  await mkdir(out, { recursive: true });
  const tpls = JSON.parse(await readFile(list, 'utf8')) as { code: string; box: never; ink: string | null; badge_pos: string | null }[];
  const qr = await QRCode.toBuffer('https://sinoamericanrec.org/zh/e/legacy-regress', { margin: 1, width: 480 });
  const info: PosterInfo = { title: '周五例会 · 12 月第一期', when: '12/4 周五 14:00–17:00', locationName: '商会会所', address: '500 S Hacienda Blvd, City of Industry, CA 91745', organizer: '中美房地产商会', date: '12月4日（周五）', time: '14:00 – 17:00', orgLogoUrl: null };
  const lines: string[] = [];
  for (const t of tpls) {
    const image = await readFile(path.join(imgDir, `${t.code}.jpg`));
    const png = await renderPoster({ image, box: t.box, ink: t.ink, info, qr, badgePos: t.badge_pos });
    await writeFile(path.join(out, `${t.code}.png`), png);
    lines.push(`${createHash('sha256').update(png).digest('hex')}  ${t.code}.png`);
  }
  await writeFile(path.join(out, 'sha256.txt'), lines.join('\n') + '\n');
  console.log(lines.join('\n'));
}
main().catch((e) => { console.error(e); process.exit(1); });
