import { PLAYBACK_SPEEDS, type PlaybackSpeed } from '../playback';

interface TopBarProps {
  lotLabel: string;
  currentIndex: number;
  totalEvents: number;
  isPlaying: boolean;
  isAtEnd: boolean;
  speed: PlaybackSpeed;
  onTogglePlay: () => void;
  onReplay: () => void;
  onPrev: () => void;
  onNext: () => void;
  onChangeSpeed: (speed: PlaybackSpeed) => void;
  onJumpToEnd: () => void;
}

export function TopBar({
  lotLabel,
  currentIndex,
  totalEvents,
  isPlaying,
  isAtEnd,
  speed,
  onTogglePlay,
  onReplay,
  onPrev,
  onNext,
  onChangeSpeed,
  onJumpToEnd,
}: TopBarProps) {
  const progressPercent = totalEvents > 1 ? Math.round((currentIndex / (totalEvents - 1)) * 100) : 0;

  return (
    <header className="topbar">
      <div className="topbar-brand">
        <span className="brand-badge">AI 竞技场</span>
        <span className="brand-title">拍卖竞技场 · 观战席</span>
      </div>

      <div className="topbar-status">
        <span className="topbar-lot">{lotLabel}</span>
        <span className="topbar-progress-text">
          事件 {totalEvents > 0 ? currentIndex + 1 : 0} / {totalEvents}（{progressPercent}%）
        </span>
      </div>

      <div className="topbar-controls">
        <button
          type="button"
          className="btn btn-secondary"
          onClick={onPrev}
          disabled={currentIndex <= 0}
          title="上一步"
        >
          上一步
        </button>

        {isAtEnd ? (
          <button type="button" className="btn btn-primary" onClick={onReplay}>
            重新回放
          </button>
        ) : (
          <button
            type="button"
            className="btn btn-primary"
            onClick={onTogglePlay}
            disabled={totalEvents <= 1}
          >
            {isPlaying ? '暂停' : '播放'}
          </button>
        )}

        <button
          type="button"
          className="btn btn-secondary"
          onClick={onNext}
          disabled={totalEvents === 0 || isAtEnd}
          title="下一步"
        >
          下一步
        </button>

        <div className="speed-group" role="group" aria-label="播放速度">
          {PLAYBACK_SPEEDS.map((item) => (
            <button
              key={item}
              type="button"
              className={`speed-btn ${speed === item ? 'active' : ''}`}
              onClick={() => onChangeSpeed(item)}
            >
              {item}x
            </button>
          ))}
        </div>

        <button
          type="button"
          className="btn btn-accent"
          onClick={onJumpToEnd}
          disabled={totalEvents === 0 || isAtEnd}
        >
          直接看结果
        </button>
      </div>
    </header>
  );
}
