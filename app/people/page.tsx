'use client';

import { useCallback, useEffect, useState } from 'react';
import { SiteNav, NeedToken, PageHead } from '../_components/site-nav';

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
      <main className="tk-page">
        <SiteNav />
        <p className="tk-empty mt-8">这一页只有站长能看。</p>
      </main>
    );
  }

  const active = (members ?? []).filter((m) => !m.revokedAt);
  const revoked = (members ?? []).filter((m) => m.revokedAt);
  const how = (m: Member) => (m.via === 'google' ? `Google${m.email ? ` ${m.email}` : ''}` : '专属链接');

  return (
    <main className="tk-page">
      <SiteNav current="people" />
      <PageHead kicker="WHO IS IN" title="朋友" accent="们" count={members ? active.length : null} glyph="友">
        用 Google 账号登录的人会自动出现在这里。也可以给朋友生成一个专属链接，不用 Google 账号。
        每个人有自己的队列和想去清单，和你的互不影响。
        你们都选了「想去」的活动，会在各自的想去清单上看到对方的名字。
      </PageHead>
      <div className="tk-card flex flex-wrap gap-2 p-4">
        <input className="tk-input flex-1" maxLength={20} placeholder="朋友的名字"
          value={name} onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') void add(); }} />
        <button className="tk-btn tk-btn-acid" onClick={() => void add()}>生成链接</button>
      </div>
      {message ? <p className="mt-3 text-sm font-bold">{message}</p> : null}
      {created ? (
        <div className="tk-card tk-card-hot mt-6 p-5 text-sm">
          <span className="tk-stamp tk-stamp-red">只显示这一次</span>
          <p className="mt-3 text-lg font-black tracking-tight">{created.name} 的链接</p>
          <p className="tk-note mt-3 break-all text-xs">{linkOf(created.token)}</p>
          <p className="tk-mute mt-3 text-xs">离开这页就看不到了。丢了的话，停用这个人再重新生成。</p>
          <button className="tk-btn tk-btn-dark mt-4" onClick={() => void share(created)}>发给 {created.name} →</button>
        </div>
      ) : null}
      {!members ? <p className="tk-empty mt-8">加载中…</p> : null}
      {members && active.length === 0 ? <p className="tk-empty mt-8">还没有加朋友。</p> : null}
      <ul className="tk-list mt-8">
        {active.map((m) => (
          <li key={m.id} className="tk-card flex items-center justify-between gap-3 p-4 text-sm">
            <span className="flex min-w-0 items-center gap-3">
              <span className="tk-who-name shrink-0"><i aria-hidden="true">{[...m.name][0]}</i>{m.name}</span>
              <span className="tk-mute min-w-0 truncate text-xs">{m.createdAt.slice(0, 10)} 加入 · {how(m)}</span>
            </span>
            <button className="tk-mute shrink-0 text-xs underline" onClick={() => void call('DELETE', { id: m.id })}>停用</button>
          </li>
        ))}
      </ul>
      {revoked.length ? (
        <section>
          <h2 className="tk-h2">已停用（{revoked.length}）</h2>
          <p className="tk-mute mb-4 text-xs">记录都还留着。恢复后，专属链接照旧能用，Google 账号可以重新登录。</p>
          <ul className="tk-list">
            {revoked.map((m) => (
              <li key={m.id} className="tk-card tk-card-ghost flex items-center justify-between gap-3 p-4 text-sm">
                <span className="tk-mute min-w-0">
                  <b>{m.name}</b>
                  <span className="ml-2 text-xs">{(m.revokedAt ?? '').slice(0, 10)} 停用 · {how(m)}</span>
                </span>
                <button className="tk-chip shrink-0" onClick={() => void call('PATCH', { id: m.id })}>恢复</button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </main>
  );
}
