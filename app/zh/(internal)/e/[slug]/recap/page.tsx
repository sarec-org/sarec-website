/**
 * 1.3.1 G5：网站活动回顾页（每场活动一页）——/zh/e/<slug>/recap
 * 指令 148：改回网站样式（整屏首图、直角照片墙、细线分区，recap.module.css），不公开报名 / 到场人数，加「本场课件」下载。
 * 照片墙（从小程序相册同步，只显示已发布的）+ 视频（YouTube 嵌入；视频号给链接）+ 回顾文字（后台审核发布过的回顾）+ 下一场报名入口。
 * 结构化标记完整（Event + ImageGallery + Article + 面包屑），让搜索和 AI 能抓到。
 * 指令 160（回顾做成 GEO 重点）：独立标题 / 描述（活动名、日期、地点、主讲人、主题关键词）；Event、Article 补齐字段；
 * 正文上方加「本场要点」（后台改过用改过的，没改从回顾正文按规则抽，不调 AI；lib/recap/highlights.ts）；
 * 公开文字一律去掉人数、名额、电话、费用。已发布回顾的页面进 sitemap（app/sitemap.ts）。
 */
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getPool } from '@/lib/db/client';
import { DEFAULT_OG_IMAGE, SITE_NAME, SITE_URL } from '@/lib/seo';
import { cityFrom, clip, keywordsFrom, postalAddress, publicText, recapHighlights, speakersFrom, stripCounts } from '@/lib/recap/highlights';
import { eventSlidesState } from '@/lib/docs/lectures';
import { SlidesButton } from '@/components/site/shared';
import st from './recap.module.css';

export const dynamic = 'force-dynamic';

type Ev = {
  id: string; slug: string; title: string; summary: string | null; starts_at: Date; ends_at: Date | null; timezone: string;
  location_name: string | null; address: string | null; cover_url: string | null; video_url: string | null; album_published_at: Date | null; event_status: string;
  topic_tags: string[] | null;
};
type Rc = { text: string | null; highlights: string[] | null; published_at: Date | null };

async function load(slug: string) {
  const pool = getPool();
  const { rows } = await pool.query<Ev>(
    `SELECT id, slug, title, summary, starts_at, ends_at, timezone, location_name, address, cover_url, video_url, album_published_at, event_status, topic_tags
       FROM events WHERE slug = $1 AND is_listed AND event_status <> 'cancelled'`,
    [slug]
  ).catch(async () => pool.query<Ev>(
    `SELECT id, slug, title, summary, starts_at, ends_at, timezone, location_name, address, cover_url, NULL AS video_url, album_published_at, event_status, NULL::text[] AS topic_tags
       FROM events WHERE slug = $1 AND is_listed AND event_status <> 'cancelled'`,
    [slug]
  ));
  const e = rows[0];
  if (!e) return null;
  // 1.4.0：上传即公开，不再等“发布”
  const { rows: photos } = await pool.query<{ url: string; thumb_url: string; caption: string | null }>(
    `SELECT url, thumb_url, NULL AS caption FROM event_photos
      WHERE event_id = $1 AND NOT is_hidden AND coalesce(visibility, 'album') = 'album' AND variant_of IS NULL AND coalesce(review_status, 'ok') = 'ok'
      ORDER BY sort_order, created_at LIMIT 60`,
    [e.id]
  );
  // 0071 没跑之前没有 highlights 这一列：退回不带它的查询（要点照样自动抽）
  const { rows: rc } = await pool.query<Rc>(
    `SELECT recap_draft AS text, highlights, published_at FROM event_recaps WHERE event_id = $1 AND status = 'published'`,
    [e.id]
  ).catch(() => pool.query<Rc>(
    `SELECT recap_draft AS text, NULL::text[] AS highlights, published_at FROM event_recaps WHERE event_id = $1 AND status = 'published'`,
    [e.id]
  )).catch(() => ({ rows: [] as Rc[] }));
  // 主讲人：后台「嘉宾」里标「主讲」的（表没有就当没有）
  const { rows: guests } = await pool.query<{ name: string; tag: string }>(
    `SELECT name, tag FROM event_guests WHERE event_kind = 'event' AND event_id = $1 ORDER BY sort, created_at`,
    [e.id]
  ).catch(() => ({ rows: [] as { name: string; tag: string }[] }));
  const { rows: next } = await pool.query<{ slug: string; title: string; starts_at: Date; timezone: string; location_name: string | null }>(
    `SELECT slug, title, starts_at, timezone, location_name FROM events
      WHERE is_listed AND event_status = 'scheduled' AND starts_at > now() ORDER BY starts_at LIMIT 1`
  );
  // 指令 148：本场已公开的课件（讲座才有；没有就不出这一块）
  const slides = await eventSlidesState(e.slug, null).catch(() => ({ isLecture: false, slides: null }));
  const docs = slides.slides && 'docs' in slides.slides ? slides.slides.docs : [];
  const recap = stripCounts(rc[0]?.text ?? null);
  const points = rc[0] ? recapHighlights(rc[0].highlights, rc[0].text, e.summary).items : [];
  const speakers = speakersFrom(guests, e.summary);
  const keywords = keywordsFrom(e.title, e.topic_tags, e.summary);
  return { e, photos, recap, points, speakers, keywords, publishedAt: rc[0]?.published_at ?? null, next: next[0] ?? null, docs };
}

