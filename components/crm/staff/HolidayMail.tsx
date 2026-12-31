'use client';
/**
 * 节日祝福邮件后台（指令 171；只有管理员；页面在 app/zh/staff/holiday-mail）：节日当天洛杉矶时间 9 点，自动给邮件通讯的全部收件人发一封祝福（商会公司版祝福图 ＋ 称呼 ＋ 两三句祝福）。
 * - 总开关（默认关；关着一封都不发，只有「先发给我自己看一封」能用）
 * - 每个节日的开关（默认开：元旦、春节、元宵、端午、中秋、独立日、感恩节、圣诞）
 * - 这一次：祝福图、邮件预览、收件人数、改文字、先发给我自己看一封；发过之后看送达 / 退信
 * 规则见 lib/crm/holidayMail.ts。
 */
import { useCallback, useEffect, useState } from 'react';
import styles from '@/components/crm/crm.module.css';
import { api } from '@/components/crm/client';
import { Toast } from '@/components/crm/staff/ugcShared';

type Stats = { year: number; total: number; sent: number; failed: number; skipped: number; delivered: number; bounced: number; complained: number };
type Fest = {
  key: string; name: string; kind: string; next: string | null; days: number | null; on: boolean; defaultOn: boolean;
  subject: string; body: string; custom: boolean; image: string | null;
  lastTest: { at: string; to: string } | null; lastRun: { year: number; at: string; result: string } | null; stats: Stats | null;
};
type Quota = { leftToday: number | null; leftMonth: number | null; daily: number; monthly: number };
export type Data = {
  today: string; live: boolean; quota: Quota; recipients: number; salutes?: { name: string; title: string | null; line: string; kind: string }[]; selected: string | null; festivals: Fest[];
  preview: { key: string; subject: string; html: string } | null; me: string; sendHour: number;
};
type Msg = { ok: boolean; text: string } | null;

const when = (iso: string) => new Intl.DateTimeFormat('zh-CN', { timeZone: 'America/Los_Angeles', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso));
const left = (n: number | null) => (n == null ? '不限' : `${n} 封`);

