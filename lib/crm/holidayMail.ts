/**
 * 节日祝福邮件（指令 171）。
 * ------------------------------------------------------------------
 * 1. 什么时候发：节日当天（节日日期表 festival_dates，按洛杉矶日期），洛杉矶时间 9 点。
 *    定时任务 /api/cron/holiday-mail 在 UTC 16:00 和 17:00 各跑一次（夏令时 16:00 = 9 点，冬令时 17:00 = 9 点），
 *    只有洛杉矶本地时间正好是 9 点的那一次才干活，另一次直接返回。
 * 2. 发什么：这个节日的祝福图（商会公司版：商会徽章 ＋「中美房地产商会 敬贺」，和小程序祝福图同一个出图函数）
 *    ＋ 称呼（指令 196：lib/crm/salutation.ts，「尊敬的王总：您好！」，没有名字用「尊敬的朋友：您好！」）＋ 两三句祝福。页脚照邮件通讯：一键退订 ＋ 商会地址。不放广告、活动、价格、付款。
 * 3. 发给谁：邮件通讯的全部收件人（audience({audience:'all'})：验证过的邮箱，退订 / 投诉 / 退信 / 审核账号 / 占位档案都不发）。
 * 4. 闸门：
 *    - 总开关 crm_settings.holiday_mail_live（没有这一行 = 关）。不看 notify_live。总开关关着，除了「先发给我自己看一封」，一封都不发。
 *    - 每个节日的开关 crm_settings.holiday_mail_on（{节日: true/false}）；没设过的按默认：元旦、春节、元宵、端午、中秋、独立日、感恩节、圣诞开，其它关。
 *    - 发信额度：发之前看 quotaState()（和邮件通讯同一份额度、同样各留 10%）；这一次要发的封数超过今天 / 本月剩下的，整次不发（不发一半），发额度提醒、记待处理。
 *    - 测试站 / 本机：Resend 客户端本身只发测试白名单（lib/email/resend-client.ts）。
 * 5. 不重复：holiday_mail_sends 唯一键 (holiday_key, year, email)。先插入占位（ON CONFLICT DO NOTHING RETURNING）再发，
 *    只发自己插进去的那些行——重跑、两个定时任务撞在一起，同一个人同一个节日最多一封。没发成功的不自动重发（宁可少发，不重复发）。
 *    同一天有两个节日都开着，只发排在前面的那一个（一个人一天不收两封祝福）。
 * 6. 统计：送达、退信、投诉（Resend webhook → recordEmailEvent，同一个 webhook）。
 */
import { getPool } from '@/lib/db/client';
import type { Staff } from './auth';
import { CrmError } from './events';
import { getSetting, setSetting } from './orders';
import { audit } from './staff';
import { ORG_ADDRESS_DEFAULT, audience, bodyHtml, bodyText, listUnsubHeaders, mailBase, personalize, quotaAlert, quotaState, unsubUrl, type Recipient } from './newsletter';
import { TZ, laToday } from '@/lib/org/festivals';
import { isSalutationLine, salutationCore, salutationLine } from './salutation';

export const ORG_NAME = '中美房地产商会';
export const ORG_SIGN = '中美房地产商会 敬贺';
/** 默认开的节日（指令 171）：元旦、春节、元宵、端午、中秋、独立日、感恩节、圣诞 */
export const DEFAULT_ON = ['new_year', 'spring_festival', 'lantern_festival', 'dragon_boat', 'mid_autumn', 'july4', 'thanksgiving', 'christmas'] as const;
export const SEND_HOUR = 9;
export const SUBJECT_MAX = 40;
export const BODY_MAX = 400;

const K = { live: 'holiday_mail_live', on: 'holiday_mail_on', text: 'holiday_mail_text', tests: 'holiday_mail_tests', runs: 'holiday_mail_runs' } as const;

