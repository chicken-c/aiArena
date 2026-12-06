import { useState } from 'react';
import type { StrategyFile } from '../../engine/strategy/schema';
import type { DecisionRecord, MatchEvent } from '../../engine/types';
import { getPlayerTheme } from '../playback';

type InspectorTab = 'decision' | 'strategy' | 'history';

interface DecisionInspectorProps {
  currentDecision: DecisionRecord | null;
  events: readonly MatchEvent[];
  currentIndex: number;
  strategies: readonly StrategyFile[];
  selectedPlayerId: string | null;
  playerIndexById: ReadonlyMap<string, number>;
  playerNameById: ReadonlyMap<string, string>;
  onSelectPlayer: (playerId: string) => void;
  onSeek: (index: number) => void;
}

function formatAdaptationText(
  adapt: StrategyFile['adaptations'][number],
): string {
  const conds: string[] = [];
  if (adapt.when.itemsLeftAtMost !== undefined) {
    conds.push(`剩余商品 ≤ ${adapt.when.itemsLeftAtMost}`);
  }
  if (adapt.when.rankAtLeast !== undefined) {
    conds.push(`临时排名 ≥ 第 ${adapt.when.rankAtLeast} 名`);
  }
  const effects: string[] = [];
  if (adapt.then.maxBidRatio !== undefined) {
    effects.push(`出价上限比例 → ${adapt.then.maxBidRatio}`);
  }
  if (adapt.then.reserveRatio !== undefined) {
    effects.push(`保留资金比例 → ${adapt.then.reserveRatio}`);
  }
  return `${conds.join(' 且 ')} 时，${effects.join('、')}`;
}

