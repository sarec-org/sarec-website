/**
 * 指令 178-2：英文公司名放不下时换的「窄体粗字」（SIL OFL，可商用、可随程序分发）。
 * 字体文件放 lib/org/fonts/ 下；文件不在就返回 null，署名阶梯第 2 步只把占宽放到 92%，照样不丢字。
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { parseMetrics, type Metrics } from './fontMetrics';

export const NARROW_LATIN = { file: 'NarrowLatin-Bold.ttf', family: 'NarrowLatin', weight: 700 as const };
export type NarrowFont = { m: Metrics; file: { name: string; data: Buffer; weight: 700; style: 'normal' } };

let cache: Promise<NarrowFont | null> | null = null;
export function narrowLatin(): Promise<NarrowFont | null> {
  if (!cache) {
    cache = readFile(path.join(process.cwd(), 'lib/org/fonts', NARROW_LATIN.file))
      .then((data) => ({ m: parseMetrics(data), file: { name: NARROW_LATIN.family, data, weight: NARROW_LATIN.weight, style: 'normal' as const } }))
      .catch(() => null);
  }
  return cache;
}
