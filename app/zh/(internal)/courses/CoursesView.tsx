'use client';
/**
 * 课程页正文（指令 148）：读 /api/v1/courses。三块都是"有数据才出"，后台没有的一律不显示、不写死。
 * 报名走现成的 /zh/e/<slug>；课件下载走现成的 /api/v1/docs/<slug>（只出已公开的）。
 */
import Link from 'next/link';
import s from '@/components/site/site.module.css';
import { BigDate, SlidesButton, dateParts, useJson } from '@/components/site/shared';
import c from './courses.module.css';

type CourseEvent = {
  slug: string; title: string; summary: string | null; startsAt: string; endsAt: string | null; timezone: string;
  locationName: string | null; address: string | null; feeCents: number; coverUrl: string | null; registrationOpen: boolean;
  series: { slug: string; title: string; no: number | null } | null;
};
type Session = { slug: string; title: string; no: number | null; startsAt: string; state: 'ended' | 'open' | 'upcoming' };
type Series = { slug: string; title: string; summary: string | null; coverUrl: string | null; sessions: Session[] };
type Doc = { slug: string; title: string; pageCount: number; membersOnly: boolean };
type Past = { eventSlug: string; title: string; date: string; startsAt: string; status: 'ready' | 'pending' | 'none'; docs: Doc[] };
type Data = { upcoming: CourseEvent[]; series: Series[]; past: Past[] };

const fee = (c: number) => (c > 0 ? `$${(c / 100).toFixed(c % 100 ? 2 : 0)}` : '免费');
const DEFAULT_IMG = '/images/founder/andy-wang-speaking.jpg';

/** 加入日历：Google 日历模板链接（不需要登录本站） */
function calendarUrl(e: CourseEvent) {
  const z = (iso: string) => new Date(iso).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const end = e.endsAt ?? new Date(new Date(e.startsAt).getTime() + 2 * 3600_000).toISOString();
  const q = new URLSearchParams({
    action: 'TEMPLATE',
    text: `SAREC · ${e.title}`,
    dates: `${z(e.startsAt)}/${z(end)}`,
    location: [e.locationName, e.address].filter(Boolean).join(' · '),
    details: `报名：https://sinoamericanrec.org/zh/e/${e.slug}`
  });
  return `https://calendar.google.com/calendar/render?${q.toString()}`;
}

const seriesTag = (x: CourseEvent['series']) => (x ? `${x.title}${x.no ? ` · 第 ${x.no} 讲` : ''}` : null);

