'use client';
/**
 * 官网活动区块（指令 148），网站自己的样式：
 * - HomeUpcoming：首页大图下面一条「近期活动」横条。有公开的近期活动才出，没有整条不出（不再写「新的活动即将公布」）。
 * - EventsUpcoming：活动页「近期活动 · 在线报名」。没有就不出。
 * - EventsPast：活动页「往期活动」：每场点进回顾页；讲座有已公开的课件就能下载。没有就不出。
 * 数据：/api/v1/events（近期）、/api/v1/events?past=1（往期）、/api/v1/docs/lectures（课件状态）——都是现成的公开接口，不改它们。
 * 不显示报名人数、到场人数、名额数字。
 */
import Link from 'next/link';
import { useState } from 'react';
import s from './site.module.css';
import { BigDate, SlidesButton, dateParts, useJson } from './shared';

type Ev = {
  slug: string; title: string; summary: string | null; startsAt: string; endsAt: string | null; timezone: string;
  locationName: string | null; address: string | null; feeCents: number; coverUrl: string | null; registrationOpen: boolean; status: string; ended: boolean;
};
type Lecture = { eventSlug: string; status: 'ready' | 'pending' | 'none'; docs: { slug: string; title: string; pageCount: number; membersOnly: boolean }[] };

const fee = (c: number) => (c > 0 ? `$${(c / 100).toFixed(c % 100 ? 2 : 0)}` : '免费');
const place = (e: Ev) => [e.locationName, e.address].filter(Boolean).join(' · ');

