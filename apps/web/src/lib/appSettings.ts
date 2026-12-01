import { useReducedMotion } from "motion/react";

const CARD_TIP_STORAGE_KEY = "sevens.card-tip-seen";

export function hasSeenCardTip(): boolean {
  return typeof localStorage !== "undefined" && localStorage.getItem(CARD_TIP_STORAGE_KEY) === "true";
}

export function markCardTipSeen(): void {
  if (typeof localStorage !== "undefined") {
    localStorage.setItem(CARD_TIP_STORAGE_KEY, "true");
  }
}

export function useAppReducedMotion(): boolean {
  const systemPrefersReducedMotion = useReducedMotion();
  return systemPrefersReducedMotion ?? false;
}
