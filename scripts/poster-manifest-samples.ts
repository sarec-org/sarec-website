/**
 * 上架清单（manifest.json：39 张）逐张本机出图核对：走 renderFillPoster，标题用该类常见活动名，信息用真实格式。
 * 用法：pnpm dlx tsx scripts/poster-manifest-samples.ts <manifest.json> <输出目录>
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { fillInfoOf, isFillLayout, parseFillOpts, renderFillPoster } from '@/lib/org/posterFill';
import { clean } from '@/lib/org/posterRender';

const LIB = path.join(homedir(), 'WeChatProjects/海报模板库');
const QR = path.join(LIB, '给东哥手机看/感恩节祝福_1126/商务款_带地址二维码/小程序码.png');
const CAT: Record<string, [string, string, string]> = {
  friday_meeting: ['周五例会', '周五例会', '2027 南加州商业地产：利率变化中的机会'],
  seminar: ['讲座', '新春投资讲座', '2027 南加州房市展望：买房、换房怎么选'],
  roundtable: ['圆桌会', '企业家圆桌', '利率回落后，中小企业主怎么配置资产'],
  mixer: ['交流沙龙', '会员交流沙龙', '跨境置业经验分享：加州买房的那些坑'],
  guandan: ['掼蛋局', '掼蛋牌友会', '以牌会友，新手欢迎，老会员现场带打'],
  mahjong: ['麻将局', '麻将牌友会', '以牌会友，新手欢迎，现场有老会员带'],
  dinner: ['聚餐', '会员年末聚餐', '南加州粤菜，欢迎带家属'],
  open_house: ['开放日', 'Irvine 新房开放日', 'Irvine 新房社区三处样板房，现场有经纪讲解'],
  appreciation: ['客户答谢会', '会员答谢会', '感谢一年来的支持：会员答谢茶会，现场有小礼物']
};
async function main() {
  const [mf, out] = process.argv.slice(2);
  await mkdir(out, { recursive: true });
  const m = JSON.parse(await readFile(mf, 'utf8')) as { templates: { code: string; category_key: string; src: string; fill_layout: string; fill_opts: unknown }[] };
  const qr = await readFile(QR);
  for (const t of m.templates) {
    if (!isFillLayout(t.fill_layout)) throw new Error(t.code);
    const image = await sharp(path.join(LIB, t.src)).rotate().resize(1080, 1620, { fit: 'cover' }).jpeg({ quality: 86, mozjpeg: true }).toBuffer();
    const opts = parseFillOpts(t.fill_opts);
    const [catName, title, theme] = CAT[t.category_key];
    const ev = { title, theme, guest: '陈思远 · 资深商业地产投资人', starts_at: new Date('2026-12-04T22:00:00Z'), ends_at: new Date('2026-12-05T01:00:00Z'), timezone: 'America/Los_Angeles', location_name: '商会会所', address: '500 S Hacienda Blvd, City of Industry, CA 91745' };
    await writeFile(path.join(out, `${t.code}.png`), await renderFillPoster({ image, layout: t.fill_layout, opts, qr, info: fillInfoOf(ev, '中美房地产商会', opts, clean, null, catName) }));
    console.log(t.code);
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
