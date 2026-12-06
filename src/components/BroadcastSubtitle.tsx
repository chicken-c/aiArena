import { shouldSpeakAtSpeed, type BroadcastSubtitleCue } from '../audio/narrationScript';
import { getPlayerTheme, type PlaybackSpeed } from '../playback';

interface BroadcastSubtitleProps {
  cue: BroadcastSubtitleCue | null;
  playerIndexById: ReadonlyMap<string, number>;
  speed: PlaybackSpeed;
  ttsEnabled: boolean;
  isPlaying: boolean;
}

export function BroadcastSubtitle({
  cue,
  playerIndexById,
  speed,
  ttsEnabled,
  isPlaying,
}: BroadcastSubtitleProps) {
  if (!cue) {
    return null;
  }

  const speakerIndex =
    cue.speakerId !== undefined ? playerIndexById.get(cue.speakerId) : undefined;
  const speakerTheme = speakerIndex !== undefined ? getPlayerTheme(speakerIndex) : null;
  const highSpeedMuted = ttsEnabled && isPlaying && !shouldSpeakAtSpeed(speed);

  return (
    <section
      className={`broadcast-subtitle tone-${cue.tone}`}
      aria-live="polite"
      aria-label="实时解说字幕"
    >
      <div className="subtitle-main">
        <span
          className="subtitle-badge"
          style={
            speakerTheme
              ? {
                  backgroundColor: speakerTheme.soft,
                  color: speakerTheme.accent,
                  borderColor: speakerTheme.accent,
                }
              : undefined
          }
        >
          {cue.badge}
        </span>

        <div className="subtitle-copy">
          <div className="subtitle-headline">{cue.headline}</div>
          <div className="subtitle-detail">{cue.detail}</div>
        </div>
      </div>

      <div className="subtitle-meta">
        {highSpeedMuted ? (
          <span className="subtitle-chip muted-chip">{speed}x 高倍速 · 仅播音效与字幕</span>
        ) : ttsEnabled ? (
          <span className="subtitle-chip">解说已开启 · 理由由策略程序计算生成</span>
        ) : (
          <span className="subtitle-chip muted-chip">语音已静音 · 理由由策略程序计算生成</span>
        )}
      </div>
    </section>
  );
}
