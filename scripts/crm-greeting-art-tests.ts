/**
 * 指令 167 / 168：祝福图落款带的排版规则、配色、抠像清理（不连库，纯函数 ＋ 出图）。
 * 跑法：pnpm dlx tsx scripts/crm-greeting-art-tests.ts
 */
import assert from 'node:assert/strict';
import sharp from 'sharp';
import React from 'react';
(globalThis as unknown as { React: typeof React }).React = React;
import { PLAQUE, CENTER_SUBJECT } from '@/lib/org/greetingPlaque';
import { narrowLatin } from '@/lib/org/greetingNarrowFont';
import { planSign, signCandidates, signWidth, shortCompany, cleanAlpha, planPortrait, tidy, SIGN, PLAQUE_PIC } from '@/lib/org/greetingPlaqueArt';
import { planBand, bandTheme, placePortrait, PERSONAL_PIC, planPhotoText, greetFaces, photoLayout, PHOTO, phraseInk, PHRASE_CONTRAST } from '@/lib/org/greetingArt';
import { TEXT_BOTTOM, TEXT_BOTTOM_DEFAULT } from '@/lib/org/greetingTextBottom';
import { cleanCutout, trimFurniture } from '@/lib/crm/portrait';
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
    // 指令 178：公司名不许丢——个人版没人像放不下时是「王东 公司（缩小）」，有人像只写公司；不再退到只写姓名
    assert.deepEqual(signCandidates({ style: 'personal', card: { name: '王东', company: '中美房地产商会' }, line: null, fallbackLine: 'x' }), [['中美房地产商会', '王东'], ['王东', '中美房地产商会']]);
    assert.deepEqual(signCandidates({ style: 'personal', card: { name: '王东', company: '中美房地产商会' }, line: null, fallbackLine: 'x', pic: true }), [['中美房地产商会', '王东'], ['中美房地产商会']]);
    assert.equal(tidy('Sino -American  Real Estate chamber'), 'Sino-American Real Estate chamber');
    assert.equal(tidy('  ABC  －  '), 'ABC －');
    {
      const NF = (await narrowLatin())?.m ?? null;
      const en = { name: '王东', company: 'Sino -American Real Estate chamber' };
      for (const style of ['company', 'personal', 'plain'] as const) {
        for (const pic of [false, true]) {
          const cs = signCandidates({ style, card: en, line: null, fallbackLine: 'x', pic });
          assert.ok(cs.every((c) => c.some((t) => t === 'Sino-American Real Estate chamber')), `${style} 每个候选都有公司名：${JSON.stringify(cs)}`);
          for (const [id, p] of Object.entries(PLAQUE)) {
            const r = planSign(F, { style, card: en, line: null, fallbackLine: 'x', pic }, p, NF);
            assert.ok(r.parts.includes('Sino-American Real Estate chamber'), `${id} ${style} 公司名丢了：${r.parts.join(' ')}`);
            assert.ok(!(r.parts.length === 1 && r.parts[0] === '敬贺'), `${id} 光「敬贺」`);
            // 没有窄体字体文件时，极少数窄牌匾缩到 34 还放不下 → 第 5 步：继续缩、不丢字，并提示填公司简称
            assert.ok(r.size >= SIGN.floor || (r.step === 5 && r.needShort && !NF), `${id} ${style} 字号 ${r.size} < 34（第 ${r.step} 步）`);
            assert.ok(signWidth(F, r.parts, r.size, r.k, r.narrow, NF) <= (p.x1 - p.x0) * SIGN.wideFill + 0.5, `${id} ${style} 一行放得下`);
          }
        }
      }
      ok('指令 178：英文长公司名每张牌匾都不丢公司、不出光「敬贺」、一行、≥34；「Sino -American」理顺成「Sino-American」');
    }
    const cards = [
      { name: '王东', company: '中美房地产商会' }, { name: '欧阳振华', company: '中美房地产商会' },
      { name: '王东', company: '洛杉矶华人房地产投资与资产管理有限责任公司' }, { name: '王东', company: 'Pacific Coast Realty Investment Group, Inc.' },
      { name: null, company: '中美房地产商会' }, { name: '王东', company: null }
    ];
    const byCat = new Map<string, Set<number>>();
    const NF0 = (await narrowLatin())?.m ?? null;
    const steps = new Map<number, number>();
    for (const [id, p] of Object.entries(PLAQUE)) {
      for (const [k, card] of Array.from(cards.entries())) for (const style of ['plain', 'company', 'personal'] as const) {
        const r = planSign(F, { style, card, line: null, fallbackLine: '祝您节日快乐' }, p, NF0);
        const w = signWidth(F, r.parts, r.size, r.k, r.narrow, NF0);
        const fill = r.step >= 2 ? SIGN.wideFill : SIGN.fill;
        assert.ok(w <= (p.x1 - p.x0) * fill + 0.5, `${id} ${style} 一行放得下（${w} > ${(p.x1 - p.x0) * fill}）`);
        assert.ok(r.size <= SIGN.size && (r.size >= (r.step >= 4 ? SIGN.floor : SIGN.min) || (r.step === 5 && r.needShort && !NF0)), `${id} ${style} 字号 ${r.size}（第 ${r.step} 步）在范围里`);
        steps.set(r.step, (steps.get(r.step) ?? 0) + 1);
        if (card.company) assert.ok(r.parts.some((t) => t.includes(shortCompany(card.company!) ?? card.company!)), `${id} ${style} 公司名丢了：${r.parts.join(' ')}`);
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
    console.log('  牌匾署名走到第几步（171 张 × 6 种名片 × 3 样式）：', JSON.stringify(Object.fromEntries(steps)), NF0 ? '（有窄体）' : '（没有窄体字体文件）');
    for (const [cat, sizes] of Array.from(byCat.entries())) assert.equal(sizes.size, 1, `${cat} 同一节日字号一致（${Array.from(sizes)}）`);
    assert.equal(CENTER_SUBJECT.length, 20);
    const ghost = await sharp({ create: { width: 4, height: 1, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
      .composite([{ input: Buffer.from([9, 9, 9, 30, 9, 9, 9, 59, 9, 9, 9, 60, 9, 9, 9, 255]), raw: { width: 4, height: 1, channels: 4 }, left: 0, top: 0 }]).png().toBuffer();
    const a = (await sharp(await cleanAlpha(ghost)).raw().toBuffer()).filter((_, i) => i % 4 === 3);
    assert.deepEqual(Array.from(a), [0, 0, 60, 255]);
    ok('牌匾署名：171 张 × 6 种名片 × 3 样式都一行放得下、公司名都在（44–66 / 第 4 步起 ≥34，≤ 牌匾 86% / 第 2 步起 92%）；同一节日字号一致；人像头顶离祝福语 ≥ 40、下沿伸进牌匾（不露腰缝）；透明度 < 60 归零');
  }
  console.log(`\n全部通过 ${n} 项`);
})().catch((e) => { console.error(e); process.exit(1); });
