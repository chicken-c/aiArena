import { useEffect, useMemo, useRef, useState } from 'react';
import type { MatchEvent } from '../../engine/types';
import type { PublicPlayerInfo } from '../../server/store';
import { computeRankChangesByEvent, getPlayerTheme } from '../playback';

interface TimelineProps {
  events: readonly MatchEvent[];
  currentIndex: number;
  players: readonly PublicPlayerInfo[];
  playerIndexById: ReadonlyMap<string, number>;
  playerNameById: ReadonlyMap<string, string>;
  onSeek: (index: number) => void;
}

export function Timeline({
  events,
  currentIndex,
  players,
  playerIndexById,
  playerNameById,
  onSeek,
}: TimelineProps) {
  const [filterPlayerId, setFilterPlayerId] = useState<string>('all');
  const activeItemRef = useRef<HTMLButtonElement | null>(null);

  const lotNameById = useMemo(() => {
    const map = new Map<string, string>();
    const first = events[0];
    if (first?.type === 'matchStarted') {
      for (const lot of first.lots) {
        map.set(lot.id, lot.name);
      }
    }
    return map;
  }, [events]);

  const rankChangesByEvent = useMemo(() => computeRankChangesByEvent(events), [events]);

  useEffect(() => {
    activeItemRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
  }, [currentIndex]);

  const visibleEvents = useMemo(() => {
    const list: Array<{ index: number; event: MatchEvent }> = [];
    for (let i = 0; i < events.length; i++) {
      const ev = events[i];
      if (filterPlayerId === 'all') {
        list.push({ index: i, event: ev });
        continue;
      }
      if (ev.type === 'decided' && ev.decision.playerId === filterPlayerId) {
        list.push({ index: i, event: ev });
      } else if (ev.type === 'lotSold' && ev.buyerId === filterPlayerId) {
        list.push({ index: i, event: ev });
      } else if (ev.type === 'lotOpened' && ev.firstPlayerId === filterPlayerId) {
        list.push({ index: i, event: ev });
      } else if (
        rankChangesByEvent.get(i)?.some((rc) => rc.playerId === filterPlayerId)
      ) {
        list.push({ index: i, event: ev });
      }
    }
    return list;
  }, [events, filterPlayerId, rankChangesByEvent]);

  const describeEvent = (ev: MatchEvent): { actorId?: string; text: string; kind: string } => {
    switch (ev.type) {
      case 'matchStarted':
        return { text: `比赛开始：${ev.players.length} 位 AI，共 ${ev.lots.length} 件商品`, kind: 'system' };
      case 'lotOpened':
        return {
          actorId: ev.firstPlayerId,
          text: `开拍第 ${ev.lotIndex} 件「${ev.lot.name}」（起拍 ${ev.lot.openingPrice}，先手 ${
            playerNameById.get(ev.firstPlayerId) ?? ev.firstPlayerId
          }）`,
          kind: 'opened',
        };
      case 'decided': {
        const d = ev.decision;
        const name = playerNameById.get(d.playerId) ?? d.playerId;
        if (d.result === 'bid') {
          const amount = d.intent.type === 'bid' ? d.intent.amount : '';
          return {
            actorId: d.playerId,
            text: `${name} 在「${d.situation.lotName}」出价 ${amount}`,
            kind: 'bid',
          };
        }
        if (d.result === 'invalid-pass') {
          return {
            actorId: d.playerId,
            text: `${name} 在「${d.situation.lotName}」出价无效（按放弃处理）`,
            kind: 'invalid',
          };
        }
        return {
          actorId: d.playerId,
          text: `${name} 放弃「${d.situation.lotName}」`,
          kind: 'pass',
        };
      }
      case 'lotSold': {
        const buyer = playerNameById.get(ev.buyerId) ?? ev.buyerId;
        const lotName = lotNameById.get(ev.lotId) ?? ev.lotId;
        return {
          actorId: ev.buyerId,
          text: `成交：${buyer} 以 ${ev.price} 拍下「${lotName}」`,
          kind: 'sold',
        };
      }
      case 'lotUnsold': {
        const lotName = lotNameById.get(ev.lotId) ?? ev.lotId;
        return { text: `流拍：「${lotName}」无人出价`, kind: 'unsold' };
      }
      case 'matchEnded':
        return { text: '比赛结束，全部商品拍卖完成', kind: 'system' };
    }
  };

  return (
    <footer className="panel timeline-panel" aria-label="比赛事件时间线">
      <div className="timeline-header">
        <div className="timeline-title-wrap">
          <h2>比赛时间线</h2>
          <span className="panel-subtitle">共 {visibleEvents.length} 条记录，点击任意一条跳转</span>
        </div>

        <div className="timeline-filters" role="group" aria-label="按 AI 筛选时间线">
          <button
            type="button"
            className={`filter-btn ${filterPlayerId === 'all' ? 'active' : ''}`}
            onClick={() => setFilterPlayerId('all')}
          >
            全部
          </button>
          {players.map((p, idx) => {
            const theme = getPlayerTheme(idx);
            const active = filterPlayerId === p.id;
            return (
              <button
                key={p.id}
                type="button"
                className={`filter-btn ${active ? 'active' : ''}`}
                style={
                  active
                    ? {
                        borderColor: theme.accent,
                        backgroundColor: theme.soft,
                        color: theme.accent,
                      }
                    : undefined
                }
                onClick={() => setFilterPlayerId(p.id)}
              >
                <span className="tag-dot" style={{ backgroundColor: theme.accent }} />
                {p.name}
              </button>
            );
          })}
        </div>
      </div>

      <div className="timeline-list-wrap">
        <ul className="timeline-list">
          {visibleEvents.map(({ index, event }) => {
            const isCurrent = index === currentIndex;
            const info = describeEvent(event);
            const rankChanges = rankChangesByEvent.get(index);
            const actorTheme =
              info.actorId !== undefined
                ? getPlayerTheme(playerIndexById.get(info.actorId) ?? 0)
                : null;

            return (
              <li key={event.seq}>
                <button
                  ref={isCurrent ? activeItemRef : undefined}
                  type="button"
                  className={`timeline-item kind-${info.kind} ${isCurrent ? 'current' : ''}`}
                  onClick={() => onSeek(index)}
                >
                  <span className="tl-seq num">#{event.seq}</span>
                  {actorTheme && (
                    <span
                      className="tag-dot"
                      style={{ backgroundColor: actorTheme.accent }}
                      aria-hidden="true"
                    />
                  )}
                  <span className="tl-text">{info.text}</span>
                  {rankChanges && (
                    <span className="tl-rank-changes">
                      {rankChanges
                        .map(
                          (rc) =>
                            `${playerNameById.get(rc.playerId) ?? rc.playerId} ${rc.fromRank}→${rc.toRank}`,
                        )
                        .join('，')}
                    </span>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </footer>
  );
}
