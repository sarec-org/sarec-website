/**
 * 指令 112：订阅模板 ID 不让东哥复制——后台设置里可以只写模板标题（"title:线下活动更新提醒"），
 * 服务器用小程序凭证调微信「获取个人模板列表」（wxaapi/newtmpl/gettemplate），按标题找到完整模板 ID。
 * 结果缓存 1 小时；没配微信 / 调用失败 / 找不到 = null（小程序不显示、服务器不发，不报错）。
 * 不打日志里的密钥。
 */
import { withWxToken, wxConfigured } from '@/lib/crm/wechat';

export type MyTemplate = { priTmplId: string; title: string; content: string };
let cache: { at: number; list: MyTemplate[] } | null = null;

export async function myTemplates(): Promise<MyTemplate[]> {
  if (cache && cache.at > Date.now() - 3600_000) return cache.list;
  if (!wxConfigured()) return [];
  const j = await withWxToken(async (token) => {
    const r = await fetch(`https://api.weixin.qq.com/wxaapi/newtmpl/gettemplate?access_token=${token}`, { cache: 'no-store' });
    return (await r.json()) as { errcode?: number; data?: MyTemplate[] };
  }, (r) => r.errcode);
  if (j.errcode) throw new Error(`gettemplate errcode ${j.errcode}`);
  cache = { at: Date.now(), list: j.data ?? [] };
  return cache.list;
}

/** 设置值是 "title:xxx" 或 {title:"xxx"} 时返回标题，否则 null */
export function titleRef(v: unknown): string | null {
  if (typeof v === 'string' && /^title:/.test(v.trim())) return v.trim().slice(6).trim() || null;
  if (v && typeof v === 'object' && typeof (v as { title?: unknown }).title === 'string') return ((v as { title: string }).title).trim() || null;
  return null;
}

/** 按标题找模板 ID；同标题多个时取列表里第一个 */
export async function resolveTemplateTitle(title: string): Promise<string | null> {
  try {
    const t = (await myTemplates()).find((x) => (x.title || '').trim() === title);
    return t ? t.priTmplId : null;
  } catch {
    return null;
  }
}

/** 测试用 */
export function _resetTemplateCache() { cache = null; }
