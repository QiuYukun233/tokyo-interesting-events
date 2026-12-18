import type { Metadata } from 'next';
import LoginClient from './login-client';

export const metadata: Metadata = { title: '登录｜东京有点意思', robots: { index: false, follow: false } };
// The client id is read per request, so setting the env var needs no rebuild.
export const dynamic = 'force-dynamic';

export default function LoginPage() {
  return <LoginClient clientId={process.env.GOOGLE_CLIENT_ID ?? null} />;
}
