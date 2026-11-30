'use client';
/**
 * 现场抽奖 · 投屏页（指令 113-A / 117）：电脑浏览器打开，拖到会场大屏，按 F 全屏。横屏大字。
 * - 后台活动页点「开始抽奖」，或在这里按空格（用后台活动页填好的奖品）→ 名字滚动 → 一个个停下 → 出中奖名单。
 * - 同一台电脑的后台页抽完会马上通知这里（BroadcastChannel）；别的电脑抽的，这里每 8 秒看一眼（30 分钟没动静就停，点一下屏幕恢复）。
 * - 只显示名字（名片名 / 姓＋先生女士 / 「王 · 来宾」），不露手机号；没有"现金 / 赢钱 / 开奖 / 彩票"字样。
 * - 只有工作人员能打开（要登录工作人员身份）。
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { StaffGate } from '@/components/crm/staff/StaffGate';
import { api } from '@/components/crm/client';
import { announce, channelName, readDraft, type LotteryDraft, type LotteryRound, type LotteryState } from '@/components/crm/staff/EventLottery';

const C = { bg: '#06101C', panel: '#0B1828', gold: '#C9A567', goldHi: '#F0D9A0', ivory: '#F4EEDF', mute: '#8C95A3', line: 'rgba(201,165,103,0.75)' };
const SERIF = "var(--serif-zh), 'Noto Serif SC', 'Songti SC', serif";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const POLL_MS = 8000;
const IDLE_STOP_MS = 30 * 60 * 1000;

type Phase = { kind: 'idle' } | { kind: 'rolling'; round: LotteryRound; idx: number; shown: string; revealed: string[] } | { kind: 'result'; round: LotteryRound };

export default function LotteryScreen({ params }: { params: { id: string } }) {
  return (
    <StaffGate title="现场抽奖 · 投屏" role={['ops', 'checkin']}>
      {() => <Screen eventId={params.id} />}
    </StaffGate>
  );
}

function Screen({ eventId }: { eventId: string }) {
  const [st, setSt] = useState<LotteryState | null>(null);
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' });
  const [draft, setDraft] = useState<LotteryDraft | null>(null);
  const [tip, setTip] = useState<string | null>(null);
  const [bar, setBar] = useState(true);
  const [busy, setBusy] = useState(false);
  const seen = useRef<string | null | undefined>(undefined); // undefined = 还没读过；第一次读到的那轮只静态显示，不重放
  const playing = useRef(false);
  const lastActive = useRef(Date.now());
  const barTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const play = useCallback(async (round: LotteryRound, names: string[]) => {
    if (playing.current) return;
    playing.current = true;
    const pool = names.length ? names : round.winners.map((w) => w.name);
    const revealed: string[] = [];
    for (let i = 0; i < round.winners.length; i++) {
      const dur = i === 0 ? 3200 : round.winners.length > 6 ? 1100 : 2000;
      const t0 = Date.now();
      while (Date.now() - t0 < dur) {
        // 越到最后越慢，像转盘停下来
        const left = dur - (Date.now() - t0);
        const name = pool[Math.floor(Math.random() * pool.length)];
        setPhase({ kind: 'rolling', round, idx: i, shown: name, revealed: [...revealed] });
        await sleep(left < 500 ? 180 : left < 1000 ? 110 : 60);
      }
      setPhase({ kind: 'rolling', round, idx: i, shown: round.winners[i].name, revealed: [...revealed] });
      await sleep(round.winners.length > 6 ? 700 : 1300);
      revealed.push(round.winners[i].name);
    }
    setPhase({ kind: 'result', round });
    playing.current = false;
  }, []);

  const refresh = useCallback(async (animate: boolean) => {
    const r = await api<LotteryState>(`/api/v1/staff/events/${eventId}/lottery?names=1`);
    if (!r.ok) return setTip(r.message);
    setSt(r.data);
    const latest = r.data.rounds[0] ?? null;
    if (seen.current === undefined) {
      seen.current = latest?.id ?? null;
      if (latest) setPhase({ kind: 'result', round: latest });
      return;
    }
    if (latest && latest.id !== seen.current) {
      seen.current = latest.id;
      lastActive.current = Date.now();
      if (animate) play(latest, r.data.poolNames ?? []);
      else setPhase({ kind: 'result', round: latest });
    } else if (latest && !playing.current) {
      setPhase((p) => (p.kind === 'result' && p.round.id === latest.id ? { kind: 'result', round: latest } : p));
    }
  }, [eventId, play]);

  useEffect(() => {
    refresh(false);
    setDraft(readDraft(eventId));
    let ch: BroadcastChannel | null = null;
    try {
      ch = new BroadcastChannel(channelName(eventId));
      ch.onmessage = (e) => {
        if (e.data?.type === 'drawn') refresh(true);
        if (e.data?.type === 'draft') setDraft(e.data.draft as LotteryDraft);
      };
    } catch {
      ch = null;
    }
    const onStorage = () => setDraft(readDraft(eventId));
    window.addEventListener('storage', onStorage);
    const t = setInterval(() => {
      if (document.hidden || playing.current || Date.now() - lastActive.current > IDLE_STOP_MS) return;
      refresh(true);
    }, POLL_MS);
    return () => { ch?.close(); window.removeEventListener('storage', onStorage); clearInterval(t); };
  }, [eventId, refresh]);

  const draw = useCallback(async () => {
    if (busy || playing.current) return;
    const d = readDraft(eventId);
    if (!d?.prize) return setTip('先在后台活动页「现场抽奖」写好奖品名，再按空格');
    setBusy(true);
    setTip(null);
    const r = await api<{ roundId: string }>(`/api/v1/staff/events/${eventId}/lottery`, {
      body: { action: 'draw', prize: d.prize, count: d.count, excludePrior: d.excludePrior, organizer: d.organizer, prizeImageUrl: d.image && d.imageOk ? d.image : null }
    });
    setBusy(false);
    if (!r.ok) return setTip(r.message);
    announce(eventId, { type: 'drawn', roundId: r.data.roundId });
    refresh(true);
  }, [busy, eventId, refresh]);

  const fullscreen = () => {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => undefined);
    else document.documentElement.requestFullscreen().catch(() => setTip('浏览器没让全屏，可以按 F11（Mac：Ctrl+⌘+F）'));
  };
  const replay = () => {
    const latest = st?.rounds[0];
    if (latest && !playing.current) play(latest, st?.poolNames ?? []);
  };
  const wake = useCallback(() => {
    lastActive.current = Date.now();
    setBar(true);
    if (barTimer.current) clearTimeout(barTimer.current);
    barTimer.current = setTimeout(() => setBar(false), 4000);
  }, []);
  useEffect(() => { wake(); }, [wake]); // 打开时先露一下操作条，4 秒后藏起来
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT') return;
      wake();
      if (e.code === 'Space') { e.preventDefault(); draw(); }
      if (e.key === 'f' || e.key === 'F') fullscreen();
      if (e.key === 'r' || e.key === 'R') replay();
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('mousemove', wake);
    return () => { window.removeEventListener('keydown', onKey); window.removeEventListener('mousemove', wake); };
  });

  const round = phase.kind === 'idle' ? null : phase.round;
  const organizer = round?.organizer ?? draft?.organizer ?? st?.defaults.organizer ?? '';
  const poolSize = round ? round.poolSize : draft?.excludePrior === false ? st?.checkedIn ?? 0 : st?.eligible ?? 0;
  const exclude = round ? round.excludePrior : draft?.excludePrior !== false;
  const claim = round?.rules.claim ?? st?.defaults.claim ?? '';

  return (
    <div onClick={wake} style={{ position: 'fixed', inset: 0, zIndex: 1000, background: C.bg, color: C.ivory, overflow: 'hidden', fontFamily: "'PingFang SC', 'Noto Sans SC', system-ui, sans-serif" }}>
      <div style={{ position: 'absolute', inset: '1.6vw', border: `2px solid ${C.line}`, display: 'flex', flexDirection: 'column', padding: '2.2vw 3vw 1.4vw' }}>
        {/* 顶栏 */}
        <div style={{ display: 'flex', alignItems: 'baseline', gap: '1.6vw' }}>
          <span style={{ fontFamily: SERIF, fontSize: '2.3vw', letterSpacing: '0.05em' }}>SAREC</span>
          <span style={{ color: C.gold, fontSize: '1.7vw', flex: 1, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{st?.event.title ?? ''} · 现场抽奖</span>
          {round && <span style={{ color: C.goldHi, fontSize: '2vw' }}>第 {round.roundNo} 轮</span>}
        </div>

        {/* 中间 */}
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '1.6vw', minHeight: 0 }}>
          {!round ? (
            <>
              <div style={{ fontFamily: SERIF, fontSize: '7vw', color: C.goldHi, letterSpacing: '0.1em' }}>现场抽奖</div>
              <div style={{ fontSize: '2.2vw', color: C.mute }}>{st ? `本场已签到 ${st.checkedIn} 人 · 马上开始` : '正在读取…'}</div>
            </>
          ) : (
            <>
              <div style={{ display: 'flex', alignItems: 'center', gap: '2vw', maxWidth: '100%' }}>
                {round.prizeImage && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={round.prizeImage} alt="奖品" style={{ height: '8vw', width: '8vw', objectFit: 'cover', borderRadius: '0.6vw', border: `2px solid ${C.line}` }} />
                )}
                <div style={{ fontFamily: SERIF, fontSize: round.prize.length > 14 ? '3.6vw' : '4.8vw', color: C.ivory, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {round.prize}<span style={{ margin: '0 0 0 2.4vw' }}>×&nbsp;{round.count}</span>
                </div>
              </div>
              {phase.kind === 'rolling' ? (
                <>
                  <div style={{ border: `3px solid ${C.gold}`, borderRadius: '0.8vw', background: C.panel, width: '52vw', padding: '2.2vw 0', textAlign: 'center' }}>
                    <div style={{ fontSize: fit(phase.shown, 9, 46), fontWeight: 700, color: C.goldHi, lineHeight: 1.15, whiteSpace: 'nowrap' }}>{phase.shown}</div>
                  </div>
                  {phase.revealed.length > 0 && <div style={{ fontSize: '1.9vw', color: C.gold }}>已抽出：{phase.revealed.join('、')}</div>}
                  <div style={{ fontSize: '2vw', color: C.ivory }}>正在抽第 {phase.idx + 1} 个……</div>
                </>
              ) : (
                <>
                  <div style={{ fontSize: '2.4vw', color: C.gold }}>恭喜以下 {round.winners.length} 位</div>
                  <Winners names={round.winners.map((w) => w.name)} />
                  <div style={{ fontSize: '2.2vw', fontWeight: 600 }}>请到前台领奖</div>
                </>
              )}
            </>
          )}
        </div>

        {/* 规则公示（正常字号，不是小灰字） */}
        <div style={{ textAlign: 'center', fontSize: '1.45vw', color: '#C9CED6', lineHeight: 1.6 }}>
          主办方：{organizer || '—'} · 从本场已签到的 {poolSize} 人里随机抽 · 不用转发、不用关注{exclude ? ' · 中过的不再抽' : ''} · {claim}
        </div>
      </div>

      {/* 操作条：动鼠标 / 按键时出现，4 秒后自己藏起来 */}
      <div onClick={(e) => e.stopPropagation()} style={{ position: 'absolute', right: '2.4vw', bottom: '2.6vw', display: 'flex', gap: 10, alignItems: 'center', opacity: bar || tip ? 1 : 0, transition: 'opacity .4s', background: 'rgba(6,16,28,0.92)', border: `1px solid ${C.line}`, borderRadius: 8, padding: '8px 12px', fontSize: 15 }}>
        {tip && <span style={{ color: '#F3C9C9', maxWidth: 420 }}>{tip}</span>}
        <span style={{ color: C.mute }}>下一轮：{draft?.prize ? `${draft.prize} × ${draft.count}` : '（在后台活动页写奖品）'}</span>
        <button type="button" onClick={draw} disabled={busy} style={btn(true)}>{busy ? '抽…' : '开始抽（空格）'}</button>
        <button type="button" onClick={replay} style={btn(false)}>再放一遍（R）</button>
        <button type="button" onClick={fullscreen} style={btn(false)}>全屏（F）</button>
      </div>
    </div>
  );
}

