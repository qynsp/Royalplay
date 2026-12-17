import { useMemo } from 'react';
import { Star } from 'lucide-react';
import {
  getTokenBoardCoord,
  OUTER_TRACK_COORDS,
  SAFE_TRACK_INDICES,
  type LudoColor,
  type LudoGameState,
} from '../../shared/ludo';

interface LudoBoardProps {
  state: LudoGameState;
  currentUserId: number;
  onSelectToken: (tokenIndex: number) => void;
}

const COLOR_STYLES: Record<LudoColor, { bg: string; ring: string; cell: string; text: string }> = {
  red: {
    bg: 'bg-rose-500',
    ring: 'ring-rose-300',
    cell: 'bg-rose-500/25 border-rose-400/40',
    text: 'text-rose-300',
  },
  green: {
    bg: 'bg-emerald-500',
    ring: 'ring-emerald-300',
    cell: 'bg-emerald-500/25 border-emerald-400/40',
    text: 'text-emerald-300',
  },
  yellow: {
    bg: 'bg-amber-400',
    ring: 'ring-amber-200',
    cell: 'bg-amber-400/25 border-amber-300/40',
    text: 'text-amber-300',
  },
  blue: {
    bg: 'bg-sky-500',
    ring: 'ring-sky-300',
    cell: 'bg-sky-500/25 border-sky-400/40',
    text: 'text-sky-300',
  },
};

function getTrackCellColor(row: number, col: number): LudoColor | null {
  if (row === 6 && col === 1) return 'red';
  if (row === 7 && col >= 1 && col <= 5) return 'red';
  if (row === 1 && col === 8) return 'green';
  if (col === 7 && row >= 1 && row <= 5) return 'green';
  if (row === 8 && col === 13) return 'yellow';
  if (row === 7 && col >= 9 && col <= 13) return 'yellow';
  if (row === 13 && col === 6) return 'blue';
  if (col === 7 && row >= 9 && row <= 13) return 'blue';
  return null;
}

function isSafeStarCell(row: number, col: number): boolean {
  for (const idx of SAFE_TRACK_INDICES) {
    const c = OUTER_TRACK_COORDS[idx];
    if (c && c.row === row && c.col === col) return true;
  }
  return false;
}

