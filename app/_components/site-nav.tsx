'use client';

import { useEffect, useState } from 'react';
import { navFor, whoLabel } from '../../lib/site-nav.mjs';

type Me = { role: 'owner' | 'member'; name: string };

/**
 * The bar every page carries: all the places a person can go, the one they
 * are on, and whose data this device shows. Identity comes from /api/me; a
 * 401 just means nobody is signed in here, which the bar says out loud.
 */
export function SiteNav({ current, className = 'mb-4' }: { current?: string; className?: string }) {
  // undefined = still asking; null = nobody signed in.
  const [me, setMe] = useState<Me | null | undefined>(undefined);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/me')
      .then((response) => (response.ok ? response.json() : null))
      .then((data: Me | null) => { if (!cancelled) setMe(data); })
      .catch(() => { if (!cancelled) setMe(null); });
    return () => { cancelled = true; };
  }, []);

  // Clears the cookie on the server, since a Google session cookie is HttpOnly.
  async function signOut() {
    await fetch('/api/auth/logout', { method: 'POST' }).catch(() => undefined);
    window.location.assign('/');
  }

  const items = navFor({ role: me?.role ?? null, current: current ?? null });
  return (
    <nav aria-label="站内导航" className={`flex flex-wrap items-center gap-x-3 gap-y-1 border-b pb-2 text-sm ${className}`}>
      {items.map((item) => (
        <a key={item.key} href={item.href} aria-current={item.current ? 'page' : undefined}
          className={item.current ? 'font-bold underline underline-offset-4' : 'text-gray-600 hover:underline'}>
          {item.label}
        </a>
      ))}
      <span className="ml-auto flex items-center gap-2 text-xs text-gray-500">
        {me === undefined ? null : me ? (
          <>
            <span>{whoLabel(me)}</span>
            <button className="underline" onClick={() => void signOut()}>退出</button>
          </>
        ) : current === 'login' ? <span>{whoLabel(me)}</span> : (
          <a className="font-bold text-black underline" href="/login">登录</a>
        )}
      </span>
    </nav>
  );
}

/** A personal page opened on a device that holds no token. */
export function NeedToken({ current }: { current?: string }) {
  return (
    <main className="mx-auto max-w-lg p-6">
      <SiteNav current={current} />
      <h1 className="text-lg font-bold">这一页要先确认你是谁</h1>
      <p className="mt-2 text-sm">
        <a className="font-bold underline" href="/login">用 Google 账号登录 →</a>
      </p>
      <p className="mt-2 text-sm">
        收到过专属链接的朋友：重新点一次那个链接，这台设备就会记住你。
      </p>
      <p className="mt-1 text-sm">
        站长：去<a className="underline" href="/queue">探索队列</a>输入口令。
      </p>
    </main>
  );
}
