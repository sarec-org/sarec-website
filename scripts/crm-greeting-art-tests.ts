/**
 * 指令 167 第一步：祝福图落款带的排版规则（不连库，纯函数 ＋ 出一张图）。
 * 跑法：pnpm dlx tsx scripts/crm-greeting-art-tests.ts
 */
import assert from 'node:assert/strict';
import sharp from 'sharp';
import React from 'react';
(globalThis as unknown as { React: typeof React }).React = React;
import { planBand, bandColor } from '@/lib/org/greetingArt';
import { renderGreeting, STYLES } from '@/lib/org/greetings';

const base = { line: null, defaultLine: null, fallbackLine: '祝您节日快乐', logo: null };
let n = 0;
const ok = (name: string) => { n++; console.log('✓', name); };

(async () => {
  // 1 个人版：姓名 150、公司 72；不印职务（card 里就没有 title 这个口子）
  let p = await planBand({ ...base, style: 'personal', card: { name: '王东', company: '中美房地产商会' } });
  assert.equal(p.laid[0].size, 150); assert.equal(p.laid[1].size, 72); assert.equal(p.laid.length, 2);
  assert.equal(p.top, 1290);
  ok('个人版：姓名 150、公司 72，带子从 1290 起');

  // 2 英文长公司名：姓名不减（150），公司 ≥56、不截断
  const long = 'Pacific Coast Luxury Realty & Investment Group LLC';
  p = await planBand({ ...base, style: 'personal', card: { name: '李明', company: long } });
  assert.equal(p.laid[0].size, 150);
  assert.ok(p.laid[1].size >= 56);
  assert.equal(p.laid[1].lines.join(' '), long);
  assert.ok(p.top >= 1190);
  ok('英文长公司名：姓名仍 150，公司 ≥56 且没截断，带子最多往上长 100');

  // 3 公司版：公司 88、「姓名 敬贺」80；有标志也不低于下限
  p = await planBand({ ...base, style: 'company', card: { name: '王东', company: '中美房地产商会' }, logo: Buffer.from('x') });
  assert.equal(p.laid[0].size, 88); assert.equal(p.laid[1].size, 80); assert.equal(p.laid[1].lines[0], '王东 敬贺');
  p = await planBand({ ...base, style: 'company', card: { name: '李明', company: long }, logo: Buffer.from('x') });
  assert.ok(p.laid.every((l) => l.size >= 56)); assert.equal(p.laid[0].lines.join(' '), long);
  ok('公司版：公司 88、敬贺 80；长英文公司名 ≥56 不截断');

  // 4 纯祝福：一行 88
  p = await planBand({ ...base, style: 'plain', card: { name: '王东', company: null }, defaultLine: '王东 敬贺' });
  assert.equal(p.laid[0].size, 88); assert.deepEqual(p.laid[0].lines, ['王东 敬贺']);
  ok('纯祝福：署名一行 88');

  // 5 什么都没有：出兜底句，不空着
  p = await planBand({ ...base, style: 'personal', card: { name: null, company: null } });
  assert.deepEqual(p.laid[0].lines, ['祝您节日快乐']);
  ok('什么都没有：出「祝您节日快乐」');

  // 6 三四字名：一行，150
  for (const name of ['张晓明', '欧阳振华']) {
    p = await planBand({ ...base, style: 'personal', card: { name, company: null } });
    assert.equal(p.laid[0].size, 150); assert.equal(p.laid[0].lines.length, 1);
  }
  ok('三字、四字姓名：一行 150');

  // 7 底色：红底深红、蓝底深蓝、绿底墨绿
  const solid = (r: number, g: number, b: number) => sharp({ create: { width: 108, height: 162, channels: 3, background: { r, g, b } } }).jpeg().toBuffer();
  const hueOf = ([r, g, b]: number[]) => (r >= g && r >= b ? 'red' : g >= b ? 'green' : 'blue');
  assert.equal(hueOf(await bandColor(await solid(200, 30, 40))), 'red');
  assert.equal(hueOf(await bandColor(await solid(30, 60, 170))), 'blue');
  assert.equal(hueOf(await bandColor(await solid(40, 150, 60))), 'green');
  for (const c of [await bandColor(await solid(200, 30, 40)), await bandColor(await solid(30, 60, 170))]) assert.ok(Math.max(...c) < 90, '要是深色');
  ok('落款带颜色：红→深红、蓝→深蓝、绿→墨绿');

  // 8 出图：三种样式都是 1080×1620 PNG（不画「AI生成」：出图不再接受 badge 参数）
  const img = await solid(30, 60, 170);
  const big = await sharp(img).resize(1080, 1620).jpeg().toBuffer();
  for (const style of STYLES) {
    const png = await renderGreeting({ image: big, style, card: { name: '王东', company: '中美房地产商会', title: '会长', avatarUrl: null, logoUrl: null }, line: null, logo: null });
    const m = await sharp(png).metadata();
    assert.equal(m.width, 1080); assert.equal(m.height, 1620);
  }
  ok('三种样式出图 1080×1620');
  console.log(`\n全部通过 ${n} 项`);
})().catch((e) => { console.error(e); process.exit(1); });