type Loaded = NonNullable<Awaited<ReturnType<typeof load>>>;

const ymd = (d: Date, tz: string) =>
  new Intl.DateTimeFormat('zh-CN', { timeZone: tz || 'America/Los_Angeles', year: 'numeric', month: 'long', day: 'numeric' }).format(new Date(d));

/** 指令 160：每页独立的标题和描述——活动名、日期、地点、主讲人、主题关键词、本场要点；不含人数 / 名额 / 电话 / 费用。 */
function seoText(d: Loaded) {
  const { e, speakers, keywords, points, recap } = d;
  const date = ymd(e.starts_at, e.timezone);
  const city = cityFrom(e.address);
  // 场地名本身是地址、或就是「SAREC 商会」这类时只写城市，避免「在 SAREC 商会举办…SAREC 商会」重复
  const loc = (e.location_name ?? '').trim();
  const place = city ? (loc && !loc.includes(city) && !/SAREC|商会/.test(loc) ? `${loc}（${city}）` : city) : loc;
  const title = `${e.title}｜${date}${city ? ` ${city}` : ''} 活动回顾${speakers.length ? ` · 主讲 ${speakers.join('、')}` : ''}｜${SITE_NAME}`;
  const lead = `${date}，${SITE_NAME}${place ? `在 ${place} ` : ''}举办「${e.title}」${speakers.length ? `，主讲：${speakers.join('、')}` : ''}。`;
  const topic = keywords.length ? `主题：${keywords.join('、')}。` : '';
  const body = points.length ? `要点：${points.join('')}` : `${publicText(e.summary)}本页收录${d.photos.length ? '现场照片和' : ''}活动回顾。`;
  return { title, description: clip(`${lead}${topic}${body}`, 160), date, city };
}

// 指令 148（东哥：评价 / 回顾页不公开人数）：回顾正文里带人数的句子不在官网显示——规则搬到 lib/recap/highlights.ts 的 stripCounts，原样不变。

