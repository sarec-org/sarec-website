#!/usr/bin/env node
/**
 * 「周五例会」分类 15 张新版式模板（指令 126；清单 db/seed/friday_meeting_174.json）上架用。三个子命令，都可重复执行：
 *
 *   node scripts/poster-friday-seed.mjs images <输出目录>
 *       把 15 张底图（海报模板库里的 PNG）转成 大图 1080×1620 / 小图 300×450 JPEG（和后台上传 makeImages 同参数），
 *       文件名 <编号>_{l,t}.jpg，另写 sha256.txt。只读海报模板库，不连网。
 *   node scripts/poster-friday-seed.mjs upload <图目录> --env <含 BLOB_READ_WRITE_TOKEN 的文件> [--dry]
 *       传到 Vercel Blob：poster-templates/friday_meeting/<编号>_{l,t}_v1.jpg（不加随机后缀，和已上线模板同一规则）。
 *       传之前先 head：已经有、而且大小一样就跳过（断点续传 / 第二遍什么都不传）。最后一行打印 BLOB_HOST=<图片域名>（不是密钥）。
 *       令牌只读进本进程，不打印、不写进任何文件。
 *   node scripts/poster-friday-seed.mjs sql <输出.sql>
 *       生成入库 SQL（不带 BEGIN / COMMIT，由上线文件和 0062 放进同一个事务）：
 *       ① 建分类 friday_meeting「周五例会」（已有就不动）；② 15 张模板按编号 upsert（图片域名从库里现有模板图读，不写死）；
 *       ③ 旧的 6 张周五会（e3-friday-01…06，在分享会 / 交流沙龙）下架不删。要求 0062 已经跑过（用到 fill_layout / fill_opts）。
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SEED = JSON.parse(readFileSync(path.join(ROOT, 'db/seed/friday_meeting_174.json'), 'utf8'));
const LIB = path.join(homedir(), 'WeChatProjects/海报模板库');
const CAT = SEED.category.key;
const blobPath = (code, size) => `poster-templates/${CAT}/${code}_${size}_v1.jpg`;
const arg = (k, d) => {
  const i = process.argv.indexOf(k);
  return i > 0 ? process.argv[i + 1] : d;
};
const [cmd, target] = process.argv.slice(2);

async function images(out) {
  mkdirSync(out, { recursive: true });
  const lines = [];
  for (const t of SEED.templates) {
    const src = path.join(LIB, t.src);
    if (!existsSync(src)) throw new Error(`找不到底图 ${t.src}`);
    const large = await sharp(src, { failOn: 'none' }).rotate().resize(1080, 1620, { fit: 'cover', position: 'centre' }).jpeg({ quality: 86, mozjpeg: true }).toBuffer();
    const thumb = await sharp(large).resize(300, 450, { fit: 'cover' }).jpeg({ quality: 78, mozjpeg: true }).toBuffer();
    for (const [s, b] of [['l', large], ['t', thumb]]) {
      writeFileSync(path.join(out, `${t.code}_${s}.jpg`), b);
      lines.push(`${createHash('sha256').update(b).digest('hex')}  ${t.code}_${s}.jpg`);
    }
    console.log(t.slot, t.code, `${Math.round(large.length / 1024)}KB / ${Math.round(thumb.length / 1024)}KB`);
  }
  writeFileSync(path.join(out, 'sha256.txt'), lines.join('\n') + '\n');
}

function readToken(file) {
  const txt = readFileSync(file, 'utf8');
  const m = /^\s*(?:export\s+)?BLOB_READ_WRITE_TOKEN\s*=\s*"?([^"\n\r]+)"?/m.exec(txt);
  if (!m) throw new Error(`${file} 里没有 BLOB_READ_WRITE_TOKEN`);
  return m[1].trim();
}

async function upload(dir) {
  const dry = process.argv.includes('--dry');
  const env = arg('--env');
  if (!env) throw new Error('要用 --env 指定含 BLOB_READ_WRITE_TOKEN 的文件');
  const token = readToken(env);
  const { put, head } = await import('@vercel/blob');
  let host = '';
  let sent = 0;
  let skipped = 0;
  for (const t of SEED.templates) {
    for (const s of ['l', 't']) {
      const file = path.join(dir, `${t.code}_${s}.jpg`);
      const buf = readFileSync(file);
      const p = blobPath(t.code, s);
      const had = await head(p, { token }).catch(() => null);
      if (had && had.size === buf.length) {
        host = new URL(had.url).origin;
        skipped++;
        continue;
      }
      if (dry) {
        console.log('要传', p);
        continue;
      }
      // 已有但大小不一样（不应该发生：编号是新的）：照样覆盖成这次的图
      const r = await put(p, buf, { access: 'public', contentType: 'image/jpeg', addRandomSuffix: false, token });
      host = new URL(r.url).origin;
      sent++;
    }
  }
  console.log(`传了 ${sent} 个，已有跳过 ${skipped} 个（共 ${SEED.templates.length * 2} 个）`);
  if (host) console.log(`BLOB_HOST=${host}`);
}

const lit = (s) => `'${String(s).replace(/'/g, "''")}'`;
function sql(out) {
  const c = SEED.category;
  const parts = [];
  parts.push(`-- 指令 126：「周五例会」分类＋15 张新版式模板（按编号 upsert）＋旧 6 张周五会下架不删。由 scripts/poster-friday-seed.mjs 生成，不带 BEGIN/COMMIT。
-- 要求 0062 已跑过。图片地址 = 库里现有模板图的域名 + poster-templates/${CAT}/<编号>_{l,t}_v1.jpg（上线文件先传图再跑这个）。
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'poster_templates' AND column_name = 'fill_layout') THEN
    RAISE EXCEPTION '0062 还没跑（poster_templates.fill_layout 不存在）';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM poster_templates WHERE image_url ~ '^https://[a-z0-9]+\\.public\\.blob\\.vercel-storage\\.com/poster-templates/') THEN
    RAISE EXCEPTION '库里找不到现有模板图的域名';
  END IF;
END $$;

INSERT INTO poster_categories (key, name, tier, sort, purpose) VALUES (${lit(c.key)}, ${lit(c.name)}, ${c.tier}, ${c.sort}, ${lit(c.purpose)})
ON CONFLICT (key) DO NOTHING;

WITH host AS (
  SELECT substring(image_url FROM '^(https://[a-z0-9]+\\.public\\.blob\\.vercel-storage\\.com)/') AS h
    FROM poster_templates WHERE image_url ~ '^https://[a-z0-9]+\\.public\\.blob\\.vercel-storage\\.com/poster-templates/' ORDER BY created_at LIMIT 1
), v(code, name, fill_layout, fill_opts, sort) AS (VALUES`);
  parts.push(SEED.templates.map((t) => `  (${lit(t.code)}, ${lit(t.name)}, ${lit(t.fill_layout)}, ${lit(JSON.stringify(t.fill_opts))}::jsonb, ${t.sort})`).join(',\n') + '\n)');
  parts.push(`INSERT INTO poster_templates (code, category_key, name, image_url, thumb_url, box, ink, layout, sort, status, source, purpose, fill_layout, fill_opts)
SELECT v.code, ${lit(CAT)}, v.name,
       host.h || '/poster-templates/${CAT}/' || v.code || '_l_v1.jpg',
       host.h || '/poster-templates/${CAT}/' || v.code || '_t_v1.jpg',
       NULL, NULL, 1, v.sort, 'active', '指令126周五例会', 'event', v.fill_layout, v.fill_opts
  FROM v, host
ON CONFLICT (code) DO UPDATE SET
  category_key = EXCLUDED.category_key, name = EXCLUDED.name, image_url = EXCLUDED.image_url, thumb_url = EXCLUDED.thumb_url,
  box = NULL, ink = NULL, sort = EXCLUDED.sort, status = 'active', source = EXCLUDED.source, purpose = 'event',
  fill_layout = EXCLUDED.fill_layout, fill_opts = EXCLUDED.fill_opts,
  updated_at = CASE WHEN (poster_templates.category_key, poster_templates.name, poster_templates.image_url, poster_templates.sort, poster_templates.status, poster_templates.fill_layout, poster_templates.fill_opts)
                       IS DISTINCT FROM (EXCLUDED.category_key, EXCLUDED.name, EXCLUDED.image_url, EXCLUDED.sort, 'active'::text, EXCLUDED.fill_layout, EXCLUDED.fill_opts)
                    THEN now() ELSE poster_templates.updated_at END;

-- 旧的同类（分享会 / 交流沙龙里的 6 张周五会）下架不删（已经选了它们的活动照常能出图；后台点「恢复」能放回来）
UPDATE poster_templates SET status = 'hidden', updated_at = now()
 WHERE code IN (${SEED.hide_codes.map(lit).join(', ')}) AND status = 'active';
`);
  writeFileSync(out, parts.join('\n'));
  console.log('写好了', out);
}

const run = { images, upload, sql }[cmd];
if (!run || !target) {
  console.error('用法：images <输出目录> | upload <图目录> --env <文件> [--dry] | sql <输出.sql>');
  process.exit(2);
}
Promise.resolve().then(() => run(target)).catch((e) => {
  console.error(String(e?.message ?? e).replace(/vercel_blob_rw_[A-Za-z0-9_]+/g, '[令牌]'));
  process.exit(1);
});
