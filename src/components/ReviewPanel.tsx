import type { MatchReviewRecord, ReviewKeyMomentKind } from '../../engine/review';
import { getPlayerTheme } from '../playback';
import { CapitalCurveChart } from './CapitalCurveChart';

interface ReviewPanelProps {
  review: MatchReviewRecord;
  playerIndexById: ReadonlyMap<string, number>;
  onSeek: (index: number) => void;
  onReplay: () => void;
}

const MOMENT_BADGES: Record<ReviewKeyMomentKind, { label: string; className: string }> = {
  'best-deal': { label: '最佳成交', className: 'badge-profit' },
  'worst-deal': { label: '最大亏损', className: 'badge-loss' },
  'rank-shift': { label: '排名变动', className: 'badge-shift' },
  'missed-sidelined': { label: '资金不足错过', className: 'badge-miss' },
  'title-decider': { label: '胜负关键', className: 'badge-decider' },
};

export function ReviewPanel({
  review,
  playerIndexById,
  onSeek,
  onReplay,
}: ReviewPanelProps) {
  const soldLots = review.lots.filter((l) => l.sold);
  const unsoldLots = review.lots.filter((l) => !l.sold);

  return (
    <section className="panel review-panel" aria-label="赛后复盘">
      <div className="panel-header">
        <div>
          <h2>赛后复盘</h2>
          <span className="panel-subtitle">真实价值已揭晓，以下按真实资产核算最终胜负</span>
        </div>
        <button type="button" className="btn btn-primary" onClick={onReplay}>
          重新回放
        </button>
      </div>

      <div className="review-scroll">
        {/* 1. 最终排名与统计 */}
        <section className="review-section">
          <h3>最终排名与策略表现</h3>
          <div className="table-wrap">
            <table className="review-table">
              <thead>
                <tr>
                  <th>最终名次</th>
                  <th>参赛 AI</th>
                  <th>最终资产</th>
                  <th>总盈亏</th>
                  <th>剩余现金</th>
                  <th>成交件数</th>
                  <th>真实价值合计</th>
                  <th>决策 / 出价 / 放弃</th>
                </tr>
              </thead>
              <tbody>
                {review.players.map((p) => {
                  const theme = getPlayerTheme(playerIndexById.get(p.id) ?? 0);
                  return (
                    <tr key={p.id} className={p.rank === 1 ? 'winner-row' : ''}>
                      <td className="num strong">第 {p.rank} 名</td>
                      <td>
                        <span className="inline-player">
                          <span className="tag-dot" style={{ backgroundColor: theme.accent }} />
                          <span>{p.name}</span>
                        </span>
                      </td>
                      <td className="num strong">{p.netWorth}</td>
                      <td className={`num ${p.profit >= 0 ? 'text-profit' : 'text-loss'}`}>
                        {p.profit >= 0 ? `+${p.profit}` : p.profit}
                      </td>
                      <td className="num">{p.finalCash}</td>
                      <td className="num">{p.wonCount}</td>
                      <td className="num">{p.totalTrueValue}</td>
                      <td className="num">
                        {p.decisionCount} / {p.bidCount} / {p.passCount}
                        {p.invalidPassCount > 0 ? `（无效 ${p.invalidPassCount}）` : ''}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>

        {/* 2. 五个重点问题 */}
        <section className="review-section">
          <h3>赛后五个核心问题</h3>
          <div className="questions-grid">
            {review.questions.map((q) => (
              <div key={q.key} className="question-card">
                <div className="question-title">{q.question}</div>
                <p className="question-answer">{q.answer}</p>
                {q.relatedEventIndex !== undefined && (
                  <button
                    type="button"
                    className="link-btn"
                    onClick={() => onSeek(q.relatedEventIndex!)}
                  >
                    跳转到相关时刻 →
                  </button>
                )}
              </div>
            ))}
          </div>
        </section>

        {/* 3. 资金变化曲线 */}
        <section className="review-section">
          <CapitalCurveChart
            curves={review.curves}
            players={review.players}
            playerIndexById={playerIndexById}
            onSeek={onSeek}
          />
        </section>

        {/* 4. 商品真实价值与盈亏 */}
        <section className="review-section">
          <h3>商品真实价值与每件盈亏</h3>
          <div className="table-wrap">
            <table className="review-table">
              <thead>
                <tr>
                  <th>商品</th>
                  <th>属性</th>
                  <th>参考价</th>
                  <th>真实价值</th>
                  <th>买方</th>
                  <th>购买成本</th>
                  <th>单件盈亏</th>
                </tr>
              </thead>
              <tbody>
                {soldLots.map((lot) => {
                  const buyerTheme = lot.buyerId
                    ? getPlayerTheme(playerIndexById.get(lot.buyerId) ?? 0)
                    : null;
                  const surplus = lot.surplus ?? 0;
                  return (
                    <tr key={lot.lotId}>
                      <td className="strong">{lot.name}</td>
                      <td className="muted">
                        {lot.category} · {lot.rarity} · {lot.condition}
                      </td>
                      <td className="num">{lot.referencePrice}</td>
                      <td className="num strong">{lot.trueValue}</td>
                      <td>
                        {buyerTheme && (
                          <span className="inline-player">
                            <span
                              className="tag-dot"
                              style={{ backgroundColor: buyerTheme.accent }}
                            />
                            {lot.buyerName}
                          </span>
                        )}
                      </td>
                      <td className="num">{lot.price}</td>
                      <td className={`num strong ${surplus >= 0 ? 'text-profit' : 'text-loss'}`}>
                        {surplus >= 0 ? `+${surplus}` : surplus}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {unsoldLots.length > 0 && (
            <div className="unsold-box">
              <h4>流拍商品（{unsoldLots.length}）</h4>
              <ul className="unsold-list">
                {unsoldLots.map((lot) => (
                  <li key={lot.lotId}>
                    <strong>{lot.name}</strong>（{lot.category} · {lot.rarity} · {lot.condition}）
                    —— 参考价 <span className="num">{lot.referencePrice}</span>｜起拍价{' '}
                    <span className="num">{lot.openingPrice}</span>｜真实价值{' '}
                    <strong className="num">{lot.trueValue}</strong>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>

        {/* 5. 关键决策回顾 */}
        <section className="review-section">
          <h3>关键决策回顾（点击可跳回时间线对应位置）</h3>
          <ul className="moments-list">
            {review.keyMoments.map((m) => {
              const badge = MOMENT_BADGES[m.kind];
              return (
                <li key={m.id}>
                  <button
                    type="button"
                    className="moment-item"
                    onClick={() => onSeek(m.eventIndex)}
                  >
                    <div className="moment-head">
                      <span className={`moment-badge ${badge.className}`}>{badge.label}</span>
                      <strong>{m.title}</strong>
                      <span className="num muted moment-seq">事件 #{m.seq} →</span>
                    </div>
                    <p className="moment-summary">{m.summary}</p>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      </div>
    </section>
  );
}
