'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { PageHead } from '../../_components/site-nav';

// A friend's way in: the link carries their token. Opening it stores the
// token in the same cookie the owner's passphrase uses, then checks it.
export default function JoinPage() {
  const { token } = useParams<{ token: string }>();
  const [state, setState] = useState<'checking' | 'ok' | 'bad' | 'error'>('checking');
  const [name, setName] = useState('');

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        // Checked with a header first, so a bad link never replaces a working cookie.
        const response = await fetch('/api/me', { headers: { Authorization: `Bearer ${token}` } });
        if (cancelled) return;
        if (response.status === 401) { setState('bad'); return; }
        if (!response.ok) throw new Error(String(response.status));
        const me = (await response.json()) as { name: string };
        // Script cannot replace an HttpOnly Google session cookie; clear it on the server first.
        await fetch('/api/auth/logout', { method: 'POST' }).catch(() => undefined);
        if (cancelled) return;
        document.cookie = `queue_token=${encodeURIComponent(token)}; path=/; max-age=31536000; samesite=lax`;
        setName(me.name);
        setState('ok');
      } catch {
        if (!cancelled) setState('error');
      }
    })();
    return () => { cancelled = true; };
  }, [token]);

  if (state === 'checking') return <main className="tk-page"><p className="tk-empty mt-10">正在确认链接…</p></main>;
  if (state === 'bad') {
    return (
      <main className="tk-page">
        <div className="tk-empty mt-10">
          <p>这个链接已经失效了，请找发给你链接的人再要一个。</p>
          <Link className="tk-btn mt-4" href="/">去首页看看公开的活动</Link>
        </div>
      </main>
    );
  }
  if (state === 'error') return <main className="tk-page"><p className="tk-empty mt-10">没连上，稍后再打开这个链接试试。</p></main>;
  return (
    <main className="tk-page">
      <PageHead kicker="WELCOME" title={`${name}，`} accent="欢迎" glyph="✦">
        这是一个东京活动的探索队列：每轮十几张卡片，逐张选「想去 / 可以 / 不想去」。选得越多，推给你的越准。
      </PageHead>
      <div className="tk-card p-5">
        <p className="text-sm">
          这台设备已经记住你了，以后直接打开网站就行。换设备时再点一次这个链接。链接等于你的钥匙，不要转发给别人。
        </p>
        <p className="tk-mute mt-2 text-sm">
          你选了「想去」的活动，同样想去的朋友会看到你的名字；其他选择和你写的话别人看不到。
        </p>
        <div className="mt-5 flex flex-wrap items-center gap-4">
          <a className="tk-btn tk-btn-dark" href="/queue">开始第一轮 →</a>
          <Link className="tk-link text-sm" href="/">先看看首页</Link>
        </div>
      </div>
    </main>
  );
}
