'use client';
/**
 * 现场抽奖（指令 113-A / 117）——网站后台活动页里的一块。小程序里不放任何抽奖内容。
 * - 填奖品名、抽几个、可选奖品图（过微信图片检测）、「中过的不再抽」（默认开）、主办方；
 * - 「开始抽奖」：服务器从这场已签到的人里随机抽，结果存档；已经打开的投屏页马上开始滚名字、停下出名单；
 * - 「横屏投屏」：新开一个窗口 /zh/staff/events/<id>/lottery，拖到会场大屏全屏。投屏页上也能按空格抽下一轮（用这里填好的奖品）；
 * - 往期结果：每轮「已领 x/y」，前台点「已领」记一笔（谁点的、几点），点错了能撤回。
 * 这里填的内容存在本机浏览器（同一台电脑的投屏页读同一份），不发给任何人。
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import styles from '@/components/crm/crm.module.css';
import { api, fmtDateTime } from '@/components/crm/client';

export type LotteryRound = {
  id: string; roundNo: number; prize: string; count: number; excludePrior: boolean; organizer: string; rules: { who: string; claim: string };
  prizeImage: string | null; prizeImagePending: boolean; poolSize: number; createdBy: string; createdAt: string; claimed: number;
  winners: { id: string; seq: number; name: string; claimedAt: string | null; claimedBy: string | null }[];
};
export type LotteryState = {
  ready: boolean; event: { id: string; title: string; startsAt: string }; checkedIn: number; eligible: number; wonBefore: number;
  defaults: { organizer: string; who: string; claim: string }; rounds: LotteryRound[]; poolNames?: string[];
};
export type LotteryDraft = { prize: string; count: number; excludePrior: boolean; organizer: string; image: string | null; imageOk: boolean };

export const draftKey = (eventId: string) => `sarec-lottery-draft:${eventId}`;
export const channelName = (eventId: string) => `sarec-lottery:${eventId}`;
export function readDraft(eventId: string): LotteryDraft | null {
  try {
    const raw = localStorage.getItem(draftKey(eventId));
    return raw ? (JSON.parse(raw) as LotteryDraft) : null;
  } catch {
    return null;
  }
}
function writeDraft(eventId: string, d: LotteryDraft) {
  try {
    localStorage.setItem(draftKey(eventId), JSON.stringify(d));
  } catch {
    /* 隐私模式存不了也不影响抽奖 */
  }
}
export function announce(eventId: string, msg: Record<string, unknown>) {
  try {
    const ch = new BroadcastChannel(channelName(eventId));
    ch.postMessage(msg);
    ch.close();
  } catch {
    /* 老浏览器没有 BroadcastChannel：投屏页靠定时刷新 */
  }
}
const hm = (d: string) => new Intl.DateTimeFormat('zh-CN', { timeZone: 'America/Los_Angeles', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(d));

export function EventLottery({ eventId }: { eventId: string }) {
  const [d, setD] = useState<LotteryState | null>(null);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [prize, setPrize] = useState('');
  const [count, setCount] = useState(1);
  const [excludePrior, setExcludePrior] = useState(true);
  const [organizer, setOrganizer] = useState('');
  const [image, setImage] = useState<string | null>(null);
  const [imageState, setImageState] = useState<{ state: string; note: string | null } | null>(null);
  const loaded = useRef(false);

  const load = useCallback(async () => {
    const r = await api<LotteryState>(`/api/v1/staff/events/${eventId}/lottery`);
    // 指令 123：读不出来也不整块消失，写清楚原因、给「再试一次」
    if (r.ok) { setD(r.data); setLoadErr(null); }
    else setLoadErr(r.message || '现场抽奖这会儿读不出来');
  }, [eventId]);
  useEffect(() => {
    load();
    // 上次填的（同一台电脑）接着用
    const x = readDraft(eventId);
    if (x) {
      setPrize(x.prize ?? '');
      setCount(Math.max(1, Number(x.count) || 1));
      setExcludePrior(x.excludePrior !== false);
      setOrganizer(x.organizer ?? '');
      setImage(x.image ?? null);
    }
    loaded.current = true;
  }, [eventId, load]);
  // 投屏页抽完会广播一声，这里跟着刷新
  useEffect(() => {
    let ch: BroadcastChannel | null = null;
    try {
      ch = new BroadcastChannel(channelName(eventId));
      ch.onmessage = (e) => { if (e.data?.type === 'drawn') load(); };
    } catch {
      ch = null;
    }
    return () => ch?.close();
  }, [eventId, load]);
  useEffect(() => {
    if (d && !organizer) setOrganizer(d.defaults.organizer);
  }, [d, organizer]);
  useEffect(() => {
    if (!image) return setImageState(null);
    api<{ state: string; note: string | null }>(`/api/v1/staff/events/${eventId}/lottery`, { body: { action: 'image_state', url: image } }).then((r) => {
      if (r.ok) setImageState({ state: r.data.state, note: r.data.note });
      else { setImage(null); setImageState(null); }
    });
  }, [eventId, image]);
  // 存草稿 + 告诉投屏页
  useEffect(() => {
    if (!loaded.current) return;
    const draft: LotteryDraft = { prize: prize.trim(), count, excludePrior, organizer: organizer.trim(), image, imageOk: imageState?.state === 'pass' };
    writeDraft(eventId, draft);
    announce(eventId, { type: 'draft', draft });
  }, [eventId, prize, count, excludePrior, organizer, image, imageState]);

  const avail = d ? (excludePrior ? d.eligible : d.checkedIn) : 0;
  const maxCount = Math.max(1, Math.min(50, avail || 1));

  async function draw() {
    if (!d || busy) return;
    if (!prize.trim()) return setMsg({ ok: false, text: '请先写奖品名（例如「商会定制保温杯」）' });
    // 指令 123：没人签到 / 抽数超过可抽人数时按钮照样能点，点了说清楚
    if (!d.checkedIn) return setMsg({ ok: false, text: '还没有人签到，签到后就能抽（客人扫门口签到码，或用「签到台」代签到）' });
    if (count < 1) return setMsg({ ok: false, text: '抽几个至少 1 个' });
    if (count > avail) return setMsg({ ok: false, text: avail ? `可抽只有 ${avail} 人，抽几个请改成 ${avail} 或更少` : '签到的人都中过了：关掉「中过的不再抽」就能再抽' });
    setBusy(true);
    setMsg(null);
    const r = await api<{ message: string; roundId: string }>(`/api/v1/staff/events/${eventId}/lottery`, {
      body: { action: 'draw', prize: prize.trim(), count, excludePrior, organizer: organizer.trim(), prizeImageUrl: image && imageState?.state === 'pass' ? image : null }
    });
    setBusy(false);
    setMsg(r.ok ? { ok: true, text: r.data.message } : { ok: false, text: r.message });
    if (r.ok) announce(eventId, { type: 'drawn', roundId: r.data.roundId });
    load();
  }
  async function claim(winnerId: string, undo = false) {
    if (undo && !window.confirm('撤回这条「已领」记录？')) return;
    setBusy(true);
    const r = await api<{ message: string }>(`/api/v1/staff/events/${eventId}/lottery`, { body: { action: undo ? 'unclaim' : 'claim', winnerId } });
    setBusy(false);
    setMsg(r.ok ? { ok: true, text: r.data.message } : { ok: false, text: r.message });
    load();
  }
  async function upload(f: File | null) {
    if (!f) return;
    if (!f.type.startsWith('image/')) return setMsg({ ok: false, text: '这不是图片，请选 JPG / PNG' });
    setBusy(true);
    setMsg({ ok: true, text: '正在上传奖品图…' });
    const fd = new FormData();
    fd.append('file', f);
    const res = await fetch(`/api/v1/staff/events/${eventId}/lottery/image`, { method: 'POST', body: fd, credentials: 'same-origin' }).catch(() => null);
    const j = (await res?.json().catch(() => null)) as { ok: boolean; url?: string; state?: string; note?: string | null; error?: { message: string } } | null;
    setBusy(false);
    if (!j?.ok || !j.url) return setMsg({ ok: false, text: j?.error?.message ?? '上传没成功，请再试一次' });
    setImage(j.url);
    setImageState({ state: j.state ?? 'pending', note: j.note ?? null });
    setMsg({ ok: true, text: j.state === 'pass' ? '奖品图传好了' : '奖品图传好了，正在过微信图片检测，通过了投屏上才显示' });
  }
  async function passImage() {
    if (!image) return;
    const r = await api<{ message: string; state: string }>(`/api/v1/staff/events/${eventId}/lottery`, { body: { action: 'image_pass', url: image } });
    setMsg(r.ok ? { ok: true, text: r.data.message } : { ok: false, text: r.message });
    if (r.ok) setImageState({ state: 'pass', note: null });
  }
  function openScreen() {
    const w = window.open(`/zh/staff/events/${eventId}/lottery`, `sarec-lottery-${eventId}`);
    if (!w) setMsg({ ok: false, text: '浏览器拦住了新窗口：请允许弹出窗口，或直接打开投屏页链接' });
  }

  return (
    <div id="lottery" style={{ scrollMarginTop: 140 }}>
      <h2 className={styles.h2}>现场抽奖 <span className={styles.small}>从本场已签到的人里抽 · 只在电脑后台用，小程序里没有</span></h2>
      <div className={styles.card} style={{ borderLeft: '3px solid var(--gold)' }}>
        {msg && <p className={msg.ok ? styles.success : styles.error}>{msg.text}</p>}
        {!d && loadErr ? (
          <>
            <p className={styles.error}>现场抽奖读不出来：{loadErr}</p>
            <button type="button" className={`${styles.btn} ${styles.btnGhost}`} onClick={load}>再试一次</button>
          </>
        ) : !d ? (
          <p className={styles.small}>正在读取…</p>
        ) : !d.ready ? (
          <p className={styles.notice}>现场抽奖还没开通（数据库迁移 0061 还没跑），请联系开发。</p>
        ) : (
          <>
            <div className={styles.field}>
              <label className={styles.label} htmlFor="lt-prize">奖品名</label>
              <input id="lt-prize" className={styles.input} maxLength={40} placeholder="例如：商会定制保温杯" value={prize} onChange={(e) => setPrize(e.target.value)} />
            </div>
            <div className={styles.field}>
              <span className={styles.label}>抽几个</span>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <button type="button" className={`${styles.btn} ${styles.btnQuiet}`} aria-label="少抽一个" disabled={count <= 1} onClick={() => setCount((n) => Math.max(1, n - 1))}>−</button>
                <input aria-label="抽几个" className={styles.input} style={{ width: 80, textAlign: 'center' }} inputMode="numeric" value={count || ''} placeholder="1" onChange={(e) => setCount(Math.min(50, Math.floor(Number(e.target.value.replace(/\D/g, '')) || 0)))} onBlur={() => setCount((n) => Math.max(1, n))} />
                <button type="button" className={`${styles.btn} ${styles.btnQuiet}`} aria-label="多抽一个" disabled={count >= maxCount} onClick={() => setCount((n) => Math.min(maxCount, n + 1))}>+</button>
              </div>
            </div>
            {!d.checkedIn ? (
              <p className={styles.notice}>还没有人签到，签到后就能抽。可以先填好奖品、打开投屏；客人扫门口签到码（或用「签到台」代签到）后，这里的人数会跟着变。</p>
            ) : <p className={count > avail ? styles.error : styles.success}>
              已签到 <strong>{d.checkedIn}</strong> 人，可抽 <strong>{avail}</strong> 人
              {excludePrior && d.wonBefore ? <><br /><span className={styles.small}>已中过的 {d.wonBefore} 人这轮不参加</span></> : null}
              {count > avail ? <><br />抽几个比可抽人数多，请改成 {avail} 或更少{avail ? '' : '（先等大家签到）'}</> : null}
            </p>}
            <label className={styles.field} style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 10, cursor: 'pointer' }}>
              <input type="checkbox" checked={excludePrior} onChange={(e) => setExcludePrior(e.target.checked)} style={{ width: 22, height: 22, marginTop: 2 }} />
              <span>
                <span className={styles.label}>中过的不再抽</span><br />
                <span className={styles.small}>默认开。关掉后，前几轮中过的人也会进名单。</span>
              </span>
            </label>
            <div className={styles.field}>
              <span className={styles.label}>奖品图（可选）</span>
              {image && (
                <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={image} alt="奖品图" style={{ width: 96, height: 96, objectFit: 'cover', borderRadius: 6, border: '1px solid var(--line-3)' }} />
                  <span className={styles.small}>
                    {imageState?.state === 'pass' ? '检测通过，投屏上会显示' : imageState?.state === 'risky' || imageState?.state === 'rejected' ? '没通过微信图片检测，投屏上不显示，请换一张' : `检测中，通过了投屏上才显示${imageState?.note ? `（${imageState.note}）` : ''}`}
                  </span>
                  {imageState?.state === 'pending' && <button type="button" className={`${styles.btn} ${styles.btnGhost} ${styles.btnSmall}`} onClick={passImage}>我看过了，没问题，上投屏</button>}
                  <button type="button" className={`${styles.btn} ${styles.btnQuiet} ${styles.btnSmall}`} onClick={() => { setImage(null); setImageState(null); }}>不用图</button>
                </div>
              )}
              <label className={`${styles.btn} ${styles.btnQuiet}`} style={{ alignSelf: 'flex-start', cursor: busy ? 'default' : 'pointer' }}>
                {image ? '换一张' : '传奖品图'}
                <input type="file" accept="image/*" hidden disabled={busy} onChange={(e) => { upload(e.target.files?.[0] ?? null); e.target.value = ''; }} />
              </label>
            </div>
            <div className={styles.card} style={{ background: 'transparent' }}>
              <p className={styles.cardTitle} style={{ color: 'var(--gold)' }}>抽奖规则（投屏上同时显示）</p>
              <div className={styles.inputRow} style={{ alignItems: 'center' }}>
                <label htmlFor="lt-org" className={styles.small} style={{ flex: '0 0 auto' }}>· 主办方：</label>
                <input id="lt-org" className={styles.input} maxLength={40} value={organizer} onChange={(e) => setOrganizer(e.target.value)} />
              </div>
              <p className={styles.small} style={{ margin: '8px 0 0' }}>· 谁能抽：{d.defaults.who}</p>
              <p className={styles.small} style={{ margin: '4px 0 0' }}>· 奖品：{d.defaults.claim}</p>
            </div>
            <div className={styles.btnRow}>
              <button type="button" className={styles.btn} disabled={busy} onClick={draw}>{busy ? '处理中…' : '开始抽奖'}</button>
              <button type="button" className={`${styles.btn} ${styles.btnGhost}`} onClick={openScreen}>横屏投屏（接电视 / 投影）</button>
            </div>
            <p className={styles.small}>先点「横屏投屏」，把新窗口拖到大屏、按 F 全屏；再点「开始抽奖」（或在投屏页按空格），大屏上名字滚动后停下出名单。</p>

            <h3 className={styles.cardTitle} style={{ marginTop: 18 }}>本场抽奖结果 <span className={styles.small}>存档，活动后也能看</span></h3>
            {!d.rounds.length && <p className={styles.small}>还没抽过。</p>}
            {d.rounds.map((r) => (
              <div key={r.id} style={{ borderTop: '1px solid var(--line-3)', padding: '10px 0' }}>
                <p className={styles.small} style={{ margin: 0, display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                  <span>第 {r.roundNo} 轮 · {hm(r.createdAt)} · {r.createdBy.replace(/^staff:/, '')} 点的 · 从 {r.poolSize} 人里抽{r.excludePrior ? '' : '（这轮中过的也能抽）'}</span>
                  <strong style={{ color: r.claimed === r.winners.length ? 'var(--signal-green)' : 'var(--gold)', whiteSpace: 'nowrap' }}>已领 {r.claimed}/{r.winners.length}</strong>
                </p>
                <p style={{ margin: '4px 0' }}>{r.prize} × {r.count}{r.prizeImagePending ? <span className={styles.small}>（奖品图没过检测，投屏上没显示）</span> : null}</p>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                  {r.winners.map((w) => (
                    <span key={w.id} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, border: '1px solid var(--line-3)', borderRadius: 6, padding: '4px 8px' }}>
                      <span style={{ color: 'var(--gold)' }}>{w.name}</span>
                      {w.claimedAt ? (
                        <button type="button" className={`${styles.btn} ${styles.btnQuiet} ${styles.btnSmall}`} disabled={busy} title={`${(w.claimedBy ?? '').replace(/^staff:/, '')} ${fmtDateTime(w.claimedAt)} 记的；点错了再点一下撤回`} onClick={() => claim(w.id, true)}>
                          ✓ 已领 · {(w.claimedBy ?? '').replace(/^staff:/, '')} {hm(w.claimedAt)}
                        </button>
                      ) : (
                        <button type="button" className={`${styles.btn} ${styles.btnGhost} ${styles.btnSmall}`} disabled={busy} onClick={() => claim(w.id)}>记已领</button>
                      )}
                    </span>
                  ))}
                </div>
              </div>
            ))}
            <p className={styles.small} style={{ marginBottom: 0 }}>
              · 名字只显示名片上的名字，或「姓＋先生 / 女士」「王 · 来宾」，不显示手机号。<br />
              · 不发任何通知（订阅消息、短信、邮件都不发），主持人现场念名字、前台点「记已领」记一笔（谁点的、几点；点错了再点一下撤回）。
            </p>
          </>
        )}
      </div>
    </div>
  );
}
