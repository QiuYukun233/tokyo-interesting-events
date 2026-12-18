'use client';

import { useCallback, useEffect, useState } from 'react';
import { TAG_VOCABULARY } from '../../lib/tag-vocabulary.mjs';
import { SiteNav } from '../_components/site-nav';

type Why = { code: string; name?: string; days?: number; span?: number; tags?: string[] };
type Item = {
  id: string; title: string; titleZh: string | null; place: string | null;
  time: string | null; price: string | null; startDate: string; endDate: string | null;
  sourceUrl: string | null; changeType: string | null; popularity: number | null;
  tags: string[]; pickedFor: string; score: number;
  counterNote?: { popularity: number; familySize: number };
  why?: Why[];
};
type Round = {
  roundId: string | null; tag: string | null; items: Item[];
  likedTags: string[]; subscribedTags: string[];
  votedInRound: Record<string, string>;
};

const PICKED_LABEL: Record<string, string> = {
  nowness: '为什么是现在', score: '综合高分', diversity: '换换口味',
  exploration: '探索位', subscribed: '你订阅的', counter: '反推荐',
};

// The server sends codes (lib/queue.mjs whyOf); the wording lives here.
function whyText(why: Why): string | null {
  switch (why.code) {
    case 'watchlist': return `你关注「${why.name}」`;
    case 'mention': return `简介里提到「${why.name}」`;
    case 'annual': return `年度日历上的：${why.name}`;
    case 'closing': return why.days === undefined ? '要关了' : why.days === 0 ? '今天关' : `${why.days} 天后关`;
    case 'soon': {
      const when = why.days === 0 ? '今天' : why.days === 1 ? '明天' : `${why.days} 天后`;
      if (why.span === 1) return `${when}，只有一天`;
      return (why.span ?? 99) <= 7 ? `${when}开始，只有 ${why.span} 天` : `${when}开始`;
    }
    case 'ending': return why.days === 0 ? '今天结束' : `还剩 ${why.days} 天`;
    case 'family': return '这类来源你之前想去过';
    case 'tags': return `你喜欢 ${(why.tags ?? []).join('、')}`;
    case 'unexplored': return '这类你还没表过态';
    default: return null;
  }
}

// A Google session cookie is HttpOnly, and script cannot replace one; the
// server clears it first so the passphrase typed here is the one that counts.
async function setToken(token: string) {
  await fetch('/api/auth/logout', { method: 'POST' }).catch(() => undefined);
  document.cookie = `queue_token=${encodeURIComponent(token)}; path=/; max-age=31536000; samesite=lax`;
}

