import type { MatchReviewRecord } from '../../engine/review';
import type { DecisionRecord, LotPublic, MatchEvent, MatchSnapshot } from '../../engine/types';
import { getPlayerTheme, type ActiveLotContext } from '../playback';
import { ReviewPanel } from './ReviewPanel';

interface AuctionStageProps {
  currentEvent: MatchEvent | null;
  snapshot: MatchSnapshot | null;
  lotContext: ActiveLotContext | null;
  lotDecisions: ReadonlyArray<{ eventIndex: number; decision: DecisionRecord }>;
  allLots: readonly LotPublic[];
  playerIndexById: ReadonlyMap<string, number>;
  playerNameById: ReadonlyMap<string, string>;
  isAtEnd: boolean;
  review: MatchReviewRecord | null;
  reviewLoading: boolean;
  reviewError: string | null;
  onSeek: (index: number) => void;
  onReplay: () => void;
}

export function AuctionStage({
  currentEvent,
  snapshot,
  lotContext,
  lotDecisions,
  allLots,
  playerIndexById,
  playerNameById,
  isAtEnd,
  review,
  reviewLoading,
  reviewError,
  onSeek,
  onReplay,
}: AuctionStageProps) {
  const renderPlayerTag = (playerId: string, prefix?: string) => {
    const idx = playerIndexById.get(playerId) ?? 0;
    const theme = getPlayerTheme(idx);
    const name = playerNameById.get(playerId) ?? playerId;
    return (
      <span
        key={playerId}
        className="player-tag"
        style={{
          color: theme.accent,
          backgroundColor: theme.soft,
          borderColor: theme.border,
        }}
      >
        <span className="tag-dot" style={{ backgroundColor: theme.accent }} />
        {prefix ? `${prefix} ` : ''}
        {name}
      </span>
    );
  };

  if (isAtEnd && currentEvent?.type === 'matchEnded') {
    if (review) {
      return (
        <ReviewPanel
          review={review}
          playerIndexById={playerIndexById}
          onSeek={onSeek}
          onReplay={onReplay}
        />
      );
    }

    return (
      <section className="panel auction-stage" aria-label="拍卖现场">
        <div className="panel-header">
          <h2>比赛已结束</h2>
          <span className="panel-subtitle">全部 {allLots.length} 件商品拍卖完成</span>
        </div>

        <div className="stage-end-card">
          <h3>本场比赛已播放完毕</h3>
          {reviewLoading && <p className="hint-text">正在向服务端获取赛后复盘数据…</p>}
          {reviewError && <p className="error-text">获取复盘数据失败：{reviewError}</p>}
          <div className="stage-end-actions">
            <button type="button" className="btn btn-primary" onClick={onReplay}>
              重新回放整场比赛
            </button>
          </div>
        </div>
      </section>
    );
  }

  if (!lotContext) {
    return (
      <section className="panel auction-stage" aria-label="拍卖现场">
        <div className="panel-header">
          <h2>拍卖现场</h2>
          <span className="panel-subtitle">准备开拍 · 点击顶部「播放」或「下一步」开始</span>
        </div>

        <div className="stage-intro">
          <h3>本场待拍商品清单（共 {allLots.length} 件）</h3>
          <p className="hint-text">
            比赛进行中仅展示商品公开信息与参考价；商品真实价值保存在服务端，比赛结束后才会揭晓。
          </p>
          <div className="lot-preview-grid">
            {allLots.map((lot, i) => (
              <div key={lot.id} className="lot-preview-item">
                <div className="lot-preview-head">
                  <span className="lot-index">#{i + 1}</span>
                  <strong>{lot.name}</strong>
                </div>
                <div className="lot-meta-tags">
                  <span>{lot.category}</span>
                  <span>{lot.rarity}</span>
                  <span>{lot.condition}</span>
                </div>
                <div className="lot-preview-prices">
                  <span>参考价 {lot.referencePrice}</span>
                  <span>起拍价 {lot.openingPrice}</span>
                  <span>加价 {lot.minIncrement}</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>
    );
  }

  const { lot, lotIndex, totalLots, firstPlayerId, closedOutcome } = lotContext;
  const activeSnapshotLot = snapshot?.lot;
  const highestPrice =
    closedOutcome?.type === 'sold'
      ? closedOutcome.price
      : (activeSnapshotLot?.highestPrice ?? null);
  const highestBidderId =
    closedOutcome?.type === 'sold'
      ? closedOutcome.buyerId
      : (activeSnapshotLot?.highestBidderId ?? null);
  const nextPrice = activeSnapshotLot?.nextPrice ?? lot.openingPrice;
  const activePlayerIds = activeSnapshotLot?.activePlayerIds ?? [];

  return (
    <section className="panel auction-stage" aria-label="拍卖现场">
      <div className="panel-header">
        <h2>
          第 {lotIndex} / {totalLots} 件商品
        </h2>
        <span className="panel-subtitle">
          起始行动者：{playerNameById.get(firstPlayerId) ?? firstPlayerId}
        </span>
      </div>

      <article className="lot-card">
        <div className="lot-card-top">
          <h3 className="lot-name">{lot.name}</h3>
          <div className="lot-meta-tags">
            <span className="badge">{lot.category}</span>
            <span className="badge">{lot.rarity}</span>
            <span className="badge">{lot.condition}</span>
          </div>
        </div>
        <p className="lot-description">{lot.description}</p>

        <div className="lot-price-strip">
          <div className="price-box">
            <span className="price-label">参考价</span>
            <span className="price-value num">{lot.referencePrice}</span>
          </div>
          <div className="price-box">
            <span className="price-label">起拍价</span>
            <span className="price-value num">{lot.openingPrice}</span>
          </div>
          <div className="price-box">
            <span className="price-label">最低加价</span>
            <span className="price-value num">{lot.minIncrement}</span>
          </div>
        </div>
      </article>

      {closedOutcome?.type === 'sold' && (
        <div className="outcome-banner sold">
          <strong>成交！</strong>
          <span>
            {renderPlayerTag(closedOutcome.buyerId)} 以{' '}
            <strong className="num">{closedOutcome.price}</strong> 拍下本件商品
          </span>
        </div>
      )}

      {closedOutcome?.type === 'unsold' && (
        <div className="outcome-banner unsold">
          <strong>流拍</strong>
          <span>本件商品无有效出价，流拍处理</span>
        </div>
      )}

      {!closedOutcome && (
        <div className="bidding-status-box">
          <div className="highest-bid">
            <span className="label">当前最高价</span>
            {highestPrice !== null && highestBidderId ? (
              <div className="highest-bid-detail">
                <strong className="highest-amount num">{highestPrice}</strong>
                {renderPlayerTag(highestBidderId)}
              </div>
            ) : (
              <div className="highest-bid-detail">
                <span className="muted">暂无出价</span>
                <span className="next-price-hint">下一口起拍：{nextPrice}</span>
              </div>
            )}
          </div>

          <div className="active-players">
            <span className="label">仍在场 AI（{activePlayerIds.length}）</span>
            <div className="active-player-tags">
              {activePlayerIds.length > 0 ? (
                activePlayerIds.map((pid) => renderPlayerTag(pid))
              ) : (
                <span className="muted">无</span>
              )}
            </div>
          </div>
        </div>
      )}

      <div className="bid-sequence">
        <div className="bid-sequence-header">
          <h4>本件商品出价序列</h4>
          <span className="muted">{lotDecisions.length} 条决策</span>
        </div>

        {lotDecisions.length === 0 ? (
          <p className="muted empty-hint">本件商品尚未产生出价或放弃决策</p>
        ) : (
          <ol className="bid-sequence-list">
            {lotDecisions.map(({ eventIndex, decision }) => {
              const isCurrent = currentEvent?.seq === decision.seq;
              const isBid = decision.result === 'bid';
              const isInvalid = decision.result === 'invalid-pass';
              return (
                <li key={decision.seq}>
                  <button
                    type="button"
                    className={`bid-seq-item ${isCurrent ? 'current' : ''}`}
                    onClick={() => onSeek(eventIndex)}
                  >
                    <span className="seq-no num">#{decision.seq}</span>
                    {renderPlayerTag(decision.playerId)}
                    <span
                      className={`seq-action ${
                        isBid ? 'action-bid' : isInvalid ? 'action-invalid' : 'action-pass'
                      }`}
                    >
                      {isBid
                        ? `出价 ${decision.intent.type === 'bid' ? decision.intent.amount : ''}`
                        : isInvalid
                          ? '无效出价（按放弃处理）'
                          : '放弃'}
                    </span>
                    <span className="seq-est num">估值 {decision.judgment.estimate}</span>
                  </button>
                </li>
              );
            })}
          </ol>
        )}
      </div>
    </section>
  );
}
