/**
 * 1.7.3 指令 113 B：会员企业名录待放行 → 「等你处理」（和主办方活动等放行同一个样子：放行 / 不放行 / 打开）。
 * 放行 = 上架，同时放行还在检测的 logo；不放行 = 下架并告诉本人原因（要写别的原因点「打开」去后台名录页）。
 */
import { pendingDirectory, REJECT_REASON } from '@/lib/crm/directory';
import { PRIORITY, type TodayProvider } from '../types';

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n) + '…' : s);

const directoryProvider: TodayProvider = {
  kind: 'directory_review',
  roles: ['ops'],
  async list() {
    const rows = await pendingDirectory(30);
    return rows.map((d) => {
      const href = `/zh/staff/directory#d-${d.id}`;
      return {
        id: `directory:${d.id}`,
        kind: 'directory_review' as const,
        priority: PRIORITY.review - 1,
        title: `会员「${clip(d.name, 12)}」${d.first_listed_at ? '改了' : '登记了'}会员企业「${clip(d.company, 24)}」（${d.categoryLabel}）等放行`,
        suggestion: `${d.sec_status === 'review' ? '微信内容检测建议人工看一眼。' : ''}看过公司名、一句话、logo 没问题点「放行」（小程序「会员企业」里公开）；不合适点「不放行」。`,
        detail: d.tagline ? clip(d.tagline, 200) : undefined,
        actions: [
          { type: 'post' as const, label: '放行', endpoint: '/api/v1/staff/directory', body: { op: 'approve', id: d.id }, primary: true, done: '已放行，会员企业里能看到了' },
          { type: 'post' as const, label: '不放行', endpoint: '/api/v1/staff/directory', body: { op: 'reject', id: d.id, reason: REJECT_REASON }, confirm: `不放行这条登记？本人会看到原因：${REJECT_REASON}。（要写别的原因点「打开」）`, done: '已标为不放行', danger: true },
          { type: 'link' as const, label: '打开', href }
        ],
        href,
        tags: ['等放行', '会员'],
        at: new Date(d.submitted_at).toISOString()
      };
    });
  }
};

export const DIRECTORY_PROVIDERS: TodayProvider[] = [directoryProvider];
