'use client';
/**
 * 官网公开页区块的小工具（指令 148）：取数、日期、课件下载按钮。
 * 数据都走现成的公开接口（/api/v1/events、/api/v1/docs/*、/api/v1/courses），和小程序同一份数据；样式是网站自己的。
 */
import { useEffect, useState, type ReactNode } from 'react';
import s from './site.module.css';

/** GET 一个公开接口；null = 还在取，false = 取失败（页面那一块就不出） */
export function useJson<T>(url: string | null): T | null | false {
  const [d, setD] = useState<T | null | false>(null);
  useEffect(() => {
    if (!url) return;
    let alive = true;
    fetch(url, { credentials: 'same-origin', cache: 'no-store' })
      .then((r) => r.json())
      .then((j) => alive && setD(j?.ok ? (j as T) : false))
      .catch(() => alive && setD(false));
    return () => {
      alive = false;
    };
  }, [url]);
  return d;
}

const WEEK = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
const WEEK_EN = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
export function dateParts(iso: string, tz = 'America/Los_Angeles') {
  const d = new Date(iso);
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
      .formatToParts(d)
      .map((x) => [x.type, x.value])
  );
  const wd = new Date(Date.UTC(+p.year, +p.month - 1, +p.day)).getUTCDay();
  return { y: p.year, m: p.month, d: p.day, hm: `${p.hour}:${p.minute}`, wd: WEEK[wd], wdEn: WEEK_EN[wd], md: `${p.month}.${p.day}`, ymd: `${p.year}.${p.month}.${p.day}`, cn: `${+p.month} 月 ${+p.day} 日` };
}
const TZ_ABBR: Record<string, string> = { 'America/Los_Angeles': 'PT', 'America/New_York': 'ET', 'Asia/Shanghai': '北京时间' };
export const tzAbbr = (tz: string) => TZ_ABBR[tz] ?? '';

/** 衬线大日期：12.18 ＋ 周五 / 14:00–16:30 PT */
export function BigDate({ startsAt, endsAt, tz = 'America/Los_Angeles', small }: { startsAt: string; endsAt?: string | null; tz?: string; small?: boolean }) {
  const a = dateParts(startsAt, tz);
  const b = endsAt ? dateParts(endsAt, tz) : null;
  return (
    <div className={`${s.date} ${small ? s.dateSm : ''}`}>
      <b>{a.md}</b>
      <i>
        {a.wd} {a.wdEn}
        <br />
        {a.hm}
        {b ? ` – ${b.hm}` : ''} {tzAbbr(tz)}
      </i>
    </div>
  );
}

type DocView = { pdfUrl: string | null; pdfFullUrl: string | null; locked: boolean; membersOnly: boolean };
/** 下载课件：点了再去取这份课件的 PDF 地址（会员专享且没登录会员的，提示登录） */
export function SlidesButton({ slug, label = '下载课件', solid }: { slug: string; label?: string; solid?: boolean }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<ReactNode>(null);
  async function go() {
    setBusy(true);
    setMsg(null);
    try {
      const r = await fetch(`/api/v1/docs/${encodeURIComponent(slug)}`, { credentials: 'same-origin', cache: 'no-store' }).then((x) => x.json());
      const doc = r?.ok ? (r.doc as DocView) : null;
      const url = doc ? doc.pdfFullUrl || doc.pdfUrl : null;
      if (!doc) setMsg('这份课件暂时打不开，请稍后再试');
      else if (!url && doc.locked)
        setMsg(
          <>
            会员专享课件，<a className={s.textLink} href={`/zh/signin?next=${encodeURIComponent(location.pathname)}`}>登录会员账号</a>后下载
          </>
        );
      else if (!url) setMsg('PDF 还在整理，请稍后再来');
      else {
        fetch(`/api/v1/docs/${encodeURIComponent(slug)}/track`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind: 'pdf', channel: 'web' }), keepalive: true }).catch(() => undefined);
        window.open(url, '_blank', 'noopener');
      }
    } catch {
      setMsg('网络不稳定，请再点一次');
    }
    setBusy(false);
  }
  return (
    <span>
      <button type="button" className={`${s.btn} ${s.btnSm} ${solid ? s.btnSolid : ''}`} onClick={go} disabled={busy}>
        {busy ? '正在打开…' : label}
      </button>
      {msg && <span className={s.msg} style={{ display: 'block' }}>{msg}</span>}
    </span>
  );
}

export const fileSize = (n: number | null) => (n ? (n > 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`) : '');
