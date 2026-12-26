/**
 * 节日祝福抠像人像（指令 167 第二步 / 指令 168；迁移 0072）。
 * ------------------------------------------------------------------
 * 流程：原照片地址记在 contacts.portrait_src_url、portrait_state = 'pending'
 *   → GitHub Actions（.github/workflows/greeting-cutout.yml，每 15 分钟看一眼，有排队的才装 rembg）
 *     GET  /api/cron/cutout?task=next   取一张（照片内容直接给，原地址不出网站）
 *     本机跑 rembg isnet-general-use 抠掉背景 + 数人脸（正好一张大脸才算合格）
 *     POST /api/cron/cutout?task=result 交回透明底 PNG 和脸的位置；不合格交 ok=0
 *   → 这里清掉半透明的残影（背景里的光圈、桌面倒影）、只留最大的一块（人）、裁到人像边上，存 Blob（portrait/），
 *     记 portrait_url、portrait_face、portrait_state = 'ok'；原照片不管成败都删掉、清空。
 * 抠不干净 / 不是一个人的正面照 → portrait_state = 'failed'、portrait_url 清空：出图按没照片处理（只出姓名和公司），不退回带框头像。
 * 每人只抠一次：抠好的图存着，以后出图直接用。照片只用来抠图，Actions 里不留产物、日志不打地址和图。
 */
import { randomUUID } from 'node:crypto';
import { put, del } from '@vercel/blob';
import sharp from 'sharp';
import { getPool } from '@/lib/db/client';
import { BLOB_PREFIX, blobConfigured } from './photos';

export type Face = { x: number; y: number; w: number; h: number };
export type PortraitState = 'pending' | 'ok' | 'failed';

/** 原照片只从这两处取：本站（官网公开照片）和本站的 Blob 存储 */
function allowedSrc(u: string): boolean {
  try {
    const x = new URL(u);
    return x.protocol === 'https:' && (x.hostname === 'sinoamericanrec.org' || x.hostname === 'www.sinoamericanrec.org' || x.hostname.endsWith('.public.blob.vercel-storage.com'));
  } catch {
    return false;
  }
}
const ownBlob = (u: string | null) => !!u && /^https:\/\/[a-z0-9]+\.public\.blob\.vercel-storage\.com\//i.test(u);
async function delBlob(u: string | null) {
  if (!ownBlob(u) || !blobConfigured()) return;
  await del(u!).catch(() => undefined);
}

export async function pendingCount(): Promise<number> {
  const { rows } = await getPool().query<{ n: number }>(`SELECT count(*)::int AS n FROM contacts WHERE portrait_state = 'pending'`);
  return rows[0].n;
}

/** 取排队最久的一张，压到长边 1600 的 JPEG（base64）；原照片取不到就直接记失败，换下一张 */
export async function nextPending(): Promise<{ id: string; image: string } | null> {
  const pool = getPool();
  for (let i = 0; i < 5; i++) {
    const { rows } = await pool.query<{ id: string; src: string | null }>(
      `SELECT id, portrait_src_url AS src FROM contacts WHERE portrait_state = 'pending' ORDER BY portrait_at NULLS FIRST, id LIMIT 1`
    );
    const r = rows[0];
    if (!r) return null;
    try {
      if (!r.src || !allowedSrc(r.src)) throw new Error('bad src');
      const res = await fetch(r.src, { cache: 'no-store', signal: AbortSignal.timeout(15000) });
      if (!res.ok) throw new Error(`src ${res.status}`);
      const jpg = await sharp(Buffer.from(await res.arrayBuffer()), { failOn: 'none' })
        .rotate().resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true }).flatten({ background: '#ffffff' })
        .jpeg({ quality: 90 }).toBuffer();
      return { id: r.id, image: jpg.toString('base64') };
    } catch {
      await rejectCutout(r.id, 'src_unreadable');
    }
  }
  return null;
}

