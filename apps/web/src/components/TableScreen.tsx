import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { CardId, PlayerView, Seat } from "@cardgame/engine";
import { shouldPlayDeal } from "../lib/deal";
import { getOpponents } from "../lib/layout";
import type { LobbyMessage } from "../net/client";
import type { MoveHistoryEntry, PassPulseItem } from "../state/gameState";
import { DealAnimation } from "./DealAnimation";
import { MyHand } from "./MyHand";
import { PlayHistoryPanel } from "./PlayHistoryPanel";
import {
  hasSeenCardTip,
  markCardTipSeen,
  useAppReducedMotion,
} from "../lib/appSettings";
import { PlayerSeat } from "./PlayerSeat";
import { SuitTable } from "./SuitTable";
import { playActionSound } from "../lib/sounds";
import { triggerHaptic } from "../lib/haptics";

interface TableScreenProps {
  view: PlayerView;
  lobby: LobbyMessage | null;
  recentCardId?: CardId | null;
  passes?: PassPulseItem[];
  moveHistory?: MoveHistoryEntry[];
  onConsumePass?: (id: number) => void;
  onPlayCard: (cardId: CardId, rect?: DOMRect) => void;
  onLeaveRoom: () => void;
}

function getFullscreenContainer(screen: HTMLDivElement | null): HTMLElement | null {
  return screen?.closest<HTMLElement>(".app-shell") ?? screen;
}

