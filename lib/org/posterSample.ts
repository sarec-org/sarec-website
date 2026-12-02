/**
 * 1.7.4 选海报的「效果图」：新版式模板（fill_layout ≠ legacy）按示例字出一张成品样子，用户挑模板时一眼看出成品。
 * ------------------------------------------------------------------
 * - 接口：GET /api/v1/poster-img/<模板 id>/<版本>-<SAMPLE_REV>/{st,sl}.jpg（st 小图 360×540，sl 大图 1080×1620）。旧模板（legacy）没有效果图，404。
 * - 按模板出一次存起来：Vercel Blob poster-templates/_sample/<prod|preview>/<id>_v<版本>_r<SAMPLE_REV>_{st,sl}.jpg。
 *   先看 Blob 里有没有，有就直接给；没有才现出（约 1–2 秒）并存进去。同一函数实例里再加一层内存缓存。
 *   正式站和预览分开存（预览改了画法不会把正式站的效果图带歪）。改了示例字或画法 → SAMPLE_REV +1，地址跟着换。
 * - 示例字：大标题用分类名（指令 128 默认），本期主题 / 主讲嘉宾按分类给一句常见的；主办方「中美房地产商会」（商会会徽）。
 * - 报名码位放一个「码的样子」（三个定位角＋固定花纹，不是真码，扫不出东西），不调微信。
 * - 出图和真海报同一个函数（renderFillPoster），「AI生成」标识照样印。
 * - 1.7.4 也在这里：活动填了「海报大字」（org_events.poster_title）时换掉程序画的大标题（withPosterTitle）。
 */
import { put } from '@vercel/blob';
import sharp from 'sharp';
import { getPool } from '@/lib/db/client';
import { aiBadgeConfig } from './aiBadge';
import { SAMPLE_REV, fetchTemplateImage, type PosterTemplate, type SampleSize } from './posterTemplates';
import { fillInfoOf, isFillLayout, parseFillOpts, renderFillPoster, type FillInfo } from './posterFill';

export const SAMPLE_SIZES = { st: { w: 360, h: 540 }, sl: { w: 1080, h: 1620 } } as const;

const clean = (s: string | null | undefined) => String(s ?? '').replace(/\s+/g, ' ').trim();

/** 分类 → [本期主题, 主讲嘉宾]（嘉宾只给讲座一类；牌局、聚餐、看房不放嘉宾） */
const SAMPLE_TEXT: Record<string, [string, string]> = {
  friday_meeting: ['2027 南加州商业地产：利率变化中的机会', '陈思远 · 资深商业地产投资人'],
  seminar: ['2027 南加州房市展望：买房、换房怎么选', '陈思远 · 资深商业地产投资人'],
  roundtable: ['利率回落后，中小企业主怎么配置资产', '陈思远 · 资深商业地产投资人'],
  mixer: ['跨境置业经验分享：加州买房的那些坑', ''],
  guandan: ['以牌会友，新手欢迎，老会员现场带打', ''],
  mahjong: ['以牌会友，新手欢迎，现场有老会员带', ''],
  dinner: ['南加州粤菜，欢迎带家属', ''],
  open_house: ['Irvine 新房社区三处样板房，现场有经纪讲解', ''],
  appreciation: ['感谢一年来的支持：会员答谢茶会，现场有小礼物', '']
};

/** 示例活动：2027-01-15（周五）晚上 7:00–9:00，洛杉矶 */
export function sampleEvent(categoryKey: string, categoryName: string) {
  const [theme, guest] = SAMPLE_TEXT[categoryKey] ?? ['', ''];
  return {
    title: categoryName || '活动名称', theme: theme || null, guest: guest || null,
    starts_at: new Date('2027-01-16T03:00:00Z'), ends_at: new Date('2027-01-16T05:00:00Z'), timezone: 'America/Los_Angeles',
    location_name: '商会会所', address: '500 S Hacienda Blvd, City of Industry, CA 91745'
  };
}

/** 报名码位的「码的样子」：白底、三个定位角、中间固定花纹（不是真码） */
let qrShape: Promise<Buffer> | null = null;
function sampleQr(): Promise<Buffer> {
  if (!qrShape) {
    const N = 25;
    const u = 16;
    const cells: string[] = [];
    const finder = (x: number, y: number) =>
      cells.push(`<rect x="${x * u}" y="${y * u}" width="${7 * u}" height="${7 * u}" fill="#0F1F33"/><rect x="${(x + 1) * u}" y="${(y + 1) * u}" width="${5 * u}" height="${5 * u}" fill="#fff"/><rect x="${(x + 2) * u}" y="${(y + 2) * u}" width="${3 * u}" height="${3 * u}" fill="#0F1F33"/>`);
    finder(0, 0); finder(N - 7, 0); finder(0, N - 7);
    let seed = 7;
    for (let y = 0; y < N; y++) {
      for (let x = 0; x < N; x++) {
        const inFinder = (x < 8 && y < 8) || (x >= N - 8 && y < 8) || (x < 8 && y >= N - 8);
        seed = (seed * 1103515245 + 12345) & 0x7fffffff;
        if (!inFinder && seed % 5 < 2) cells.push(`<rect x="${x * u}" y="${y * u}" width="${u}" height="${u}" fill="#0F1F33"/>`);
      }
    }
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${N * u}" height="${N * u}"><rect width="100%" height="100%" fill="#fff"/>${cells.join('')}</svg>`;
    qrShape = sharp(Buffer.from(svg)).png().toBuffer();
  }
  return qrShape;
}

