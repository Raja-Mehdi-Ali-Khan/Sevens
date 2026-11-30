import type { PlayerView, Seat } from "@cardgame/engine";
import type { LobbyMessage } from "../net/client";

interface GameOverScreenProps {
  view: PlayerView;
  lobby: LobbyMessage | null;
  onBackToHome: () => void;
}

export function GameOverScreen({
  view,
  lobby,
  onBackToHome,
}: GameOverScreenProps) {
  const getPlayerName = (seat: Seat): string => {
    return lobby?.players.find((p) => p.seat === seat)?.name ?? `Seat ${seat + 1}`;
  };

  const winners = view.winners ?? [];
  const winnerNames = winners.map((seat) => getPlayerName(seat));
  const seats: Seat[] = [0, 1, 2, 3];
  const rankedSeats = [...seats].sort((a, b) => (view.totals[a] ?? 0) - (view.totals[b] ?? 0));

  return (
    <div className="game-over-screen min-h-[100dvh] bg-transparent flex flex-col items-center justify-center p-4 safe-top safe-bottom select-none">
      <section className="game-over-panel theme-panel max-w-md w-full rounded-2xl p-4 sm:p-6 my-auto">
        <header className="game-over-hero text-center">
          <div className="game-over-medallion mx-auto mb-3 flex items-center justify-center" aria-hidden="true">
            <svg viewBox="0 0 48 48" className="h-8 w-8" fill="none">
              <path d="M15 7h18v9a9 9 0 0 1-18 0V7Z" />
              <path d="M15 11H8v4a8 8 0 0 0 8 8M33 11h7v4a8 8 0 0 1-8 8M24 25v8m-8 7h16l-2-7H18l-2 7Z" />
              <path d="m24 10 1.4 3 3.2.3-2.4 2.1.7 3.2-2.9-1.6-2.9 1.6.7-3.2-2.4-2.1 3.2-.3L24 10Z" className="game-over-trophy-star" />
            </svg>
          </div>
          <p className="game-over-kicker">MATCH COMPLETE <span aria-hidden="true">·</span> 7 ROUNDS</p>
          <h1 className="mt-1 text-2xl sm:text-3xl font-extrabold text-[var(--tx)]">
            {winners.length > 1
              ? "Shared victory!"
              : winnerNames[0]
                ? `${winnerNames[0]} wins!`
                : "Game complete"}
          </h1>
          {winners.length > 1 && (
            <p className="mt-1 text-sm font-semibold text-[var(--acc)]">
              {winnerNames.join(" & ")}
            </p>
          )}
          <p className="mt-1.5 text-xs text-[var(--mut)]">
            Lowest total penalty after seven rounds takes the match.
          </p>
        </header>

        <section className="mt-5">
          <div className="mb-2 flex items-center justify-between">
            <h2 className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[var(--mut)]">
              Final standings
            </h2>
            <span className="text-[10px] uppercase tracking-wider text-[var(--mut)]">
              Penalty points
            </span>
          </div>

          <ol className="game-over-standings overflow-hidden rounded-xl border border-[var(--edge)]">
            {rankedSeats.map((seat, index) => {
              const name = getPlayerName(seat);
              const isBot = lobby?.players.find((p) => p.seat === seat)?.isBot === true;
              const isWinner = winners.includes(seat);
              const isLocal = seat === view.seat;
              const total = view.totals[seat] ?? 0;

              return (
                <li
                  key={seat}
                  className={`game-over-row flex items-center justify-between gap-2 px-3 py-2.5 text-xs sm:text-sm ${
                    isWinner
                      ? "game-over-row-winner font-bold"
                      : isLocal
                        ? "game-over-row-local theme-local-row"
                        : ""
                  }`}
                >
                  <div className="flex min-w-0 flex-1 items-center gap-2">
                    <span className={`game-over-rank ${isWinner ? "game-over-rank-winner" : ""}`}>
                      {index + 1}
                    </span>
                    <span className="game-over-name min-w-0 truncate font-semibold text-[var(--tx)]">{name}</span>
                    {isBot && <span className="theme-bot-tag shrink-0">BOT</span>}
                    {isLocal && <span className="game-over-you shrink-0">You</span>}
                  </div>
                  <div className="shrink-0 text-right font-bold tabular-nums">
                    {total} <span className="game-over-points">PTS</span>
                  </div>
                </li>
              );
            })}
          </ol>
        </section>

        <button
          type="button"
          onClick={onBackToHome}
          className="game-over-button theme-button-primary mt-5 flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm touch-manipulation cursor-pointer"
        >
          <span>Back to Home</span>
          <svg aria-hidden="true" viewBox="0 0 20 20" className="h-4 w-4" fill="none">
            <path d="M4 10h11m-4-4 4 4-4 4" />
          </svg>
        </button>
      </section>
    </div>
  );
}