// ── 默认文字（称呼一行 ＋ 两三句祝福）────────────────────────────────
const SAL = '{姓名}，您好：';
const BLESS: Record<string, string> = {
  new_year: '新年伊始，万象更新。感谢您一年来对中美房地产商会的支持与陪伴，恭祝您元旦快乐，阖家安康，万事顺意！',
  spring_festival: '爆竹声中辞旧岁，春回大地万象新。中美房地产商会全体同仁给您拜年，祝您新春快乐，阖家幸福，龙马精神！',
  lantern_festival: '元宵佳节，花灯璀璨，月圆人团圆。祝您和家人元宵节快乐，新的一年团团圆圆、顺顺利利！',
  valentines: '情人节到了，愿爱与温暖常伴您左右。祝您和家人幸福美满，情人节快乐！',
  womens_day: '在这个属于女性的节日里，向每一位了不起的您致敬。祝您节日快乐，美丽自信，事事顺心！',
  st_patricks: '圣帕特里克节到了，愿好运常伴您左右。祝您节日愉快，生活多彩！',
  easter: '春暖花开，复活节到了。愿新生的希望与喜悦伴随您和家人，祝您复活节快乐！',
  mothers_day: '感谢每一位伟大的母亲。祝您和您的母亲母亲节快乐，身体健康，幸福安康！',
  memorial_day: '在阵亡将士纪念日，我们与您一同缅怀为国捐躯的英雄。愿和平长存，祝您和家人平安。',
  childrens_day: '六一儿童节到了，愿孩子们健康快乐地成长，也愿您永葆一颗童心。祝您节日快乐！',
  dragon_boat: '粽叶飘香，龙舟竞渡。端午佳节，中美房地产商会全体同仁祝您端午安康，阖家幸福！',
  fathers_day: '感谢每一位担当与付出的父亲。祝您和您的父亲父亲节快乐，身体健康，万事如意！',
  july4: '美国独立日到了，祝您和家人节日愉快，假期平安喜乐，生活自由美好！',
  qixi: '七夕佳节，愿有情人终成眷属，愿您与家人恩爱甜蜜，幸福长久。',
  labor_day: '劳动节到了，感谢您一直以来的辛勤付出。祝您假期愉快，好好休息，身体健康！',
  mid_autumn: '月到中秋分外明，每逢佳节倍思亲。中美房地产商会全体同仁祝您中秋快乐，花好月圆，阖家团圆！',
  double_ninth: '九九重阳，岁岁安康。祝您和家中长辈身体健康，福寿绵长，重阳节快乐！',
  halloween: '万圣节到了，祝您和家人节日愉快，平安喜乐！',
  veterans_day: '在退伍军人节，向所有退伍军人及其家人致以崇高的敬意。愿和平长存，祝您和家人平安。',
  thanksgiving: '感恩节到了，感谢您一路以来对中美房地产商会的信任与支持。祝您和家人感恩节快乐，平安喜乐，阖家团圆！',
  winter_solstice: '冬至到了，天寒注意添衣保暖。祝您和家人冬至安康，团团圆圆，温暖如春！',
  christmas: '圣诞佳节，平安喜乐。感谢您一年来的陪伴与支持，祝您和家人圣诞快乐，新年吉祥！'
};
const SUBJ: Record<string, string> = {
  new_year: '恭祝您元旦快乐', spring_festival: '给您拜年了！恭祝新春快乐', lantern_festival: '恭祝您元宵节快乐', dragon_boat: '恭祝您端午安康',
  mid_autumn: '恭祝您中秋快乐', july4: '祝您独立日快乐', thanksgiving: '感恩有您，祝您感恩节快乐', christmas: '恭祝您圣诞快乐',
  memorial_day: '阵亡将士纪念日 · 致以敬意', veterans_day: '退伍军人节 · 致以敬意', double_ninth: '恭祝您重阳安康', winter_solstice: '恭祝您冬至安康'
};
export function defaultText(key: string, festName: string): { subject: string; body: string } {
  const bless = BLESS[key] ?? `值此${festName}之际，中美房地产商会全体同仁向您致以诚挚的问候。祝您节日快乐，身体健康，万事顺意！`;
  return { subject: `${ORG_NAME}｜${SUBJ[key] ?? `祝您${festName}快乐`}`, body: `${SAL}\n\n${bless}` };
}

/** 祝福邮件里不许出现的：只拦报名、价格、付款、链接（指令 172：「活动」放宽，祝福语里常用） */
export const PROMO_WORDS = ['报名', '价格', '费用', '收费', '会费', '美元', '$', '￥', '¥', '付款', '缴费', '支付', '链接', '扫码', 'http', 'www.'];
export function promoWord(s: string): string | null {
  const t = s.toLowerCase();
  return PROMO_WORDS.find((w) => t.includes(w.toLowerCase())) ?? null;
}

// ── 时间 ─────────────────────────────────────────────────────────────
/** 洛杉矶本地几点（0–23） */
export function laHour(now: Date): number {
  return Number(new Intl.DateTimeFormat('en-US', { timeZone: TZ, hour: '2-digit', hourCycle: 'h23' }).format(now)) % 24;
}

