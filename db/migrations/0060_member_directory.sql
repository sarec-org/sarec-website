-- 0060：1.7.3「会员企业名录」（指令 113 B）。
-- 只新建一张表 member_directory：会员本人在小程序「我的」里登记自己公司的一条，工作人员在「等你处理」里一键放行才上架。
--   · 一个人（contact）最多一条（contact_id 唯一）；联系人名片 = 他自己的电子名片（member_cards，含 1.7.2 本人微信码），不另存联系方式。
--   · logo 走"检测完才公开"（迁移 0048 的 image_checks，target = dir_logo:<联系人id>）：通过之前这一列不动，本人看到新图；
--     没传 logo 的，显示时用他名片上已通过检测的公司 logo（member_cards.logo_url）。
--   · 一句话、公司名、服务地区、执照号保存时过微信文本检测（risky 不让存），而且不许出现价格 / 金额字样。
--   · 状态只有三种：pending 待审 / listed 上架 / hidden 下架（工作人员下架、不放行、本人撤下都是 hidden，原因写 hidden_reason）。
--   · 置顶、排序只在后台改；小程序和接口里不出现价格、付款（以后收费线下或网站缴费链接走，不在这张表）。
--   · 展示时还要实时看会籍：会籍过期的人的条目自动不出（不改状态，续费后自动回来）。
-- 只依赖 contacts 表和 PostgreSQL 13+ 自带的 gen_random_uuid()；不改任何已有表、不改任何已有约束，老数据一行不动。
-- 可重复执行（第二遍只有"已存在，跳过"提示）。代码以"member_directory 表存在"判断这次迁移跑过没有，没跑时小程序显示"还没开通"。

CREATE TABLE IF NOT EXISTS member_directory (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  contact_id     uuid NOT NULL UNIQUE REFERENCES contacts(id) ON DELETE CASCADE,
  company        text NOT NULL CHECK (char_length(company) BETWEEN 1 AND 60),
  -- 已通过图片检测的 logo（检测中的新图在 image_checks 里，通过后才写进来）
  logo_url       text,
  -- 一句话介绍（≤ 40 字）
  tagline        text CHECK (tagline IS NULL OR char_length(tagline) <= 40),
  -- 分类 key（lib/crm/directory.ts 的 DIR_CATEGORIES：lawyer / accounting / loan / insurance / realty / design / architecture / escrow / property / other）
  category       text NOT NULL CHECK (category ~ '^[a-z_]{2,30}$'),
  -- 服务地区（REGIONS 里的，可多选；另加「全美」）
  areas          text[] NOT NULL DEFAULT '{}',
  -- 执照号（选填，本人填写，商会不核验，页面上照这样写明）
  license_no     text CHECK (license_no IS NULL OR char_length(license_no) <= 40),
  status         text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'listed', 'hidden')),
  -- 下架 / 不放行 / 本人撤下的原因（本人在「我的」里看得到）
  hidden_reason  text,
  -- 微信文本检测结果：pass / review / skipped / error（risky 的根本存不进来）
  sec_status     text,
  pinned         boolean NOT NULL DEFAULT false,
  -- 排序：数字小的在前（同为置顶 / 同为不置顶时比较）
  sort_order     integer NOT NULL DEFAULT 0,
  submitted_at   timestamptz NOT NULL DEFAULT now(),
  reviewed_at    timestamptz,
  reviewed_by    text,
  -- 第一次上架的时间（看板「会员企业上新」按这个算，改资料重新放行不算"上新"）
  first_listed_at timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);

-- 小程序列表：上架的按 置顶 → 排序 → 第一次上架时间
CREATE INDEX IF NOT EXISTS member_directory_listed_idx ON member_directory (category, pinned DESC, sort_order, first_listed_at) WHERE status = 'listed';
-- 「等你处理」：待审的按提交时间
CREATE INDEX IF NOT EXISTS member_directory_pending_idx ON member_directory (submitted_at) WHERE status = 'pending';