export function CoursesView() {
  const d = useJson<Data>('/api/v1/courses');
  if (d === null) return <div className={`${s.block} ${s.blockFlush}`}><div className={`${s.wrap} ${s.sectionTight}`}><p className={s.note}>正在加载讲座安排…</p></div></div>;
  const data: Data = d || { upcoming: [], series: [], past: [] };
  const [feat, ...rest] = data.upcoming;
  const pastBy = new Map(data.past.map((p) => [p.eventSlug, p]));
  const empty = !data.upcoming.length && !data.series.length && !data.past.length;

  const anchors = [feat && ['#upcoming', '即将开讲'], data.series.length && ['#series', '商会系列课'], data.past.length && ['#past', '往期讲座与课件']].filter(Boolean) as [string, string][];
  return (
    <>
      <span id="courses-start" />
      {anchors.length > 1 && (
        <nav className={c.anchorBar} aria-label="页内导航">
          <div className={c.anchorInner}>
            {anchors.map(([h, t]) => <a key={h} href={h}>{t}</a>)}
          </div>
        </nav>
      )}
      {feat && (
        <section id="upcoming" className={`${s.block} ${s.blockFlush}`} aria-labelledby="c-upcoming">
          <div className={`${s.wrap} ${s.section}`}>
            <p className={s.eb}>即将开讲 · UPCOMING</p>
            <h2 id="c-upcoming" className={s.h2}>即将开讲</h2>
            <p className={s.lede}>每场讲座围绕一个真实问题：数据、案例、结构和风险。报名不需要微信，用邮箱或手机验证即可。</p>
            <div className={s.feat}>
              <div className={s.featImg} style={{ backgroundImage: `url(${feat.coverUrl ?? DEFAULT_IMG})` }}>
                {seriesTag(feat.series) && <span className={s.featTag}>{seriesTag(feat.series)}</span>}
              </div>
              <div className={s.featBody}>
                <BigDate startsAt={feat.startsAt} endsAt={feat.endsAt} tz={feat.timezone} />
                <h3 className={s.evTitle}>{feat.title}</h3>
                <p className={s.evMeta}>
                  {feat.summary && <>{feat.summary}<br /></>}
                  {(feat.locationName || feat.address) && <><em>地点</em>{[feat.locationName, feat.address].filter(Boolean).join(' · ')}<br /></>}
                  <em>费用</em>{fee(feat.feeCents)}
                </p>
                <div className={s.acts}>
                  <Link href={`/zh/e/${feat.slug}`} className={`${s.btn} ${feat.registrationOpen ? s.btnSolid : ''}`}>{feat.registrationOpen ? '立即报名 →' : '查看详情'}</Link>
                  <a href={calendarUrl(feat)} target="_blank" rel="noopener noreferrer" className={`${s.btn} ${s.btnLine}`}>加入日历</a>
                </div>
              </div>
            </div>
            {rest.length > 0 && (
              <div className={s.more}>
                {rest.slice(0, 4).map((e) => (
                  <div key={e.slug} className={s.moreItem}>
                    <div className={`${s.date} ${s.dateSm}`}><b>{dateParts(e.startsAt, e.timezone).md}</b></div>
                    <div>
                      <p className={s.moreTitle}>{e.title}</p>
                      <p className={s.moreSub}>{[`${dateParts(e.startsAt, e.timezone).wd} ${dateParts(e.startsAt, e.timezone).hm}`, seriesTag(e.series), e.locationName, fee(e.feeCents)].filter(Boolean).join(' · ')}</p>
                    </div>
                    <Link href={`/zh/e/${e.slug}`} className={`${s.btn} ${s.btnSm}`}>{e.registrationOpen ? '报名' : '查看详情'}</Link>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      )}

      {data.series.length > 0 && (
        <section id="series" className={s.block} aria-labelledby="c-series">
          <div className={`${s.wrap} ${s.section}`}>
            {data.series.map((x, i) => {
              const firstOpen = x.sessions.find((v) => v.state === 'open');
              return (
                <div key={x.slug} className={s.series}>
                  <div>
                    {i === 0 && <p className={s.eb}>商会系列课 · SERIES</p>}
                    <p className={s.seriesTag}>共 {x.sessions.length} 讲</p>
                    <h2 id={i === 0 ? 'c-series' : undefined} className={s.seriesTitle}>{x.title}</h2>
                    {x.summary && <p className={s.seriesText}>{x.summary}</p>}
                    {firstOpen && <Link href={`/zh/e/${firstOpen.slug}`} className={`${s.btn} ${s.btnSolid}`}>报名最近一讲 →</Link>}
                  </div>
                  <ul className={s.sess}>
                    {x.sessions.map((v, k) => {
                      const p = pastBy.get(v.slug);
                      const doc = p?.status === 'ready' ? p.docs[0] : null;
                      return (
                        <li key={v.slug}>
                          <span className={s.no}>{String(v.no ?? k + 1).padStart(2, '0')}</span>
                          <div>
                            <p className={s.sessTitle}>{v.title}</p>
                            <p className={s.sessSub}>
                              <span className={`${s.state} ${v.state === 'open' ? s.stateOn : ''}`}>{v.state === 'ended' ? '已开讲' : v.state === 'open' ? '报名中' : '即将开放'}</span>
                              {dateParts(v.startsAt).cn} · {dateParts(v.startsAt).hm}
                            </p>
                          </div>
                          {v.state === 'ended' ? (
                            doc ? <SlidesButton slug={doc.slug} solid /> : <Link href={`/zh/e/${v.slug}/recap`} className={`${s.btn} ${s.btnSm}`}>看活动回顾</Link>
                          ) : (
                            <Link href={`/zh/e/${v.slug}`} className={`${s.btn} ${s.btnSm}`}>查看详情</Link>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {data.past.length > 0 && (
        <section id="past" className={s.block} aria-labelledby="c-past">
          <div className={`${s.wrap} ${s.section}`}>
            <p className={s.eb}>往期讲座与课件 · ARCHIVE</p>
            <h2 id="c-past" className={s.h2}>往期讲座与课件</h2>
            <p className={s.lede}>每场讲座的课件整理好后放在这里，点「下载课件」打开 PDF。{data.past.some((p) => p.docs.some((x) => x.membersOnly)) ? '标注「会员专享」的，登录会员账号后下载。' : ''}</p>
            <div className={s.list}>
              {data.past.map((p) => (
                <div key={p.eventSlug} className={`${s.row} ${s.rowNoThumb}`}>
                  <span className={s.rowDate}>{p.date.replace(/-/g, '.')}</span>
                  <div>
                    <Link href={`/zh/e/${p.eventSlug}/recap`} className={s.rowTitle}>{p.title}</Link>
                    {p.status === 'ready' && p.docs.length > 1 && <p className={s.rowSub}>共 {p.docs.length} 份课件</p>}
                  </div>
                  <div className={s.rowRight}>
                    {p.status === 'ready' ? (
                      p.docs.map((doc) => (
                        <span key={doc.slug} className={s.acts}>
                          <span className={s.rowInfo}>PDF · {doc.pageCount} 页{doc.membersOnly ? ' · 会员专享' : ''}</span>
                          <SlidesButton slug={doc.slug} solid label={p.docs.length > 1 ? `下载：${doc.title.replace(/^课件｜/, '').slice(0, 12)}` : '下载课件'} />
                        </span>
                      ))
                    ) : (
                      <>
                        <span className={s.rowWait}>{p.status === 'pending' ? '课件整理中' : '本场无课件'}</span>
                        <Link href={`/zh/e/${p.eventSlug}/recap`} className={`${s.btn} ${s.btnSm}`}>看活动回顾</Link>
                      </>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>
      )}

      {empty && (
        <section className={`${s.block} ${s.blockFlush}`}>
          <div className={`${s.wrap} ${s.section}`}>
            <p className={s.lede}>讲座安排公布后会在这里。可以点右上角「联系 · 微信咨询」加商会微信，开讲前第一时间通知。</p>
          </div>
        </section>
      )}

      <div className={s.band}>
        <div className={`${s.wrap} ${s.bandRow}`}>
          <div>
            <h3 className={s.bandTitle}>会员可参加全部讲座</h3>
            <p className={s.bandText}>系列课、闭门分享和美国实地考察，会员优先。</p>
          </div>
          <Link href="/zh/join" className={`${s.btn} ${s.btnSolid}`}>加入商会 →</Link>
        </div>
      </div>
    </>
  );
}
