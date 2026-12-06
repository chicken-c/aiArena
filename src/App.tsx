import { useEffect, useMemo, useReducer, useRef, useState } from 'react';
import type { MatchReviewRecord, PublicMatchRecord } from '../server/store';
import { createMatch, finishMatch, getMatchReview, getMatchTimeline, getPublicMatch } from './api';
import { AudioController } from './audio/audioController';
import { buildNarrationForEvent, countBidsInCurrentLot } from './audio/narrationScript';
import { AiPanels } from './components/AiPanels';
import { AuctionHall3D } from './components/AuctionHall3D';
import { AuctionStage } from './components/AuctionStage';
import { BroadcastSubtitle } from './components/BroadcastSubtitle';
import { DecisionInspector } from './components/DecisionInspector';
import { ReviewPanel } from './components/ReviewPanel';
import { Timeline } from './components/Timeline';
import { TopBar, type ArenaViewMode } from './components/TopBar';
import {
  getActiveLotContext,
  getCurrentEvent,
  getCurrentLotDecisions,
  getCurrentSnapshot,
  getLatestDecision,
  getPlayerTheme,
  getStepDelayMs,
  INITIAL_PLAYBACK_STATE,
  isAtMatchEnd,
  PLAYER_STATUS_LABELS,
  playbackReducer,
} from './playback';
import { buildAuctionSceneState } from './scene/auctionSceneState';

