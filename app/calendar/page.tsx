import type { Metadata } from 'next';
import annual from '../../data/annual.json';
import { calendarMonths } from '../../lib/annual.mjs';
import { SiteNav, PageHead } from '../_components/site-nav';
import { dateBlock } from '../../lib/card-art.mjs';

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
const weekday = (date: string) => dateBlock(date)?.dow ?? '';

function Name({ entry }: { entry: Entry }) {
  return entry.url
    ? <a className="tk-link" href={entry.url} target="_blank" rel="noreferrer">{entry.name} ↗︎</a>
    : <span className="font-bold">{entry.name}</span>;
}

export default function CalendarPage() {
  const months = (calendarMonths(annual, { months: 12 }) as Month[]).filter((m) => m.dated.length || m.undated.length);
  return (
    <main className="tk-page">
      <SiteNav current="calendar" />
      <PageHead kicker="EVERY YEAR, SAME TIME" title="年度" accent="日历" glyph="暦">
        每年都办的行事和即卖会，手写的名单。日期以主办方页面为准；没公布的只写大概在哪个月。
      </PageHead>
      {months.map((m) => (
        <section key={m.month}>
          <h2 className="tk-month"><b>{Number(m.month.slice(5))}月</b><span>{m.month.slice(0, 4)}</span></h2>
          <ul className="tk-list">
            {m.dated.map(({ entry, start, end }) => (
              <li key={`${entry.id}-${start}`} className="tk-card tk-row">
                <div className="tk-date"><b>{day(start)}</b><span>{end !== start ? `–${day(end)}` : weekday(start)}</span></div>
                <div className="min-w-0">
                  <p className="text-base"><Name entry={entry} /></p>
                  <p className="tk-mute mt-1 text-xs">{[entry.venue, entry.note].filter(Boolean).join(' · ')}</p>
                </div>
              </li>
            ))}
            {m.undated.map(({ entry }) => (
              <li key={entry.id} className="tk-card tk-card-ghost tk-row">
                <div className="tk-date"><b>?</b><span>未公布</span></div>
                <div className="min-w-0">
                  <p className="text-base"><Name entry={entry} /></p>
                  <p className="tk-mute mt-1 text-xs">{[entry.venue, entry.note].filter(Boolean).join(' · ')}</p>
                </div>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </main>
  );
}
