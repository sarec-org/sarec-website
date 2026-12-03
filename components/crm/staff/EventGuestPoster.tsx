'use client';
/**
 * 周五会「嘉宾海报」（指令 133）——网站后台活动页里的一块。照东哥自己的周五海报（11 号公开课）的样子，全部程序排版：
 * 填系列名、英文副标题、副标题、对象、联系电话、横幅文字；嘉宾最多 6 位（照片、姓名、嘉宾 / 主讲 / 主持、分享题目），
 * 下面马上出图，一键存图。大标题、日期时间、地点用活动本身的（在上面「改活动」里改）。
 */
import { useCallback, useEffect, useState } from 'react';
import styles from '@/components/crm/crm.module.css';
import { api } from '@/components/crm/client';
import { saveImage, savedText } from '@/components/crm/staff/SaveImage';

type Extra = { title: string; series: string; titleEn: string; subtitle: string; audience: string; phone: string; banner: string; slogan: string };
type Guest = { id: string; sort: number; name: string; tag: string; topic: string; photoUrl: string | null; photoState: string };
type State = { ready: boolean; extra: Extra; guests: Guest[] };
const FIELDS: [keyof Extra, string, string][] = [
  ['title', '海报大标题（空着就用活动名称；只改海报，不改活动名）', '例：高利率、AI 与资产市场'],
  ['series', '系列名（顶上金色小字）', '例：SAREC · 2026 市场判断公开课'],
  ['titleEn', '英文副标题（空着不印）', '例：High Rates, AI & the Asset Market'],
  ['subtitle', '副标题（金线下面一行；空着不印）', '例：美国房地产下一轮重构与中美房地产商会平台机会'],
  ['banner', '红色横幅文字', '火热报名中 · 扫码加入'],
  ['audience', '对象（空着不印这一行）', '例：地产开发商、投资人、买家、经纪人及专业人士'],
  ['phone', '联系电话（空着不印这一行）', '例：949-787-8888'],
  ['slogan', '底部口号', '连接中美资本、项目与专业服务资源']
];
const TAGS = ['嘉宾', '主讲', '主持'];
/** 打字时就提醒题目会不会超过两行（按每行大约能放几个字估：3 人及以上一排约 12 字，1–2 人约 16 字） */
function topicTooLong(t: string, n: number) {
  const per = n >= 3 ? 12 : 16;
  const len = (x: string) => Array.from(x.trim()).reduce((k, ch) => k + (/[\u2e80-\uffff]/.test(ch) ? 1 : 0.55), 0);
  const m = /^(.{1,14}?)[｜|：:]\s*(.+)$/.exec((t || '').trim());
  return m ? len(m[1]) > per || len(m[2]) > per : len(t || '') > per * 2;
}