// ── 设置 ─────────────────────────────────────────────────────────────
type TextMap = Record<string, { subject: string; body: string }>;
export async function masterOn(): Promise<boolean> {
  const v = await getSetting<unknown>(getPool(), K.live, false);
  return v === true;
}
async function switches(): Promise<Record<string, boolean>> {
  const v = await getSetting<unknown>(getPool(), K.on, {});
  return v && typeof v === 'object' ? (v as Record<string, boolean>) : {};
}
export const isOn = (sw: Record<string, boolean>, key: string) => (typeof sw[key] === 'boolean' ? sw[key] : (DEFAULT_ON as readonly string[]).includes(key));
async function texts(): Promise<TextMap> {
  const v = await getSetting<unknown>(getPool(), K.text, {});
  return v && typeof v === 'object' ? (v as TextMap) : {};
}
async function textFor(key: string, festName: string, map?: TextMap) {
  const t = (map ?? (await texts()))[key];
  const d = defaultText(key, festName);
  return { subject: t?.subject?.trim() || d.subject, body: t?.body?.trim() || d.body, custom: !!(t?.subject?.trim() || t?.body?.trim()) };
}
async function patchSetting(key: string, sub: string, value: unknown, by: string) {
  const cur = await getSetting<Record<string, unknown>>(getPool(), key, {});
  const next = { ...(cur && typeof cur === 'object' ? cur : {}) };
  if (value === undefined) delete next[sub];
  else next[sub] = value;
  await setSetting(getPool(), key, next, by);
}
async function address(): Promise<string> {
  return (await getSetting<string>(getPool(), 'newsletter_address', '')) || ORG_ADDRESS_DEFAULT;
}

// ── 祝福图 ───────────────────────────────────────────────────────────
type Tpl = { id: string; version: number; category_key: string };
/** 这个节日用哪张祝福模板：节日表里挂的祝福分类优先，没挂就找 greet_<节日> 分类；都没有上架模板 → null（不发） */
export async function templateFor(festKey: string, greetCat: string | null): Promise<Tpl | null> {
  const cats = [greetCat, `greet_${festKey}`].filter((x): x is string => !!x);
  const { rows } = await getPool().query<Tpl>(
    `SELECT t.id, t.version, t.category_key FROM poster_templates t JOIN poster_categories c ON c.key = t.category_key
      WHERE t.status = 'active' AND c.active AND t.purpose = 'greeting' AND c.purpose = 'greeting' AND t.category_key = ANY($1::text[])
      ORDER BY array_position($1::text[], t.category_key), t.sort, t.created_at LIMIT 1`,
    [cats]
  );
  return rows[0] ?? null;
}
/** 邮件里的图片地址（本站出图接口，带模板版本号，CDN 长缓存） */
export const imageUrl = (t: Pick<Tpl, 'id' | 'version'>) => `${mailBase()}/api/v1/holiday-mail/img/${t.id}/${t.version}.jpg`;

// ── 邮件内容 ─────────────────────────────────────────────────────────
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
export type MailParts = { subject: string; body: string; festName: string; image: string; address: string };
type Who = Pick<Recipient, 'name' | 'email'> & { title?: string | null };

