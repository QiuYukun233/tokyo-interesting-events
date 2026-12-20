'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { SiteNav, NeedToken, PageHead } from '../_components/site-nav';
import { fetchRoads, standing, type Road } from './roads';

// Every hobby road at a glance: where you stand, and whether each step has
// anything on offer right now. One road, one card; the detail is a tap away.
export default function HobbiesPage() {
  const [roads, setRoads] = useState<Road[] | null>(null);
  const [denied, setDenied] = useState(false);
  const [error, setError] = useState(false);

  const load = useCallback(async () => {
    setError(false);
    try {
      const { status, roads: list } = await fetchRoads();
      if (status === 401) { setDenied(true); return; }
      if (status !== 200) throw new Error(String(status));
      setRoads(list);
    } catch {
      setError(true);
    }
  }, []);

  // Initial fetch on mount; a data fetch on mount is the intended use.
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void load(); }, [load]);

  if (denied) return <NeedToken current="hobbies" />;
  if (error) {
    return (
      <main className="tk-page">
        <SiteNav current="hobbies" />
        <div className="tk-empty mt-8"><p>加载失败，稍后再试</p><button className="tk-btn mt-4" onClick={() => void load()}>重试</button></div>
      </main>
    );
  }
  if (!roads) return <main className="tk-page"><SiteNav current="hobbies" /><p className="tk-empty mt-8">加载中…</p></main>;

  // Roads you are on come first; the order within each group is the list's own.
  const sorted = [...roads].sort((a, b) => Number(b.started && !b.quiet) - Number(a.started && !a.quiet));

  return (
    <main className="tk-page">
      <SiteNav current="hobbies" />
      <PageHead kicker="ONE STEP AT A TIME" title="爱好" accent="路线" glyph="▲">
        一个新爱好不用一次学会。每条路分三步，去过一次并且不讨厌，队列就会给你留下一步。
      </PageHead>
      <ul className="tk-list">
        {sorted.map((road) => (
          <li key={road.id} className={`tk-card p-4 ${road.started && !road.quiet ? 'tk-card-acid' : ''}`}>
            <p className="flex flex-wrap items-center gap-2">
              <Link className="text-xl font-black tracking-tight" href={`/hobbies/${road.id}`}>{road.name.zh}</Link>
              <span className={`tk-stamp ${road.started && !road.quiet ? 'tk-stamp-red' : ''}`}>{standing(road)}</span>
            </p>
            <ol className="tk-steps">
              {road.steps.map((step) => (
                <li key={step.level} className={step.level <= road.level ? 'tk-step tk-step-done' : 'tk-step'}>
                  <b>{step.level}</b>
                  <span>{step.label}</span>
                  <em>{step.total ? `现在有 ${step.total} 个` : '暂无'}</em>
                </li>
              ))}
            </ol>
            <p className="mt-3 text-sm"><Link className="tk-link" href={`/hobbies/${road.id}`}>看这条路 →</Link></p>
          </li>
        ))}
      </ul>
    </main>
  );
}
