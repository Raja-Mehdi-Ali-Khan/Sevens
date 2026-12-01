import { afterEach, describe, expect, it, vi } from "vitest";
import { triggerHaptic, type HapticAction } from "./haptics";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("triggerHaptic", () => {
  it.each([
    ["play", 12],
    ["pass", [12, 42, 12]],
    ["round-win", [18, 45, 28]],
    ["match-win", [24, 55, 36, 55, 80]],
    ["match-loss", [38, 60, 18]],
  ] as const)("uses the %s vibration pattern", (action: HapticAction, pattern) => {
    const vibrate = vi.fn(() => true);
    vi.stubGlobal("navigator", { vibrate });

    triggerHaptic(action);

    expect(vibrate).toHaveBeenCalledWith(pattern);
  });

  it("does nothing when vibration is unavailable", () => {
    vi.stubGlobal("navigator", {});
    expect(() => triggerHaptic("play")).not.toThrow();
  });

});
