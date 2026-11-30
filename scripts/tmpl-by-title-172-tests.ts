// 指令 112：按标题取模板 ID ＋ 字段映射。微信接口用假 fetch，不连网、不连库。
process.env.WX_APPID = 'test'; process.env.WX_SECRET = 'test';
const LIST = [
  { priTmplId: 'oc4x0GpsT7RaWTD8cHXKV4tTESTTESTTESTTEST01', title: '活动开始预告提醒', content: '活动名称:{{thing1.DATA}}\n开始时间:{{time2.DATA}}\n备注:{{thing3.DATA}}\n' },
  { priTmplId: 'YFHk4MySiEab38sKWHaesbeNTESTTESTTESTTEST2', title: '线下活动更新提醒', content: '活动名称:{{thing1.DATA}}\n时间:{{time3.DATA}}\n温馨提示:{{thing5.DATA}}\n' },
  { priTmplId: 'QM11997jQRM84jnHZBa4dxDwE-3ltOWBPbhxk9Dtg0c', title: '活动登记成功通知', content: '' }
];
let calls = 0;
(globalThis as any).fetch = async (url: string) => {
  calls++;
  if (url.includes('/cgi-bin/token') || url.includes('stable_token')) return { json: async () => ({ access_token: 'tok', expires_in: 7200 }) } as any;
  if (url.includes('gettemplate')) return { json: async () => ({ errcode: 0, data: LIST }) } as any;
  throw new Error('unexpected ' + url);
};
(async () => {
  const W = await import('../lib/crm/wxTemplates');
  const S = await import('../lib/docs/slidesNotify');
  const N = await import('../lib/crm/newEventNotify');
  let ok = 0, bad = 0; const t = (name: string, c: boolean) => { c ? ok++ : (bad++, console.log('✗', name)); };
  t('titleRef 字符串', W.titleRef('title:线下活动更新提醒') === '线下活动更新提醒');
  t('titleRef 对象', W.titleRef({ title: '活动开始预告提醒' }) === '活动开始预告提醒');
  t('titleRef 普通 ID 不当标题', W.titleRef('QM11997jQRM84jnHZBa4dxDwE-3ltOWBPbhxk9Dtg0c') === null);
  t('按标题取新活动', (await W.resolveTemplateTitle('活动开始预告提醒'))?.startsWith('oc4x0Gps') === true);
  t('按标题取课件', (await W.resolveTemplateTitle('线下活动更新提醒'))?.startsWith('YFHk4MyS') === true);
  t('找不到标题 = null', (await W.resolveTemplateTitle('不存在的模板')) === null);
  const before = calls; await W.resolveTemplateTitle('活动开始预告提醒'); t('1 小时内走缓存不再调微信', calls === before);
  const sf = S.mapFields(S.parseTemplateContent(LIST[1].content));
  t('课件：活动名称→讲座名', sf.thing1 === 'title'); t('课件：时间→上传时间', sf.time3 === 'uploaded'); t('课件：温馨提示→备注', sf.thing5 === 'note');
  const up = new Date('2026-11-29T05:30:00Z');
  const sd = S.buildData(sf, { docTitle: '第三讲课件', eventTitle: '11/27 南加州房地产市场讲座', startsAt: new Date('2026-11-28T03:00:00Z'), timezone: null, uploadedAt: up });
  t('课件：时间是上传时间', sd.time3.value === '2026年11月28日 21:30'); t('课件：温馨提示原话', sd.thing5.value === '讲座课件已上传，点开可下载');
  const nf = N.mapFields(S.parseTemplateContent(LIST[0].content));
  t('新活动：开始时间→time', nf.time2 === 'time'); t('新活动：备注→note', nf.thing3 === 'note');
  const nd = N.buildData(nf, { slug: 'x', title: '12 月会员大会暨年终答谢晚宴', startsAt: new Date('2026-12-13T03:00:00Z'), timezone: null, place: '商会会议室', region: '洛杉矶' });
  t('新活动：备注=地点＋点开报名', nd.thing3.value === '商会会议室 · 点开报名');
  const nd2 = N.buildData(nf, { slug: 'x', title: 'a', startsAt: new Date(), timezone: null, place: '500 S Hacienda Blvd, City of Industry, CA 91745', region: '洛杉矶' });
  t('新活动：地点太长按 20 字截断', Array.from(nd2.thing3.value).length <= 20);
  const nd3 = N.buildData(nf, { slug: 'x', title: 'a', startsAt: new Date(), timezone: null, place: null, region: '洛杉矶' });
  t('新活动：没地点只写点开报名', nd3.thing3.value === '点开报名');
  console.log(`${ok} 过 / ${bad} 不过`); console.log(JSON.stringify({ sd, nd, nd2 }, null, 0));
  process.exit(bad ? 1 : 0);
})();
