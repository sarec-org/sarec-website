'use client';
/**
 * 活动「成品海报」（指令 136，东哥原话照做）——后台活动页第一屏，「周五会嘉宾海报」旁边。
 * 上传一张竖版成品图：小程序活动页、邀请海报直接用这张；转发卡片用它的上半部分。可替换、可删除（删了回到原来的样子）。
 * 「本图含 AI 生成内容」只记下来；我们不在图上叠任何东西，图上要自带 AI 标识。
 */
import { useCallback, useEffect, useState } from 'react';
import styles from '@/components/crm/crm.module.css';
import { api } from '@/components/crm/client';

type Poster = { url: string; shareUrl: string; ai: boolean; at: string | null; state: string };
type State = { ready: boolean; poster: Poster | null };

export function EventFinishedPoster({ eventId }: { eventId: string }) {
  const [st, setSt] = useState<State | null>(null);
  const [ai, setAi] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const load = useCallback(async () => {
    const r = await api<State>(`/api/v1/staff/events/${eventId}/finished-poster`);
    if (!r.ok) return setMsg({ ok: false, text: r.message });
    setSt(r.data);
    setAi(!!r.data.poster?.ai);
  }, [eventId]);
  useEffect(() => { void load(); }, [load]);

  async function upload(file: File) {
    setBusy(true);
    const fd = new FormData();
    fd.append('file', file);
    fd.append('ai', ai ? '1' : '0');
    const res = await fetch(`/api/v1/staff/events/${eventId}/finished-poster`, { method: 'POST', body: fd, credentials: 'same-origin' });
    const j = (await res.json().catch(() => null)) as { ok: boolean; message?: string; error?: { message: string } } | null;
    setBusy(false);
    setMsg(j?.ok ? { ok: true, text: j.message ?? '已换上成品海报' } : { ok: false, text: j?.error?.message ?? '没传上去，请再试一次' });
    await load();
  }
  async function act(b: Record<string, unknown>) {
    setBusy(true);
    const r = await api<{ message: string }>(`/api/v1/staff/events/${eventId}/finished-poster`, { body: b });
    setBusy(false);
    setMsg(r.ok ? { ok: true, text: r.data.message } : { ok: false, text: r.message });
    await load();
  }

  if (!st) return null;
  const p = st.poster;
  return (
    <div className={styles.card} style={{ margin: '0.6rem 0' }} id="finished-poster">
      <p className={styles.cardTitle}>成品海报（上传一张做好的竖版整图，如 1080×1920）</p>
      {!st.ready && <p className={styles.notice}>还没开通：等「成品海报上线」的文件跑完就能用。</p>}
      {msg && <p className={msg.ok ? styles.success : styles.error}>{msg.text}</p>}
      <p className={styles.small}>传上去马上生效，不用另外点保存：小程序「邀请海报 / 存图」直接用这张原图（不加任何字和二维码，所以每个人转出去都是同一张、不带个人邀请码）；转发卡片用它最上面一段（宽:高 = 5:4，约整张的上 40%，标题和嘉宾名请放在这段里）。删掉就回到原来的样子。只收竖版（高大于宽），太大会自动压缩，不改比例。</p>
      <p className={styles.notice}>小程序活动页顶部「整张原样显示」要等下一版小程序（1.7.5）；在那之前，活动页顶部只显示这张图最上面一段的中间部分（会被裁）。图上的日期、地点不会跟着活动改，改了时间地点请重做图再传。</p>
      <label className={styles.small} style={{ display: 'flex', gap: 8, alignItems: 'center', margin: '8px 0' }}>
        <input type="checkbox" checked={ai} disabled={busy || !st.ready} onChange={(e) => { setAi(e.target.checked); if (p) void act({ action: 'ai', ai: e.target.checked }); }} />
        本图含 AI 生成内容
      </label>
      {ai && <p className={styles.notice}>请确认图上已有「AI 生成」标识，没有请自己加上再传（我们不在图上叠任何东西）。</p>}
      <div style={{ display: 'flex', gap: 16, alignItems: 'flex-end', flexWrap: 'wrap' }}>
        {p && (
          <>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={p.url} alt="成品海报" width={150} style={{ borderRadius: 6, boxShadow: '0 4px 12px rgba(0,0,0,0.15)', height: 'auto' }} />
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={p.shareUrl} alt="转发卡片用的上半部分" width={150} style={{ borderRadius: 6, height: 'auto' }} />
          </>
        )}
        <div className={styles.btnRow}>
          <label className={styles.btn} style={{ cursor: st.ready && !busy ? 'pointer' : 'not-allowed' }}>
            {busy ? '正在处理…' : p ? '换一张' : '上传成品海报'}
            <input type="file" accept="image/*" disabled={busy || !st.ready} style={{ display: 'none' }} onChange={(e) => { const f = e.target.files?.[0]; if (f) void upload(f); e.target.value = ''; }} />
          </label>
          {p && <button type="button" className={`${styles.btn} ${styles.btnQuiet}`} disabled={busy} onClick={() => { if (confirm('删掉成品海报？小程序会回到原来的样子。')) void act({ action: 'remove' }); }}>删掉</button>}
        </div>
      </div>
      {p && <p className={styles.small}>左：成品海报（小程序活动页、邀请海报用）；右：转发卡片用的上半部分。{p.state === 'pending' ? '图片检测中（先照常用）。' : ''}{p.state === 'risky' || p.state === 'rejected' ? '这张没通过图片检测，小程序上不用，请换一张。' : ''}</p>}
    </div>
  );
}
