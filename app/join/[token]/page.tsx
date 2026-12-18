'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';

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

  if (state === 'checking') return <main className="p-8">正在确认链接…</main>;
  if (state === 'bad') {
    return (
      <main className="mx-auto max-w-md p-8">
        <p>这个链接已经失效了，请找发给你链接的人再要一个。</p>
        <Link className="mt-3 inline-block text-sm underline" href="/">去首页看看公开的活动</Link>
      </main>
    );
  }
  if (state === 'error') return <main className="mx-auto max-w-md p-8">没连上，稍后再打开这个链接试试。</main>;
  return (
    <main className="mx-auto max-w-md p-8">
      <h1 className="text-lg font-bold">{name}，欢迎</h1>
      <p className="mt-3 text-sm">
        这是一个东京活动的探索队列：每轮十几张卡片，逐张选「想去 / 可以 / 不想去」。选得越多，推给你的越准。
      </p>
      <p className="mt-2 text-sm text-gray-500">
        这台设备已经记住你了，以后直接打开网站就行。换设备时再点一次这个链接。链接等于你的钥匙，不要转发给别人。
      </p>
      <p className="mt-2 text-sm text-gray-500">
        你选了「想去」的活动，同样想去的朋友会看到你的名字；其他选择和你写的话别人看不到。
      </p>
      <div className="mt-5 flex flex-wrap items-center gap-3">
        <a className="inline-block rounded border px-4 py-2 font-bold" href="/queue">开始第一轮 →</a>
        <Link className="text-sm underline" href="/">先看看首页</Link>
      </div>
    </main>
  );
}
