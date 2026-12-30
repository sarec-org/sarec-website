/**
 * 指令 196 节日祝福邮件称呼：纯函数测试（不连库）。
 * 用法：npx tsx scripts/crm-salutation-tests.ts
 */
import assert from 'node:assert/strict';
import { fillName, maskedSalutation, salutationCore, salutationLine, stripSalutation } from '@/lib/crm/salutation';

let n = 0;
const ok = (m: string) => { n++; console.log(`  ✓ ${m}`); };
const eq = (name: string | null, title: string | null, want: string) => assert.equal(salutationLine(name, title), want, `${name} / ${title}`);

eq('王东', null, '尊敬的王总：您好！');
eq('谭晓梅', null, '尊敬的谭总：您好！');
eq('李明', '', '尊敬的李总：您好！');
eq(' 张 伟 ', null, '尊敬的张总：您好！');
ok('中文名只取姓称「总」，不猜男女，不用先生 / 女士');

eq('李明', '律师', '尊敬的李律师：您好！');
eq('王东', '会长', '尊敬的王会长：您好！');
eq('陈一', '医生', '尊敬的陈医生：您好！');
eq('刘洋', '教授', '尊敬的刘教授：您好！');
eq('赵敏', '博士', '尊敬的赵博士：您好！');
eq('孙丽', '会计师', '尊敬的孙会计师：您好！');
eq('孙丽', ' 会计师 ', '尊敬的孙会计师：您好！');
ok('名片职务栏整栏是 会长 / 律师 / 医生 / 教授 / 博士 / 会计师 → 姓＋职务');

eq('王东', '副会长', '尊敬的王总：您好！');
eq('孙丽', '会计师助理', '尊敬的孙总：您好！');
eq('李明', '执业律师', '尊敬的李总：您好！');
eq('李明', 'Lawyer', '尊敬的李总：您好！');
eq('李明', '总经理', '尊敬的李总：您好！');
ok('「副会长」「会计师助理」这种对不准的一律退回「总」');

eq('欧阳娜娜', null, '尊敬的欧阳总：您好！');
eq('司马光', '教授', '尊敬的司马教授：您好！');
eq('诸葛亮', null, '尊敬的诸葛总：您好！');
eq('上官婉儿', null, '尊敬的上官总：您好！');
eq('欧阳', null, '尊敬的欧阳：您好！');
ok('复姓整个取；只有「欧阳」两个字分不清，用全名');

eq('Rocco Xue', null, '尊敬的 Rocco Xue：您好！');
eq('Rocco Xue', '律师', '尊敬的 Rocco Xue：您好！');
eq('xue rocco', null, '尊敬的 xue rocco：您好！');
eq('王Tony', null, '尊敬的王Tony：您好！');
eq('小王', null, '尊敬的小王：您好！');
eq('阿明', null, '尊敬的阿明：您好！');
eq('老张', null, '尊敬的老张：您好！');
eq('王', null, '尊敬的王：您好！');
eq('海阔天空', null, '尊敬的海阔天空：您好！');
eq('开心果', null, '尊敬的开心果：您好！');
eq('阿卜杜·热合曼', null, '尊敬的阿卜杜·热合曼：您好！');
eq('张三丰李四', null, '尊敬的张三丰李四：您好！');
eq('王东🙂', null, '尊敬的王东🙂：您好！');
ok('拼音 / 英文名、中英混写、昵称、一个字、分不清姓、太长 → 全名，不加「总」');

eq(null, null, '尊敬的朋友：您好！');
eq('', '律师', '尊敬的朋友：您好！');
eq('   ', null, '尊敬的朋友：您好！');
eq('微信用户', null, '尊敬的朋友：您好！');
ok('没有姓名 →「尊敬的朋友：您好！」');

