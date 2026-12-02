/**
 * 钱的字样（小程序里不许出现金额、收款方式、账号）——接龙（1.7.2）和发活动页（1.7.4 R174-1：活动名称、海报大字、本期主题、主讲嘉宾）共用一套。
 * 小程序 pages/jielong/edit.js、pages/org/edit.js 抄的是同一套正则，改这里要一起改（scripts/money-174-tests.ts 两边对照）。
 */
// 拦：钱数（$200、¥300、200 元、50 美元、RMB 100、30 刀…）、收款方式 / 账号（转账、汇款、Zelle、Venmo、支付宝、收款码、卡号…）、AA 制。
// 放行："费用和交法见活动海报"、"费用自理"这种不带数字、不带收款方式的句子。
const MONEY: RegExp[] = [
  /[$¥￥€£]\s*\d[\d,.]*/,
  /\d[\d,.]*\s*(?:元|块钱|美元|美金|刀|人民币|港币|加币|RMB|USD|CNY|dollars?|bucks)/i,
  /(?:RMB|USD|CNY|US\$)\s*\d[\d,.]*/i,
  /收款|转账|汇款|打款|付款|代收|红包|支付宝|微信支付|Zelle|Venmo|PayPal|Cash\s?App|收款码|付款码|账号|帐号|卡号|银行卡/i,
  // AA 只认大写、前后不挨着英文字母（Isaac / Aaron / Bazaar 不算）
  /(?:^|[^A-Za-z])(AA制?)(?![A-Za-z])/i,
  // 「N 块」照拦；只放行「第 N 块」和「N 块场地 / 地 / 板 / 区」这类说场地的（回归 R172-14）
  /(?:^\s*|[^第\d,.\s]\s*)(\d[\d,.]*\s*块)(?!\s*(?:场地|空地|草坪|地|板|区|木板|白板|屏))/
];
export function moneyHit(text: string): string | null {
  for (const re of MONEY) {
    const m = re.exec(text || '');
    if (m) return (m[1] || m[0]).trim();
  }
  return null;
}

