'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import styles from './InternalNav.module.css';
import { MobileNav } from './MobileNav';
import { SITE_NAV } from './siteNav';
import { ContactButton, MeLink } from './NavExtras';

// 一级导航（指令 148）：和 HeroV3B / MobileNav 共用 siteNav.ts；右侧「联系 · 微信咨询」+ 行动按钮 [加入商会]。
const MENU = SITE_NAV;

export function InternalNav() {
  const [menuOpen, setMenuOpen] = useState(false);
  const pathname = usePathname();

  const isActive = (href: string) =>
    typeof pathname === 'string' &&
    (pathname === href || pathname.startsWith(`${href}/`));

  const close = () => setMenuOpen(false);

  // Close mobile menu on route change
  useEffect(() => {
    setMenuOpen(false);
  }, [pathname]);

  return (
    <>
      {/* 移动端统一导航(桌面端 display:none;下方 header 在移动端隐藏) */}
      <MobileNav variant="header" />

      <header className={styles.header}>
        {/* Util bar */}
        <div className={styles.utilBar}>
          <div className={styles.utilBarLeft}>
            <span>
              <span className={styles.liveDot} aria-hidden="true" />
              Los Angeles
            </span>
            <span>Sino-American Real Estate Chamber</span>
          </div>
          <div className={styles.utilBarRight}>
            {/* 指令 148：「我的」只在登录后出现在这条细栏 */}
            <MeLink />
          </div>
        </div>

        {/* Main nav */}
        <nav className={styles.nav} aria-label="主导航">
          <Link href="/zh" className={styles.brand} onClick={close}>
            <span className={styles.brandMark}>SAREC</span>
            <span className={styles.brandSub}>中美房地产商会</span>
          </Link>

          <ul className={styles.navMenu}>
            {MENU.map((item) => (
              <li key={item.href}>
                <Link
                  href={item.href}
                  className={isActive(item.href) ? styles.navItemActive : ''}
                >
                  {item.label}
                </Link>
              </li>
            ))}
          </ul>

          <div className={styles.navRight}>
            <button
              type="button"
              className={`${styles.hamburger} ${
                menuOpen ? styles.hamburgerOpen : ''
              }`}
              onClick={() => setMenuOpen((v) => !v)}
              aria-label={menuOpen ? '关闭菜单' : '打开菜单'}
              aria-expanded={menuOpen}
              aria-controls="internal-nav-mobile-panel"
            >
              <span />
              <span />
              <span />
            </button>
            <ContactButton className={styles.contactLink} />
            <Link href="/zh/join" className={styles.cta} onClick={close}>
              加入商会
            </Link>
          </div>
        </nav>
      </header>

      {/* Mobile overlay backdrop */}
      <div
        className={`${styles.mobileOverlay} ${
          menuOpen ? styles.mobileOverlayOpen : ''
        }`}
        onClick={close}
        aria-hidden="true"
      />

      {/* Mobile slide-in panel */}
      <aside
        id="internal-nav-mobile-panel"
        className={`${styles.mobilePanel} ${
          menuOpen ? styles.mobilePanelOpen : ''
        }`}
        aria-hidden={!menuOpen}
        aria-label="移动菜单"
      >
        <ul className={styles.mobileMenu}>
          {MENU.map((item) => (
            <li key={item.href}>
              <Link
                href={item.href}
                onClick={close}
                className={isActive(item.href) ? styles.navItemActive : ''}
              >
                {item.label}
              </Link>
            </li>
          ))}
        </ul>
      </aside>
    </>
  );
}
