// The simulated OS: wallpaper, menu bar, replay bar, windows and dock. It owns
// the window manager state and the replay cursor; what each window shows is
// derived from the thread's events in lib/desktop/model.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useBbNavigate, useRpc } from "@get-bb/plugin-sdk/app";
import { toast } from "sonner";
import type { DeskEvent, ThreadSummary, rpcContract } from "../../server";
import { LoginScreen } from "./login";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";
import {
  APP_ICONS,
  APP_IDS,
  deriveDesktop,
  replaySteps,
  type AppId,
  type EditorDoc,
} from "@/lib/desktop/model";
import {
  BrowserApp,
  EditorApp,
  ExplorerApp,
  ImageViewerApp,
  MessengerApp,
  TasksApp,
  TerminalApp,
  ToolsApp,
  type LoadedFile,
  type LoadedImage,
  type OutboxEntry,
} from "./apps";
import {
  DOCK_CLEARANCE,
  clampRect,
  defaultRect,
  fromFractions,
  parseSavedLayout,
  tiledRects,
  toFractions,
  type SavedLayout,
  type StageSize,
  type WindowRect,
} from "@/lib/desktop/layout";
import { WindowFrame, type WindowState } from "./window";
import { useLocale, useStrings } from "@/hooks/useStrings";
import { INTL_TAG, type Locale, type Strings } from "@/lib/desktop/i18n";

const ACTIVE_POLL_MS = 900;
const IDLE_POLL_MS = 2_500;
const ERROR_POLL_MS = 4_000;
const REPLAY_STEP_MS = 800;
const SPEEDS = [1, 2, 4] as const;
/** A drag fires many commits in a row; one write after it settles is enough. */
const LAYOUT_SAVE_DELAY_MS = 400;

// ── Thread feed ─────────────────────────────────────────────────────────────

interface Feed {
  events: DeskEvent[];
  thread: ThreadSummary | null;
  /** False until the first pass over the thread's history has finished. */
  loaded: boolean;
  error: string | null;
}

const EMPTY_FEED: Feed = { events: [], thread: null, loaded: false, error: null };

function useThreadFeed(threadId: string | null, locale: Locale): Feed & { refresh: () => void } {
  const rpc = useRpc<typeof rpcContract>();
  const rpcRef = useRef(rpc);
  rpcRef.current = rpc;
  const [feed, setFeed] = useState<Feed>(EMPTY_FEED);
  const refreshRef = useRef<() => void>(() => {});

  useEffect(() => {
    setFeed(EMPTY_FEED);
    if (threadId === null) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let afterSeq = 0;
    let inFlight = false;
    let again = false;

    const tick = async () => {
      // One request at a time: two overlapping polls would append a page twice.
      if (inFlight) {
        again = true;
        return;
      }
      inFlight = true;
      let delay = IDLE_POLL_MS;
      try {
        const page = await rpcRef.current.call("feed", { threadId, afterSeq, locale });
        if (cancelled) return;
        afterSeq = page.lastSeq;
        setFeed((previous) => ({
          events: page.events.length === 0 ? previous.events : [...previous.events, ...page.events],
          thread: page.thread,
          loaded: previous.loaded || !page.hasMore,
          error: null,
        }));
        if (page.hasMore) delay = 0;
        else if (page.thread?.status === "active" || page.thread?.status === "starting") {
          delay = ACTIVE_POLL_MS;
        }
      } catch (cause) {
        if (cancelled) return;
        delay = ERROR_POLL_MS;
        setFeed((previous) => ({
          ...previous,
          error: cause instanceof Error ? cause.message : String(cause),
        }));
      } finally {
        inFlight = false;
      }
      if (cancelled) return;
      if (again) {
        again = false;
        delay = 0;
      }
      timer = setTimeout(() => void tick(), delay);
    };
    // An idle thread is polled slowly; a message just sent should not wait for it.
    refreshRef.current = () => {
      if (timer !== undefined) clearTimeout(timer);
      void tick();
    };
    void tick();

    return () => {
      cancelled = true;
      refreshRef.current = () => {};
      if (timer !== undefined) clearTimeout(timer);
    };
    // Item text is flattened server-side in one language, so switching
    // languages re-reads the thread instead of mixing the two.
  }, [threadId, locale]);

  const refresh = useCallback(() => refreshRef.current(), []);
  return { ...feed, refresh };
}

