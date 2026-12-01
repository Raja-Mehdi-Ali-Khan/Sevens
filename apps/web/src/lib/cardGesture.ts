import type { RectLike } from "./flight";

export interface PointerPoint {
  x: number;
  y: number;
}

export function isCardSwipeToTable(
  start: PointerPoint,
  end: PointerPoint,
  table: RectLike,
  minimumSwipeDistance = 48,
): boolean {
  const deltaY = start.y - end.y;
  const insideTable =
    end.x >= table.left &&
    end.x <= table.left + table.width &&
    end.y >= table.top &&
    end.y <= table.top + table.height;

  return deltaY >= minimumSwipeDistance && insideTable;
}