/** 一封邮件：称呼（第一行）→ 祝福图 → 祝福语；页脚一键退订 ＋ 商会地址。preview：退订链接用 #（后台预览） */
export function renderHolidayMail(p: MailParts, r: Who, opts: { test?: boolean; preview?: boolean } = {}) {
  // 称呼（指令 196）：正文第一行是称呼行（带 {姓名} 或「您好」）→ 整行换成按规则算出的称呼；不是 → 在最前面加一行称呼
  const raw = p.body.split('\n');
  const i = raw.findIndex((l) => l.trim() !== '');
  const salutation = salutationLine(r.name, r.title);
  const restRaw = i >= 0 && isSalutationLine(raw[i]) ? raw.slice(i + 1).join('\n') : p.body;
  const rest = personalize(restRaw, { name: r.name, company: null, lastEvent: null }, 'body').replace(/^\s*您好，\n?/, '').trim();
  const unsub = opts.preview ? '#' : unsubUrl(r.email);
  const subject = (opts.test ? '【测试】' : '') + p.subject;
  const html = `<!doctype html><html><body style="margin:0;background:#F4F1EA;font-family:-apple-system,'PingFang SC','Helvetica Neue',Arial,sans-serif;color:#1F2A36">
<div style="max-width:600px;margin:0 auto;background:#ffffff">
<div style="background:#06111E;color:#ECD292;padding:20px 28px;font-size:18px;letter-spacing:2px">中美房地产商会 SAREC</div>
<div style="padding:28px;font-size:16px">${opts.test ? '<p style="background:#FFF4D6;padding:10px 12px;margin:0 0 20px;font-size:13px">这是测试邮件，只发给您自己。节日当天洛杉矶时间 9 点，打开了总开关和这个节日的开关，才会发给大家。</p>' : ''}<p style="margin:0 0 16px;line-height:1.75">${esc(salutation)}</p>
<img src="${esc(p.image)}" alt="${esc(`${p.festName}祝福 · ${ORG_SIGN}`)}" width="544" style="display:block;width:100%;max-width:544px;height:auto;border:0;border-radius:8px;margin:0 0 20px">
${bodyHtml(rest)}</div>
<div style="padding:20px 28px;border-top:1px solid #E6E0D4;font-size:12px;color:#7A7F86;line-height:1.7">
您收到这封邮件，是因为您在中美房地产商会注册并验证了这个邮箱。<br>
<a href="${unsub}" style="color:#7A7F86">一键退订</a>（点击后立即生效，不再收到商会邮件）<br>
${esc(p.address)}
</div></div></body></html>`;
  const plain = `${opts.test ? '【测试邮件】只发给您自己。\n\n' : ''}${salutation}\n\n${bodyText(rest)}\n\n（祝福图：${p.image}）\n\n——\n您收到这封邮件，是因为您在中美房地产商会注册并验证了这个邮箱。\n一键退订：${unsub}\n${p.address}`;
  return { subject, html, text: plain };
}

/** 名片「职务」栏（指令 196：只认职务栏；名片隐藏了的不算） */
export async function titlesFor(contactIds: string[]): Promise<Map<string, string>> {
  const ids = Array.from(new Set(contactIds.filter(Boolean)));
  if (!ids.length) return new Map();
  const { rows } = await getPool().query<{ contact_id: string; title: string | null }>(
    `SELECT contact_id, title FROM member_cards WHERE contact_id = ANY($1::uuid[]) AND hidden_at IS NULL`,
    [ids]
  );
  return new Map(rows.filter((r) => r.title?.trim()).map((r) => [r.contact_id, r.title!.trim()]));
}

// ── 发送（测试里可以换成假的）────────────────────────────────────────
export type OutMail = { to: string; subject: string; html: string; text: string; headers: Record<string, string>; tags?: { name: string; value: string }[] };
export type Transport = {
  one: (m: OutMail) => Promise<{ id: string | null; error?: string }>;
  batch: (ms: OutMail[]) => Promise<{ ids: (string | null)[] } | { error: string }>;
};
const realId = (id: string | null | undefined) => (id && !id.startsWith('blocked') ? id : null);
const realTransport: Transport = {
  async one(m) {
    const { getResend, getFromAddress, isEmailConfigured } = await import('@/lib/email/resend-client');
    if (!isEmailConfigured()) return { id: null, error: '邮件服务还没配置' };
    const res = await getResend().emails.send({ from: getFromAddress(), ...m });
    if (res.error) return { id: null, error: String((res.error as { message?: string }).message ?? res.error.name ?? '发送失败') };
    if (res.data?.id === 'blocked-non-production') return { id: null, error: '测试环境只能发到测试白名单，这个邮箱不在白名单里，没有发出' };
    return { id: realId(res.data?.id) };
  },
  async batch(ms) {
    const { getResend, getFromAddress, isEmailConfigured } = await import('@/lib/email/resend-client');
    if (!isEmailConfigured()) return { error: '邮件服务还没配置' };
    const res = await getResend().batch.send(ms.map((m) => ({ from: getFromAddress(), ...m })));
    if (res.error || !res.data) return { error: String((res.error as { message?: string } | null)?.message ?? res.error?.name ?? '发送失败').slice(0, 200) };
    const ids = (res.data as { data?: { id: string }[] }).data ?? (res.data as unknown as { id: string }[]);
    return { ids: ms.map((_, k) => realId(ids?.[k]?.id)) };
  }
};
let transport: Transport = realTransport;

