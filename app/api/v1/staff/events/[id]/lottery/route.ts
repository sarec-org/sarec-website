/**
 * 现场抽奖（指令 113-A / 117，只做网页后台版）：
 * GET  ?names=1        → 这场抽奖状态（已签到 / 可抽人数、各轮结果、已领 x/y）；names=1 时带最近一轮的候选名字（投屏滚动用，只有名字）
 * POST { action: 'draw', prize, count, excludePrior?, organizer?, prizeImageUrl? }  抽一轮（服务器端随机，存档）
 *      { action: 'claim' | 'unclaim', winnerId }                                    前台「已领」记一笔 / 点错了撤回
 *      { action: 'image_state' | 'image_pass', url }                                奖品图检测状态 / 工作人员看过放行上投屏
 * 只有工作人员（运营、现场签到）能用；小程序来的请求一律拒绝（小程序里不放任何抽奖内容）。不发订阅消息、短信、邮件。
 */
import { CrmError } from '@/lib/crm/events';
import { body, handler, isMiniProgramRequest, ok, requireStaffAny } from '@/lib/crm/http';
import { drawRound, lotteryState, markClaimed, passPrizeImage, prizeImageState } from '@/lib/crm/lottery';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

async function staffOnWeb(req: Request) {
  if (await isMiniProgramRequest(req)) throw new CrmError('forbidden', '现场抽奖只在电脑网页后台用');
  return requireStaffAny(req, ['ops', 'checkin']);
}

export const GET = handler(async (req: Request, { params }: { params: { id: string } }) => {
  await staffOnWeb(req);
  return ok(await lotteryState(params.id, { withNames: new URL(req.url).searchParams.get('names') === '1' }));
});

export const POST = handler(async (req: Request, { params }: { params: { id: string } }) => {
  const s = await staffOnWeb(req);
  const b = await body<Record<string, unknown>>(req);
  const act = String(b.action ?? '');
  if (act === 'draw') return ok(await drawRound(s, params.id, b));
  if (act === 'claim' || act === 'unclaim') return ok(await markClaimed(s, params.id, String(b.winnerId ?? ''), act === 'unclaim'));
  if (act === 'image_state') return ok(await prizeImageState(params.id, String(b.url ?? '')));
  if (act === 'image_pass') return ok(await passPrizeImage(s, params.id, String(b.url ?? '')));
  throw new CrmError('bad_request', '操作不对，请刷新后再试');
});
