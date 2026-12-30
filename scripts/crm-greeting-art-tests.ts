/**
 * 指令 167 / 168：祝福图落款带的排版规则、配色、抠像清理（不连库，纯函数 ＋ 出图）。
 * 跑法：pnpm dlx tsx scripts/crm-greeting-art-tests.ts
 */
import assert from 'node:assert/strict';
import sharp from 'sharp';
import React from 'react';
(globalThis as unknown as { React: typeof React }).React = React;
import { PLAQUE, CENTER_SUBJECT } from '@/lib/org/greetingPlaque';
import { planSign, signCandidates, signWidth, shortCompany, cleanAlpha, planPortrait, SIGN, PLAQUE_PIC } from '@/lib/org/greetingPlaqueArt';
import { planBand, bandTheme, placePortrait, PERSONAL_PIC, planPhotoText, greetFaces, photoLayout, PHOTO, phraseInk, PHRASE_CONTRAST } from '@/lib/org/greetingArt';
import { TEXT_BOTTOM, TEXT_BOTTOM_DEFAULT } from '@/lib/org/greetingTextBottom';
import { cleanCutout, trimFurniture } from '@/lib/crm/portrait';
import { greetImgVer, greetPreview, renderGreeting, STYLES } from '@/lib/org/greetings';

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

  // 4 纯祝福：一行 88；「公司 姓名 敬贺」一行放不下 → 固定两行：公司 / 姓名 敬贺（指令 168-2）
  p = await planBand({ ...base, style: 'plain', card: { name: '王东', company: null }, defaultLine: '王东 敬贺' });
  assert.equal(p.laid[0].size, 88); assert.deepEqual(p.laid[0].lines, ['王东 敬贺']);
  const co = 'Sino -American Real Estate chamber';
  p = await planBand({ ...base, style: 'plain', card: { name: '王东', company: co }, defaultLine: `${co} 王东 敬贺` });
  assert.equal(p.laid.length, 2); assert.equal(p.laid[0].lines.join(' '), co); assert.deepEqual(p.laid[1].lines, ['王东 敬贺']);
  assert.ok(!p.laid[0].lines.some((l) => l.includes('王东')));
  p = await planBand({ ...base, style: 'plain', card: { name: '王东', company: '中美房地产商会' }, defaultLine: '中美房地产商会 王东 敬贺' });
  assert.deepEqual(p.laid.map((l) => l.lines.join('|')), ['中美房地产商会', '王东 敬贺']);
  p = await planBand({ ...base, style: 'plain', card: { name: '王东', company: '中美商会' }, defaultLine: '中美商会 王东 敬贺' });
  assert.equal(p.laid.length, 1); assert.deepEqual(p.laid[0].lines, ['中美商会 王东 敬贺']);
  ok('纯祝福：一行 88；放不下固定两行「公司 / 姓名 敬贺」，人名不和公司拼一行');

  // 4b 个人版自写落款：不小于 48（指令 168-3）
  p = await planBand({ ...base, style: 'personal', card: { name: '王东', company: co }, line: '感谢一路同行，祝您新年快乐万事如意' });
  assert.ok(p.laid[2].size >= 48);
  p = await planBand({ ...base, style: 'personal', card: { name: '王东', company: co }, line: '感谢一路同行', portrait: {} });
  assert.ok(p.laid.every((l) => l.size >= 48)); assert.ok(p.pic);
  // 最挤的情况：四字名 ＋ 超长英文公司 ＋ 长落款，有人像（字只有右边约 516 宽）：落款仍 ≥48、不截字、在标点处断行
  const longLine = '感谢一路同行，祝您新年快乐万事如意';
  for (const pic of [undefined, {}]) {
    p = await planBand({ ...base, style: 'personal', card: { name: '欧阳振华', company: 'Pacific Coast Luxury Realty & Investment Group LLC' }, line: longLine, portrait: pic });
    const last = p.laid[p.laid.length - 1];
    assert.ok(last.size >= 48, `落款 ${last.size}`); assert.equal(last.lines.join(''), longLine); assert.ok(!p.laid.some((l) => l.lines.join('').includes('…')));
    if (pic) assert.deepEqual(last.lines, ['感谢一路同行，', '祝您新年快乐万事如意']); // 有人像时字窄，折两行，断在逗号后
    else assert.equal(last.lines.length, 1); // 没人像时一行放得下
    assert.ok(p.laid[0].size >= 96);
  }
  // 大照片版左边：自写一句也 ≥48、放得下
  const F = await greetFaces();
  for (const l of [longLine, '感谢一路同行', '祝您和家人新年快乐身体健康万事如意心想事成']) {
    const t = planPhotoText(F, 'greet_newyear', l);
    assert.ok(t.smallSize >= 48 && t.fits, `${l}: ${t.smallSize}`);
  }
  ok('个人版自写落款 ≥48（有人像、四字名＋超长英文公司＋长落款也一样，不截字、标点处断行）；大照片版自写一句 ≥48');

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

  // 7 配色：深色底 → 同色系深色带（金字）；明亮底（粉、天蓝）→ 同色系浅色带（深色字），不出近黑、深褐（指令 168-1）
  const solid = (r: number, g: number, b: number) => sharp({ create: { width: 108, height: 162, channels: 3, background: { r, g, b } } }).jpeg().toBuffer();
  const hueOf = ([r, g, b]: number[]) => (r >= g && r >= b ? 'red' : g >= b ? 'green' : 'blue');
  for (const [c, want] of [[[150, 20, 30], 'red'], [[20, 40, 120], 'blue'], [[30, 110, 40], 'green']] as const) {
    const t = await bandTheme(await solid(c[0], c[1], c[2]));
    assert.equal(t.mode, 'dark'); assert.equal(hueOf(t.top), want); assert.ok(Math.max(...t.bottom) < 70 && Math.max(...t.top) < 130, '要是深色');
  }
  const pink = await bandTheme(await solid(245, 180, 200)), sky = await bandTheme(await solid(160, 210, 245));
  assert.equal(pink.mode, 'light'); assert.equal(sky.mode, 'light');
  assert.equal(hueOf(pink.top), 'red'); assert.equal(hueOf(sky.top), 'blue');
  assert.ok(Math.min(...pink.top) > 180 && Math.min(...sky.top) > 180, '浅色带');
  ok('配色：深色底深色带、粉底浅粉带、天蓝底浅蓝带');

  // 7b 人像位置：脸宽缩放到目标、头顶对齐
  const at = placePortrait({ w: 600, h: 800, face: { x: 250, y: 30, w: 150, h: 150 } }, PERSONAL_PIC.faceW, PERSONAL_PIC.top, PERSONAL_PIC.cx);
  assert.equal(at.top, 1040); assert.equal(Math.round(at.width / 600 * 150), PERSONAL_PIC.faceW);
  assert.equal(Math.round(at.left + (250 + 75) * at.width / 600), PERSONAL_PIC.cx);
  ok('人像位置：脸宽 175、头顶 1040、脸中心对准');

  // 7b2 大照片版人像放在底图文字下面（指令 169-3a）：头顶至少低 20、祝福语至少低 40；文字越低人像越小（不小于 78%）；没量过的模板按默认（最保守）
  assert.ok(Object.keys(TEXT_BOTTOM).length >= 171);
  for (const [id, tb] of Object.entries(TEXT_BOTTOM)) {
    const l = photoLayout(id);
    assert.ok(l.top >= tb + 20 && l.top >= PHOTO.top && l.phraseTop >= tb + 40 && l.faceW <= PHOTO.faceW && l.faceW >= Math.round(PHOTO.faceW * 0.78), id);
  }
  const unk = photoLayout('no-such-template');
  assert.equal(unk.textBottom, TEXT_BOTTOM_DEFAULT); assert.ok(unk.top >= TEXT_BOTTOM_DEFAULT + 20);
  assert.ok(Math.max(...Object.values(TEXT_BOTTOM)) <= TEXT_BOTTOM_DEFAULT, '默认要比量过的都低');
  ok('大照片版：人像头顶比底图文字低 ≥20、祝福语低 ≥40（171 张逐张算）；没量过的模板用最保守的位置');

  // 7c 抠像清理：半透明的背景光圈、离开身体的小块去掉；人留下并裁到外框；没有人 / 脸不在人身上判不合格
  const W0 = 400, H0 = 500, raw = Buffer.alloc(W0 * H0 * 4);
  const setA = (x: number, y: number, a: number) => { const i = (y * W0 + x) * 4; raw[i] = 40; raw[i + 1] = 40; raw[i + 2] = 90; raw[i + 3] = a; };
  for (let y = 120; y < 500; y++) for (let x = 120; x < 300; x++) setA(x, y, 255); // 人
  for (let t = 0; t < 360; t++) { const x = Math.round(200 + 150 * Math.cos(t * Math.PI / 180)), y = Math.round(200 + 150 * Math.sin(t * Math.PI / 180)); for (let d = 0; d < 6; d++) if (x + d < W0 && y >= 0 && y < H0 && !raw[(y * W0 + x + d) * 4 + 3]) setA(x + d, y, 130); } // 半透明光圈（在人后面，两头贴着人）
  for (let y = 20; y < 60; y++) for (let x = 20; x < 60; x++) setA(x, y, 255); // 远处小块
  const synth = await sharp(raw, { raw: { width: W0, height: H0, channels: 4 } }).png().toBuffer();
  const c1 = await cleanCutout(synth, { x: 170, y: 140, w: 80, h: 80 });
  // 人 180×380；贴着人边上几像素的半透明边缘会留下（当头发、衣服边），远处的光圈、小块不留
  assert.ok(c1); assert.ok(c1!.width >= 180 && c1!.width <= 192, `宽 ${c1!.width}`); assert.ok(c1!.height >= 380 && c1!.height <= 392, `高 ${c1!.height}`);
  const x0 = 170 - c1!.face.x, y0 = 140 - c1!.face.y;
  assert.ok(x0 >= 114 && x0 <= 120 && y0 >= 114 && y0 <= 120, `外框左上 ${x0},${y0}`);
  assert.equal(await cleanCutout(synth, { x: 0, y: 0, w: 40, h: 40 }), null);
  const empty = await sharp({ create: { width: 200, height: 200, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).png().toBuffer();
  assert.equal(await cleanCutout(empty, { x: 50, y: 50, w: 40, h: 40 }), null);
  ok('抠像清理：去掉半透明光圈和远处小块，裁到人；没有人 / 脸不在人身上判不合格');

  // 7c2 家具边（指令 174）：下半身右边贴着一块直边方块 → 去掉，人和白袖口不动；身子慢慢变宽（衣摆、胳膊）不算家具
  {
    const w = 300, h = 600, px = Buffer.alloc(w * h * 4);
    const put = (x: number, y: number, v: number) => { const i = (y * w + x) * 4; px[i] = v; px[i + 1] = v; px[i + 2] = v + 30; px[i + 3] = 255; };
    for (let y = 50; y < 560; y++) for (let x = 60; x < 200 + Math.floor((y - 50) / 40); x++) put(x, y, 30); // 人，右边慢慢往外
    for (let y = 400; y < 560; y++) for (let x = 200 + Math.floor((y - 50) / 40); x < 240; x++) put(x, y, 18); // 椅背：齐上沿、直外沿、到底
    for (let y = 520; y < 528; y++) for (let x = 205; x < 214; x++) put(x, y, 200); // 白袖口从人身上伸出一点
    const n = trimFurniture(px, w, h);
    const A = (x: number, y: number) => px[(y * w + x) * 4 + 3];
    assert.ok(n > 5000, `去掉 ${n}`);
    assert.equal(A(235, 450), 0); assert.equal(A(230, 540), 0);
    assert.equal(A(150, 450), 255); assert.equal(A(205, 300), 255); assert.equal(A(207, 524), 255, '白袖口留着');
    const body = Buffer.alloc(w * h * 4);
    for (let y = 50; y < 560; y++) for (let x = 60; x < 200 + Math.floor(Math.max(0, y - 380) / 3); x++) { const i = (y * w + x) * 4; body[i] = 30; body[i + 3] = 255; } // 衣摆慢慢变宽
    assert.equal(trimFurniture(body, w, h), 0, '慢慢变宽不是家具');
  }
  ok('家具边：贴着下半身的直边方块去掉，人、白袖口不动；身子慢慢变宽不误删');

  // 8 出图：四种样式都是 1080×1620 PNG（不画「AI生成」）；大照片版没人像按个人版出、有人像出大照片
  const img = await solid(30, 60, 170);
  const big = await sharp(img).resize(1080, 1620).jpeg().toBuffer();
  const card = { name: '王东', company: '中美房地产商会', title: '会长', avatarUrl: null, logoUrl: null, phone: '+19497878888' };
  const portrait = { png: c1!.png, w: c1!.width, h: c1!.height, face: c1!.face };
  for (const style of STYLES) {
    for (const pic of [null, portrait]) {
      const png = await renderGreeting({ image: big, style, card, line: null, logo: null, portrait: pic, categoryKey: 'greet_christmas' });
      const m = await sharp(png).metadata();
      assert.equal(m.width, 1080); assert.equal(m.height, 1620);
    }
  }
  const noPic = await renderGreeting({ image: big, style: 'photo', card, line: null, logo: null, portrait: null });
  const personal = await renderGreeting({ image: big, style: 'personal', card, line: null, logo: null, portrait: null });
  assert.ok(noPic.equals(personal), '大照片版没人像 = 个人版');
  ok('四种样式（有 / 没人像）出图 1080×1620；大照片版没人像按个人版出');
  // 指令 170：左侧祝福语对比度
  {
    const solid = (r: number, g: number, b: number) => sharp({ create: { width: 1080, height: 1620, channels: 3, background: { r, g, b } } }).jpeg().toBuffer();
    const lay = photoLayout(null);
    const cream = await solid(246, 232, 196); // 新婚一类：奶油底
    const thC = await bandTheme(cream);
    const pc = await phraseInk(cream, thC, lay);
    assert.equal(thC.mode, 'light');
    assert.ok(pc.contrast >= PHRASE_CONTRAST, `奶油底对比度 ${pc.contrast}`);
    const dark = await solid(40, 20, 24);
    const thD = await bandTheme(dark);
    const pd = await phraseInk(dark, thD, lay);
    assert.equal(pd.name, thD.name); assert.deepEqual(pd.shade, [0.66, 0.48]); // 够了就不动
    const glare = await sharp(await solid(40, 30, 20)).composite([{ input: { create: { width: 320, height: 500, channels: 3, background: { r: 225, g: 205, b: 160 } } }, left: 50, top: lay.phraseTop + 20 }]).jpeg().toBuffer();
    const thG = await bandTheme(glare);
    const pg = await phraseInk(glare, thG, lay);
    assert.equal(thG.mode, 'dark'); assert.equal(pg.name, thG.name);
    assert.ok(pg.shade[0] > 0.66 && pg.contrast > (await phraseInk(glare, thG, lay)).contrast - 1e-9, '早安一类：暗罩加浓');
    ok('大照片版左侧祝福语：浅底改深棕够 4.5；深底够了不动；深底亮处暗罩加浓');
  }
  // 指令 173：牌匾署名
  {
    const F = await greetFaces();
    assert.equal(shortCompany('洛杉矶华人房地产投资与资产管理有限责任公司'), '洛杉矶华人房地产投资与资产管理');
    assert.equal(shortCompany('Pacific Coast Realty Investment Group, Inc.'), 'Pacific Coast Realty Investment');
    assert.equal(shortCompany('中美房地产商会'), null);
    assert.deepEqual(signCandidates({ style: 'company', card: { name: null, company: null }, line: '中美房地产商会 敬贺', fallbackLine: '祝您节日快乐' })[0], ['中美房地产商会', '敬贺']);
    assert.deepEqual(signCandidates({ style: 'personal', card: { name: '王东', company: '中美房地产商会' }, line: null, fallbackLine: 'x' }), [['中美房地产商会', '王东'], ['王东']]);
    const cards = [
      { name: '王东', company: '中美房地产商会' }, { name: '欧阳振华', company: '中美房地产商会' },
      { name: '王东', company: '洛杉矶华人房地产投资与资产管理有限责任公司' }, { name: '王东', company: 'Pacific Coast Realty Investment Group, Inc.' },
      { name: null, company: '中美房地产商会' }, { name: '王东', company: null }
    ];
    const byCat = new Map<string, Set<number>>();
    for (const [id, p] of Object.entries(PLAQUE)) {
      for (const [k, card] of Array.from(cards.entries())) for (const style of ['plain', 'company', 'personal'] as const) {
        const r = planSign(F, { style, card, line: null, fallbackLine: '祝您节日快乐' }, p);
        const w = signWidth(F, r.parts, r.size);
        assert.ok(w <= (p.x1 - p.x0) * SIGN.fill + 0.5, `${id} ${style} 一行放得下（${w} > ${(p.x1 - p.x0) * SIGN.fill}）`);
        assert.ok(r.size <= SIGN.size && (r.size >= SIGN.min || (!card.name && card.company!.length > 12)), `${id} ${style} 字号 ${r.size} 在 44–66（只有特别长的公司名、又没有姓名时才更小）`);
        if (style === 'personal' && k === 0) { const s = byCat.get(p.cat) ?? new Set(); s.add(r.size); byCat.set(p.cat, s); }
      }
      // 人像：头顶不碰底图祝福语、牌匾压住腰
      const pp = planPortrait(id, p, { w: 588, h: 737, face: { x: 292, y: 21, w: 158, h: 158 } });
      const tb = TEXT_BOTTOM[id] ?? TEXT_BOTTOM_DEFAULT;
      assert.ok(pp.at.top >= tb + PLAQUE_PIC.headGap, `${id} 头顶 ${pp.at.top} 离祝福语（${tb}）至少 40`);
      assert.ok(pp.clipY > p.y0 && pp.clipY < p.y1, `${id} 压线在牌匾里`);
      assert.ok(pp.at.top + pp.at.height >= p.y0 + (p.y1 - p.y0) * 0.3, `${id} 人像下沿伸进牌匾（不露腰缝）：${pp.at.top + pp.at.height} < ${p.y0}`);
      assert.ok(pp.at.left + pp.at.width > 0 && pp.at.left < 1080, `${id} 人像在画面里`);
    }
    for (const [cat, sizes] of Array.from(byCat.entries())) assert.equal(sizes.size, 1, `${cat} 同一节日字号一致（${Array.from(sizes)}）`);
    assert.equal(CENTER_SUBJECT.length, 20);
    const ghost = await sharp({ create: { width: 4, height: 1, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
      .composite([{ input: Buffer.from([9, 9, 9, 30, 9, 9, 9, 59, 9, 9, 9, 60, 9, 9, 9, 255]), raw: { width: 4, height: 1, channels: 4 }, left: 0, top: 0 }]).png().toBuffer();
    const a = (await sharp(await cleanAlpha(ghost)).raw().toBuffer()).filter((_, i) => i % 4 === 3);
    assert.deepEqual(Array.from(a), [0, 0, 60, 255]);
    ok('牌匾署名：171 张 × 6 种名片 × 3 样式都一行放得下（44–66，≤ 牌匾 86%）；同一节日字号一致；人像头顶离祝福语 ≥ 40、下沿伸进牌匾（不露腰缝）；透明度 < 60 归零');
  }
  {
    // 指令 188 新落款：去牌匾底图、一行淡金落款、人像放大渐隐
    const { signFonts, planSign2, lineWidth, cleanBase, planPortrait2, PIC2, SIGN2, companyOf, renderSignProbe, pxOf, PIC2_ADJ } = await import('@/lib/org/greetingSignArt');
    const { GREET_BASE } = await import('@/lib/org/greetingBase');
    const F = await signFonts();
    const cards = [
      { name: '王东', company: '中美房地产商会' }, { name: '王东', company: 'Sino -American Real Estate Chamber' },
      { name: '欧阳振华', company: '洛杉矶中美建筑设计工程有限公司' }, { name: 'Rocco Xue', company: null },
      { name: null, company: 'Exchange Resources Holding Group' }, { name: '歐陽振華', company: '洛杉磯中美建築設計工程有限公司' },
      { name: '张伟', company: '个人' }, { name: '张伟', company: '自由职业' },
      { name: 'Alexander Montgomery-Richardson', company: 'Pacific Rim International Real Estate Investment Holdings Corporation' },
      { name: null, company: '广东省深圳市南山区前海深港现代服务业合作区国际房地产投资开发集团有限公司' }
    ];
    for (const card of cards) for (const style of ['plain', 'company', 'personal'] as const) {
      const r = planSign2(F, { style, card, line: null });
      if (style === 'plain') {
        // 回归 R188-1：小程序框里没改就不传 line → 只署名照名片落款（公司楷体 + 姓名、敬贺毛笔），和个人版一个样子
        const co0 = companyOf(card.company);
        assert.ok(r.parts.length >= 1 && r.width <= SIGN2.maxW + 0.5, `只署名（没传 line）有落款、一行放得下：${card.name} ${card.company}`);
        if (!r.dropped) assert.equal(r.parts.map((x) => x.t).join('|'), [r.short ? r.parts.find((x) => x.kind === 'co')?.t : co0, card.name, '敬贺'].filter(Boolean).join('|'));
        // 原样重打的默认落款、被小程序截到 30 字的默认落款：和没传一样
        const def = [card.company, card.name].filter(Boolean).join(' ') + ' 敬贺';
        const same = (l: string) => assert.equal(JSON.stringify(planSign2(F, { style, card, line: l })), JSON.stringify(r), `「${l}」按没传处理`);
        same(def);
        if (def.length > 30) same(def.slice(0, 30).trim());
        continue;
      }
      assert.ok(r.width <= SIGN2.maxW + 0.5, `${card.company} ${style} 总宽 ${r.width} ≤ 1000`);
      assert.equal(Math.round(lineWidth(F, r.parts, r.k, r.spacing, r.line, r.clamp)), Math.round(r.width));
      if (r.parts.length > 1 || !r.needShort) for (const x of r.parts) assert.ok(pxOf(x, r.k, r.clamp) >= SIGN2.minPx - 0.01, `${x.t} 字号 ≥ 24`);
      const co = companyOf(card.company);
      if (r.dropped) assert.equal(r.parts.length, 1, '去掉一段后只剩一段');
      if (r.dropped) assert.equal(r.parts[0].kind, style === 'company' ? (co ? 'co' : 'name') : 'name', `${style} 放不下：公司版只写公司、个人版只写姓名`);
      else if (co) {
        const c = r.parts.find((x) => x.kind === 'co');
        assert.ok(c && co.startsWith(c.t.slice(0, 2)), `${style} 公司名不丢：${co}`);
        if (!r.needShort) assert.ok(SIGN2.co * r.k >= SIGN2.coMin - 0.01, `公司名最小 34（${SIGN2.co * r.k}）`);
      } else assert.ok(!r.parts.some((x) => x.kind === 'co'), `「${card.company}」当没填公司`);
      if (style === 'company') assert.ok(r.parts.length >= 2 || r.parts[0]?.kind !== 'jh', '公司版不只剩「敬贺」');
      for (const x of r.parts) if (x.kind === 'name') assert.equal(x.brush, /^[\u4e00-\u9fa5]+$/.test(x.t) && !/[歐陽華]/.test(x.t), `${x.t} 毛笔字缺字整名用楷体`);
    }
    {
      const P = (card: { name: string | null; company: string | null }, line: string) => planSign2(F, { style: 'plain', card, line }).parts.map((x) => `${x.kind}:${x.t}`).join('|');
      assert.equal(P({ name: 'Kevin Li', company: 'X' }, 'SAREC Realty Inc. Kevin Li 敬贺'), 'co:SAREC Realty Inc.|name:Kevin Li|jh:敬贺', '英文名整段不拆');
      assert.equal(P({ name: 'Kevin Li', company: 'X' }, 'Happy New Year'), 'co:Happy New Year', '整句祝福不拆最后一个词');
      assert.equal(P({ name: '李明', company: null }, '李明 敬贺'), 'name:李明|jh:敬贺', '只有名字的落款名字用毛笔');
      assert.equal(P({ name: '张伟', company: '个人' }, '恒信地产 张伟 敬贺'), 'co:恒信地产|name:张伟|jh:敬贺');
      assert.equal(P({ name: '王东', company: null }, '王东 恭贺'), 'name:王东|jh:恭贺', '恭贺也当敬贺');
      assert.equal(P({ name: '王东', company: null }, '王东 李娜 敬贺'), 'co:王东 李娜|jh:敬贺', '认不出名字就整句一个字号');
      assert.equal(P({ name: '鍾耀華', company: null }, '中美房地產商會 鍾耀華 敬賀'), 'co:中美房地產商會|name:鍾耀華|jh:敬賀', '繁体敬賀');
      assert.equal(P({ name: '王东', company: null }, '新年快乐 万事如意'), 'co:新年快乐 万事如意', '整句祝福不拆');
      assert.equal(P({ name: '王东', company: null }, '王东 敬贺！'), 'name:王东|jh:敬贺！', '结尾标点跟着敬贺');
      assert.equal(P({ name: '王东', company: null }, '王东敬贺'), 'name:王东|jh:敬贺', '名字后面不带空格也认');
      assert.equal(P({ name: '王东', company: null }, '中美商会 王东敬贺'), 'co:中美商会|name:王东|jh:敬贺');
      assert.equal(P({ name: '王东', company: null }, '新年快乐！'), 'co:新年快乐！', '没客套词的标点原样');
      { const card = { name: 'David Wang', company: 'Sino -American  Real Estate Chamber of Commerce' };
        const raw = `${card.company} ${card.name} 敬贺`.trim().slice(0, 30).trim();
        assert.equal(JSON.stringify(planSign2(F, { style: 'plain', card, line: raw })), JSON.stringify(planSign2(F, { style: 'plain', card, line: null })), '怪空格的长默认落款截 30 字也按没传'); }
      { // 回归 R188-17：没公司的长名字，敬贺也不小于 24；姓名一段都放不下时不再拖着敬贺
        for (const nmx of ['Bartholomew Alexander Montgomery-Richardson', '欧阳振华欧阳振华欧阳振华欧阳振华欧阳振华欧阳振华欧阳振华', '欧'.repeat(38)]) {
          const q = planSign2(F, { style: 'plain', card: { name: nmx, company: null }, line: null });
          const fits = q.parts.every((x) => pxOf(x, q.k, q.clamp) >= SIGN2.minPx - 0.01);
          assert.ok(fits || (q.parts.length === 1 && q.parts[0].kind === 'name'), `${nmx.length} 字名字：${q.parts.map((x) => x.t.slice(0, 6) + '@' + pxOf(x, q.k, q.clamp))}`);
        } }
      assert.equal(planSign2(F, { style: 'plain', card: { name: '王东', company: null }, line: '王东 敬贺!' }).parts.map((x) => `${x.t}:${x.brush}`).join('|'), '王东:true|敬贺!:true', '半角标点不把敬贺拖成楷体（R188-19）');
      { const card = { name: 'Christopher Alexander Richardson', company: 'Pacific Coast Luxury Realty & Investment Group' };
        assert.equal(P(card, 'Pacific Coast Luxury Realty'), 'co:Pacific Coast Luxury Realty', '会员删短的公司名照写（R188-18）'); }
      { const long = 'Maximilian Alexander Montgomery-Richardson Featherstonehaugh III';
        const q = planSign2(F, { style: 'plain', card: { name: long, company: null }, line: null });
        assert.ok(q.parts.every((x) => pxOf(x, q.k, q.clamp) >= SIGN2.minPx - 0.01), `极长名字不缩到 24 以下：${q.parts.map((x) => x.t + '@' + pxOf(x, q.k, q.clamp))}`); }
      assert.equal(planSign2(F, { style: 'plain', card: { name: '张伟', company: '个人' }, line: null }).parts.map((x) => x.t).join('|'), '张伟|敬贺', '「个人」不当公司印');
    }
    // 指令 189-2：真出图量每段字的墨迹——同一段放在落款条里和单独排出来一样宽（没被切），整条在画面里、段和段不重叠；
    // 指令 189-1：毛笔字（姓名、敬贺）和楷体公司名上下中心差 ≤ 4px
    const inkBox = async (png: Buffer) => {
      const { data, info } = await sharp(png).greyscale().raw().toBuffer({ resolveWithObject: true });
      let x0 = 1e9, x1 = -1, y0 = 1e9, y1 = -1;
      for (let yy = 0; yy < info.height; yy++) for (let xx = 0; xx < info.width; xx++) if (data[(yy * info.width + xx) * info.channels] > 100) { x0 = Math.min(x0, xx); x1 = Math.max(x1, xx); y0 = Math.min(y0, yy); y1 = Math.max(y1, yy); }
      return { x0, x1, w: x1 - x0 + 1, cy: (y0 + y1) / 2 };
    };
    let probed = 0;
    for (const card of [...cards, { name: '李明华', company: '中美房地产商会' }]) for (const style of ['company', 'personal'] as const) {
      const r = planSign2(F, { style, card, line: null });
      const boxes = [];
      for (let i = 0; i < r.parts.length; i++) {
        const inRow = await inkBox(await renderSignProbe(r, i));
        const alone = await inkBox(await renderSignProbe({ ...r, parts: [r.parts[i]] }, 0));
        const tag = `${style}「${r.parts[i].t}」`;
        assert.ok(Math.abs(inRow.w - alone.w) <= 2, `${tag} 没被切：条里 ${inRow.w} / 单独 ${alone.w}`);
        assert.ok(inRow.x0 >= 2 && inRow.x1 <= 1077, `${tag} 在画面里 ${inRow.x0}–${inRow.x1}`);
        boxes.push(inRow); probed++;
      }
      for (let i = 1; i < boxes.length; i++) assert.ok(boxes[i].x0 > boxes[i - 1].x1, `${style} 第 ${i} 段和前一段不重叠`);
      const co = r.parts.findIndex((x) => x.kind === 'co' && /[\u4e00-\u9fa5]/.test(x.t));
      if (co >= 0) for (let i = 0; i < r.parts.length; i++) if (r.parts[i].brush) assert.ok(Math.abs(boxes[i].cy - boxes[co].cy) <= 4, `${style}「${r.parts[i].t}」和公司名上下居中（差 ${boxes[i].cy - boxes[co].cy}）`);
    }
    assert.equal(companyOf('个人'), null); assert.equal(companyOf('自由职业者'), null); assert.equal(companyOf('Sino -American'), 'Sino-American');
    // 新底图：原底图对得上才换，对不上（模板换过图）返回 null
    const id = Object.keys(GREET_BASE)[0];
    assert.equal(await cleanBase(id, Buffer.from('not the original')), null);
    assert.equal(await cleanBase('00000000-0000-0000-0000-000000000000', Buffer.from('x')), null);
    // 人像：头顶在祝福语下 ≥ 95、不高于 700；下沿过渐隐线
    for (const tid of Object.keys(GREET_BASE)) for (const big of [false, true]) {
      const at = planPortrait2(tid, { w: 588, h: 737, face: { x: 292, y: 21, w: 158, h: 158 } }, big);
      const tb = TEXT_BOTTOM[tid] ?? TEXT_BOTTOM_DEFAULT;
      assert.ok(at.top >= Math.max(PIC2.topMin, tb + PIC2.headGap), `${tid} 头顶 ${at.top}`);
      assert.ok(at.top + at.height >= PIC2.fadeTo, `${tid} 人像下沿过 1430`);
      const short = planPortrait2(tid, { w: 300, h: 200, face: { x: 100, y: 10, w: 100, h: 100 } }, big);
      assert.ok(short.top + short.height >= PIC2.fadeTo, `${tid} 短人像往下放，不露切口`);
    }
    // 指令 189-3：逐张挪 / 缩人像，最小缩到样张的 85%，只给有新底图的模板
    for (const [tid, v] of Object.entries(PIC2_ADJ)) {
      assert.ok(GREET_BASE[tid], `${tid} 有新底图`);
      for (const adj of [v.personal, v.big]) if (adj) assert.ok((adj.scale ?? 1) >= 0.85 && (adj.cx == null || (adj.cx >= 0 && adj.cx <= 1080)), `${tid} 人像缩放 ≥ 85%、位置在画面里`);
    }
    // 指令 190-4：有新底图的模板，选图小图 / 大图地址版本带 g（换成新底图样子）；没有的不变
    assert.equal(greetImgVer({ id, version: 3 }), '3g'); assert.equal(greetImgVer({ id: '00000000-0000-0000-0000-000000000000', version: 3 }), '3');
    assert.equal(await greetPreview({ id: '00000000-0000-0000-0000-000000000000', version: 3, image_url: 'x', thumb_url: 'x' }, 't'), null);
    ok(`新落款（指令 188/189）：真出图量 ${probed} 段字没被切、在画面里、不重叠、毛笔字和公司名上下居中；${Object.keys(GREET_BASE).length} 张新底图 × 10 种名片 × 3 样式一行 ≤ 1000、公司名不丢、个人/自由职业当没公司、缺字整名楷体、只署名照名片落款（截过的默认落款同没传）；底图对不上不换；人像头顶和下沿`);
  }
  console.log(`\n全部通过 ${n} 项`);
})().catch((e) => { console.error(e); process.exit(1); });
