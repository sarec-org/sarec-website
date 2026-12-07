/**
 * 官网一级导航（指令 147 / 148）：HeroV3B（首页）、InternalNav（内页电脑）、MobileNav（手机）三处共用这一份，顺序不变。
 * 关于 · 服务 · 会员项目 · 研究 · 课程 · 新闻与活动 · 会员风采；右边「联系 · 微信咨询」＋「加入商会」。
 * 「找工人 · 接活儿」不进一级导航（在页脚「服务」栏和服务页里）；「我的」只在登录后出现在顶上细栏。
 */
export const SITE_NAV = [
  { label: '关于', href: '/zh/about' },
  { label: '服务', href: '/zh/services' },
  { label: '会员项目', href: '/zh/projects' },
  { label: '研究', href: '/zh/research' },
  { label: '课程', href: '/zh/courses' },
  { label: '新闻与活动', href: '/zh/events' },
  { label: '会员风采', href: '/zh/members' }
] as const;
