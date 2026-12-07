/**
 * 官网「课程」页（指令 147 / 148）：讲座与课程。只给网站用，小程序不调这里。
 * - 即将开讲：还没结束、公开、没取消的讲座类活动（lectureSql，或者挂在某个系列下的活动），时间早的在前。
 * - 商会系列课：course_series（迁移 0070）里公开的系列，每个系列按第几讲排它下面的活动。
 * - 往期讲座与课件：直接用 lib/docs/lectures.ts 的 listLectures（和小程序「课件 ›」同一份数据，只出已公开的课件）。
 * 全部来自后台真实数据：没有就是空数组，页面就不出那一块。迁移 0070 还没跑时，系列课这一块为空，其余照常。
 */
import { getPool } from '@/lib/db/client';
import { lectureSql } from '@/lib/docs/lectureSql';
import { listLectures } from '@/lib/docs/lectures';

let seriesOk: boolean | null = null;
/** 0070 跑过没有（events.series_id 和 course_series 都在） */
export async function seriesReady(): Promise<boolean> {
  if (seriesOk) return true;
  try {
    const { rows } = await getPool().query<{ ok: boolean }>(
      `SELECT to_regclass('public.course_series') IS NOT NULL
          AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'events' AND column_name = 'series_id') AS ok`
    );
    seriesOk = !!rows[0]?.ok;
  } catch {
    seriesOk = false;
  }
  return seriesOk;
}

export type CourseEvent = {
  slug: string; title: string; summary: string | null; startsAt: string; endsAt: string | null; timezone: string;
  locationName: string | null; address: string | null; feeCents: number; coverUrl: string | null; registrationOpen: boolean;
  series: { slug: string; title: string; no: number | null } | null;
};
export type SeriesSession = { slug: string; title: string; no: number | null; startsAt: string; state: 'ended' | 'open' | 'upcoming' };
export type CourseSeries = { slug: string; title: string; summary: string | null; coverUrl: string | null; sessions: SeriesSession[] };

type Row = {
  slug: string; title: string; summary: string | null; starts_at: Date; ends_at: Date | null; timezone: string | null;
  location_name: string | null; address: string | null; fee_cents: number; cover_url: string | null; registration_open: boolean;
  series_slug?: string | null; series_title?: string | null; series_no?: number | null;
};
const endOf = (r: { starts_at: Date; ends_at: Date | null }) => (r.ends_at ? new Date(r.ends_at) : new Date(new Date(r.starts_at).getTime() + 3 * 3600_000));

function toEvent(r: Row): CourseEvent {
  return {
    slug: r.slug, title: r.title, summary: r.summary, startsAt: new Date(r.starts_at).toISOString(), endsAt: r.ends_at ? new Date(r.ends_at).toISOString() : null,
    timezone: r.timezone ?? 'America/Los_Angeles', locationName: r.location_name, address: r.address, feeCents: r.fee_cents, coverUrl: r.cover_url,
    registrationOpen: r.registration_open && endOf(r).getTime() > Date.now(),
    series: r.series_slug && r.series_title ? { slug: r.series_slug, title: r.series_title, no: r.series_no ?? null } : null
  };
}

export async function listCourses(contactId: string | null) {
  const pool = getPool();
  const hasSeries = await seriesReady();
  const seriesCols = hasSeries ? `, s.slug AS series_slug, s.title AS series_title, e.series_no` : '';
  const seriesJoin = hasSeries ? `LEFT JOIN course_series s ON s.id = e.series_id AND s.is_listed` : '';
  const seriesCond = hasSeries ? ` OR s.id IS NOT NULL` : '';
  const { rows: up } = await pool.query<Row>(
    `SELECT e.slug, e.title, e.summary, e.starts_at, e.ends_at, e.timezone, e.location_name, e.address, e.fee_cents, e.cover_url, e.registration_open${seriesCols}
       FROM events e ${seriesJoin}
      WHERE e.is_listed AND e.event_status = 'scheduled'
        AND coalesce(e.ends_at, e.starts_at + interval '3 hours') > now()
        AND (${lectureSql('e')}${seriesCond})
      ORDER BY e.starts_at ASC LIMIT 12`
  );

  let series: CourseSeries[] = [];
  if (hasSeries) {
    const { rows } = await pool.query<{ s_slug: string; s_title: string; s_summary: string | null; s_cover: string | null; slug: string; title: string; series_no: number | null; starts_at: Date; ends_at: Date | null; registration_open: boolean; event_status: string }>(
      `SELECT s.slug AS s_slug, s.title AS s_title, s.summary AS s_summary, s.cover_url AS s_cover,
              e.slug, e.title, e.series_no, e.starts_at, e.ends_at, e.registration_open, e.event_status
         FROM course_series s JOIN events e ON e.series_id = s.id
        WHERE s.is_listed AND e.is_listed AND e.event_status <> 'cancelled'
        ORDER BY s.sort_order, s.created_at DESC, e.series_no NULLS LAST, e.starts_at`
    );
    const by = new Map<string, CourseSeries>();
    for (const r of rows) {
      let s = by.get(r.s_slug);
      if (!s) {
        s = { slug: r.s_slug, title: r.s_title, summary: r.s_summary, coverUrl: r.s_cover, sessions: [] };
        by.set(r.s_slug, s);
      }
      const ended = r.event_status === 'completed' || endOf(r).getTime() <= Date.now();
      s.sessions.push({ slug: r.slug, title: r.title, no: r.series_no, startsAt: new Date(r.starts_at).toISOString(), state: ended ? 'ended' : r.registration_open ? 'open' : 'upcoming' });
    }
    // 全部讲完超过 60 天的系列不再放在「商会系列课」里（往期讲座里照样能找到每一讲）
    const cutoff = Date.now() - 60 * 86400_000;
    series = Array.from(by.values()).filter((s) => s.sessions.some((x: SeriesSession) => x.state !== 'ended' || new Date(x.startsAt).getTime() > cutoff));
  }

  const past = (await listLectures(contactId, { limit: 30 })).lectures.filter((l) => l.ended);
  return { upcoming: up.map(toEvent), series, past };
}

// ── 后台：系列课 ─────────────────────────────────────────────────────────
export async function staffSeriesList() {
  if (!(await seriesReady())) return { ready: false, series: [] as { id: string; title: string }[] };
  const { rows } = await getPool().query<{ id: string; title: string }>(`SELECT id, title FROM course_series ORDER BY created_at DESC LIMIT 200`);
  return { ready: true, series: rows };
}

/** 活动表单里填的系列名 → 系列 id（没有就新建一个）。空 = 不属于任何系列。 */
export async function seriesIdForTitle(title: string, by: string): Promise<string | null> {
  const t = title.replace(/\s+/g, ' ').trim().slice(0, 60);
  if (!t) return null;
  const pool = getPool();
  const slug = `series-${new Date().toISOString().slice(0, 10)}-${Math.random().toString(36).slice(2, 8)}`;
  const { rows } = await pool.query<{ id: string }>(
    `INSERT INTO course_series (slug, title, created_by) VALUES ($1, $2, $3)
       ON CONFLICT (title) DO UPDATE SET updated_at = course_series.updated_at RETURNING id`,
    [slug, t, by]
  );
  return rows[0].id;
}
