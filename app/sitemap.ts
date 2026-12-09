import type { MetadataRoute } from 'next';
import { SITE_URL } from '@/lib/seo';
import { getPool } from '@/lib/db/client';
import { listArticles } from '@/lib/geo/content';
import {
  listEvents,
  listNews,
  listProjects
} from '@/lib/cms/content';

// 静态路由(无可靠内容更新时间来源 → 不输出 lastModified;
// 禁止用 new Date()/构建时间/部署时间/请求时间冒充内容更新时间)。
// 注:
//  - 裸首页 '/' 现为 308 永久跳转到 '/zh',不进 sitemap(sitemap 只收真实 200 URL)。
//  - '/zh/contact/thanks' 为 noindex 页,不进 sitemap。
//  - '/zh/legal/privacy' 已 308 归并到站点级 '/legal/privacy',只收后者。
//  - services 子页收录范围本轮维持现状(不因路由存在而增删)。
const staticRoutes = [
  '/zh',
  '/zh/about',
  '/zh/about/founder',
  '/zh/services',
  '/zh/services/strategy',
  '/zh/services/development',
  '/zh/services/due-diligence',
  '/zh/services/capital',
  '/zh/services/geo',
  '/zh/services/ai-visibility',
  '/zh/services/consulting',
  '/zh/tools',
  '/zh/tools/mortgage',
  '/zh/tools/1031',
  '/zh/tools/roi-model',
  '/zh/tools/glossary',
  '/zh/projects',
  '/zh/case-studies',
  '/zh/case-studies/4136-rosewood',
  '/zh/research',
  '/zh/research/cap-rate-irr-roe',
  '/zh/research/chinese-investors-us-real-estate-risks',
  '/zh/research/lp-gp-structure',
  '/zh/research/los-angeles-ed1-affordable-housing',
  '/zh/research/us-real-estate-development-process',
  '/zh/research/risk-checklist',
  '/zh/research/eb5',
  '/zh/research/framework',
  '/zh/research/investment-pitfalls',
  // GEO YAML/TS 文章(含旗舰文)不再硬编码,统一由下方 listArticles 动态收录,
  // 新发文自动进 sitemap,无需再手改本文件。
  '/zh/contact',
  '/zh/news',
  '/zh/members',
  '/zh/membership',
  '/zh/join',
  '/zh/strategic-partners',
  '/zh/events',
  '/zh/legal',
  '/zh/legal/risk-disclosure',
  '/legal/privacy',
  '/zh/legal/disclaimer'
];

function priorityFor(route: string): number {
  if (route === '/zh') return 1;
  if (route === '/zh/services' || route === '/zh/projects' || route === '/zh/contact') return 0.9;
  return 0.7;
}

// 指令 160：活动回顾页从数据库实时取（后台一发布就进 sitemap，不用重新部署）
export const dynamic = 'force-dynamic';

/**
 * 指令 160：已发布的活动回顾页（/zh/e/<slug>/recap）。只收：活动公开（is_listed）、没取消、回顾已审核发布。
 * lastModified 用回顾的发布时间（可靠的内容日期）。数据库连不上就不收这一组，sitemap 其他部分照常。
 */
async function recapEntries(): Promise<MetadataRoute.Sitemap> {
  try {
    const { rows } = await getPool().query<{ slug: string; published_at: Date | null }>(
      `SELECT e.slug, r.published_at FROM event_recaps r JOIN events e ON e.id = r.event_id
        WHERE r.status = 'published' AND e.is_listed AND e.event_status <> 'cancelled' ORDER BY e.starts_at DESC LIMIT 500`
    );
    return rows.map((r) => ({
      url: `${SITE_URL}/zh/e/${encodeURIComponent(r.slug)}/recap`,
      ...(r.published_at ? { lastModified: new Date(r.published_at) } : {}),
      changeFrequency: 'monthly' as const,
      priority: 0.7
    }));
  } catch {
    return [];
  }
}

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const staticEntries: MetadataRoute.Sitemap = staticRoutes.map((route) => ({
    url: `${SITE_URL}${route}`,
    changeFrequency: 'weekly',
    priority: priorityFor(route)
  }));

  // 草稿防泄漏第二道闸:仅 status='published' 的 GEO 文章进 sitemap;草稿天然排除。
  // 与硬编码列表去重(标准 research 页已在上方硬编码),避免重复条目。
  // lastModified 仅当内容源存在可靠 updatedAt/publishedAt 时才输出(禁止用构建/部署时间冒充)。
  const geoEntries: MetadataRoute.Sitemap = listArticles({ status: 'published' })
    .filter((a) => !staticRoutes.includes(`/zh/research/${a.slug}`))
    .map((a) => {
      const lastmod = a.updatedAt ?? a.publishedAt;
      return {
        url: `${SITE_URL}/zh/research/${a.slug}`,
        ...(lastmod ? { lastModified: new Date(lastmod) } : {}),
        changeFrequency: 'weekly' as const,
        priority: 0.7
      };
    });

  // CMS V2 动态条目 —— 新闻 / 活动 / 会员项目详情页。
  // lastModified 只用内容自带的可靠日期(发布日 / 开始日 / 资料核实日),
  // 与上方 geoEntries 同一原则:禁止用构建 / 部署 / 请求时间冒充内容更新时间。
  // 会员风采(PR-2):只收录已过【发布双闸】的条目 ——
  // accessor 已保证 published 与 publicationApproved 均为 true,未过审条目天然排除。
  const newsEntries: MetadataRoute.Sitemap = listNews().map((n) => ({
    url: `${SITE_URL}/zh/news/${n.slug}`,
    lastModified: new Date(n.publishedAt),
    changeFrequency: 'monthly' as const,
    priority: 0.6
  }));

  const eventEntries: MetadataRoute.Sitemap = listEvents().map((e) => ({
    url: `${SITE_URL}/zh/events/${e.slug}`,
    lastModified: new Date(e.startAt.slice(0, 10)),
    changeFrequency: 'monthly' as const,
    priority: 0.6
  }));

  const projectEntries: MetadataRoute.Sitemap = listProjects().map((p) => ({
    url: `${SITE_URL}/zh/projects/${p.slug}`,
    lastModified: new Date(p.lastVerified),
    changeFrequency: 'monthly' as const,
    priority: 0.7
  }));

  return [
    ...staticEntries,
    ...geoEntries,
    ...newsEntries,
    ...eventEntries,
    ...projectEntries,
    ...(await recapEntries())
    // GEO · J：会员档案（/zh/members/units/、/zh/members/profiles/）已在 robots.txt 隔离，
    // 不再列入 sitemap，避免「sitemap 收录但 robots 禁止」的冲突。
  ];
}
