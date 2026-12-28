// 商会资料 PDF 原件：小程序下载只能走本站域名 → /files/* 直接转到图片存储（不经函数，不受 4.5MB 限制）
const BLOB_HOST = (() => {
  const m = /^vercel_blob_rw_([A-Za-z0-9]+)_/.exec(process.env.BLOB_READ_WRITE_TOKEN || '');
  return m ? `${m[1].toLowerCase()}.public.blob.vercel-storage.com` : null;
})();

/** @type {import('next').NextConfig} */
const nextConfig = {
  experimental: {
    // 名片模板库：服务器上用无头 Chrome 出图（不打包，原样随函数部署，含 chromium 压缩包）
    serverComponentsExternalPackages: ['@sparticuz/chromium', 'puppeteer-core', 'mupdf'],
    // AI 助手知识库在接口里同步读取 content/（文章、活动、新闻 YAML）；确保这些文件随函数一起部署
    outputFileTracingIncludes: {
      '/api/v1/agent/**': ['./content/**/*', './app/zh/(internal)/research/*/page.tsx'],
      // 1.4 会员下载模板（不放 public/，只经接口给会员）
      '/api/v1/tools/download/**': ['./private/tools/*'],
      // 1.7.0 模板海报成品图：出图用的中文字体（SIL OFL）
      '/api/v1/org/events/**': ['./lib/org/fonts/*'],
      // 1.7.0 节日祝福成品图：同一个字体
      '/api/v1/greetings/**': ['./lib/org/fonts/*', './lib/org/greetfonts/*', './lib/org/greetbase/*'],
      // 指令 171 节日祝福邮件的祝福图：同一个字体 ＋ 商会徽章
      '/api/v1/holiday-mail/**': ['./lib/org/fonts/*', './lib/org/greetfonts/*', './lib/org/greetbase/*'],
      // 指令 188：定时任务、后台发信前也要先出一张祝福图核对（同一段出图代码）
      '/api/cron/holiday-mail': ['./lib/org/fonts/*', './lib/org/greetfonts/*', './lib/org/greetbase/*'],
      '/api/v1/staff/holiday-mail': ['./lib/org/fonts/*', './lib/org/greetfonts/*', './lib/org/greetbase/*'],
      // 指令 133 周五会嘉宾海报（后台出图）：中文字体＋商会 logo
      '/api/v1/staff/events/*/guest-poster': ['./lib/org/fonts/*'],
      '/api/v1/cards/**': ['./node_modules/.pnpm/@sparticuz+chromium@*/node_modules/@sparticuz/chromium/bin/**'],
      // 商会资料：PDF 逐页转图用 MuPDF（WebAssembly）
      '/api/v1/staff/docs/**': ['./node_modules/.pnpm/mupdf@*/node_modules/mupdf/dist/**', './lib/org/fonts/*'],
      // 指令 103 / 104 讲座课件：活动页「传课件」也要 MuPDF（逐页转图、压图、加扫码页）和中文字体（扫码页）
      '/api/v1/staff/events/*/slides': ['./node_modules/.pnpm/mupdf@*/node_modules/mupdf/dist/**', './lib/org/fonts/*']
    }
  },
  images: {
    // 小程序内容图片统一走本站 /_next/image 压缩；视频封面放在 R2 媒体桶
    remotePatterns: [
      { protocol: 'https', hostname: 'pub-750866849946432cb842827f7414652c.r2.dev', pathname: '/**' },
      // 1.2：活动相册、封面、头像、商会微信二维码（Vercel Blob）
      { protocol: 'https', hostname: '*.public.blob.vercel-storage.com', pathname: '/**' },
      // 测试窗口记录：封面写成本站绝对地址（https://本站/images/…）时，小程序走 /_next/image 会 400、显示空块。允许本站自己的图片路径
      { protocol: 'https', hostname: 'sinoamericanrec.org', pathname: '/images/**' },
      { protocol: 'https', hostname: 'www.sinoamericanrec.org', pathname: '/images/**' },
      { protocol: 'https', hostname: 'sarec-crm-preview.vercel.app', pathname: '/images/**' }
    ]
  },
  async rewrites() {
    return BLOB_HOST ? [{ source: '/files/:path*', destination: `https://${BLOB_HOST}/:path*` }] : [];
  },
  async redirects() {
    return [
      // 后台综合优化（11/21）：顶栏 13 → 7，搬了家的后台页面旧网址自动跳到新位置（以前邮件里的链接不失效）；清单在 components/crm/staff/staff-redirects.json
      ...require('./components/crm/staff/staff-redirects.json').map((r) => ({ source: r.from, destination: r.to, permanent: false })),
      // 首页语言跳转:裸首页 / → /zh 用永久 308(带 Location),取代 app/page.tsx 的 RSC redirect()
      // ——后者被 Vercel 缓存成无 Location 的 307,Googlebot 跟不过去,致首页/权重无法传给 /zh。
      { source: '/', destination: '/zh', permanent: true },
      // /zh/join 现为在线入会真实页面（Gate 2 M2），旧的 join→contact 重定向已移除。
      // 隐私政策统一到站点级 /legal/privacy，旧 /zh/legal/privacy 301 归并（不维护两份）。
      { source: '/zh/legal/privacy', destination: '/legal/privacy', permanent: true },
      { source: '/zh/legal/privacy/', destination: '/legal/privacy', permanent: true },
      { source: '/zh/investigate', destination: '/zh/research', permanent: true },
      { source: '/zh/investigate/', destination: '/zh/research', permanent: true },
      { source: '/zh/reg', destination: '/zh/contact/#membership', permanent: true },
      { source: '/zh/login', destination: '/zh/contact/', permanent: true },
      // Deck 外目录回收 (T4.1 / T4.2)
      { source: '/zh/activity', destination: '/zh/events', permanent: true },
      { source: '/zh/activity/:path*', destination: '/zh/events', permanent: true },
      { source: '/zh/solutions', destination: '/zh/services', permanent: true },
      { source: '/zh/solutions/:path*', destination: '/zh/services', permanent: true },
      // GSC 旧栏目 URL 回收 —— 裸(无 /zh 前缀)历史路径,Search Console 报 404 (GSC-Index-Redirect-1)
      { source: '/activity', destination: '/zh/events', permanent: true },
      { source: '/investigate', destination: '/zh/research', permanent: true }
    ];
  }
};

module.exports = nextConfig;