export function LudoBoard({ state, currentUserId, onSelectToken }: LudoBoardProps) {
  const isMyMovePhase =
    state.phase === 'waiting_move' && state.currentTurnUserId === currentUserId;
  const validSet = useMemo(() => new Set(state.validTokenIndices), [state.validTokenIndices]);

  // Flatten tokens and compute micro-offsets for stacked tokens sharing a coordinate
  const renderedTokens = useMemo(() => {
    const groups = new Map<string, Array<{ userId: number; color: LudoColor; tokenIndex: number; row: number; col: number }>>();

    for (const player of state.players) {
      if (player.forfeited) continue;
      player.tokens.forEach((progress, tokenIndex) => {
        const coord = getTokenBoardCoord(player.color, tokenIndex, progress);
        const key = `${coord.row.toFixed(1)}:${coord.col.toFixed(1)}`;
        const arr = groups.get(key) ?? [];
        arr.push({ userId: player.userId, color: player.color, tokenIndex, row: coord.row, col: coord.col });
        groups.set(key, arr);
      });
    }

    const items: Array<{
      key: string;
      userId: number;
      color: LudoColor;
      tokenIndex: number;
      topPct: number;
      leftPct: number;
      selectable: boolean;
    }> = [];

    groups.forEach((group) => {
      group.forEach((item, idx) => {
        const spread = group.length > 1 ? 0.14 : 0;
        const angle = (idx / Math.max(1, group.length)) * Math.PI * 2;
        const offsetRow = Math.sin(angle) * spread;
        const offsetCol = Math.cos(angle) * spread;
        items.push({
          key: `${item.color}-${item.tokenIndex}`,
          userId: item.userId,
          color: item.color,
          tokenIndex: item.tokenIndex,
          topPct: ((item.row + 0.5 + offsetRow) / 15) * 100,
          leftPct: ((item.col + 0.5 + offsetCol) / 15) * 100,
          selectable: isMyMovePhase && item.userId === currentUserId && validSet.has(item.tokenIndex),
        });
      });
    });

    return items;
  }, [currentUserId, isMyMovePhase, state.players, validSet]);

  return (
    <div className="relative mx-auto aspect-square w-full max-w-[460px] overflow-hidden rounded-2xl border border-white/15 bg-[#0f1624] p-1 shadow-2xl">
      <div className="relative grid h-full w-full grid-cols-15 grid-rows-15 gap-[1px] bg-white/10">
        {Array.from({ length: 15 }).map((_, row) =>
          Array.from({ length: 15 }).map((__, col) => {
            // Skip cells covered by the 4 6x6 yards or 3x3 center goal
            const inRedYard = row < 6 && col < 6;
            const inGreenYard = row < 6 && col > 8;
            const inBlueYard = row > 8 && col < 6;
            const inYellowYard = row > 8 && col > 8;
            const inCenter = row >= 6 && row <= 8 && col >= 6 && col <= 8;

            if (inRedYard || inGreenYard || inBlueYard || inYellowYard || inCenter) {
              return <div key={`${row}-${col}`} className="bg-transparent" />;
            }

            const trackColor = getTrackCellColor(row, col);
            const star = isSafeStarCell(row, col);
            const bgClass = trackColor ? COLOR_STYLES[trackColor].cell : 'bg-[#172034]';

            return (
              <div
                key={`${row}-${col}`}
                className={`flex items-center justify-center border border-white/5 ${bgClass}`}
              >
                {star && <Star className="h-2.5 w-2.5 text-amber-300/80" />}
              </div>
            );
          })
        )}

        {/* 4 Corner Yards */}
        <div className="pointer-events-none absolute top-0 left-0 h-[40%] w-[40%] rounded-tl-xl border-4 border-rose-500/80 bg-rose-950/70 p-3">
          <div className="grid h-full w-full grid-cols-2 grid-rows-2 gap-2 rounded-xl bg-[#0e1421]/85 p-2.5">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="rounded-full border border-rose-400/35 bg-rose-500/10" />
            ))}
          </div>
        </div>

        <div className="pointer-events-none absolute top-0 right-0 h-[40%] w-[40%] rounded-tr-xl border-4 border-emerald-500/80 bg-emerald-950/70 p-3">
          <div className="grid h-full w-full grid-cols-2 grid-rows-2 gap-2 rounded-xl bg-[#0e1421]/85 p-2.5">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="rounded-full border border-emerald-400/35 bg-emerald-500/10" />
            ))}
          </div>
        </div>

        <div className="pointer-events-none absolute bottom-0 left-0 h-[40%] w-[40%] rounded-bl-xl border-4 border-sky-500/80 bg-sky-950/70 p-3">
          <div className="grid h-full w-full grid-cols-2 grid-rows-2 gap-2 rounded-xl bg-[#0e1421]/85 p-2.5">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="rounded-full border border-sky-400/35 bg-sky-500/10" />
            ))}
          </div>
        </div>

        <div className="pointer-events-none absolute right-0 bottom-0 h-[40%] w-[40%] rounded-br-xl border-4 border-amber-400/80 bg-amber-950/70 p-3">
          <div className="grid h-full w-full grid-cols-2 grid-rows-2 gap-2 rounded-xl bg-[#0e1421]/85 p-2.5">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="rounded-full border border-amber-300/35 bg-amber-400/10" />
            ))}
          </div>
        </div>

        {/* Center Finish Home Crown */}
        <div
          className="pointer-events-none absolute top-[40%] left-[40%] flex h-[20%] w-[20%] items-center justify-center border border-amber-400/40"
          style={{
            background:
              'conic-gradient(from -45deg, rgba(16,185,129,0.55) 0deg 90deg, rgba(251,191,36,0.55) 90deg 180deg, rgba(14,165,233,0.55) 180deg 270deg, rgba(244,63,94,0.55) 270deg 360deg)',
          }}
        >
          <span className="rounded-md bg-[#0a0d14]/85 px-1.5 py-0.5 text-[9px] font-bold tracking-wider text-amber-300">
            HOME
          </span>
        </div>

        {/* Live Tokens */}
        {renderedTokens.map((t) => {
          const style = COLOR_STYLES[t.color];
          return (
            <button
              key={t.key}
              type="button"
              disabled={!t.selectable}
              onClick={() => t.selectable && onSelectToken(t.tokenIndex)}
              style={{
                top: `${t.topPct}%`,
                left: `${t.leftPct}%`,
                transform: 'translate(-50%, -50%)',
              }}
              className={`absolute z-10 flex h-[5.8%] w-[5.8%] min-h-[20px] min-w-[20px] items-center justify-center rounded-full border-2 border-white shadow-md transition-all duration-200 ${
                style.bg
              } ${
                t.selectable
                  ? `cursor-pointer scale-115 ring-4 ${style.ring} animate-bounce`
                  : 'cursor-default'
              }`}
              aria-label={`${t.color} token ${t.tokenIndex + 1}`}
            >
              <span className="h-1.5 w-1.5 rounded-full bg-white/85" />
            </button>
          );
        })}
      </div>
    </div>
  );
}
