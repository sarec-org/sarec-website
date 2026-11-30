/**
 * 指令 124（改法说明第 7、8 条）：讲座课件的几个判断，手机工作台活动列表和「今天要办的事」共用。
 * 这个文件很小，不引 slides.ts 那一堆（图片存储、PDF、小程序码），工作台首页也能放心用。
 */
import { getPool } from '@/lib/db/client';
import { getSetting } from '@/lib/crm/orders';

/**
 * 讲座类活动：筹备清单选的是「讲座」模板（event_prep.template_key = 'lecture'），
 * 或者标题里有讲座 / 论坛 / 讲堂 / 分享会 / 研讨 / 课程 / 培训（没建筹备清单的老活动靠标题认）。
 */
export const lectureSql = (e = 'e') =>
  `(EXISTS (SELECT 1 FROM event_prep lp WHERE lp.event_id = ${e}.id AND lp.template_key = 'lecture') OR ${e}.title ~ '(讲座|论坛|讲堂|分享会|研讨|课程|培训)')`;

/** 这场还没有「已公开、有页面」的课件（挂了一份没公开的也算没有） */
export const noPublicSlidesSql = (e = 'e') =>
  `NOT EXISTS (SELECT 1 FROM chamber_docs pd WHERE pd.event_id = ${e}.id AND pd.is_public AND jsonb_array_length(pd.pages) > 0)`;

/** 这场挂了课件但还没公开 */
export const hiddenSlidesSql = (e = 'e') =>
  `EXISTS (SELECT 1 FROM chamber_docs hd WHERE hd.event_id = ${e}.id AND NOT (hd.is_public AND jsonb_array_length(hd.pages) > 0))`;

/** 点过「这场没有课件」的活动（0057 的 lecture_slides_skips；表还没建时读老的 crm_settings.slides_skip） */
export async function skippedSlideEvents(): Promise<string[]> {
  try {
    const { rows } = await getPool().query<{ id: string }>(`SELECT event_id::text AS id FROM lecture_slides_skips`);
    return rows.map((r) => r.id);
  } catch (e) {
    if ((e as { code?: string })?.code !== '42P01') throw e;
    const v = await getSetting<string[]>(getPool(), 'slides_skip', []);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  }
}
