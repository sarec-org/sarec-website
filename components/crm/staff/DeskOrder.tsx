'use client';
/**
 * 后台「设置 › 首页功能格顺序」（1.7.5 指令 144 补充，东哥 12/5；管理员）。
 * 一张表：每格现在第几位（第几排第几格）、本月点击、上月点击、锁定；锁到第几位 / 解锁；立即按上月重排；恢复默认顺序（要确认）。
 * 接口 /api/v1/staff/desk-order（lib/crm/deskOrder.ts）。
 */
import { useCallback, useEffect, useState } from 'react';
import styles from '@/components/crm/crm.module.css';
import { Msg } from '@/components/crm/staff/StaffGate';
import { api } from '@/components/crm/client';

type Row = { key: string; label: string; position: number; fixed: boolean; locked: number | null; thisMonth: number; lastMonth: number };
type D = { month: string; lastMonth: string; source: string | null; computedAt: string | null; computedBy: string | null; rows: Row[] };
type M = { ok: boolean; text: string } | null;

const SOURCE: Record<string, string> = {
  auto: '月初按上月点击数自动排的',
  manual: '后台点了「立即按上月重排」',
  lock: '后台锁定后调过位置',
  default: '后台点了「恢复默认顺序」，现在是默认顺序'
};
const place = (p: number) => `第 ${Math.ceil(p / 4)} 排第 ${((p - 1) % 4) + 1} 格`;
const when = (s: string | null) => (s ? new Date(s).toLocaleString('zh-CN', { timeZone: 'America/Los_Angeles', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');

export function DeskOrder() {
  const [d, setD] = useState<D | null>(null);
  const [msg, setMsg] = useState<M>(null);
  const [busy, setBusy] = useState(false);
  const [pos, setPos] = useState<Record<string, string>>({});
  const load = useCallback(async () => {
    const r = await api<D>('/api/v1/staff/desk-order');
    if (r.ok) setD(r.data);
    else setMsg({ ok: false, text: r.message });
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  const act = async (b: Record<string, unknown>, done: string) => {
    setBusy(true);
    setMsg(null);
    const r = await api<D>('/api/v1/staff/desk-order', { body: b });
    setBusy(false);
    if (!r.ok) return setMsg({ ok: false, text: r.message });
    setD(r.data);
    setPos({});
    setMsg({ ok: true, text: `${done}。小程序最晚 1 小时内换成新顺序。` });
  };

  if (!d) return <><Msg m={msg} /><p className={styles.small}>正在读取…</p></>;
  const n = d.rows.length;
  return (
    <div>
      <p className={styles.small} style={{ marginTop: 0 }}>
        本月（{d.month}）顺序：{d.source ? SOURCE[d.source] ?? d.source : '还没算'}{d.computedAt ? `（${when(d.computedAt)}）` : ''}。
        前两排 8 格固定不动；第 3 排起每月 1 号按上个月（{d.lastMonth}）点击数从多到少重排，当月不变；锁定的格子重排时不动。点击数只计次数，不记是谁点的。
      </p>
      <Msg m={msg} />
      <div className={styles.btnRow} style={{ margin: '0.5rem 0 0.75rem' }}>
        <button
          className={styles.btn}
          disabled={busy}
          onClick={() => window.confirm(`按上个月（${d.lastMonth}）的点击数，现在就重排第 3 排以后的格子？锁定的不动。`) && act({ action: 'rerank' }, '已按上月点击数重排')}
        >
          立即按上月重排
        </button>
        <button
          className={`${styles.btn} ${styles.btnDanger}`}
          disabled={busy}
          onClick={() => window.confirm('恢复默认顺序？会清掉现在的排序结果和所有锁定（点击数保留）。下个月 1 号起照常按点击数排。') && act({ action: 'reset' }, '已恢复默认顺序，锁定都清掉了')}
        >
          恢复默认顺序
        </button>
      </div>
      {/* 一格两行（不用横向滚动的表格，电脑和手机一个样）：上行「位置 · 名字 · 本月 / 上月点击」，下行「锁定」 */}
      <div role="list" aria-label="首页功能格顺序">
        {d.rows.map((r) => (
          <div
            role="listitem"
            key={r.key}
            style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '4px 8px', padding: '0.45rem 0', borderBottom: '1px solid var(--line-2)', borderTop: r.position % 4 === 1 && r.position > 1 ? '2px solid var(--line-3)' : undefined }}
          >
            <span style={{ flex: '1 1 100%', display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', gap: '2px 10px' }}>
              <strong style={{ minWidth: '1.6rem' }}>{r.position}</strong>
              <strong>{r.label}</strong>
              <span className={styles.small}>{place(r.position)}</span>
              <span className={styles.small} style={{ marginLeft: 'auto', whiteSpace: 'nowrap' }}>本月 <b style={{ color: 'var(--ivory)' }}>{r.thisMonth}</b> 次 · 上月 <b style={{ color: 'var(--ivory)' }}>{r.lastMonth}</b> 次</span>
            </span>
            <span style={{ flex: '1 1 100%', paddingLeft: '2.2rem', display: 'flex', gap: 6, alignItems: 'center', whiteSpace: 'nowrap' }}>
              {r.fixed ? (
                <span className={styles.small}>固定（前两排）</span>
              ) : r.locked ? (
                <>
                  <span style={{ color: 'var(--gold-bright)' }}>锁在第 {r.locked} 位</span>
                  <button className={`${styles.btn} ${styles.btnQuiet}`} style={{ padding: '0.3rem 0.8rem' }} disabled={busy} onClick={() => act({ action: 'unlock', key: r.key }, `「${r.label}」已解锁，先留在第 ${r.position} 位`)}>解锁</button>
                </>
              ) : (
                <>
                  <span className={styles.small}>锁到第</span>
                  <input
                    className={styles.input}
                    style={{ width: 52, minWidth: 0, padding: '0.3rem 0.4rem', textAlign: 'center' }}
                    inputMode="numeric"
                    value={pos[r.key] ?? String(r.position)}
                    onChange={(e) => setPos({ ...pos, [r.key]: e.target.value.replace(/\D/g, '') })}
                    aria-label={`「${r.label}」锁到第几位（9–${n}）`}
                  />
                  <span className={styles.small}>位</span>
                  <button className={`${styles.btn} ${styles.btnQuiet}`} style={{ padding: '0.3rem 0.8rem' }} disabled={busy} onClick={() => act({ action: 'lock', key: r.key, pos: Number(pos[r.key] ?? r.position) }, `「${r.label}」已锁在第 ${pos[r.key] ?? r.position} 位`)}>锁定</button>
                </>
              )}
            </span>
          </div>
        ))}
      </div>
      <p className={styles.small}>位置从 1 数，一排 4 格；可以锁在第 9–{n} 位。小程序上没摆出来的格子（例如没开的俱乐部、补位的商会邀请卡）不占位置，后面的格子会往前挪。</p>
    </div>
  );
}
