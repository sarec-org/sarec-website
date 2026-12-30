/**
 * 节日祝福邮件的称呼（指令 196）。
 * ------------------------------------------------------------------
 * 1. 中文姓名 → 「尊敬的王总：您好！」：只取姓，不猜男女，不用先生、女士。
 * 2. 名片「职务」栏整栏就是 会长 / 律师 / 医生 / 教授 / 博士 / 会计师 → 「尊敬的李律师：您好！」。
 *    只认职务栏，不从公司名、简介里猜；「副会长」「会计师助理」这种对不准的，一律退回「总」。
 * 3. 复姓（欧阳、司马、上官、诸葛……）整个取。
 *    分不清哪个是姓的（不在常见姓里、超过 4 个字、只有一个字）、拼音 / 英文名、昵称（小王、阿明、老张）
 *    → 全名「尊敬的 Rocco Xue：您好！」，不加「总」。
 * 4. 没有姓名（空、「微信用户」）→「尊敬的朋友：您好！」。
 * 后台预览、「先发给我自己看一封」、正式发信都用这一个函数。
 */

export const TITLE_WORDS = ['会长', '律师', '医生', '教授', '博士', '会计师'] as const;
// 繁体写法照样认（回归 R161 P3-7），称呼里照名片原字写
const TITLE_TRAD = ['會長', '律師', '醫生', '會計師'];

const COMPOUND = [
  '欧阳', '司马', '上官', '诸葛', '东方', '皇甫', '尉迟', '公孙', '慕容', '长孙', '宇文', '司徒', '夏侯', '轩辕', '令狐', '端木',
  '独孤', '南宫', '西门', '百里', '呼延', '澹台', '公冶', '宗政', '濮阳', '淳于', '单于', '太叔', '申屠', '仲孙', '钟离', '闻人',
  '赫连', '万俟', '司空', '亓官', '司寇', '子车', '颛孙', '巫马', '公西', '漆雕', '乐正', '壤驷', '公良', '拓跋', '夹谷', '宰父',
  '谷梁', '段干', '东郭', '南门', '羊舌', '微生', '梁丘', '左丘', '东门', '第五',
  // 繁体（回归 R161 P2-2）
  '歐陽', '東方', '尉遲', '長孫', '軒轅', '鍾離', '聞人', '獨孤', '南門', '東郭', '東門', '司馬', '諸葛', '萬俟', '顓孫', '巫馬', '樂正', '壤駟', '穀梁', '梁丘', '呼延', '單于', '濮陽', '仲孫', '公孫', '宗政', '澹臺', '公冶', '淳於', '申屠', '赫連', '司寇', '子車', '漆雕', '公西', '公良', '拓跋', '夾谷', '宰父', '羊舌', '微生', '左丘', '第五'
];

