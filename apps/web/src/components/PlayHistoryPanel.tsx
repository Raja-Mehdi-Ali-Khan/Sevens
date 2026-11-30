import { formatRank, formatSuit } from "../lib/cards";
import type { Seat } from "@cardgame/engine";
import type { LobbyMessage } from "../net/client";
import type { MoveHistoryEntry } from "../state/gameState";

interface PlayHistoryPanelProps {
  entries: MoveHistoryEntry[];
  lobby: LobbyMessage | null;
  round: number;
  onClose: () => void;
}

export function PlayHistoryPanel({ entries, lobby, round, onClose }: PlayHistoryPanelProps) {
  const getPlayerName = (seat: Seat): string =>
    lobby?.players.find((player) => player.seat === seat)?.name ?? `Seat ${seat + 1}`;

  return (
    <div
      className="absolute inset-0 z-50 flex items-center justify-center bg-black/65 p-4"
      onClick={onClose}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="play-history-title"
        className="theme-panel w-full max-w-md h-[min(80dvh,640px)] overflow-hidden rounded-2xl border shadow-2xl flex flex-col"
        onClick={(event) => event.stopPropagation()}
      >
        <header className="flex items-center justify-between gap-3 border-b border-[var(--edge)] px-4 py-3">
          <div>
            <h2 id="play-history-title" className="text-base font-bold text-[var(--acc)]">
              Round {round} history
            </h2>
            <p className="text-xs text-[var(--mut)]">{entries.length} moves this round</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="theme-button-secondary flex min-h-11 min-w-11 items-center justify-center rounded-full text-lg"
            aria-label="Close play history"
          >
            &times;
          </button>
        </header>

        <div className="play-history-scroll min-h-0 flex-1 overflow-y-auto p-3">
          {entries.length === 0 ? (
            <p className="py-8 text-center text-sm text-[var(--mut)]">
              Moves will appear here as the game is played.
            </p>
          ) : (
            <ol className="flex flex-col gap-1">
              {[...entries].reverse().map((entry) => (
                <li
                  key={entry.id}
                  className="theme-panel-soft flex items-center justify-between gap-3 rounded-lg border px-3 py-2 text-sm"
                >
                  <span className="min-w-0 truncate">
                    <span className="font-semibold">{getPlayerName(entry.event.seat)}</span>
                    {entry.event.type === "card_played" ? (
                      <>
                        <span className="text-[var(--mut)]"> played </span>
                        <span className="font-bold text-[var(--acc)]">
                          {formatRank(entry.event.card.rank)}
                          <span className="ml-0.5 text-lg leading-none">{formatSuit(entry.event.card.suit)}</span>
                        </span>
                      </>
                    ) : (
                      <span className="text-[var(--mut)]"> had no playable card</span>
                    )}
                  </span>
                  {entry.event.type === "card_played" && entry.event.auto && (
                    <span className="theme-bot-tag shrink-0">AUTO</span>
                  )}
                  <span className="shrink-0 text-[10px] text-[var(--mut)]">#{entry.id}</span>
                </li>
              ))}
            </ol>
          )}
        </div>
      </section>
    </div>
  );
}
