/**
 * 指令 165 第 3 条：每天检查节日表——未来 14 天内（含今天）的节日，如果对应的祝福分类里没有上架的图，给东哥发一封提醒。
 * ------------------------------------------------------------------
 * - 「有图」= festivals.greet_category_key 指到的分类是上架的祝福分类（active、purpose='greeting'），里面至少 1 张 status='active' 的祝福模板。
 *   节日表里这个节日没挂祝福分类（greet_category_key 为空），也算没图。
 * - 只读数据库，不改任何数据。发信走现有总闸 gateSend（正式站看 notify_live；测试站只发测试身份），收件人 = digestEmail()（东哥的汇总邮箱）。
 * - 同一个节日同一年只发一次：dedupeKey = greeting_gap:<节日 key>:<节日日期>（notify_log 里已有 sent / held 就不再发）。
 *   一天里有好几个节日缺图，合成一封；key 用其中每个节日各自的——任何一个是新的就发，信里列全部缺图的。
 */
import { getPool } from '@/lib/db/client';
import type { Db } from '@/lib/crm/profile';
import { digestEmail } from '@/lib/agent/config';
import { gateSend } from '@/lib/crm/notifyGate';
import { festivalsAt, laToday } from './festivals';

export const GAP_DAYS = 14;

export type GreetingGap = { key: string; name: string; date: string; days: number; greetCategory: string | null };

/** 未来 GAP_DAYS 天内（含今天）、祝福分类里没有上架图的节日，按日期从近到远 */
export async function greetingGaps(today: string = laToday(), db: Db = getPool()): Promise<GreetingGap[]> {
  const fests = (await festivalsAt(today, db)).filter((f) => f.date != null && f.days != null && f.days >= 0 && f.days <= GAP_DAYS);
  if (!fests.length) return [];
  const { rows } = await db.query<{ key: string; n: number }>(
    `SELECT c.key, count(t.id)::int AS n FROM poster_categories c
       LEFT JOIN poster_templates t ON t.category_key = c.key AND t.status = 'active' AND t.purpose = 'greeting'
      WHERE c.active AND c.purpose = 'greeting' GROUP BY c.key`
  );
  const have = new Map(rows.map((r) => [r.key, r.n]));
  return fests
    .filter((f) => !f.greet_category_key || !(have.get(f.greet_category_key) ?? 0))
    .map((f) => ({ key: f.key, name: f.name, date: f.date!, days: f.days!, greetCategory: f.greet_category_key }))
    .sort((a, b) => a.days - b.days || a.key.localeCompare(b.key));
}

const when = (d: number) => (d === 0 ? '今天' : d === 1 ? '明天' : `${d} 天后`);

export function gapMail(gaps: GreetingGap[], base: string) {
  const first = gaps[0];
  const subject = `【SAREC 节日祝福】${first.name}（${when(first.days)}）还没有祝福图${gaps.length > 1 ? `，另有 ${gaps.length - 1} 个节日也缺` : ''}`;
  const lines = gaps.map((g) => `· ${g.name}：${g.date}（${when(g.days)}）——${g.greetCategory ? '祝福分类里还没有上架的图' : '节日表里还没挂祝福分类'}`);
  const text =
    `东哥好，\n\n小程序「节日祝福」里，下面这些节日快到了，但还没有可用的祝福图，会员打开会看不到：\n\n${lines.join('\n')}\n\n` +
    `请让开发窗口把做好的祝福图上架（后台：${base}/zh/staff/poster-templates）。\n\n（本邮件由系统每天自动检查节日表发出，同一个节日只提醒一次，未调用 AI。）`;
  return { subject, text };
}

/** 每天定时任务调用：有缺图就发一封（同一节日同一年只一次） */
export async function runGreetingGapCheck(now = new Date(), base = 'https://sinoamericanrec.org') {
  const gaps = await greetingGaps(laToday(now));
  if (!gaps.length) return { gaps: 0, status: 'none' as const };
  const to = digestEmail();
  if (!to) return { gaps: gaps.length, status: 'no_recipient' as const };
  const pool = getPool();
  const keys = gaps.map((g) => `greeting_gap:${g.key}:${g.date}`);
  const { rows } = await pool.query<{ k: string }>(
    `SELECT DISTINCT dedupe_key AS k FROM notify_log WHERE dedupe_key = ANY($1::text[]) AND status IN ('sent', 'held')`,
    [keys]
  );
  const done = new Set(rows.map((r) => r.k));
  const fresh = keys.filter((k) => !done.has(k));
  if (!fresh.length) return { gaps: gaps.length, status: 'already' as const };
  const { subject, text } = gapMail(gaps, base);
  const { getResend, getFromAddress, isEmailConfigured } = await import('@/lib/email/resend-client');
  // 每个新节日各记一行，下次就知道它提醒过了；信只真发一次（第一行），其余行只记录
  let status: string = 'none';
  for (let i = 0; i < fresh.length; i++) {
    const key = fresh[i];
    const r = await gateSend({ channel: 'email', to, kind: '节日祝福缺图提醒', subject, text, ref: key.split(':')[1], dedupeKey: key }, async () => {
      if (i > 0) return; // 同一封信已经发过，这一行只是记下这个节日也提醒过了
      if (!isEmailConfigured()) throw new Error('邮件服务未配置');
      const res = await getResend().emails.send({ from: getFromAddress(), to, subject, text });
      if (res.error) throw new Error(res.error.message);
    });
    if (i === 0) status = r.status;
  }
  return { gaps: gaps.length, fresh: fresh.length, status };
}
