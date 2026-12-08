'use client';
/**
 * 官网导航的两个小件（指令 148）：
 * - MeLink：只在登录后显示「我的」（读不含身份信息的标记 cookie sarec_li，不调接口）。
 * - ContactButton：「联系 · 微信咨询」——点开一个网站样式的浮层：商会微信二维码（点开时才去取）、电话、邮箱、去联系页。
 */
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { site } from '@/lib/content';
import s from './NavExtras.module.css';

export function useLoggedIn() {
  const [on, setOn] = useState(false);
  useEffect(() => {
    try {
      setOn(/(?:^|;\s*)sarec_li=1(?:;|$)/.test(document.cookie));
    } catch {
      setOn(false);
    }
  }, []);
  return on;
}

export function MeLink({ className }: { className?: string }) {
  const on = useLoggedIn();
  if (!on) return null;
  return (
    <Link href="/zh/me" className={className ?? s.me}>
      我的
    </Link>
  );
}

export function ContactButton({ className, label = '联系 · 微信咨询', onOpen }: { className?: string; label?: string; onOpen?: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className={className ?? s.contact} onClick={() => { onOpen?.(); setOpen(true); }} aria-haspopup="dialog">
        {label}
      </button>
      {/* 挂到 body 上：在手机抽屉里点开时不被抽屉框住 */}
      {open && typeof document !== 'undefined' && createPortal(<ContactSheet onClose={() => setOpen(false)} />, document.body)}
    </>
  );
}

function ContactSheet({ onClose }: { onClose: () => void }) {
  const [qr, setQr] = useState<string | null | undefined>(undefined);
  const close = useCallback(() => onClose(), [onClose]);
  useEffect(() => {
    let alive = true;
    fetch('/api/v1/meta?p=home', { credentials: 'same-origin', cache: 'no-store' })
      .then((r) => r.json())
      .then((j) => alive && setQr(j?.ok ? (j.wechatQr as string | null) : null))
      .catch(() => alive && setQr(null));
    const k = (e: KeyboardEvent) => e.key === 'Escape' && close();
    window.addEventListener('keydown', k);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      alive = false;
      window.removeEventListener('keydown', k);
      document.body.style.overflow = prev;
    };
  }, [close]);
  const tel = site.phone.replace(/[^\d+]/g, '');
  return (
    <div className={s.mask} onClick={close} role="presentation">
      <div className={s.sheet} role="dialog" aria-modal="true" aria-label="联系商会" onClick={(e) => e.stopPropagation()}>
        <button type="button" className={s.close} onClick={close} aria-label="关闭">
          <svg width="18" height="18" viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M4 4l12 12M16 4L4 16" stroke="currentColor" strokeWidth="1.5" /></svg>
        </button>
        <p className={s.eyebrow}>CONTACT · 联系商会</p>
        <h2 className={s.title}>微信咨询</h2>
        <div className={s.body}>
          <div className={s.qrBox}>
            {qr === undefined ? (
              <span className={s.qrHint}>二维码加载中…</span>
            ) : qr ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={qr} alt="商会微信二维码" className={s.qr} />
            ) : (
              <span className={s.qrHint}>二维码更新中，请先电话或邮件联系</span>
            )}
          </div>
          <div className={s.lines}>
            <p className={s.hint}>微信扫一扫添加商会。活动、课程、入会、项目合作都可以直接问。</p>
            <dl className={s.dl}>
              <dt>电话</dt>
              <dd><a href={`tel:${tel}`}>{site.phone}</a></dd>
              <dt>邮箱</dt>
              <dd><a href={`mailto:${site.email}`}>{site.email}</a></dd>
            </dl>
            <Link href="/zh/contact" className={s.more} onClick={close}>
              预约 30 分钟沟通 →
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}

/** 联系页最上面一行：电话、邮箱、微信咨询（指令 148 审查意见） */
export function ContactQuick() {
  const tel = site.phone.replace(/[^\d+]/g, '');
  return (
    <div className={s.quick}>
      <a href={`tel:${tel}`} className={s.quickItem}><span>电话</span>{site.phone}</a>
      <a href={`mailto:${site.email}`} className={s.quickItem}><span>邮箱</span>{site.email}</a>
      <a href={`https://maps.google.com/?q=${encodeURIComponent(site.address)}`} target="_blank" rel="noopener noreferrer" className={s.quickItem}><span>地址</span>{site.address}</a>
      <ContactButton className={s.quickBtn} label="微信咨询 · 扫码加商会微信" />
    </div>
  );
}