/** 祝福图能不能出：和图片接口同一段代码（取底图 → 商会公司版） */
async function realImageCheck(tpl: Tpl): Promise<boolean> {
  try {
    const { fetchTemplateImage, getTemplate } = await import('@/lib/org/posterTemplates');
    const { holidayGreetingJpeg } = await import('@/lib/org/holidayMailArt');
    const full = await getTemplate(tpl.id);
    if (!full) return false;
    const jpg = await holidayGreetingJpeg(await fetchTemplateImage(full, 'l', mailBase()), full.category_key, full.id);
    return jpg.length > 10000;
  } catch (e) {
    console.error('[holiday-mail] image check', e instanceof Error ? e.message : 'unknown');
    return false;
  }
}
let imageCheck: (tpl: Tpl) => Promise<boolean> = realImageCheck;
/** 测试用：换掉「祝福图能不能出」的检查；传 null 恢复 */
export function setHolidayImageCheckForTest(f: ((tpl: Tpl) => Promise<boolean>) | null) {
  imageCheck = f ?? realImageCheck;
}
/** 测试用：换成假的发送；传 null 恢复 */
export function setHolidayTransportForTest(t: Transport | null) {
  transport = t ?? realTransport;
}

// ── 每天的定时任务 ───────────────────────────────────────────────────
type FestToday = { key: string; name: string; greet_category_key: string | null; date: string };
async function festivalsOn(day: string): Promise<FestToday[]> {
  const { rows } = await getPool().query<FestToday>(
    `SELECT f.key, f.name, f.greet_category_key, to_char(d.date, 'YYYY-MM-DD') AS date FROM festivals f JOIN festival_dates d ON d.festival_key = f.key
      WHERE f.active AND d.date = $1::date ORDER BY f.sort, f.key`,
    [day]
  );
  return rows;
}

async function noteRun(key: string, year: number, result: string) {
  await patchSetting(K.runs, key, { year, at: new Date().toISOString(), result }, 'system').catch(() => undefined);
}

export type RunResult = { skipped?: 'not_9am' | 'master_off' | 'no_holiday' | 'holiday_off'; holiday?: string; year?: number; sent?: number; failed?: number; already?: number; blocked?: string };

/**
 * 定时任务入口。now 只给测试用（默认现在）。
 * 顺序：洛杉矶 9 点？→ 总开关？→ 今天是哪个节日、开着没有？→ 祝福图 → 收件人（去掉这个节日已经占过位的）→ 额度 → 占位 → 发。
 */
