import { describe, expect, it } from "vitest";
import {
  DOCK_CLEARANCE,
  defaultRect,
  fromFractions,
  parseSavedLayout,
  tiledRects,
  toFractions,
  type WindowRect,
} from "../lib/desktop/layout";
import { APP_IDS, type AppId } from "../lib/desktop/model";

const stage = { w: 1440, h: 800 };

function overlaps(a: WindowRect, b: WindowRect): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

describe("tiledRects", () => {
  it("puts the messenger down the right edge and tiles the rest without overlap", () => {
    for (let count = 1; count <= APP_IDS.length; count += 1) {
      const apps = APP_IDS.slice(0, count);
      const rects = tiledRects(apps, stage);
      const placed = apps.map((app) => rects[app] as WindowRect);
      for (let i = 0; i < placed.length; i += 1) {
        for (let j = i + 1; j < placed.length; j += 1) {
          expect(overlaps(placed[i], placed[j]), `${apps[i]} × ${apps[j]} of ${count}`).toBe(false);
        }
      }
      const chat = rects.messenger as WindowRect;
      for (const app of apps.filter((id) => id !== "messenger")) {
        expect((rects[app] as WindowRect).x + (rects[app] as WindowRect).w).toBeLessThanOrEqual(chat.x);
      }
      expect(chat.x + chat.w).toBeLessThanOrEqual(stage.w);
    }
  });

  it("keeps every window above the dock and clear of the desktop icons", () => {
    const rects = tiledRects(APP_IDS, stage);
    for (const app of APP_IDS) {
      const rect = rects[app] as WindowRect;
      expect(rect.y + rect.h).toBeLessThanOrEqual(stage.h - DOCK_CLEARANCE);
      expect(rect.x).toBeGreaterThanOrEqual(80);
    }
  });

  it("cascades in a side panel too narrow to tile", () => {
    const narrow = { w: 560, h: 800 };
    const apps: AppId[] = ["messenger", "terminal"];
    const rects = tiledRects(apps, narrow);
    expect(rects.messenger).toEqual(defaultRect("messenger", narrow));
    expect(rects.terminal).toEqual(defaultRect("terminal", narrow));
  });
});

describe("remembered layout", () => {
  it("survives a round trip and scales with the desktop", () => {
    const rect = { x: 288, y: 80, w: 720, h: 400 };
    const saved = toFractions(rect, stage);
    expect(fromFractions(saved, stage)).toEqual(rect);
    // Half the desktop: the window keeps its place relative to it.
    expect(fromFractions(saved, { w: 720, h: 400 })).toEqual({ x: 144, y: 40, w: 360, h: 200 });
  });

  it("clamps a remembered window back onto a smaller desktop", () => {
    const saved = toFractions({ x: 1300, y: 700, w: 600, h: 300 }, stage);
    const restored = fromFractions(saved, { w: 800, h: 500 });
    expect(restored.x).toBeLessThanOrEqual(800 - 72);
    expect(restored.y).toBeLessThanOrEqual(500 - 34);
  });

  it("drops anything that is not a finite rect for a known app", () => {
    expect(
      parseSavedLayout({
        terminal: { x: 0.1, y: 0.2, w: 0.5, h: 0.5 },
        editor: { x: "0.1", y: 0, w: 1, h: 1 },
        browser: { x: Number.NaN, y: 0, w: 1, h: 1 },
        calculator: { x: 0, y: 0, w: 1, h: 1 },
      }),
    ).toEqual({ terminal: { x: 0.1, y: 0.2, w: 0.5, h: 0.5 } });
    expect(parseSavedLayout(null)).toEqual({});
  });
});
