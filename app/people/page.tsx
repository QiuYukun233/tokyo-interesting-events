'use client';

import { useCallback, useEffect, useState } from 'react';
import { SiteNav, NeedToken } from '../_components/site-nav';

type Member = { id: string; name: string; createdAt: string; revokedAt: string | null; via?: string; email?: string | null };
type Created = { id: string; name: string; token: string };

const ERRORS: Record<string, string> = {
  'name required': '先写个名字',
  'name too long': '名字太长，最多 20 个字',
  'too many members': '人数到上限了，先停用几个',
};

export default function PeoplePage() {
  const [members, setMembers] = useState<Member[] | null>(null);
  const [state, setState] = useState<'ok' | 'denied' | 'forbidden'>('ok');
  const [name, setName] = useState('');
  const [created, setCreated] = useState<Created | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const call = useCallback(async (method: 'GET' | 'POST' | 'DELETE' | 'PATCH', body?: object) => {
    setMessage(null);
    try {
      const response = await fetch('/api/members', {
        method, headers: body ? { 'Content-Type': 'application/json' } : undefined,
        body: body ? JSON.stringify(body) : undefined,
      });
      if (response.status === 401) { setState('denied'); return null; }
      if (response.status === 403) { setState('forbidden'); return null; }
      const data = (await response.json()) as { members?: Member[]; created?: Created; error?: string };
      if (!response.ok) { setMessage(ERRORS[data.error ?? ''] ?? '没存上，稍后再试'); return null; }
      setMembers(data.members ?? []);
      return data;
    } catch {
      setMessage('加载失败，稍后再试');
      return null;
    }
  }, []);

  // Initial fetch on mount; a data fetch on mount is the intended use.
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void call('GET'); }, [call]);

  async function add() {
    if (!name.trim()) return;
    const data = await call('POST', { name });
    if (data?.created) { setCreated(data.created); setName(''); }
  }

  const linkOf = (token: string) => `${location.origin}/join/${token}`;

  async function share(c: Created) {
    const url = linkOf(c.token);
    const text = `${c.name}，这是你的专属链接，打开就能用：`;
    if (navigator.share) await navigator.share({ title: '东京有点意思', text, url }).catch(() => undefined);
    else {
      await navigator.clipboard.writeText(`${text}
${url}`);
      setMessage('链接已复制');
    }
  }

  if (state === 'denied') return <NeedToken current="people" />;
  if (state === 'forbidden') {
    return (
      <main className="mx-auto max-w-lg p-6">
        <SiteNav />
        <p>这一页只有站长能看。</p>
      </main>
    );
  }

  const active = (members ?? []).filter((m) => !m.revokedAt);
  const revoked = (members ?? []).filter((m) => m.revokedAt);

  return (
    <main className="mx-auto max-w-lg p-6">
      <SiteNav current="people" />
      <header className="mb-4">
        <h1 className="text-lg font-bold">朋友们{members ? `（${active.length}）` : ''}</h1>
      </header>
      <p className="mb-3 text-sm text-gray-500">
        用 Google 账号登录的人会自动出现在这里。也可以给朋友生成一个专属链接，不用 Google 账号。
        每个人有自己的队列和想去清单，和你的互不影响。
        你们都选了「想去」的活动，会在各自的想去清单上看到对方的名字。
      </p>
      <div className="mb-2 flex gap-2">
        <input className="min-w-0 flex-1 rounded border px-2 py-1 text-sm" maxLength={20} placeholder="朋友的名字"
          value={name} onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') void add(); }} />
        <button className="rounded border px-3 py-1 text-sm" onClick={() => void add()}>生成链接</button>
      </div>
      {message ? <p className="mb-2 text-xs text-gray-500">{message}</p> : null}
      {created ? (
        <div className="mb-4 rounded-lg border border-red-500 p-4 text-sm">
          <p className="font-bold">{created.name} 的链接（只显示这一次）</p>
          <p className="mt-2 break-all text-xs">{linkOf(created.token)}</p>
          <p className="mt-2 text-xs text-gray-500">离开这页就看不到了。丢了的话，停用这个人再重新生成。</p>
          <button className="mt-2 rounded border px-3 py-1" onClick={() => void share(created)}>发给 {created.name}</button>
        </div>
      ) : null}
      {!members ? <p className="mt-6 text-sm">加载中…</p> : null}
      {members && active.length === 0 ? <p className="mt-6 text-sm text-gray-500">还没有加朋友。</p> : null}
      <ul className="mt-4 space-y-2">
        {active.map((m) => (
          <li key={m.id} className="flex items-center justify-between rounded-lg border p-3 text-sm">
            <span className="min-w-0">
              {m.name}
              <span className="ml-2 text-xs text-gray-500">
                {m.createdAt.slice(0, 10)} 加入 · {m.via === 'google' ? `Google${m.email ? ` ${m.email}` : ''}` : '专属链接'}
              </span>
            </span>
            <button className="shrink-0 text-xs text-gray-500 underline" onClick={() => void call('DELETE', { id: m.id })}>停用</button>
          </li>
        ))}
      </ul>
      {revoked.length ? (
        <section className="mt-6">
          <h2 className="text-xs font-bold text-gray-500">已停用（{revoked.length}）</h2>
          <p className="mt-1 text-xs text-gray-500">记录都还留着。恢复后，专属链接照旧能用，Google 账号可以重新登录。</p>
          <ul className="mt-2 space-y-2">
            {revoked.map((m) => (
              <li key={m.id} className="flex items-center justify-between rounded-lg border border-dashed p-3 text-sm text-gray-500">
                <span className="min-w-0">
                  {m.name}
                  <span className="ml-2 text-xs">
                    {(m.revokedAt ?? '').slice(0, 10)} 停用 · {m.via === 'google' ? `Google${m.email ? ` ${m.email}` : ''}` : '专属链接'}
                  </span>
                </span>
                <button className="shrink-0 text-xs underline" onClick={() => void call('PATCH', { id: m.id })}>恢复</button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </main>
  );
}
