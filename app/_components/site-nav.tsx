'use client';

import type { ReactNode } from 'react';
import { useEffect, useState } from 'react';
import { navFor, whoLabel } from '../../lib/site-nav.mjs';

type Me = { role: 'owner' | 'member'; name: string };

/**
 * The bar every page carries: all the places a person can go, the one they
 * are on, and whose data this device shows. Identity comes from /api/me; a
 * 401 just means nobody is signed in here, which the bar says out loud.
 *
 * `strip` is the one-row form for pages that already have their own masthead
 * (the home page); everywhere else the bar brings the brand mark with it.
 */
export function SiteNav({ current, strip = false, className = '' }: { current?: string; strip?: boolean; className?: string }) {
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
  const links = (
    <div className="tk-nav-links">
      {items.map((item) => (
        <a key={item.key} href={item.href} className="tk-pill" aria-current={item.current ? 'page' : undefined}>
          {item.label}
        </a>
      ))}
    </div>
  );
  const who = (
    <span className="tk-who">
      {me === undefined ? null : me ? (
        <>
          <span className="tk-who-name"><i aria-hidden="true">{[...whoLabel(me)][0]}</i>{whoLabel(me)}</span>
          <button onClick={() => void signOut()}>退出</button>
        </>
      ) : current === 'login' ? <span className="tk-mute">{whoLabel(me)}</span> : (
        <a className="tk-login" href="/login">登录</a>
      )}
    </span>
  );

  if (strip) {
    return <nav aria-label="站内导航" className={`tk-nav tk-nav-strip ${className}`}>{links}{who}</nav>;
  }
  return (
    <nav aria-label="站内导航" className={`tk-nav ${className}`}>
      <div className="tk-nav-top">
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- a full load keeps the home page's own data fresh */}
        <a className="brand" href="/" aria-label="东京有点意思首页"><span className="brand-mark">东</span><span>东京有点意思</span></a>
        {who}
      </div>
      {links}
    </nav>
  );
}

/**
 * The opening of an inner page: a monospace kicker, a loud title whose last
 * word gets the red-on-acid treatment, and the circle-and-triangle pair that
 * the home page's stamp started.
 */
export function PageHead({ kicker, title, accent, count, glyph = '↗︎', children }: {
  kicker: string; title: string; accent?: string; count?: number | null; glyph?: string; children?: ReactNode;
}) {
  return (
    <header className="tk-head">
      <p className="eyebrow"><span /> {kicker}</p>
      <h1>{title}{accent ? <span>{accent}</span> : null}{count === null || count === undefined ? null : <small>{count}</small>}</h1>
      {children ? <p className="tk-lede">{children}</p> : null}
      <div className="tk-shapes" aria-hidden="true">
        <div className="tk-circle">{glyph}</div>
        <svg className="tk-tri" viewBox="0 0 60 60"><polygon points="30,5 56,54 4,54" /></svg>
      </div>
    </header>
  );
}

/** A personal page opened on a device that holds no token. */
export function NeedToken({ current }: { current?: string }) {
  return (
    <main className="tk-page">
      <SiteNav current={current} />
      <PageHead kicker="WHO ARE YOU" title="先确认" accent="你是谁" glyph="?">
        这一页是你自己的，要先登录才看得到。
      </PageHead>
      <div className="tk-card p-5">
        <a className="tk-btn tk-btn-acid" href="/login">用 Google 账号登录 →</a>
        <p className="mt-4 text-sm">收到过专属链接的朋友：重新点一次那个链接，这台设备就会记住你。</p>
        <p className="mt-1 text-sm">站长：去<a className="tk-link" href="/queue">探索队列</a>输入口令。</p>
      </div>
    </main>
  );
}
