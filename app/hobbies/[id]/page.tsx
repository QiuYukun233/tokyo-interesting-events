'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { SiteNav, NeedToken, PageHead } from '../../_components/site-nav';
import { fetchRoads, standing, OUTCOME_WORD, type Road, type RoadCandidate } from '../roads';

const when = (c: RoadCandidate) => (c.ongoing ? '常设' : c.endDate && c.endDate !== c.startDate ? `${c.startDate} – ${c.endDate}` : c.startDate);

// One hobby road: what you have been to, and what each step offers now. An
// empty step is shown as empty — nothing connected yet reports that kind.
export default function HobbyPage() {
  const { id } = useParams<{ id: string }>();
  const [road, setRoad] = useState<Road | null | undefined>(undefined);
  const [denied, setDenied] = useState(false);
  const [error, setError] = useState(false);
  const [wanted, setWanted] = useState<Record<string, 'saving' | 'saved' | 'failed'>>({});

  const load = useCallback(async () => {
    setError(false);
    try {
      const { status, roads } = await fetchRoads();
      if (status === 401) { setDenied(true); return; }
      if (status !== 200) throw new Error(String(status));
      setRoad(roads.find((r) => r.id === id) ?? null);
    } catch {
      setError(true);
    }
  }, [id]);

  // Initial fetch on mount; a data fetch on mount is the intended use.
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void load(); }, [load]);

  async function want(candidate: RoadCandidate) {
    setWanted((prev) => ({ ...prev, [candidate.id]: 'saving' }));
    try {
      const response = await fetch('/api/vote', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ candidateId: candidate.id, vote: 'want' }),
      });
      if (!response.ok) throw new Error(String(response.status));
      setWanted((prev) => ({ ...prev, [candidate.id]: 'saved' }));
    } catch {
      setWanted((prev) => ({ ...prev, [candidate.id]: 'failed' }));
    }
  }

  if (denied) return <NeedToken current="hobbies" />;
  if (error) {
    return (
      <main className="tk-page">
        <SiteNav current="hobbies" />
        <div className="tk-empty mt-8"><p>加载失败，稍后再试</p><button className="tk-btn mt-4" onClick={() => void load()}>重试</button></div>
      </main>
    );
  }
  if (road === undefined) return <main className="tk-page"><SiteNav current="hobbies" /><p className="tk-empty mt-8">加载中…</p></main>;
  if (road === null) {
    return (
      <main className="tk-page">
        <SiteNav current="hobbies" />
        <div className="tk-empty mt-8"><p>没有这条路线。</p><Link className="tk-btn tk-btn-dark mt-4" href="/hobbies">看全部路线 →</Link></div>
      </main>
    );
  }

  const nextLevel = road.started && !road.quiet ? Math.min(road.level + 1, road.steps.length) : road.started ? null : 1;

  return (
    <main className="tk-page">
      <SiteNav current="hobbies" />
      <PageHead kicker="HOBBY ROAD" title={road.name.zh} glyph="▲">
        {standing(road)}。{road.quiet ? '连着两次不喜欢，队列先不再推这条路；想继续的话直接在下面点「想去」。'
          : road.started ? '队列每轮会给你留一条下一步。' : '队列偶尔会放一条第 1 步让你试一次。'}
      </PageHead>
      <p className="mb-6 text-sm"><Link className="tk-link" href="/hobbies">← 全部路线</Link></p>

      {road.visited.length ? (
        <section className="mb-8">
          <h2 className="tk-h2">去过的（{road.visited.length}）</h2>
          <ul className="tk-list">
            {road.visited.map((v) => (
              <li key={v.id} className="tk-card tk-card-ghost p-4 text-sm">
                <p className="font-bold">{v.titleZh ?? v.title}</p>
                <p className="tk-mute mt-1 text-xs">{v.startDate} · 第 {v.level} 步 · {OUTCOME_WORD[v.outcome]}</p>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {road.steps.map((step) => (
        <section key={step.level} className="mb-8">
          <h2 className="tk-h2">
            第 {step.level} 步 · {step.label}
            {step.level === nextLevel ? <span className="tk-stamp tk-stamp-red ml-2 align-middle">{road.started ? '下一步' : '从这里开始'}</span> : null}
          </h2>
          {step.hint ? <p className="tk-mute -mt-2 mb-3 text-sm">{step.hint}</p> : null}
          {step.candidates.length === 0 ? (
            <p className="tk-empty">暂无。现在接入的来源里还没有这一步的活动。</p>
          ) : (
            <ul className="tk-list">
              {step.candidates.map((c) => {
                const state = wanted[c.id] ?? (c.wanted ? 'saved' : undefined);
                return (
                  <li key={c.id} className="tk-card p-4">
                    <p className="text-lg leading-snug font-black tracking-tight">{c.titleZh ?? c.title}</p>
                    {c.blurb ? <p className="event-blurb mt-1">{c.blurb}</p> : null}
                    <p className="mt-1 text-sm">{when(c)}{c.place ? ` · ${c.place}` : ''}</p>
                    <p className="mt-3 flex flex-wrap items-center gap-3 text-sm">
                      {state === 'saved' ? <span className="tk-stamp">已在想去清单</span> : (
                        <button className="tk-chip tk-chip-on" disabled={state === 'saving'} onClick={() => void want(c)}>
                          {state === 'failed' ? '没记上，再点一次' : '想去 ♥︎'}
                        </button>
                      )}
                      {c.sourceUrl ? <a className="tk-link text-xs" href={c.sourceUrl} target="_blank" rel="noreferrer">主办方页面 ↗︎</a> : null}
                    </p>
                  </li>
                );
              })}
            </ul>
          )}
          {step.total > step.candidates.length ? <p className="tk-mute mt-2 text-xs">还有 {step.total - step.candidates.length} 个，按日期先显示最近的。</p> : null}
        </section>
      ))}
    </main>
  );
}
