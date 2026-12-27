/**
 * 指令 188 祝福图新落款：去掉牌匾的新底图（lib/org/greetbase/<模板 id>.jpg）和每张的落款参数。由 scripts/greeting/ 下的生成脚本逐张算出、人工看过，不要手改。
 * - src：原底图（模板大图）字节的 sha1 前 16 位。出图时原底图对得上才换新底图；模板换过图（对不上）就还用老的牌匾排法，不会拿错底图。
 * - shade：底部压暗用的颜色（取这张图下部自己的深色，不是一律黑）；a：压暗浓度（y1490 处、最底下）。
 * - ink：gold 淡金字；dark 这张图的深色字（浅色底图金字看不清时）。y：落款一行的中心高度（主体靠下的图放低到 1535）。
 * 旧底图原样留在模板库里，没动；退回老排法 = 把这里的条目删掉。
 */
export type GreetBase = { src: string; shade: [number, number, number]; a: [number, number]; ink: 'gold' | 'dark'; y: number };
export const GREET_BASE: Record<string, GreetBase> = {
  '73a9135e-4682-4597-9a0b-41da40e10a68': { src: '9ebaf75a56f39832', shade: [8, 12, 28], a: [0.62, 0.72], ink: 'gold', y: 1535 }, // newyear-1
  '54e2398f-0761-49d1-a1ba-d23ec1cf2367': { src: '726f92019bf82d85', shade: [46, 26, 10], a: [0.62, 0.72], ink: 'gold', y: 1497 }, // newyear-2
  'e0e59215-83f4-4a4a-a783-6852369592dc': { src: '9b0bc4ad9acfcd21', shade: [70, 0, 6], a: [0.62, 0.72], ink: 'gold', y: 1497 }, // newyear-3
  'c103f367-2d8f-4056-ac02-ce22be82db0c': { src: 'c1a176d9ca9be969', shade: [6, 12, 30], a: [0.62, 0.72], ink: 'gold', y: 1497 }, // newyear-4
  'acacf402-a52b-418a-a76e-a53b33aeb930': { src: 'fe82b08e2a6d2219', shade: [50, 25, 15], a: [0.62, 0.72], ink: 'gold', y: 1497 }, // newyear-5
  'd8268d43-2c2e-45d8-9554-9bf42c814c75': { src: '41638497b7d0ab4f', shade: [37, 21, 11], a: [0.62, 0.72], ink: 'gold', y: 1497 }, // newyear-6
  'e1522515-df73-4f74-b0f2-3d5157a3c881': { src: '68adce076b414bed', shade: [69, 3, 2], a: [0.62, 0.72], ink: 'gold', y: 1497 }, // springfest-1
  '15f2b4c8-4375-4de4-b44e-78ea7f039ac5': { src: '8d8d27ac20c9adff', shade: [45, 3, 1], a: [0.62, 0.72], ink: 'gold', y: 1497 }, // springfest-2
  'c8f8a3dc-7614-4e1a-9be8-92081a0719f9': { src: '86af251f23c57fa4', shade: [69, 21, 24], a: [0.62, 0.72], ink: 'gold', y: 1497 }, // springfest-3
  '03d6b9eb-13df-4df2-b521-c3661a390144': { src: '2753501ac15c04e3', shade: [28, 12, 8], a: [0.62, 0.72], ink: 'gold', y: 1497 }, // springfest-4
  '6cf5ab02-f97e-4101-a9f5-85f617e005de': { src: '8f67dc6a15686137', shade: [59, 16, 15], a: [0.62, 0.72], ink: 'gold', y: 1497 }, // springfest-5
  '7a274d78-9237-4abe-8e9c-bf61c1351ffb': { src: '69afc6ab49613a1c', shade: [69, 5, 3], a: [0.62, 0.72], ink: 'gold', y: 1497 }, // springfest-6
};
