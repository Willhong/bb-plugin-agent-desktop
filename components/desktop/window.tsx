// One draggable, resizable window. It owns only the pointer gestures; where
// it sits, whether it is open, and its stacking order belong to the desktop.
import { useRef } from "react";
import type { PointerEvent as ReactPointerEvent, ReactNode } from "react";
import { Icon } from "@/components/ui/icon";
import {
  MIN_WINDOW_W,
  TITLEBAR_H,
  clampRect,
  type StageSize,
  type WindowRect,
} from "@/lib/desktop/layout";
import { cn } from "@/lib/utils";
import { useStrings } from "@/hooks/useStrings";

export interface WindowState extends WindowRect {
  open: boolean;
  minimized: boolean;
  maximized: boolean;
  z: number;
  /** Bumped on every agent-driven raise so the frame can pulse once. */
  pulse: number;
}

type Gesture = "move" | "e" | "s" | "se" | "w" | "sw";

interface GestureStart {
  gesture: Gesture;
  pointerX: number;
  pointerY: number;
  rect: WindowRect;
  /** A press that never moved is a click, not a placement worth remembering. */
  moved: boolean;
}

export function WindowFrame({
  title,
  subtitle,
  icon,
  state,
  stage,
  active,
  busy,
  onFocus,
  onRect,
  onRectCommit,
  onClose,
  onMinimize,
  onToggleMaximize,
  children,
}: {
  title: string;
  subtitle: string | null;
  icon: string;
  state: WindowState;
  stage: StageSize;
  active: boolean;
  busy: boolean;
  onFocus: () => void;
  onRect: (rect: WindowRect) => void;
  /** The drag or resize ended; the rect is now where the user wants it. */
  onRectCommit: () => void;
  onClose: () => void;
  onMinimize: () => void;
  onToggleMaximize: () => void;
  children: ReactNode;
}) {
  const s = useStrings();
  const start = useRef<GestureStart | null>(null);

  const begin = (gesture: Gesture) => (event: ReactPointerEvent<HTMLElement>) => {
    if (event.button !== 0 || state.maximized) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    start.current = {
      gesture,
      pointerX: event.clientX,
      pointerY: event.clientY,
      rect: { x: state.x, y: state.y, w: state.w, h: state.h },
      moved: false,
    };
  };

  const move = (event: ReactPointerEvent<HTMLElement>) => {
    const from = start.current;
    if (from === null) return;
    const dx = event.clientX - from.pointerX;
    const dy = event.clientY - from.pointerY;
    if (dx !== 0 || dy !== 0) from.moved = true;
    const next = { ...from.rect };
    if (from.gesture === "move") {
      next.x += dx;
      next.y += dy;
    }
    if (from.gesture === "e" || from.gesture === "se") next.w += dx;
    if (from.gesture === "s" || from.gesture === "se" || from.gesture === "sw") next.h += dy;
    if (from.gesture === "w" || from.gesture === "sw") {
      // The right edge stays put while the left edge follows the pointer.
      const w = Math.max(MIN_WINDOW_W, from.rect.w - dx);
      next.x = from.rect.x + (from.rect.w - w);
      next.w = w;
    }
    onRect(clampRect(next, stage));
  };

  const end = (event: ReactPointerEvent<HTMLElement>) => {
    if (start.current === null) return;
    const { moved } = start.current;
    start.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    if (moved) onRectCommit();
  };

  const gestureProps = (gesture: Gesture) => ({
    onPointerDown: begin(gesture),
    onPointerMove: move,
    onPointerUp: end,
    onPointerCancel: end,
  });

  const rect: WindowRect = state.maximized
    ? { x: 0, y: 0, w: stage.w, h: stage.h }
    : state;

  return (
    <section
      role="dialog"
      aria-label={title}
      onPointerDownCapture={onFocus}
      className={cn(
        "agent-desktop-window absolute flex flex-col overflow-hidden border bg-card text-card-foreground",
        state.maximized ? "rounded-none" : "rounded-xl",
        active ? "border-border shadow-xl" : "border-border/70 shadow-md",
      )}
      style={{
        left: rect.x,
        top: rect.y,
        width: rect.w,
        height: rect.h,
        zIndex: state.z,
      }}
    >
      <header
        {...gestureProps("move")}
        onDoubleClick={onToggleMaximize}
        className={cn(
          "flex shrink-0 touch-none select-none items-center gap-2 border-b border-border px-3",
          active ? "bg-muted" : "bg-muted/50",
          state.maximized ? "cursor-default" : "cursor-grab active:cursor-grabbing",
        )}
        style={{ height: TITLEBAR_H }}
      >
        <div
          className="group flex items-center gap-1.5"
          onPointerDown={(event) => event.stopPropagation()}
          onDoubleClick={(event) => event.stopPropagation()}
        >
          <TrafficLight label={s.window.close(title)} tone="bg-destructive" glyph="X" onClick={onClose} dim={!active} />
          <TrafficLight label={s.window.minimize(title)} tone="bg-warning" glyph="ChevronDown" onClick={onMinimize} dim={!active} />
          <TrafficLight
            label={state.maximized ? s.window.restore(title) : s.window.maximize(title)}
            tone="bg-success"
            glyph={state.maximized ? "Minimize2" : "Maximize2"}
            onClick={onToggleMaximize}
            dim={!active}
          />
        </div>
        <div
          className={cn(
            "flex min-w-0 flex-1 items-center justify-center gap-1.5 text-xs font-medium",
            active ? "text-foreground" : "text-muted-foreground",
          )}
        >
          <Icon name={icon} className="size-3.5 shrink-0" aria-hidden />
          <span className="truncate">{title}</span>
          {subtitle === null ? null : (
            <span className="truncate font-normal text-muted-foreground">— {subtitle}</span>
          )}
        </div>
        {/* Balances the traffic lights so the title stays centered. */}
        <div className="flex w-[54px] shrink-0 justify-end">
          {busy ? (
            <Icon
              name="Loading"
              className="size-3.5 animate-spin text-muted-foreground"
              aria-label={s.status.running}
            />
          ) : null}
        </div>
      </header>
      <div className="relative min-h-0 flex-1">{children}</div>
      {/* Re-keyed per agent event so the ring animation restarts without
          remounting the window's content. */}
      {state.pulse > 0 ? (
        <div
          key={state.pulse}
          aria-hidden
          className="agent-desktop-pulse pointer-events-none absolute inset-0 rounded-[inherit]"
        />
      ) : null}
      {state.maximized ? null : (
        <>
          <div {...gestureProps("e")} className="absolute inset-y-0 right-0 w-1.5 cursor-ew-resize touch-none" />
          <div {...gestureProps("w")} className="absolute inset-y-0 left-0 w-1.5 cursor-ew-resize touch-none" />
          <div {...gestureProps("s")} className="absolute inset-x-0 bottom-0 h-1.5 cursor-ns-resize touch-none" />
          <div {...gestureProps("sw")} className="absolute bottom-0 left-0 size-4 cursor-nesw-resize touch-none" />
          <div {...gestureProps("se")} className="absolute bottom-0 right-0 size-4 cursor-nwse-resize touch-none" />
        </>
      )}
    </section>
  );
}

function TrafficLight({
  label,
  tone,
  glyph,
  dim,
  onClick,
}: {
  label: string;
  tone: string;
  glyph: string;
  dim: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className={cn(
        "flex size-3 items-center justify-center rounded-full text-background outline-none ring-offset-1 ring-offset-muted focus-visible:ring-2 focus-visible:ring-ring",
        dim ? "bg-muted-foreground/40" : tone,
      )}
    >
      <Icon
        name={glyph}
        className="size-2 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100"
        aria-hidden
      />
    </button>
  );
}