export function EventGuestPoster({ eventId, title, when, place, onEditEvent }: { eventId: string; title: string; when?: string; place?: string; onEditEvent?: () => void }) {
  const [st, setSt] = useState<State | null>(null);
  const [extra, setExtra] = useState<Extra | null>(null);
  const [drafts, setDrafts] = useState<Record<string, { name: string; tag: string; topic: string }>>({});
  const [add, setAdd] = useState({ name: '', tag: '嘉宾', topic: '' });
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [ver, setVer] = useState(0);

  // keep：保留框里还没保存的字（加 / 删嘉宾、传照片以后刷新，不把刚打的字冲掉）
  const load = useCallback(async (keep = false) => {
    const r = await api<State>(`/api/v1/staff/events/${eventId}/guests`);
    if (!r.ok) return setMsg({ ok: false, text: r.message });
    setSt(r.data);
    // 横幅、口号空着时把默认的字填进框里（图上印的就是它），免得看着像没填
    if (!keep) setExtra({ ...r.data.extra, banner: r.data.extra.banner || '火热报名中 · 扫码加入', slogan: r.data.extra.slogan || '连接中美资本、项目与专业服务资源' });
    setDrafts((prev) => Object.fromEntries(r.data.guests.map((g) => [g.id, keep && prev[g.id] ? prev[g.id] : { name: g.name, tag: g.tag, topic: g.topic }])));
    setVer((v) => v + 1);
  }, [eventId]);
  useEffect(() => { void load(); }, [load]);

  async function post(b: Record<string, unknown>) {
    setBusy(true);
    const r = await api<{ message: string }>(`/api/v1/staff/events/${eventId}/guests`, { body: b });
    setBusy(false);
    setMsg(r.ok ? { ok: true, text: r.data.message } : { ok: false, text: r.message });
    if (r.ok) await load(true);
    return r.ok;
  }
  /** 一个按钮保存全部：上面的字＋改过的嘉宾 */
  async function saveAll() {
    if (!st || !extra) return;
    setBusy(true);
    let r = await api<{ message: string }>(`/api/v1/staff/events/${eventId}/guests`, { body: { action: 'extra', extra } });
    for (const g of st.guests) {
      if (!r.ok) break;
      const d = drafts[g.id];
      if (d && (d.name !== g.name || d.tag !== g.tag || d.topic !== g.topic)) r = await api<{ message: string }>(`/api/v1/staff/events/${eventId}/guests`, { body: { action: 'update', id: g.id, ...d } });
    }
    setBusy(false);
    setMsg(r.ok ? { ok: true, text: '已保存，下面是新图' } : { ok: false, text: r.message });
    await load();
  }
  async function upload(guestId: string, file: File) {
    setBusy(true);
    const fd = new FormData();
    fd.append('file', file);
    fd.append('guestId', guestId);
    const res = await fetch(`/api/v1/staff/events/${eventId}/guests/photo`, { method: 'POST', body: fd, credentials: 'same-origin' });
    const j = (await res.json().catch(() => null)) as { ok: boolean; message?: string; error?: { message: string } } | null;
    setBusy(false);
    setMsg(j?.ok ? { ok: true, text: j.message ?? '已换上照片' } : { ok: false, text: j?.error?.message ?? '照片没传上去，请再试一次' });
    await load(true);
  }

  const dirty = !!st && !!extra && (JSON.stringify(extra) !== JSON.stringify({ ...st.extra, banner: st.extra.banner || '火热报名中 · 扫码加入', slogan: st.extra.slogan || '连接中美资本、项目与专业服务资源' })
    || st.guests.some((g) => { const d = drafts[g.id]; return !!d && (d.name !== g.name || d.tag !== g.tag || d.topic !== g.topic); }));
  const noPhoto = st ? st.guests.filter((g) => !g.photoUrl).map((g) => g.name) : [];
  if (!st || !extra) return <div className={styles.card} style={{ marginTop: '1rem' }}><p className={styles.cardTitle}>嘉宾海报</p><p className={styles.small}>正在加载…</p></div>;
  const src = `/api/v1/staff/events/${eventId}/guest-poster?inline=1&v=${ver}`;
  return (
    <div className={styles.card} style={{ marginTop: '1rem' }} id="guest-poster">
      <p className={styles.cardTitle}>嘉宾海报（周五会那种：嘉宾照片＋题目，照商会自己的公开课海报样式）</p>
      {!st.ready && <p className={styles.notice}>还没开通：等「嘉宾海报上线」的文件跑完就能用。</p>}
      {msg && <p className={msg.ok ? styles.success : styles.error}>{msg.text}</p>}
      <div className={styles.notice} style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
        <span>海报上的日期时间、地点用这场活动的：<b>{when || '—'}</b>　<b>{place || '—'}</b></span>
        {onEditEvent && <button type="button" className={`${styles.btn} ${styles.btnGhost} ${styles.btnSmall}`} onClick={onEditEvent}>改日期时间 / 地点（在这块上面打开）</button>}
      </div>
      <p className={styles.small}>二维码是这场活动的报名码（微信扫了进报名页），不是加微信。海报上不写金额。</p>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(380px, 1fr))', gap: 12, marginTop: 12 }}>
        {FIELDS.map(([k, label, ph]) => (
          <label key={k} className={styles.field}>
            <span className={styles.label}>{label}</span>
            <input className={styles.input} value={extra[k]} placeholder={ph} onChange={(e) => setExtra({ ...extra, [k]: e.target.value })} />
          </label>
        ))}
      </div>

      <p className={styles.label} style={{ marginTop: 18 }}>嘉宾（最多 6 位，按顺序排：1–3 位一排；4 位两排各 2；5 位上 3 下 2；6 位两排各 3）</p>
      {st.guests.map((g, i) => {
        const d = drafts[g.id] ?? { name: g.name, tag: g.tag, topic: g.topic };
        return (
          <div key={g.id} style={{ display: 'flex', gap: 12, alignItems: 'flex-start', padding: '10px 0', borderTop: '1px solid #E6ECEF', flexWrap: 'wrap' }}>
            <div style={{ width: 96 }}>
              {g.photoUrl
                // eslint-disable-next-line @next/next/no-img-element
                ? <img src={g.photoUrl} alt={g.name} width={96} height={84} style={{ objectFit: 'cover', borderRadius: 8, border: '2px solid #12336B' }} />
                : <div style={{ width: 96, height: 84, borderRadius: 8, background: '#12336B', color: '#E8B740', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 36, fontWeight: 700 }}>{Array.from(g.name)[0]}</div>}
              <label className={`${styles.btn} ${styles.btnQuiet} ${styles.btnSmall}`} style={{ marginTop: 6, display: 'inline-block', cursor: 'pointer' }}>
                {g.photoUrl ? '换照片' : '传照片'}
                <input type="file" accept="image/*" style={{ display: 'none' }} onChange={(e) => { const f = e.target.files?.[0]; if (f) void upload(g.id, f); e.target.value = ''; }} />
              </label>
              {g.photoState === 'pending' && <p className={styles.small}>照片检测中（海报上先照常用）</p>}
              {(g.photoState === 'risky' || g.photoState === 'rejected') && <p className={styles.error}>照片没通过检测，海报上不用，请换一张</p>}
            </div>
            <div style={{ flex: 1, minWidth: 240, display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div style={{ display: 'flex', gap: 8 }}>
                <input className={styles.input} style={{ flex: 1 }} value={d.name} placeholder="姓名" maxLength={20} onChange={(e) => setDrafts({ ...drafts, [g.id]: { ...d, name: e.target.value } })} />
                <select className={styles.input} style={{ width: 90 }} value={d.tag} onChange={(e) => setDrafts({ ...drafts, [g.id]: { ...d, tag: e.target.value } })}>
                  {TAGS.map((t) => <option key={t}>{t}</option>)}
                </select>
              </div>
              <input className={styles.input} value={d.topic} placeholder="这位嘉宾的分享题目（40 字内，海报上两行）" maxLength={40} onChange={(e) => setDrafts({ ...drafts, [g.id]: { ...d, topic: e.target.value } })} />
              {topicTooLong(d.topic, st.guests.length) && <p className={styles.error} style={{ margin: 0 }}>题目可能超过两行，海报上第二行末尾会打「…」。请改短，或用「：」分成两行（每行约 {st.guests.length >= 3 ? 12 : 16} 字内）。</p>}
              <div className={styles.btnRow}>
                <button type="button" className={`${styles.btn} ${styles.btnGhost} ${styles.btnSmall}`} disabled={busy || i === 0} onClick={() => post({ action: 'up', id: g.id })}>往前</button>
                <button type="button" className={`${styles.btn} ${styles.btnGhost} ${styles.btnSmall}`} disabled={busy || i === st.guests.length - 1} onClick={() => post({ action: 'down', id: g.id })}>往后</button>
                {g.photoUrl && <button type="button" className={`${styles.btn} ${styles.btnQuiet} ${styles.btnSmall}`} disabled={busy} onClick={() => post({ action: 'clear_photo', id: g.id })}>去掉照片</button>}
                <button type="button" className={`${styles.btn} ${styles.btnQuiet} ${styles.btnSmall}`} disabled={busy} onClick={() => { if (confirm(`删掉嘉宾「${g.name}」？`)) void post({ action: 'delete', id: g.id }); }}>删掉</button>
              </div>
            </div>
          </div>
        );
      })}
      {st.guests.length >= 6 && st.ready && <p className={styles.notice}>最多 6 位，请把其余写进副标题。</p>}
      {st.guests.length < 6 && st.ready && (
        <div style={{ display: 'flex', gap: 8, padding: '10px 0', borderTop: '1px solid #E6ECEF', flexWrap: 'wrap' }}>
          <input className={styles.input} style={{ width: 160 }} value={add.name} placeholder="嘉宾姓名" maxLength={20} onChange={(e) => setAdd({ ...add, name: e.target.value })} />
          <select className={styles.input} style={{ width: 90 }} value={add.tag} onChange={(e) => setAdd({ ...add, tag: e.target.value })}>
            {TAGS.map((t) => <option key={t}>{t}</option>)}
          </select>
          <input className={styles.input} style={{ flex: 1, minWidth: 220 }} value={add.topic} placeholder="分享题目（40 字内）" maxLength={40} onChange={(e) => setAdd({ ...add, topic: e.target.value })} />
          <button type="button" className={styles.btn} disabled={busy} onClick={async () => { if (await post({ action: 'add', ...add })) setAdd({ name: '', tag: '嘉宾', topic: '' }); }}>＋ 加这位嘉宾</button>
          <p className={styles.small} style={{ width: '100%' }}>加好以后在这一位左边点「传照片」（发海报前最好每位都传；没传照片的，海报上画姓名的第一个字）。题目想分两行就用「：」或「｜」隔开，例：青年公寓：AI 时代单身人士的美好家园。</p>
        </div>
      )}

      {st.ready && (
        <div className={styles.btnRow} style={{ marginTop: 12 }}>
          <button type="button" className={styles.btn} disabled={busy} onClick={saveAll}>保存全部，出新图</button>
          <span className={styles.small}>上面的字和每位嘉宾改了都点这一个按钮。</span>
        </div>
      )}
      {st.ready && (
        <div style={{ marginTop: 16, display: 'flex', gap: 16, alignItems: 'flex-end', flexWrap: 'wrap' }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={src} alt="嘉宾海报" width={270} style={{ borderRadius: 8, boxShadow: '0 4px 12px rgba(0,0,0,0.15)', maxWidth: '100%', height: 'auto' }} />
          <div>
            <button type="button" className={styles.btn} disabled={dirty || noPhoto.length > 0} onClick={async () => {
              try { setMsg({ ok: true, text: savedText(await saveImage(src, `嘉宾海报-${title}.png`), '嘉宾海报') }); }
              catch (e) { setMsg({ ok: false, text: e instanceof Error ? e.message : '海报这会儿生成不了，请稍后再试' }); }
            }}>存图 · 嘉宾海报</button>
            {dirty && <p className={styles.error}>有改动还没保存：先点上面「保存全部，出新图」，再存图。</p>}
            {!dirty && noPhoto.length > 0 && <p className={styles.error}>{noPhoto.join('、')} 还没传照片，传了照片才能存图（这里先用姓名首字顶着看样子）。</p>}
            <p className={styles.small}>改了上面的字或嘉宾，点「保存全部，出新图」后这里自动换成新的。</p>
          </div>
        </div>
      )}
    </div>
  );
}