// ── Window manager ──────────────────────────────────────────────────────────

type Windows = Partial<Record<AppId, WindowState>>;

/**
 * The layout the user left behind, shared by every session. `null` while it
 * loads, so the first arrangement waits for it instead of jumping afterwards.
 */
function useSavedLayout(variant: "page" | "panel", s: Strings) {
  const rpc = useRpc<typeof rpcContract>();
  const [saved, setSaved] = useState<SavedLayout | null>(null);
  useEffect(() => {
    let cancelled = false;
    rpc.call("layout_get", { variant }).then(
      (result) => {
        if (!cancelled) setSaved(parseSavedLayout(result.layout));
      },
      // Without the remembered layout the desktop still works from defaults.
      () => {
        if (!cancelled) setSaved({});
      },
    );
    return () => {
      cancelled = true;
    };
  }, [rpc, variant]);

  const save = useCallback(
    (layout: SavedLayout) => {
      setSaved(layout);
      rpc.call("layout_set", { variant, layout }).catch((cause: unknown) => {
        toast.error(s.shell.layoutSaveFailed(cause instanceof Error ? cause.message : String(cause)));
      });
    },
    [rpc, variant, s],
  );
  return { saved, save };
}

function useWindowManager(stage: StageSize, remembered: SavedLayout | null) {
  const [windows, setWindows] = useState<Windows>({});
  const zCounter = useRef(10);
  const stageRef = useRef(stage);
  stageRef.current = stage;
  const rememberedRef = useRef(remembered);
  rememberedRef.current = remembered;
  // Only windows the user placed are remembered. One the agent opened at its
  // tile would otherwise be pinned to a spot that suits this session's window
  // count and no other.
  const placedByUser = useRef(new Set<AppId>());
  const [userLayoutVersion, setUserLayoutVersion] = useState(0);
  const commit = useCallback((apps: readonly AppId[]) => {
    for (const app of apps) placedByUser.current.add(app);
    setUserLayoutVersion((version) => version + 1);
  }, []);
  /** The apps placed since the last call; the caller saves exactly those. */
  const takePlaced = useCallback(() => {
    const apps = [...placedByUser.current];
    placedByUser.current.clear();
    return apps;
  }, []);

  /** Where `app` opens: where the user last left it, else `fallback`. */
  const placeOf = (app: AppId, fallback?: WindowRect): WindowRect => {
    const saved = rememberedRef.current?.[app];
    if (saved !== undefined) return fromFractions(saved, stageRef.current);
    return fallback ?? defaultRect(app, stageRef.current);
  };

  // A shrinking desktop must not strand a window outside it.
  useEffect(() => {
    if (stage.w === 0) return;
    setWindows((previous) => {
      const next: Windows = {};
      for (const app of APP_IDS) {
        const state = previous[app];
        if (state !== undefined) next[app] = { ...state, ...clampRect(state, stage) };
      }
      return next;
    });
  }, [stage.w, stage.h]);

  /** Opens, restores and raises. `pulse` marks a raise the agent caused. */
  const raise = useCallback((app: AppId, options?: { pulse?: boolean }) => {
    if (stageRef.current.w === 0) return;
    setWindows((previous) => {
      const z = (zCounter.current += 1);
      const existing = previous[app];
      const pulse = (existing?.pulse ?? 0) + (options?.pulse === true ? 1 : 0);
      return {
        ...previous,
        [app]:
          existing === undefined
            ? { ...placeOf(app), open: true, minimized: false, maximized: false, z, pulse }
            : { ...existing, open: true, minimized: false, z, pulse },
      };
    });
  }, []);

  const patch = useCallback((app: AppId, change: Partial<WindowState>) => {
    setWindows((previous) => {
      const existing = previous[app];
      return existing === undefined ? previous : { ...previous, [app]: { ...existing, ...change } };
    });
  }, []);

  /**
   * Opens exactly `apps`, stacked in the given order (last on top), and closes
   * the rest. Each window goes where the user last left it; apps never placed
   * take their tile. Used once per loaded session.
   */
  const arrange = useCallback((apps: readonly AppId[]) => {
    if (stageRef.current.w === 0) return;
    const tiles = tiledRects(apps, stageRef.current);
    setWindows((previous) => {
      const next: Windows = {};
      for (const app of APP_IDS) {
        const existing = previous[app];
        if (existing !== undefined) next[app] = { ...existing, open: false };
      }
      for (const app of apps) {
        const z = (zCounter.current += 1);
        next[app] = { ...placeOf(app, tiles[app]), open: true, minimized: false, maximized: false, z, pulse: 0 };
      }
      return next;
    });
  }, []);

  /** The arrange button: tiles the windows on screen, which the user then keeps. */
  const windowsRef = useRef(windows);
  windowsRef.current = windows;
  const tile = useCallback(() => {
    if (stageRef.current.w === 0) return;
    const shown = APP_IDS.filter(
      (app) => windowsRef.current[app]?.open === true && windowsRef.current[app]?.minimized === false,
    );
    const tiles = tiledRects(shown, stageRef.current);
    setWindows((previous) => {
      const next: Windows = { ...previous };
      for (const app of shown) {
        const existing = previous[app];
        const rect = tiles[app];
        if (existing !== undefined && rect !== undefined) next[app] = { ...existing, ...rect, maximized: false };
      }
      return next;
    });
    commit(shown);
  }, [commit]);

  /** Closes everything but `keep`, so a replay starts from a bare desktop. */
  const closeOthers = useCallback((keep: AppId) => {
    setWindows((previous) => {
      const next: Windows = {};
      for (const app of APP_IDS) {
        const state = previous[app];
        if (state !== undefined) next[app] = app === keep ? state : { ...state, open: false };
      }
      return next;
    });
  }, []);

  const shown = APP_IDS.filter((app) => windows[app]?.open === true && windows[app]?.minimized === false);
  const active = shown.reduce<AppId | null>(
    (top, app) => (top === null || (windows[app]?.z ?? 0) > (windows[top]?.z ?? 0) ? app : top),
    null,
  );
  return { windows, raise, patch, arrange, tile, commit, takePlaced, userLayoutVersion, closeOthers, active };
}