for (const x of ['王东', '谭晓梅', 'Rocco Xue', '小王', null, '欧阳娜娜']) {
  const s = salutationLine(x, null);
  assert.ok(!/先生|女士|Mr|Ms/.test(s), s);
  assert.ok(s.startsWith('尊敬的') && s.endsWith('：您好！'), s);
}
assert.equal(salutationCore('王东', null), '王总');
ok('格式统一「尊敬的…：您好！」，从不出现先生 / 女士');

assert.equal(maskedSalutation('王东', null), '尊敬的王总：您好！');
assert.equal(maskedSalutation('Rocco Xue', null), '尊敬的 R**** X**：您好！');
assert.equal(maskedSalutation('小王', null), '尊敬的小*：您好！');
assert.ok(!maskedSalutation('谭晓梅', null).includes('晓梅'));
ok('回执用的打码：姓＋总 / 职务本来就不带名；全名只留首字');

// 回归 R161 P2-2 / P3-5 / P3-7：繁体名、繁体职务、「微信用户1」
eq('陳大文', null, '尊敬的陳總：您好！');
eq('黃志明', null, '尊敬的黃總：您好！');
eq('張偉', '律師', '尊敬的張律師：您好！');
eq('劉德華', '醫生', '尊敬的劉醫生：您好！');
eq('歐陽娜娜', null, '尊敬的歐陽總：您好！');
eq('微信用户1', null, '尊敬的朋友：您好！');
eq('微信用戶', null, '尊敬的朋友：您好！');
ok('繁体姓（陳 黃 張 劉 歐陽…）照样「姓＋总」；繁体职务（律師、醫生）照认；「微信用户1」「微信用戶」当没名字');

// 回归 R161 P2-1：正文里手写称呼去掉，祝福原文一个字不丢
assert.equal(stripSalutation('{姓名}，您好：\n\n新年快乐！'), '\n新年快乐！');
assert.equal(stripSalutation('值此新年之际，祝您好运连连、阖家幸福！'), '值此新年之际，祝您好运连连、阖家幸福！');
assert.equal(stripSalutation('祝您好事成双！'), '祝您好事成双！');
assert.equal(stripSalutation('{姓名}，新年快乐！祝您阖家幸福。'), '新年快乐！祝您阖家幸福。');
assert.equal(stripSalutation('亲爱的{姓名}，您好！\n恭贺新禧'), '恭贺新禧');
assert.equal(stripSalutation('您好：\n恭贺新禧'), '恭贺新禧');
assert.equal(stripSalutation('各位朋友，您好！\n恭贺新禧'), '恭贺新禧');
assert.equal(stripSalutation('\n\n新年快乐'), '\n\n新年快乐');
ok('手写称呼去掉；「祝您好运连连」「祝您好事成双」这类祝福不当称呼，原样保留；称呼和祝福写在同一行的，祝福留下');

// 回归 R161 P2-3：{姓名} 前后有别的字，不能切出「：您好！」「！」这种残片
const mail = (b: string, n: string | null = '王东') => fillName(stripSalutation(b), n, null).trim();
assert.equal(mail('尊敬的{姓名}：您好！\n新年快乐，阖家幸福！'), '新年快乐，阖家幸福！');
assert.equal(mail('{姓名}：\n万事如意'), '万事如意');
assert.equal(mail('尊敬的{姓名}：\n万事如意'), '万事如意');
assert.equal(mail('{姓名}总，您好：\n万事如意'), '万事如意');
assert.equal(mail('{姓名}先生/女士，您好：\n万事如意'), '万事如意');
assert.equal(mail('亲爱的{姓名}，新年快乐！'), '新年快乐！');
assert.equal(mail('新年快乐，{姓名}！\n万事如意'), '新年快乐，王总！\n万事如意');
assert.equal(mail('商会向{姓名}致以诚挚问候！'), '商会向王总致以诚挚问候！');
assert.equal(mail('商会向{姓名}致以诚挚问候！', null), '商会向朋友致以诚挚问候！');
assert.equal(mail('新年快乐！\n祝{姓名}万事如意'), '新年快乐！\n祝王总万事如意');
for (const b of ['尊敬的{姓名}：您好！\nX', '新年快乐，{姓名}！', '{姓名}：\nX', '{姓名}总，您好：\nX']) assert.ok(!/^[：:！!，,、。]/.test(mail(b)), b);
ok('称呼写法各种各样都只去掉称呼那段，不留「：您好！」「！」残片；不在称呼位置的 {姓名} 换成「王总」，不直呼全名');

