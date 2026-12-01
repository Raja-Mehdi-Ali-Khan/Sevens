import { useEffect, useLayoutEffect, useRef, useState, type MutableRefObject } from "react";
import { createPortal } from "react-dom";
import * as m from "motion/react-m";
import { useAppReducedMotion } from "../lib/appSettings";
import type { CardId, Seat } from "@cardgame/engine";
import { capFlights, flightGeometry, type FlightGeometry, type RectLike } from "../lib/flight";
import { addInFlightCard, removeInFlightCard } from "../lib/inFlightStore";
import type { PlayFlightItem } from "../state/gameState";
import { PlayingCard } from "./PlayingCard";

export interface PendingTapRect {
  cardId: CardId;
  rect: RectLike;
}

interface ActiveFlight {
  id: number;
  cardId: CardId;
  isOpponent: boolean;
  geometry: FlightGeometry;
  width: number;
  height: number;
}

interface AnimationLayerProps {
  plays: PlayFlightItem[];
  mySeat: Seat | null;
  pendingTapRef: MutableRefObject<PendingTapRect | null>;
  onConsumePlay: (id: number) => void;
}

const MAX_CONCURRENT_FLIGHTS = 4;
const TARGET_SEARCH_TIMEOUT_MS = 500;
const TILE_HIDE_WATCHDOG_MS = 1000;
const FLIGHT_TIMES = [0, 0.25, 0.5, 0.75, 1] as const;

function toRectLike(rect: DOMRect): RectLike {
  return { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
}

function resolveSourceRect(
  play: PlayFlightItem,
  id: CardId,
  mySeat: Seat | null,
  pendingTapRef: MutableRefObject<PendingTapRect | null>,
): RectLike | null {
  if (mySeat !== null && play.seat === mySeat) {
    if (!play.auto && pendingTapRef.current?.cardId === id) {
      const rect = pendingTapRef.current.rect;
      pendingTapRef.current = null;
      return rect;
    }
    const handEl = document.querySelector("[data-hand-container]");
    return handEl ? toRectLike(handEl.getBoundingClientRect()) : null;
  }

  const chipEl = document.querySelector(`[data-seat-chip="${play.seat}"]`);
  return chipEl ? toRectLike(chipEl.getBoundingClientRect()) : null;
}

function FlightClone({
  flight,
  onDone,
}: {
  flight: ActiveFlight;
  onDone: (id: number, cardId: CardId) => void;
}) {
  const [showFace, setShowFace] = useState(!flight.isOpponent);
  const finishedRef = useRef(false);
  const durationSec = flight.isOpponent ? 0.72 : 0.66;

  useEffect(() => {
    if (!flight.isOpponent) return;
    const flipTimer = window.setTimeout(() => {
      setShowFace(true);
    }, Math.round(durationSec * 1000 * 0.5));
    return () => window.clearTimeout(flipTimer);
  }, [flight.isOpponent, durationSec]);

  const finish = () => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    onDone(flight.id, flight.cardId);
  };

  const halfW = flight.width / 2;
  const halfH = flight.height / 2;
  const fromX = flight.geometry.fromX - halfW;
  const fromY = flight.geometry.fromY - halfH;
  const toX = flight.geometry.toX - halfW;
  const toY = flight.geometry.toY - halfH;
  const distance = Math.hypot(toX - fromX, toY - fromY);
  const arcHeight = Math.min(90, Math.max(28, distance * 0.18));
  const controlX = (fromX + toX) / 2;
  const controlY = (fromY + toY) / 2 - arcHeight * 2;
  const path = FLIGHT_TIMES.map((progress) => {
    const inverse = 1 - progress;
    return {
      x: inverse ** 2 * fromX + 2 * inverse * progress * controlX + progress ** 2 * toX,
      y: inverse ** 2 * fromY + 2 * inverse * progress * controlY + progress ** 2 * toY,
    };
  });
  const landingScale = flight.geometry.scale;

  return (
    <m.div
      initial={{
        x: fromX,
        y: fromY,
        scale: 1,
        rotate: 0,
        opacity: 1,
      }}
      animate={{
        x: path.map((point) => point.x),
        y: path.map((point) => point.y),
        scale: [1, 1.08, Math.max(landingScale, 1.12), 1.04, landingScale],
        rotate: [0, 72, 180, 288, 360],
        opacity: 1,
      }}
      transition={{
        duration: durationSec,
        ease: "linear",
        times: [...FLIGHT_TIMES],
      }}
      onAnimationComplete={finish}
      style={{
        position: "fixed",
        left: 0,
        top: 0,
        width: flight.width,
        height: flight.height,
        transformOrigin: "center center",
        boxShadow: "0 10px 26px rgb(0 0 0 / 55%), 0 0 0 2px var(--acc)",
        borderRadius: 8,
      }}
    >
      <div className="relative w-full h-full">
        <div
          className="absolute inset-0 transition-opacity duration-150"
          style={{ opacity: showFace ? 0 : 1 }}
        >
          <PlayingCard
            cardId="back"
            size="md"
            className="w-full h-full"
            style={{ width: "100%", height: "100%", minWidth: 0 }}
          />
        </div>
        <div
          className="absolute inset-0 transition-opacity duration-150"
          style={{ opacity: showFace ? 1 : 0 }}
        >
          <PlayingCard
            cardId={flight.cardId}
            size="md"
            className="w-full h-full"
            style={{ width: "100%", height: "100%", minWidth: 0 }}
          />
        </div>
      </div>
    </m.div>
  );
}