// 冷僻又常当普通字用的姓（「海阔天空」这类昵称容易撞上）：拿掉，按「分不清」用全名
const RARE_WORDY = '水云花平时和明能家通公有海福爱红空养后都国广双东欧相年法商言代占别终满步居慎易容习向古充乐天' as string;
// 常见单姓（百家姓里常见的约 400 个）。不在里面的，当「分不清」，用全名。
const SIMP = '赵钱孙李周吴郑王冯陈褚卫蒋沈韩杨朱秦尤许何吕施张孔曹严华金魏陶姜戚谢邹喻柏水窦章云苏潘葛奚范彭郎鲁韦昌马苗凤花方俞任袁柳酆鲍史唐费廉岑薛雷贺倪汤滕殷罗毕郝邬安常乐于时傅皮卞齐康伍余元卜顾孟平黄和穆萧尹姚邵湛汪祁毛禹狄米贝明臧计伏成戴谈宋茅庞熊纪舒屈项祝董梁杜阮蓝闵席季麻强贾路娄危江童颜郭梅盛林刁钟徐邱骆高夏蔡田樊胡凌霍虞万支柯昝管卢莫经房裘缪干解应宗丁宣贲邓郁单杭洪包诸左石崔吉钮龚程嵇邢滑裴陆荣翁荀羊於惠甄曲家封芮羿储靳汲邴糜松井段富巫乌焦巴弓牧隗山谷车侯宓蓬全郗班仰秋仲伊宫宁仇栾暴甘钭厉戎祖武符刘景詹束龙叶幸司韶郜黎蓟薄印宿白怀蒲邰从鄂索咸籍赖卓蔺屠蒙池乔阴郁胥能苍双闻莘党翟谭贡劳逄姬申扶堵冉宰郦雍却璩桑桂濮牛寿通边扈燕冀郏浦尚农温别庄晏柴瞿阎充慕连茹习宦艾鱼容向古易慎戈廖庾终暨居衡步都耿满弘匡国文寇广禄阙东欧殳沃利蔚越夔隆师巩厍聂晁勾敖融冷訾辛阚那简饶空曾毋沙乜养鞠须丰巢关蒯相查后荆红游竺权逯盖益桓公仉督岳帅缑亢况郈有琴归海晋楚闫法汝鄢涂钦商牟佘佴伯赏墨哈谯笪年爱阳佟言福付覃代占揭鄞牢迟练修晏薄';
// 繁体常见姓（回归 R161 P2-2：陳大文 → 陳總）
const TRAD = '陳黃張劉謝葉蕭吳趙鄭馮衛蔣韓楊許呂孫錢馬鄧羅鍾鐘蘇盧龔魏萬賴龍嚴譚陸閻賈顧湯鄒陶賀鄔華鄭葛潘彭郭莊溫鮑齊龐紀費廉薛雷倪滕殷畢郝邵孟蕭姚汪毛貝臧伏戴宋熊舒屈項祝董梁杜阮藍閔麻強婁顏童郭梅盛林鄒鄭徐邱駱高夏蔡田樊胡凌霍虞柯管盧莫房裘繆解應宗丁宣鄧單杭洪包左石崔吉鈕龔程邢滑裴陸榮翁荀於惠甄曲芮儲靳邴糜段富巫烏焦巴弓牧車侯全班秋仲伊宮寧仇欒甘厲戎祖武符景詹束龍葉司黎薄印白懷蒲邰鄂索咸籍賴卓藺屠蒙池喬胥蒼聞黨翟譚貢勞姬申扶冉雍桑桂濮牛壽邊扈燕冀浦尚農溫莊晏柴瞿閻慕連茹艾魚戈廖庾暨衡耿匡寇祿闕殳沃蔚越夔隆師鞏聶晁勾敖冷辛闞簡饒曾沙鞠須豐巢關蒯荊遊竺權逯蓋益桓岳帥況晉楚閆汝鄢塗欽牟佘伯墨譙年佟覃揭遲練修';
const SINGLE = new Set(Array.from(SIMP + TRAD).filter((c) => !RARE_WORDY.includes(c)));
/** 繁体姓配繁体「總」（回归 R161 P3-8） */
const TRAD_COMPOUND_CHARS = '歐陽東遲長軒轅鍾離聞獨門諸萬顓孫馬樂壤駟單濮臺於連夾';
const isTrad = (sur: string) => Array.from(sur).some((c) => (TRAD.includes(c) || TRAD_COMPOUND_CHARS.includes(c)) && !SIMP.includes(c));

const NICK_HEAD = /^[小阿老]/;
const HAN = /^[㐀-鿿]+$/;

/** 名字 → 称呼里放的那一段（「王总」「李律师」「Rocco Xue」「朋友」） */
export function salutationCore(name: string | null | undefined, title?: string | null): string {
  const n = (name ?? '').replace(/\s+/g, ' ').trim();
  if (!n || /^微信用[户戶]\d*$/.test(n)) return '朋友';
  const compact = n.replace(/[\s·•．.]/g, '');
  if (!HAN.test(compact)) return n; // 拼音、英文、中英混写、带符号 → 全名
  const len = Array.from(compact).length;
  if (len < 2 || len > 4 || NICK_HEAD.test(compact)) return n; // 一个字、太长、昵称 → 全名
  let surname: string | null = null;
  const two = compact.slice(0, 2);
  if (COMPOUND.includes(two)) surname = len >= 3 ? two : null; // 「欧阳」两个字就是全名：分不清
  else if (SINGLE.has(compact[0])) surname = compact[0];
  if (!surname) return n;
  const t = (title ?? '').replace(/\s+/g, '').trim();
  const word = (TITLE_WORDS as readonly string[]).includes(t) || TITLE_TRAD.includes(t) ? t : isTrad(surname) ? '總' : '总';
  return `${surname}${word}`;
}

/** 英文名前空一格：「尊敬的 Rocco Xue：您好！」（照指令 196 的写法） */
const gap = (core: string) => (/^[A-Za-z]/.test(core) ? ' ' : '');