const envTag = () => (process.env.VERCEL_ENV === 'production' ? 'prod' : 'preview');
export const samplePath = (t: Pick<PosterTemplate, 'id' | 'version'>, size: SampleSize) =>
  `poster-templates/_sample/${envTag()}/${t.id}_v${t.version}_r${SAMPLE_REV}_${size}.jpg`;
/** 现出一张（两种尺寸一起出） */
export async function renderSample(t: PosterTemplate, via?: string): Promise<Record<SampleSize, Buffer>> {
  if (!isFillLayout(t.fill_layout)) throw new Error('旧模板没有效果图');
  const pool = getPool();
  const { rows: cat } = await pool.query<{ name: string }>(`SELECT name FROM poster_categories WHERE key = $1`, [t.category_key]);
  const catName = cat[0]?.name ?? '';
  const opts = parseFillOpts(t.fill_opts);
  const [image, qr, badge] = await Promise.all([fetchTemplateImage(t, 'l', via), sampleQr(), aiBadgeConfig(pool)]);
  const png = await renderFillPoster({
    image, layout: t.fill_layout, opts, qr, badge, badgePos: t.badge_pos,
    info: fillInfoOf(sampleEvent(t.category_key, catName), '中美房地产商会', opts, clean, null, catName)
  });
  const sl = await sharp(png).flatten({ background: '#FFFFFF' }).jpeg({ quality: 84, mozjpeg: true }).toBuffer();
  const st = await sharp(png).flatten({ background: '#FFFFFF' }).resize(SAMPLE_SIZES.st.w, SAMPLE_SIZES.st.h, { fit: 'cover' }).jpeg({ quality: 80, mozjpeg: true }).toBuffer();
  return { st, sl };
}

const mem = new Map<string, Buffer>();
const MEM_MAX = 24;
const inflight = new Map<string, Promise<Record<SampleSize, Buffer>>>();
const remember = (k: string, b: Buffer) => {
  mem.set(k, b);
  if (mem.size > MEM_MAX) mem.delete(mem.keys().next().value as string);
};

/** Blob 里存的那张（模板图和效果图在同一个 Blob 库：用模板图地址的域名拼）；没有 / 取不到 → null */
async function fromBlob(t: PosterTemplate, size: SampleSize): Promise<Buffer | null> {
  try {
    const origin = new URL(t.image_url).origin;
    const res = await fetch(`${origin}/${samplePath(t, size)}`, { cache: 'no-store', headers: { 'User-Agent': 'sarec-poster/1.0' } });
    if (!res.ok || !(res.headers.get('content-type') ?? '').startsWith('image/')) return null;
    return Buffer.from(await res.arrayBuffer());
  } catch {
    return null;
  }
}

/** 效果图：内存 → Blob → 现出并存 Blob（存不进去也照样给图，下次再出） */
export async function getSample(t: PosterTemplate, size: SampleSize, via?: string): Promise<Buffer> {
  const key = samplePath(t, size);
  const hit = mem.get(key);
  if (hit) return hit;
  const stored = await fromBlob(t, size);
  if (stored) {
    remember(key, stored);
    return stored;
  }
  const flight = `${t.id}_${t.version}`;
  let p = inflight.get(flight);
  if (!p) {
    p = renderSample(t, via).then(async (imgs) => {
      if (process.env.BLOB_READ_WRITE_TOKEN) {
        const opt = { access: 'public' as const, contentType: 'image/jpeg', addRandomSuffix: false };
        await Promise.all((Object.keys(imgs) as SampleSize[]).map((s) => put(samplePath(t, s), imgs[s], opt)))
          .catch((e) => console.error('[poster sample] 存 Blob 没成功', e instanceof Error ? e.message : 'unknown'));
      }
      return imgs;
    }).finally(() => inflight.delete(flight));
    inflight.set(flight, p);
  }
  const imgs = await p;
  (Object.keys(imgs) as SampleSize[]).forEach((s) => remember(samplePath(t, s), imgs[s]));
  return imgs[size];
}

/**
 * 活动填了「海报大字」：大标题换成它；没填本期主题时，活动名称（和海报大字不一样的话）印在主题行，不丢。
 * 没填海报大字 → 原样（活动标题 12 字以内用标题，超过用分类名，整句印在主题行）。
 */
export function withPosterTitle(info: FillInfo, ev: { title: string; theme?: string | null; poster_title?: string | null }): FillInfo {
  const pt = clean(ev.poster_title);
  if (!pt) return info;
  const title = clean(ev.title);
  const theme = clean(ev.theme);
  const same = title.replace(/\s+/g, '') === pt.replace(/[\s｜]+/g, '');
  return { ...info, bigTitle: pt, theme: theme || (same ? '' : title), themeLabel: !!theme };
}