export function TableScreen({
  view,
  lobby,
  recentCardId,
  passes = [],
  moveHistory = [],
  onConsumePass,
  onPlayCard,
  onLeaveRoom,
}: TableScreenProps) {
  const [scoresExpanded, setScoresExpanded] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [isCardOverTable, setIsCardOverTable] = useState(false);
  const [showCardTip, setShowCardTip] = useState(() => !hasSeenCardTip());
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [fullscreenMessage, setFullscreenMessage] = useState<string | null>(null);
  const [passNonces, setPassNonces] = useState<Record<number, number>>({});
  const tableScreenRef = useRef<HTMLDivElement>(null);
  const lastAnimatedRoundRef = useRef<number | null>(null);
  const [dealVersion, setDealVersion] = useState(0);
  const [isDealing, setIsDealing] = useState(false);
  const shouldReduceMotion = useAppReducedMotion();
  const mySeat = view.seat;
  const opponents = getOpponents(mySeat);

  const tableIsEmpty =
    view.table.H === null &&
    view.table.D === null &&
    view.table.C === null &&
    view.table.S === null;

  useLayoutEffect(() => {
    if (shouldReduceMotion) setIsDealing(false);
    if (shouldPlayDeal(lastAnimatedRoundRef.current, view.round, tableIsEmpty)) {
      lastAnimatedRoundRef.current = view.round;
      setIsDealing(!shouldReduceMotion);
      setDealVersion((version) => version + 1);
    } else if (lastAnimatedRoundRef.current !== view.round) {
      lastAnimatedRoundRef.current = view.round;
    }
  }, [shouldReduceMotion, tableIsEmpty, view.round]);

  useEffect(() => {
    if (passes.length === 0) return;
    setPassNonces((prev) => {
      const next = { ...prev };
      for (const item of passes) {
        next[item.seat] = (next[item.seat] ?? 0) + 1;
      }
      return next;
    });
    for (const item of passes) {
      onConsumePass?.(item.id);
    }
  }, [passes, onConsumePass]);

  // Screen Wake Lock while table screen is active
  useEffect(() => {
    let wakeLock: any = null;
    const requestLock = async () => {
      try {
        if ("wakeLock" in navigator) {
          wakeLock = await (navigator as any).wakeLock.request("screen");
        }
      } catch {
        // Silently ignore wake lock rejections
      }
    };

    void requestLock();

    return () => {
      if (wakeLock && typeof wakeLock.release === "function") {
        wakeLock.release().catch(() => {});
      }
    };
  }, []);

  const getPlayerName = (seat: Seat): string => {
    return lobby?.players.find((p) => p.seat === seat)?.name ?? `Seat ${seat + 1}`;
  };

  const isPlayerBot = (seat: Seat): boolean => {
    return lobby?.players.find((p) => p.seat === seat)?.isBot === true;
  };

  const currentSeatName = getPlayerName(view.currentSeat);

  const getStatusLine = (): string => {
    switch (view.turnPlan) {
      case "await_choice":
        return "Your turn: tap or swipe a highlighted card";
      case "waiting":
        return `Waiting for ${currentSeatName} to play`;
      case "auto_play":
        return "Your only playable card is being played";
      case "auto_pass":
        return "No playable cards, skipping your turn";
    }
  };

  const isMyChoice = view.turnPlan === "await_choice" && view.currentSeat === mySeat;
  const myTotal = view.totals[mySeat] ?? 0;
  const allSeats: Seat[] = [0, 1, 2, 3];

  const handleDragStateChange = useCallback((isOverTable: boolean) => {
    setIsCardOverTable(isOverTable);
  }, []);

  const handlePlayCard = useCallback((cardId: CardId, rect?: DOMRect) => {
    markCardTipSeen();
    setShowCardTip(false);
    triggerHaptic("play");
    playActionSound("play");
    onPlayCard(cardId, rect);
  }, [onPlayCard]);

  const dismissCardTip = () => {
    markCardTipSeen();
    setShowCardTip(false);
  };

  useEffect(() => {
    const syncFullscreenState = () => {
      const active = document.fullscreenElement === getFullscreenContainer(tableScreenRef.current);
      setIsFullscreen(active);
      if (active) setFullscreenMessage(null);
    };

    syncFullscreenState();
    document.addEventListener("fullscreenchange", syncFullscreenState);
    return () => document.removeEventListener("fullscreenchange", syncFullscreenState);
  }, []);

  const toggleFullscreen = async () => {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
        return;
      }

      const container = getFullscreenContainer(tableScreenRef.current);
      if (!container?.requestFullscreen) {
        setFullscreenMessage("Fullscreen isn't supported by this browser. Add the game to your Home Screen to hide browser controls.");
        return;
      }

      await container.requestFullscreen({ navigationUI: "hide" });
    } catch {
      setFullscreenMessage("Fullscreen couldn't start. Try adding the game to your Home Screen for an app-like view.");
    }
  };

  return (
    <div ref={tableScreenRef} className="table-screen screen-glow relative bg-transparent flex flex-col overflow-hidden select-none">
      {/* (a) Compact Header */}
      <header className="table-section-fixed theme-panel screen-panel relative z-30 rounded-xl px-3 py-2">
        <div className="flex items-center gap-2">
          {/* Round Indicator */}
          <div
            aria-label={`Round ${view.round} of 7`}
            className="theme-panel-soft flex h-11 shrink-0 items-center justify-center rounded-lg border px-2.5 text-sm font-bold tracking-tight text-[var(--acc)]"
          >
            R{view.round}/7
          </div>

          {/* Compact Score Strip (tap to expand) */}
          <button
            type="button"
            onClick={() => setScoresExpanded((prev) => !prev)}
            aria-expanded={scoresExpanded}
            className="theme-score-pill flex min-w-0 flex-1 items-center justify-center gap-1.5 cursor-pointer touch-manipulation"
          >
            <span className="truncate whitespace-nowrap">You: {myTotal} pts</span>
            <span className="text-[10px] ">{scoresExpanded ? "▲" : "▼"}</span>
          </button>

          {/* Leave Button */}
          <button
            type="button"
            onClick={onLeaveRoom}
            className="theme-button-secondary flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg px-2 text-xs cursor-pointer touch-manipulation"
            aria-label="Leave room"
          >
            Leave
          </button>

          <button
            type="button"
            onClick={() => setHistoryOpen(true)}
            className="theme-button-secondary flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg px-2 text-xs cursor-pointer touch-manipulation"
            aria-label="Show play history"
            title="Play history"
          >
            History
          </button>

          <button
            type="button"
            onClick={() => void toggleFullscreen()}
            className="theme-button-secondary table-fullscreen-button min-h-[44px] min-w-[44px] rounded-lg p-0 items-center justify-center cursor-pointer touch-manipulation"
            aria-label={isFullscreen ? "Exit fullscreen" : "Enter fullscreen"}
            aria-pressed={isFullscreen}
            title={isFullscreen ? "Exit fullscreen" : "Fullscreen"}
          >
            <svg
              aria-hidden="true"
              viewBox="0 0 24 24"
              className="table-fullscreen-icon"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              {isFullscreen ? (
                <path d="M19 5 13 11m0-4v4h4M5 19l6-6m-4 0h4v4" />
              ) : (
                <path d="M12 12 19 5m-5 0h5v5M12 12 5 19m0-5v5h5" />
              )}
            </svg>
          </button>
        </div>

        {fullscreenMessage && (
          <div role="status" className="mt-2 rounded-lg border border-[var(--edge)] bg-[var(--chip)] px-2 py-1.5 text-xs text-[var(--mut)]">
            {fullscreenMessage}
          </div>
        )}

        {/* Inline Expanded Scores Panel */}
        {scoresExpanded && (
          <div className="mt-2 pt-2 border-t border-[var(--edge)] grid grid-cols-2 gap-1.5 text-xs">
            {allSeats.map((seat) => {
              const name = getPlayerName(seat);
              const isLocal = seat === mySeat;
              const total = view.totals[seat] ?? 0;
              return (
                <div
                  key={seat}
                  className={`p-1.5 rounded flex items-center justify-between ${
                    isLocal ? "theme-turn font-bold text-[var(--tx)]" : "theme-panel-soft text-[var(--tx)]"
                  }`}
                >
                  <span className="flex items-center gap-1 min-w-0">
                    <span className="truncate max-w-[90px]">{name}</span>
                    {isPlayerBot(seat) && <span className="theme-bot-tag">BOT</span>}
                  </span>
                  <span className="">{total} pts</span>
                </div>
              );
            })}
          </div>
        )}
      </header>

      {/* (b) Large Oval Table with Players Seated On Boundary */}
      <main className="table-board-region relative">
        <div className="w-full flex-1 min-h-0 flex items-center justify-center py-6 px-2 sm:py-7 sm:px-10">
          <div
            data-play-drop-target="true"
            className={`theme-oval-table relative w-[calc(100%-64px)] max-w-[460px] sm:w-full sm:max-w-[580px] mx-auto ${
              isCardOverTable ? "theme-drop-active" : ""
            }`}
          >
            {/* Top seat centered on top oval boundary */}
            {opponents.find((o) => o.position === "top") && (() => {
              const seat = opponents.find((o) => o.position === "top")!.seat;
              return (
                <div className="absolute top-0 left-1/2 -translate-x-1/2 -translate-y-1/2 z-20">
                  <PlayerSeat
                    seat={seat}
                    name={getPlayerName(seat)}
                    cardCount={view.handCounts[seat] ?? 0}
                    playableCount={view.playableCounts[seat] ?? null}
                    isCurrentTurn={view.currentSeat === seat}
                    isBot={isPlayerBot(seat)}
                    passNonce={passNonces[seat] ?? 0}
                    dealVersion={dealVersion}
                  />
                </div>
              );
            })()}

            {/* Left seat centered on left oval boundary */}
            {opponents.find((o) => o.position === "left") && (() => {
              const seat = opponents.find((o) => o.position === "left")!.seat;
              return (
                <div className="absolute left-0 top-1/2 -translate-x-1/2 -translate-y-1/2 z-20">
                  <PlayerSeat
                    seat={seat}
                    side="left"
                    name={getPlayerName(seat)}
                    cardCount={view.handCounts[seat] ?? 0}
                    playableCount={view.playableCounts[seat] ?? null}
                    isCurrentTurn={view.currentSeat === seat}
                    isBot={isPlayerBot(seat)}
                    passNonce={passNonces[seat] ?? 0}
                    dealVersion={dealVersion}
                  />
                </div>
              );
            })()}

            {/* Right seat centered on right oval boundary */}
            {opponents.find((o) => o.position === "right") && (() => {
              const seat = opponents.find((o) => o.position === "right")!.seat;
              return (
                <div className="absolute right-0 top-1/2 translate-x-1/2 -translate-y-1/2 z-20">
                  <PlayerSeat
                    seat={seat}
                    side="right"
                    name={getPlayerName(seat)}
                    cardCount={view.handCounts[seat] ?? 0}
                    playableCount={view.playableCounts[seat] ?? null}
                    isCurrentTurn={view.currentSeat === seat}
                    isBot={isPlayerBot(seat)}
                    passNonce={passNonces[seat] ?? 0}
                    dealVersion={dealVersion}
                  />
                </div>
              );
            })()}

            <SuitTable table={view.table} recentCardId={recentCardId} />
            {dealVersion > 0 && (
              <DealAnimation key={dealVersion} onComplete={() => setIsDealing(false)} />
            )}
          </div>
        </div>
      </main>

      {/* (d) Status Line (just above hand) */}
      <div className="table-section-fixed table-status text-center">
        <div
          aria-live="polite"
          className={`screen-panel-inset inline-block rounded-full px-3.5 py-1 text-sm sm:text-base font-bold text-center leading-tight border ${
            isMyChoice
              ? "bg-[var(--acc)] text-[var(--acc2t)] border-[var(--acc)] shadow-[var(--glow)]"
              : "theme-panel text-[var(--acc)] border-[var(--edge)]"
          }`}
        >
          {isCardOverTable ? "Release to play" : getStatusLine()}
        </div>
        {showCardTip && isMyChoice && (
          <div className="mx-auto mt-1 flex max-w-[360px] items-center justify-center gap-2 text-[11px] text-[var(--mut)]">
            <span>Tap a highlighted card or swipe it toward the table to play.</span>
            <button type="button" onClick={dismissCardTip} className="font-bold text-[var(--acc)]">
              Got it
            </button>
          </div>
        )}
      </div>

      {/* (e) My Hand (Bottom Thumb Zone) */}
      <footer className="table-hand">
        <MyHand
          hand={view.hand}
          legalCards={view.legalCards}
          isMyChoice={isMyChoice}
          dealVersion={dealVersion}
          isDealing={isDealing}
          onPlayCard={handlePlayCard}
          onDragStateChange={handleDragStateChange}
        />
      </footer>

      {historyOpen && (
        <PlayHistoryPanel
          entries={moveHistory}
          lobby={lobby}
          round={view.round}
          onClose={() => setHistoryOpen(false)}
        />
      )}
    </div>
  );
}