export default function App() {
  const [match, setMatch] = useState<PublicMatchRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selectedPlayerId, setSelectedPlayerId] = useState<string | null>(null);

  const [review, setReview] = useState<MatchReviewRecord | null>(null);
  const [reviewLoading, setReviewLoading] = useState(false);
  const [reviewError, setReviewError] = useState<string | null>(null);

  const [playback, dispatch] = useReducer(playbackReducer, INITIAL_PLAYBACK_STATE);

  const audioRef = useRef<AudioController | null>(null);
  if (!audioRef.current) {
    audioRef.current = new AudioController();
  }
  const [sfxEnabled, setSfxEnabled] = useState(true);
  const [ttsEnabled, setTtsEnabled] = useState(true);
  const [volume, setVolume] = useState(0.75);
  const lastSpokenSeqRef = useRef<number | null>(null);

  const [viewMode, setViewMode] = useState<ArenaViewMode>('3d');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerTab, setDrawerTab] = useState<'inspector' | 'timeline'>('inspector');
  const [resetCameraSignal, setResetCameraSignal] = useState(0);
  const [dismissReviewOverlay, setDismissReviewOverlay] = useState(false);

  useEffect(() => {
    const controller = audioRef.current;
    return () => {
      controller?.dispose();
    };
  }, []);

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
    if (!atEnd) {
      setDismissReviewOverlay(false);
    }
  }, [atEnd]);

  useEffect(() => {
    if (!atEnd || !match || review) {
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
  }, [atEnd, match, review]);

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

  const sceneState = useMemo(
    () => buildAuctionSceneState(currentEvent, snapshot, lotContext, playerIndexById),
    [currentEvent, snapshot, lotContext, playerIndexById],
  );

  const bidsInCurrentLot = useMemo(
    () => countBidsInCurrentLot(playback.events, playback.currentIndex),
    [playback.events, playback.currentIndex],
  );

  const subtitleCue = useMemo(() => {
    if (!currentEvent) {
      return null;
    }
    return buildNarrationForEvent(currentEvent, {
      playerNameById,
      lotsById,
      bidsInCurrentLot,
      lotIndex: lotContext?.lotIndex,
      totalLots: match?.lots.length ?? 10,
    }).subtitle;
  }, [currentEvent, playerNameById, lotsById, bidsInCurrentLot, lotContext?.lotIndex, match?.lots.length]);

  useEffect(() => {
    const controller = audioRef.current;
    if (!controller || !currentEvent) {
      return;
    }
    if (lastSpokenSeqRef.current === currentEvent.seq) {
      return;
    }
    lastSpokenSeqRef.current = currentEvent.seq;
    controller.presentEvent(
      currentEvent,
      {
        playerNameById,
        lotsById,
        bidsInCurrentLot,
        lotIndex: lotContext?.lotIndex,
        totalLots: match?.lots.length ?? 10,
      },
      playback.speed,
    );
  }, [
    currentEvent,
    playerNameById,
    lotsById,
    bidsInCurrentLot,
    lotContext?.lotIndex,
    match?.lots.length,
    playback.speed,
  ]);

  useEffect(() => {
    if (!playback.isPlaying && playback.speed > 2) {
      audioRef.current?.stopSpeech();
    }
  }, [playback.isPlaying, playback.speed]);

  const handleTogglePlay = () => {
    const controller = audioRef.current;
    controller?.unlock();
    if (playback.isPlaying) {
      controller?.stopSpeech();
    } else if (currentEvent && playback.currentIndex === 0 && lastSpokenSeqRef.current === currentEvent.seq) {
      controller?.presentEvent(
        currentEvent,
        {
          playerNameById,
          lotsById,
          bidsInCurrentLot,
          lotIndex: lotContext?.lotIndex,
          totalLots: match?.lots.length ?? 10,
        },
        playback.speed,
      );
    }
    dispatch({ type: 'togglePlay' });
  };

  const handleReplay = () => {
    audioRef.current?.unlock();
    audioRef.current?.stopSpeech();
    lastSpokenSeqRef.current = null;
    dispatch({ type: 'replay' });
  };

  const handlePrev = () => {
    audioRef.current?.unlock();
    audioRef.current?.stopSpeech();
    dispatch({ type: 'prev' });
  };

  const handleNext = () => {
    audioRef.current?.unlock();
    audioRef.current?.stopSpeech();
    dispatch({ type: 'next' });
  };

  const handleSeek = (index: number) => {
    audioRef.current?.unlock();
    audioRef.current?.stopSpeech();
    dispatch({ type: 'seek', index });
  };

  const handleChangeSpeed = (speed: typeof playback.speed) => {
    audioRef.current?.unlock();
    if (speed > 2) {
      audioRef.current?.stopSpeech();
    }
    dispatch({ type: 'setSpeed', speed });
  };

  const handleJumpToEnd = () => {
    audioRef.current?.unlock();
    audioRef.current?.stopSpeech();
    dispatch({ type: 'jumpToEnd' });
  };

  const handleToggleSfx = () => {
    const next = !sfxEnabled;
    setSfxEnabled(next);
    audioRef.current?.setSfxEnabled(next);
  };

  const handleToggleTts = () => {
    const next = !ttsEnabled;
    setTtsEnabled(next);
    audioRef.current?.setTtsEnabled(next);
  };

  const handleChangeVolume = (nextVolume: number) => {
    setVolume(nextVolume);
    audioRef.current?.setVolume(nextVolume);
  };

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

  const handleSelectPlayerIn3D = (playerId: string) => {
    setSelectedPlayerId(playerId);
    setDrawerTab('inspector');
    setDrawerOpen(true);
  };

  return (
    <div className={`arena-shell ${viewMode === '3d' ? 'mode-3d' : 'mode-data'}`}>
      <TopBar
        lotLabel={lotLabel}
        currentIndex={playback.currentIndex}
        totalEvents={playback.events.length}
        isPlaying={playback.isPlaying}
        isAtEnd={atEnd}
        speed={playback.speed}
        sfxEnabled={sfxEnabled}
        ttsEnabled={ttsEnabled}
        volume={volume}
        viewMode={viewMode}
        onTogglePlay={handleTogglePlay}
        onReplay={handleReplay}
        onPrev={handlePrev}
        onNext={handleNext}
        onChangeSpeed={handleChangeSpeed}
        onJumpToEnd={handleJumpToEnd}
        onToggleSfx={handleToggleSfx}
        onToggleTts={handleToggleTts}
        onChangeVolume={handleChangeVolume}
        onResetCamera={() => setResetCameraSignal((n) => n + 1)}
        onChangeViewMode={setViewMode}
      />

      {viewMode === '3d' ? (
        <main className="stage-3d-viewport">
          <AuctionHall3D
            sceneState={sceneState}
            resetCameraSignal={resetCameraSignal}
            selectedPlayerId={selectedPlayerId}
            onSelectPlayer={handleSelectPlayerIn3D}
          />

          {/* 左上：紧凑拍品卡 + 左侧 AI 状态条 */}
          <aside className="hud-left-column" aria-label="拍品与选手概览">
            <div className="hud-glass hud-lot-card">
              {lotContext ? (
                <>
                  <div className="hud-lot-header">
                    <span className="hud-lot-index">
                      第 {lotContext.lotIndex}/{lotContext.totalLots} 件
                    </span>
                    <span className="hud-lot-tags">
                      {lotContext.lot.category} · {lotContext.lot.rarity} · {lotContext.lot.condition}
                    </span>
                  </div>
                  <div className="hud-lot-title">{lotContext.lot.name}</div>
                  <div className="hud-lot-prices num">
                    <span>参考 ¥{lotContext.lot.referencePrice.toLocaleString('zh-CN')}</span>
                    <span>起拍 ¥{lotContext.lot.openingPrice.toLocaleString('zh-CN')}</span>
                    <span>加价 +¥{lotContext.lot.minIncrement.toLocaleString('zh-CN')}</span>
                  </div>
                  {snapshot?.lot?.highestPrice !== null && snapshot?.lot?.highestPrice !== undefined && (
                    <div className="hud-lot-highest num">
                      当前最高：¥{snapshot.lot.highestPrice.toLocaleString('zh-CN')}（
                      {snapshot.lot.highestBidderId
                        ? playerNameById.get(snapshot.lot.highestBidderId) ?? snapshot.lot.highestBidderId
                        : '—'}
                      ）
                    </div>
                  )}
                </>
              ) : (
                <div className="hud-lot-empty">
                  <div className="hud-lot-title">
                    {atEnd ? '本场拍卖已结束' : 'AI 拍卖厅准备就绪'}
                  </div>
                  <div className="hud-lot-tags">
                    {atEnd ? '可查看赛后复盘或返回现场回放' : '点击顶部「播放」开始观战'}
                  </div>
                </div>
              )}
            </div>

            <div className="hud-ai-strip">
              {(snapshot?.players ?? []).map((player, idx) => {
                const theme = getPlayerTheme(idx);
                const isSelected = selectedPlayerId === player.id;
                return (
                  <button
                    key={player.id}
                    type="button"
                    className={`hud-glass hud-ai-chip status-${player.status} ${isSelected ? 'selected' : ''}`}
                    style={{ borderLeftColor: theme.accent }}
                    onClick={() => handleSelectPlayerIn3D(player.id)}
                  >
                    <div className="hud-ai-chip-top">
                      <span className="hud-ai-rank">#{player.rank}</span>
                      <span className="hud-ai-name">{player.name}</span>
                      <span className="hud-ai-status">{PLAYER_STATUS_LABELS[player.status]}</span>
                    </div>
                    <div className="hud-ai-chip-bottom num">
                      <span>现金 ¥{player.cash.toLocaleString('zh-CN')}</span>
                      <span>已购 {player.purchasedLotIds.length} 件</span>
                    </div>
                  </button>
                );
              })}
            </div>
          </aside>

          {/* 右侧：可折叠深度分析抽屉 */}
          <div className={`hud-right-drawer-wrap ${drawerOpen ? 'open' : ''}`}>
            <button
              type="button"
              className="hud-glass hud-drawer-toggle"
              onClick={() => setDrawerOpen((prev) => !prev)}
            >
              {drawerOpen ? '收起分析 ›' : '‹ 深度分析'}
            </button>

            {drawerOpen && (
              <aside className="hud-glass hud-drawer-body" aria-label="深度分析抽屉">
                <div className="hud-drawer-tabs">
                  <button
                    type="button"
                    className={`hud-drawer-tab ${drawerTab === 'inspector' ? 'active' : ''}`}
                    onClick={() => setDrawerTab('inspector')}
                  >
                    决策与策略
                  </button>
                  <button
                    type="button"
                    className={`hud-drawer-tab ${drawerTab === 'timeline' ? 'active' : ''}`}
                    onClick={() => setDrawerTab('timeline')}
                  >
                    完整时间线
                  </button>
                </div>

                <div className="hud-drawer-scroll">
                  {drawerTab === 'inspector' ? (
                    <DecisionInspector
                      currentDecision={currentDecision}
                      events={playback.events}
                      currentIndex={playback.currentIndex}
                      strategies={match.strategies}
                      selectedPlayerId={selectedPlayerId}
                      playerIndexById={playerIndexById}
                      playerNameById={playerNameById}
                      onSelectPlayer={setSelectedPlayerId}
                      onSeek={handleSeek}
                    />
                  ) : (
                    <Timeline
                      events={playback.events}
                      currentIndex={playback.currentIndex}
                      players={match.players}
                      playerIndexById={playerIndexById}
                      playerNameById={playerNameById}
                      onSeek={handleSeek}
                    />
                  )}
                </div>
              </aside>
            )}
          </div>

          {/* 底部：电视转播级实时解说字幕 */}
          <div className="hud-bottom-subtitle">
            <BroadcastSubtitle
              cue={subtitleCue}
              playerIndexById={playerIndexById}
              speed={playback.speed}
              ttsEnabled={ttsEnabled}
              isPlaying={playback.isPlaying}
            />
          </div>

          {/* 赛后复盘浮层（3D 模式下自动弹出，支持关闭回到 3D 现场） */}
          {atEnd && !dismissReviewOverlay && (
            <div className="hud-review-overlay">
              <div className="hud-review-modal">
                <div className="hud-review-toolbar">
                  <span className="hud-review-badge">赛后复盘 · 真实价值揭晓</span>
                  <div className="hud-review-actions">
                    <button
                      type="button"
                      className="btn btn-secondary"
                      onClick={() => setDismissReviewOverlay(true)}
                    >
                      返回 3D 现场
                    </button>
                    <button type="button" className="btn btn-primary" onClick={handleReplay}>
                      重新回放
                    </button>
                  </div>
                </div>

                <div className="hud-review-scroll">
                  {reviewLoading && <div className="state-card">正在加载赛后真实价值复盘…</div>}
                  {reviewError && <div className="state-card error">{reviewError}</div>}
                  {review && (
                    <ReviewPanel
                      review={review}
                      playerIndexById={playerIndexById}
                      onSeek={handleSeek}
                      onReplay={handleReplay}
                    />
                  )}
                </div>
              </div>
            </div>
          )}

          {atEnd && dismissReviewOverlay && review && (
            <button
              type="button"
              className="hud-glass hud-reopen-review"
              onClick={() => setDismissReviewOverlay(false)}
            >
              查看赛后复盘
            </button>
          )}
        </main>
      ) : (
        <>
          <BroadcastSubtitle
            cue={subtitleCue}
            playerIndexById={playerIndexById}
            speed={playback.speed}
            ttsEnabled={ttsEnabled}
            isPlaying={playback.isPlaying}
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
              onSeek={handleSeek}
              onReplay={handleReplay}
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
              onSeek={handleSeek}
            />
          </main>

          <Timeline
            events={playback.events}
            currentIndex={playback.currentIndex}
            players={match.players}
            playerIndexById={playerIndexById}
            playerNameById={playerNameById}
            onSeek={handleSeek}
          />
        </>
      )}
    </div>
  );
}
