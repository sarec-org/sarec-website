/**
 * 活动「成品海报」（指令 136）——后台活动页第一屏「周五会嘉宾海报」旁边那一块。
 * GET  → { ready, poster: { url, shareUrl, ai, at, state } | null }
 * POST multipart（file, ai=1/0）→ 上传 / 替换（只收竖版；太大自动压缩，不裁切、不改比例；过微信图片检测）
 * POST JSON { action: 'ai', ai } 改「本图含 AI 生成内容」勾选；{ action: 'remove' } 删掉（回到原来的逻辑）
 */
import { CrmError } from '@/lib/crm/events';
import { handler, ok, requireStaff } from '@/lib/crm/http';
import { finishedState, removeFinished, setFinishedAi, uploadFinished } from '@/lib/crm/finishedPoster';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const GET = handler(async (req: Request, { params }: { params: { id: string } }) => {
  await requireStaff(req, 'ops');
  return ok(await finishedState(params.id));
});

export const POST = handler(async (req: Request, { params }: { params: { id: string } }) => {
  const s = await requireStaff(req, 'ops');
  if ((req.headers.get('content-type') ?? '').includes('multipart/form-data')) {
    const form = await req.formData().catch(() => null);
    const f = form?.get('file');
    if (!f || typeof f === 'string') throw new CrmError('bad_request', '请选一张成品海报图片');
    if (f.size > 20 * 1024 * 1024) throw new CrmError('bad_request', '图片太大了（最多 20MB）');
    if (f.type && !f.type.startsWith('image/')) throw new CrmError('bad_request', '这不是图片，请选 JPG / PNG');
    return ok(await uploadFinished(s, params.id, Buffer.from(await f.arrayBuffer()), String(form?.get('ai') ?? '') === '1'));
  }
  const b = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  if (b.action === 'ai') return ok(await setFinishedAi(s, params.id, b.ai === true));
  if (b.action === 'remove') return ok(await removeFinished(s, params.id));
  throw new CrmError('bad_request', '请选择操作');
});
