/**
 * 嘉宾海报 4–6 人效果图（指令 135）：字照抄东哥 11_公开课_SAREC.jpg 的顶部和信息行，嘉宾用示例头像（从 AI 底图裁的人像，图上标「示例」，不是真人）。
 * 用法：pnpm dlx tsx scripts/lecture-poster-sample-6.ts <输出目录> 示例头像1.jpg … 示例头像6.jpg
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
    date: lectureDate(new Date('2026-12-04T22:00:00Z'), new Date('2026-12-05T01:00:00Z'), 'America/Los_Angeles'),
    place: lecturePlace('', '18605 Gale Ave #220, City of Industry, CA 91748'), phone: '949-787-8888',
    orgName: '中美房地产商会', orgEn: 'SINO-AMERICAN REAL ESTATE CHAMBER', slogan: '连接中美资本、项目与专业服务资源', qrCaption: '扫码报名'
  };
  const g = [
    { name: '李少杰', tag: '嘉宾', topic: '青年公寓：AI 时代单身人士的美好家园' },
    { name: 'Andy Wang', tag: '主讲', topic: '美国房地产下一轮重构与中美房地产商会平台机会' },
    { name: '陈思远', tag: '主持', topic: '圆桌：利率回落前，现在该买还是该等' },
    { name: '王丽华', tag: '嘉宾', topic: '商业地产贷款：银行收紧后的三条路' },
    { name: '张建国', tag: '嘉宾', topic: '加州 ADU 加建：从审批到出租的全流程实战经验分享与常见坑' },
    { name: 'Kevin Liu', tag: '嘉宾', topic: 'AI 选房工具实操' }
  ].map((x, i) => ({ ...x, photo: ph[i] ?? null }));
  for (const n of [4, 5, 6]) {
    const png = await renderLecturePoster({ ...base, guests: g.slice(0, n) }, qr);
    await writeFile(path.join(out, `嘉宾海报_${n}人.png`), png);
    console.log(n, png.length);
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