/** initial：只给静态截图用（不请求接口） */
export function HolidayMail({ initial }: { initial?: Data } = {}) {
  const [d, setD] = useState<Data | null>(initial ?? null);
  const [key, setKey] = useState<string | null>(initial?.selected ?? null);
  const [msg, setMsg] = useState<Msg>(null);
  const [busy, setBusy] = useState('');
  const first = initial?.festivals.find((x) => x.key === initial.selected);
  const [subject, setSubject] = useState(first?.subject ?? '');
  const [bodyText, setBodyText] = useState(first?.body ?? '');
  const closeMsg = useCallback(() => setMsg(null), []);

  const load = useCallback(async (k: string | null) => {
    const r = await api<Data>(`/api/v1/staff/holiday-mail${k ? `?key=${encodeURIComponent(k)}` : ''}`);
    if (!r.ok) { setMsg({ ok: false, text: r.message }); return; }
    setD(r.data);
    const f = r.data.festivals.find((x) => x.key === r.data.selected);
    setKey(r.data.selected);
    setSubject(f?.subject ?? '');
    setBodyText(f?.body ?? '');
  }, []);
  useEffect(() => { if (!initial) load(null); }, [load, initial]);

  async function post(body: Record<string, unknown>, tag: string) {
    setBusy(tag);
    const r = await api<{ message: string }>('/api/v1/staff/holiday-mail', { body });
    setBusy('');
    setMsg(r.ok ? { ok: true, text: r.data.message } : { ok: false, text: r.message });
    if (r.ok) await load(key);
    return r.ok;
  }

  if (!d) return <><Toast m={msg} onClose={closeMsg} /><p className={styles.muted}>正在加载…</p></>;
  const f = d.festivals.find((x) => x.key === key) ?? null;
  const upcoming = [...d.festivals].filter((x) => x.next && (x.days ?? -1) >= 0).sort((a, b) => (a.days ?? 0) - (b.days ?? 0));
  const others = d.festivals.filter((x) => !upcoming.includes(x));
  const changed = !!f && (subject !== f.subject || bodyText !== f.body);
  const needed = d.recipients;
  const quotaShort = d.quota.leftToday != null && d.quota.leftMonth != null && needed > Math.min(d.quota.leftToday, d.quota.leftMonth);

  return (
    <>
      <Toast m={msg} onClose={closeMsg} />
      <p className={styles.lead}>节日当天洛杉矶时间 {d.sendHour} 点，自动给邮件通讯的全部收件人发一封节日祝福：商会祝福图（商会徽章 ＋「中美房地产商会 敬贺」）＋ 称呼 ＋ 两三句祝福，页脚带一键退订和商会地址。不放报名、价格、付款和链接。每个节日每人最多一封。</p>

      {/* 总开关 */}
      <div className={`${styles.card} ${d.live ? '' : styles.cardGold}`}>
        <p className={styles.cardTitle}>
          总开关：{d.live ? '已打开' : '关着'}
          <span className={`${styles.badge} ${d.live ? styles.badgeGreen : styles.badgeMuted}`}>{d.live ? '会自动发' : '一封都不发'}</span>
        </p>
        <p className={styles.small} style={{ margin: '0 0 8px' }}>
          {d.live ? `打开了的节日，当天 ${d.sendHour} 点会自动发给 ${d.recipients} 人。` : `关着的时候，除了下面「先发给我自己看一封」，一封都不会发出去。打开后，下面打开了的节日当天 ${d.sendHour} 点自动发。`}
          现在收件人 {d.recipients} 人（验证过邮箱、没退订、没退信）。发信额度：今天还能发 {left(d.quota.leftToday)}，本月还能发 {left(d.quota.leftMonth)}。
        </p>
        {quotaShort && <p className={styles.error} style={{ margin: '0 0 8px' }}>额度不够：一次要发 {needed} 封，比今天 / 本月剩下的多。到时候会整次不发并提醒您。请升级 Resend 套餐后在「邮件通讯」里改额度。</p>}
        <div className={styles.btnRow}>
          {d.live ? (
            <button className={`${styles.btn} ${styles.btnGhost}`} disabled={!!busy} onClick={() => post({ action: 'live', on: false }, 'live')}>关闭总开关</button>
          ) : (
            <button className={styles.btn} disabled={!!busy} onClick={() => { if (window.confirm(`打开后，打开了的节日当天洛杉矶时间 ${d.sendHour} 点会自动发给 ${d.recipients} 人。确定打开？`)) post({ action: 'live', on: true }, 'live'); }}>打开总开关</button>
          )}
        </div>
      </div>

      {/* 这一次 */}
      {f && (
        <>
          <h2 className={styles.h}>这一次：{f.name}{f.next ? ` · ${f.next}` : ''}{f.days === 0 ? '（今天）' : f.days != null && f.days > 0 ? `（还有 ${f.days} 天）` : ''}</h2>
          <div className={styles.card}>
            <p className={styles.cardTitle}>
              {f.name}：{!f.on ? '不发' : !f.image ? '没有祝福图，不会发' : d.live ? '会发' : '暂不发送'}
              <span className={`${styles.badge} ${f.on ? styles.badgeGreen : styles.badgeMuted}`}>{f.on ? '这个节日开着' : '这个节日关着'}</span>
            </p>
            {f.on && f.image && !d.live && <p className={styles.small} style={{ margin: '0 0 8px' }}>节日开关已开；打开上面的总开关后才会发送。</p>}
            {/* 先发给我自己看一封：放在节日标题下面，首屏就能看到（ChatGPT 东哥视角 r1） */}
            {f.image && (
              <div style={{ margin: '4px 0 12px' }}>
                <div className={styles.btnRow}>
                  <button className={styles.btn} disabled={!!busy || changed} onClick={() => post({ action: 'test', key: f.key }, 'test')}>{busy === 'test' ? '正在发…' : '先发给我自己看一封'}</button>
                </div>
                <p className={styles.small} style={{ margin: '4px 0 0' }}>
                  {changed ? '文字改了还没保存，先保存再发给自己看。' : `只发到您自己的邮箱 ${d.me}；总开关关着也能发，不占这个节日的名额。`}
                  {f.lastTest ? ` 上次发给自己：${when(f.lastTest.at)}（${f.lastTest.to}）。` : ''}
                </p>
              </div>
            )}
            <p className={styles.small} style={{ margin: '0 0 8px' }}>收件人 {d.recipients} 人 · 发送时间：{f.next ?? '（日期表里没有以后的日期）'} 洛杉矶时间 {d.sendHour}:00</p>
            {/* 每位收件人的称呼（指令 196-5）：发之前扫一眼 */}
            {!!d.salutes?.length && (
              <details style={{ margin: '0 0 12px' }}>
                <summary className={styles.small} style={{ cursor: 'pointer', fontWeight: 700 }}>看每位收件人的称呼（{d.salutes.length} 人）</summary>
                <p className={styles.small} style={{ margin: '6px 0' }}>中文名只用姓，称「总」；名片职务栏写的是会长、律师、医生、教授、博士、会计师的，称职务；英文名、分不清姓的用全名；没有名字的称「朋友」。</p>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  {d.salutes.map((x, i) => (
                    <div key={i} className={styles.small} style={{ display: 'flex', flexWrap: 'wrap', gap: '2px 10px', padding: '6px 0', borderBottom: '1px solid rgba(201,165,104,0.2)' }}>
                      <span style={{ fontWeight: 700 }}>{x.line}</span>
                      <span>{x.name}{x.title ? ` · 名片职务：${x.title}` : ''} · {x.kind}</span>
                    </div>
                  ))}
                </div>
              </details>
            )}
            <div className={styles.btnRow} style={{ marginBottom: 12 }}>
              <button className={`${styles.btn} ${f.on ? styles.btnGhost : ''}`} disabled={!!busy} onClick={() => post({ action: 'switch', key: f.key, on: !f.on }, 'sw' + f.key)}>{f.on ? `关掉「${f.name}」` : `打开「${f.name}」`}</button>
            </div>

            {!f.image ? (
              <p className={styles.error}>这个节日还没有上架的祝福图，到时候不会发。请先在「海报模板」里给它的祝福分类上架一张。</p>
            ) : (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, alignItems: 'flex-start' }}>
                <div style={{ flex: '1 1 320px', minWidth: 0 }}>
                  <p className={styles.label}>邮件预览（称呼按您自己的名字和名片职务算；每个人按各自的名字算，见上面「看每位收件人的称呼」）</p>
                  <p className={styles.small} style={{ margin: '0 0 6px' }}>标题：{d.preview?.key === f.key ? d.preview.subject : f.subject}</p>
                  {d.preview?.key === f.key && (
                    <iframe title="邮件预览" srcDoc={d.preview.html} style={{ width: '100%', height: 760, border: '1px solid #E6E0D4', borderRadius: 8, background: '#F4F1EA' }} />
                  )}
                </div>
                <div style={{ flex: '1 1 300px', minWidth: 0 }}>
                  <label className={styles.label} htmlFor="hm-subject">邮件标题（最多 40 字）</label>
                  <input id="hm-subject" className={styles.input} value={subject} maxLength={40} onChange={(e) => setSubject(e.target.value)} />
                  <label className={styles.label} htmlFor="hm-body">正文（第一行是称呼，发信时自动换成「尊敬的王总：您好！」这种；下面两三句祝福，最多 400 字）</label>
                  <textarea id="hm-body" className={styles.textarea} rows={7} value={bodyText} maxLength={400} onChange={(e) => setBodyText(e.target.value)} />
                  <p className={styles.small}>不能写报名、价格、付款和链接，保存时会检查。{f.custom ? '现在用的是改过的文字。' : '现在用的是默认文字。'}</p>
                  <div className={styles.btnRow}>
                    <button className={styles.btn} disabled={!!busy || !changed} onClick={() => post({ action: 'text', key: f.key, subject, body: bodyText }, 'tx')}>{busy === 'tx' ? '正在保存…' : changed ? '保存文字' : '文字没改动'}</button>
                    {f.custom && <button className={`${styles.btn} ${styles.btnQuiet}`} disabled={!!busy} onClick={() => { if (window.confirm('恢复成默认文字？')) post({ action: 'text', key: f.key, subject: '', body: '' }, 'tx'); }}>恢复默认文字</button>}
                  </div>

                  <p className={styles.label} style={{ marginTop: 16 }}>发送结果</p>
                  {f.stats ? (
                    <p className={styles.small} style={{ margin: 0 }}>
                      {f.stats.year} 年：发出 {f.stats.sent} 封 · 送达 {f.stats.delivered} · 退信 {f.stats.bounced} · 投诉 {f.stats.complained}
                      {f.stats.failed ? ` · 没发出去 ${f.stats.failed}` : ''}{f.stats.skipped ? ` · 临时退订没发 ${f.stats.skipped}` : ''}
                    </p>
                  ) : (
                    <p className={styles.small} style={{ margin: 0 }}>还没发过。发过之后这里显示送达和退信几封（邮件服务回传，可能晚几分钟）。</p>
                  )}
                  {f.lastRun && <p className={styles.small} style={{ margin: '4px 0 0' }}>上次自动运行：{when(f.lastRun.at)} · {f.lastRun.result}</p>}
                </div>
              </div>
            )}
          </div>
        </>
      )}

      {/* 全部节日 */}
      <h2 className={styles.h}>每个节日开不开（按日期，最近的在前）</h2>
      <p className={styles.small}>点「看这个」在上面看它的祝福图、邮件和发送结果。节日日期在「节日日期表」里改。</p>
      {/* 一行一个节日：手机上也不用左右滑（ChatGPT 东哥视角 r2） */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {[...upcoming, ...others].map((x) => {
          const cur = x.key === key;
          return (
            <div key={x.key} className={styles.card} style={{ margin: 0, padding: '12px 14px', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px 12px', ...(cur ? { background: 'rgba(201,165,104,0.16)', boxShadow: 'inset 4px 0 0 #C9A568' } : {}) }}>
              <div style={{ flex: '1 1 160px', minWidth: 0 }}>
                <span style={{ fontWeight: 700 }}>{x.name}</span>
                <span className={styles.small}>　{x.next ?? '日期表里没有以后的日期'}</span>
                {!x.image && <span className={`${styles.badge} ${styles.badgeRed}`}>没有祝福图</span>}
                {x.on !== x.defaultOn && <span className={styles.small}>　默认{x.defaultOn ? '开' : '关'}</span>}
              </div>
              <div className={styles.btnRow} style={{ margin: 0, flex: '0 0 auto' }}>
                <button className={`${styles.btn} ${styles.btnSmall} ${x.on ? '' : styles.btnGhost}`} disabled={!!busy} aria-pressed={x.on}
                  onClick={() => post({ action: 'switch', key: x.key, on: !x.on }, 'sw' + x.key)}>{x.on ? '开着（点一下关）' : '关着（点一下开）'}</button>
                {cur ? <span className={styles.small} style={{ color: '#E8C98A', fontWeight: 700, alignSelf: 'center', padding: '0 8px' }}>正在看</span> : (
                  <button className={`${styles.btn} ${styles.btnQuiet} ${styles.btnSmall}`} onClick={() => load(x.key)}>看这个</button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </>
  );
}
