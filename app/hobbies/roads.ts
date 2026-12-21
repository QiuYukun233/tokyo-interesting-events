// Shapes of /api/hobbies (lib/cloud-api.mjs hobbyRoads) and the wording both hobby pages share.
export type RoadCandidate = {
  id: string; title: string; titleZh: string | null; place: string | null; startDate: string;
  endDate: string | null; ongoing: boolean; sourceUrl: string | null; blurb: string | null; wanted?: boolean;
};
export type RoadStep = { level: number; label: string; hint: string | null; total: number; candidates: RoadCandidate[] };
export type Road = {
  id: string; name: { zh: string; ja?: string }; started: boolean; went: number; level: number; quiet: boolean;
  visited: (RoadCandidate & { outcome: 'loved' | 'fine' | 'meh'; level: number })[];
  steps: RoadStep[];
};

export const OUTCOME_WORD = { loved: '喜欢', fine: '一般', meh: '不喜欢' } as const;

/** One short line on where the person stands on a road. */
export function standing(road: Road): string {
  if (road.quiet) return '先放一放';
  if (!road.started) return '还没开始';
  return `走到第 ${road.level} 步 · 去过 ${road.went} 次`;
}

export async function fetchRoads(): Promise<{ status: number; roads: Road[] }> {
  const response = await fetch('/api/hobbies');
  if (!response.ok) return { status: response.status, roads: [] };
  const data = (await response.json()) as { hobbies: Road[] };
  return { status: 200, roads: data.hobbies };
}
