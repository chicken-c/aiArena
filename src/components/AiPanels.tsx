import type { LotPublic, PlayerSnapshot } from '../../engine/types';
import type { PublicPlayerInfo } from '../../server/store';
import { getPlayerTheme, PLAYER_STATUS_LABELS } from '../playback';

interface AiPanelsProps {
  players: readonly PlayerSnapshot[];
  playerInfos: readonly PublicPlayerInfo[];
  lotsById: ReadonlyMap<string, LotPublic>;
  selectedPlayerId: string | null;
  onSelectPlayer: (playerId: string) => void;
}

export function AiPanels({
  players,
  playerInfos,
  lotsById,
  selectedPlayerId,
  onSelectPlayer,
}: AiPanelsProps) {
  const infoById = new Map(playerInfos.map((info) => [info.id, info]));

  return (
    <aside className="panel ai-panels" aria-label="AI 参赛面板">
      <div className="panel-header">
        <h2>参赛 AI</h2>
        <span className="panel-subtitle">名次按参考价计算（临时排名）</span>
      </div>

      <div className="ai-card-list">
        {players.map((player, index) => {
          const theme = getPlayerTheme(index);
          const info = infoById.get(player.id);
          const isSelected = selectedPlayerId === player.id;

          return (
            <button
              key={player.id}
              type="button"
              className={`ai-card ${isSelected ? 'selected' : ''} status-${player.status}`}
              style={{
                borderLeftColor: theme.accent,
                backgroundColor: isSelected ? theme.soft : undefined,
              }}
              onClick={() => onSelectPlayer(player.id)}
            >
              <div className="ai-card-top">
                <div className="ai-identity">
                  <span
                    className="ai-color-dot"
                    style={{ backgroundColor: theme.accent }}
                    aria-hidden="true"
                  />
                  <div className="ai-name-wrap">
                    <span className="ai-name">{player.name}</span>
                    <span className="ai-author">{info?.author ?? '未知来源'}</span>
                  </div>
                </div>
                <span className="ai-rank-badge" title="按参考价计算的临时排名">
                  第 {player.rank} 名
                </span>
              </div>

              <div className="ai-status-row">
                <span className={`status-pill pill-${player.status}`}>
                  {PLAYER_STATUS_LABELS[player.status]}
                </span>
                <span className="ai-rank-note">临时排名（参考价口径）</span>
              </div>

              <dl className="ai-metrics">
                <div>
                  <dt>可用现金</dt>
                  <dd className="num">{player.cash}</dd>
                </div>
                <div>
                  <dt>冻结金额</dt>
                  <dd className="num">{player.frozen}</dd>
                </div>
                <div>
                  <dt>累计支出</dt>
                  <dd className="num">{player.spent}</dd>
                </div>
                <div>
                  <dt>自估资产</dt>
                  <dd className="num">{player.selfEstimatedAssets}</dd>
                </div>
              </dl>

              <div className="ai-purchased">
                <span className="ai-purchased-label">
                  已购商品（{player.purchasedLotIds.length}）：
                </span>
                {player.purchasedLotIds.length === 0 ? (
                  <span className="ai-purchased-empty">暂无</span>
                ) : (
                  <ul className="ai-purchased-list">
                    {player.purchasedLotIds.map((lotId) => (
                      <li key={lotId}>{lotsById.get(lotId)?.name ?? lotId}</li>
                    ))}
                  </ul>
                )}
              </div>
            </button>
          );
        })}
      </div>
    </aside>
  );
}
