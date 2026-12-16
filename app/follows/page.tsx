'use client';

import { useCallback, useEffect, useState } from 'react';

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

  if (denied) return <main className="p-8">先去<a className="underline" href="/queue">队列页</a>输入口令。</main>;

  return (
    <main className="mx-auto max-w-lg p-6">
      <header className="mb-4 flex items-center justify-between">
        <h1 className="text-lg font-bold">跟踪的人{follows ? `（${follows.length}）` : ''}</h1>
        <span className="flex gap-2 text-sm">
          <a className="rounded border px-2 py-1" href="/wantlist">想去清单</a>
          <a className="rounded border px-2 py-1" href="/queue">回队列</a>
        </span>
      </header>
      <p className="mb-3 text-sm text-gray-500">
        写下剧团、主办、策展人或出摊社团的名字。标题里出现这个名字的活动会排进队列，不受每轮上限约束。
        名字要和主办方自己用的写法一致。
      </p>
      <div className="mb-2 flex gap-2">
        <input className="min-w-0 flex-1 rounded border px-2 py-1 text-sm" maxLength={40} placeholder="名字，例如某个剧团"
          value={name} onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') void add(); }} />
        <select className="rounded border px-1 py-1 text-sm" value={kind} onChange={(e) => setKind(e.target.value as Kind)}>
          {KINDS.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}
        </select>
        <button className="rounded border px-3 py-1 text-sm" onClick={() => void add()}>跟踪</button>
      </div>
      {message ? <p className="mb-2 text-xs text-red-600">{message}</p> : null}
      {!follows ? <p className="mt-6 text-sm">加载中…</p> : null}
      {follows && follows.length === 0 ? <p className="mt-6 text-sm text-gray-500">还没有跟踪谁。</p> : null}
      <ul className="mt-4 space-y-3">
        {(follows ?? []).map((f) => (
          <li key={f.id} className="rounded-lg border p-4">
            <p className="flex items-center justify-between">
              <span className="font-bold">{f.name}<span className="ml-2 text-xs font-normal text-gray-500">{KIND_LABEL[f.kind] ?? f.kind}</span></span>
              <button className="text-xs text-gray-500 underline" onClick={() => void call('DELETE', { name: f.name })}>不跟了</button>
            </p>
            {f.upcoming.length === 0 ? (
              <p className="mt-1 text-xs text-gray-500">现在的来源里还没有他们的下一场。</p>
            ) : (
              <ul className="mt-2 space-y-1 text-sm">
                {f.upcoming.map((c) => (
                  <li key={c.id}>
                    <span className="text-gray-500">{c.startDate}{c.endDate && c.endDate !== c.startDate ? ` – ${c.endDate}` : ''}</span>{' '}
                    {c.sourceUrl ? (
                      <a className="underline" href={c.sourceUrl} target="_blank" rel="noreferrer">{c.titleZh ?? c.title}</a>
                    ) : (c.titleZh ?? c.title)}
                    {c.inTitle ? null : <span className="ml-1 text-xs text-gray-500">（只是提到）</span>}
                  </li>
                ))}
                {f.total > f.upcoming.length ? <li className="text-xs text-gray-500">另有 {f.total - f.upcoming.length} 条</li> : null}
              </ul>
            )}
          </li>
        ))}
      </ul>
    </main>
  );
}
