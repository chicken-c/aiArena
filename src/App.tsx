import { useEffect, useMemo, useReducer, useState } from 'react';
import type { MatchReviewRecord, PublicMatchRecord } from '../server/store';
import { createMatch, finishMatch, getMatchReview, getMatchTimeline, getPublicMatch } from './api';
import { AiPanels } from './components/AiPanels';
import { AuctionStage } from './components/AuctionStage';
import { DecisionInspector } from './components/DecisionInspector';
import { Timeline } from './components/Timeline';
import { TopBar } from './components/TopBar';
import {
  getActiveLotContext,
  getCurrentEvent,
  getCurrentLotDecisions,
  getCurrentSnapshot,
  getLatestDecision,
  getStepDelayMs,
  INITIAL_PLAYBACK_STATE,
  isAtMatchEnd,
  playbackReducer,
} from './playback';

export default function App() {
  const [match, setMatch] = useState<PublicMatchRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selectedPlayerId, setSelectedPlayerId] = useState<string | null>(null);

  const [review, setReview] = useState<MatchReviewRecord | null>(null);
  const [reviewLoading, setReviewLoading] = useState(false);
  const [reviewError, setReviewError] = useState<string | null>(null);

  const [playback, dispatch] = useReducer(playbackReducer, INITIAL_PLAYBACK_STATE);

  useEffect(() => {
    let cancelled = false;

    async function bootstrap() {
      try {
        setLoading(true);
        setLoadError(null);
        const created = await createMatch({});
        const [publicMatch, timeline] = await Promise.all([
          getPublicMatch(created.id),
          getMatchTimeline(created.id),
        ]);
        if (cancelled) {
          return;
        }
        setMatch(publicMatch);
        setSelectedPlayerId(publicMatch.players[0]?.id ?? null);
        dispatch({ type: 'init', events: timeline.events });
      } catch (error) {
        if (!cancelled) {
          setLoadError(error instanceof Error ? error.message : '加载比赛失败');
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }

    void bootstrap();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!playback.isPlaying) {
      return;
    }
    const timer = window.setInterval(() => {
      dispatch({ type: 'tick' });
    }, getStepDelayMs(playback.speed));

    return () => window.clearInterval(timer);
  }, [playback.isPlaying, playback.speed]);

  const atEnd = isAtMatchEnd(playback);

  useEffect(() => {
    if (!atEnd || !match || review || reviewLoading) {
      return;
    }
    let cancelled = false;

    async function loadReview() {
      if (!match) {
        return;
      }
      try {
        setReviewLoading(true);
        setReviewError(null);
        await finishMatch(match.id);
        const data = await getMatchReview(match.id);
        if (!cancelled) {
          setReview(data);
        }
      } catch (error) {
        if (!cancelled) {
          setReviewError(error instanceof Error ? error.message : '获取复盘数据失败');
        }
      } finally {
        if (!cancelled) {
          setReviewLoading(false);
        }
      }
    }

    void loadReview();
    return () => {
      cancelled = true;
    };
  }, [atEnd, match, review, reviewLoading]);

  const playerIndexById = useMemo(() => {
    const map = new Map<string, number>();
    match?.players.forEach((p, idx) => map.set(p.id, idx));
    return map;
  }, [match]);

  const playerNameById = useMemo(() => {
    const map = new Map<string, string>();
    match?.players.forEach((p) => map.set(p.id, p.name));
    return map;
  }, [match]);

  const lotsById = useMemo(() => {
    const map = new Map<string, PublicMatchRecord['lots'][number]>();
    match?.lots.forEach((lot) => map.set(lot.id, lot));
    return map;
  }, [match]);

  const currentEvent = getCurrentEvent(playback);
  const snapshot = getCurrentSnapshot(playback);
  const lotContext = getActiveLotContext(
    playback.events,
    playback.currentIndex,
    match?.lots.length ?? 10,
  );
  const lotDecisions = getCurrentLotDecisions(playback.events, playback.currentIndex);
  const currentDecision = getLatestDecision(playback.events, playback.currentIndex);

  const lotLabel = (() => {
    if (!match) {
      return '加载比赛…';
    }
    if (atEnd) {
      return `比赛结束 · 共 ${match.lots.length} 件商品`;
    }
    if (!lotContext) {
      return `准备开拍 · 共 ${match.lots.length} 件商品`;
    }
    return `第 ${lotContext.lotIndex} / ${lotContext.totalLots} 件 · ${lotContext.lot.name}`;
  })();

  if (loading) {
    return (
      <main className="center-state">
        <div className="state-card">
          <h1>AI 竞技场</h1>
          <p>正在准备默认比赛并加载事件流…</p>
        </div>
      </main>
    );
  }

  if (loadError || !match) {
    return (
      <main className="center-state">
        <div className="state-card error">
          <h1>无法加载比赛</h1>
          <p>{loadError ?? '未知错误'}</p>
          <button type="button" className="btn btn-primary" onClick={() => window.location.reload()}>
            重试
          </button>
        </div>
      </main>
    );
  }

  return (
    <div className="arena-shell">
      <TopBar
        lotLabel={lotLabel}
        currentIndex={playback.currentIndex}
        totalEvents={playback.events.length}
        isPlaying={playback.isPlaying}
        isAtEnd={atEnd}
        speed={playback.speed}
        onTogglePlay={() => dispatch({ type: 'togglePlay' })}
        onReplay={() => dispatch({ type: 'replay' })}
        onPrev={() => dispatch({ type: 'prev' })}
        onNext={() => dispatch({ type: 'next' })}
        onChangeSpeed={(speed) => dispatch({ type: 'setSpeed', speed })}
        onJumpToEnd={() => dispatch({ type: 'jumpToEnd' })}
      />

      <main className="arena-main">
        <AiPanels
          players={snapshot?.players ?? []}
          playerInfos={match.players}
          lotsById={lotsById}
          selectedPlayerId={selectedPlayerId}
          onSelectPlayer={setSelectedPlayerId}
        />

        <AuctionStage
          currentEvent={currentEvent}
          snapshot={snapshot}
          lotContext={lotContext}
          lotDecisions={lotDecisions}
          allLots={match.lots}
          playerIndexById={playerIndexById}
          playerNameById={playerNameById}
          isAtEnd={atEnd}
          review={atEnd ? review : null}
          reviewLoading={reviewLoading}
          reviewError={reviewError}
          onSeek={(index) => dispatch({ type: 'seek', index })}
          onReplay={() => dispatch({ type: 'replay' })}
        />

        <DecisionInspector
          currentDecision={currentDecision}
          events={playback.events}
          currentIndex={playback.currentIndex}
          strategies={match.strategies}
          selectedPlayerId={selectedPlayerId}
          playerIndexById={playerIndexById}
          playerNameById={playerNameById}
          onSelectPlayer={setSelectedPlayerId}
          onSeek={(index) => dispatch({ type: 'seek', index })}
        />
      </main>

      <Timeline
        events={playback.events}
        currentIndex={playback.currentIndex}
        players={match.players}
        playerIndexById={playerIndexById}
        playerNameById={playerNameById}
        onSeek={(index) => dispatch({ type: 'seek', index })}
      />
    </div>
  );
}