/** 方框最小 / 最大值滤波（半径 r，横竖分开做）：腐蚀 = min，膨胀 = max */
function boxFilter(src: Uint8Array, w: number, h: number, r: number, max: boolean): Uint8Array {
  const tmp = new Uint8Array(w * h), out = new Uint8Array(w * h);
  const hit = max ? 1 : 0;
  for (let y = 0; y < h; y++) {
    let cnt = 0; // 窗口里"命中"的个数（膨胀数 1，腐蚀数 0）
    for (let x = -r; x < w; x++) {
      const add = x + r, rem = x - r - 1;
      if (add < w && src[y * w + add] === hit) cnt++;
      if (rem >= 0 && src[y * w + rem] === hit) cnt--;
      if (x >= 0) tmp[y * w + x] = max ? (cnt > 0 ? 1 : 0) : (cnt > 0 ? 0 : 1);
    }
  }
  for (let x = 0; x < w; x++) {
    let cnt = 0;
    for (let y = -r; y < h; y++) {
      const add = y + r, rem = y - r - 1;
      if (add < h && tmp[add * w + x] === hit) cnt++;
      if (rem >= 0 && tmp[rem * w + x] === hit) cnt--;
      if (y >= 0) out[y * w + x] = max ? (cnt > 0 ? 1 : 0) : (cnt > 0 ? 0 : 1);
    }
  }
  return out;
}

/** 四邻接连通块，返回最大那块的标记（1 = 在里面）和大小 */
function largest(mask: Uint8Array, w: number, h: number): { keep: Uint8Array; size: number } {
  const n = w * h, label = new Int32Array(n), queue = new Int32Array(n);
  let best = 0, bestSize = 0, cur = 0;
  for (let s = 0; s < n; s++) {
    if (!mask[s] || label[s]) continue;
    cur++;
    let head = 0, tail = 0;
    queue[tail++] = s; label[s] = cur;
    while (head < tail) {
      const p = queue[head++];
      const x = p % w;
      if (x > 0 && mask[p - 1] && !label[p - 1]) { label[p - 1] = cur; queue[tail++] = p - 1; }
      if (x < w - 1 && mask[p + 1] && !label[p + 1]) { label[p + 1] = cur; queue[tail++] = p + 1; }
      if (p >= w && mask[p - w] && !label[p - w]) { label[p - w] = cur; queue[tail++] = p - w; }
      if (p < n - w && mask[p + w] && !label[p + w]) { label[p + w] = cur; queue[tail++] = p + w; }
    }
    if (tail > bestSize) { bestSize = tail; best = cur; }
  }
  const keep = new Uint8Array(n);
  if (best) for (let p = 0; p < n; p++) keep[p] = label[p] === best ? 1 : 0;
  return { keep, size: bestSize };
}

/**
 * 去掉贴着人像下半身两边的家具边（指令 174：东哥右胯外侧一块深色方块，是椅背 / 柜子的边）。
 * 认法：人像下半部，某一边的外沿突然往外跳一大截（4 行内 ≥ 图宽 2.5%），跳出去以后外沿笔直（每行最多偏 1px、总共不超过 4px）往下走一长段、一直到人像底部——
 * 直边走完又齐齐地缩回去（或到了人像底）。人身上的轮廓不会这样，家具会。从跳之前的外沿往外的部分都抹掉；但从里面连着过来的亮色（白袖口、手）留着。
 */
