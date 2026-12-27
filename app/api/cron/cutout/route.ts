/**
 * 节日祝福抠像（指令 168）：给 GitHub Actions（.github/workflows/greeting-cutout.yml）用。鉴权同找工人定时任务（Bearer REMINDER_CRON_SECRET，见 lib/jobs/cronAuth.ts），不新增密钥。
 * GET  ?task=count                    —— 排队等抠的有几张（{pending}）
 * GET  ?task=next                     —— 取一张：{item: {id, image(base64 JPEG)} | null}；原照片地址不给出去
 * POST ?task=result&id=…&ok=1&fx=&fy=&fw=&fh=   body = 抠好的透明底 PNG（脸的位置按交来的图算）→ {result: ok|failed|not_pending}
 * POST ?task=result&id=…&ok=0&reason=…          —— 不合格（没有脸 / 不止一张脸 / 抠出来太少）：按没照片处理
 * 流程和清理规则见 lib/crm/portrait.ts。
 */
import { NextResponse } from 'next/server';
import { jobsCronAuthorized } from '@/lib/jobs/cronAuth';
import { acceptCutout, nextPending, pendingCount, rejectCutout } from '@/lib/crm/portrait';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const deny = () => NextResponse.json({ ok: false }, { status: 401 });
const bad = () => NextResponse.json({ ok: false }, { status: 400 });

export async function GET(req: Request) {
  if (!jobsCronAuthorized(req)) return deny();
  const task = new URL(req.url).searchParams.get('task');
  if (task === 'count') return NextResponse.json({ ok: true, pending: await pendingCount() });
  if (task === 'next') return NextResponse.json({ ok: true, item: await nextPending() }, { headers: { 'Cache-Control': 'no-store' } });
  return bad();
}

export async function POST(req: Request) {
  if (!jobsCronAuthorized(req)) return deny();
  const q = new URL(req.url).searchParams;
  const id = q.get('id') ?? '';
  if (q.get('task') !== 'result' || !UUID.test(id)) return bad();
  if (q.get('ok') !== '1') {
    await rejectCutout(id, (q.get('reason') ?? 'rejected').slice(0, 40));
    return NextResponse.json({ ok: true, result: 'failed' });
  }
  const face = { x: Number(q.get('fx')), y: Number(q.get('fy')), w: Number(q.get('fw')), h: Number(q.get('fh')) };
  if (![face.x, face.y, face.w, face.h].every((v) => Number.isFinite(v) && v >= 0) || face.w < 20) return bad();
  const png = Buffer.from(await req.arrayBuffer());
  if (png.length < 100 || png.length > 4 * 1024 * 1024 || png.readUInt32BE(0) !== 0x89504e47) return bad();
  return NextResponse.json({ ok: true, result: await acceptCutout(id, png, face) });
}