function useStageSize() {
  const ref = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState<StageSize>({ w: 0, h: 0 });
  useEffect(() => {
    const node = ref.current;
    if (node === null) return;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setSize((previous) =>
        previous.w === Math.round(width) && previous.h === Math.round(height)
          ? previous
          : { w: Math.round(width), h: Math.round(height) },
      );
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return { ref, size };
}

// ── Desktop ─────────────────────────────────────────────────────────────────

export function Desktop({
  threadId,
  variant,
  newChat = false,
}: {
  threadId: string | null;
  /** On the login screen, put the cursor in the new-chat prompt. */
  newChat?: boolean;
  /** "page" owns the whole route; "panel" sits beside the chat. */
  variant: "page" | "panel";
}) {
  const rpc = useRpc<typeof rpcContract>();
  const navigate = useBbNavigate();
  const s = useStrings();
  const feed = useThreadFeed(threadId, useLocale());
  const stage = useStageSize();
  const layout = useSavedLayout(variant, s);
  const manager = useWindowManager(stage.size, layout.saved);
  const { raise, arrange } = manager;

  // Remember where the user put things, a moment after they stop moving them.
  const windowsRef = useRef(manager.windows);
  windowsRef.current = manager.windows;
  const layoutRef = useRef(layout);
  layoutRef.current = layout;
  const stageSizeRef = useRef(stage.size);
  stageSizeRef.current = stage.size;
  useEffect(() => {
    if (manager.userLayoutVersion === 0) return;
    const timer = setTimeout(() => {
      const size = stageSizeRef.current;
      if (size.w === 0 || size.h === 0) return;
      const next: SavedLayout = { ...layoutRef.current.saved };
      for (const app of manager.takePlaced()) {
        const state = windowsRef.current[app];
        if (state !== undefined) next[app] = toFractions(state, size);
      }
      layoutRef.current.save(next);
    }, LAYOUT_SAVE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [manager.userLayoutVersion, manager.takePlaced]);

  // Replay: `position` is an index into `steps`; null means live at the tip.
  const steps = useMemo(() => replaySteps(feed.events), [feed.events]);
  const [position, setPosition] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<(typeof SPEEDS)[number]>(1);
  const [autoOpen, setAutoOpen] = useState(true);
  useEffect(() => {
    setPosition(null);
    setPlaying(false);
  }, [threadId]);

  const live = position === null;
  const cursor = live ? Number.POSITIVE_INFINITY : (steps[position] ?? 0);
  const desktop = useMemo(() => deriveDesktop(feed.events, cursor), [feed.events, cursor]);

  // Read through a ref: a live thread grows `steps` about once a second, and
  // restarting the interval that often would keep the playhead from moving.
  const stepCount = useRef(steps.length);
  stepCount.current = steps.length;
  useEffect(() => {
    if (!playing) return;
    const timer = setInterval(() => {
      setPosition((current) => {
        if (current === null) return null;
        return current + 1 >= stepCount.current ? null : current + 1;
      });
    }, REPLAY_STEP_MS / speed);
    return () => clearInterval(timer);
  }, [playing, speed]);
  // Reaching the tip ends the replay and rejoins the live thread.
  useEffect(() => {
    if (live) setPlaying(false);
  }, [live]);

  // Files the user opened from the explorer, shown beside the agent's own.
  const [userDocs, setUserDocs] = useState<EditorDoc[]>([]);
  useEffect(() => setUserDocs([]), [threadId]);
  const editorDocs = useMemo(() => [...desktop.editor, ...userDocs], [desktop.editor, userDocs]);

  // The agent's latest action brings its window forward. History loading is
  // one bulk arrival, not an action: it opens every app the session used, most
  // recently used on top, so a finished session does not load as a bare desktop.
  const raisedSeq = useRef(0);
  const booted = useRef(false);
  useEffect(() => {
    booted.current = false;
    raisedSeq.current = 0;
  }, [threadId]);
  useEffect(() => {
    if (!feed.loaded || stage.size.w === 0 || layout.saved === null) return;
    if (!booted.current) {
      booted.current = true;
      raisedSeq.current = desktop.focusSeq;
      arrange(
        APP_IDS.filter((app) => app === "messenger" || desktop.counts[app] > 0).sort(
          (a, b) => desktop.lastSeq[a] - desktop.lastSeq[b],
        ),
      );
      return;
    }
    if (desktop.focus === null || desktop.focusSeq === raisedSeq.current) return;
    raisedSeq.current = desktop.focusSeq;
    if (autoOpen) raise(desktop.focus, { pulse: true });
  }, [feed.loaded, stage.size.w, layout.saved, desktop, autoOpen, raise, arrange]);

  const fileCache = useRef(new Map<string, Promise<LoadedFile>>());
  // A relative path means a different file in another thread's workspace.
  useEffect(() => fileCache.current.clear(), [threadId]);
  const loadFile = useCallback(
    (path: string) => {
      let pending = fileCache.current.get(path);
      if (pending === undefined) {
        pending = rpc.call("read_file", { path, threadId }).then<LoadedFile, LoadedFile>(
          (file) => ({
            content: file.content,
            truncated: file.truncated,
            errorCode: file.errorCode,
            error: file.error,
          }),
          (cause: unknown) => ({
            content: null,
            truncated: false,
            errorCode: null,
            error: cause instanceof Error ? cause.message : String(cause),
          }),
        );
        fileCache.current.set(path, pending);
      }
      return pending;
    },
    [rpc, threadId],
  );

  const imageCache = useRef(new Map<string, Promise<LoadedImage>>());
  useEffect(() => imageCache.current.clear(), [threadId]);
  const loadImage = useCallback(
    (path: string) => {
      let pending = imageCache.current.get(path);
      if (pending === undefined) {
        pending = rpc.call("read_image", { path, threadId }).then<LoadedImage, LoadedImage>(
          (image) => ({
            dataUrl: image.dataUrl,
            mimeType: image.mimeType,
            sizeBytes: image.sizeBytes,
            errorCode: image.errorCode,
            error: image.error,
          }),
          (cause: unknown) => ({
            dataUrl: null,
            mimeType: null,
            sizeBytes: null,
            errorCode: null,
            error: cause instanceof Error ? cause.message : String(cause),
          }),
        );
        imageCache.current.set(path, pending);
      }
      return pending;
    },
    [rpc, threadId],
  );

  const openFile = (path: string) => {
    setUserDocs((previous) => [
      ...previous.filter((doc) => doc.path !== path),
      { key: `user:${path}:${Date.now()}`, seq: 0, path, kind: "read", changeKind: null, body: null, running: false },
    ]);
    raise("editor");
  };

  // A sent message shows at once; the feed confirms it a poll later (or, when
  // the agent is busy and BB queues it, whenever its turn starts).
  const [outbox, setOutbox] = useState<OutboxEntry[]>([]);
  useEffect(() => setOutbox([]), [threadId]);
  useEffect(() => {
    setOutbox((previous) => {
      const waiting = previous.filter(
        (entry) =>
          !feed.events.some(
            (event) => event.kind === "user" && event.seq > entry.afterSeq && event.text?.trim() === entry.text,
          ),
      );
      return waiting.length === previous.length ? previous : waiting;
    });
  }, [feed.events]);

  const send = async (text: string) => {
    if (threadId === null) return;
    const entry: OutboxEntry = {
      key: `out:${Date.now()}`,
      text,
      at: Date.now(),
      afterSeq: feed.events[feed.events.length - 1]?.seq ?? 0,
    };
    setOutbox((previous) => [...previous, entry]);
    setPosition(null);
    try {
      await rpc.call("send", { threadId, text });
      feed.refresh();
    } catch (cause) {
      setOutbox((previous) => previous.filter((waiting) => waiting.key !== entry.key));
      toast.error(cause instanceof Error ? cause.message : s.shell.sendFailed);
      throw cause;
    }
  };

  const busyApps = useMemo(() => {
    const busy = new Set<AppId>();
    if (desktop.chat.some((entry) => entry.streaming)) busy.add("messenger");
    if (desktop.explorer.some((view) => view.running)) busy.add("explorer");
    if (desktop.terminal.some((entry) => entry.running)) busy.add("terminal");
    if (desktop.editor.some((doc) => doc.running)) busy.add("editor");
    if (desktop.imageViewer.some((image) => image.running)) busy.add("imageViewer");
    if (desktop.browser.some((page) => page.running)) busy.add("browser");
    if (desktop.tasks.some((task) => task.status === "pending")) busy.add("tasks");
    if (desktop.tools.some((tool) => tool.status === "pending")) busy.add("tools");
    return busy;
  }, [desktop]);

  const renderApp = (app: AppId) => {
    switch (app) {
      case "messenger":
        return (
          <MessengerApp
            chat={desktop.chat}
            // Replaying the past should not show a message sent just now.
            outbox={live ? outbox : []}
            running={desktop.running}
            canSend={threadId !== null}
            onSend={send}
          />
        );
      case "explorer":
        return <ExplorerApp views={desktop.explorer} onOpenFile={openFile} />;
      case "terminal":
        return <TerminalApp entries={desktop.terminal} />;
      case "editor":
        return <EditorApp docs={editorDocs} loadFile={loadFile} />;
      case "imageViewer":
        return <ImageViewerApp images={desktop.imageViewer} loadImage={loadImage} />;
      case "browser":
        return <BrowserApp pages={desktop.browser} />;
      case "tasks":
        return <TasksApp plan={desktop.plan} tasks={desktop.tasks} />;
      case "tools":
        return <ToolsApp tools={desktop.tools} />;
    }
  };

  const subtitles: Partial<Record<AppId, string | null>> = {
    explorer: desktop.explorer[desktop.explorer.length - 1]?.location ?? null,
    editor: editorDocs[editorDocs.length - 1]?.path.split("/").pop() ?? null,
    imageViewer: desktop.imageViewer[desktop.imageViewer.length - 1]?.path?.split("/").pop() ?? null,
    browser: desktop.browser[desktop.browser.length - 1]?.address ?? null,
  };

  const stageForWindows: StageSize = { w: stage.size.w, h: Math.max(0, stage.size.h - DOCK_CLEARANCE) };

  return (
    <div className="agent-desktop-wallpaper relative flex h-full min-h-0 w-full flex-col overflow-hidden text-foreground">
      <MenuBar
        thread={feed.thread}
        running={desktop.running}
        variant={variant}
        autoOpen={autoOpen}
        onAutoOpen={setAutoOpen}
        onOpenFull={threadId === null ? null : () => navigate.toPluginPanel("desktop", { subPath: threadId })}
        onOpenThread={threadId === null ? null : () => navigate.toThread(threadId)}
        onSwitchThread={
          variant === "page" && threadId !== null ? () => navigate.toPluginPanel("desktop", { subPath: "" }) : null
        }
        onNewChat={threadId === null ? null : () => navigate.toPluginPanel("desktop", { subPath: "new" })}
        onTile={threadId === null || !feed.loaded ? null : manager.tile}
      />
      {threadId === null ? null : (
        <ReplayBar
          total={steps.length}
          position={position}
          playing={playing}
          speed={speed}
          onSeek={(next) => {
            setPosition(next >= steps.length - 1 ? null : Math.max(0, next));
          }}
          onLive={() => setPosition(null)}
          onTogglePlay={() => {
            // Play from the tip means "watch it again from the start".
            if (!playing && live) {
              manager.closeOthers("messenger");
              setPosition(0);
            }
            setPlaying(!playing);
          }}
          onSpeed={() => setSpeed(SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length])}
        />
      )}
      <div ref={stage.ref} className="relative min-h-0 flex-1">
        {threadId === null ? (
          <LoginScreen
            focusNewChat={newChat}
            onOpen={(id) => navigate.toPluginPanel("desktop", { subPath: id })}
          />
        ) : !feed.loaded ? (
          <BootScreen error={feed.error} />
        ) : (
          <>
            <DesktopIcons onOpen={raise} />
            {APP_IDS.map((app) => {
              const state = manager.windows[app];
              if (state === undefined || !state.open || state.minimized) return null;
              return (
                <WindowFrame
                  key={app}
                  title={s.app[app]}
                  subtitle={subtitles[app] ?? null}
                  icon={APP_ICONS[app]}
                  state={state}
                  stage={stageForWindows}
                  active={manager.active === app}
                  busy={busyApps.has(app)}
                  onFocus={() => {
                    if (manager.active !== app) raise(app);
                  }}
                  onRect={(rect) => manager.patch(app, rect)}
                  onRectCommit={() => manager.commit([app])}
                  onClose={() => manager.patch(app, { open: false, maximized: false })}
                  onMinimize={() => manager.patch(app, { minimized: true })}
                  onToggleMaximize={() => manager.patch(app, { maximized: !state.maximized })}
                >
                  {renderApp(app)}
                </WindowFrame>
              );
            })}
            <Dock
              windows={manager.windows}
              active={manager.active}
              counts={desktop.counts}
              busy={busyApps}
              attention={desktop.focus}
              attentionSeq={desktop.focusSeq}
              onActivate={(app) => {
                const state = manager.windows[app];
                if (state?.open === true && !state.minimized && manager.active === app) {
                  manager.patch(app, { minimized: true });
                } else {
                  raise(app);
                }
              }}
            />
          </>
        )}
      </div>
    </div>
  );
}

// ── Chrome ──────────────────────────────────────────────────────────────────

function useClock(intlTag: string): string {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 15_000);
    return () => clearInterval(timer);
  }, []);
  return now.toLocaleString(intlTag, { month: "short", day: "numeric", weekday: "short", hour: "2-digit", minute: "2-digit" });
}

