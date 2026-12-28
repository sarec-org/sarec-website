import json,os
S=os.path.dirname(os.path.abspath(__file__)); d=json.load(open(S+'/data.json'))
L=['/**',
' * 指令 188 祝福图新落款：去掉牌匾的新底图（lib/org/greetbase/<模板 id>.jpg）和每张的落款参数。由 scripts/greeting/ 下的生成脚本逐张算出、人工看过，不要手改。',
' * - src：原底图（模板大图）字节的 sha1 前 16 位。出图时原底图对得上才换新底图；模板换过图（对不上）就还用老的牌匾排法，不会拿错底图。',
' * - shade：底部压暗用的颜色（取这张图下部自己的深色，不是一律黑）；a：压暗浓度（y1490 处、最底下）。',
' * - ink：gold 淡金字；dark 这张图的深色字（浅色底图金字看不清时）。y：落款一行的中心高度（主体靠下的图放低到 1535）。',
' * 旧底图原样留在模板库里，没动；退回老排法 = 把这里的条目删掉。',
' */',
"export type GreetBase = { src: string; shade: [number, number, number]; a: [number, number]; ink: 'gold' | 'dark'; y: number };",
'export const GREET_BASE: Record<string, GreetBase> = {']
for k in sorted(d,key=lambda k:d[k]['name']):
  r=d[k]; L.append(f"  '{k}': {{ src: '{r['src']}', shade: [{r['shade'][0]}, {r['shade'][1]}, {r['shade'][2]}], a: [{r['a'][0]}, {r['a'][1]}], ink: '{r['ink']}', y: {r['y']} }}, // {r['name']}")
L.append('};'); open(os.path.expanduser('~/code/sarec-crm-plaque/lib/org/greetingBase.ts'),'w').write('\n'.join(L)+'\n')