export default function QueuePage() {
  const [round, setRound] = useState<Round | null>(null);
  const [index, setIndex] = useState(0);
  const [votes, setVotes] = useState<Record<string, string>>({});
  const [needToken, setNeedToken] = useState(false);
  const [tokenInput, setTokenInput] = useState('');
  const [tokenMsg, setTokenMsg] = useState<string | null>(null);
  const [tag, setTag] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [subs, setSubs] = useState<string[]>([]);
  const [showSubs, setShowSubs] = useState(false);

  const load = useCallback(async (tagFilter: string, { fromSubmit = false } = {}) => {
    setLoading(true);
    setError(null);
    setTokenMsg(null);
    try {
      const query = tagFilter ? `?tag=${encodeURIComponent(tagFilter)}` : '';
      const response = await fetch(`/api/queue${query}`);
      if (response.status === 401) {
        // Silent 401 was undiagnosable on a phone: a wrong token just re-rendered
        // the same form. Say so when a token was actually submitted. (Passed as an
        // argument, not read from state — load is a deps-[] useCallback and would
        // only ever see the mount-time value.)
        if (fromSubmit) setTokenMsg('口令不对——检查有没有多复制空格或少了字符');
        setNeedToken(true);
        setLoading(false);
        return;
      }
      if (!response.ok) throw new Error(String(response.status));
      const data: Round = await response.json();
      setRound(data);
      setSubs(data.subscribedTags ?? []);
      setIndex(0);
      // Seed from the server so the end-of-round tally covers the whole round,
      // not just the swipes since the last page reload.
      setVotes(data.votedInRound ?? {});
      setNeedToken(false);
      setLoading(false);
    } catch {
      setError('加载失败，稍后再试');
      setLoading(false);
    }
  }, []);

  // Initial fetch on mount; `load` flips a loading flag synchronously, which the
  // set-state-in-effect rule flags, but a data fetch on mount is the intended use.
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void load(''); }, [load]);

  async function vote(item: Item, choice: 'want' | 'ok' | 'no') {
    setVotes((prev) => ({ ...prev, [item.id]: choice }));
    setIndex((i) => i + 1);
    await fetch('/api/vote', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ candidateId: item.id, vote: choice, roundId: round?.roundId }),
    }).catch(() => console.error('vote failed'));
  }

  function toggleSub(t: string) {
    const next = subs.includes(t) ? subs.filter((s) => s !== t) : [...subs, t];
    setSubs(next); // optimistic — the server echo is not re-read
    void fetch('/api/subscriptions', {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tags: next }),
    }).catch(() => console.error('subscription save failed'));
  }

  if (needToken) {
    return (
      <main className="mx-auto max-w-md p-8">
        <SiteNav current="queue" />
        <h1 className="text-xl font-bold">先登录</h1>
        <p className="mt-2 text-sm">
          <a className="font-bold underline" href="/login">用 Google 账号登录 →</a>
        </p>
        <p className="mt-2 text-sm text-gray-500">
          收到过专属链接的朋友：重新点一次那个链接，这台设备就会记住你。
        </p>
        <p className="mt-6 text-sm text-gray-500">站长用口令：</p>
        {/* A real <form> so the mobile keyboard's go/enter key submits. */}
        <form onSubmit={(e) => { e.preventDefault(); void setToken(tokenInput.trim()).then(() => load(tag, { fromSubmit: true })); }}>
          <input className="mt-1 w-full rounded border p-2" type="password" value={tokenInput}
            onChange={(e) => setTokenInput(e.target.value)} placeholder="QUEUE_TOKEN" />
          {tokenMsg ? <p className="mt-2 text-sm text-red-600">{tokenMsg}</p> : null}
          {/* text-white! (important): globals.css's unlayered `button { color:inherit }`
              beats layered Tailwind utilities, turning this black-on-black. */}
          <button type="submit" className="mt-2 rounded bg-black px-4 py-2 text-white!">进入</button>
        </form>
      </main>
    );
  }
  if (error) {
    return (
      <main className="mx-auto max-w-md p-8">
        <SiteNav current="queue" />
        <p>{error}</p>
        <button className="mt-4 rounded border px-4 py-2" onClick={() => void load(tag)}>重试</button>
      </main>
    );
  }
  if (loading || !round) return <main className="mx-auto max-w-lg p-6"><SiteNav current="queue" /><p>加载中…</p></main>;

  const item = round.items[index];
  const done = !item;
  // Nothing to show and nothing voted: the pool (or this tag) is exhausted.
  // Offering "next round" here would just fetch the same emptiness forever.
  const empty = round.items.length === 0 && Object.keys(votes).length === 0;

  return (
    <main className="mx-auto max-w-lg p-6">
      <SiteNav current="queue" />
      <header className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-lg font-bold">探索队列{round.tag ? `｜${round.tag}` : ''}</h1>
        <div className="flex gap-2">
          <input className="w-24 rounded border p-1 text-sm" value={tag} placeholder="按 tag 开轮"
            onChange={(e) => setTag(e.target.value)} />
          <button className="rounded border px-2 text-sm" onClick={() => void load(tag)}>开专题轮</button>
          <button className={`rounded border px-2 text-sm ${subs.length ? 'border-black font-bold' : ''}`}
            onClick={() => setShowSubs((v) => !v)}>订阅{subs.length ? `(${subs.length})` : ''}</button>
        </div>
      </header>

      {showSubs ? (
        <section className="mb-4 rounded-lg border p-4">
          <p className="text-sm font-bold">订阅的 tag 会占每轮的大头，其余名额留给探索。改动从下一轮生效。</p>
          <p className="mt-3 flex flex-wrap gap-1.5">
            {TAG_VOCABULARY.map((t) => (
              <button key={t} onClick={() => toggleSub(t)}
                className={`rounded-full border px-2.5 py-1 text-sm ${subs.includes(t) ? 'bg-black text-white!' : 'text-gray-600'}`}>
                {t}
              </button>
            ))}
          </p>
        </section>
      ) : null}

      {empty ? (
        <section className="rounded-lg border p-6">
          <h2 className="text-xl font-bold">{round.tag ? `「${round.tag}」暂时没有新东西` : '池子暂时空了'}</h2>
          <p className="mt-2 text-sm text-gray-500">
            {round.tag ? '没投过票的候选里没有带这个 tag 的。换个 tag，或清空 tag 回到综合轮。' : '所有候选都投过票了，等下次抓取。'}
          </p>
          {round.tag ? (
            <button className="mt-4 rounded border px-4 py-2" onClick={() => { setTag(''); void load(''); }}>回到综合轮</button>
          ) : null}
        </section>
      ) : done ? (
        <section className="rounded-lg border p-6">
          <h2 className="text-xl font-bold">本轮滑完了</h2>
          <p className="mt-2 text-sm">
            想去 {Object.values(votes).filter((v) => v === 'want').length} ·
            可以 {Object.values(votes).filter((v) => v === 'ok').length} ·
            不想去 {Object.values(votes).filter((v) => v === 'no').length}
          </p>
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <button className="rounded bg-black px-4 py-2 text-white!" onClick={() => void load(tag)}>
              开下一轮
            </button>
            <a className="text-sm underline" href="/wantlist">看想去清单 →</a>
          </div>
        </section>
      ) : (
        <section className="rounded-lg border p-6">
          <p className="text-xs text-gray-500">
            {index + 1} / {round.items.length} · {PICKED_LABEL[item.pickedFor] ?? item.pickedFor}
            {(item.popularity ?? 0) >= 10 ? ' · 口碑热' : ''}
          </p>
          {item.pickedFor === 'counter' && item.counterNote ? (
            <p className="mt-2 rounded bg-gray-100 p-2 text-sm">
              这类你多半不想去。但是——有 {item.counterNote.popularity} 个人想看或看过，
              是同类 {item.counterNote.familySize} 条里最多的。这一条投「不想去」不会影响以后的推荐。
            </p>
          ) : null}
          {(item.why ?? []).map(whyText).filter(Boolean).length ? (
            <p className="mt-1 text-sm">{(item.why ?? []).map(whyText).filter(Boolean).join(' · ')}</p>
          ) : null}
          <h2 className="mt-2 text-xl font-bold">{item.titleZh ?? item.title}</h2>
          {item.titleZh ? <p className="text-sm text-gray-500">{item.title}</p> : null}
          <p className="mt-2 text-sm">
            {item.startDate}{item.endDate ? ` – ${item.endDate}` : ''}
            {item.place ? ` · ${item.place}` : ''}{item.price ? ` · ${item.price}` : ''}
          </p>
          <p className="mt-2 flex flex-wrap gap-1">
            {item.tags.map((t) => (
              <span key={t} className={`rounded-full border px-2 py-0.5 text-xs ${round.likedTags.includes(t) ? 'border-black font-bold' : 'text-gray-500'}`}>
                {t}{round.likedTags.includes(t) ? ' ♥' : ''}
              </span>
            ))}
          </p>
          {item.sourceUrl ? (
            <a className="mt-2 inline-block text-sm underline" href={item.sourceUrl} target="_blank" rel="noreferrer">
              去主办方页面看看 ↗
            </a>
          ) : null}
          <div className="mt-6 grid grid-cols-3 gap-2">
            <button className="rounded border py-3" onClick={() => void vote(item, 'no')}>不想去</button>
            <button className="rounded border py-3" onClick={() => void vote(item, 'ok')}>可以</button>
            <button className="rounded bg-black py-3 text-white!" onClick={() => void vote(item, 'want')}>想去！</button>
          </div>
        </section>
      )}
    </main>
  );
}