function MenuBarButton({
  label,
  icon,
  pressed,
  onClick,
}: {
  label: string;
  icon: string;
  pressed?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={pressed}
      title={label}
      onClick={onClick}
      className={cn(
        "flex h-5 items-center gap-1 rounded px-1.5 outline-none hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring",
        pressed === true && "bg-accent text-accent-foreground",
      )}
    >
      <Icon name={icon} className="size-3.5" aria-hidden />
    </button>
  );
}

function MenuBar({
  thread,
  running,
  variant,
  autoOpen,
  onAutoOpen,
  onOpenFull,
  onOpenThread,
  onSwitchThread,
  onNewChat,
  onTile,
}: {
  thread: ThreadSummary | null;
  running: boolean;
  variant: "page" | "panel";
  autoOpen: boolean;
  onAutoOpen: (next: boolean) => void;
  onOpenFull: (() => void) | null;
  onOpenThread: (() => void) | null;
  onSwitchThread: (() => void) | null;
  onNewChat: (() => void) | null;
  onTile: (() => void) | null;
}) {
  const s = useStrings();
  const time = useClock(INTL_TAG[useLocale()]);
  return (
    <div className="agent-desktop-glass z-[1] flex h-7 shrink-0 items-center gap-2 border-b border-border/60 px-2.5 text-xs">
      <Icon name="Laptop" className="size-3.5 shrink-0" aria-hidden />
      <span className="shrink-0 font-semibold">Agent OS</span>
      <span className="min-w-0 truncate text-muted-foreground">
        {thread === null ? "" : (thread.title ?? s.shell.untitledThread)}
      </span>
      {thread === null ? null : (
        <span className="flex shrink-0 items-center gap-1 text-muted-foreground">
          <span className={cn("size-1.5 rounded-full", running ? "animate-pulse bg-success" : "bg-muted-foreground/50")} />
          {running ? s.status.running : s.status.idle}
        </span>
      )}
      <div className="ml-auto flex shrink-0 items-center gap-0.5">
        <MenuBarButton
          label={s.shell.autoOpen(autoOpen)}
          icon={autoOpen ? "Eye" : "EyeOff"}
          pressed={autoOpen}
          onClick={() => onAutoOpen(!autoOpen)}
        />
        {onTile === null ? null : <MenuBarButton label={s.shell.tileWindows} icon="GridView" onClick={onTile} />}
        {onNewChat === null ? null : <MenuBarButton label={s.shell.newChat} icon="MessageSquarePlus" onClick={onNewChat} />}
        {onSwitchThread === null ? null : <MenuBarButton label={s.shell.switchSession} icon="UserRound" onClick={onSwitchThread} />}
        {variant === "panel" && onOpenFull !== null ? <MenuBarButton label={s.shell.openFullScreen} icon="Maximize2" onClick={onOpenFull} /> : null}
        {variant === "page" && onOpenThread !== null ? <MenuBarButton label={s.shell.backToChat} icon="MessageSquare" onClick={onOpenThread} /> : null}
        <span className="ml-1.5 hidden tabular-nums text-muted-foreground sm:inline">{time}</span>
      </div>
    </div>
  );
}