// 回归 R161 P3-9
assert.equal(stripSalutation('祝您好！'), '祝您好！');
assert.equal(stripSalutation('新春快乐祝您好'), '新春快乐祝您好');
assert.equal(stripSalutation('尊敬的中美房地产商会全体会员朋友们，您好！\n恭贺新禧'), '恭贺新禧');
ok('「祝您好！」是祝福不删；长一点的「…朋友们，您好！」问候行照样去掉，不会出两行称呼');

// 回归 R161 P2-4 / P3-10 / P3-11
for (const g of ['各位会员：您好！', '各位朋友：您好！', '亲爱的会员朋友们：您好！', '尊敬的各位会员您好！', '女士们、先生们：您好！', '各位会员，您好！']) {
  assert.equal(stripSalutation(`${g}\n\n新年快乐，阖家幸福！`), '\n新年快乐，阖家幸福！', g);
}
assert.equal(mail('{姓名}，您好运连连！'), '您好运连连！');
assert.equal(mail('{姓名}，你好久不见，新年快乐'), '你好久不见，新年快乐');
assert.equal(mail('尊敬的 {姓名} 总：您好！\nX'), 'X');
assert.equal(mail('致{姓名}：\nX'), 'X');
assert.equal(mail('Hi {姓名},\nX'), 'X');
ok('「各位会员：您好！」这类问候行去掉，不出两行称呼；「您好运连连」不当问候；「致{姓名}：」「Hi {姓名},」「尊敬的 {姓名} 总」整段去掉');

// ChatGPT 东哥视角 r1：问候行里的祝福不能丢
assert.equal(stripSalutation('新年快乐，您好！\n万事如意'), '新年快乐！\n万事如意');
assert.equal(stripSalutation('Happy New Year 您好'), 'Happy New Year');
assert.equal(stripSalutation('恭贺新禧，您好：'), '恭贺新禧');
assert.equal(stripSalutation('春节快乐您好'), '春节快乐');
assert.equal(stripSalutation('新年快乐大家好'), '新年快乐');
assert.equal(stripSalutation('愿您好'), '愿您好');
assert.equal(stripSalutation('希望您好'), '希望您好');
assert.equal(stripSalutation('各位会员：您好！\n新年快乐'), '新年快乐');
assert.equal(stripSalutation('您好！\n新年快乐'), '新年快乐');
ok('「新年快乐，您好！」只去掉「您好」，祝福留下；「愿您好」「希望您好」不动；「各位会员：您好！」整行去掉');

// 回归 R161 P2-5：称呼对象和祝福写在同一行，祝福不丢
assert.equal(stripSalutation('各位会员，新年快乐，您好！\n\n万事如意！'), '各位会员，新年快乐！\n\n万事如意！');
assert.equal(stripSalutation('新年快乐，各位朋友们，您好！'), '新年快乐！');
assert.equal(stripSalutation('新年快乐，亲爱的会员：您好！'), '新年快乐！');
assert.equal(stripSalutation('恭贺新禧！各位会员，您好！'), '恭贺新禧！');
assert.equal(stripSalutation('新年快乐！各位会员您好！'), '新年快乐！');
assert.equal(stripSalutation('各位会员新春快乐您好'), '各位会员新春快乐');
assert.equal(stripSalutation('各位会员朋友，值此新春佳节之际，您好'), '各位会员朋友，值此新春佳节之际');
assert.equal(stripSalutation('各位领导、各位来宾，您好！\nX'), 'X');
assert.equal(stripSalutation('致全体会员：您好！\nX'), 'X');
assert.equal(stripSalutation('各位朋友，你好！\nX'), 'X');
assert.equal(stripSalutation('Dear all, 您好\nX'), 'X');
ok('同一行里有祝福又有称呼对象：只拿掉末尾的「称呼对象，您好！」，祝福和原来的感叹号都留下');