export function salutationLine(name: string | null | undefined, title?: string | null): string {
  const core = salutationCore(name, title);
  return `尊敬的${gap(core)}${core}：您好！`;
}

// 问候行（ChatGPT 东哥视角 r1 / 回归 R161 P3-12）：行尾是「您好 / 大家好」才看；前面那段是称呼对象（各位会员、朋友们、女士们先生们…）就整行去掉，
// 是祝福（「新年快乐，您好！」「Happy New Year 您好」）就只去掉「您好」、祝福留下；「祝您好」「愿您好」是祝福本身，整行不动
const GREET_TAIL = /^(.*?)([，,：:、\s]*)(?:您好|你好|大家好)([，,：:！!。]?)$/;
// 称呼对象（回归 R161 P2-6/P2-7）：拿不准就当正文留下（多一句问候只是小毛病，删掉祝福是大毛病）
// - 以 们 / 会员 / 朋友 / 来宾… 结尾，最多 20 个字，不带祝福字眼，也不带「有 和 让 向 我们 感恩 携手 与」这类正文字眼
// - 并且以 各位 / 全体 / 诸位 / 尊敬的 / 亲爱的 / 敬爱的 / 致 开头（「致谢」「致敬」不算），或者本身就是「女士们」「朋友们」这种纯称呼
const ADDR_END = /(?:们|会员|朋友|同仁|同事|家人|嘉宾|来宾|领导|伙伴|先生|女士|各位)$/;
const ADDR_HEAD = /^(?:各位|全体|诸位|尊敬的|亲爱的|敬爱的|致(?![谢敬以]))/;
// 短的只认纯称呼对象（回归 R161 P2-8：「加油伙伴们」「辛苦了同事们」「爱你们」是正文）
const ADDR_SHORT = /^(?:我的|老|亲爱的)?(?:女士|先生|朋友|伙伴|同事|家人|会员|同仁|嘉宾|来宾|领导)们?$/;
const BLESS_WORDS = /快乐|新年|新春|春节|佳节|节日|恭贺|恭喜|祝|贺|吉祥|安康|如意|新禧|顺利|幸福|健康|之际|感谢|谢谢|拜年|有|和|让|向|我们|感恩|携手|与/;
const ADDR_EN = /^(?:ladies and gentlemen|dear all|dear friends|dear members|hi all|hello all|everyone|all)$/i;
function isAddressee(seg: string): boolean {
  if (ADDR_EN.test(seg)) return true;
  const n = Array.from(seg).length;
  return n > 0 && n <= 20 && ADDR_END.test(seg) && !BLESS_WORDS.test(seg) && (ADDR_HEAD.test(seg) || ADDR_SHORT.test(seg));
}
const SEPS = ['，', ',', '：', ':', '、', '；', ';', '！', '!', '。'];
/**
 * 问候行处理：null = 整行是问候，去掉；字符串 = 去掉问候后留下的正文；undefined = 不是问候行，原样
 * 从「您好」往前，一段一段拿掉称呼对象（「女士们，先生们，大家好！」整行去掉），碰到不是称呼对象的就停，前面的一字不丢
 */
function greeting(line: string): string | null | undefined {
  const m = GREET_TAIL.exec(line);
  if (!m) return undefined;
  const pre = m[1].trim();
  if (!m[2] && /[祝愿望盼]$/.test(pre)) return undefined; // 「祝您好」「愿您好」是祝福本身
  let rest = pre;
  for (;;) {
    rest = rest.replace(/[，,：:、；;\s]+$/, '');
    if (!rest) break;
    const i = Math.max(...SEPS.map((c) => rest.lastIndexOf(c)));
    const seg = rest.slice(i + 1).trim();
    if (!isAddressee(seg)) break;
    rest = rest.slice(0, i + 1);
  }
  rest = rest.replace(/[，,：:、；;\s]+$/, '');
  if (!rest) return null;
  // 原来问候后面的感叹号 / 句号接在正文后面（「新年快乐，您好！」→「新年快乐！」）
  return /[！!。？?]$/.test(rest) || !/[！!。]/.test(m[3]) ? rest : rest + m[3];
}