export async function runHolidayMail(now: Date = new Date()): Promise<RunResult> {
  if (laHour(now) !== SEND_HOUR) return { skipped: 'not_9am' };
  if (!(await masterOn())) return { skipped: 'master_off' };
  const day = laToday(now);
  const list = await festivalsOn(day);
  if (!list.length) return { skipped: 'no_holiday' };
  const sw = await switches();
  const f = list.find((x) => isOn(sw, x.key));
  if (!f) return { skipped: 'holiday_off', holiday: list[0].key };
  const year = Number(f.date.slice(0, 4));
  const { recordException } = await import('./followups');
  const tpl = await templateFor(f.key, f.greet_category_key);
  if (!tpl) {
    await noteRun(f.key, year, '没有上架的祝福图，没有发');
    await recordException('holiday_mail', `holiday_mail:${f.key}:${year}`, f.key, `节日祝福邮件（${f.name}）没有发：这个节日没有上架的祝福图，请在后台「海报模板」上架一张`);
    return { holiday: f.key, year, sent: 0, blocked: 'no_image' };
  }
  // 发之前先把祝福图真出一次：出不来就整次不发（免得几百封邮件里都是一张破图）
  if (!(await imageCheck(tpl))) {
    await noteRun(f.key, year, '祝福图出不来，没有发');
    await recordException('holiday_mail', `holiday_mail:${f.key}:${year}`, f.key, `节日祝福邮件（${f.name}）没有发：祝福图出不来，请在后台「海报模板」检查这个节日的祝福图`);
    return { holiday: f.key, year, sent: 0, blocked: 'image_failed' };
  }
  const pool = getPool();
  const all = await audience({ audience: 'all' });
  const { rows: done } = await pool.query<{ email: string }>(`SELECT email FROM holiday_mail_sends WHERE holiday_key = $1 AND year = $2`, [f.key, year]);
  const had = new Set(done.map((d) => d.email));
  const todo = all.filter((r) => !had.has(r.email));
  if (!todo.length) return { holiday: f.key, year, sent: 0, already: had.size };
  // 额度：和邮件通讯同一份（每天 / 每月各留 10% 给验证码和活动通知）。不够就整次不发，不发一半
  const q = await quotaState();
  const budget = Math.min(q.leftToday, q.leftMonth);
  if (todo.length > budget) {
    const msg = `节日祝福邮件（${f.name}）要发 ${todo.length} 封，今天 / 本月的发信额度只剩约 ${Number.isFinite(budget) ? budget : 0} 封，这次一封都没有发。`;
    await noteRun(f.key, year, msg);
    await quotaAlert(msg).catch(() => undefined);
    await recordException('holiday_mail', `holiday_mail:${f.key}:${year}`, f.key, msg);
    return { holiday: f.key, year, sent: 0, blocked: 'quota' };
  }
  // 占位：唯一键 (holiday_key, year, email)，插进去的才是这一次要发的
  const by = new Map(todo.map((r) => [r.email, r]));
  const mine: { id: number; email: string }[] = [];
  for (let k = 0; k < todo.length; k += 500) {
    const chunk = todo.slice(k, k + 500);
    const { rows } = await pool.query<{ id: number; email: string }>(
      `INSERT INTO holiday_mail_sends (holiday_key, year, email, contact_id)
       SELECT $1, $2, x.e, x.c::uuid FROM unnest($3::text[], $4::text[]) AS x(e, c)
       ON CONFLICT (holiday_key, year, email) DO NOTHING RETURNING id, email`,
      [f.key, year, chunk.map((r) => r.email), chunk.map((r) => r.contactId)]
    );
    mine.push(...rows);
  }
  const t = await textFor(f.key, f.name);
  const titles = await titlesFor(todo.map((r) => r.contactId));
  const parts: MailParts = { subject: t.subject, body: t.body, festName: f.name, image: imageUrl(tpl), address: await address() };
  let sent = 0;
  let failed = 0;
  for (let k = 0; k < mine.length; k += 100) {
    const rows = mine.slice(k, k + 100);
    // 发之前再看一次退订（占位之后才退订的不发）
    const { rows: un } = await pool.query<{ email: string }>(`SELECT email FROM email_unsubscribes WHERE email = ANY($1)`, [rows.map((r) => r.email)]);
    const skip = new Set(un.map((u) => u.email));
    if (skip.size) await pool.query(`UPDATE holiday_mail_sends SET status = 'skipped', error = 'unsubscribed' WHERE id = ANY($1) AND email = ANY($2)`, [rows.map((r) => r.id), Array.from(skip)]);
    const go = rows.filter((r) => !skip.has(r.email));
    if (!go.length) continue;
    const mails = go.map((r) => {
      const who = by.get(r.email);
      const m = renderHolidayMail(parts, { email: r.email, name: who?.name ?? null, title: who ? titles.get(who.contactId) ?? null : null });
      return { to: r.email, subject: m.subject, html: m.html, text: m.text, headers: listUnsubHeaders(r.email), tags: [{ name: 'holiday', value: `${f.key}-${year}` }] };
    });
    const res = await transport.batch(mails);
    if ('error' in res) {
      // 整批没发出去：记下原因，不自动重发（宁可少发，不重复发）；后台能看到失败几封
      await pool.query(`UPDATE holiday_mail_sends SET status = 'failed', error = $2 WHERE id = ANY($1)`, [go.map((r) => r.id), res.error.slice(0, 200)]);
      failed += go.length;
      continue;
    }
    for (let j = 0; j < go.length; j++) {
      await pool.query(`UPDATE holiday_mail_sends SET status = 'sent', resend_id = $2, sent_at = now(), error = NULL WHERE id = $1`, [go[j].id, res.ids[j] ?? null]);
    }
    await pool.query(
      `INSERT INTO contact_touches (contact_id, kind, channel) SELECT contact_id, 'holiday_mail', 'email' FROM holiday_mail_sends WHERE id = ANY($1) AND contact_id IS NOT NULL`,
      [go.map((r) => r.id)]
    ).catch(() => undefined);
    const { countSends } = await import('@/lib/email/resend-client');
    await countSends(go.length, true);
    sent += go.length;
  }
  if (failed) await recordException('holiday_mail', `holiday_mail:${f.key}:${year}`, f.key, `节日祝福邮件（${f.name}）有 ${failed} 封没发出去（不会自动重发）`);
  await noteRun(f.key, year, `发出 ${sent} 封${failed ? `，${failed} 封没发出去` : ''}`);
  return { holiday: f.key, year, sent, failed, already: had.size };
}

