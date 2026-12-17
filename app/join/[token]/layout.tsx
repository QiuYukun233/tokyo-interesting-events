import type { Metadata } from 'next';

// The URL is a credential: keep it out of search indexes and out of the
// Referer header of anything the page links to.
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: 'no-referrer' };

export default function JoinLayout({ children }: { children: React.ReactNode }) {
  return children;
}
