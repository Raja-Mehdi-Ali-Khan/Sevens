export type HapticAction = "play" | "pass" | "round-win" | "match-win" | "match-loss";

const HAPTIC_PATTERNS: Record<HapticAction, number | number[]> = {
  play: 12,
  pass: [12, 42, 12],
  "round-win": [18, 45, 28],
  "match-win": [24, 55, 36, 55, 80],
  "match-loss": [38, 60, 18],
};

export function triggerHaptic(action: HapticAction): void {
  if (typeof navigator === "undefined" || typeof navigator.vibrate !== "function") return;
  navigator.vibrate(HAPTIC_PATTERNS[action]);
}
