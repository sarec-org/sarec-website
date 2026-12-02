-- 0066：活动「成品海报」（指令 136，东哥原话：上传一张竖版成品图，小程序活动详情页顶部整张原样显示；邀请海报、转发卡片也直接用这张）。
-- events 加 4 列（都可空，空 = 没传成品海报，一切照旧）：
--   finished_poster_url   成品海报（原比例，只压缩不裁切；过微信图片检测，image_checks.target = 'event_poster:<活动 id>'）
--   finished_share_url    转发卡片用图：成品海报上半部分按 5:4 裁好的一张（服务器上传时就裁好）
--   finished_poster_ai    上传时勾了「本图含 AI 生成内容」（我们不在图上叠任何东西，只记下来）
--   finished_poster_at    什么时候传的（图片地址带随机名，换图自动换新）
-- 只加列，不改任何已有数据。可重复执行。
ALTER TABLE events ADD COLUMN IF NOT EXISTS finished_poster_url text;
ALTER TABLE events ADD COLUMN IF NOT EXISTS finished_share_url text;
ALTER TABLE events ADD COLUMN IF NOT EXISTS finished_poster_ai boolean;
ALTER TABLE events ADD COLUMN IF NOT EXISTS finished_poster_at timestamptz;
