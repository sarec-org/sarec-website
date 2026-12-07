'use client';
/**
 * 会员风采页「会员企业名录」（指令 148）：小程序 1.7.3 会员企业名录里，本人同意在官网展示（web_visible）的公司。
 * 没有人同意时整块不出（也不出入口）——现在小程序还没有这个勾选项，所以上线后这里先是空的，等以后登记页加了勾选再自然出现。
 * 数据：/api/v1/directory/web。不出现电话、价格；联系人请到小程序名录里看名片。
 */
import s from './site.module.css';
import { useJson } from './shared';

type Item = { id: string; company: string; logoUrl: string | null; tagline: string | null; categoryLabel: string; areas: string[] };

export function WebDirectory() {
  const d = useJson<{ items: Item[] }>('/api/v1/directory/web');
  const items = d ? d.items : [];
  if (!items.length) return null;
  return (
    <section id="member-companies" className={s.block} aria-labelledby="web-dir">
      <div className={`${s.wrap} ${s.section}`}>
        <p className={s.eb}>MEMBER COMPANIES · 会员企业名录</p>
        <h2 id="web-dir" className={s.h2}>会员企业名录</h2>
        <p className={s.lede}>商会会员的公司（律师、会计、贷款、保险、地产经纪、设计、建筑等），经本人同意在官网展示。联系方式请在 SAREC 小程序「会员企业」里查看名片。</p>
        <div className={s.dir}>
          {items.map((it) => (
            <div key={it.id} className={s.dirItem}>
              {it.logoUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={it.logoUrl} alt="" className={s.dirLogo} loading="lazy" />
              ) : null}
              <div>
                <p className={s.dirCat}>{it.categoryLabel}</p>
                <h3 className={s.dirName}>{it.company}</h3>
                {it.tagline && <p className={s.dirLine}>{it.tagline}</p>}
                {it.areas.length > 0 && <p className={s.dirLine}>服务地区：{it.areas.join('、')}</p>}
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
