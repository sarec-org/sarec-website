'use client';
/**
 * 1.7.3 会员企业名录（运营）：会员本人在小程序「我的」里登记，这里放行 / 不放行、置顶、排序、下架（指令 113 B）。
 * 待审的也在「今天 › 等你处理」里一键放行（同一个接口）。这页不出现任何价格、收费。
 */
import { useCallback, useEffect, useState } from 'react';
import styles from '@/components/crm/crm.module.css';
import { StaffGate } from '@/components/crm/staff/StaffGate';
import { api } from '@/components/crm/client';
import { Lightbox, Toast } from '@/components/crm/staff/ugcShared';

type Item = {
  id: string; company: string; tagline: string | null; categoryLabel: string; areas: string[]; licenseNo: string | null;
  status: 'pending' | 'listed' | 'hidden'; statusLabel: string; webVisible?: boolean; hiddenReason: string | null; secStatus: string | null;
  pinned: boolean; sortOrder: number; submittedAt: string; reviewedBy: string | null; logoUrl: string | null; pendingLogo: string | null;
  contact: { name: string; title: string | null; token: string | null; cardHidden: boolean }; member: boolean; invisible: string | null;
};
const TABS: { key: Item['status']; label: string }[] = [
  { key: 'pending', label: '待审核' },
  { key: 'listed', label: '已上架' },
  { key: 'hidden', label: '已下架' }
];

