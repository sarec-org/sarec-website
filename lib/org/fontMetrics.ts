/**
 * 海报新版式（0062 fill_layout）用：按字体文件里的真实字宽量字（视觉规范 v1.1 §3.4「用字体真实字宽测量，不用估算」）。
 * 只读 OTF / TTF 的 head、hhea、hmtx、cmap（格式 4 / 12）四张表，不依赖别的包；量出来的是每个字的前进宽度之和（不算字偶距），
 * 和参照实现（PIL getlength，基本排版）一致。
 */
export type Metrics = {
  upm: number;
  /** hhea 上升 / 下降（正数，单位 em） */
  ascent: number;
  descent: number;
  adv: (cp: number) => number;
  /** 字库里有没有这个字（子集字体里没有的字要回退到别的字体量宽） */
  has: (cp: number) => boolean;
};

export function parseMetrics(buf: Buffer): Metrics {
  const numTables = buf.readUInt16BE(4);
  const tables = new Map<string, number>();
  for (let i = 0; i < numTables; i++) {
    const o = 12 + i * 16;
    tables.set(buf.toString('latin1', o, o + 4), buf.readUInt32BE(o + 8));
  }
  const t = (k: string) => {
    const v = tables.get(k);
    if (v == null) throw new Error(`字体缺 ${k} 表`);
    return v;
  };
  const upm = buf.readUInt16BE(t('head') + 18);
  const hhea = t('hhea');
  const ascent = buf.readInt16BE(hhea + 4) / upm;
  const descent = -buf.readInt16BE(hhea + 6) / upm;
  const nH = buf.readUInt16BE(hhea + 34);
  const hmtx = t('hmtx');
  const advOfGlyph = (g: number) => buf.readUInt16BE(hmtx + Math.min(g, nH - 1) * 4);

  // cmap：优先 (3,10) 格式 12，其次 (3,1) 格式 4
  const cmap = t('cmap');
  const n = buf.readUInt16BE(cmap + 2);
  let f12 = -1;
  let f4 = -1;
  for (let i = 0; i < n; i++) {
    const r = cmap + 4 + i * 8;
    const pid = buf.readUInt16BE(r);
    const eid = buf.readUInt16BE(r + 2);
    const off = cmap + buf.readUInt32BE(r + 4);
    const fmt = buf.readUInt16BE(off);
    if (fmt === 12 && pid === 3 && eid === 10) f12 = off;
    else if (fmt === 12 && f12 < 0) f12 = off;
    else if (fmt === 4 && (pid === 3 || pid === 0) && f4 < 0) f4 = off;
  }
  const cache = new Map<number, number>();
  const glyphOf = (cp: number): number => {
    if (f12 >= 0) {
      const groups = buf.readUInt32BE(f12 + 12);
      let lo = 0;
      let hi = groups - 1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        const g = f12 + 16 + mid * 12;
        const s = buf.readUInt32BE(g);
        const e = buf.readUInt32BE(g + 4);
        if (cp < s) hi = mid - 1;
        else if (cp > e) lo = mid + 1;
        else return buf.readUInt32BE(g + 8) + (cp - s);
      }
      return 0;
    }
    if (f4 >= 0 && cp <= 0xffff) {
      const segX2 = buf.readUInt16BE(f4 + 6);
      const ends = f4 + 14;
      const starts = ends + segX2 + 2;
      const deltas = starts + segX2;
      const ranges = deltas + segX2;
      for (let i = 0; i < segX2 / 2; i++) {
        const end = buf.readUInt16BE(ends + i * 2);
        if (cp > end) continue;
        const start = buf.readUInt16BE(starts + i * 2);
        if (cp < start) return 0;
        const delta = buf.readInt16BE(deltas + i * 2);
        const ro = buf.readUInt16BE(ranges + i * 2);
        if (!ro) return (cp + delta) & 0xffff;
        const gi = buf.readUInt16BE(ranges + i * 2 + ro + (cp - start) * 2);
        return gi ? (gi + delta) & 0xffff : 0;
      }
    }
    return 0;
  };
  return {
    upm, ascent, descent,
    has: (cp: number) => glyphOf(cp) !== 0,
    adv: (cp: number) => {
      let v = cache.get(cp);
      if (v == null) {
        v = advOfGlyph(glyphOf(cp)) / upm;
        cache.set(cp, v);
      }
      return v;
    }
  };
}

/** 一行字的宽（px）：track 是字距（字号的比例，0.12 = 12%），和参照实现一样只加在字与字之间 */
export function measure(m: Metrics, text: string, size: number, track = 0, fallback?: Metrics): number {
  if (!text) return 0;
  let w = 0;
  let n = 0;
  for (const ch of text) {
    const cp = ch.codePointAt(0)!;
    w += fallback && !m.has(cp) ? fallback.adv(cp) : m.adv(cp);
    n++;
  }
  return w * size + track * size * (n - 1);
}
