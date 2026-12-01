import { AnimatePresence } from "motion/react";
import * as m from "motion/react-m";
import { useAppReducedMotion } from "../lib/appSettings";
import type { Toast } from "../state/gameState";

interface ToastContainerProps {
  toasts: Toast[];
  onDismiss: (id: string) => void;
}

export function ToastContainer({ toasts, onDismiss }: ToastContainerProps) {
  const shouldReduceMotion = useAppReducedMotion();
  const visibleToasts = toasts.slice(-2);

  return (
    <div className="fixed top-12 left-2 right-2 max-w-[440px] mx-auto z-40 flex flex-col items-center gap-1.5 pointer-events-none">
      <AnimatePresence initial={false}>
        {visibleToasts.map((toast) => (
          <m.div
            key={toast.id}
            initial={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0, transition: { duration: shouldReduceMotion ? 0.12 : 0.15, ease: "easeOut" } }}
            exit={shouldReduceMotion ? { opacity: 0, transition: { duration: 0.12 } } : { opacity: 0, y: -8, transition: { duration: 0.12, ease: "easeIn" } }}
            className="theme-toast w-fit max-w-full px-3 py-1 rounded-full shadow-lg pointer-events-auto flex items-center justify-between gap-2"
          >
            <span className="min-w-0 text-xs leading-snug line-clamp-2 flex-1">
              {toast.message}
            </span>
            <button
              type="button"
              onClick={() => onDismiss(toast.id)}
              className="shrink-0 w-7 h-7 flex items-center justify-center text-[var(--mut)] hover:text-[var(--tx)] text-base font-bold touch-manipulation cursor-pointer"
              aria-label="Dismiss toast"
            >
              &times;
            </button>
          </m.div>
        ))}
      </AnimatePresence>
    </div>
  );
}