export function DecisionInspector({
  currentDecision,
  events,
  currentIndex,
  strategies,
  selectedPlayerId,
  playerIndexById,
  playerNameById,
  onSelectPlayer,
  onSeek,
}: DecisionInspectorProps) {
  const [activeTab, setActiveTab] = useState<InspectorTab>('decision');

  const activePlayerId = selectedPlayerId ?? strategies[0]?.meta.id ?? null;
  const activeStrategy = strategies.find((s) => s.meta.id === activePlayerId) ?? strategies[0];

  const renderPlayerSwitcher = () => (
    <div className="player-switcher" role="tablist" aria-label="选择 AI">
      {strategies.map((s, idx) => {
        const theme = getPlayerTheme(idx);
        const isActive = s.meta.id === activeStrategy?.meta.id;
        return (
          <button
            key={s.meta.id}
            type="button"
            className={`player-chip ${isActive ? 'active' : ''}`}
            style={
              isActive
                ? {
                    borderColor: theme.accent,
                    backgroundColor: theme.soft,
                    color: theme.accent,
                  }
                : undefined
            }
            onClick={() => onSelectPlayer(s.meta.id)}
          >
            <span className="tag-dot" style={{ backgroundColor: theme.accent }} />
            {s.meta.name}
          </button>
        );
      })}
    </div>
  );

  const renderCurrentDecision = () => {
    if (!currentDecision) {
      return (
        <div className="inspector-empty">
          <p>当前尚未执行到 AI 决策步骤。</p>
          <p className="muted">点击顶部「播放」或「下一步」，即可查看 AI 的估值与决策过程。</p>
        </div>
      );
    }

    const pIdx = playerIndexById.get(currentDecision.playerId) ?? 0;
    const theme = getPlayerTheme(pIdx);
    const pName = playerNameById.get(currentDecision.playerId) ?? currentDecision.playerId;
    const { situation, judgment, risk, reason, intent, result, invalidReason } = currentDecision;

    const intentText =
      intent.type === 'bid'
        ? `出价 ${intent.amount}`
        : intent.type === 'pass'
          ? '放弃'
          : '格式异常';

    const resultText =
      result === 'bid'
        ? `成交有效出价 ${intent.type === 'bid' ? intent.amount : ''}`
        : result === 'invalid-pass'
          ? '无效出价（按放弃处理）'
          : '放弃本件商品';

    return (
      <div className="decision-detail">
        <div className="decision-actor" style={{ borderLeftColor: theme.accent }}>
          <div className="decision-actor-head">
            <span className="actor-name" style={{ color: theme.accent }}>
              {pName}
            </span>
            <span className={`result-badge result-${result}`}>
              {result === 'bid' ? '决定出价' : result === 'invalid-pass' ? '无效决策' : '选择放弃'}
            </span>
          </div>
          <span className="muted">事件 #{currentDecision.seq} · {situation.lotName}</span>
        </div>

        <section className="detail-block">
          <h4>当前局势</h4>
          <dl className="kv-grid">
            <div>
              <dt>参考价</dt>
              <dd className="num">{situation.referencePrice}</dd>
            </div>
            <div>
              <dt>当前最高价</dt>
              <dd className="num">
                {situation.highestPrice !== null
                  ? `${situation.highestPrice}（${
                      situation.highestBidderId
                        ? (playerNameById.get(situation.highestBidderId) ?? situation.highestBidderId)
                        : ''
                    }）`
                  : '暂无'}
              </dd>
            </div>
            <div>
              <dt>下一口价</dt>
              <dd className="num">{situation.nextPrice}</dd>
            </div>
            <div>
              <dt>我的资金</dt>
              <dd className="num">{situation.myCash}</dd>
            </div>
            <div>
              <dt>剩余商品数</dt>
              <dd className="num">{situation.lotsRemaining}</dd>
            </div>
            <div>
              <dt>本件已出价</dt>
              <dd className="num">{situation.myBidsOnLot} 次</dd>
            </div>
          </dl>
        </section>

        <section className="detail-block">
          <div className="block-title-row">
            <h4>估值与计算过程</h4>
            <strong className="num highlight-num">估值 {judgment.estimate}</strong>
          </div>
          <ul className="steps-list">
            {judgment.estimateSteps.map((step, i) => (
              <li key={`${step.label}-${i}`}>
                <div className="step-main">
                  <span className="step-label">{step.label}</span>
                  <span className="step-val num">{step.value}</span>
                </div>
                {step.detail && <div className="step-detail">{step.detail}</div>}
              </li>
            ))}
          </ul>
        </section>

        <section className="detail-block">
          <h4>出价上限与风险控制</h4>
          <dl className="kv-grid">
            <div>
              <dt>本步出价上限</dt>
              <dd className="num">{risk.cap}</dd>
            </div>
            <div>
              <dt>需保留资金</dt>
              <dd className="num">{risk.reserveCash}</dd>
            </div>
          </dl>
          <p className="risk-note">{risk.riskNote}</p>
        </section>

        <section className="detail-block">
          <div className="block-title-row">
            <h4>决策理由</h4>
            <span className="source-tag">由策略程序根据计算结果生成，比赛期间不调用模型</span>
          </div>
          <p className="reason-box">{reason}</p>
        </section>

        <section className="detail-block">
          <h4>意图与执行结果</h4>
          <div className="intent-result-row">
            <span>策略意图：{intentText}</span>
            <span>实际执行：{resultText}</span>
          </div>
          {invalidReason && <p className="error-text">无效原因：{invalidReason}</p>}
        </section>
      </div>
    );
  };

  const renderStrategyView = () => {
    if (!activeStrategy) {
      return <p className="muted">暂无策略信息</p>;
    }
    const idx = playerIndexById.get(activeStrategy.meta.id) ?? 0;
    const theme = getPlayerTheme(idx);

    return (
      <div className="strategy-view">
        {renderPlayerSwitcher()}

        <div className="strategy-header-card" style={{ borderLeftColor: theme.accent }}>
          <div className="strategy-title-row">
            <h3>{activeStrategy.meta.name}</h3>
            <span className="source-tag">{activeStrategy.meta.author}</span>
          </div>
          <p className="rationale-text">{activeStrategy.rationale}</p>
          <span className="muted">以上为赛前策略文件原文</span>
        </div>

        <section className="detail-block">
          <h4>核心参数</h4>
          <dl className="kv-grid">
            <div>
              <dt>出价上限比例</dt>
              <dd className="num">{activeStrategy.bidding.maxBidRatio}</dd>
            </div>
            <div>
              <dt>加价步数</dt>
              <dd className="num">{activeStrategy.bidding.jumpSteps} 步</dd>
            </div>
            <div>
              <dt>保留资金比例</dt>
              <dd className="num">{activeStrategy.reserve.ratio}</dd>
            </div>
            <div>
              <dt>解除保留时机</dt>
              <dd className="num">剩余 ≤ {activeStrategy.reserve.releaseAtItemsLeft} 件</dd>
            </div>
            <div>
              <dt>单件最多出价</dt>
              <dd className="num">{activeStrategy.risk.maxBidsPerLot} 次</dd>
            </div>
          </dl>
        </section>

        <section className="detail-block">
          <h4>类别估值与偏好</h4>
          <div className="factor-table">
            {Object.entries(activeStrategy.valuation.categoryFactor).map(([cat, val]) => {
              const pref =
                activeStrategy.preference.categoryInterest[
                  cat as keyof typeof activeStrategy.preference.categoryInterest
                ];
              return (
                <div key={cat} className="factor-row">
                  <span>{cat}</span>
                  <span className="num">估值 ×{val}</span>
                  <span className="num">偏好 ×{pref}</span>
                </div>
              );
            })}
          </div>
        </section>

        <section className="detail-block">
          <h4>局势调整规则（{activeStrategy.adaptations.length}）</h4>
          {activeStrategy.adaptations.length === 0 ? (
            <p className="muted">无局势调整规则</p>
          ) : (
            <ul className="adaptation-list">
              {activeStrategy.adaptations.map((adapt, i) => (
                <li key={i}>
                  <div className="adapt-note">{adapt.note}</div>
                  <div className="adapt-rule">{formatAdaptationText(adapt)}</div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    );
  };

  const renderHistoryView = () => {
    const targetId = activeStrategy?.meta.id;
    const lotNameById = new Map<string, string>();
    const first = events[0];
    if (first?.type === 'matchStarted') {
      for (const lot of first.lots) {
        lotNameById.set(lot.id, lot.name);
      }
    }

    const items: Array<{
      eventIndex: number;
      seq: number;
      kind: 'bid' | 'pass' | 'invalid-pass' | 'sold';
      title: string;
      detail: string;
      adapted: boolean;
    }> = [];

    for (let i = 0; i < events.length; i++) {
      const ev = events[i];
      if (ev.type === 'decided' && ev.decision.playerId === targetId) {
        const d = ev.decision;
        const adapted =
          d.reason.includes('触发局势调整') ||
          d.judgment.estimateSteps.some((s) => s.label.includes('局势调整'));
        const actionLabel =
          d.result === 'bid'
            ? `出价 ${d.intent.type === 'bid' ? d.intent.amount : ''}`
            : d.result === 'invalid-pass'
              ? '无效出价（按放弃处理）'
              : '放弃';
        items.push({
          eventIndex: i,
          seq: ev.seq,
          kind: d.result,
          title: `${d.situation.lotName} · ${actionLabel}`,
          detail: d.reason,
          adapted,
        });
      } else if (ev.type === 'lotSold' && ev.buyerId === targetId) {
        const lotName = lotNameById.get(ev.lotId) ?? ev.lotId;
        items.push({
          eventIndex: i,
          seq: ev.seq,
          kind: 'sold',
          title: `成交购得「${lotName}」`,
          detail: `成交价 ${ev.price}`,
          adapted: false,
        });
      }
    }

    return (
      <div className="history-view">
        {renderPlayerSwitcher()}
        <p className="muted history-hint">
          展示 {activeStrategy?.meta.name ?? ''} 在整场比赛中的出价、放弃、成交与策略调整，点击可跳转。
        </p>

        {items.length === 0 ? (
          <p className="muted">该 AI 暂无决策记录</p>
        ) : (
          <ul className="history-list">
            {items.map((item) => {
              const isCurrent = item.eventIndex === currentIndex;
              const isFuture = item.eventIndex > currentIndex;
              return (
                <li key={`${item.seq}-${item.kind}`}>
                  <button
                    type="button"
                    className={`history-item ${isCurrent ? 'current' : ''} ${
                      isFuture ? 'future' : ''
                    }`}
                    onClick={() => onSeek(item.eventIndex)}
                  >
                    <div className="history-item-head">
                      <span className="num muted">#{item.seq}</span>
                      <strong className={`history-title kind-${item.kind}`}>{item.title}</strong>
                      {item.adapted && <span className="adapt-badge">策略调整</span>}
                    </div>
                    <p className="history-detail">{item.detail}</p>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    );
  };

  return (
    <aside className="panel decision-inspector" aria-label="决策展示">
      <div className="inspector-tabs" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'decision'}
          className={`tab-btn ${activeTab === 'decision' ? 'active' : ''}`}
          onClick={() => setActiveTab('decision')}
        >
          当前决策
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'strategy'}
          className={`tab-btn ${activeTab === 'strategy' ? 'active' : ''}`}
          onClick={() => setActiveTab('strategy')}
        >
          赛前策略说明
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'history'}
          className={`tab-btn ${activeTab === 'history' ? 'active' : ''}`}
          onClick={() => setActiveTab('history')}
        >
          决策历史
        </button>
      </div>

      <div className="inspector-body">
        {activeTab === 'decision' && renderCurrentDecision()}
        {activeTab === 'strategy' && renderStrategyView()}
        {activeTab === 'history' && renderHistoryView()}
      </div>
    </aside>
  );
}