export function trimFurniture(data: Buffer | Uint8Array, w: number, h: number): number {
  const A = (x: number, y: number) => data[(y * w + x) * 4 + 3];
  const lum = (x: number, y: number) => { const i = (y * w + x) * 4; return 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]; };
  let bottom = -1;
  for (let y = h - 1; y >= 0 && bottom < 0; y--) for (let x = 0; x < w; x++) if (A(x, y) >= 128) { bottom = y; break; }
  if (bottom < 0) return 0;
  const jump = Math.max(12, Math.round(w * 0.025)), run = Math.max(30, Math.round(h * 0.05));
  let removed = 0;
  for (const side of [1, -1] as const) {
    // 每行最外面的不透明点（右边找最大 x，左边找最小 x，统一换成「往外是正」）
    const edge = new Int32Array(h).fill(-1);
    for (let y = 0; y <= bottom; y++) {
      if (side === 1) { for (let x = w - 1; x >= 0; x--) if (A(x, y) >= 128) { edge[y] = x; break; } }
      else { for (let x = 0; x < w; x++) if (A(x, y) >= 128) { edge[y] = w - 1 - x; break; } }
    }
    for (let y = Math.floor(h * 0.5); y + 4 + run <= bottom; y++) {
      if (edge[y] < 0 || edge[y + 4] - edge[y] < jump) continue;
      // 跳出去以后：外沿笔直，一直到人像底部附近
      let s = y + 1;
      while (s < y + 4 && edge[s] - edge[y] < jump) s++;
      // 跳出去以后几行内站稳，取站稳后的外沿当直边的位置
      const ref = edge[Math.min(bottom, s + 6)];
      while (s < y + 10 && Math.abs(edge[s] - ref) > 2) s++;
      let end = s;
      while (end + 1 <= bottom && Math.abs(edge[end + 1] - edge[end]) <= 1 && Math.abs(edge[end + 1] - ref) <= 4) end++;
      // 下面也是齐的：直边走完以后 12 行内外沿缩回去（家具底边）或者到了人像底
      let closes = bottom - end <= 12;
      for (let k = end + 1; k <= Math.min(bottom, end + 12) && !closes; k++) if (edge[k] < 0 || edge[k] <= edge[y] + 2) closes = true;
      if (end - s + 1 < run || !closes) continue;
      const cut = edge[y]; // 跳之前的外沿（往外是正）：从这里往外都是家具
      for (let yy = y + 1; yy <= Math.min(bottom, end + 12); yy++) {
        for (let k = cut + 1; k < w; k++) {
          const x = side === 1 ? k : w - 1 - k;
          const p = (yy * w + x) * 4 + 3;
          if (!data[p]) continue;
          // 从里面连着过来的亮色（白袖口、手）不动：左边一格是留着的、自己又够亮
          const inner = side === 1 ? x - 1 : x + 1;
          if (lum(x, yy) >= 60 && data[(yy * w + inner) * 4 + 3] >= 128 && (k === cut + 1 || lum(inner, yy) >= 60)) continue;
          data[p] = k === cut + 1 ? Math.min(data[p], 128) : 0; // 边上留半透明一格，不起锯齿
          removed++;
        }
      }
      break;
    }
  }
  return removed;
}

/**
 * 清理抠出来的图：
 *  1) 不透明度低于 48 的都当背景（rembg 会把背景里的光圈、反光留成半透明的影子）；
 *  2) 主体只从几乎不透明（≥200）的像素里找：先"腐蚀"（半径约图宽 0.6%）切断细线，只留最大的一块（人），再"膨胀"回去；
 *     半透明的像素只留贴着主体边上的（头发、衣服边缘）。这样贴着人的光圈残边、桌面倒影、远处杂物都去掉，人的边缘不变；
 *  3) 裁到人像外框，脸的位置跟着换算。人太小（不到画面 5%）、脸不在留下的那块上，算不合格。
 */
export async function cleanCutout(png: Buffer, face: Face): Promise<{ png: Buffer; face: Face; width: number; height: number } | null> {
  const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const { width: w, height: h } = info;
  const n = w * h;
  const mask = new Uint8Array(n), solid = new Uint8Array(n);
  for (let p = 0; p < n; p++) { const a = data[p * 4 + 3]; mask[p] = a >= 48 ? 1 : 0; solid[p] = a >= 200 ? 1 : 0; }
  // 人身上几乎全是不透明的；背景残影是半透明的。主体只从不透明的像素找，半透明的只留贴着主体边上的（头发、衣服边缘）
  const r = Math.max(2, Math.round(w * 0.006));
  const core = largest(boxFilter(solid, w, h, r, false), w, h);
  if (core.size < n * 0.03) return null;
  const grown = boxFilter(core.keep, w, h, r + 3, true);
  for (let p = 0; p < n; p++) grown[p] = grown[p] && mask[p] ? 1 : 0;
  const { keep, size } = largest(grown, w, h);
  if (size < n * 0.05) return null;
  for (let p = 0; p < n; p++) if (!keep[p]) data[p * 4 + 3] = 0;
  trimFurniture(data, w, h);
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let p = 0; p < n; p++) {
    if (data[p * 4 + 3] === 0) { keep[p] = 0; continue; }
    const x = p % w, y = (p - x) / w;
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  // 脸要在人像里（脸中心落在留下的那一块上）
  const fc = Math.round(face.y + face.h / 2) * w + Math.round(face.x + face.w / 2);
  if (fc < 0 || fc >= n || !keep[fc]) return null;
  const cw = x1 - x0 + 1, ch = y1 - y0 + 1;
  const out = await sharp(data, { raw: { width: w, height: h, channels: 4 } }).extract({ left: x0, top: y0, width: cw, height: ch }).png({ compressionLevel: 9 }).toBuffer();
  return { png: out, face: { x: face.x - x0, y: face.y - y0, w: face.w, h: face.h }, width: cw, height: ch };
}

