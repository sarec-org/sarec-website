'use client';
/**
 * 指令 103：活动页「讲座课件」——从活动直接「传课件」。
 * - 只收 PDF。PPT 给明确提示：先另存为 PDF 再传（Mac 上用桌面的『双击我_PPT转PDF』）。服务器直接转 PPT 要付费服务，没做。
 * - 浏览器直传图片存储（PDF 常常超过 4.5MB），再让服务器加工：手机版压图、最后加一页扫码页、逐页转图、直接公开。
 * - 每份：默认所有人能看能下；「仅会员看完整版」开关（和「内容 › 商会资料」同一个口径）；先不公开；下载专属小程序码。
 * - 带 ?slides=1 进来（工作台「上传这场的课件」）滚到这里、描金边。
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { upload } from '@vercel/blob/client';
import styles from '@/components/crm/crm.module.css';
import { api } from '@/components/crm/client';

type Slide = {
  id: string; slug: string; title: string; isPublic: boolean; audience: 'all' | 'members'; pageCount: number; pdfBytes: number | null; fullBytes: number | null;
  qrUrl: string | null; pdfUrl: string | null; fullUrl: string | null; redFlags: { page: number; words: string[] }[]; textReadable: boolean | null;
};
type Data = { event: { id: string; title: string; ended: boolean; skipped: boolean }; docs: Slide[]; uploadPrefix: string };
const MAX = 10; // 指令 141：一场最多 10 份
const mb = (n: number | null) => (n ? `${(n / 1048576).toFixed(1)} MB` : '');
export const PPT_HINT = '这是 PPT：请先另存为 PDF 再传（Mac 上用桌面的『双击我_PPT转PDF』，或 PowerPoint「文件 › 导出 › PDF」）。';

export function EventSlides({ eventId }: { eventId: string }) {
  const [d, setD] = useState<Data | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [membersOnly, setMembersOnly] = useState(false);
  const [holdBack, setHoldBack] = useState(false); // 「先不公开」：默认不勾 = 传了就公开（先发后管）
  const [focus, setFocus] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    const r = await api<Data>(`/api/v1/staff/events/${eventId}/slides`);
    if (r.ok) setD(r.data);
    else setMsg({ ok: false, text: r.message });
  }, [eventId]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (new URLSearchParams(location.search).get('slides') === '1') setFocus(true);
  }, []);
  useEffect(() => {
    if (focus && d && box.current) box.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [focus, d]);

  // 指令 124 更正：选完文件自动开始传；进度条、「已上传 ✓」、失败红字＋「再试一次」都显示在按钮下面，不会悄悄没反应
  // 指令 141：一次能多选几个 PDF，同时传，每份一条进度；传完按选的顺序排好；哪份失败只影响那一份，红字说原因、能单独再试
  type Up = { key: string; phase: 'uploading' | 'processing' | 'done' | 'error'; pct: number; text: string; name: string; retry: boolean };
  const [ups, setUps] = useState<Up[]>([]);
  const files = useRef<Map<string, File>>(new Map());
  const setUp = (key: string, patch: Partial<Up>) => setUps((xs) => xs.map((x) => (x.key === key ? { ...x, ...patch } : x)));
  const running = ups.some((x) => x.phase === 'uploading' || x.phase === 'processing');

  /** 传一份：成功返回新课件的 id，失败返回 null（只改这一条的进度） */
  async function sendOne(key: string, f: File): Promise<string | null> {
    const fail = (text: string, retry = false) => { setUp(key, { phase: 'error', pct: 0, text, retry }); return null; };
    if (/\.(pptx?|key|potx?)$/i.test(f.name)) return fail(`没传：${PPT_HINT}`);
    if (!/\.pdf$/i.test(f.name) && f.type !== 'application/pdf') return fail(`没传：「${f.name}」不是 PDF。只能传 PDF，PPT 请先另存为 PDF 再传。`);
    if (f.size > 60 * 1024 * 1024) return fail(`没传：PDF 太大了（${mb(f.size)}，最多 60MB）。可以在 PowerPoint 导出时选「最小文件大小」。`);
    if (!d) return fail('没传：这块还没读出来（网络不稳），点「再试一次」或刷新页面。', true);
    try {
      setUp(key, { phase: 'uploading', pct: 0, text: `正在上传（${mb(f.size)}）…` });
      const b = await upload(`${d.uploadPrefix}/docs/ev-${eventId}/${Date.now()}-${Math.random().toString(36).slice(2, 6)}-${f.name.replace(/[^\w.-]+/g, '_')}`, f, {
        access: 'public', handleUploadUrl: '/api/v1/staff/docs/upload',
        onUploadProgress: (e) => setUp(key, { phase: 'uploading', pct: Math.round(e.percentage), text: `正在上传… ${Math.round(e.percentage)}%` })
      });
      setUp(key, { phase: 'processing', pct: 100, text: '上传好了，正在做手机版、加扫码页、逐页转图（十几页大约半分钟到一分钟，别关页面）…' });
      const r = await api<Data & { message: string; doc: { id: string } }>(`/api/v1/staff/events/${eventId}/slides`, { body: { url: b.url, name: f.name, audience: membersOnly ? 'members' : 'all', isPublic: !holdBack } });
      if (!r.ok) return fail(`没传上：${r.message}`, true);
      setUp(key, { phase: 'done', pct: 100, text: `已上传 ✓${!holdBack ? ' 已公开，小程序里马上能看到。' : '（先不公开：点下面的「公开」后大家才看得到）'} ${r.data.message}` });
      setD((x) => (x ? { ...x, docs: r.data.docs, event: r.data.event } : x));
      files.current.delete(key);
      return r.data.doc.id;
    } catch (e) {
      return fail(`没传上：${(e as Error).message || '网络不稳'}。文件还在，点「再试一次」。`, true);
    }
  }
  /** 一次选了几份：同时传；都弄完以后，传成功的按选的顺序排到最后 */
  async function sendMany(list: File[]) {
    if (!list.length) return;
    setMsg(null);
    const left = MAX - (d?.docs.length ?? 0);
    if (list.length > left) {
      setMsg({ ok: false, text: `一场最多 ${MAX} 份课件，这场已经有 ${d?.docs.length ?? 0} 份，这次只能再传 ${Math.max(0, left)} 份。请少选几个，或先删掉不要的。` });
      if (left <= 0) return;
      list = list.slice(0, left);
    }
    const rows: Up[] = list.map((f, i) => ({ key: `${Date.now()}-${i}`, phase: 'uploading', pct: 0, text: '等待上传…', name: f.name, retry: false }));
    rows.forEach((r, i) => files.current.set(r.key, list[i]));
    setUps(rows);
    const ids = await Promise.all(rows.map((r, i) => sendOne(r.key, list[i])));
    const ok = ids.filter((x): x is string => !!x);
    if (ok.length > 1) {
      const r = await api<Data & { message: string }>(`/api/v1/staff/events/${eventId}/slides`, { body: { reorder: ok } });
      if (r.ok) setD((x) => (x ? { ...x, docs: r.data.docs } : x));
    }
    const bad = ids.length - ok.length;
    setMsg(bad ? { ok: false, text: `传好 ${ok.length} 份，${bad} 份没传上（下面红字说了原因，能单独点「再试一次」）。` } : ok.length > 1 ? { ok: true, text: `${ok.length} 份都传好了，已按选的顺序排好。` } : null);
  }
  async function retry(key: string) {
    const f = files.current.get(key);
    if (f) await sendOne(key, f);
  }
  async function move(doc: Slide, dir: 'up' | 'down') {
    setBusy(true);
    const r = await api<Data & { message: string }>(`/api/v1/staff/events/${eventId}/slides`, { body: { docId: doc.id, move: dir } });
    setBusy(false);
    setMsg(r.ok ? { ok: true, text: r.data.message } : { ok: false, text: r.message });
    if (r.ok) setD((x) => (x ? { ...x, docs: r.data.docs } : x));
  }
  async function removeDoc(doc: Slide) {
    if (!confirm(`删掉「${doc.title}」？${doc.isPublic ? '这份还公开着，删了小程序里马上看不到。' : ''}删了不能恢复。`)) return;
    setBusy(true);
    const r = await api<Data & { message: string }>(`/api/v1/staff/events/${eventId}/slides`, { body: { docId: doc.id, remove: true, force: true } });
    setBusy(false);
    setMsg(r.ok ? { ok: true, text: r.data.message } : { ok: false, text: r.message });
    if (r.ok) setD((x) => (x ? { ...x, docs: r.data.docs } : x));
  }
  async function change(doc: Slide, patch: { isPublic?: boolean; audience?: 'all' | 'members' }) {
    setBusy(true);
    const r = await api<Data & { message: string }>(`/api/v1/staff/events/${eventId}/slides`, { body: { docId: doc.id, ...patch } });
    setBusy(false);
    setMsg(r.ok ? { ok: true, text: r.data.message } : { ok: false, text: r.message });
    if (r.ok) setD((x) => (x ? { ...x, docs: r.data.docs } : x));
  }
  async function skip() {
    setBusy(true);
    const r = await api<{ message: string }>(`/api/v1/staff/events/${eventId}/slides`, { body: { skip: true } });
    setBusy(false);
    setMsg(r.ok ? { ok: true, text: r.data.message } : { ok: false, text: r.message });
    if (r.ok) load();
  }

  return (
    <div ref={box} id="slides" style={{ scrollMarginTop: 140 }}>
      <h2 className={styles.h2}>讲座课件</h2>
      <div className={styles.card} style={focus ? { outline: '3px solid #E3C57A', outlineOffset: 2 } : undefined}>
        <p className={styles.small} style={{ marginTop: 0 }}>
          传上来大家就能在小程序里翻看、下载、转发（转发卡片标题「课件｜讲座名」），看板自动出「讲座课件已上传 · 可下载」。
          <strong>只收 PDF</strong>：PPT 请先另存为 PDF 再传（Mac 上用桌面的『双击我_PPT转PDF』）。系统会做一份手机版（压图，10MB 以内）、最后加一页「扫码下载本场课件」，原稿留给电脑下载。
        </p>
        {msg && <p className={msg.ok ? styles.success : styles.error}>{msg.text}</p>}
        {d === null ? <p className={styles.small}>正在读取…</p> : null}
        {d && !d.docs.length && <p className={styles.small}>这场还没挂课件。{d.event.skipped ? '（已标「这场没有课件」，工作台不再提醒）' : ''}</p>}
        <div className={styles.btnRow} style={{ margin: '4px 0 10px' }}>
          <label className={styles.btn} style={{ cursor: busy || running || (d?.docs.length ?? 0) >= MAX ? 'default' : 'pointer', opacity: busy || running || (d?.docs.length ?? 0) >= MAX ? 0.6 : 1 }}>
            {running ? '正在传…' : (d?.docs.length ?? 0) >= MAX ? `已满 ${MAX} 份` : d?.docs.length ? '再传一份课件（PDF，可一次多选）' : '传课件（PDF，可一次多选）'}
            <input type="file" multiple accept="application/pdf,.pdf,.ppt,.pptx" hidden disabled={busy || running || (d?.docs.length ?? 0) >= MAX} onChange={(e) => { const fl = Array.from(e.target.files ?? []); e.target.value = ''; void sendMany(fl); }} />
          </label>
          <label className={styles.small} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <input type="checkbox" checked={membersOnly} onChange={(e) => setMembersOnly(e.target.checked)} /> 这次传的仅会员看完整版（不勾 = 所有人能看能下；先勾再选文件）
          </label>
          <label className={styles.small} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <input type="checkbox" checked={holdBack} onChange={(e) => setHoldBack(e.target.checked)} /> 这次传的先不公开（不勾 = 传完直接在小程序里显示）
          </label>
          {d && !d.docs.length && d.event.ended && !d.event.skipped && <button className={`${styles.btn} ${styles.btnQuiet}`} disabled={busy} onClick={skip}>这场没有课件</button>}
        </div>
        {ups.map((up) => (
          <div key={up.key} role="status" aria-live="polite" style={{ marginTop: 10 }}>
            <p className={styles.small} style={{ margin: '0 0 4px' }}>{up.name}</p>
            {(up.phase === 'uploading' || up.phase === 'processing') && (
              <div style={{ height: 10, borderRadius: 5, background: 'rgba(255,255,255,0.12)', overflow: 'hidden' }}>
                <div style={{ width: `${up.phase === 'processing' ? 100 : Math.max(3, up.pct)}%`, height: '100%', background: 'var(--gold)', transition: 'width .3s' }} />
              </div>
            )}
            <p className={up.phase === 'error' ? styles.error : up.phase === 'done' ? styles.success : styles.small} style={{ margin: '6px 0 0' }}>{up.text}</p>
            {up.phase === 'error' && up.retry && (
              <button type="button" className={`${styles.btn} ${styles.btnGhost}`} style={{ marginTop: 6 }} disabled={busy} onClick={() => retry(up.key)}>再试一次</button>
            )}
          </div>
        ))}
        {d && d.docs.length > 0 && <p className={styles.small} style={{ margin: '0 0 4px' }}>这场已有 {d.docs.length} 份（最多 {MAX} 份），小程序里按下面的顺序列出。</p>}
        {d?.docs.map((x, i) => (
          <div key={x.id} style={{ borderTop: '1px solid rgba(255,255,255,0.12)', padding: '8px 0' }}>
            <p className={styles.cardTitle} style={{ margin: '0 0 4px' }}>
              {i + 1}. {x.title} <span className={styles.small}>{x.isPublic ? `· 已公开 · ${x.audience === 'members' ? '仅会员看完整版' : '所有人能看能下'}` : '· 已撤回：小程序里看不到（只有后台看得到）'}</span>
            </p>
            <p className={styles.small} style={{ margin: '0 0 6px' }}>
              {x.pageCount} 页{x.pdfBytes ? ` · 手机版 ${mb(x.pdfBytes)}` : ''}{x.fullBytes ? ` · 原稿 ${mb(x.fullBytes)}` : ''}
            </p>
            {x.redFlags.length > 0 && <p className={styles.notice}>可能影响小程序审核的字样：{x.redFlags.map((f) => `第 ${f.page} 页（${f.words.join('、')}）`).join('；')}</p>}
            {x.textReadable === false && <p className={styles.small}>这份是图片做的 PDF，系统读不到字，请自己翻一遍有没有金额、会费、收款方式、收益承诺。</p>}
            <div className={styles.btnRow}>
              {x.qrUrl && <a className={`${styles.btn} ${styles.btnGhost}`} href={x.qrUrl} download>下载小程序码</a>}
              {x.pdfUrl && <a className={`${styles.btn} ${styles.btnQuiet}`} href={x.pdfUrl} target="_blank" rel="noreferrer">看手机版 PDF</a>}
              {x.fullUrl && <a className={`${styles.btn} ${styles.btnQuiet}`} href={x.fullUrl} target="_blank" rel="noreferrer">下载原稿</a>}
              <label className={styles.small} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <input type="checkbox" disabled={busy} checked={x.audience === 'members'} onChange={(e) => change(x, { audience: e.target.checked ? 'members' : 'all' })} /> 仅会员看完整版
              </label>
              <button className={`${styles.btn} ${styles.btnQuiet}`} disabled={busy} onClick={() => change(x, { isPublic: !x.isPublic })}>{x.isPublic ? '撤回（先不公开）' : '公开'}</button>
              <button className={`${styles.btn} ${styles.btnQuiet}`} disabled={busy || i === 0} onClick={() => move(x, 'up')}>上移</button>
              <button className={`${styles.btn} ${styles.btnQuiet}`} disabled={busy || i === d.docs.length - 1} onClick={() => move(x, 'down')}>下移</button>
              <button className={`${styles.btn} ${styles.btnQuiet}`} style={{ color: '#E57373', marginLeft: 12 }} disabled={busy} onClick={() => removeDoc(x)}>删除</button>
            </div>
          </div>
        ))}
        <p className={styles.small} style={{ marginBottom: 0 }}>选好 PDF 就自动开始传（一次可以多选几个，按住 ⌘ / Ctrl 点；一场最多 10 份），传完直接在小程序里显示（要先不公开就勾上面那一项）。传完以后这里一直有「再传一份」，之后补传用。「课件上传后通知我」：第一份公开时通知一次，同一场后来补传的不再另发（通知里点进去能看到这场全部课件）。小程序 1.7.2 起，讲座现场也能用手机传：工作台 › 这场活动 › 传课件（从微信聊天记录里选 PDF）。</p>
      </div>
    </div>
  );
}
