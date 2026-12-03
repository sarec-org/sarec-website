'use client';
import { useCallback, useEffect, useState } from 'react';
import styles from '@/components/crm/crm.module.css';
import { Msg, StaffGate, can } from '@/components/crm/staff/StaffGate';
import { useQr } from '@/components/crm/staff/QrCode';
import { api, copyText, fmtDateTime, money } from '@/components/crm/client';
import { EventForm } from '../EventForm';
import Link from 'next/link';
import { EventData, EventHub } from '@/components/crm/staff/EventHub';
import { checkinA4, registerPoster, type MaterialEvent } from '@/components/crm/staff/eventMaterials';
import { saveImage, savedText } from '@/components/crm/staff/SaveImage';
import { AiPoster } from '@/components/crm/staff/AiPoster';
import { useHashScroll } from '@/components/crm/staff/useHashScroll';
import { EventSlides } from '@/components/crm/staff/EventSlides';
import { NewEventSent } from '@/components/crm/staff/NewEventNotice';
import { EventLottery } from '@/components/crm/staff/EventLottery';
import { EventGuestPoster } from '@/components/crm/staff/EventGuestPoster';
import { EventFinishedPoster } from '@/components/crm/staff/EventFinishedPoster';

type Ev = Record<string, unknown> & { id: string; slug: string; title: string; checkin_secret: string; registration_open: boolean; is_listed: boolean; event_status: string; fee_cents: number };
type PrepRow = { event_id: string; total: number; done: number; overdue: number };
type Tpl = { key: string; name: string };
type Reg = { contact_id: string; name: string; member_no: number; email: string | null; phone_e164: string | null; status: string; arrival_status: string; source: string; order_status: string | null; paid_when?: string | null; pay_link?: string | null; added_by_name?: string | null; is_placeholder?: boolean; account_kind?: string | null };

