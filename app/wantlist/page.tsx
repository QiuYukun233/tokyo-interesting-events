'use client';

import { useCallback, useEffect, useState } from 'react';
import { SiteNav, NeedToken, PageHead } from '../_components/site-nav';
import { artFor, dateBlock } from '../../lib/card-art.mjs';
import { blurbOf } from '../../lib/blurb.mjs';

type Outcome = 'loved' | 'fine' | 'meh' | 'missed';
type MissedWhy = 'time' | 'company' | 'money' | 'forgot' | 'lost_interest';
type Visit = { outcome: Outcome; missedWhy: MissedWhy | null; note: string | null };
// What the server names right after a visit that went well (lib/cloud-api.mjs logVisit).
type NextStep = {
  hobbyId: string; name: string; level: number | null; label: string | null;
  candidate: { id: string; title: string; titleZh: string | null; startDate: string; ongoing: boolean } | null;
};

type WantItem = {
  id: string; title: string; titleZh: string | null; place: string | null;
  price: string | null; startDate: string; endDate: string | null;
  sourceUrl: string | null; tags: string[]; votedAt: string | null;
  summary?: string | null; description?: string | null;
  ended: boolean; visit: Visit | null; alsoWant?: string[];
  invite: { code: string; replies: { name: string; vote: 'want' | 'ok' | 'no'; reason?: string | null }[] } | null;
};
type Friend = {
  name: string; count: number; wantTags: [string, number][]; noTags: [string, number][];
  reasons: { title: string; vote: 'want' | 'ok' | 'no'; text: string }[];
};
const tagList = (tags: [string, number][]) => tags.map(([tag, n]) => (n > 1 ? `${tag}×${n}` : tag)).join('、');

const VOTE_LABEL = { want: '想去', ok: '可以', no: '不想去' } as const;

const OUTCOMES: { value: Outcome; label: string }[] = [
  { value: 'loved', label: '去了，喜欢' },
  { value: 'fine', label: '去了，一般' },
  { value: 'meh', label: '去了，不喜欢' },
  { value: 'missed', label: '没去成' },
];
const OUTCOME_LABEL = Object.fromEntries(OUTCOMES.map((o) => [o.value, o.label])) as Record<Outcome, string>;
const MISSED: { value: MissedWhy; label: string }[] = [
  { value: 'time', label: '没时间' },
  { value: 'company', label: '没人一起' },
  { value: 'money', label: '太贵' },
  { value: 'forgot', label: '忘了' },
  { value: 'lost_interest', label: '后来不想去了' },
];
const MISSED_LABEL = Object.fromEntries(MISSED.map((m) => [m.value, m.label])) as Record<MissedWhy, string>;

const SOON_DAYS = 14;

function daysUntil(date: string): number {
  return Math.ceil((new Date(`${date}T23:59:59+09:00`).getTime() - Date.now()) / 86400000);
}