export function HomeUpcoming() {
  const d = useJson<{ events: Ev[] }>('/api/v1/events');
  const list = d ? d.events.filter((e) => !e.ended).slice(0, 2) : [];
  // 审查意见：没有近期活动时不让这一条消失——改出最近一场往期（看回顾 / 下载课件）
  const past = useJson<{ events: Ev[] }>(d && !list.length ? '/api/v1/events?past=1' : null);
  const lec = useJson<{ lectures: Lecture[] }>(d && !list.length ? '/api/v1/docs/lectures' : null);
  if (!list.length) {
    const last = past ? past.events[0] : null;
    if (!last) return null;
    const l = lec ? lec.lectures.find((x) => x.eventSlug === last.slug) : null;
    const doc = l?.status === 'ready' ? l.docs[0] : null;
    return (
      <section className={s.strip} aria-labelledby="home-recent">
        <div className={s.wrap}>
          <div className={s.stripRow}>
            <div>
              <p id="home-recent" className={s.stripLabel}>最近一场 · RECENT</p>
              <BigDate startsAt={last.startsAt} tz={last.timezone} small />
            </div>
            <div>
              <h3 className={s.evTitle}>{last.title}</h3>
              <p className={s.evMeta}>新一期活动即将公布 · 点右上角「联系 · 微信咨询」加商会微信，开放报名第一时间通知</p>
            </div>
            <div className={s.acts}>
              {doc && <SlidesButton slug={doc.slug} solid />}
              <Link href={`/zh/e/${last.slug}/recap`} className={s.btn}>看回顾</Link>
            </div>
          </div>
        </div>
      </section>
    );
  }
  return (
    <section className={s.strip} aria-labelledby="home-upcoming">
      <div className={s.wrap}>
        {list.map((e, i) => (
          <div key={e.slug} className={s.stripRow}>
            <div>
              {i === 0 && <p id="home-upcoming" className={s.stripLabel}>近期活动 · UPCOMING</p>}
              <BigDate startsAt={e.startsAt} tz={e.timezone} small />
            </div>
            <div>
              <h3 className={s.evTitle}>{e.title}</h3>
              <p className={s.evMeta}>{[place(e), fee(e.feeCents)].filter(Boolean).join(' · ')}</p>
            </div>
            <div className={s.acts}>
              {e.registrationOpen ? (
                <Link href={`/zh/e/${e.slug}`} className={`${s.btn} ${s.btnSolid}`}>报名 →</Link>
              ) : (
                <Link href={`/zh/e/${e.slug}`} className={s.btn}>查看详情</Link>
              )}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

export function EventsUpcoming() {
  const d = useJson<{ events: Ev[] }>('/api/v1/events');
  const list = d ? d.events.filter((e) => !e.ended) : [];
  if (!list.length) return null;
  return (
    <section id="open" className={s.block} aria-labelledby="events-upcoming">
      <div className={`${s.wrap} ${s.section}`}>
        <p className={s.eb}>UPCOMING · 近期活动</p>
        <h2 id="events-upcoming" className={s.h2}>近期活动 · 在线报名</h2>
        <p className={s.lede}>网站报名不需要微信，用邮箱或手机验证即可。会员免费的活动会在报名页注明。</p>
        <div className={s.list}>
          {list.map((e) => (
            <div key={e.slug} className={`${s.row} ${s.rowNoThumb}`}>
              <BigDate startsAt={e.startsAt} endsAt={e.endsAt} tz={e.timezone} small />
              <div>
                <Link href={`/zh/e/${e.slug}`} className={s.rowTitle}>{e.title}</Link>
                <p className={s.rowSub}>{[place(e), fee(e.feeCents)].filter(Boolean).join(' · ')}</p>
              </div>
              <div className={s.rowRight}>
                <Link href={`/zh/e/${e.slug}`} className={`${s.btn} ${s.btnSm} ${e.registrationOpen ? s.btnSolid : ''}`}>{e.registrationOpen ? '报名' : '查看详情'}</Link>
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

export function EventsPast() {
  const d = useJson<{ events: (Ev & { photoCount?: number })[] }>('/api/v1/events?past=1');
  const lec = useJson<{ lectures: Lecture[] }>('/api/v1/docs/lectures');
  const [all, setAll] = useState(false);
  const list = d ? d.events : [];
  if (!list.length) return null;
  const by = new Map((lec ? lec.lectures : []).map((l) => [l.eventSlug, l]));
  const shown = all ? list : list.slice(0, 8);
  return (
    <section id="past" className={s.block} aria-labelledby="events-past">
      <div className={`${s.wrap} ${s.section}`}>
        <p className={s.eb}>PAST EVENTS · 往期活动</p>
        <h2 id="events-past" className={s.h2}>往期活动</h2>
        <p className={s.lede}>商会办过的每一场活动：点进去看现场照片和回顾；讲座的课件整理好后可在这里下载，全部讲座见「课程」。</p>
        <div className={s.list}>
          {shown.map((e) => {
            const l = by.get(e.slug);
            const doc = l?.status === 'ready' ? l.docs[0] : null;
            return (
              <div key={e.slug} className={`${s.row} ${s.rowNoThumb}`}>
                <span className={s.rowDate}>{dateParts(e.startsAt, e.timezone).ymd}</span>
                <div>
                  <Link href={`/zh/e/${e.slug}/recap`} className={s.rowTitle}>{e.title}</Link>
                  <p className={s.rowSub}>{[e.locationName, e.photoCount ? `现场照片 ${e.photoCount} 张` : null].filter(Boolean).join(' · ')}</p>
                </div>
                <div className={s.rowRight}>
                  {doc ? (
                    <>
                      <span className={s.rowInfo}>课件 · {doc.pageCount} 页{doc.membersOnly ? ' · 会员专享' : ''}</span>
                      <SlidesButton slug={doc.slug} solid />
                    </>
                  ) : (
                    <Link href={`/zh/e/${e.slug}/recap`} className={`${s.btn} ${s.btnSm}`}>看回顾</Link>
                  )}
                </div>
              </div>
            );
          })}
        </div>
        {list.length > 8 && !all && (
          <div className={s.toggle}>
            <button type="button" className={`${s.btn} ${s.btnLine}`} onClick={() => setAll(true)}>看全部 {list.length} 场</button>
          </div>
        )}
      </div>
    </section>
  );
}
