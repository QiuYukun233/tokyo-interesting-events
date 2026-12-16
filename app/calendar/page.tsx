import type { Metadata } from 'next';
import annual from '../../data/annual.json';
import { calendarMonths } from '../../lib/annual.mjs';

export const metadata: Metadata = { title: '年度日历｜东京有点意思' };
// "This month" must be today's, not the build's.
export const dynamic = 'force-dynamic';

type Entry = {
  id: string; name: string; kind?: string; url?: string | null; venue?: string | null; note?: string | null;
};
type Month = {
  month: string;
  dated: { entry: Entry; start: string; end: string; byRule: boolean }[];
  undated: { entry: Entry }[];
};

const day = (date: string) => `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`;

function Name({ entry }: { entry: Entry }) {
  return entry.url
    ? <a className="font-bold underline" href={entry.url} target="_blank" rel="noreferrer">{entry.name} ↗</a>
    : <span className="font-bold">{entry.name}</span>;
}

export default function CalendarPage() {
  const months = (calendarMonths(annual, { months: 12 }) as Month[]).filter((m) => m.dated.length || m.undated.length);
  return (
    <main className="mx-auto max-w-lg p-6">
      <header className="mb-4 flex items-center justify-between">
        <h1 className="text-lg font-bold">年度日历</h1>
        <a className="rounded border px-2 py-1 text-sm" href="/queue">探索队列</a>
      </header>
      <p className="mb-6 text-sm text-gray-500">
        每年都办的行事和即卖会，手写的名单。日期以主办方页面为准；没公布的只写大概在哪个月。
      </p>
      {months.map((m) => (
        <section key={m.month} className="mb-6">
          <h2 className="mb-2 text-sm font-bold">{m.month.slice(0, 4)} 年 {Number(m.month.slice(5))} 月</h2>
          <ul className="space-y-2">
            {m.dated.map(({ entry, start, end }) => (
              <li key={`${entry.id}-${start}`} className="rounded-lg border p-3 text-sm">
                <p><span className="mr-2 tabular-nums">{day(start)}{end !== start ? `–${day(end)}` : ''}</span><Name entry={entry} /></p>
                <p className="mt-1 text-xs text-gray-500">{[entry.venue, entry.note].filter(Boolean).join(' · ')}</p>
              </li>
            ))}
            {m.undated.map(({ entry }) => (
              <li key={entry.id} className="rounded-lg border border-dashed p-3 text-sm text-gray-500">
                <p><span className="mr-2">日期未公布</span><Name entry={entry} /></p>
                <p className="mt-1 text-xs">{[entry.venue, entry.note].filter(Boolean).join(' · ')}</p>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </main>
  );
}
