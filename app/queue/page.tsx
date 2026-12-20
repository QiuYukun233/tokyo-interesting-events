'use client';

import { useCallback, useEffect, useState } from 'react';
import { TAG_VOCABULARY } from '../../lib/tag-vocabulary.mjs';
import { SiteNav, PageHead } from '../_components/site-nav';
import { artFor, dateBlock } from '../../lib/card-art.mjs';
import { blurbOf } from '../../lib/blurb.mjs';

type Why = { code: string; name?: string; days?: number; span?: number; tags?: string[]; hobbyId?: string; level?: number; label?: string; hint?: string };
type Item = {
  id: string; title: string; titleZh: string | null; place: string | null;
  time: string | null; price: string | null; startDate: string; endDate: string | null;
  sourceUrl: string | null; changeType: string | null; popularity: number | null;
  summary?: string | null; description?: string | null;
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
    // Hobby roads get a line of their own on the card (see hobbyLine).
    case 'next_step': case 'try_once': return null;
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
      <main className="tk-page">
        <SiteNav current="queue" />
        <PageHead kicker="DISCOVERY QUEUE" title="先" accent="登录" glyph="?">
          登录以后，每轮十几张卡片，逐张判断想不想去。
        </PageHead>
        <div className="tk-card p-5">
          <a className="tk-btn tk-btn-acid" href="/login">用 Google 账号登录 →</a>
          <p className="mt-4 text-sm">
            收到过专属链接的朋友：重新点一次那个链接，这台设备就会记住你。
          </p>
        </div>
        <h2 className="tk-h2">站长用口令</h2>
        {/* A real <form> so the mobile keyboard's go/enter key submits. */}
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void setToken(tokenInput.trim()).then(() => load(tag, { fromSubmit: true })); }}>
          <input className="tk-input flex-1" type="password" value={tokenInput}
            onChange={(e) => setTokenInput(e.target.value)} placeholder="QUEUE_TOKEN" />
          <button type="submit" className="tk-btn tk-btn-dark">进入</button>
        </form>
        {tokenMsg ? <p className="mt-3 text-sm font-bold text-red-600">{tokenMsg}</p> : null}
      </main>
    );
  }
  if (error) {
    return (
      <main className="tk-page">
        <SiteNav current="queue" />
        <div className="tk-empty mt-8">
          <p>{error}</p>
          <button className="tk-btn mt-4" onClick={() => void load(tag)}>重试</button>
        </div>
      </main>
    );
  }
  if (loading || !round) return <main className="tk-page"><SiteNav current="queue" /><p className="tk-empty mt-8">加载中…</p></main>;

  const item = round.items[index];
  const done = !item;
  // Nothing to show and nothing voted: the pool (or this tag) is exhausted.
  // Offering "next round" here would just fetch the same emptiness forever.
  const empty = round.items.length === 0 && Object.keys(votes).length === 0;
  const tally = (choice: string) => Object.values(votes).filter((v) => v === choice).length;
  const art = item ? artFor(item) : null;
  const when = item ? dateBlock(item.startDate) : null;
  const whys = item ? (item.why ?? []).map(whyText).filter(Boolean) : [];
  const road = item?.why?.find((w) => w.code === 'next_step' || w.code === 'try_once');
  const blurb = item ? blurbOf(item) : null;

  return (
    <main className="tk-page">
      <SiteNav current="queue" />
      <PageHead kicker={round.tag ? `DISCOVERY QUEUE · ${round.tag}` : 'DISCOVERY QUEUE'} title="探索" accent="队列" glyph="↗︎" />

      <div className="tk-toolbar">
        <input className="tk-input w-32" value={tag} placeholder="按 tag 开轮"
          onChange={(e) => setTag(e.target.value)} />
        <button className="tk-chip" onClick={() => void load(tag)}>开专题轮</button>
        <button className={`tk-chip ${subs.length ? 'tk-chip-on' : ''}`}
          onClick={() => setShowSubs((v) => !v)}>订阅{subs.length ? `（${subs.length}）` : ''}</button>
      </div>

      {showSubs ? (
        <section className="tk-card mb-6 p-5">
          <p className="text-sm font-bold">订阅的 tag 会占每轮的大头，其余名额留给探索。改动从下一轮生效。</p>
          <p className="mt-3 flex flex-wrap gap-1.5">
            {TAG_VOCABULARY.map((t) => (
              <button key={t} onClick={() => toggleSub(t)}
                className={`tk-chip ${subs.includes(t) ? 'tk-chip-on' : ''}`}>
                {t}
              </button>
            ))}
          </p>
        </section>
      ) : null}

      {empty ? (
        <section className="tk-empty">
          <h2 className="tk-title">{round.tag ? `「${round.tag}」暂时没有新东西` : '池子暂时空了'}</h2>
          <p className="tk-mute mt-2 text-sm">
            {round.tag ? '没投过票的候选里没有带这个 tag 的。换个 tag，或清空 tag 回到综合轮。' : '所有候选都投过票了，等下次抓取。'}
          </p>
          {round.tag ? (
            <button className="tk-btn mt-4" onClick={() => { setTag(''); void load(''); }}>回到综合轮</button>
          ) : null}
        </section>
      ) : done ? (
        <section className="tk-card tk-done">
          <b aria-hidden="true">✓</b>
          <h2 className="tk-title">本轮滑完了</h2>
          <p className="tk-tally">
            <span className="tk-stamp">想去 {tally('want')}</span>
            <span className="tk-tag">可以 {tally('ok')}</span>
            <span className="tk-tag">不想去 {tally('no')}</span>
          </p>
          <div className="flex flex-wrap items-center justify-center gap-4">
            <button className="tk-btn tk-btn-dark" onClick={() => void load(tag)}>开下一轮 →</button>
            <a className="tk-link text-sm" href="/wantlist">看想去清单</a>
          </div>
        </section>
      ) : (
        <>
          <div className="tk-progress" role="img" aria-label={`第 ${index + 1} 张，共 ${round.items.length} 张`}>
            {round.items.map((entry, i) => <i key={entry.id} className={i < index ? 'done' : i === index ? 'now' : ''} />)}
          </div>
          <article className="event-card tk-queue-card">
            <div className="event-art" style={{ background: art!.color }}>
              {when ? <div className="date-block"><b>{when.date}</b><span>{when.dow}</span></div> : null}
              <span className="art-word">{index + 1}<br />/ {round.items.length}</span>
              <span className="art-icon" aria-hidden="true">{art!.symbol}</span>
            </div>
            <div className="event-body">
              <span className="vibe">{PICKED_LABEL[item.pickedFor] ?? item.pickedFor}</span>
              {(item.popularity ?? 0) >= 10 ? <span className="tk-stamp tk-stamp-red ml-2">口碑热</span> : null}
              {item.pickedFor === 'counter' && item.counterNote ? (
                <p className="tk-note tk-note-hot mt-3 text-sm">
                  这类你多半不想去。但是——有 {item.counterNote.popularity} 个人想看或看过，
                  是同类 {item.counterNote.familySize} 条里最多的。这一条投「不想去」不会影响以后的推荐。
                </p>
              ) : null}
              {road ? (
                <p className="tk-note tk-note-hot mb-3 text-sm">
                  {road.code === 'next_step'
                    ? <>你在走「{road.name}」这条路 · 第 {road.level} 步：{road.label}。</>
                    : <>试一次「{road.name}」：{road.label}。{road.hint ?? '不需要懂，去看一眼'}。</>}
                  {' '}<a className="tk-link" href={`/hobbies/${road.hobbyId}`}>看这条路 →</a>
                </p>
              ) : null}
              {whys.length ? <p className="tk-why">{whys.join(' · ')}</p> : null}
              <h3 lang="ja">{item.titleZh ?? item.title}</h3>
              {item.titleZh && item.titleZh !== item.title ? <p className="event-zh" lang="ja">{item.title}</p> : <p className="event-zh" />}
              {blurb ? <p className="event-blurb">{blurb}</p> : null}
              <dl>
                <div><dt>时间</dt><dd>{item.startDate}{item.endDate ? ` – ${item.endDate}` : ''}</dd></div>
                {item.place ? <div><dt>地点</dt><dd>{item.place}</dd></div> : null}
                {item.price ? <div><dt>费用</dt><dd>{item.price}</dd></div> : null}
              </dl>
              {item.tags.length ? (
                <p className="mt-3 flex flex-wrap gap-1.5">
                  {item.tags.map((t) => (
                    <span key={t} className={`tk-tag ${round.likedTags.includes(t) ? 'tk-tag-on' : ''}`}>
                      {t}{round.likedTags.includes(t) ? ' ♥︎' : ''}
                    </span>
                  ))}
                </p>
              ) : null}
              {item.sourceUrl ? (
                <a className="source-link" href={item.sourceUrl} target="_blank" rel="noreferrer">去主办方页面看看 ↗︎</a>
              ) : null}
              <div className="tk-votes">
                <button className="tk-vote" onClick={() => void vote(item, 'no')}>不想去</button>
                <button className="tk-vote tk-vote-ok" onClick={() => void vote(item, 'ok')}>可以</button>
                <button className="tk-vote tk-vote-want" onClick={() => void vote(item, 'want')}>想去！</button>
              </div>
            </div>
          </article>
        </>
      )}
    </main>
  );
}