// 回归 R161 P2-6 / P2-7 / P3-17
for (const g of ['女士们，先生们，大家好！', '各位领导，各位来宾，大家好！', '各位会员，各位朋友，您好！', '尊敬的各位领导，亲爱的会员朋友们，您好！', 'Ladies and gentlemen，大家好！', '女士们、先生们：您好！']) {
  assert.equal(stripSalutation(`${g}\n新年快乐`), '新年快乐', g);
}
assert.equal(stripSalutation('一年来，感恩有您和各位会员，您好！'), '一年来，感恩有您和各位会员！');
assert.equal(stripSalutation('新的一年，让我们携手同行的伙伴们，您好！'), '新的一年，让我们携手同行的伙伴们！');
assert.equal(stripSalutation('新春佳节，商会全体同仁向各位嘉宾，您好'), '新春佳节，商会全体同仁向各位嘉宾');
assert.equal(stripSalutation('新年快乐；各位会员：您好。'), '新年快乐。');
ok('几段称呼对象连着写（女士们，先生们，大家好！）整行去掉；正文里碰巧以「会员」「伙伴们」结尾的句子不删');

// 回归 R161 P2-8：短的正文不当称呼对象删
assert.equal(stripSalutation('新的一年，加油伙伴们，您好！'), '新的一年，加油伙伴们！');
for (const x of ['辛苦了同事们', '爱你们', '致谢各位', '致敬各位']) assert.equal(stripSalutation(`新年快乐，${x}，您好！`), `新年快乐，${x}！`, x);
assert.equal(stripSalutation('朋友们，您好！\nX'), 'X');
assert.equal(stripSalutation('致各位会员：您好！\nX'), 'X');
ok('「加油伙伴们」「辛苦了同事们」「爱你们」「致谢各位」是正文，不删；「朋友们」「致各位会员」照样去掉');

// ChatGPT 东哥视角 r2：{姓名} 后面的「总有 / 总是」是正文
assert.equal(mail('{姓名}总有好运相伴！'), '总有好运相伴！');
assert.equal(mail('{姓名}总是热心支持商会，感谢一路同行！'), '总是热心支持商会，感谢一路同行！');
assert.equal(mail('{姓名}总，您好：\nX'), 'X');
assert.equal(mail('{姓名}总：\nX'), 'X');
assert.equal(mail('{姓名}总您好！\nX'), 'X');
assert.equal(mail('{姓名}总\nX'), 'X');
assert.equal(mail('{姓名}先生是我们的好朋友'), '王总是我们的好朋友');
assert.equal(mail('{姓名}女士是我们的老朋友', '谭晓梅'), '谭总是我们的老朋友');
assert.equal(mail('{姓名}老师好！\nX'), 'X');
assert.equal(mail('{姓名}好！\nX'), 'X');
assert.equal(mail('{姓名}好运连连'), '好运连连');
ok('「{姓名}总有好运」「{姓名}总是…」的「总」是正文不删；「{姓名}总，您好：」「{姓名}总：」照样整段去掉');

// 回归 R161 P2-9：称谓后面直接接祝福
for (const b of ['{姓名}总新年快乐！', '尊敬的{姓名}总新年快乐！', '{姓名}先生新年快乐！', '{姓名}女士新年快乐！', '{姓名}先生/女士新年快乐！', '{姓名}總新年快乐！']) assert.equal(mail(b), '新年快乐！', b);
assert.equal(mail('{姓名}老师新年好！'), '新年好！');
assert.equal(mail('{姓名}总会心想事成！'), '总会心想事成！');
for (const b of ['{姓名}女士们，新年快乐', '{姓名}先生们好', '{姓名}老师傅新年好', '{姓名}总裁新年好', '{姓名}总经理新年好']) assert.ok(!/^[们傅裁经]/.test(mail(b)), b);
ok('「{姓名}总新年快乐！」「{姓名}先生新年快乐！」称谓去掉、祝福留下；「总会」「总裁」「女士们」「老师傅」不拆');

