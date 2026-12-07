'use client';
/**
 * 网站个人页（活动相册 /zh/album、电子名片 /zh/card）共用的小工具：打点、日期、商会微信弹层。
 * 指令 148：原来放在 HomeDesk.tsx（1.2 首页服务台）里；首页服务台拿掉后，把这几样单独留下。
 */
import { useEffect } from 'react';
import s from './desk.module.css';

const TZ = 'America/Los_Angeles';
const WEEK = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
function parts(iso: string) {
  const d = new Date(iso);
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: TZ, month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false, weekday: 'short' }).formatToParts(d).map((x) => [x.type, x.value]));
  const wd = new Date(d.toLocaleString('en-US', { timeZone: TZ })).getDay();
  return { m: p.month, d: p.day, hm: `${p.hour === '24' ? '00' : p.hour}:${p.minute}`, wd: WEEK[wd] };
}
export const dayLabel = (iso: string) => { const p = parts(iso); return `${p.m} 月 ${p.d} 日`; };

// ── 打点（网站）：匿名访客 id 存本机 ─────────────────────────────────────
function visitorId(): string {
  try {
    let v = localStorage.getItem('sarec_vid');
    if (!v) { v = Math.random().toString(36).slice(2) + Date.now().toString(36); localStorage.setItem('sarec_vid', v); }
    return v;
  } catch { return ''; }
}
export function trackWeb(name: string, target?: string, extra: { channel?: string; ref?: string | null } = {}) {
  try {
    const body = JSON.stringify({ client: 'web', visitor: visitorId() || undefined, items: [{ name, target, ...extra }] });
    if (navigator.sendBeacon) navigator.sendBeacon('/api/v1/track', new Blob([body], { type: 'application/json' }));
    else fetch('/api/v1/track', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, keepalive: true }).catch(() => undefined);
  } catch { /* 打点失败不影响使用 */ }
}

// ── 商会微信二维码弹层（页面内，不用系统对话框）─────────────────────────────
export function WechatSheet({ qr, onClose }: { qr: string | null; onClose: () => void }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div className={s.sheetMask} onClick={onClose} role="presentation">
      <div className={s.sheet} role="dialog" aria-modal="true" aria-label="加商会微信" onClick={(e) => e.stopPropagation()}>
        <p className={s.serif} style={{ fontSize: 17, color: 'var(--ivory)' }}>加商会微信</p>
        {qr ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={qr} alt="商会微信二维码" className={`${s.qr} ${s.qrBig}`} />
        ) : (
          <p>二维码更新中，请发邮件到 info@sinoamericanrec.org 或致电商会。</p>
        )}
        <p>用微信扫一扫添加。活动变动第一时间通知，有项目也可以直接聊。</p>
        <button className={s.ghost} onClick={onClose}>关闭</button>
      </div>
    </div>
  );
}