// ── 后台 ─────────────────────────────────────────────────────────────
const mask = (e: string) => e.replace(/^(.{2}).*(@.*)$/, '$1***$2');
function mustAdmin(s: Staff) {
  if (!s.roles.includes('admin')) throw new CrmError('forbidden', '只有管理员可以管节日祝福邮件');
}
async function myName(s: Staff): Promise<string | null> {
  const { rows } = await getPool().query<{ name: string | null }>(`SELECT name FROM contacts WHERE id = $1`, [s.contactId]);
  const n = rows[0]?.name?.trim();
  return n && n !== '微信用户' ? n : null;
}
/** 预览 / 发给自己：和正式发信同一套称呼规则（名字 ＋ 名片职务） */
async function me(s: Staff): Promise<{ name: string | null; title: string | null }> {
  const [name, titles] = await Promise.all([myName(s), titlesFor([s.contactId])]);
  return { name, title: titles.get(s.contactId) ?? null };
}

/** 后台页：总开关、额度、收件人数，每个节日（下一次日期、开关、文字、祝福图、上次测试、上次发送的结果和送达 / 退信统计）；key 那个节日带一封预览 */
export async function holidayMailOverview(s: Staff, key?: string | null) {
  mustAdmin(s);
  const pool = getPool();
  const today = laToday();
  const { festivalsAt } = await import('@/lib/org/festivals');
  const fests = await festivalsAt(today, pool);
  const [sw, tx, tests, runs, live, quota, all] = await Promise.all([
    switches(), texts(),
    getSetting<Record<string, { at: string; to: string }>>(pool, K.tests, {}),
    getSetting<Record<string, { year: number; at: string; result: string }>>(pool, K.runs, {}),
    masterOn(), quotaState(), audience({ audience: 'all' })
  ]);
  const { rows: st } = await pool.query<{ holiday_key: string; year: number; total: number; sent: number; failed: number; skipped: number; delivered: number; bounced: number; complained: number }>(
    `SELECT DISTINCT ON (holiday_key) holiday_key, year, count(*)::int AS total,
            count(*) FILTER (WHERE status = 'sent')::int AS sent, count(*) FILTER (WHERE status = 'failed')::int AS failed, count(*) FILTER (WHERE status = 'skipped')::int AS skipped,
            count(delivered_at)::int AS delivered, count(bounced_at)::int AS bounced, count(complained_at)::int AS complained
       FROM holiday_mail_sends GROUP BY holiday_key, year ORDER BY holiday_key, year DESC`
  );
  const stats = new Map(st.map((r) => [r.holiday_key, r]));
  const list = await Promise.all(
    fests.map(async (f) => {
      const tpl = await templateFor(f.key, f.greet_category_key);
      const t = await textFor(f.key, f.name, tx);
      return {
        key: f.key, name: f.name, kind: f.kind, next: f.date, days: f.days, on: isOn(sw, f.key), defaultOn: (DEFAULT_ON as readonly string[]).includes(f.key),
        subject: t.subject, body: t.body, custom: t.custom, image: tpl ? imageUrl(tpl) : null,
        lastTest: tests?.[f.key] ?? null, lastRun: runs?.[f.key] ?? null, stats: stats.get(f.key) ?? null
      };
    })
  );
  // 「这一次」：没指定就是下一个开着的节日（今天的也算）
  const upcoming = [...list].filter((x) => x.next && (x.days ?? 0) >= 0).sort((a, b) => (a.days ?? 0) - (b.days ?? 0));
  const pick = (key && list.find((x) => x.key === key)) || upcoming.find((x) => x.on) || upcoming[0] || null;
  let preview: { key: string; subject: string; html: string } | null = null;
  if (pick?.image) {
    const m = renderHolidayMail({ subject: pick.subject, body: pick.body, festName: pick.name, image: pick.image, address: await address() }, { email: s.email, ...(await me(s)) }, { preview: true });
    preview = { key: pick.key, subject: m.subject, html: m.html };
  }
  // 每位收件人的最终称呼（指令 196-5：东哥出发前扫一眼；和正式发信同一个函数；不显示邮箱）
  const titles = await titlesFor(all.map((r) => r.contactId));
  const salutes = all
    .map((r) => {
      const title = titles.get(r.contactId) ?? null;
      const core = salutationCore(r.name, title);
      const kind = core === '朋友' ? '没有名字' : core === (r.name ?? '').replace(/\s+/g, ' ').trim() ? '用全名' : core.endsWith('总') ? '姓＋总' : '姓＋职务';
      return { name: r.name ?? '（没有名字）', title, line: salutationLine(r.name, title), kind };
    })
    .sort((a, b) => a.kind.localeCompare(b.kind, 'zh') || a.name.localeCompare(b.name, 'zh'));
  return { today, live, quota, recipients: all.length, salutes, selected: pick?.key ?? null, festivals: list, preview, me: mask(s.email), sendHour: SEND_HOUR };
}