// {姓名} 前面只许是称呼用语，后面紧跟的「总 / 先生 / 女士」「：您好！」都算称呼的一部分（回归 R161 P2-3）
const HEAD_OK = /^\s*(?:尊敬的|亲爱的|敬爱的|致|Dear|Hi|Hello|To)?\s*$/i;
// 跟在 {姓名} 后面的称谓（回归 R161 P2-11 / P3-21）：先生、女士、小姐、夫人、太太（含「先生／女士」「先生或女士」「女士、先生」这类连写）；
// 职务（会长 律师 医生 教授 博士 会计师 老板 总裁 总经理 董事长 主任 经理）；总（后面不接 有 是 会…）；老师（后面不接 们 傅 有 是…）
const G = '(?:先生|女士|小姐|夫人|太太)';
const TITLE_AFTER = `(?:${G}(?:\\s*[\\/／、或和及与]?\\s*${G})?(?!们)|(?:会长|會長|律师|律師|医生|醫生|教授|博士|会计师|會計師|老板|总裁|總裁|总经理|總經理|董事长|董事長|主任|经理|經理)(?!们)|(?:总|總)(?![有是会能要在算归之裁经监部们])|老师(?![们傅有是会能要在算]))`;
const TAIL_SAL = new RegExp(`^\\s*${TITLE_AFTER}?\\s*[，,、：:！!。]?\\s*(?:(?:您好|你好|好)(?=[，,、：:！!。\\s]|$))?\\s*[，,、：:！!。]*\\s*`);

/**
 * 正文去掉手写的称呼，留下祝福（称呼由 salutationLine 另算，放在最前面）：
 * - 第一行（非空）是「[尊敬的/亲爱的]{姓名}[总/先生/女士][，：][您好！]…」：称呼这段去掉，同一行后面的祝福留下
 * - 第一行是「您好：」「各位朋友，您好！」这种问候：整行去掉
 * - 其它（「新年快乐，{姓名}！」「商会向{姓名}致以问候」、普通祝福）：原样不动；里面的 {姓名} 由 fillName 换成「王总」
 */
export function stripSalutation(body: string): string {
  const lines = body.split('\n');
  const i = lines.findIndex((l) => l.trim() !== '');
  if (i < 0) return body;
  const line = lines[i].trim();
  let keep: string | null = line;
  // 「{姓名}先生是我们的好朋友」：先生/女士是句子的主语，不是称呼——整行留下，换成「{姓名}是…」（发信时成「王总是…」，不出现先生女士）
  const subj = new RegExp(`\\{姓名\\}\\s*${G}(?:\\s*[\\/／、或和及与]?\\s*${G})?(?=[有是会能要在算])`, 'g');
  if (subj.test(line)) return [...lines.slice(0, i), line.replace(subj, '{姓名}'), ...lines.slice(i + 1)].join('\n');
  const at = line.indexOf('{姓名}');
  if (at >= 0) {
    if (HEAD_OK.test(line.slice(0, at))) keep = line.slice(at + 4).replace(TAIL_SAL, '').trim() || null;
  } else {
    const g = greeting(line);
    if (g !== undefined) keep = g;
  }
  if (keep === line) return body;
  return [...lines.slice(0, i), ...(keep ? [keep] : []), ...lines.slice(i + 1)].join('\n');
}

/** 正文里剩下的 {姓名}（不在称呼行里的）也不直呼全名：换成称呼里那一段（「王总」「Rocco Xue」「朋友」） */
export function fillName(body: string, name: string | null | undefined, title?: string | null): string {
  // 回归 R161 P2-10：{姓名} 后面跟的 先生 / 女士 / 老师 / 总 先去掉（称呼里已经有「总」或职务了），再换名字；例外和 TAIL_SAL 一样
  return body
    .replace(new RegExp(`\\{姓名\\}\\s*${TITLE_AFTER}`, 'g'), '{姓名}')
    .split('{姓名}')
    .join(salutationCore(name, title));
}

/** 后台列表里打码：只留称呼里的姓 / 职务，名字其余部分用 * 代替（给指挥窗口看的回执用） */
export function maskedSalutation(name: string | null | undefined, title?: string | null): string {
  const core = salutationCore(name, title);
  const n = (name ?? '').trim();
  if (core === '朋友' || core !== n) return `尊敬的${core}：您好！`;
  // 全名：留第一个字（或第一个词的首字母），其余打码
  const masked = /^[㐀-鿿]/.test(n) ? n[0] + '*'.repeat(Math.max(1, Array.from(n).length - 1)) : n.split(' ').map((w) => (w ? w[0] + '*'.repeat(Math.max(1, w.length - 1)) : w)).join(' ');
  return `尊敬的${gap(masked)}${masked}：您好！`;
}
