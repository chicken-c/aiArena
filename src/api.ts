import type {
  CreateMatchInput,
  CreateMatchResult,
  MatchReviewRecord,
  MatchTimelineRecord,
  PublicMatchRecord,
} from '../server/store';

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  const payload = (await response.json().catch(() => null)) as { error?: string } | T | null;

  if (!response.ok) {
    const message =
      payload && typeof payload === 'object' && 'error' in payload && typeof payload.error === 'string'
        ? payload.error
        : `请求失败（HTTP ${response.status}）`;
    throw new Error(message);
  }

  if (payload === null) {
    throw new Error('服务端返回了空响应');
  }

  return payload as T;
}

export function createMatch(input: CreateMatchInput = {}): Promise<CreateMatchResult> {
  return requestJson<CreateMatchResult>('/api/matches', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
}

export function getPublicMatch(matchId: string): Promise<PublicMatchRecord> {
  return requestJson<PublicMatchRecord>(`/api/matches/${encodeURIComponent(matchId)}`);
}

export function getMatchTimeline(matchId: string): Promise<MatchTimelineRecord> {
  return requestJson<MatchTimelineRecord>(`/api/matches/${encodeURIComponent(matchId)}/timeline`);
}

export function finishMatch(matchId: string): Promise<{ id: string; finished: boolean }> {
  return requestJson<{ id: string; finished: boolean }>(
    `/api/matches/${encodeURIComponent(matchId)}/finish`,
    { method: 'POST' },
  );
}

export function getMatchReview(matchId: string): Promise<MatchReviewRecord> {
  return requestJson<MatchReviewRecord>(`/api/matches/${encodeURIComponent(matchId)}/review`);
}
