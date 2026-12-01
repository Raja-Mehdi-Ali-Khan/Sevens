import { useEffect, useState } from "react";
import * as m from "motion/react-m";
import { useAppReducedMotion } from "../lib/appSettings";
import { playActionSound } from "../lib/sounds";
import emblem from "../assets/brand/emblem.svg";

const SHUFFLE_MS = 1100;
const CARD_WIDTH = 52;
const CARD_HEIGHT = 74;

const SEAT_TARGETS = [
  { left: 50, top: 13, rotation: -8 },
  { left: 84, top: 50, rotation: 8 },
  { left: 50, top: 87, rotation: -4 },
  { left: 16, top: 50, rotation: 6 },
] as const;

const DEALS = Array.from({ length: 12 }, (_, index) => {
  const seat = SEAT_TARGETS[index % SEAT_TARGETS.length]!;
  const spread = Math.floor(index / SEAT_TARGETS.length) - 1;
  return {
    ...seat,
    offsetX: spread * 4,
    offsetY: spread * 3,
    index,
  };
});

interface DealAnimationProps {
  onComplete: () => void;
}

function CardBack() {
  return (
    <div className="relative flex h-full w-full flex-col items-center justify-center gap-0.5 overflow-hidden rounded-lg border border-[var(--acc)] bg-[var(--back)] px-1 shadow-lg">
      <div className="absolute inset-[4px] rounded-md border border-[var(--edge)]" />
      <img src={emblem} alt="" className="relative h-4 w-4 shrink-0" />
      <svg aria-hidden="true" viewBox="0 0 42 10" className="relative h-2.5 w-[42px] shrink-0 text-[var(--acc)]">
        <text
          x="21"
          y="8"
          textAnchor="middle"
          textLength="40"
          lengthAdjust="spacingAndGlyphs"
          fontSize="7"
          fontWeight="700"
          fill="currentColor"
        >
          SEVENS
        </text>
      </svg>
    </div>
  );
}

export function DealAnimation({ onComplete }: DealAnimationProps) {
  const shouldReduceMotion = useAppReducedMotion();
  const [dealing, setDealing] = useState(false);

  useEffect(() => {
    playActionSound("shuffle");
    const timer = window.setTimeout(() => {
      setDealing(true);
      playActionSound("deal");
    }, SHUFFLE_MS);
    return () => window.clearTimeout(timer);
  }, []);

  if (shouldReduceMotion) return null;

  const left = (percent: number, offset = 0) =>
    `calc(${percent}% - ${CARD_WIDTH / 2}px + ${offset}px)`;
  const top = (percent: number, offset = 0) =>
    `calc(${percent}% - ${CARD_HEIGHT / 2}px + ${offset}px)`;

  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 z-[25] overflow-hidden">
      {!dealing ? (
        <div className="absolute inset-0">
          {[0, 1, 2].map((layer) => (
            <m.div
              key={layer}
              initial={{ x: 0, y: 0, rotate: (layer - 1) * 5, opacity: 0 }}
              animate={{
                x: [0, -16, 13, -10, 0],
                y: [0, -7, 8, -5, 0],
                rotate: [(layer - 1) * 5, -12, 10, -8, (layer - 1) * 5],
                opacity: [0, 1, 1, 1, 0],
              }}
              transition={{
                duration: SHUFFLE_MS / 1000,
                delay: layer * 0.04,
                ease: "easeInOut",
                times: [0, 0.2, 0.45, 0.72, 1],
              }}
              style={{
                position: "absolute",
                left: left(50),
                top: top(50),
                width: CARD_WIDTH,
                height: CARD_HEIGHT,
                transformOrigin: "center center",
              }}
            >
              <CardBack />
            </m.div>
          ))}
        </div>
      ) : (
        DEALS.map((deal) => (
          <m.div
            key={deal.index}
            initial={{
              left: left(50),
              top: top(50),
              opacity: 0,
              scale: 0.85,
              rotate: 0,
            }}
            animate={{
              left: [left(50), left(deal.left, deal.offsetX)],
              top: [top(50), top(deal.top, deal.offsetY)],
              opacity: [1, 0],
              scale: [1, 0.7],
              rotate: [0, deal.rotation],
            }}
            transition={{
              duration: 0.5,
              delay: deal.index * 0.065,
              ease: "easeIn",
            }}
            onAnimationComplete={() => {
              if (deal.index === DEALS.length - 1) onComplete();
            }}
            style={{
              position: "absolute",
              width: CARD_WIDTH,
              height: CARD_HEIGHT,
              transformOrigin: "center center",
            }}
          >
            <CardBack />
          </m.div>
        ))
      )}
    </div>
  );
}
