'use client';

import { useCallback, useEffect, useState } from 'react';

type Outcome = 'loved' | 'fine' | 'meh' | 'missed';
type MissedWhy = 'time' | 'company' | 'money' | 'forgot' | 'lost_interest';
type Visit = { outcome: Outcome; missedWhy: MissedWhy | null; note: string | null };

type WantItem = {
  id: string; title: string; titleZh: string | null; place: string | null;
  price: string | null; startDate: string; endDate: string | null;
  sourceUrl: string | null; tags: string[]; votedAt: string | null;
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
  const [isOwner, setIsOwner] = useState(false);
  const [denied, setDenied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [shareMsg, setShareMsg] = useState<Record<string, string>>({});
  // Follow-up state: which item is being asked "why not", and per-item notes/errors.
  const [askingWhy, setAskingWhy] = useState<string | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [visitMsg, setVisitMsg] = useState<Record<string, string>>({});
  const [editing, setEditing] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const response = await fetch('/api/wantlist');
      if (response.status === 401) { setDenied(true); return; }
      if (!response.ok) throw new Error(String(response.status));
      const data = (await response.json()) as { items: WantItem[]; friends?: Friend[]; me?: { role: string } };
      setIsOwner(data.me?.role === 'owner');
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
      const { visit } = (await response.json()) as { visit: Visit };
      setItems((prev) => prev?.map((i) => (i.id === item.id ? { ...i, visit } : i)) ?? prev);
      setAskingWhy(null);
      setEditing(null);
      setVisitMsg((prev) => ({ ...prev, [item.id]: '' }));
    } catch {
      setVisitMsg((prev) => ({ ...prev, [item.id]: '没记上，稍后再试' }));
    }
  }

  function followUp(item: WantItem) {
    return (
      <div className="mt-3 rounded bg-gray-50 p-3">
        <p className="text-sm font-bold">去了吗？</p>
        <p className="mt-2 flex flex-wrap gap-2">
          {OUTCOMES.map((o) => (
            <button key={o.value} className="rounded border bg-white px-2 py-1 text-sm"
              onClick={() => (o.value === 'missed' ? setAskingWhy(item.id) : void answer(item, o.value))}>
              {o.label}
            </button>
          ))}
        </p>
        {askingWhy === item.id ? (
          <p className="mt-2 flex flex-wrap gap-2 text-sm">
            <span className="py-1 text-gray-500">因为</span>
            {MISSED.map((m) => (
              <button key={m.value} className="rounded border bg-white px-2 py-1" onClick={() => void answer(item, 'missed', m.value)}>
                {m.label}
              </button>
            ))}
            <button className="px-2 py-1 text-gray-500 underline" onClick={() => void answer(item, 'missed')}>不说了</button>
          </p>
        ) : null}
        <input className="mt-2 w-full rounded border px-2 py-1 text-sm" maxLength={80} placeholder="想补一句的话（可不填，先写再点上面）"
          value={notes[item.id] ?? ''} onChange={(e) => setNotes((prev) => ({ ...prev, [item.id]: e.target.value }))} />
        {visitMsg[item.id] ? <p className="mt-1 text-xs text-red-600">{visitMsg[item.id]}</p> : null}
      </div>
    );
  }

  if (denied) return <main className="p-8">先去<a className="underline" href="/queue">队列页</a>输入口令。</main>;
  if (error) {
    return (
      <main className="mx-auto max-w-md p-8">
        <p>{error}</p>
        <button className="mt-4 rounded border px-4 py-2" onClick={() => void load()}>重试</button>
      </main>
    );
  }
  if (!items) return <main className="p-8">加载中…</main>;

  const upcoming = items.filter((i) => !i.ended);
  const toAsk = items.filter((i) => i.ended && !i.visit);
  const answered = items.filter((i) => i.ended && i.visit).reverse();

  return (
    <main className="mx-auto max-w-lg p-6">
      <header className="mb-4 flex items-center justify-between">
        <h1 className="text-lg font-bold">想去清单（{upcoming.length}）</h1>
        <span className="flex gap-2 text-sm">
          {isOwner ? <a className="rounded border px-2 py-1" href="/people">朋友们</a> : null}
          <a className="rounded border px-2 py-1" href="/follows">跟踪的人</a>
          <a className="rounded border px-2 py-1" href="/queue">回队列</a>
        </span>
      </header>
      {toAsk.length ? (
        <section className="mb-6">
          <h2 className="mb-2 text-sm font-bold">已经结束的（{toAsk.length}）· 点一下就行</h2>
          <ul className="space-y-3">
            {toAsk.map((item) => (
              <li key={item.id} className="rounded-lg border p-4">
                <p className="font-bold">{item.titleZh ?? item.title}</p>
                <p className="mt-1 text-sm">
                  {item.startDate}{item.endDate ? ` – ${item.endDate}` : ''}{item.place ? ` · ${item.place}` : ''}
                </p>
                {followUp(item)}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {upcoming.length === 0 ? <p className="text-sm text-gray-500">还没有想去的，去队列里滑一轮。</p> : null}
      <ul className="space-y-3">
        {upcoming.map((item) => {
          const deadline = item.endDate ?? item.startDate;
          const left = daysUntil(deadline);
          const urgent = left >= 0 && left <= SOON_DAYS;
          return (
            <li key={item.id} className={`rounded-lg border p-4 ${urgent ? 'border-red-500' : ''}`}>
              <p className="font-bold">{item.titleZh ?? item.title}</p>
              <p className="mt-1 text-sm">
                {item.startDate}{item.endDate ? ` – ${item.endDate}` : ''}
                {item.place ? ` · ${item.place}` : ''}{item.price ? ` · ${item.price}` : ''}
                {urgent ? <span className="ml-2 font-bold text-red-600">还剩 {left} 天</span> : null}
              </p>
              <p className="mt-1 text-xs text-gray-500">{item.tags.join(' · ')}</p>
              {item.alsoWant?.length ? <p className="mt-1 text-sm font-bold">{item.alsoWant.join('、')} 也想去</p> : null}
              <p className="mt-2 flex items-center gap-3 text-sm">
                {item.sourceUrl ? (
                  <a className="underline" href={item.sourceUrl} target="_blank" rel="noreferrer">主办方页面 ↗</a>
                ) : null}
                <button className="rounded border px-2 py-0.5" onClick={() => void askFriends(item)}>
                  {item.invite ? '再发一次链接' : '问朋友'}
                </button>
              </p>
              {shareMsg[item.id] ? <p className="mt-1 text-xs text-gray-500">{shareMsg[item.id]}</p> : null}
              {item.invite?.replies.length ? (
                <ul className="mt-1 text-sm">
                  {item.invite.replies.map((r, i) => (
                    <li key={i}>{r.name} {VOTE_LABEL[r.vote]}{r.reason ? `：「${r.reason}」` : ''}</li>
                  ))}
                </ul>
              ) : item.invite ? <p className="mt-1 text-xs text-gray-500">链接已发出，还没人回</p> : null}
            </li>
          );
        })}
      </ul>
      {answered.length ? (
        <section className="mt-8">
          <h2 className="mb-2 text-sm font-bold">回访过的（{answered.length}）</h2>
          <ul className="space-y-2">
            {answered.map((item) => (
              <li key={item.id} className="rounded-lg border p-3 text-sm">
                <p>{item.titleZh ?? item.title}</p>
                <p className="mt-1 text-xs text-gray-500">
                  {item.startDate} · {OUTCOME_LABEL[item.visit!.outcome]}
                  {item.visit!.missedWhy ? `（${MISSED_LABEL[item.visit!.missedWhy]}）` : ''}
                  {item.visit!.note ? ` · ${item.visit!.note}` : ''}
                  <button className="ml-2 underline" onClick={() => setEditing(editing === item.id ? null : item.id)}>改</button>
                </p>
                {item.visit!.outcome === 'loved' ? (
                  <p className="mt-1 text-xs"><a className="underline" href="/follows">以后盯着这家主办 →</a></p>
                ) : null}
                {editing === item.id ? followUp(item) : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {friends.length ? (
        <section className="mt-8">
          <h2 className="mb-2 text-sm font-bold">朋友的口味（只有你看得到）</h2>
          <ul className="space-y-2">
            {friends.map((f) => (
              <li key={f.name} className="rounded-lg border p-3 text-sm">
                <p className="font-bold">{f.name}<span className="ml-2 font-normal text-gray-500">回过 {f.count} 次</span></p>
                {f.wantTags.length ? <p className="mt-1">想去的：{tagList(f.wantTags)}</p> : null}
                {f.noTags.length ? <p className="mt-1 text-gray-500">不想去的：{tagList(f.noTags)}</p> : null}
                {f.reasons.map((r, i) => (
                  <p key={i} className="mt-1 text-xs text-gray-500">{r.title} · {VOTE_LABEL[r.vote]}：「{r.text}」</p>
                ))}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </main>
  );
}
