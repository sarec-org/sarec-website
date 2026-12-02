/**
 * 嘉宾海报（指令 133）本机效果图：内容照抄东哥 11_公开课_SAREC.jpg，照片用示例头像（从 AI 底图里裁的人像，图上标「示例」，不是真人照片）。
 * 用法：pnpm dlx tsx scripts/lecture-poster-sample.ts <输出目录> [示例头像1.jpg 示例头像2.jpg …]
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import QRCode from 'qrcode';
import { lectureDate, lecturePlace, renderLecturePoster, type LectureInfo } from '@/lib/org/lecturePoster';

async function main() {
  const [out, ...photos] = process.argv.slice(2);
  await mkdir(out, { recursive: true });
  const ph = await Promise.all(photos.map((p) => readFile(p)));
  const qr = await QRCode.toBuffer('SAREC-TEST:pages/event/event?slug=sample', { margin: 1, width: 480 });
  const base: Omit<LectureInfo, 'guests'> = {
    series: 'SAREC · 2026 市场判断公开课', title: '高利率、AI 与资产市场', titleEn: 'High Rates, AI & the Asset Market',
    subtitle: '美国房地产下一轮重构与中美房地产商会平台机会', banner: '火热报名中 · 扫码加入',
    audience: '地产开发商、投资人、买家、经纪人及专业人士',
    date: lectureDate(new Date('2026-08-14T21:00:00Z'), null, 'America/Los_Angeles'),
    place: lecturePlace('', '18605 Gale Ave #220, City of Industry, CA 91748'), phone: '949-787-8888',
    orgName: '中美房地产商会', orgEn: 'SINO-AMERICAN REAL ESTATE CHAMBER', slogan: '连接中美资本、项目与专业服务资源', qrCaption: '扫码报名 · 加微信'
  };
  const g = [
    { name: '李少杰', tag: '嘉宾', topic: '青年公寓：AI 时代单身人士的美好家园', photo: ph[0] ?? null },
    { name: 'Andy Wang', tag: '嘉宾', topic: '美国房地产下一轮重构与中美房地产商会平台机会', photo: ph[1] ?? null },
    { name: '陈思远', tag: '主持', topic: '圆桌：利率回落前，现在该买还是该等', photo: ph[2] ?? null }
  ];
  for (const [k, gs] of [['2人_同原图', g.slice(0, 2)], ['3人', g], ['1人_没传照片', [{ ...g[0], photo: null }]]] as const) {
    const png = await renderLecturePoster({ ...base, guests: [...gs] }, qr);
    await writeFile(path.join(out, `嘉宾海报_${k}.png`), png);
    console.log(k, png.length);
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
