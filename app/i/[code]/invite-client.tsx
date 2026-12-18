'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { PageHead } from '../../_components/site-nav';
import { artFor, dateBlock } from '../../../lib/card-art.mjs';

type Vote = 'want' | 'ok' | 'no';
type Match = 'both_want' | 'can_go' | 'both_ok' | 'no_match' | null;
type View = {
  item: {
    title: string; titleZh: string | null; place: string | null; time: string | null; price: string | null;
    startDate: string; endDate: string | null; sourceUrl: string | null; tags: string[]; blurb?: string | null;
  };
  replyCount: number;
  me: { name: string; vote: Vote; reason?: string | null } | null;
  revealed: boolean;
  inviterVote?: Vote | null;
  match?: Match;
  replies?: { name: string; vote: Vote; isMe: boolean; match: Match }[];
};

const VOTE_LABEL: Record<Vote, string> = { want: '想去', ok: '可以', no: '不想去' };
const MATCH_HEADLINE: Record<string, string> = {
  both_want: '你们都想去！', can_go: '可以一起去', both_ok: '都觉得可以', no_match: '这次不成',
};

// localStorage can throw (private mode, blocked storage); the page must still work.
function stored(key: string): string | null {
  try { return localStorage.getItem(key); } catch { return null; }
}
function store(key: string, value: string) {
  try { localStorage.setItem(key, value); } catch { /* per-visit identity is fine */ }
}
function responderId(): string {
  const existing = stored('invite_responder');
  if (existing) return existing;
  const id = crypto.randomUUID();
  store('invite_responder', id);
  return id;
}