const fmt = (d: Date, tz: string) =>
  new Intl.DateTimeFormat('zh-CN', { timeZone: tz || 'America/Los_Angeles', year: 'numeric', month: 'long', day: 'numeric', weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(d));

function youtubeId(u: string | null): string | null {
  if (!u) return null;
  const m = u.match(/(?:youtube\.com\/(?:watch\?v=|embed\/|live\/)|youtu\.be\/)([\w-]{11})/);
  return m ? m[1] : null;
}

export async function generateMetadata({ params }: { params: { slug: string } }): Promise<Metadata> {
  const d = await load(decodeURIComponent(params.slug));
  if (!d) return { title: '活动回顾｜SAREC 中美房地产商会' };
  const { title, description } = seoText(d);
  const img = d.photos[0]?.url ?? d.e.cover_url ?? `${SITE_URL}/images/la/la-skyline-marquee.jpg`;
  const url = `${SITE_URL}/zh/e/${d.e.slug}/recap`;
  return {
    title,
    description,
    keywords: d.keywords,
    alternates: { canonical: url },
    openGraph: {
      title: `${d.e.title} · 活动回顾`, description, images: [img], type: 'article', url, siteName: SITE_NAME, locale: 'zh_CN',
      ...(d.publishedAt ? { publishedTime: new Date(d.publishedAt).toISOString() } : {})
    }
  };
}

export default async function Recap({ params }: { params: { slug: string } }) {
  const d = await load(decodeURIComponent(params.slug));
  if (!d) notFound();
  const { e, photos, recap, next, docs, points, speakers, keywords } = d;
  const url = `${SITE_URL}/zh/e/${e.slug}/recap`;
  const seo = seoText(d);
  const evDesc = clip(publicText(e.summary) || (points.length ? points.join('') : publicText(recap)) || `${e.title} 活动回顾`, 300);
  const images = photos.length ? photos.slice(0, 5).map((p) => p.url) : [e.cover_url ?? DEFAULT_OG_IMAGE];
  const org = { '@type': 'Organization', name: SITE_NAME, url: SITE_URL };
  const published = new Date(d.publishedAt ?? e.ends_at ?? e.starts_at).toISOString();
  const yt = youtubeId(e.video_url);
  const heroImg = e.cover_url ?? photos[0]?.url ?? '/images/la/la-skyline-marquee.jpg';
  const jsonLd = [
    {
      '@context': 'https://schema.org',
      '@type': 'Event',
      '@id': `${url}#event`,
      name: e.title,
      description: evDesc,
      startDate: new Date(e.starts_at).toISOString(),
      endDate: e.ends_at ? new Date(e.ends_at).toISOString() : undefined,
      eventStatus: 'https://schema.org/EventScheduled',
      eventAttendanceMode: 'https://schema.org/OfflineEventAttendanceMode',
      location: { '@type': 'Place', name: e.location_name ?? 'SAREC', address: postalAddress(e.address) },
      organizer: org,
      performer: speakers.length ? speakers.map((n) => ({ '@type': 'Person', name: n })) : undefined,
      about: keywords.map((k) => ({ '@type': 'Thing', name: k })),
      inLanguage: 'zh-CN',
      image: images,
      url
    },
    photos.length
      ? { '@context': 'https://schema.org', '@type': 'ImageGallery', name: `${e.title} 现场照片`, url, image: photos.map((p) => ({ '@type': 'ImageObject', contentUrl: p.url, thumbnailUrl: p.thumb_url })) }
      : null,
    recap
      ? {
          '@context': 'https://schema.org',
          '@type': 'Article',
          '@id': `${url}#article`,
          headline: clip(`${e.title} · 活动回顾`, 110),
          description: seo.description,
          abstract: points.length ? points.join('') : undefined,
          articleBody: recap,
          keywords: keywords.join(','),
          datePublished: published,
          dateModified: published,
          author: org,
          publisher: { ...org, logo: { '@type': 'ImageObject', url: `${SITE_URL}/brand/sarec-logo.png` } },
          mainEntityOfPage: { '@type': 'WebPage', '@id': url },
          about: { '@id': `${url}#event` },
          inLanguage: 'zh-CN',
          image: images
        }
      : null,
    yt ? { '@context': 'https://schema.org', '@type': 'VideoObject', name: `${e.title} 活动视频`, embedUrl: `https://www.youtube.com/embed/${yt}`, thumbnailUrl: `https://i.ytimg.com/vi/${yt}/hqdefault.jpg`, uploadDate: new Date(e.ends_at ?? e.starts_at).toISOString(), description: e.summary ?? e.title } : null,
    {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: '首页', item: `${SITE_URL}/zh` },
        { '@type': 'ListItem', position: 2, name: '活动', item: `${SITE_URL}/zh/events` },
        { '@type': 'ListItem', position: 3, name: `${e.title} · 回顾`, item: url }
      ]
    }
  ].filter(Boolean);

  return (
    <main className={st.page}>
      {/* eslint-disable-next-line react/no-danger */}
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, '\\u003c') }} />
      <section className={st.hero} aria-label="活动回顾">
        <div className={st.heroImg} style={{ backgroundImage: `url(${heroImg})` }} aria-hidden="true" />
        <div className={st.heroShade} aria-hidden="true" />
        <div className={st.heroInner}>
          <Link href="/zh/events#past" className={st.back}>‹ 往期活动</Link>
          <p className={st.eb}>RECAP · 活动回顾</p>
          <h1 className={st.title}>{e.title}</h1>
          <p className={st.meta}>{fmt(e.starts_at, e.timezone)}{e.location_name ? ` · ${e.location_name}` : ''}</p>
        </div>
      </section>

      <div className={st.wrap}>
        {points.length > 0 && (
          <section className={st.section} aria-labelledby="recap-points">
            <p className={st.ebSm}>KEY POINTS · 本场要点</p>
            <h2 id="recap-points" className={st.h2}>本场要点</h2>
            <ul className={`${st.text} ${st.points}`}>
              {points.map((t, i) => <li key={i}><p>{t}</p></li>)}
            </ul>
          </section>
        )}

        {docs.length > 0 && (
          <section className={st.section} aria-labelledby="recap-slides">
            <p className={st.ebSm}>SLIDES · 本场课件</p>
            <h2 id="recap-slides" className={st.h2}>本场课件</h2>
            <ul className={st.docs}>
              {docs.map((doc) => (
                <li key={doc.slug}>
                  <span className={st.docTitle}>{doc.title}</span>
                  <span className={st.docInfo}>PDF · {doc.pageCount} 页{doc.membersOnly ? ' · 会员专享' : ''}</span>
                  <SlidesButton slug={doc.slug} solid />
                </li>
              ))}
            </ul>
          </section>
        )}

        {photos.length > 0 && (
          <section className={st.section} aria-labelledby="recap-photos">
            <p className={st.ebSm}>PHOTOS · 现场照片</p>
            <h2 id="recap-photos" className={st.h2}>现场照片</h2>
            <div className={st.grid}>
              {photos.map((p, i) => (
                <a key={p.url} href={p.url} target="_blank" rel="noopener noreferrer" className={st.photo}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={p.thumb_url} alt={`${e.title} 现场照片 ${i + 1}`} loading={i < 6 ? 'eager' : 'lazy'} />
                </a>
              ))}
            </div>
            <p className={st.more}>
              <Link href={`/zh/album/${encodeURIComponent(e.slug)}`}>打开完整相册 →</Link>
            </p>
          </section>
        )}

        {e.video_url && (
          <section className={st.section} aria-labelledby="recap-video">
            <p className={st.ebSm}>VIDEO · 活动视频</p>
            <h2 id="recap-video" className={st.h2}>活动视频</h2>
            {yt ? (
              <div className={st.video}>
                <iframe src={`https://www.youtube.com/embed/${yt}`} title={`${e.title} 活动视频`} allow="accelerometer; encrypted-media; picture-in-picture" allowFullScreen />
              </div>
            ) : (
              <p className={st.more}><a href={e.video_url} target="_blank" rel="noopener noreferrer">在视频号观看 →</a></p>
            )}
          </section>
        )}

        {recap && (
          <section className={st.section} aria-labelledby="recap-text">
            <p className={st.ebSm}>NOTES · 内容回顾</p>
            <h2 id="recap-text" className={st.h2}>内容回顾</h2>
            <div className={st.text}>
              {recap.split(/\n{2,}|\n/).map((para, i) => <p key={i}>{para}</p>)}
            </div>
          </section>
        )}

        {!photos.length && !recap && !e.video_url && !docs.length && !points.length && <p className={st.empty}>这场活动的照片和回顾整理好后会放在这里。</p>}
      </div>

      {!next && (
        <section className={st.band} aria-label="更多活动">
          <div className={st.bandRow}>
            <div>
              <p className={st.ebSm}>NEXT · 下一场</p>
              <p className={st.bandTitle}>新一期活动即将公布</p>
              <p className={st.bandText}>会员可参加全部活动和讲座；也可以先看看往期活动和课件。</p>
            </div>
            <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
              <Link href="/zh/join" className={st.btn}>加入商会 →</Link>
              <Link href="/zh/courses" className={st.btnGhost}>讲座与课件</Link>
            </div>
          </div>
        </section>
      )}
      {next && (
        <section className={st.band} aria-label="下一场活动">
          <div className={st.bandRow}>
            <div>
              <p className={st.ebSm}>NEXT · 下一场</p>
              <p className={st.bandTitle}>{next.title}</p>
              <p className={st.bandText}>{fmt(next.starts_at, next.timezone)}{next.location_name ? ` · ${next.location_name}` : ''}</p>
            </div>
            <Link href={`/zh/e/${encodeURIComponent(next.slug)}`} className={st.btn}>报名下一场 →</Link>
          </div>
        </section>
      )}
    </main>
  );
}
