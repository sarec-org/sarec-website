/**
 * 指令 165 第 3 条：节日祝福缺图检查（只测 greetingGaps / gapMail，不发信）。
 * 全部在一个事务里做、最后 ROLLBACK，库里什么都不留。
 * 用法：DATABASE_URL=<测试库或本机库> pnpm dlx tsx scripts/crm-greeting-gap-tests.ts --i-know-this-is-not-production
 */
import assert from 'node:assert/strict';
import { getPool } from '@/lib/db/client';
import { guardNotProduction } from './_guard';
import { GAP_DAYS, gapMail, greetingGaps } from '@/lib/org/greetingGap';

guardNotProduction();
const pool = getPool();
let passed = 0;
const ok = (n: string) => { passed++; console.log(`  ✓ ${n}`); };

async function main() {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    // 只看测试自己建的节日：先把别的节日在事务里停掉（ROLLBACK 后恢复）
    await c.query(`UPDATE festivals SET active = false`);
    await c.query(`INSERT INTO poster_categories (key, name, tier, sort, purpose) VALUES ('greet_t165a', '测试有图', 1, 99, 'greeting'), ('greet_t165b', '测试没图', 1, 99, 'greeting')`);
    await c.query(
      `INSERT INTO poster_templates (code, category_key, name, image_url, thumb_url, layout, sort, source, purpose)
       VALUES ('t165-a-1', 'greet_t165a', '测试图', 'https://example.com/l.jpg', 'https://example.com/t.jpg', 1, 1, 't165', 'greeting')`
    );
    await c.query(
      `INSERT INTO festivals (key, name, kind, greet_category_key, sort) VALUES
         ('t165_has', '测试有图节', 'intl', 'greet_t165a', 900), ('t165_none', '测试没图节', 'intl', 'greet_t165b', 901),
         ('t165_nocat', '测试没分类节', 'intl', NULL, 902), ('t165_far', '测试远节', 'intl', NULL, 903), ('t165_past', '测试已过节', 'intl', NULL, 904)`
    );
    await c.query(
      `INSERT INTO festival_dates (festival_key, date) VALUES
         ('t165_has', '2030-03-10'), ('t165_none', '2030-03-10'), ('t165_nocat', '2030-03-01'), ('t165_far', '2030-03-20'), ('t165_past', '2030-02-27')`
    );
    const g = await greetingGaps('2030-03-01', c);
    const keys = g.map((x) => x.key);
    assert.deepEqual(keys, ['t165_nocat', 't165_none']);
    ok('14 天内：没分类的、分类里没上架图的 → 报；有图的不报；按日期从近到远');
    assert.ok(!keys.includes('t165_far') && GAP_DAYS === 14);
    ok('19 天后的节日不报（只看 14 天内）');
    assert.ok(!keys.includes('t165_past'));
    ok('已经过了的节日不报');
    await c.query(`UPDATE poster_templates SET status = 'hidden' WHERE code = 't165-a-1'`);
    const g2 = await greetingGaps('2030-03-01', c);
    assert.ok(g2.some((x) => x.key === 't165_has'));
    ok('图下架了 → 也算没图，会报');
    const m = gapMail(g, 'https://example.org');
    assert.match(m.subject, /测试没分类节（今天）还没有祝福图，另有 1 个节日也缺/);
    assert.match(m.text, /节日表里还没挂祝福分类/);
    assert.match(m.text, /祝福分类里还没有上架的图/);
    ok('提醒邮件：标题说最近的那个，正文列全部');
    await c.query('ROLLBACK');
  } catch (e) {
    await c.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    c.release();
  }
  console.log(`\n全部通过：${passed} 项`);
}

main()
  .catch((e) => { console.error('✗ 失败：', e); process.exitCode = 1; })
  .finally(() => pool.end());
