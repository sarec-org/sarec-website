'use client';
/**
 * 指令 151：首页往下滑时顶部导航不能消失。
 * 首页电脑版导航原来是 Hero 里的绝对定位（11/4 原样），一滑就跟着 Hero 走掉。
 * 这里只在滑过 40px 后给 <html> 加 data-nav-pinned，CSS 把导航固定在顶上、变窄、加深色底。
 */
import { useEffect } from 'react';

export function NavPin() {
  useEffect(() => {
    const el = document.documentElement;
    const on = () => {
      if (window.scrollY > 40) el.setAttribute('data-nav-pinned', '');
      else el.removeAttribute('data-nav-pinned');
    };
    on();
    window.addEventListener('scroll', on, { passive: true });
    return () => {
      window.removeEventListener('scroll', on);
      el.removeAttribute('data-nav-pinned');
    };
  }, []);
  return null;
}