/** 名字越长字越小，保证一行放得下 */
function fitNum(name: string, max: number, width: number): number {
  const n = Math.max(2, Array.from(name).reduce((w, ch) => w + (ch.charCodeAt(0) < 0x2e80 ? 0.58 : 1), 0));
  return Math.min(max, width / n);
}
function fit(name: string, max: number, width: number): string {
  return `${fitNum(name, max, width).toFixed(2)}vw`;
}

function Winners({ names }: { names: string[] }) {
  const n = names.length;
  const cols = n <= 3 ? n : n <= 4 ? 4 : n <= 10 ? 5 : n <= 18 ? 6 : 8;
  const rows = Math.ceil(n / cols);
  const cardW = 86 / cols; // vw
  const max = rows > 3 ? 2.4 : rows > 2 ? 3.2 : 5.2;
  // 同一屏的名字用同一个字号（按最长的那个算），卡片一样高
  const size = `${Math.min(...names.map((x) => fitNum(x, max, cardW - 4))).toFixed(2)}vw`;
  return (
    <div style={{ display: 'grid', gridTemplateColumns: `repeat(${cols}, ${cardW - 1.6}vw)`, gap: '1.6vw', justifyContent: 'center' }}>
      {names.map((name, i) => (
        <div key={i} style={{ border: `2px solid ${C.gold}`, borderRadius: '0.7vw', background: C.panel, padding: rows > 2 ? '0.8vw 0.6vw' : '2vw 1vw', textAlign: 'center', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <div style={{ fontSize: size, fontWeight: 700, color: C.goldHi, whiteSpace: 'nowrap', lineHeight: 1.2 }}>{name}</div>
        </div>
      ))}
    </div>
  );
}

function btn(primary: boolean): React.CSSProperties {
  return { background: primary ? C.gold : 'transparent', color: primary ? '#1B1408' : C.gold, border: `1px solid ${C.gold}`, borderRadius: 6, padding: '6px 12px', fontSize: 15, cursor: 'pointer' };
}
