import { afterEach, describe, expect, it, vi } from "vitest";
import { hasSeenCardTip, markCardTipSeen } from "./appSettings";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("card-use tip", () => {
  it("persists when the tip has been seen", () => {
    const storage = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
    });

    expect(hasSeenCardTip()).toBe(false);
    markCardTipSeen();
    expect(hasSeenCardTip()).toBe(true);
  });
});
