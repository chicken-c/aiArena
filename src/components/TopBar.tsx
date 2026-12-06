import { PLAYBACK_SPEEDS, type PlaybackSpeed } from '../playback';

export type ArenaViewMode = '3d' | 'data';

interface TopBarProps {
  lotLabel: string;
  currentIndex: number;
  totalEvents: number;
  isPlaying: boolean;
  isAtEnd: boolean;
  speed: PlaybackSpeed;
  sfxEnabled: boolean;
  ttsEnabled: boolean;
  volume: number;
  viewMode: ArenaViewMode;
  onTogglePlay: () => void;
  onReplay: () => void;
  onPrev: () => void;
  onNext: () => void;
  onChangeSpeed: (speed: PlaybackSpeed) => void;
  onJumpToEnd: () => void;
  onToggleSfx: () => void;
  onToggleTts: () => void;
  onChangeVolume: (volume: number) => void;
  onResetCamera: () => void;
  onChangeViewMode: (mode: ArenaViewMode) => void;
}

export function TopBar({
  lotLabel,
  currentIndex,
  totalEvents,
  isPlaying,
  isAtEnd,
  speed,
  sfxEnabled,
  ttsEnabled,
  volume,
  viewMode,
  onTogglePlay,
  onReplay,
  onPrev,
  onNext,
  onChangeSpeed,
  onJumpToEnd,
  onToggleSfx,
  onToggleTts,
  onChangeVolume,
  onResetCamera,
  onChangeViewMode,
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

        <div className="audio-controls" role="group" aria-label="声音控制">
          <button
            type="button"
            className={`btn btn-audio ${sfxEnabled ? 'active' : ''}`}
            onClick={onToggleSfx}
            aria-pressed={sfxEnabled}
            title={sfxEnabled ? '关闭拍卖音效' : '开启拍卖音效'}
          >
            {sfxEnabled ? '音效开' : '音效关'}
          </button>

          <button
            type="button"
            className={`btn btn-audio ${ttsEnabled ? 'active' : ''}`}
            onClick={onToggleTts}
            aria-pressed={ttsEnabled}
            title={ttsEnabled ? '关闭中文解说' : '开启中文解说'}
          >
            {ttsEnabled ? '解说开' : '解说关'}
          </button>

          <label className="volume-control" title={`音量 ${Math.round(volume * 100)}%`}>
            <span className="volume-label">音量</span>
            <input
              type="range"
              min={0}
              max={100}
              value={Math.round(volume * 100)}
              onChange={(e) => onChangeVolume(Number(e.target.value) / 100)}
              aria-label="音量滑块"
            />
          </label>
        </div>

        {viewMode === '3d' && (
          <button
            type="button"
            className="btn btn-secondary"
            onClick={onResetCamera}
            title="恢复自动导播视角"
          >
            重置视角
          </button>
        )}

        <div className="view-switch" role="group" aria-label="视图切换">
          <button
            type="button"
            className={`speed-btn ${viewMode === '3d' ? 'active' : ''}`}
            onClick={() => onChangeViewMode('3d')}
          >
            3D 现场
          </button>
          <button
            type="button"
            className={`speed-btn ${viewMode === 'data' ? 'active' : ''}`}
            onClick={() => onChangeViewMode('data')}
          >
            数据视图
          </button>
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
