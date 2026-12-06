import { useEffect, useRef, useState } from 'react';
import { AuctionHallController, type HallProjectionFrame } from '../scene/auctionHall';
import type { AuctionSceneState } from '../scene/auctionSceneState';

interface AuctionHall3DProps {
  sceneState: AuctionSceneState;
  resetCameraSignal?: number;
  selectedPlayerId?: string | null;
  onSelectPlayer?: (playerId: string) => void;
}

export function AuctionHall3D({
  sceneState,
  resetCameraSignal = 0,
  selectedPlayerId,
  onSelectPlayer,
}: AuctionHall3DProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const controllerRef = useRef<AuctionHallController | null>(null);
  const exhibitElRef = useRef<HTMLDivElement | null>(null);
  const seatElRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const [webglError, setWebglError] = useState<string | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) {
      return;
    }

    let controller: AuctionHallController | null = null;
    try {
      controller = new AuctionHallController(container, {
        onProjectionUpdate: (frame: HallProjectionFrame) => {
          const exEl = exhibitElRef.current;
          if (exEl) {
            if (frame.exhibitAnchor.visible) {
              exEl.style.opacity = '1';
              exEl.style.transform = `translate3d(${frame.exhibitAnchor.x.toFixed(1)}px, ${frame.exhibitAnchor.y.toFixed(1)}px, 0) translate(-50%, -100%)`;
            } else {
              exEl.style.opacity = '0';
            }
          }

          frame.seatAnchors.forEach((anchor, idx) => {
            const seatEl = seatElRefs.current[idx];
            if (!seatEl) {
              return;
            }
            if (anchor.visible) {
              seatEl.style.opacity = '1';
              seatEl.style.transform = `translate3d(${anchor.x.toFixed(1)}px, ${anchor.y.toFixed(1)}px, 0) translate(-50%, -100%)`;
            } else {
              seatEl.style.opacity = '0';
            }
          });
        },
      });
      controllerRef.current = controller;
      controller.updateState(sceneState);
      setWebglError(null);
    } catch (error) {
      setWebglError(error instanceof Error ? error.message : '当前浏览器不支持 WebGL 3D 渲染');
    }

    return () => {
      controller?.dispose();
      controllerRef.current = null;
    };
    // 仅在挂载/卸载时初始化 WebGL 场景
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    controllerRef.current?.updateState(sceneState);
  }, [sceneState]);

  useEffect(() => {
    if (resetCameraSignal > 0) {
      controllerRef.current?.resetCamera();
    }
  }, [resetCameraSignal]);

  if (webglError) {
    return (
      <div className="hall-3d-fallback">
        <div className="hall-3d-fallback-card">
          <h3>无法启动 3D 拍卖厅</h3>
          <p>{webglError}</p>
          <p className="muted">请切换至「数据视图」继续观战。</p>
        </div>
      </div>
    );
  }

  return (
    <div className="hall-3d-root">
      <div ref={containerRef} className="hall-3d-canvas" />

      <div className="hall-3d-overlay" aria-hidden={false}>
        {sceneState.activeLot && (
          <div ref={exhibitElRef} className="hall-exhibit-tag">
            <span className="hall-exhibit-name">{sceneState.activeLot.name}</span>
            <span className="hall-exhibit-price num">
              {sceneState.highestPrice !== null
                ? `当前最高 ¥${sceneState.highestPrice.toLocaleString('zh-CN')}`
                : `起拍 ¥${sceneState.activeLot.openingPrice.toLocaleString('zh-CN')}`}
            </span>
          </div>
        )}

        {sceneState.seats.map((seat, idx) => (
          <button
            key={seat.playerId}
            ref={(el) => {
              seatElRefs.current[idx] = el;
            }}
            type="button"
            className={`hall-seat-tag ${seat.isLeading ? 'leading' : ''} ${seat.isDimmed ? 'dimmed' : ''} ${selectedPlayerId === seat.playerId ? 'selected' : ''}`}
            style={{ borderColor: seat.colorHex }}
            onClick={() => onSelectPlayer?.(seat.playerId)}
          >
            {seat.bubbleText && (
              <span className={`hall-seat-bubble tone-${seat.bubbleTone ?? 'muted'}`}>
                {seat.bubbleText}
              </span>
            )}
            <span className="hall-seat-plate">
              <span className="hall-seat-dot" style={{ backgroundColor: seat.colorHex }} />
              <span className="hall-seat-name">{seat.name}</span>
              <span className="hall-seat-rank">#{seat.rank}</span>
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}