export default function StaffEventDetail({ params }: { params: { id: string } }) {
  const [data, setData] = useState<{ event: Ev; registrations: Reg[] } | null>(null);
  useHashScroll(!!data); // 指令 89-B 验收：从活动列表「名单 ›」、顶上「报名与签到」带 #regs 进来时滚到名单
  const [editing, setEditing] = useState(false);
  const [allRegs, setAllRegs] = useState(false);
  const [tabData, setTabData] = useState(false);
  useEffect(() => setTabData(new URLSearchParams(location.search).get('tab') === 'data'), []);
  const [full, setFull] = useState(false);
  // 1.3：门口签到码统一用小程序码（微信扫一扫直接进小程序签到）；网页链接码只作应急，收在下面
  const [mpCode, setMpCode] = useState<string | null>(null);
  const [mpCodeErr, setMpCodeErr] = useState<string | null>(null);
  const [showWeb, setShowWeb] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [origin, setOrigin] = useState('');
  const [making, setMaking] = useState<string | null>(null);
  // 1.4.0（改动单 D4）：筹备清单——有就显示进度并能打开，没有就在这里直接生成
  const [prep, setPrep] = useState<PrepRow | null | undefined>(undefined);
  const [tpls, setTpls] = useState<Tpl[]>([]);
  const [tpl, setTpl] = useState('');
  const loadPrep = useCallback(async () => {
    const r = await api<{ preps: PrepRow[] }>('/api/v1/staff/prep');
    setPrep(r.ok ? r.data.preps.find((x) => x.event_id === params.id) ?? null : null);
  }, [params.id]);
  useEffect(() => {
    loadPrep();
    api<{ templates: Tpl[] }>('/api/v1/staff/prep/templates').then((r) => {
      if (r.ok) {
        setTpls(r.data.templates);
        setTpl((x) => x || r.data.templates[0]?.key || '');
      }
    });
  }, [loadPrep]);
  async function genPrep() {
    const r = await api('/api/v1/staff/prep', { body: { eventId: params.id, template: tpl } });
    setMsg(r.ok ? { ok: true, text: `筹备清单已生成（${tpls.find((t) => t.key === tpl)?.name ?? tpl}），点「打开筹备清单」分工、打勾` } : { ok: false, text: r.message });
    loadPrep();
  }
  const load = useCallback(async () => {
    const r = await api<{ event: Ev; registrations: Reg[] }>(`/api/v1/staff/events/${params.id}`);
    if (r.ok) setData(r.data);
    else setMsg({ ok: false, text: r.message });
  }, [params.id]);
  useEffect(() => {
    setOrigin(location.origin);
    load();
  }, [load]);
  const link = data ? `${origin}/zh/checkin/${data.event.slug}?k=${data.event.checkin_secret}` : null;
  const secret = data?.event.checkin_secret;
  const loadMpCode = useCallback(async () => {
    setMpCodeErr(null);
    const res = await fetch(`/api/v1/staff/events/${params.id}/wxacode?kind=checkin`, { credentials: 'same-origin', cache: 'no-store' }).catch(() => null);
    if (res && res.ok && (res.headers.get('content-type') || '').startsWith('image/')) {
      const url = URL.createObjectURL(await res.blob());
      setMpCode((old) => { if (old) URL.revokeObjectURL(old); return url; });
      return;
    }
    const j = (await res?.json().catch(() => null)) as { error?: { message?: string } } | null;
    setMpCode(null);
    setMpCodeErr(j?.error?.message || '签到小程序码这会儿生成不了（微信接口没响应）');
  }, [params.id]);
  useEffect(() => {
    if (secret) loadMpCode();
  }, [secret, loadMpCode]);
  const qr = useQr(link, 900);

  async function patch(body: Record<string, unknown>, ok: string) {
    const r = await api<{ newEventNotify?: { status: string; configured: boolean; sent: number; logged: number } | null }>(`/api/v1/staff/events/${params.id}`, { method: 'PATCH', body });
    // 1.7.2 指令 107：设为公开 = 发布，顺带说一句通知了几个人
    const ne = r.ok ? r.data.newEventNotify : null;
    const tail = ne && ne.status === 'done' && ne.configured ? `；新活动通知已通知 ${ne.sent + ne.logged} 人` : '';
    setMsg(r.ok ? { ok: true, text: ok + tail } : { ok: false, text: r.message });
    load();
  }
  // 下载物料：报名小程序码（微信接口，正式版）/ 海报版 / A4 签到码
  async function fetchCode(kind: 'register' | 'checkin' = 'register', quiet = false): Promise<Blob | null> {
    const q = kind === 'checkin' ? '?kind=checkin' : '';
    const res = await fetch(`/api/v1/staff/events/${params.id}/wxacode${q}`, { credentials: 'same-origin', cache: 'no-store' }).catch(() => null);
    if (res && res.ok && (res.headers.get('content-type') || '').startsWith('image/')) return res.blob();
    const j = (await res?.json().catch(() => null)) as { error?: { message?: string } } | null;
    if (!quiet) setMsg({ ok: false, text: j?.error?.message || '生成小程序码失败，请稍后再试' });
    return null;
  }
  async function make(kind: 'code' | 'poster' | 'a4' | 'a4web') {
    if (!data || making) return;
    const ev = data.event as unknown as MaterialEvent;
    setMaking(kind);
    setMsg(null);
    let how: 'download' | 'sheet' = 'download';
    try {
      if (kind === 'a4') {
        // 只用签到小程序码（微信扫一扫直接进小程序，按微信身份认人）。生成不了就明说，不悄悄换成网页码
        const code = await fetchCode('checkin', true);
        if (!code) {
          setMsg({ ok: false, text: '签到小程序码这会儿生成不了（微信接口没响应）。请过 1 分钟再点一次；急用时可展开下面的“应急：网页版签到码”。' });
          return;
        }
        const url = URL.createObjectURL(code);
        try {
          how = await saveImage(await checkinA4(ev, { codeSrc: url }), `门口签到码-A4-${ev.slug}.png`);
        } finally {
          URL.revokeObjectURL(url);
        }
      } else if (kind === 'a4web') {
        if (!link) return;
        how = await saveImage(await checkinA4(ev, { url: link }), `网页版签到码-A4-${ev.slug}.png`);
      } else {
        const code = await fetchCode();
        if (!code) return;
        if (kind === 'code') how = await saveImage(code, `报名小程序码-${ev.slug}.png`);
        else {
          const url = URL.createObjectURL(code);
          try { how = await saveImage(await registerPoster(ev, url), `报名海报-${ev.slug}.png`); } finally { URL.revokeObjectURL(url); }
        }
      }
      setMsg({ ok: true, text: savedText(how) });
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : '生成失败，请稍后再试' });
    } finally {
      setMaking(null);
    }
  }
  async function regen() {
    // 1.4.0：后果先说清（旧码全部失效），确认了再作废
    if (!window.confirm('作废旧码后，已经打印、贴出去的门口签到码全部扫不了，要重新下载打印。确定作废？')) return;
    const r = await api(`/api/v1/staff/events/${params.id}`, { body: { action: 'regenerate_code' } });
    setMsg(r.ok ? { ok: true, text: '已生成新签到码，旧码已失效，请重新打印' } : { ok: false, text: r.message });
    load();
  }

  if (full && data && (mpCode || qr)) {
    return (
      <div onClick={() => setFull(false)} style={{ position: 'fixed', inset: 0, zIndex: 100, background: '#fff', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: '2rem', color: '#0A1730', textAlign: 'center' }}>
        {(showWeb || !mpCode) && (
          // 东哥 11/12 定：签到不能卡，保留网页码兜底；但要明显告诉工作人员现在是应急码
          <p style={{ background: '#C0392B', color: '#fff', fontSize: 'clamp(1rem, 2.2vw, 1.5rem)', padding: '0.5rem 1rem', borderRadius: 6, margin: '0 0 1rem' }}>
            工作人员注意：现在显示的是应急网页码（小程序码{showWeb ? '' : '这会儿生成不了'}），扫开是网页，客人要填姓名、手机才能签到
          </p>
        )}
        <p style={{ fontSize: 'clamp(1.5rem, 4vw, 3rem)', fontFamily: 'var(--serif-zh)', margin: '0 0 1rem' }}>打开微信「扫一扫」，扫码签到</p>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={(showWeb ? qr : mpCode) || qr || ''} alt="签到码" style={{ width: 'min(80vw, 62vh)', height: 'auto' }} />
        <p style={{ fontSize: 'clamp(1rem, 2.2vw, 1.6rem)', margin: '1rem 0 0' }}>已报名：扫完自动签到 · 没报名：填姓名、手机两项</p>
        <p style={{ fontSize: 'clamp(1.1rem, 2.5vw, 2rem)', margin: '1rem 0 0' }}>{data.event.title}</p>
        <p style={{ fontSize: '0.9rem', color: '#666', marginTop: '1.5rem' }}>点屏幕任意位置退出全屏</p>
      </div>
    );
  }

  return (
    <StaffGate title={data?.event.title ?? '活动详情'} role={['ops', 'checkin']}>
      {(s) =>
        data && (
          <>
            <Msg m={msg} />
            <EventHub eventId={params.id} current={tabData ? 'data' : 'regs'} />
            {/* 指令 133：周五会嘉宾海报入口放第一屏 */}
            {can(s, 'ops') && (
              <div className={styles.btnRow} style={{ margin: '0.6rem 0' }}>
                <a className={styles.btn} style={{ flex: '0 1 auto' }} href="#guest-poster">周五会嘉宾海报（填嘉宾照片＋题目，出图）›</a>
              </div>
            )}
            {/* 指令 136：成品海报上传位（周五会嘉宾海报旁边，第一屏） */}
            {can(s, 'ops') && <EventFinishedPoster eventId={params.id} />}
            {tabData && <EventData eventId={params.id} />}
            {/* 指令 89-B 验收 P2-1：报名名单挪到第一屏（原来压在 AI 海报下面、页面最底）；顶上「报名与签到」点了跳到这里 */}
            {(() => {
              const live = data.registrations.filter((r) => r.status !== 'cancelled');
              const real = live.filter((r) => !r.account_kind);
              const n = (st: string) => real.filter((r) => r.status === st).length;
              const internal = live.length - real.length;
              const arrived = data.registrations.filter((r) => !r.account_kind && r.arrival_status === 'checked_in').length;
              return (
                <>
                  <h2 className={styles.h2} id="regs" style={{ scrollMarginTop: 140 }}>报名名单：已报名 {n('registered')} 人{n('waitlisted') ? ` · 候补 ${n('waitlisted')}` : ''} · 已签到 {arrived}</h2>
                  <p className={styles.small} style={{ marginTop: 0 }}>
                    只数真实客户，和上面「报名 N · 到场 N」、活动列表同一个数。{internal ? `另有内部 / 测试账号 ${internal} 个（表里标了，不算数）。` : ''}
                    {data.registrations.length - live.length ? `已取消 ${data.registrations.length - live.length} 个排在最后。` : ''}
                  </p>
                  {can(s, 'ops') && (
                    <div className={styles.btnRow} style={{ marginBottom: '0.6rem' }}>
                      <a className={styles.btn} style={{ flex: '0 1 auto' }} href={`/api/v1/staff/events/${params.id}/export`} download onClick={() => setMsg({ ok: true, text: `正在下载「${data.event.title}」的报名名单（Excel 能直接打开的 CSV，全部 ${data.registrations.length} 条，含候补、已取消，内部 / 测试账号单独标出）` })}>
                        导出报名名单（Excel）
                      </a>
                    </div>
                  )}
                </>
              );
            })()}
            {Number(data.event.fee_cents) > 0 && (() => {
              const live = data.registrations.filter((r) => r.status !== 'cancelled');
              const paid = live.filter((r) => r.order_status === 'paid' && r.paid_when !== 'onsite').length;
              const onsite = live.filter((r) => r.order_status === 'paid' && r.paid_when === 'onsite').length;
              const unpaid = live.length - paid - onsite;
              return <p className={styles.notice}>收费：已付 <strong>{paid}</strong> · 未付 <strong>{unpaid}</strong> · 现场付 <strong>{onsite}</strong>。没付的，系统已在报名后、活动前 5 天各发过一次付款链接；到场没付的签到台现场 Zelle 扫码。</p>;
            })()}
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead><tr><th>姓名</th><th>联系方式</th><th>报名</th><th>到场</th><th>付款</th></tr></thead>
                <tbody>
                  {[...data.registrations].sort((a, b) => Number(a.status === 'cancelled') - Number(b.status === 'cancelled')).slice(0, allRegs ? undefined : 10).map((r) => (
                    <tr key={r.contact_id} style={r.status === 'cancelled' || r.account_kind ? { opacity: 0.6 } : undefined}>
                      <td><a href={`/zh/staff/contacts/${r.contact_id}`} style={{ color: 'var(--gold)' }}>{r.name}</a> <span className={styles.small}>#{r.member_no}</span>{r.account_kind && <span className={`${styles.badge} ${styles.badgeMuted}`} style={{ marginLeft: 4 }}>内部 / 测试</span>}</td>
                      <td className={styles.small}>{r.phone_e164 ?? r.email}</td>
                      <td>{({ registered: '已报名', waitlisted: '候补', cancelled: '已取消' } as Record<string, string>)[r.status]}{r.source === 'companion' ? `（由 ${r.added_by_name ?? '朋友'} 代报名${r.is_placeholder ? '，本人还没登录过' : ''}）` : r.source !== 'online' ? `（${r.source === 'onsite' ? '现场' : '工作人员'}）` : ''}</td>
                      <td>{({ none: '—', checked_in: '已签到', arrived_pending_payment: '到场待核款' } as Record<string, string>)[r.arrival_status]}</td>
                      <td>{r.order_status ? (r.order_status === 'paid' ? (r.paid_when === 'onsite' ? '现场付' : '已付') : ({ pending_payment: '未付', payment_submitted: '已提交，待核款' } as Record<string, string>)[r.order_status] ?? r.order_status) : '—'}
                        {r.pay_link && (
                          <button className={`${styles.btn} ${styles.btnQuiet} ${styles.btnSmall}`} style={{ marginLeft: 6 }} onClick={async () => setMsg({ ok: await copyText(r.pay_link!), text: `${r.name} 的付款链接已复制，可以直接发给本人` })}>
                            复制付款链接
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {data.registrations.length > 10 && (
              <button className={`${styles.btn} ${styles.btnGhost}`} style={{ marginTop: 8 }} onClick={() => setAllRegs((x) => !x)}>
                {allRegs ? '收起，只看前 10 个' : `看全部 ${data.registrations.length} 个 ›`}
              </button>
            )}
            <div className={styles.card}>
              <div className={styles.row}><span className={styles.rowLabel}>时间</span><span className={styles.rowValue}>{fmtDateTime(String(data.event.starts_at))}</span></div>
              <div className={styles.row}><span className={styles.rowLabel}>费用</span><span className={styles.rowValue}>{data.event.fee_cents ? money(data.event.fee_cents) : '免费'}</span></div>
              <div className={styles.row}><span className={styles.rowLabel}>网页报名页</span><span className={styles.rowValue} style={{ wordBreak: 'break-all' }}><a href={`/zh/e/${data.event.slug}`} target="_blank" rel="noreferrer">打开看看 ›</a></span></div>
              <div className={styles.row}><span className={styles.rowLabel}>公开</span><span className={styles.rowValue}>{data.event.is_listed ? '公开（出现在活动列表）' : '不公开（只凭链接或二维码进入）'}</span></div>
              <div className={styles.row}><span className={styles.rowLabel}>报名</span><span className={styles.rowValue}>{data.event.registration_open ? '开放中' : '已关闭'}</span></div>
            </div>

            <h2 className={styles.h2}>门口签到码</h2>
            <div className={styles.card} style={{ textAlign: 'center' }}>
              {mpCode ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={mpCode} alt="门口签到码（小程序码）" className={styles.qrImg} />
              ) : (
                <p className={mpCodeErr ? styles.error : styles.small}>{mpCodeErr ? `${mpCodeErr}。` : '正在生成签到码…'}</p>
              )}
              <p className={styles.small}>打印 A4 贴在门口，或全屏放在平板上。客人用微信「扫一扫」扫码：已报名的自动签到，没报名的填姓名、手机两项。</p>
              <div className={styles.btnRow}>
                <button className={styles.btn} disabled={!!making || !mpCode} onClick={() => make('a4')}>
                  {making === 'a4' ? '生成中…' : '下载 A4 门口签到码'}
                </button>
                <button className={`${styles.btn} ${styles.btnGhost}`} disabled={!mpCode} onClick={() => { setShowWeb(false); setFull(true); }}>
                  全屏显示
                </button>
                {mpCodeErr && (
                  <button className={`${styles.btn} ${styles.btnGhost}`} onClick={loadMpCode}>
                    再试一次
                  </button>
                )}
              </div>
              {can(s, 'ops') && (
                <button className={`${styles.btn} ${styles.btnDanger}`} style={{ marginTop: '0.75rem' }} onClick={regen}>
                  作废旧码，重新生成
                </button>
              )}
              <details style={{ marginTop: '1rem', textAlign: 'left' }} open={showWeb} onToggle={(e) => setShowWeb((e.target as HTMLDetailsElement).open)}>
                <summary className={styles.small} style={{ cursor: 'pointer' }}>应急：网页版签到码（只在小程序码生成不了时用）</summary>
                <p className={styles.small}>网页版用微信扫会打开网页（不是小程序），客人要填姓名、手机两项才能签到。</p>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                {qr && <img src={qr} alt="网页版签到码" className={styles.qrImg} style={{ maxWidth: 220 }} />}
                <div className={styles.btnRow}>
                  <button className={`${styles.btn} ${styles.btnQuiet}`} disabled={!!making || !link} onClick={() => make('a4web')}>
                    {making === 'a4web' ? '生成中…' : '下载网页版 A4'}
                  </button>
                  <button className={`${styles.btn} ${styles.btnQuiet}`} onClick={async () => link && setMsg({ ok: await copyText(link), text: '签到链接已复制' })}>
                    复制链接
                  </button>
                </div>
              </details>
            </div>

            {/* 指令 113-A / 117：现场抽奖（只在网站后台，小程序里不放） */}
            <EventLottery eventId={params.id} />

            <h2 className={styles.h2} id="prep">筹备清单</h2>
            <div className={styles.card}>
              {prep === undefined ? (
                <p className={styles.muted} style={{ margin: 0 }}>正在读取…</p>
              ) : prep ? (
                <>
                  <p style={{ marginTop: 0 }}>已完成 {prep.done} / {prep.total}{prep.overdue ? <span style={{ color: '#f3a1a1' }}> · {prep.overdue} 项已过截止</span> : null}</p>
                  <Link className={styles.btn} href={`/zh/staff/prep/${params.id}`}>打开筹备清单</Link>
                </>
              ) : can(s, 'ops') ? (
                <>
                  <p className={styles.small} style={{ marginTop: 0 }}>这场还没有筹备清单。选活动类型，点「生成筹备清单」：按模板自动列出要做的事、负责人和截止时间。</p>
                  <div className={styles.inputRow}>
                    <select className={styles.select} aria-label="活动类型（筹备模板）" value={tpl} onChange={(e) => setTpl(e.target.value)}>
                      {tpls.map((t) => <option key={t.key} value={t.key}>{t.name}</option>)}
                    </select>
                    <button className={styles.btn} disabled={!tpl} onClick={genPrep}>生成筹备清单</button>
                  </div>
                </>
              ) : (
                <p className={styles.small} style={{ margin: 0 }}>这场还没有筹备清单，请运营或管理员在这里生成。</p>
              )}
            </div>

            {/* 指令 103：从活动直接「传课件」；工作台「上传这场的课件」带 ?slides=1 进来滚到这里 */}
            {can(s, 'ops') && <EventSlides eventId={params.id} />}

            <h2 className={styles.h2}>活动物料</h2>
            <div className={styles.card}>
              <p className={styles.small}>报名码：扫码直接进本场活动报名页（正式版小程序）；海报竖版适合发朋友圈和微信群。<strong>报名码不能签到</strong>，门口请贴上面的签到码。</p>
              <div className={styles.btnRow}>
                <button className={styles.btn} disabled={!!making} onClick={() => make('code')}>
                  {making === 'code' ? '生成中…' : '下载小程序报名码'}
                </button>
                <button className={`${styles.btn} ${styles.btnGhost}`} disabled={!!making} onClick={() => make('poster')}>
                  {making === 'poster' ? '生成中…' : '下载海报版报名码'}
                </button>
              </div>
            </div>

            {can(s, 'ops') && (
              <>
                <h2 className={styles.h2}>管理</h2>
                <div className={styles.btnRow}>
                  <button className={`${styles.btn} ${styles.btnGhost}`} onClick={() => setEditing((x) => !x)}>
                    {editing ? '收起编辑' : '编辑活动'}
                  </button>
                  <button className={`${styles.btn} ${styles.btnQuiet}`} onClick={() => patch({ registrationOpen: !data.event.registration_open }, data.event.registration_open ? '已关闭报名' : '已重新开放报名')}>
                    {data.event.registration_open ? '关闭报名' : '重新开放报名'}
                  </button>
                  <button className={`${styles.btn} ${styles.btnQuiet}`} onClick={() => patch({ listed: !data.event.is_listed }, data.event.is_listed ? '已设为不公开（凭链接或二维码仍可报名）' : '已公开')}>
                    {data.event.is_listed ? '设为不公开' : '设为公开'}
                  </button>
                  {data.event.event_status === 'scheduled' && (
                    <button className={`${styles.btn} ${styles.btnQuiet}`} onClick={() => { if (window.confirm(`确定把「${data.event.title}」标记为已结束？报名会同时关闭。点错了可以“撤回结束”。`)) patch({ eventStatus: 'completed' }, '已标记为已结束，报名已关闭（点错了可以“撤回结束”）'); }}>
                      标记已结束
                    </button>
                  )}
                  {data.event.event_status === 'completed' && (
                    <button className={`${styles.btn} ${styles.btnQuiet}`} onClick={() => patch({ eventStatus: 'scheduled' }, '已撤回结束。报名还是关闭的，需要的话点“重新开放报名”')}>
                      撤回结束
                    </button>
                  )}
                  {data.event.event_status === 'scheduled' && (
                    <button className={`${styles.btn} ${styles.btnDanger}`} onClick={() => { if (window.confirm(`确定取消「${data.event.title}」？已报名的人会看到活动取消。`)) patch({ eventStatus: 'cancelled' }, '活动已取消'); }}>
                      取消活动
                    </button>
                  )}
                </div>
                {/* 1.7.2 指令 107：发布后「已通知 N 人」 */}
                <NewEventSent eventId={params.id} listed={data.event.is_listed} refreshKey={String(data.event.updated_at ?? '') + String(data.event.is_listed)} />
                {editing && (
                  <div style={{ marginTop: '1rem' }}>
                    <EventForm initial={data.event} onSaved={() => { setEditing(false); setMsg({ ok: true, text: '已保存' }); load(); }} />
                  </div>
                )}
                {/* 指令 133：周五会嘉宾海报（照东哥 11 号公开课海报的样子，嘉宾照片＋题目，全部程序排版） */}
                <EventGuestPoster eventId={params.id} title={data.event.title} when={fmtDateTime(String(data.event.starts_at))} place={[data.event.location_name, data.event.address].filter(Boolean).join(' · ')} onEditEvent={() => { setEditing(true); setTimeout(() => window.scrollBy({ top: -480, behavior: 'smooth' }), 50); }} />
                {/* 补充 3：保存后自动出 3 款海报，一键下载；改了标题 / 时间 / 封面会自动更新 */}
                <div className={styles.card} style={{ marginTop: '1rem' }}>
                  <p className={styles.cardTitle}>活动海报（自动生成，直接用；设了「官方海报」就用官方海报的图和字）</p>
                  <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'flex-end' }}>
                    {([['moments', '朋友圈竖版', 120], ['square', '群聊方版', 160], ['oa', '公众号横版', 240]] as const).map(([k, label, w]) => (
                      <button
                        key={k}
                        type="button"
                        onClick={async () => {
                          try {
                            const how = await saveImage(`/api/v1/staff/events/${params.id}/poster?size=${k}&inline=1&v=${encodeURIComponent(String(data.event.updated_at ?? ''))}`, `活动海报-${label}-${data.event.slug}.png`);
                            setMsg({ ok: true, text: savedText(how, `「${label}」海报`) });
                          } catch (e) {
                            setMsg({ ok: false, text: e instanceof Error ? e.message : '海报这会儿生成不了，请稍后再试' });
                          }
                        }}
                        style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6, background: 'none', border: 0, padding: 0, cursor: 'pointer', color: 'inherit', maxWidth: '100%' }}
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={`/api/v1/staff/events/${params.id}/poster?size=${k}&inline=1&v=${encodeURIComponent(String(data.event.updated_at ?? ''))}`} alt={label} width={w} style={{ borderRadius: 8, boxShadow: '0 4px 12px rgba(0,0,0,0.15)', maxWidth: '100%', height: 'auto' }} loading="lazy" />
                        <span className={`${styles.btn} ${styles.btnQuiet} ${styles.btnSmall}`}>存图 · {label}</span>
                      </button>
                    ))}
                  </div>
                  <p className={styles.small}>没传封面时用这个活动类型的默认图。海报上没有金额，也不写已报人数。</p>
                </div>
                {/* 东哥 11/10：AI 海报（只在网站后台生成和下载，不进小程序） */}
                <AiPoster eventId={params.id} isAdmin={can(s, 'admin')} />
              </>
            )}

          </>
        )
      }
    </StaffGate>
  );
}
