/**
 * 指令 116：「登记接活」小程序码——只认固定几个 key，每个对应一条写死的登记页 path（不接受任意 path）。
 * 参数按 jobs meta 里真实的分组 key / 身份 key（jobs_trade_groups：clean 家政保洁、repair 维修与装修、design 设计与专业服务；
 * 身份 worker 工人）。pages/jobs/register 的 onLoad 认 role / trade / group（1.7.2 起就有），所以线上版本扫了就能用。
 * 只带分组 / 身份，不带工种：分组里第一个开放工种由小程序按当时的 meta 选（jobs.groupFirstTrade），后台调了工种也不用重出码。
 */
export const JOBS_REGISTER_PAGE = 'pages/jobs/register';

export type JobsRegisterCode = { key: string; label: string; line: string; query: Record<string, string> };

export const JOBS_REGISTER_CODES: readonly JobsRegisterCode[] = [
  { key: 'clean', label: '家政保洁', line: '家政保洁师傅 · 来商会登记接活', query: { group: 'clean' } },
  { key: 'repair', label: '装修', line: '装修师傅 · 来商会登记接活', query: { group: 'repair' } },
  { key: 'design', label: '设计', line: '设计与专业服务 · 来商会登记接活', query: { group: 'design' } },
  { key: 'worker', label: '工人通用', line: '跟施工队干活的工人 · 来商会登记接活', query: { role: 'worker' } }
];

/** 链接里的 key：英文 key（clean / repair / design / worker）或中文名（家政保洁 / 装修 / 设计 / 工人通用），可带 .png；别的一律不认 */
export function findJobsRegisterCode(raw: string): JobsRegisterCode | null {
  let k = String(raw ?? '');
  try { k = decodeURIComponent(k); } catch { return null; }
  k = k.replace(/\.png$/i, '');
  return JOBS_REGISTER_CODES.find((c) => c.key === k || c.label === k) ?? null;
}

/** 这个码打开的完整 path，例如 pages/jobs/register?group=clean */
export function jobsRegisterPath(c: JobsRegisterCode): string {
  const q = Object.entries(c.query).map(([n, v]) => `${n}=${encodeURIComponent(v)}`).join('&');
  return `${JOBS_REGISTER_PAGE}?${q}`;
}
