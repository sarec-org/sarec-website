'use client';
/**
 * 1.7.2 指令 107「新活动通知」
 * - NewEventPreview：发活动表单里「这场会通知 N 人」（按表单里选的地区 / 首页显示范围实时算）
 * - NewEventSent：活动页「已通知 N 人」＋发给了谁
 */
import { useEffect, useState } from 'react';
import styles from '@/components/crm/crm.module.css';
import { api, fmtDateTime } from '@/components/crm/client';

type Preview = { configured: boolean; count: number; testSite: boolean; testCount?: number };
type State = { configured: boolean; audience: number; sent: number; logged: number; failed: number; blocked: number; startedBy: string | null; startedAt: string; finishedAt: string | null };
type Recipient = { name: string | null; member_no: number; status: string; created_at: string };

const ST: Record<string, string> = { sent: '已发出', logged: '测试站只记录', failed: '没发出去（次数已退回）', skipped: '没发（对方次数用完）' };

/** 发布前：这场会通知 N 人 */
export function NewEventPreview({ region, scope, regions, mode }: { region: string; scope: string; regions: string[]; mode: 'new' | 'publish' }) {
  const [p, setP] = useState<Preview | null>(null);
  const key = `${region}|${scope}|${regions.join(',')}`;
  useEffect(() => {
    let off = false;
    const q = new URLSearchParams({ region, scope, regions: scope === 'regions' ? regions.join(',') : '' });
    api<Preview>(`/api/v1/staff/new-event-notify?${q}`).then((r) => { if (!off) setP(r.ok ? r.data : null); });
    return () => { off = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  if (!p) return null;
  if (!p.configured) return <p className={styles.small}>新活动通知：后台「设置 › 订阅消息模板：新活动通知」还没填，这场发布后不会发通知。</p>;
  const when = mode === 'new' ? '创建后' : '保存后';
  return (
    <p className={styles.notice} style={{ margin: '0.5rem 0' }}>
      新活动通知：这场{when}会通知 <b>{p.count}</b> 人（订阅了「有新活动通知我」、还有次数、地区对得上的人，每人一条）。
      {p.testSite ? `测试站不真发：其中测试身份 ${p.testCount ?? 0} 人只记录、扣次数，别人不发。` : ''}
    </p>
  );
}

/** 发布后：已通知 N 人 */
export function NewEventSent({ eventId, listed, refreshKey }: { eventId: string; listed: boolean; refreshKey?: string }) {
  const [d, setD] = useState<{ state: State | null; recipients: Recipient[] } | null>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    api<{ state: State | null; recipients: Recipient[] }>(`/api/v1/staff/new-event-notify?eventId=${eventId}`).then((r) => setD(r.ok ? r.data : null));
  }, [eventId, refreshKey]);
  if (!d) return null;
  const s = d.state;
  if (!s) {
    return <p className={styles.small}>新活动通知：{listed ? '这场在新活动通知上线前就公开了，不再发。' : '还没发（这场不公开；点「设为公开」时会按地区通知订阅的人）。'}</p>;
  }
  if (!s.configured) return <p className={styles.small}>新活动通知：发布时后台还没填模板，这场没发（以后填了模板也不补发这一场）。</p>;
  const n = s.sent + s.logged;
  return (
    <div className={styles.small} style={{ margin: '0.5rem 0' }}>
      新活动通知：<b>已通知 {n} 人</b>
      {s.logged ? '（测试站只记录，没真发）' : ''}
      {s.failed ? `，${s.failed} 人没发出去` : ''}
      {s.blocked ? `，测试站另有 ${s.blocked} 人不是测试身份、没发` : ''}
      {s.finishedAt ? ` · ${fmtDateTime(s.finishedAt)}${s.startedBy ? ' · ' + s.startedBy + ' 发布' : ''}` : ' · 正在发…'}
      。改活动不会再发。
      {d.recipients.length > 0 && (
        <>
          {' '}<button type="button" className={`${styles.btn} ${styles.btnQuiet} ${styles.btnSmall}`} onClick={() => setOpen(!open)}>{open ? '收起' : '看发给了谁'}</button>
          {open && (
            <ul style={{ margin: '0.5rem 0 0', paddingLeft: '1.2rem' }}>
              {d.recipients.map((r, i) => <li key={i}>{r.name ?? `No.${r.member_no}`} · {ST[r.status] ?? r.status}</li>)}
            </ul>
          )}
        </>
      )}
    </div>
  );
}
