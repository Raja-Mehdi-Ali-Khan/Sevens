import {
  useEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import * as m from "motion/react-m";
import type { Card, CardId } from "@cardgame/engine";
import { useAppReducedMotion } from "../lib/appSettings";
import { isCardSwipeToTable, type PointerPoint } from "../lib/cardGesture";
import type { RectLike } from "../lib/flight";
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
  onDragStateChange?: (isOverTable: boolean) => void;
}

export function MyHand({
  hand,
  legalCards,
  isMyChoice,
  dealVersion = 0,
  isDealing = false,
  onPlayCard,
  onDragStateChange,
}: MyHandProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const activePointerRef = useRef<{
    pointerId: number;
    cardId: CardId;
    start: PointerPoint;
    rect: DOMRect;
    dropBounds: RectLike | null;
    isDragging: boolean;
    isOverTable: boolean;
  } | null>(null);
  const suppressedClickRef = useRef<CardId | null>(null);
  const suppressedClickTimerRef = useRef<number | null>(null);
  const dragPreviewRef = useRef<HTMLDivElement>(null);
  const pendingPreviewPositionRef = useRef<{ x: number; y: number; offsetX: number; offsetY: number } | null>(null);
  const previewFrameRef = useRef<number | null>(null);
  const shouldReduceMotion = useAppReducedMotion();
  const [dragPreview, setDragPreview] = useState<{
    cardId: CardId;
    x: number;
    y: number;
    offsetX: number;
    offsetY: number;
  } | null>(null);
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

    const cancelPreviewFrame = () => {
      if (previewFrameRef.current !== null) {
        window.cancelAnimationFrame(previewFrameRef.current);
        previewFrameRef.current = null;
      }
      pendingPreviewPositionRef.current = null;
    };

    const schedulePreviewPosition = (
      x: number,
      y: number,
      offsetX: number,
      offsetY: number,
    ) => {
      pendingPreviewPositionRef.current = { x, y, offsetX, offsetY };
      if (previewFrameRef.current !== null) return;

      previewFrameRef.current = window.requestAnimationFrame(() => {
        previewFrameRef.current = null;
        const position = pendingPreviewPositionRef.current;
        const preview = dragPreviewRef.current;
        if (!position || !preview) return;
        preview.style.transform = `translate3d(${position.x - position.offsetX}px, ${position.y - position.offsetY}px, 0)`;
      });
    };

    const handlePointerUp = (event: PointerEvent) => {
      const activePointer = activePointerRef.current;
      if (!activePointer || activePointer.pointerId !== event.pointerId) return;
      activePointerRef.current = null;
      cancelPreviewFrame();
      setDragPreview(null);
      onDragStateChange?.(false);

      if (!activePointer.dropBounds) return;
      const droppedOnTable = isCardSwipeToTable(
        activePointer.start,
        { x: event.clientX, y: event.clientY },
        activePointer.dropBounds,
      );
      if (!droppedOnTable) return;

      const offsetX = activePointer.start.x - activePointer.rect.left;
      const offsetY = activePointer.start.y - activePointer.rect.top;
      const sourceRect = new DOMRect(
        event.clientX - offsetX,
        event.clientY - offsetY,
        activePointer.rect.width,
        activePointer.rect.height,
      );

      suppressedClickRef.current = activePointer.cardId;
      if (suppressedClickTimerRef.current !== null) {
        window.clearTimeout(suppressedClickTimerRef.current);
      }
      suppressedClickTimerRef.current = window.setTimeout(clearSuppressedClick, 500);
      onPlayCard(activePointer.cardId, sourceRect);
    };

    const handlePointerMove = (event: PointerEvent) => {
      const activePointer = activePointerRef.current;
      if (!activePointer || activePointer.pointerId !== event.pointerId) return;
      const distanceX = event.clientX - activePointer.start.x;
      const distanceY = event.clientY - activePointer.start.y;
      if (!activePointer.isDragging && Math.hypot(distanceX, distanceY) < 6) return;

      const offsetX = activePointer.start.x - activePointer.rect.left;
      const offsetY = activePointer.start.y - activePointer.rect.top;
      if (!activePointer.isDragging) {
        activePointer.isDragging = true;
        setDragPreview({
          cardId: activePointer.cardId,
          x: event.clientX,
          y: event.clientY,
          offsetX,
          offsetY,
        });
      }
      schedulePreviewPosition(event.clientX, event.clientY, offsetX, offsetY);

      const bounds = activePointer.dropBounds;
      const isOverTable = bounds !== null &&
        event.clientX >= bounds.left &&
        event.clientX <= bounds.left + bounds.width &&
        event.clientY >= bounds.top &&
        event.clientY <= bounds.top + bounds.height;
      if (activePointer.isOverTable !== isOverTable) {
        activePointer.isOverTable = isOverTable;
        onDragStateChange?.(isOverTable);
      }
    };

    const handlePointerCancel = (event: PointerEvent) => {
      if (activePointerRef.current?.pointerId === event.pointerId) {
        activePointerRef.current = null;
        cancelPreviewFrame();
        setDragPreview(null);
        onDragStateChange?.(false);
      }
    };

    const handleWindowBlur = () => {
      activePointerRef.current = null;
      cancelPreviewFrame();
      setDragPreview(null);
      onDragStateChange?.(false);
    };

    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", handlePointerUp);
    window.addEventListener("pointercancel", handlePointerCancel);
    window.addEventListener("blur", handleWindowBlur);
    return () => {
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", handlePointerUp);
      window.removeEventListener("pointercancel", handlePointerCancel);
      window.removeEventListener("blur", handleWindowBlur);
      cancelPreviewFrame();
      if (suppressedClickTimerRef.current !== null) {
        window.clearTimeout(suppressedClickTimerRef.current);
      }
    };
  }, [onDragStateChange, onPlayCard]);

  const handleCardPointerDown = (cardId: CardId, event: ReactPointerEvent<HTMLButtonElement>) => {
    if (!event.isPrimary || event.button !== 0) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const dropTarget = document.querySelector("[data-play-drop-target]");
    const bounds = dropTarget?.getBoundingClientRect();
    activePointerRef.current = {
      pointerId: event.pointerId,
      cardId,
      start: { x: event.clientX, y: event.clientY },
      rect,
      dropBounds: bounds
        ? { left: bounds.left, top: bounds.top, width: bounds.width, height: bounds.height }
        : null,
      isDragging: false,
      isOverTable: false,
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
  const draggingCardId = dragPreview?.cardId;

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
                          className={draggingCardId === id ? "invisible" : ""}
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
                      className={draggingCardId === id ? "invisible" : ""}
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
                        className={draggingCardId === id ? "invisible" : ""}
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
                      className={draggingCardId === id ? "invisible" : ""}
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
      {dragPreview && (
        <div
          ref={dragPreviewRef}
          aria-hidden="true"
          className="pointer-events-none fixed z-[80]"
          style={{
            left: 0,
            top: 0,
            transform: `translate3d(${dragPreview.x - dragPreview.offsetX}px, ${dragPreview.y - dragPreview.offsetY}px, 0)`,
          }}
        >
          <PlayingCard
            cardId={dragPreview.cardId}
            size={cardSize}
            state="playable"
            style={{ transform: "none" }}
          />
        </div>
      )}
    </div>
  );
}