function ReplayBar({
  total,
  position,
  playing,
  speed,
  onSeek,
  onLive,
  onTogglePlay,
  onSpeed,
}: {
  total: number;
  position: number | null;
  playing: boolean;
  speed: number;
  onSeek: (position: number) => void;
  onLive: () => void;
  onTogglePlay: () => void;
  onSpeed: () => void;
}) {
  const s = useStrings();
  const live = position === null;
  const shown = live ? Math.max(0, total - 1) : position;
  return (
    <div className="agent-desktop-glass z-[1] flex h-8 shrink-0 items-center gap-1.5 border-b border-border/60 px-2.5 text-xs">
      <MenuBarButton label={s.replay.previousStep} icon="ChevronLeft" onClick={() => onSeek(shown - 1)} />
      <MenuBarButton
        label={playing ? s.replay.pause : live ? s.replay.playFromStart : s.replay.play}
        icon={playing ? "Pause" : "Play"}
        onClick={onTogglePlay}
      />
      <MenuBarButton label={s.replay.nextStep} icon="ChevronRight" onClick={() => onSeek(shown + 1)} />
      <input
        type="range"
        aria-label={s.replay.timeline}
        min={0}
        max={Math.max(0, total - 1)}
        value={shown}
        disabled={total < 2}
        onChange={(event) => onSeek(Number(event.target.value))}
        className="mx-1 h-1 min-w-0 flex-1 cursor-pointer accent-[var(--timeline-accent)]"
      />
      <span className="shrink-0 tabular-nums text-muted-foreground">
        {total === 0 ? "0 / 0" : `${shown + 1} / ${total}`}
      </span>
      <button
        type="button"
        onClick={onSpeed}
        aria-label={s.replay.speed(speed)}
        className="h-5 shrink-0 rounded px-1.5 tabular-nums outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
      >
        {speed}×
      </button>
      <button
        type="button"
        onClick={onLive}
        aria-pressed={live}
        className={cn(
          "flex h-5 shrink-0 items-center gap-1 rounded px-1.5 font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring",
          live ? "bg-destructive text-destructive-foreground" : "text-muted-foreground hover:bg-accent",
        )}
      >
        <span className={cn("size-1.5 rounded-full bg-current", live && "animate-pulse")} />
        LIVE
      </button>
    </div>
  );
}

