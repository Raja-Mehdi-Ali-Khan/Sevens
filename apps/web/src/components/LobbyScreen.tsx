import { useEffect, useRef, useState } from "react";
import type { Seat } from "@cardgame/engine";
import { botCount, startButtonLabel } from "../lib/lobby";
import type { LobbyMessage } from "../net/client";

interface LobbyScreenProps {
  lobby: LobbyMessage;
  mySeat: Seat | null;
  onStartGame: () => void;
  onLeaveRoom: () => void;
}

export function LobbyScreen({
  lobby,
  mySeat,
  onStartGame,
  onLeaveRoom,
}: LobbyScreenProps) {
  const [feedback, setFeedback] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const confirmTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const isHost = mySeat !== null && lobby.hostSeat !== null && mySeat === lobby.hostSeat;
  const humanCount = lobby.players.filter((p) => p.name !== null && !p.isBot).length;
  const openBotCount = botCount(humanCount);

  useEffect(() => {
    if (openBotCount === 0 && confirming) {
      setConfirming(false);
      if (confirmTimerRef.current !== null) {
        clearTimeout(confirmTimerRef.current);
        confirmTimerRef.current = null;
      }
    }
  }, [openBotCount, confirming]);

  useEffect(() => {
    return () => {
      if (confirmTimerRef.current !== null) {
        clearTimeout(confirmTimerRef.current);
      }
    };
  }, []);

  const handleStartClick = () => {
    if (humanCount < 1) return;
    if (openBotCount === 0 || confirming) {
      if (confirmTimerRef.current !== null) {
        clearTimeout(confirmTimerRef.current);
        confirmTimerRef.current = null;
      }
      setConfirming(false);
      onStartGame();
      return;
    }

    setConfirming(true);
    confirmTimerRef.current = setTimeout(() => {
      confirmTimerRef.current = null;
      setConfirming(false);
    }, 4000);
  };

  const shareUrl = typeof window !== "undefined" ? `${window.location.origin}/?code=${lobby.code}` : "";

  const handleShare = async () => {
    if (navigator.share) {
      try {
        await navigator.share({
          title: "Sevens Card Game",
          text: `Join my Sevens game room ${lobby.code}!`,
          url: shareUrl,
        });
        return;
      } catch {
        // User cancelled or share failed, fallback to clipboard
      }
    }

    try {
      await navigator.clipboard.writeText(shareUrl);
      setFeedback("Link copied");
      setTimeout(() => setFeedback(null), 2000);
    } catch {
      // Fallback: copy code only
      try {
        await navigator.clipboard.writeText(lobby.code);
        setFeedback("Code copied");
        setTimeout(() => setFeedback(null), 2000);
      } catch {
        // Ignore
      }
    }
  };

  const seats: Seat[] = [0, 1, 2, 3];

  return (
    <div className="lobby-screen screen-glow w-full flex-1 min-h-0 overflow-y-auto bg-transparent flex flex-col justify-start p-4 safe-area-pt safe-area-pb safe-area-pl safe-area-pr">
      <div className="theme-panel screen-panel max-w-[480px] w-full mx-auto my-auto rounded-2xl p-5 sm:p-6 space-y-6">
        <div className="flex items-center justify-between pb-3 border-b border-[var(--edge)]">
          <div>
            <h2 className="text-xl font-bold text-[var(--tx)] tracking-tight">Game Lobby</h2>
            <p className="text-xs text-[var(--mut)]">{humanCount} of 4 human seats filled</p>
          </div>
          <button
            type="button"
            onClick={onLeaveRoom}
            className="theme-button-secondary min-h-[44px] min-w-[44px] px-3 py-2 text-xs font-semibold cursor-pointer touch-manipulation flex items-center justify-center"
          >
            Leave
          </button>
        </div>

        <div className="theme-panel-soft screen-panel-inset text-center py-4 rounded-2xl border space-y-2">
          <div className="text-xs font-semibold text-[var(--mut)] uppercase tracking-widest">
            Room Code
          </div>
          <div className="text-4xl sm:text-5xl font-extrabold tracking-[4px] text-[var(--acc)]">
            {lobby.code}
          </div>
          <div className="pt-1">
            <button
              type="button"
              onClick={handleShare}
              className="theme-button-secondary min-h-[44px] px-5 py-2 inline-flex items-center justify-center text-sm font-semibold cursor-pointer touch-manipulation"
            >
              {feedback ? `✓ ${feedback}` : "Share Link"}
            </button>
          </div>
        </div>

        <div className="space-y-3">
          <div className="flex justify-between items-center text-xs font-semibold text-[var(--mut)] uppercase tracking-wider px-1">
            <span>Players</span>
            <span>{humanCount} / 4 Seated</span>
          </div>

          <div className="space-y-2">
            {seats.map((seatIndex) => {
              const entry = lobby.players.find((p) => p.seat === seatIndex);
              const player = entry && entry.name !== null ? entry : null;
              const isLocal = mySeat !== null && player?.seat === mySeat;
              const isSeatHost = lobby.hostSeat !== null && player?.seat === lobby.hostSeat;

              return (
                <div
                  key={seatIndex}
                  className={`flex items-center justify-between p-3 rounded-xl border text-sm ${
                    player
                      ? isLocal
                        ? "theme-turn text-[var(--tx)]"
                        : "theme-panel text-[var(--tx)]"
                      : "bg-transparent border-dashed border-[var(--edge)] text-[var(--mut)]"
                  }`}
                >
                  <div className="flex items-center space-x-2.5">
                    <span className="w-5 text-xs font-bold text-[var(--mut)]">
                      #{seatIndex + 1}
                    </span>
                    <span className="font-semibold truncate max-w-[200px] sm:max-w-[240px]">
                      {player ? player.name : "Open seat · a bot will play here"}
                    </span>
                    {isLocal && (
                      <span className="theme-badge uppercase">
                        You
                      </span>
                    )}
                    {isSeatHost && (
                      <span className="theme-badge uppercase">
                        Host
                      </span>
                    )}
                  </div>

                  {player && (
                    <div className="flex items-center space-x-1.5 text-xs">
                      <span
                        className={`w-2 h-2 rounded-full ${
                          player.connected ? "bg-[var(--acc)]" : "bg-[var(--rt)]"
                        }`}
                      />
                      <span className={player.connected ? "text-[var(--mut)] font-medium" : "text-[var(--rt)] font-medium"}>
                        {player.connected ? "Ready" : "Offline"}
                      </span>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        <div className="pt-2">
          {isHost ? (
            <div className="space-y-2">
              <button
                type="button"
                onClick={handleStartClick}
                disabled={humanCount < 1}
                className="theme-button-primary w-full min-h-[48px] disabled:opacity-50 py-3.5 px-4 text-base cursor-pointer disabled:cursor-not-allowed touch-manipulation flex items-center justify-center"
              >
                {startButtonLabel(humanCount, confirming)}
              </button>
              <p className="text-xs text-center text-[var(--mut)]">
                Friends can still join until you start.
              </p>
            </div>
          ) : (
            <div className="theme-panel text-center p-3.5 rounded-xl text-xs text-[var(--mut)] font-medium">
              Waiting for the host to start…
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