function Directory() {
  const [items, setItems] = useState<Item[] | null>(null);
  const [ready, setReady] = useState(true);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const closeMsg = useCallback(() => setMsg(null), []);
  const [busy, setBusy] = useState('');
  const [big, setBig] = useState<string | null>(null);
  const [sorts, setSorts] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    const r = await api<{ ready: boolean; items: Item[] }>('/api/v1/staff/directory');
    if (r.ok) { setItems(r.data.items); setReady(r.data.ready); } else setMsg({ ok: false, text: r.message });
  }, []);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    // 从「等你处理」点「打开」带 #d-<编号>：滚到那一条
    if (items && location.hash.startsWith('#d-')) setTimeout(() => document.getElementById(location.hash.slice(1))?.scrollIntoView({ behavior: 'smooth' }), 80);
  }, [items]);

  async function act(it: Item, op: string, extra: Record<string, unknown> = {}) {
    let reason: string | undefined;
    if (op === 'reject' || op === 'hide') {
      const v = window.prompt(op === 'reject' ? `不放行「${it.company}」：写给本人看的原因（不写用默认）` : `下架「${it.company}」：写给本人看的原因（不写用默认）`, '');
      if (v === null) return;
      reason = v.trim() || undefined;
    }
    setBusy(it.id + op);
    const r = await api<{ message: string }>('/api/v1/staff/directory', { body: { op, id: it.id, reason, ...extra } });
    setBusy('');
    setMsg(r.ok ? { ok: true, text: r.data.message } : { ok: false, text: r.message });
    if (r.ok) load();
  }

  if (!ready) return <p className={styles.notice}>迁移 0060 还没跑：会员企业名录还没开通（小程序里显示“还没开通”）。</p>;
  return (
    <>
      <p className={styles.small}>会员本人在小程序「我的 › 会员企业登记」里填，放行后出现在小程序「全部服务 › 会员企业」。置顶的排最前，其次按排序（数字小的在前）。会籍过期、名片被下架的自动不显示（不用改状态，续费后自动回来）。</p>
      <Toast m={msg} onClose={closeMsg} />
      {!items && <p className={styles.muted}>正在加载…</p>}
      {items && TABS.map((t) => {
        const list = items.filter((x) => x.status === t.key);
        return (
          <section key={t.key}>
            <h2 className={styles.h}>{t.label}（{list.length}）</h2>
            {list.length === 0 && <p className={styles.small}>没有。</p>}
            {list.map((it) => (
              <div key={it.id} id={`d-${it.id}`} className={styles.card} style={{ opacity: it.status === 'hidden' ? 0.75 : 1 }}>
                <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start' }}>
                  {it.pendingLogo || it.logoUrl
                    // eslint-disable-next-line @next/next/no-img-element
                    ? <button onClick={() => setBig(it.pendingLogo || it.logoUrl)} aria-label="看大图" style={{ padding: 0, border: 0, background: 'none', cursor: 'zoom-in' }}><img src={(it.pendingLogo || it.logoUrl)!} alt={`${it.company} logo`} style={{ width: 64, height: 64, objectFit: 'contain', background: '#fff', borderRadius: 6 }} /></button>
                    : <div style={{ width: 64, height: 64, border: '1px dashed var(--line-3)', borderRadius: 6, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 12 }} className={styles.small}>没 logo</div>}
                  <div style={{ minWidth: 0 }}>
                    <p className={styles.cardTitle}>
                      {it.company}
                      {it.pinned && <span className={styles.badge}>置顶</span>}
                      {it.pendingLogo && <span className={`${styles.badge} ${styles.badgeMuted}`}>新 logo 检测中</span>}
                      {it.secStatus === 'review' && <span className={`${styles.badge} ${styles.badgeMuted}`}>微信建议看一眼</span>}
                    </p>
                    <p style={{ margin: '0.2rem 0' }}>{it.tagline}</p>
                    <p className={styles.small} style={{ margin: 0 }}>
                      {it.categoryLabel} · 服务地区：{it.areas.join('、') || '没填'} · 执照号：{it.licenseNo || '没填'} · 排序 {it.sortOrder}
                      {/* 指令 148：官网只显示本人同意的；本人在登记页勾选，这里只看不改 */}
                      {' · '}官网展示：{it.webVisible ? '本人已同意' : '本人未同意（官网不显示）'}
                    </p>
                    <p className={styles.small} style={{ margin: 0 }}>
                      联系人：{it.contact.name}{it.contact.title ? `（${it.contact.title}）` : ''}{it.contact.token ? <> · <a href={`/zh/card/${it.contact.token}`} target="_blank" rel="noreferrer">看名片</a></> : ''}
                      {!it.member && ' · 会籍已过期'}
                      {it.status === 'hidden' && it.hiddenReason && ` · 原因：${it.hiddenReason}`}
                    </p>
                    {it.invisible && <p className={styles.small} style={{ margin: 0, color: 'var(--danger, #A8352C)' }}>{it.invisible}</p>}
                  </div>
                </div>
                <div className={styles.btnRow} style={{ marginTop: '0.6rem' }}>
                  {it.status !== 'listed' && <button className={`${styles.btn} ${styles.btnSmall}`} disabled={!!busy} onClick={() => act(it, 'approve')}>{it.status === 'pending' ? '放行' : '重新上架'}</button>}
                  {it.status === 'pending' && <button className={`${styles.btn} ${styles.btnGhost} ${styles.btnSmall}`} disabled={!!busy} onClick={() => act(it, 'reject')}>不放行</button>}
                  {it.status === 'listed' && <button className={`${styles.btn} ${styles.btnGhost} ${styles.btnSmall}`} disabled={!!busy} onClick={() => act(it, 'hide')}>下架</button>}
                  <button className={`${styles.btn} ${styles.btnGhost} ${styles.btnSmall}`} disabled={!!busy} onClick={() => act(it, it.pinned ? 'unpin' : 'pin')}>{it.pinned ? '取消置顶' : '置顶'}</button>
                  <input className={styles.input} style={{ width: 90 }} inputMode="numeric" aria-label={`「${it.company}」的排序`} placeholder="排序" value={sorts[it.id] ?? String(it.sortOrder)} onChange={(e) => setSorts({ ...sorts, [it.id]: e.target.value.replace(/[^\d-]/g, '') })} />
                  <button className={`${styles.btn} ${styles.btnQuiet} ${styles.btnSmall}`} disabled={!!busy || (sorts[it.id] ?? String(it.sortOrder)) === String(it.sortOrder)} onClick={() => act(it, 'sort', { sortOrder: Number(sorts[it.id]) })}>改排序</button>
                </div>
              </div>
            ))}
          </section>
        );
      })}
      <Lightbox url={big} onClose={() => setBig(null)} />
    </>
  );
}

export default function Page() {
  return (
    <StaffGate role="ops" title="会员企业名录" wide>
      {() => <Directory />}
    </StaffGate>
  );
}
