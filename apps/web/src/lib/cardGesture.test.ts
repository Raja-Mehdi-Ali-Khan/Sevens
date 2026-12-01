import { describe, expect, it } from "vitest";
import { isCardSwipeToTable } from "./cardGesture";

const table = { left: 40, top: 100, width: 300, height: 360 };

describe("isCardSwipeToTable", () => {
  it("accepts an upward swipe that ends on the table", () => {
    expect(isCardSwipeToTable({ x: 120, y: 600 }, { x: 150, y: 400 }, table)).toBe(true);
  });

  it("rejects a short gesture or a swipe in the opposite direction", () => {
    expect(isCardSwipeToTable({ x: 120, y: 300 }, { x: 120, y: 270 }, table)).toBe(false);
    expect(isCardSwipeToTable({ x: 120, y: 200 }, { x: 120, y: 300 }, table)).toBe(false);
  });

  it("rejects an upward swipe that ends outside the table", () => {
    expect(isCardSwipeToTable({ x: 120, y: 600 }, { x: 350, y: 400 }, table)).toBe(false);
  });
});
