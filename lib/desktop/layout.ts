// Where windows go. Pure geometry: the default cascade, the tiled arrangement,
// and the conversion that lets one remembered layout fit desktops of any size.
import { APP_IDS, type AppId } from "./model";

export interface WindowRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface StageSize {
  w: number;
  h: number;
}

export const MIN_WINDOW_W = 260;
export const MIN_WINDOW_H = 160;
export const TITLEBAR_H = 34;
/** Kept on screen so a window dragged off the edge can always be grabbed. */
const GRAB_MARGIN = 72;

/** Space the dock covers at the bottom of the stage. */
export const DOCK_CLEARANCE = 76;
/** Room kept clear on the left so the desktop icons stay reachable. */
const ICON_COLUMN_W = 88;
const EDGE = 16;
const GAP = 12;
/** Below this the desktop is a side panel: windows cascade instead of tiling. */
const NARROW_STAGE_W = 720;

export function clampRect(rect: WindowRect, stage: StageSize): WindowRect {
  const w = Math.max(MIN_WINDOW_W, Math.min(rect.w, Math.max(MIN_WINDOW_W, stage.w)));
  const h = Math.max(MIN_WINDOW_H, Math.min(rect.h, Math.max(MIN_WINDOW_H, stage.h)));
  return {
    w,
    h,
    x: Math.min(Math.max(rect.x, GRAB_MARGIN - w), Math.max(0, stage.w - GRAB_MARGIN)),
    y: Math.min(Math.max(rect.y, 0), Math.max(0, stage.h - TITLEBAR_H)),
  };
}

/** Icons on the left, work apps in the middle, the messenger down the right. */
function regions(stage: StageSize) {
  const height = Math.max(240, stage.h - DOCK_CLEARANCE) - 24;
  const chatW = Math.min(380, stage.w * 0.3);
  const chatX = stage.w - EDGE - chatW;
  const workX = ICON_COLUMN_W;
  return { height, chatW, chatX, workX, workW: chatX - GAP - workX };
}

/** Where a window opens when nothing is remembered: an overlapping cascade. */
export function defaultRect(app: AppId, stage: StageSize): WindowRect {
  if (stage.w < NARROW_STAGE_W) {
    const index = APP_IDS.indexOf(app);
    const height = Math.max(240, stage.h - DOCK_CLEARANCE);
    return clampRect(
      { x: 8 + index * 6, y: 8 + index * 26, w: stage.w - 16 - index * 6, h: height * 0.72 },
      stage,
    );
  }
  const { height: H, chatW, chatX, workX: L, workW: W } = regions(stage);
  const rects: Record<AppId, WindowRect> = {
    messenger: { x: chatX, y: EDGE, w: chatW, h: H },
    explorer: { x: L, y: EDGE, w: W * 0.64, h: H * 0.58 },
    terminal: { x: L + W * 0.3, y: EDGE + H * 0.44, w: W * 0.7, h: H * 0.54 },
    editor: { x: L + W * 0.14, y: 44, w: W * 0.8, h: H * 0.78 },
    imageViewer: { x: L + W * 0.08, y: 60, w: W * 0.82, h: H * 0.76 },
    browser: { x: L + W * 0.06, y: 72, w: W * 0.78, h: H * 0.72 },
    tasks: { x: L + W * 0.56, y: 28, w: W * 0.42, h: H * 0.52 },
    tools: { x: L + W * 0.2, y: 96, w: W * 0.62, h: H * 0.62 },
  };
  return clampRect(rects[app], stage);
}

/**
 * The tidy arrangement: the messenger down the right, every other app tiled
 * beside it without overlap. A loaded session opens like this, and the
 * arrange button returns to it.
 */
export function tiledRects(
  apps: readonly AppId[],
  stage: StageSize,
): Partial<Record<AppId, WindowRect>> {
  const rects: Partial<Record<AppId, WindowRect>> = {};
  if (stage.w < NARROW_STAGE_W) {
    for (const app of apps) rects[app] = defaultRect(app, stage);
    return rects;
  }
  const { height, chatW, chatX, workX, workW } = regions(stage);
  const work = apps.filter((app) => app !== "messenger");
  if (apps.includes("messenger")) {
    rects.messenger = clampRect({ x: chatX, y: EDGE, w: chatW, h: height }, stage);
  }
  // Without the messenger the work apps may use its column too.
  const width = apps.includes("messenger") ? workW : stage.w - EDGE - workX;
  const columns = work.length <= 2 ? 1 : work.length <= 4 ? 2 : 3;
  const rows = Math.ceil(work.length / columns);
  const cellH = (height - GAP * (rows - 1)) / rows;
  work.forEach((app, index) => {
    const row = Math.floor(index / columns);
    // A short last row stretches to the full width instead of leaving a hole.
    const inRow = row === rows - 1 ? work.length - row * columns : columns;
    const cellW = (width - GAP * (inRow - 1)) / inRow;
    const column = index - row * columns;
    rects[app] = clampRect(
      { x: workX + column * (cellW + GAP), y: EDGE + row * (cellH + GAP), w: cellW, h: cellH },
      stage,
    );
  });
  return rects;
}

/**
 * A remembered layout, as fractions of the stage. One layout serves every
 * session and every client, and those desktops are not all the same size.
 */
export type SavedLayout = Partial<Record<AppId, WindowRect>>;

function round(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}

export function toFractions(rect: WindowRect, stage: StageSize): WindowRect {
  return {
    x: round(rect.x / stage.w),
    y: round(rect.y / stage.h),
    w: round(rect.w / stage.w),
    h: round(rect.h / stage.h),
  };
}

export function fromFractions(saved: WindowRect, stage: StageSize): WindowRect {
  return clampRect(
    {
      x: Math.round(saved.x * stage.w),
      y: Math.round(saved.y * stage.h),
      w: Math.round(saved.w * stage.w),
      h: Math.round(saved.h * stage.h),
    },
    stage,
  );
}

/** Saved layouts cross the wire and sit in storage, so nothing is assumed. */
export function parseSavedLayout(value: unknown): SavedLayout {
  const layout: SavedLayout = {};
  if (typeof value !== "object" || value === null) return layout;
  for (const app of APP_IDS) {
    const rect = (value as Record<string, unknown>)[app];
    if (typeof rect !== "object" || rect === null) continue;
    const { x, y, w, h } = rect as Record<string, unknown>;
    if ([x, y, w, h].every((part) => typeof part === "number" && Number.isFinite(part))) {
      layout[app] = { x: x as number, y: y as number, w: w as number, h: h as number };
    }
  }
  return layout;
}
