/** POST { kind: 'file' | 'copy' } 导出接龙名单（复用主办方导出：只限负责人；每次记一笔；文件地址 10 分钟有效、只能下一次，走 /api/v1/org/export/<token>） */
import { body, handler, ok, requireContact, siteUrl } from '@/lib/crm/http';
import { startExport } from '@/lib/org/jielong';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const POST = handler(async (req: Request, { params }: { params: { code: string } }) => {
  const b = await body<{ kind?: string }>(req);
  return ok(await startExport(params.code, await requireContact(req), b.kind === 'copy' ? 'copy' : 'file', siteUrl(req)));
});