export default function WantlistPage() {
  const [items, setItems] = useState<WantItem[] | null>(null);
  const [friends, setFriends] = useState<Friend[]>([]);
  const [denied, setDenied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [shareMsg, setShareMsg] = useState<Record<string, string>>({});
  // Follow-up state: which item is being asked "why not", and per-item notes/errors.
  const [askingWhy, setAskingWhy] = useState<string | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [visitMsg, setVisitMsg] = useState<Record<string, string>>({});
  const [editing, setEditing] = useState<string | null>(null);
  const [nextSteps, setNextSteps] = useState<Record<string, NextStep | null>>({});
  // An item still running that the person says they have already been to.
  const [beenEarly, setBeenEarly] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const response = await fetch('/api/wantlist');
      if (response.status === 401) { setDenied(true); return; }
      if (!response.ok) throw new Error(String(response.status));
      const data = (await response.json()) as { items: WantItem[]; friends?: Friend[]; me?: { role: string } };
      setItems(data.items);
      setFriends(data.friends ?? []);
    } catch {
      setError('加载失败，稍后再试');
    }
  }, []);

  // Initial fetch on mount; a data fetch on mount is the intended use.
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void load(); }, [load]);

  // One link per item (朋友投票设计 §1): asking twice returns the same code.
  async function askFriends(item: WantItem) {
    const say = (msg: string) => setShareMsg((prev) => ({ ...prev, [item.id]: msg }));
    try {
      const response = await fetch('/api/invites', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ candidateId: item.id }),
      });
      if (!response.ok) throw new Error(String(response.status));
      const { code } = (await response.json()) as { code: string };
      const url = `${location.origin}/i/${code}`;
      setItems((prev) => prev?.map((i) => (i.id === item.id && !i.invite ? { ...i, invite: { code, replies: [] } } : i)) ?? prev);
      const text = `我想去这个，你呢？${item.titleZh ?? item.title}`;
      if (navigator.share) {
        await navigator.share({ title: text, text, url }).catch(() => undefined);
        say('');
      } else {
        await navigator.clipboard.writeText(`${text}
${url}`);
        say('链接已复制，发给朋友吧');
      }
    } catch {
      say('生成链接失败，稍后再试');
    }
  }

  // One tap answers the question; the reason and the note are optional extras.
  async function answer(item: WantItem, outcome: Outcome, missedWhy: MissedWhy | null = null) {
    const note = notes[item.id]?.trim() || null;
    try {
      const response = await fetch('/api/visit', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ candidateId: item.id, outcome, missedWhy, note }),
      });
      if (!response.ok) throw new Error(String(response.status));
      const { visit: { next = null, ...visit } } = (await response.json()) as { visit: Visit & { next?: NextStep } };
      setItems((prev) => prev?.map((i) => (i.id === item.id ? { ...i, visit } : i)) ?? prev);
      setNextSteps((prev) => ({ ...prev, [item.id]: next }));
      setBeenEarly(null);
      setAskingWhy(null);
      setEditing(null);
      setVisitMsg((prev) => ({ ...prev, [item.id]: '' }));
    } catch {
      setVisitMsg((prev) => ({ ...prev, [item.id]: '没记上，稍后再试' }));
    }
  }

  function followUp(item: WantItem) {
    return (
      <div className="tk-note mt-3">
        <p className="text-sm font-black">去了吗？</p>
        <p className="mt-2 flex flex-wrap gap-2">
          {OUTCOMES.map((o) => (
            <button key={o.value} className="tk-chip bg-white"
              onClick={() => (o.value === 'missed' ? setAskingWhy(item.id) : void answer(item, o.value))}>
              {o.label}
            </button>
          ))}
        </p>
        {askingWhy === item.id ? (
          <p className="mt-2 flex flex-wrap gap-2 text-sm">
            <span className="tk-mute py-1">因为</span>
            {MISSED.map((m) => (
              <button key={m.value} className="tk-chip bg-white" onClick={() => void answer(item, 'missed', m.value)}>
                {m.label}
              </button>
            ))}
            <button className="tk-mute px-2 py-1 underline" onClick={() => void answer(item, 'missed')}>不说了</button>
          </p>
        ) : null}
        <input className="tk-input mt-3 w-full" maxLength={80} placeholder="想补一句的话（可不填，先写再点上面）"
          value={notes[item.id] ?? ''} onChange={(e) => setNotes((prev) => ({ ...prev, [item.id]: e.target.value }))} />
        {visitMsg[item.id] ? <p className="mt-1 text-xs text-red-600">{visitMsg[item.id]}</p> : null}
      </div>
    );
  }

  if (denied) return <NeedToken current="wantlist" />;
  if (error) {
    return (
      <main className="tk-page">
        <SiteNav current="wantlist" />
        <div className="tk-empty mt-8">
          <p>{error}</p>
          <button className="tk-btn mt-4" onClick={() => void load()}>重试</button>
        </div>
      </main>
    );
  }
  if (!items) return <main className="tk-page"><SiteNav current="wantlist" /><p className="tk-empty mt-8">加载中…</p></main>;

  // Answering does not wait for the last day: a show that runs two months can
  // be seen in its first week, and a shop never ends at all.
  const upcoming = items.filter((i) => !i.ended && !i.visit);
  const toAsk = items.filter((i) => i.ended && !i.visit);
  const answered = items.filter((i) => i.visit).reverse();

  return (
    <main className="tk-page">
      <SiteNav current="wantlist" />
      <PageHead kicker="THE ONES YOU PICKED" title="想去" accent="清单" count={upcoming.length} glyph="♥︎" />
      {toAsk.length ? (
        <section className="mb-10">
          <h2 className="tk-h2">已经结束的（{toAsk.length}）· 点一下就行</h2>
          <ul className="tk-list">
            {toAsk.map((item) => (
              <li key={item.id} className="tk-card tk-card-acid p-4">
                <p className="text-lg font-black tracking-tight">{item.titleZh ?? item.title}</p>
                <p className="mt-1 text-sm">
                  {item.startDate}{item.endDate ? ` – ${item.endDate}` : ''}{item.place ? ` · ${item.place}` : ''}
                </p>
                {followUp(item)}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {upcoming.length === 0 ? (
        <div className="tk-empty">
          <p>还没有想去的。</p>
          <a className="tk-btn tk-btn-dark mt-4" href="/queue">去队列里滑一轮 →</a>
        </div>
      ) : null}
      <ul className="tk-list">
        {upcoming.map((item) => {
          const deadline = item.endDate ?? item.startDate;
          const left = daysUntil(deadline);
          const urgent = left >= 0 && left <= SOON_DAYS;
          return (
            <li key={item.id} className={`tk-card tk-row ${urgent ? 'tk-card-hot' : ''}`}>
              <div className="tk-date tk-date-color" style={{ background: artFor(item).color }}>
                <b>{dateBlock(item.startDate)?.date ?? '—'}</b><span>{dateBlock(item.startDate)?.dow ?? ''}</span>
              </div>
              <div className="min-w-0">
                {urgent ? <span className="tk-stamp tk-stamp-red mb-2">还剩 {left} 天</span> : null}
                <p className="text-lg leading-snug font-black tracking-tight">{item.titleZh ?? item.title}</p>
                {blurbOf(item) ? <p className="event-blurb mt-1">{blurbOf(item)}</p> : null}
                <p className="mt-1 text-sm">
                  {item.startDate}{item.endDate ? ` – ${item.endDate}` : ''}
                  {item.place ? ` · ${item.place}` : ''}{item.price ? ` · ${item.price}` : ''}
                </p>
                {item.tags.length ? (
                  <p className="mt-2 flex flex-wrap gap-1.5">{item.tags.map((t) => <span key={t} className="tk-tag">{t}</span>)}</p>
                ) : null}
                {item.alsoWant?.length ? <p className="mt-3"><span className="tk-stamp">{item.alsoWant.join('、')} 也想去</span></p> : null}
                <p className="mt-3 flex flex-wrap items-center gap-3 text-sm">
                  <button className="tk-chip tk-chip-on" onClick={() => void askFriends(item)}>
                    {item.invite ? '再发一次链接' : '问朋友 →'}
                  </button>
                  {item.sourceUrl ? (
                    <a className="tk-link text-xs" href={item.sourceUrl} target="_blank" rel="noreferrer">主办方页面 ↗︎</a>
                  ) : null}
                  <button className="tk-mute text-xs underline" onClick={() => setBeenEarly(beenEarly === item.id ? null : item.id)}>已经去过了</button>
                </p>
                {beenEarly === item.id ? followUp(item) : null}
                {shareMsg[item.id] ? <p className="tk-mute mt-2 text-xs">{shareMsg[item.id]}</p> : null}
                {item.invite?.replies.length ? (
                  <ul className="tk-note mt-3 space-y-1 text-sm">
                    {item.invite.replies.map((r, i) => (
                      <li key={i}><b>{r.name}</b> {VOTE_LABEL[r.vote]}{r.reason ? `：「${r.reason}」` : ''}</li>
                    ))}
                  </ul>
                ) : item.invite ? <p className="tk-mute mt-2 text-xs">链接已发出，还没人回</p> : null}
              </div>
            </li>
          );
        })}
      </ul>
      {answered.length ? (
        <section>
          <h2 className="tk-h2">回访过的（{answered.length}）</h2>
          <ul className="tk-list">
            {answered.map((item) => (
              <li key={item.id} className="tk-card tk-card-ghost p-4 text-sm">
                <p className="font-bold">{item.titleZh ?? item.title}</p>
                <p className="tk-mute mt-1 text-xs">
                  {item.startDate} · {OUTCOME_LABEL[item.visit!.outcome]}
                  {item.visit!.missedWhy ? `（${MISSED_LABEL[item.visit!.missedWhy]}）` : ''}
                  {item.visit!.note ? ` · ${item.visit!.note}` : ''}
                  <button className="ml-2 underline" onClick={() => setEditing(editing === item.id ? null : item.id)}>改</button>
                </p>
                {item.visit!.outcome === 'loved' ? (
                  <p className="mt-2 text-xs"><a className="tk-link" href="/follows">以后盯着这家主办 →</a></p>
                ) : null}
                {nextSteps[item.id] ? (
                  <p className="tk-note tk-note-hot mt-2 text-sm">
                    {nextSteps[item.id]!.candidate ? (
                      <>「{nextSteps[item.id]!.name}」的下一步 · 第 {nextSteps[item.id]!.level} 步 {nextSteps[item.id]!.label}：
                        <b>{nextSteps[item.id]!.candidate!.titleZh ?? nextSteps[item.id]!.candidate!.title}</b>
                        {nextSteps[item.id]!.candidate!.ongoing ? '' : `（${nextSteps[item.id]!.candidate!.startDate}）`}。</>
                    ) : <>这算在「{nextSteps[item.id]!.name}」这条路上。现在还没有下一步的活动。</>}
                    {' '}<a className="tk-link" href={`/hobbies/${nextSteps[item.id]!.hobbyId}`}>看这条路 →</a>
                  </p>
                ) : null}
                {editing === item.id ? followUp(item) : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {friends.length ? (
        <section>
          <h2 className="tk-h2">朋友的口味（只有你看得到）</h2>
          <ul className="tk-list">
            {friends.map((f) => (
              <li key={f.name} className="tk-card p-4 text-sm">
                <p className="text-lg font-black tracking-tight">{f.name}<span className="tk-tag ml-2 align-middle">回过 {f.count} 次</span></p>
                {f.wantTags.length ? <p className="mt-2">想去的：{tagList(f.wantTags)}</p> : null}
                {f.noTags.length ? <p className="tk-mute mt-1">不想去的：{tagList(f.noTags)}</p> : null}
                {f.reasons.map((r, i) => (
                  <p key={i} className="tk-mute mt-1 text-xs">{r.title} · {VOTE_LABEL[r.vote]}：「{r.text}」</p>
                ))}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </main>
  );
}