/** 后台动作：总开关 / 某个节日开关 / 改文字（都空 = 恢复默认）/ 先发给我自己看一封 */
export async function holidayMailAction(s: Staff, b: Record<string, unknown>) {
  mustAdmin(s);
  const pool = getPool();
  const action = String(b.action ?? '');
  const key = typeof b.key === 'string' ? b.key.trim().slice(0, 40) : '';
  if (action === 'live') {
    const on = b.on === true;
    const before = await masterOn();
    await setSetting(pool, K.live, on, s.name);
    await audit(pool, s, 'holiday_mail_live', 'setting', K.live, { before, after: on });
    return { message: on ? '总开关已打开：开着的节日当天洛杉矶时间 9 点会自动发' : '总开关已关闭：一封都不会发（「先发给我自己看一封」照样能用）' };
  }
  const { rows } = await pool.query<{ key: string; name: string; greet_category_key: string | null }>(`SELECT key, name, greet_category_key FROM festivals WHERE key = $1`, [key]);
  const f = rows[0];
  if (!f) throw new CrmError('not_found', '找不到这个节日');
  if (action === 'switch') {
    const on = b.on === true;
    await patchSetting(K.on, key, on, s.name);
    await audit(pool, s, 'holiday_mail_switch', 'festival', key, { after: on });
    return { message: `「${f.name}」${on ? '已打开' : '已关闭'}` };
  }
  if (action === 'text') {
    const subject = typeof b.subject === 'string' ? b.subject.trim() : '';
    const body = typeof b.body === 'string' ? b.body.replace(/\r\n/g, '\n').trim() : '';
    if (!subject && !body) {
      await patchSetting(K.text, key, undefined, s.name);
      await audit(pool, s, 'holiday_mail_text', 'festival', key, { after: 'default' });
      return { message: `「${f.name}」的文字已恢复默认` };
    }
    if (!subject || !body) throw new CrmError('bad_request', '标题和正文都要写（都清空 = 恢复默认）');
    if (Array.from(subject).length > SUBJECT_MAX) throw new CrmError('bad_request', `标题最多 ${SUBJECT_MAX} 个字`);
    if (Array.from(body).length > BODY_MAX) throw new CrmError('bad_request', `正文最多 ${BODY_MAX} 个字（两三句祝福就够了）`);
    const bad = promoWord(subject) ?? promoWord(body);
    if (bad) throw new CrmError('bad_request', `祝福邮件里不放报名、价格、付款和链接：请去掉「${bad}」`);
    if (/\{(公司|上次参加的活动)\}/.test(subject + body) || subject.includes('{姓名}')) throw new CrmError('bad_request', '只有正文能用 {姓名}（第一行称呼会自动换成「尊敬的王总：您好！」这种），标题不能用变量');
    await patchSetting(K.text, key, { subject, body }, s.name);
    await audit(pool, s, 'holiday_mail_text', 'festival', key, { after: { subject, body } });
    return { message: `「${f.name}」的文字已保存，建议再「先发给我自己看一封」` };
  }
  if (action === 'test') return sendHolidayTest(s, f);
  throw new CrmError('bad_request', '请选择操作');
}

/** 先发给我自己看一封：只发给当前登录的管理员自己的邮箱，不占这个节日的名额，不看总开关 */
async function sendHolidayTest(s: Staff, f: { key: string; name: string; greet_category_key: string | null }) {
  const to = s.email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) throw new CrmError('bad_request', '您的账号没有邮箱');
  const tpl = await templateFor(f.key, f.greet_category_key);
  if (!tpl) throw new CrmError('bad_request', `「${f.name}」还没有上架的祝福图，请先在「海报模板」上架一张`);
  const t = await textFor(f.key, f.name);
  const m = renderHolidayMail({ subject: t.subject, body: t.body, festName: f.name, image: imageUrl(tpl), address: await address() }, { email: to, ...(await me(s)) }, { test: true });
  const res = await transport.one({ to, subject: m.subject, html: m.html, text: m.text, headers: listUnsubHeaders(to) });
  if (res.error) throw new CrmError('send_failed', `测试邮件没发出去：${res.error}`);
  await patchSetting(K.tests, f.key, { at: new Date().toISOString(), to: mask(to) }, s.name);
  return { message: `已发到您的邮箱 ${mask(to)}，请查收（看不到请看垃圾邮件）` };
}
