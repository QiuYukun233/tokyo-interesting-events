'use client';

import { useCallback, useEffect, useState } from 'react';
import { SiteNav, NeedToken, PageHead } from '../_components/site-nav';

type Kind = 'troupe' | 'organizer' | 'curator' | 'circle' | 'creator';
type Upcoming = {
  id: string; title: string; titleZh: string | null; startDate: string; endDate: string | null;
  place: string | null; sourceUrl: string | null; inTitle: boolean;
};
type Follow = { id: string; name: string; kind: Kind; total: number; upcoming: Upcoming[] };

const KINDS: { value: Kind; label: string }[] = [
  { value: 'organizer', label: '主办' },
  { value: 'troupe', label: '剧团' },
  { value: 'curator', label: '策展人' },
  { value: 'circle', label: '出摊的社团' },
  { value: 'creator', label: '作者' },
];
const KIND_LABEL = Object.fromEntries(KINDS.map((k) => [k.value, k.label])) as Record<Kind, string>;

const ERRORS: Record<string, string> = {
  'name too short': '名字太短，至少两个字',
  'name too long': '名字太长，最多 40 个字',
  'name too generic': '这个词太泛，会命中一大片，换个具体的名字',
};

export default function FollowsPage() {
  const [follows, setFollows] = useState<Follow[] | null>(null);
  const [denied, setDenied] = useState(false);
  const [name, setName] = useState('');
  const [kind, setKind] = useState<Kind>('organizer');
  const [message, setMessage] = useState<string | null>(null);

  const call = useCallback(async (method: 'GET' | 'POST' | 'DELETE', body?: object) => {
    setMessage(null);
    try {
      const response = await fetch('/api/follows', {
        method, headers: body ? { 'Content-Type': 'application/json' } : undefined,
        body: body ? JSON.stringify(body) : undefined,
      });
      if (response.status === 401) { setDenied(true); return false; }
      const data = (await response.json()) as { follows?: Follow[]; error?: string };
      if (!response.ok) { setMessage(ERRORS[data.error ?? ''] ?? '没存上，稍后再试'); return false; }
      setFollows(data.follows ?? []);
      return true;
    } catch {
      setMessage('加载失败，稍后再试');
      return false;
    }
  }, []);

  // Initial fetch on mount; a data fetch on mount is the intended use.
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void call('GET'); }, [call]);

  async function add() {
    if (!name.trim()) return;
    if (await call('POST', { name, kind })) setName('');
  }

  if (denied) return <NeedToken current="follows" />;

  return (
    <main className="tk-page">
      <SiteNav current="follows" />
      <PageHead kicker="PEOPLE TO FOLLOW" title="跟踪" accent="的人" count={follows ? follows.length : null} glyph="◎">
        写下剧团、主办、策展人或出摊社团的名字。标题里出现这个名字的活动会排进队列，不受每轮上限约束。
        名字要和主办方自己用的写法一致。
      </PageHead>
      <div className="tk-card flex flex-wrap gap-2 p-4">
        <input className="tk-input flex-1" maxLength={40} placeholder="名字，例如某个剧团"
          value={name} onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') void add(); }} />
        <select className="tk-input" value={kind} onChange={(e) => setKind(e.target.value as Kind)}>
          {KINDS.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}
        </select>
        <button className="tk-btn tk-btn-acid" onClick={() => void add()}>跟踪</button>
      </div>
      {message ? <p className="mt-3 text-sm font-bold text-red-600">{message}</p> : null}
      {!follows ? <p className="tk-empty mt-8">加载中…</p> : null}
      {follows && follows.length === 0 ? <p className="tk-empty mt-8">还没有跟踪谁。</p> : null}
      <ul className="tk-list mt-8">
        {(follows ?? []).map((f) => (
          <li key={f.id} className={`tk-card p-4 ${f.upcoming.length ? '' : 'tk-card-ghost'}`}>
            <p className="flex items-center justify-between gap-3">
              <span className="text-lg font-black tracking-tight">{f.name}<span className="tk-tag ml-2 align-middle">{KIND_LABEL[f.kind] ?? f.kind}</span></span>
              <button className="tk-mute shrink-0 text-xs underline" onClick={() => void call('DELETE', { name: f.name })}>不跟了</button>
            </p>
            {f.upcoming.length === 0 ? (
              <p className="tk-mute mt-2 text-xs">现在的来源里还没有他们的下一场。</p>
            ) : (
              <ul className="mt-3 space-y-2 text-sm">
                {f.upcoming.map((c) => (
                  <li key={c.id} className="flex gap-3">
                    <span className="tk-stamp shrink-0 self-start tabular-nums">{c.startDate.slice(5).replace('-', '.')}{c.endDate && c.endDate !== c.startDate ? `–${c.endDate.slice(5).replace('-', '.')}` : ''}</span>
                    <span>
                      {c.sourceUrl ? (
                        <a className="tk-link" href={c.sourceUrl} target="_blank" rel="noreferrer">{c.titleZh ?? c.title}</a>
                      ) : (c.titleZh ?? c.title)}
                      {c.inTitle ? null : <span className="tk-mute ml-1 text-xs">（只是提到）</span>}
                    </span>
                  </li>
                ))}
                {f.total > f.upcoming.length ? <li className="tk-mute text-xs">另有 {f.total - f.upcoming.length} 条</li> : null}
              </ul>
            )}
          </li>
        ))}
      </ul>
    </main>
  );
}
