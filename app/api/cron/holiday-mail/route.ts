/**
 * 节日祝福邮件定时任务（指令 171）：vercel.json 里 UTC 16:00（?slot=16）和 17:00（?slot=17）各跑一次——
 * 洛杉矶夏令时 16:00 UTC = 9 点、冬令时 17:00 UTC = 9 点；只有洛杉矶本地正好 9 点的那一次干活，另一次直接返回。
 * 鉴权同找工人 / 抠像定时任务（Bearer CRON_SECRET 或 REMINDER_CRON_SECRET，lib/jobs/cronAuth.ts）。
 * 总开关（crm_settings.holiday_mail_live）没打开一封都不发；规则见 lib/crm/holidayMail.ts。
 */
import { NextResponse } from 'next/server';
import { jobsCronAuthorized } from '@/lib/jobs/cronAuth';
import { runHolidayMail } from '@/lib/crm/holidayMail';
import { recordException } from '@/lib/crm/followups';
import { laToday } from '@/lib/laDate';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

async function run(req: Request) {
  if (!jobsCronAuthorized(req)) return NextResponse.json({ ok: false }, { status: 401 });
  try {
    return NextResponse.json({ ok: true, ...(await runHolidayMail(new Date())) });
  } catch (e) {
    await recordException('holiday_mail', `holiday_mail_cron:${laToday()}`, null, e instanceof Error ? e.message : 'error');
    return NextResponse.json({ ok: false, error: 'error' }, { status: 500 });
  }
}
export const GET = run;
export const POST = run;
