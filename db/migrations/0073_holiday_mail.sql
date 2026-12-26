-- 0073：节日祝福邮件（指令 171）。节日当天洛杉矶时间 9 点给邮件通讯的全部收件人发一封祝福（商会公司版祝福图 + 称呼 + 两三句祝福）。
-- 每个节日、每一年、每个邮箱最多一封：唯一键 (holiday_key, year, email)，先插入占位再发（重跑、并发都不会重复）。
-- 开关、每个节日的开关、文字都放在 crm_settings（holiday_mail_live 没有这一行 = 关；这里不写任何设置）。
-- 只加不删：IF NOT EXISTS，可重复执行。
CREATE TABLE IF NOT EXISTS holiday_mail_sends (
  id            bigserial PRIMARY KEY,
  holiday_key   text NOT NULL,                 -- festivals.key（new_year / spring_festival …）
  year          integer NOT NULL,              -- 节日日期（洛杉矶）的年份
  email         text NOT NULL,                 -- 小写
  contact_id    uuid REFERENCES contacts(id) ON DELETE SET NULL,
  status        text NOT NULL DEFAULT 'claimed' CHECK (status IN ('claimed', 'sent', 'failed', 'skipped')),
  resend_id     text,
  error         text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  sent_at       timestamptz,
  delivered_at  timestamptz,
  opened_at     timestamptz,
  bounced_at    timestamptz,
  complained_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS holiday_mail_sends_once ON holiday_mail_sends (holiday_key, year, email);
CREATE INDEX IF NOT EXISTS holiday_mail_sends_resend_idx ON holiday_mail_sends (resend_id) WHERE resend_id IS NOT NULL;
