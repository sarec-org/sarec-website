// 牌匾数据自检（lib/org/greetingPlaque.ts）：tpls.txt 里每个模板 id 必须恰好在 PLAQUE / NO_PLAQUE 之一；
// 框在 1080×1620 内；宽 ≥ 500；高 60–200；CAT_OF 覆盖全部 id 且和 PLAQUE[id].cat 一致；CENTER_SUBJECT 里的 id 都认识。
// 用法：npx -y tsx scripts/greeting/plaque-check.ts <tpls.txt>   （tpls.txt 每行：模板id 空格 底图URL）
import * as fs from 'fs';
import { PLAQUE, NO_PLAQUE, CAT_OF, CENTER_SUBJECT } from '../../lib/org/greetingPlaque';

const file = process.argv[2];
if (!file) { console.error('用法：npx -y tsx scripts/greeting/plaque-check.ts <tpls.txt>'); process.exit(2); }
const ids = fs.readFileSync(file, 'utf8').split('\n').map(l => l.trim()).filter(Boolean).map(l => l.split(/\s+/)[0]);

const bad: string[] = [];
const no = new Set(NO_PLAQUE);
if (no.size !== NO_PLAQUE.length) bad.push('NO_PLAQUE 有重复 id');
for (const id of ids) {
  const n = (id in PLAQUE ? 1 : 0) + (no.has(id) ? 1 : 0);
  if (n !== 1) bad.push(`${id}: 在 PLAQUE/NO_PLAQUE 里出现 ${n} 次（应恰好 1 次）`);
  if (!CAT_OF[id]) bad.push(`${id}: CAT_OF 里没有`);
}
const known = new Set(ids);
for (const id of [...Object.keys(PLAQUE), ...NO_PLAQUE]) if (!known.has(id)) bad.push(`${id}: 不在 tpls.txt 里`);
for (const id of CENTER_SUBJECT) if (!known.has(id)) bad.push(`${id}: CENTER_SUBJECT 里的 id 不在 tpls.txt 里`);
for (const [id, p] of Object.entries(PLAQUE)) {
  const w = p.x1 - p.x0, h = p.y1 - p.y0;
  if (!(p.x0 >= 0 && p.x1 <= 1080 && p.y0 >= 0 && p.y1 <= 1620)) bad.push(`${id}: 框出界 ${p.x0},${p.x1},${p.y0},${p.y1}`);
  if (w < 500) bad.push(`${id}: 宽 ${w} < 500`);
  if (h < 60 || h > 200) bad.push(`${id}: 高 ${h} 不在 60–200`);
  if (p.tone !== 'dark' && p.tone !== 'light') bad.push(`${id}: tone=${p.tone}`);
  if (CAT_OF[id] && p.cat !== CAT_OF[id]) bad.push(`${id}: cat ${p.cat} ≠ CAT_OF ${CAT_OF[id]}`);
}

if (bad.length) { console.error(`牌匾自检失败 ${bad.length} 条：\n` + bad.join('\n')); process.exit(1); }
console.log(`牌匾自检通过：${ids.length} 张模板，有牌匾 ${Object.keys(PLAQUE).length}，无牌匾 ${NO_PLAQUE.length}，中间有主体 ${CENTER_SUBJECT.length}`);
