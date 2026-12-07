/**
 * 1.3.1 G5：网站活动回顾页（每场活动一页）——/zh/e/<slug>/recap
 * 指令 148：改回网站样式（整屏首图、直角照片墙、细线分区，recap.module.css），不公开报名 / 到场人数，加「本场课件」下载。
 * 照片墙（从小程序相册同步，只显示已发布的）+ 视频（YouTube 嵌入；视频号给链接）+ 回顾文字（后台审核发布过的回顾）+ 下一场报名入口。
 * 结构化标记完整（Event + ImageGallery + Article + 面包屑），让搜索和 AI 能抓到。
 */
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getPool } from '@/lib/db/client';
import { SITE_URL } from '@/lib/seo';
import { eventSlidesState } from '@/lib/docs/lectures';
import { SlidesButton } from '@/components/site/shared';
import st from './recap.module.css';

export const dynamic = 'force-dynamic';

type Ev = {
  id: string; slug: string; title: string; summary: string | null; starts_at: Date; ends_at: Date | null; timezone: string;
  location_name: string | null; address: string | null; cover_url: string | null; video_url: string | null; album_published_at: Date | null; event_status: string;
};

async function load(slug: string) {
  const pool = getPool();
  const { rows } = await pool.query<Ev>(
    `SELECT id, slug, title, summary, starts_at, ends_at, timezone, location_name, address, cover_url, video_url, album_published_at, event_status
       FROM events WHERE slug = $1 AND is_listed AND event_status <> 'cancelled'`,
    [slug]
  ).catch(async () => pool.query<Ev>(
    `SELECT id, slug, title, summary, starts_at, ends_at, timezone, location_name, address, cover_url, NULL AS video_url, album_published_at, event_status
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
  const { rows: rc } = await pool.query<{ text: string | null }>(
    `SELECT recap_draft AS text FROM event_recaps WHERE event_id = $1 AND status = 'published'`,
    [e.id]
  ).catch(() => ({ rows: [] as { text: string | null }[] }));
  const { rows: next } = await pool.query<{ slug: string; title: string; starts_at: Date; timezone: string; location_name: string | null }>(
    `SELECT slug, title, starts_at, timezone, location_name FROM events
      WHERE is_listed AND event_status = 'scheduled' AND starts_at > now() ORDER BY starts_at LIMIT 1`
  );
  // 指令 148：本场已公开的课件（讲座才有；没有就不出这一块）
  const slides = await eventSlidesState(e.slug, null).catch(() => ({ isLecture: false, slides: null }));
  const docs = slides.slides && 'docs' in slides.slides ? slides.slides.docs : [];
  return { e, photos, recap: noCounts(rc[0]?.text ?? null), next: next[0] ?? null, docs };
}

/**
 * 指令 148（东哥：评价 / 回顾页不公开人数）：回顾正文里带人数的句子（「本场共 21 人报名，16 人到场」这类）不在官网显示。
 * 只在显示时去掉，后台原文不动。
 */
function noCounts(text: string | null): string | null {
  if (!text) return text;
  const out = text
    .split(/\n/)
    .map((line) =>
      line
        .split(/(?<=[。！？!?；;])/)
        .filter((sen) => !(/\d/.test(sen) && /(报名|到场|签到|参加|出席|来了|人次|位朋友|位嘉宾|名额)/.test(sen)))
        .join('')
    )
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return out || null;
}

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
  const desc = (d.e.summary ?? d.recap ?? '').replace(/\s+/g, ' ').slice(0, 150) || `${d.e.title} 活动回顾：现场照片与内容摘要。`;
  const img = d.photos[0]?.url ?? d.e.cover_url ?? `${SITE_URL}/images/la/la-skyline-marquee.jpg`;
  return {
    title: `${d.e.title} · 活动回顾｜SAREC 中美房地产商会`,
    description: desc,
    alternates: { canonical: `${SITE_URL}/zh/e/${d.e.slug}/recap` },
    openGraph: { title: `${d.e.title} · 活动回顾`, description: desc, images: [img], type: 'article', url: `${SITE_URL}/zh/e/${d.e.slug}/recap` }
  };
}

export default async function Recap({ params }: { params: { slug: string } }) {
  const d = await load(decodeURIComponent(params.slug));
  if (!d) notFound();
  const { e, photos, recap, next, docs } = d;
  const url = `${SITE_URL}/zh/e/${e.slug}/recap`;
  const yt = youtubeId(e.video_url);
  const heroImg = e.cover_url ?? photos[0]?.url ?? '/images/la/la-skyline-marquee.jpg';
  const jsonLd = [
    {
      '@context': 'https://schema.org',
      '@type': 'Event',
      name: e.title,
      description: e.summary ?? undefined,
      startDate: new Date(e.starts_at).toISOString(),
      endDate: e.ends_at ? new Date(e.ends_at).toISOString() : undefined,
      eventStatus: 'https://schema.org/EventScheduled',
      eventAttendanceMode: 'https://schema.org/OfflineEventAttendanceMode',
      location: { '@type': 'Place', name: e.location_name ?? 'SAREC', address: e.address ?? undefined },
      organizer: { '@type': 'Organization', name: 'SAREC 中美房地产商会', url: SITE_URL },
      image: photos.slice(0, 5).map((p) => p.url),
      url
    },
    photos.length
      ? { '@context': 'https://schema.org', '@type': 'ImageGallery', name: `${e.title} 现场照片`, url, image: photos.map((p) => ({ '@type': 'ImageObject', contentUrl: p.url, thumbnailUrl: p.thumb_url })) }
      : null,
    recap
      ? { '@context': 'https://schema.org', '@type': 'Article', headline: `${e.title} · 活动回顾`, articleBody: recap, datePublished: new Date(e.ends_at ?? e.starts_at).toISOString(), author: { '@type': 'Organization', name: 'SAREC 中美房地产商会' }, publisher: { '@type': 'Organization', name: 'SAREC 中美房地产商会' }, mainEntityOfPage: url, image: photos[0]?.url }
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

        {!photos.length && !recap && !e.video_url && !docs.length && <p className={st.empty}>这场活动的照片和回顾整理好后会放在这里。</p>}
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
