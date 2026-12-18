'use client';

import { useEffect, useRef, useState } from 'react';
import { SiteNav, PageHead } from '../_components/site-nav';

type GoogleId = {
  initialize(options: { client_id: string; callback: (response: { credential?: string }) => void }): void;
  renderButton(element: HTMLElement, options: Record<string, string | number>): void;
};
declare global {
  interface Window { google?: { accounts: { id: GoogleId } } }
}

const ERRORS: Record<string, string> = {
  'too many members': '试用名额满了，请联系站长。',
  'member revoked': '这个账号已被停用，请联系站长。',
  'google email not verified': '这个 Google 账号的邮箱还没验证。',
  'google sign-in not configured': '站点还没开通 Google 登录。',
  'google unreachable': '没连上 Google，稍后再试。',
};

export default function LoginClient({ clientId }: { clientId: string | null }) {
  const button = useRef<HTMLDivElement>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [welcome, setWelcome] = useState<{ name: string; created: boolean } | null>(null);

  useEffect(() => {
    if (!clientId) return;
    async function signIn(response: { credential?: string }) {
      setMessage('正在登录…');
      try {
        const result = await fetch('/api/auth/google', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ credential: response.credential }),
        });
        const data = (await result.json()) as { name?: string; created?: boolean; error?: string };
        if (!result.ok) { setMessage(ERRORS[data.error ?? ''] ?? '登录没成功，再试一次。'); return; }
        setMessage(null);
        if (data.created) setWelcome({ name: data.name ?? '', created: true });
        else window.location.assign('/queue');
      } catch {
        setMessage('没连上，稍后再试。');
      }
    }
    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.onload = () => {
      if (!window.google || !button.current) return;
      window.google.accounts.id.initialize({ client_id: clientId, callback: (r) => void signIn(r) });
      window.google.accounts.id.renderButton(button.current, { theme: 'outline', size: 'large', text: 'signin_with', locale: 'zh_CN' });
    };
    script.onerror = () => setMessage('Google 的登录按钮没加载出来。请用 Safari 或 Chrome 打开这个页面，不要在 LINE、微信里直接打开。');
    document.head.appendChild(script);
    return () => { script.remove(); };
  }, [clientId]);

  if (welcome) {
    return (
      <main className="tk-page">
        <SiteNav />
        <PageHead kicker="WELCOME" title={`${welcome.name}，`} accent="欢迎" glyph="✦">
          这是一个东京活动的探索队列：每轮十几张卡片，逐张选「想去 / 可以 / 不想去」。选得越多，推给你的越准。
        </PageHead>
        <div className="tk-card p-5">
          <p className="text-sm">
            你选了「想去」的活动，同样想去的人会看到你的名字；其他选择和你写的话别人看不到。
          </p>
          <a className="tk-btn tk-btn-dark mt-5" href="/queue">开始第一轮 →</a>
        </div>
      </main>
    );
  }

  return (
    <main className="tk-page">
      <SiteNav current="login" />
      <PageHead kicker="SIGN IN" title="登" accent="录" glyph="→">
        用 Google 账号登录，就有你自己的探索队列和想去清单。
      </PageHead>
      <div className="tk-card p-5">
        {clientId ? (
          <>
            <div ref={button} className="min-h-11" />
            <p className="tk-mute mt-4 text-xs">
              只用来确认你是谁：站点会记下你的 Google 名字和邮箱。名字会显示给同样想去某个活动的人，邮箱只有站长看得到。
            </p>
          </>
        ) : (
          <p className="text-sm font-bold">站点还没开通 Google 登录。</p>
        )}
        {message ? <p className="mt-3 text-sm font-bold text-red-600">{message}</p> : null}
      </div>
      <p className="tk-mute mt-6 text-xs">
        收到过专属链接的朋友：重新点一次那个链接就行，不用在这里登录。
      </p>
    </main>
  );
}