function DesktopIcons({ onOpen }: { onOpen: (app: AppId) => void }) {
  const s = useStrings();
  const [selected, setSelected] = useState<AppId | null>(null);
  return (
    <ul aria-label={s.shell.desktopIcons} className="absolute left-3 top-3 hidden flex-col gap-1 sm:flex">
      {APP_IDS.map((app) => (
        <li key={app}>
          <button
            type="button"
            onClick={() => setSelected(app)}
            onDoubleClick={() => onOpen(app)}
            onKeyDown={(event) => {
              if (event.key === "Enter") onOpen(app);
            }}
            onBlur={() => setSelected((current) => (current === app ? null : current))}
            title={s.shell.iconHint(s.app[app])}
            className={cn(
              "flex w-[68px] flex-col items-center gap-1 rounded-lg p-1.5 text-[11px] outline-none focus-visible:ring-2 focus-visible:ring-ring",
              selected === app ? "bg-accent/80 text-accent-foreground" : "hover:bg-accent/40",
            )}
          >
            <span className="agent-desktop-glass flex size-10 items-center justify-center rounded-xl border border-border/60 shadow-sm">
              <Icon name={APP_ICONS[app]} className="size-5" aria-hidden />
            </span>
            <span className="w-full truncate text-center font-medium">{s.app[app]}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

function Dock({
  windows,
  active,
  counts,
  busy,
  attention,
  attentionSeq,
  onActivate,
}: {
  windows: Windows;
  active: AppId | null;
  counts: Record<AppId, number>;
  busy: ReadonlySet<AppId>;
  attention: AppId | null;
  attentionSeq: number;
  onActivate: (app: AppId) => void;
}) {
  const s = useStrings();
  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-2 z-[9999] flex justify-center px-2">
      <ul aria-label="Dock" className="agent-desktop-glass pointer-events-auto flex max-w-full items-end gap-1 overflow-x-auto rounded-2xl border border-border/60 p-1.5 shadow-lg">
        {APP_IDS.map((app) => {
          const state = windows[app];
          const open = state?.open === true;
          return (
            <li key={app} className="relative shrink-0">
              <button
                type="button"
                onClick={() => onActivate(app)}
                aria-label={s.shell.dockLabel(s.app[app], counts[app])}
                title={s.app[app]}
                className={cn(
                  "relative flex size-11 items-center justify-center rounded-xl border border-border/60 bg-card shadow-sm outline-none transition-transform hover:-translate-y-1 hover:scale-110 focus-visible:ring-2 focus-visible:ring-ring",
                  active === app && "bg-accent",
                )}
              >
                {/* Re-keyed per event so the bounce restarts each time the
                    agent touches this app, without remounting the button. */}
                <span
                  key={attention === app ? attentionSeq : 0}
                  className={cn("flex", attention === app && attentionSeq > 0 && "agent-desktop-bounce")}
                >
                  <Icon name={APP_ICONS[app]} className="size-5" aria-hidden />
                </span>
                {busy.has(app) ? (
                  <span className="absolute -right-0.5 -top-0.5 flex size-3.5 items-center justify-center rounded-full bg-card">
                    <Icon name="Loading" className="size-3 animate-spin" aria-hidden />
                  </span>
                ) : counts[app] > 0 ? (
                  <span className="absolute -right-1 -top-1 min-w-4 rounded-full bg-destructive px-1 text-center text-[9px] font-semibold leading-4 text-destructive-foreground">
                    {counts[app] > 99 ? "99+" : counts[app]}
                  </span>
                ) : null}
              </button>
              <span
                aria-hidden
                className={cn(
                  "absolute -bottom-1 left-1/2 size-1 -translate-x-1/2 rounded-full",
                  open ? "bg-foreground/70" : "bg-transparent",
                )}
              />
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function BootScreen({ error }: { error: string | null }) {
  const s = useStrings();
  return (
    <div role="status" className="flex h-full flex-col items-center justify-center gap-3 text-sm text-muted-foreground">
      <Icon name="Laptop" className="size-10" aria-hidden />
      {error === null ? (
        <p className="flex items-center gap-2">
          <Icon name="Loading" className="size-4 animate-spin" aria-hidden />
          {s.shell.loadingSession}
        </p>
      ) : (
        <p className="max-w-sm text-center text-destructive-text">{s.shell.sessionFailed(error)}</p>
      )}
    </div>
  );
}