export function AnimationLayer({
  plays,
  mySeat,
  pendingTapRef,
  onConsumePlay,
}: AnimationLayerProps) {
  const shouldReduceMotion = useAppReducedMotion();
  const [activeFlights, setActiveFlights] = useState<ActiveFlight[]>([]);
  const [portalTarget, setPortalTarget] = useState<HTMLElement | null>(() =>
    typeof document === "undefined" ? null : document.body,
  );
  const processedPlayIdsRef = useRef(new Set<number>());
  const watchdogsRef = useRef(new Map<number, number>());

  useEffect(() => {
    const syncPortalTarget = () => {
      const fullscreenElement = document.fullscreenElement;
      setPortalTarget(
        fullscreenElement instanceof HTMLElement ? fullscreenElement : document.body,
      );
    };

    syncPortalTarget();
    document.addEventListener("fullscreenchange", syncPortalTarget);
    return () => document.removeEventListener("fullscreenchange", syncPortalTarget);
  }, []);

  const finishFlight = (id: number, cardId: CardId) => {
    const watchdog = watchdogsRef.current.get(id);
    if (watchdog !== undefined) {
      window.clearTimeout(watchdog);
      watchdogsRef.current.delete(id);
    }
    removeInFlightCard(cardId);
    setActiveFlights((prev) => prev.filter((item) => item.id !== id));
    onConsumePlay(id);
  };

  useEffect(() => {
    return () => {
      for (const watchdog of watchdogsRef.current.values()) {
        window.clearTimeout(watchdog);
      }
      watchdogsRef.current.clear();
    };
  }, []);

  useLayoutEffect(() => {
    if (plays.length === 0) return;

    for (const play of plays) {
      if (processedPlayIdsRef.current.has(play.id)) continue;
      processedPlayIdsRef.current.add(play.id);

      const id = `${play.card.rank}${play.card.suit}` as CardId;
      if (shouldReduceMotion) {
        onConsumePlay(play.id);
        continue;
      }

      // Hide the destination tile immediately so it never flashes before the flight starts
      addInFlightCard(id);
      const watchdog = window.setTimeout(() => {
        removeInFlightCard(id);
      }, TILE_HIDE_WATCHDOG_MS);
      watchdogsRef.current.set(play.id, watchdog);

      const startedAt = performance.now();
      let resolvedFromRect: RectLike | null = null;
      const tryLaunch = () => {
        if (!resolvedFromRect) {
          resolvedFromRect = resolveSourceRect(play, id, mySeat, pendingTapRef);
        }
        const fromRect = resolvedFromRect;
        const tileEl = document.querySelector(`[data-tile="${id}"]`);
        const toRect = tileEl ? toRectLike(tileEl.getBoundingClientRect()) : null;

        if (fromRect && toRect && toRect.width > 0 && toRect.height > 0) {
          const cloneWidth = fromRect.width > 0 ? Math.min(fromRect.width, 54) : 48;
          const cloneHeight = fromRect.height > 0 ? Math.min(fromRect.height, 64) : 58;
          const adjustedFrom: RectLike = {
            left: fromRect.left + (fromRect.width - cloneWidth) / 2,
            top: fromRect.top + (fromRect.height - cloneHeight) / 2,
            width: cloneWidth,
            height: cloneHeight,
          };
          const geometry = flightGeometry(adjustedFrom, toRect);

          const nextFlight: ActiveFlight = {
            id: play.id,
            cardId: id,
            isOpponent: mySeat === null || play.seat !== mySeat,
            geometry,
            width: cloneWidth,
            height: cloneHeight,
          };

          setActiveFlights((prev) => {
            const combined = [...prev, nextFlight];
            const capped = capFlights(combined, MAX_CONCURRENT_FLIGHTS);
            const keptIds = new Set(capped.map((f) => f.id));
            for (const dropped of prev) {
              if (!keptIds.has(dropped.id)) {
                const w = watchdogsRef.current.get(dropped.id);
                if (w !== undefined) {
                  window.clearTimeout(w);
                  watchdogsRef.current.delete(dropped.id);
                }
                removeInFlightCard(dropped.cardId);
                onConsumePlay(dropped.id);
              }
            }
            return capped;
          });
          return;
        }

        if (performance.now() - startedAt < TARGET_SEARCH_TIMEOUT_MS) {
          requestAnimationFrame(tryLaunch);
        } else {
          const w = watchdogsRef.current.get(play.id);
          if (w !== undefined) {
            window.clearTimeout(w);
            watchdogsRef.current.delete(play.id);
          }
          removeInFlightCard(id);
          onConsumePlay(play.id);
        }
      };

      requestAnimationFrame(tryLaunch);
    }
  }, [plays, mySeat, shouldReduceMotion, pendingTapRef, onConsumePlay]);

  if (!portalTarget) return null;

  return createPortal(
    <div
      aria-hidden="true"
      className="fixed inset-0 z-[35] pointer-events-none overflow-hidden"
    >
      {activeFlights.map((flight) => (
        <FlightClone key={flight.id} flight={flight} onDone={finishFlight} />
      ))}
    </div>,
    portalTarget,
  );
}
