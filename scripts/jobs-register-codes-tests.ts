/**
 * 指令 116「登记接活」小程序码路由——单元测试（不连库、不连微信：fetch 换成假的，假 AppID/Secret，只看发给微信的参数）。
 * 用法：pnpm dlx tsx scripts/jobs-register-codes-tests.ts
 */
import assert from 'node:assert/strict';
import { JOBS_REGISTER_CODES, findJobsRegisterCode, jobsRegisterPath } from '@/lib/crm/jobs-register-codes';

delete process.env.BLOB_READ_WRITE_TOKEN; // 不碰 Blob
delete process.env.WX_APPID;
delete process.env.WX_SECRET;

let passed = 0;
const ok = (n: string) => { passed++; console.log(`  ✓ ${n}`); };

async function main() {
  // 1) 固定 4 个 key → 写死的 path（真实分组 / 身份 key）
  const want: Record<string, string> = {
    clean: 'pages/jobs/register?group=clean',
    repair: 'pages/jobs/register?group=repair',
    design: 'pages/jobs/register?group=design',
    worker: 'pages/jobs/register?role=worker'
  };
  assert.equal(JOBS_REGISTER_CODES.length, 4);
  for (const c of JOBS_REGISTER_CODES) assert.equal(jobsRegisterPath(c), want[c.key]);
  ok('4 个 key 的 path 正确');
  for (const [raw, key] of [['clean.png', 'clean'], ['家政保洁.png', 'clean'], [encodeURIComponent('家政保洁') + '.png', 'clean'], ['装修', 'repair'], ['设计.png', 'design'], ['工人通用.png', 'worker'], ['worker', 'worker']] as const) {
    assert.equal(findJobsRegisterCode(raw)?.key, key, raw);
  }
  ok('英文 key / 中文名 / URL 编码 / 带不带 .png 都认');
  for (const raw of ['', 'x.png', 'pages%2Fjobs%2Fregister', 'pages/jobs/register?group=clean', '../clean', 'CLEAN', 'clean.png.png', '%E0%A4%A', 'utility', '水电暖']) {
    assert.equal(findJobsRegisterCode(raw), null, raw);
  }
  ok('别的 key、任意 path、乱码都不认');

  const { GET } = await import('@/app/api/v1/codes/jobs-register/[key]/route');
  const call = (key: string) => GET(new Request(`http://x/api/v1/codes/jobs-register/${key}`), { params: { key } });

  // 2) 别的 key → 404（不调微信）
  let fetched = 0;
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async () => { fetched++; throw new Error('不该联网'); }) as typeof fetch;
  for (const k of ['nope.png', 'utility.png', encodeURIComponent('pages/index/index') + '.png']) {
    const r = await call(k);
    assert.equal(r.status, 404, k);
  }
  assert.equal(fetched, 0);
  ok('别的 key 返回 404，不调微信');

  // 3) 没有微信配置（预览站的情况）→ 503 wechat_unconfigured，不换成网页码
  const r503 = await call('clean.png');
  assert.equal(r503.status, 503);
  assert.equal(((await r503.json()) as { error?: { code?: string } }).error?.code, 'wechat_unconfigured');
  assert.equal(fetched, 0);
  ok('没有微信密钥时 503（不出网页码）');

  // 4) 有配置：发给微信的是 wxacode.get + 写死的 path + 正式版；返回 PNG
  process.env.WX_APPID = 'wx_test_fake';
  process.env.WX_SECRET = 'fake';
  const sent: { url: string; body: Record<string, unknown> }[] = [];
  const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
  globalThis.fetch = (async (u: string | URL | Request, init?: RequestInit) => {
    const url = String(u);
    const body = JSON.parse(String(init?.body ?? '{}'));
    if (url.includes('stable_token')) return new Response(JSON.stringify({ access_token: 'T', expires_in: 7200 }), { headers: { 'content-type': 'application/json' } });
    sent.push({ url: url.replace(/access_token=[^&]+/, 'access_token=…'), body });
    return new Response(PNG, { headers: { 'content-type': 'image/jpeg' } });
  }) as typeof fetch;
  for (const k of ['clean', 'repair', 'design', 'worker']) {
    const r = await call(`${k}.png`);
    assert.equal(r.status, 200, k);
    assert.equal(r.headers.get('content-type'), 'image/png');
    assert.deepEqual(Buffer.from(await r.arrayBuffer()), PNG);
    const s = sent.at(-1)!;
    assert.match(s.url, /\/wxa\/getwxacode\?/);
    assert.equal(s.body.path, want[k]);
    assert.equal(s.body.env_version, 'release');
    assert.equal(s.body.scene, undefined);
  }
  ok('有密钥时：wxacode.get、path 写死、正式版、返回 PNG');
  const r中 = await call(encodeURIComponent('家政保洁') + '.png');
  assert.equal(r中.status, 200);
  assert.equal(sent.at(-1)!.body.path, want.clean);
  ok('中文 key 同一个码');
  globalThis.fetch = realFetch;
  console.log(`\n全部通过：${passed} 项`);
}
main().catch((e) => { console.error(e); process.exit(1); });
