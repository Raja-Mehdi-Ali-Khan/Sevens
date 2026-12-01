import {
  useEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { useReducedMotion } from "motion/react";
import * as m from "motion/react-m";
import type { Card, CardId } from "@cardgame/engine";
import { isCardSwipeToTable, type PointerPoint } from "../lib/cardGesture";
import { computeHandLayout, splitHandIntoRows } from "../lib/handLayout";
import { sortHand } from "../lib/cards";
import { PlayingCard } from "./PlayingCard";

interface MyHandProps {
  hand: Card[];
  legalCards: CardId[];
  isMyChoice: boolean;
  dealVersion?: number;
  isDealing?: boolean;
  onPlayCard: (cardId: CardId, rect?: DOMRect) => void;
}

export function MyHand({
  hand,
  legalCards,
  isMyChoice,
  dealVersion = 0,
  isDealing = false,
  onPlayCard,
}: MyHandProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const activePointerRef = useRef<{
    pointerId: number;
    cardId: CardId;
    start: PointerPoint;
    rect: DOMRect;
  } | null>(null);
  const suppressedClickRef = useRef<CardId | null>(null);
  const suppressedClickTimerRef = useRef<number | null>(null);
  const shouldReduceMotion = useReducedMotion();
  const [metrics, setMetrics] = useState(() => ({
    containerWidth: typeof window !== "undefined" ? Math.min(window.innerWidth - 16, 464) : 344,
    cardWidth: 54,
    cardHeight: 64,
  }));

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const updateWidth = () => {
      const w = el.getBoundingClientRect().width;
      if (w > 0) {
        const styles = getComputedStyle(el);
        const cardWidth = Number.parseFloat(styles.getPropertyValue("--hand-card-width")) || 54;
        const cardHeight = Number.parseFloat(styles.getPropertyValue("--hand-card-height")) || 64;
        setMetrics((current) =>
          current.containerWidth === w && current.cardWidth === cardWidth && current.cardHeight === cardHeight
            ? current
            : { containerWidth: w, cardWidth, cardHeight }
        );
      }
    };

    updateWidth();

    const resizeObserver = new ResizeObserver(() => {
      updateWidth();
    });
    resizeObserver.observe(el);
    window.addEventListener("resize", updateWidth);

    return () => {
      resizeObserver.disconnect();
      window.removeEventListener("resize", updateWidth);
    };
  }, []);

  useEffect(() => {
    const clearSuppressedClick = () => {
      suppressedClickRef.current = null;
      suppressedClickTimerRef.current = null;
    };

    const handlePointerUp = (event: PointerEvent) => {
      const activePointer = activePointerRef.current;
      if (!activePointer || activePointer.pointerId !== event.pointerId) return;
      activePointerRef.current = null;

      const dropTarget = document.querySelector("[data-play-drop-target]");
      if (!dropTarget) return;
      const bounds = dropTarget.getBoundingClientRect();
      const droppedOnTable = isCardSwipeToTable(
        activePointer.start,
        { x: event.clientX, y: event.clientY },
        { left: bounds.left, top: bounds.top, width: bounds.width, height: bounds.height },
      );
      if (!droppedOnTable) return;

      suppressedClickRef.current = activePointer.cardId;
      if (suppressedClickTimerRef.current !== null) {
        window.clearTimeout(suppressedClickTimerRef.current);
      }
      suppressedClickTimerRef.current = window.setTimeout(clearSuppressedClick, 500);
      onPlayCard(activePointer.cardId, activePointer.rect);
    };

    const handlePointerCancel = (event: PointerEvent) => {
      if (activePointerRef.current?.pointerId === event.pointerId) {
        activePointerRef.current = null;
      }
    };

    const handleWindowBlur = () => {
      activePointerRef.current = null;
    };

    window.addEventListener("pointerup", handlePointerUp);
    window.addEventListener("pointercancel", handlePointerCancel);
    window.addEventListener("blur", handleWindowBlur);
    return () => {
      window.removeEventListener("pointerup", handlePointerUp);
      window.removeEventListener("pointercancel", handlePointerCancel);
      window.removeEventListener("blur", handleWindowBlur);
      if (suppressedClickTimerRef.current !== null) {
        window.clearTimeout(suppressedClickTimerRef.current);
      }
    };
  }, [onPlayCard]);

  const handleCardPointerDown = (cardId: CardId, event: ReactPointerEvent<HTMLButtonElement>) => {
    if (!event.isPrimary || event.button !== 0) return;
    activePointerRef.current = {
      pointerId: event.pointerId,
      cardId,
      start: { x: event.clientX, y: event.clientY },
      rect: event.currentTarget.getBoundingClientRect(),
    };
  };

  const handleCardClick = (
    cardId: CardId,
    event: ReactMouseEvent<HTMLButtonElement>,
  ) => {
    if (suppressedClickRef.current === cardId) {
      suppressedClickRef.current = null;
      if (suppressedClickTimerRef.current !== null) {
        window.clearTimeout(suppressedClickTimerRef.current);
        suppressedClickTimerRef.current = null;
      }
      return;
    }

    onPlayCard(cardId, event.currentTarget.getBoundingClientRect());
  };

  const sortedCards = sortHand(hand);
  const layout = computeHandLayout(sortedCards.length, metrics.containerWidth, metrics.cardWidth);
  const rows = splitHandIntoRows(sortedCards, metrics.containerWidth);

  const cardSize = layout.cardSize;
  const cardWidth = metrics.cardWidth;
  const cardHeight = metrics.cardHeight;

  const availableWidth = Math.max(metrics.containerWidth, cardWidth);
  const animateDeal = dealVersion > 0 && !shouldReduceMotion;
  let globalCardIndex = 0;

  return (
    <div
      ref={containerRef}
      data-hand-container="true"
      className="w-full flex flex-col items-center select-none"
      aria-hidden={isDealing}
      style={{ visibility: isDealing ? "hidden" : undefined }}
    >
      <div className="w-full flex flex-col items-center">
        {rows.map((rowCards, rowIndex) => {
          const count = rowCards.length;
          const isBackRow = rowIndex === 0 && rows.length > 1;

          // If cards fit side-by-side with at least 4px gap, use normal flex spacing
          const naturalRowWidth = count * cardWidth + (count - 1) * 4;
          const needsOverlap = naturalRowWidth > availableWidth && count > 1;

          if (!needsOverlap) {
            return (
              <div
                key={rowIndex}
                className={`flex justify-center items-center gap-1 sm:gap-1.5 ${
                  rowIndex > 0 ? "hand-row-overlap" : ""
                } relative z-${rowIndex * 10}`}
              >
                {rowCards.map((card) => {
                  const id = `${card.rank}${card.suit}` as CardId;
                  const isPlayable = isMyChoice && legalCards.includes(id);
                  const state = isPlayable ? "playable" : isMyChoice ? "dimmed" : "normal";
                  const delay = Math.min(globalCardIndex * 0.035, 0.42);
                  globalCardIndex += 1;

                  if (animateDeal) {
                    return (
                      <m.div
                        key={`${dealVersion}-${id}`}
                        initial={{ y: 40, opacity: 0 }}
                        animate={{ y: 0, opacity: 1 }}
                        transition={{ type: "spring", stiffness: 360, damping: 28, delay }}
                      >
                        <PlayingCard
                          cardId={id}
                          size={cardSize}
                          state={state}
                          onClick={isPlayable ? (event) => handleCardClick(id, event) : undefined}
                          onPointerDown={isPlayable ? (event) => handleCardPointerDown(id, event) : undefined}
                        />
                      </m.div>
                    );
                  }

                  return (
                    <PlayingCard
                      key={id}
                      cardId={id}
                      size={cardSize}
                      state={state}
                      onClick={isPlayable ? (event) => handleCardClick(id, event) : undefined}
                      onPointerDown={isPlayable ? (event) => handleCardPointerDown(id, event) : undefined}
                    />
                  );
                })}
              </div>
            );
          }

          // Compute overlapping step across available width
          const step = Math.min(cardWidth, (availableWidth - cardWidth) / (count - 1));
          const totalWidth = (count - 1) * step + cardWidth;

          return (
            <div
              key={rowIndex}
              className={`relative ${
                rowIndex > 0 ? "hand-row-overlap" : ""
              }`}
              style={{
                width: `${totalWidth}px`,
                height: `${cardHeight}px`,
                zIndex: isBackRow ? 10 : 20,
              }}
            >
              {rowCards.map((card, cardIndex) => {
                const id = `${card.rank}${card.suit}` as CardId;
                const isPlayable = isMyChoice && legalCards.includes(id);
                const state = isPlayable ? "playable" : isMyChoice ? "dimmed" : "normal";
                const leftOffset = cardIndex * step;
                const delay = Math.min(globalCardIndex * 0.035, 0.42);
                globalCardIndex += 1;

                if (animateDeal) {
                  return (
                    <m.div
                      key={`${dealVersion}-${id}`}
                      initial={{ y: 40, opacity: 0 }}
                      animate={{ y: 0, opacity: 1 }}
                      transition={{ type: "spring", stiffness: 360, damping: 28, delay }}
                      className="absolute top-0"
                      style={{
                        left: `${leftOffset}px`,
                        zIndex: isPlayable ? 50 : cardIndex + 1,
                      }}
                    >
                      <PlayingCard
                        cardId={id}
                        size={cardSize}
                        state={state}
                        onClick={isPlayable ? (event) => handleCardClick(id, event) : undefined}
                        onPointerDown={isPlayable ? (event) => handleCardPointerDown(id, event) : undefined}
                      />
                    </m.div>
                  );
                }

                return (
                  <div
                    key={id}
                    className="absolute top-0"
                    style={{
                      left: `${leftOffset}px`,
                      zIndex: isPlayable ? 50 : cardIndex + 1,
                    }}
                  >
                    <PlayingCard
                      cardId={id}
                      size={cardSize}
                      state={state}
                      onClick={isPlayable ? (event) => handleCardClick(id, event) : undefined}
                      onPointerDown={isPlayable ? (event) => handleCardPointerDown(id, event) : undefined}
                    />
                  </div>
                );
              })}
            </div>
          );
        })}
      </div>
    </div>
  );
}