/** Actions 交回抠好的图：清理、存 Blob、记库；原照片删掉。不合格就按失败处理 */
type Store = { save: (path: string, png: Buffer) => Promise<string>; remove: (url: string | null) => Promise<void> };
const blobStore: Store = {
  save: async (path, png) => (await put(path, png, { access: 'public', contentType: 'image/png', addRandomSuffix: false })).url,
  remove: delBlob
};

export async function acceptCutout(id: string, png: Buffer, face: Face, store: Store = blobStore): Promise<'ok' | 'failed' | 'not_pending'> {
  const pool = getPool();
  const { rows } = await pool.query<{ state: string | null; src: string | null; old: string | null }>(
    `SELECT portrait_state AS state, portrait_src_url AS src, portrait_url AS old FROM contacts WHERE id = $1`, [id]
  );
  if (rows[0]?.state !== 'pending') return 'not_pending';
  const c = await cleanCutout(png, face).catch(() => null);
  if (!c) { await rejectCutout(id, 'unclean', store); return 'failed'; }
  const url = await store.save(`${BLOB_PREFIX}/portrait/${randomUUID()}.png`, c.png);
  const upd = await pool.query(
    `UPDATE contacts SET portrait_url = $2, portrait_face = $3::jsonb, portrait_state = 'ok', portrait_src_url = NULL, portrait_at = now(), updated_at = now()
      WHERE id = $1 AND portrait_state = 'pending' AND portrait_src_url IS NOT DISTINCT FROM $4`,
    [id, url, JSON.stringify(c.face), rows[0].src]
  );
  if (!upd.rowCount) { await store.remove(url); return 'not_pending'; } // 期间又换了照片：这张作废
  await Promise.all([store.remove(rows[0].src), rows[0].old !== url ? store.remove(rows[0].old) : Promise.resolve()]);
  return 'ok';
}

/** 抠不了 / 不合格：按没照片处理（清掉人像），原照片删掉 */
export async function rejectCutout(id: string, _reason: string, store: Store = blobStore): Promise<void> {
  const pool = getPool();
  const { rows } = await pool.query<{ src: string | null; old: string | null }>(
    `UPDATE contacts c SET portrait_state = 'failed', portrait_url = NULL, portrait_face = NULL, portrait_src_url = NULL, portrait_at = now(), updated_at = now()
       FROM (SELECT id, portrait_src_url AS src, portrait_url AS old FROM contacts WHERE id = $1 AND portrait_state = 'pending' FOR UPDATE) o
      WHERE c.id = o.id RETURNING o.src, o.old`,
    [id]
  );
  if (rows[0]) await Promise.all([store.remove(rows[0].src), store.remove(rows[0].old)]);
}

/** 出图用：抠好的人像（没有 / 没抠好返回 null） */
export async function portraitOf(contactId: string): Promise<{ url: string; face: Face } | null> {
  const { rows } = await getPool().query<{ url: string | null; face: Face | null; state: string | null }>(
    `SELECT portrait_url AS url, portrait_face AS face, portrait_state AS state FROM contacts WHERE id = $1`, [contactId]
  );
  const r = rows[0];
  if (!r || r.state !== 'ok' || !r.url || !r.face) return null;
  return { url: r.url, face: r.face };
}

/** 取人像 PNG（取不到当没有） */
export async function fetchPortrait(url: string): Promise<Buffer | null> {
  try {
    const res = await fetch(url, { cache: 'force-cache', signal: AbortSignal.timeout(8000) });
    return res.ok ? Buffer.from(await res.arrayBuffer()) : null;
  } catch {
    return null;
  }
}
