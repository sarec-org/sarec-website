/**
 * 1.7.4 课件重设计（指令 124 样图 ①②④、指令 131）：讲座类活动永远有「课件」一块；「课件 ›」列表列所有讲座。
 * - 活动详情 GET /api/v1/events/:slug 多给 event.isLecture 和 slides（这里的 eventSlidesState）。
 * - 列表 GET /api/v1/docs/lectures：按讲座日期倒序列所有已开始的讲座类活动，有课件给「下载」，没有给「整理中」＋「好了通知我」，
 *   运营点过「这场没有课件」的给「本场无课件」。
 * - 讲座类的认法和工作台一样（lectureSql：筹备清单讲座模板，或标题关键词）。挂了公开课件的活动也算（不管标题）。
 * - 老小程序拿到这些字段会忽略。
 */
import { getPool } from '@/lib/db/client';
import { staffCan, staffFor } from '@/lib/crm/auth';
import { lectureSql, skippedSlideEvents } from './lectureSql';

export type SlidesStatus = 'ready' | 'pending' | 'none';
export type SlideDoc = { slug: string; title: string; pageCount: number; membersOnly: boolean; pdfBytes: number | null };
/** 工作人员（运营）多看到的：每份的 id、没公开的那几份 */
export type StaffSlideDoc = SlideDoc & { id: string; isPublic: boolean };

type DocLite = { id: string; slug: string; title: string; is_public: boolean; pages_n: number; audience: string | null; pdf_bytes: string | number | null; event_id: string };
const lite = (d: DocLite): SlideDoc => ({ slug: d.slug, title: d.title, pageCount: Number(d.pages_n), membersOnly: d.audience === 'members', pdfBytes: d.pdf_bytes == null ? null : Number(d.pdf_bytes) });
const visible = (d: DocLite) => d.is_public && Number(d.pages_n) > 0;

async function docsFor(eventIds: string[]): Promise<DocLite[]> {
  if (!eventIds.length) return [];
  const { rows } = await getPool().query<DocLite>(
    `SELECT id, slug, title, is_public, jsonb_array_length(pages) AS pages_n, audience, pdf_bytes, event_id FROM chamber_docs
      WHERE event_id = ANY($1::uuid[]) ORDER BY sort_order, created_at`, // 指令 141：按后台排的顺序（老数据都是 0，和以前一样）
    [eventIds]
  );
  return rows;
}

/** 这个人勾过「课件上传后通知我」的活动（还没发 / 已发都算勾过） */
async function notifyOnFor(contactId: string | null, eventIds: string[]): Promise<Set<string>> {
  if (!contactId || !eventIds.length) return new Set();
  const { rows } = await getPool().query<{ event_id: string }>(
    `SELECT event_id FROM event_reminder_subs WHERE contact_id = $1 AND kind = 'slides' AND status IN ('pending','sent') AND event_id = ANY($2::uuid[])`,
    [contactId, eventIds]
  ).catch(() => ({ rows: [] as { event_id: string }[] }));
  return new Set(rows.map((r) => r.event_id));
}

export function statusOf(docs: DocLite[], skipped: boolean): SlidesStatus {
  if (docs.some(visible)) return 'ready';
  return skipped ? 'none' : 'pending';
}

/** 活动页「课件」块：不是讲座、也没挂公开课件 → null（小程序不出这一块） */
export async function eventSlidesState(slug: string, contactId: string | null) {
  const pool = getPool();
  const { rows } = await pool.query<{ id: string; is_lecture: boolean }>(`SELECT e.id, ${lectureSql('e')} AS is_lecture FROM events e WHERE e.slug = $1`, [slug]);
  const ev = rows[0];
  if (!ev) return { isLecture: false, slides: null };
  const docs = await docsFor([ev.id]);
  const pub = docs.filter(visible);
  const isLecture = ev.is_lecture || pub.length > 0;
  const s = contactId ? await staffFor(contactId).catch(() => null) : null;
  const canUpload = staffCan(s, 'ops');
  if (!isLecture) {
    // 认不出是讲座（没选讲座模板、标题也没关键词）：普通人不出这一块；运营看到细细一行「这场有课件？上传课件 ›」，
    // 免得真讲座因为标题没写「讲座」就传不上（传了公开课件后这场就算讲座了）
    if (!canUpload) return { isLecture: false, slides: null };
    return {
      isLecture: false,
      slides: { status: 'pending' as SlidesStatus, docs: [] as SlideDoc[], notifyOn: false, canUpload: true, notLecture: true, eventId: ev.id,
        staffDocs: docs.map((d): StaffSlideDoc => ({ ...lite(d), id: d.id, isPublic: visible(d) })) }
    };
  }
  const skipped = (await skippedSlideEvents()).includes(ev.id);
  return {
    isLecture: true,
    slides: {
      status: statusOf(docs, skipped),
      docs: pub.map(lite),
      notifyOn: (await notifyOnFor(contactId, [ev.id])).has(ev.id),
      canUpload,
      // 运营才给：活动 id（手机上传接口用）、全部几份（含没公开的）
      ...(canUpload ? { eventId: ev.id, staffDocs: docs.map((d): StaffSlideDoc => ({ ...lite(d), id: d.id, isPublic: visible(d) })) } : {})
    }
  };
}

const ymd = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles' }).format(d);

/**
 * 「课件 ›」列表：已开始的讲座类活动（is_listed、没取消），新的在前；一次 20 场，before=上一页最后一场的开始时间（ISO）往前翻。
 * 挂了公开课件的活动不管标题都列。
 */
export async function listLectures(contactId: string | null, opts: { before?: string | null; limit?: number } = {}) {
  const limit = Math.min(50, Math.max(1, opts.limit ?? 20));
  const before = opts.before && !Number.isNaN(Date.parse(opts.before)) ? new Date(opts.before) : null;
  const { rows } = await getPool().query<{ id: string; slug: string; title: string; starts_at: Date; ends_at: Date | null }>(
    `SELECT e.id, e.slug, e.title, e.starts_at, e.ends_at FROM events e
      WHERE e.is_listed AND e.event_status <> 'cancelled' AND e.starts_at <= now()
        AND ($1::timestamptz IS NULL OR e.starts_at < $1)
        AND (${lectureSql('e')} OR EXISTS (SELECT 1 FROM chamber_docs xd WHERE xd.event_id = e.id AND xd.is_public AND jsonb_array_length(xd.pages) > 0))
      ORDER BY e.starts_at DESC LIMIT $2`,
    [before, limit + 1]
  );
  const more = rows.length > limit;
  const evs = rows.slice(0, limit);
  const ids = evs.map((e) => e.id);
  const [docs, skipped, on] = await Promise.all([docsFor(ids), skippedSlideEvents(), notifyOnFor(contactId, ids)]);
  const now = Date.now();
  return {
    lectures: evs.map((e) => {
      const mine = docs.filter((d) => d.event_id === e.id);
      const end = e.ends_at ?? new Date(new Date(e.starts_at).getTime() + 2 * 3600_000);
      return {
        eventSlug: e.slug, title: e.title, date: ymd(e.starts_at), startsAt: new Date(e.starts_at).toISOString(), ended: end.getTime() < now,
        status: statusOf(mine, skipped.includes(e.id)), docs: mine.filter(visible).map(lite), notifyOn: on.has(e.id)
      };
    }),
    nextBefore: more ? new Date(evs[evs.length - 1].starts_at).toISOString() : null
  };
}