export default function InviteClient({ code }: { code: string }) {
  const [view, setView] = useState<View | null>(null);
  const [missing, setMissing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [reason, setReason] = useState('');
  const [saved, setSaved] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      const response = await fetch(`/api/invites/${encodeURIComponent(code)}?responder=${responderId()}`);
      if (response.status === 404) { setMissing(true); return; }
      if (!response.ok) throw new Error(String(response.status));
      const data: View = await response.json();
      setView(data);
      setReason(data.me?.reason ?? '');
    } catch {
      setError('加载失败，稍后再试');
    }
  }, [code]);

  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { setName(stored('invite_name') ?? ''); void load(); }, [load]);

  async function vote(choice: Vote) {
    const trimmed = (view?.me?.name ?? name).trim();
    if (!trimmed) { setError('先填个昵称，让朋友知道是你'); return; }
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      const response = await fetch(`/api/invites/${encodeURIComponent(code)}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ responderId: responderId(), name: trimmed, vote: choice, reason: reason.trim() }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? String(response.status));
      store('invite_name', trimmed);
      setView(data);
      setSaved(true);
    } catch (e) {
      setError(e instanceof Error && e.message === 'this invite is full' ? '这个链接回复的人已经满了' : '没投上，再试一次');
    } finally {
      setBusy(false);
    }
  }

  if (missing) return <main className="tk-page"><p className="tk-empty mt-10">这个链接不存在或已失效。</p></main>;
  if (!view) {
    return (
      <main className="tk-page">
        <div className="tk-empty mt-10">
          {error ? <><p>{error}</p><button className="tk-btn mt-4" onClick={() => void load()}>重试</button></> : '加载中…'}
        </div>
      </main>
    );
  }

  const { item } = view;
  const art = artFor(item);
  const when = dateBlock(item.startDate);
  // Optional, and for the inviter's eyes only — say so, since the votes
  // themselves ARE shown to everyone holding the link.
  const reasonBox = (
    <div className="mt-3">
      <input className="tk-input w-full" value={reason} maxLength={80}
        onChange={(e) => { setReason(e.target.value); setSaved(false); }}
        placeholder="一句话：为什么想去 / 不想去（可不填）" />
      <p className="tk-mute mt-1 text-xs">这句话只有邀请你的人看得到，其他朋友看不到。</p>
    </div>
  );
  const buttons = (
    <div className="tk-votes">
      {(['no', 'ok', 'want'] as Vote[]).map((v) => (
        <button key={v} disabled={busy} onClick={() => void vote(v)}
          className={`tk-vote ${v === 'want' ? 'tk-vote-want' : v === 'ok' ? 'tk-vote-ok' : ''} ${view.me?.vote === v ? 'tk-vote-picked' : ''}`}>
          {v === 'want' ? '想去！' : VOTE_LABEL[v]}
        </button>
      ))}
    </div>
  );

  return (
    <main className="tk-page">
      <PageHead kicker="A FRIEND IS ASKING" title="一起" accent="去吗" glyph="?">朋友想去这个，你呢？</PageHead>
      <article className="event-card tk-queue-card">
        <div className="event-art" style={{ background: art.color }}>
          {when ? <div className="date-block"><b>{when.date}</b><span>{when.dow}</span></div> : null}
          <span className="art-word">TOKYO<br />ODDITY</span>
          <span className="art-icon" aria-hidden="true">{art.symbol}</span>
        </div>
        <div className="event-body">
          <h1 className="tk-title" lang="ja">{item.titleZh ?? item.title}</h1>
          {item.titleZh && item.titleZh !== item.title ? <p className="event-zh" lang="ja">{item.title}</p> : <p className="event-zh" />}
          {item.blurb ? <p className="event-blurb">{item.blurb}</p> : null}
          <dl>
            <div><dt>时间</dt><dd>{item.startDate}{item.endDate ? ` – ${item.endDate}` : ''}</dd></div>
            {item.place ? <div><dt>地点</dt><dd>{item.place}</dd></div> : null}
            {item.price ? <div><dt>费用</dt><dd>{item.price}</dd></div> : null}
          </dl>
          {item.tags.length ? (
            <p className="mt-3 flex flex-wrap gap-1.5">{item.tags.map((t) => <span key={t} className="tk-tag">{t}</span>)}</p>
          ) : null}
          {item.sourceUrl ? (
            <a className="source-link" href={item.sourceUrl} target="_blank" rel="noreferrer">主办方页面 ↗︎</a>
          ) : null}
        </div>
      </article>

      {view.revealed ? (
        <section className="tk-card mt-6 p-5">
          <span className="tk-stamp">揭晓</span>
          <h2 className="tk-title mt-3">
            {view.match ? MATCH_HEADLINE[view.match] : '发起人还没表态'}
          </h2>
          <ul className="mt-3 space-y-1 text-sm">
            <li>发起人：{view.inviterVote ? VOTE_LABEL[view.inviterVote] : '—'}</li>
            {view.replies?.map((r, i) => (
              <li key={i} className={r.isMe ? 'font-bold' : ''}>{r.name}{r.isMe ? '（你）' : ''}：{VOTE_LABEL[r.vote]}</li>
            ))}
          </ul>
          <p className="tk-mute mt-4 text-xs">改主意了，或想补一句理由？改完再点一下你的选择。</p>
          {reasonBox}
          {buttons}
          {saved ? <p className="mt-3 text-xs font-bold">记下了。</p> : null}
        </section>
      ) : (
        <section className="tk-card mt-6 p-5">
          <input className="tk-input w-full" value={name} maxLength={20}
            onChange={(e) => setName(e.target.value)} placeholder="你的昵称" />
          {reasonBox}
          {buttons}
          <p className="tk-mute mt-4 text-xs">
            {view.replyCount ? `已有 ${view.replyCount} 人回复。` : ''}投完才能看到大家的选择。
          </p>
        </section>
      )}
      {error ? <p className="mt-3 text-sm font-bold text-red-600">{error}</p> : null}
      <p className="mt-10 text-center text-xs"><Link className="tk-link" href="/">东京有点意思 · 看看还有什么 →</Link></p>
    </main>
  );
}