// 回归 R161 P2-10：正文中间的 {姓名}先生 / 女士 / 总 / 老师，谁收到都不出现先生女士、不出现「总总」
const fl = (b: string, n: string | null, t: string | null = null) => fillName(stripSalutation(b), n, t).trim();
for (const [n, t] of [['王东', null], ['陳大文', null], [null, null], ['李明', '律师'], ['Rocco Xue', null]] as [string | null, string | null][]) {
  for (const b of ['新年快乐！\n\n祝{姓名}先生/女士阖家幸福！', '新年快乐，{姓名}总！', '新年快乐，{姓名}先生！', '向{姓名}女士致以问候', '祝{姓名}女士新年快乐', '新年快乐\n{姓名}老师，万事如意', '新年快乐\n恭祝{姓名}總阖家幸福']) {
    const out = fl(b, n, t);
    assert.ok(!/先生|女士|总总|總總|總总|总總|老师/.test(out), `${n}/${t}: ${b} → ${out}`);
  }
}
assert.equal(fl('新年快乐，{姓名}总！', '王东'), '新年快乐，王总！');
assert.equal(fl('新年快乐\n祝{姓名}女士新年快乐', '李明', '律师'), '新年快乐\n祝李律师新年快乐');
assert.equal(fl('新年快乐\n愿{姓名}总有好运', '王东'), '新年快乐\n愿王总总有好运');
ok('正文中间的「{姓名}先生 / 女士 / 总 / 老师」：称谓去掉再换称呼（王总 / 李律师 / 朋友），不出现先生女士和「总总」');

// 回归 R161 P2-11 / P3-21：各种写法的先生女士、小姐夫人太太、职务，谁收到都不漏
for (const [n, t] of [['王东', null], ['陳大文', null], [null, null], ['欧阳娜娜', '律师'], ['Rocco Xue', null]] as [string | null, string | null][]) {
  for (const b of ['{姓名}先生／女士，您好！\n\n新年快乐！', '新年快乐！\n\n{姓名}女士是我们的好朋友！', '新年快乐！\n\n祝{姓名}女士/先生阖家幸福！', '{姓名}先生或女士，您好！\nX', '{姓名}先生、女士：您好\nX', '{姓名}先生女士，新年快乐', '{姓名}小姐，您好！\nX', '{姓名}夫人，新年快乐', '新年快乐\n祝{姓名}太太阖家幸福', '新年快乐\n{姓名}先生在新的一年万事如意', '新年快乐\n祝{姓名}博士阖家幸福', '新年快乐\n祝{姓名}律师阖家幸福', '新年快乐\n{姓名}总裁万事如意']) {
    const out = fl(b, n, t);
    assert.ok(!/先生|女士|小姐|夫人|太太|^[／\/或、]|律师律师|总裁|博士/.test(out), `${n}/${t}: ${b} → ${out}`);
  }
}
assert.equal(fl('新年快乐！\n\n{姓名}女士是我们的好朋友！', '王东'), '新年快乐！\n\n王总是我们的好朋友！');
assert.equal(fl('{姓名}先生／女士，您好！\n\n新年快乐！', '王东'), '新年快乐！');
assert.equal(fl('新年快乐\n愿{姓名}总有好运', '王东'), '新年快乐\n愿王总总有好运');
assert.equal(fl('{姓名}先生们，新年快乐', '王东'), '先生们，新年快乐');
ok('「先生／女士」「先生或女士」「小姐」「夫人」「太太」、博士 / 律师 / 总裁跟在 {姓名} 后面：一律去掉再换称呼；「总有」「先生们」不动');

console.log(`\n全部通过：${n} 组`);
