-- 0058：1.7.2 名片上的二维码 = 名片主人自己的微信码（指令 106 第 4 条；东哥 11/24 定：没传就不显示）。
-- 只给 member_cards 加一列 wechat_qr_url（本人上传、并且图片检测通过之后才写进来）。
-- 和公司 logo / 名片项目照片一样走"检测完才公开"（迁移 0048 的 image_checks）：
--   上传后先记一行 image_checks（target = card_wxqr:<联系人id>，status = pending），这一列不动；
--   微信推回"通过"或工作人员在后台放行，才把地址写进这一列，名片图 / 名片页才画出来。
-- 名片图上不再画小程序码：有这一列就画本人微信码 + 「扫码加我微信」，没有就不画任何码。
-- 可重复执行（第二遍只有"已存在，跳过"提示）；老数据一行不动（老名片这一列都是空 = 不显示码）。
-- 依赖：迁移 0048（image_checks）已跑过——代码在 0048 没跑时不接受上传。

ALTER TABLE member_cards ADD COLUMN IF NOT EXISTS wechat_qr_url text;
