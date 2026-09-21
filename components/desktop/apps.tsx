// The contents of each window. Every app renders one slice of DesktopState and
// keeps only view state of its own (which tab, which history entry).
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { KeyboardEvent, ReactNode } from "react";
import {
  Markdown,
  experimental_Diff as Diff,
  experimental_SourceCode as SourceCode,
} from "@get-bb/plugin-sdk/app";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";
import { useLocale, useStrings } from "@/hooks/useStrings";
import { INTL_TAG, type Strings } from "@/lib/desktop/i18n";
import { normalizePatch } from "@/lib/desktop/model";
import type {
  BrowserPage,
  ChatEntry,
  EditorDoc,
  ExplorerView,
  FileEntry,
  ImageView,
  PlanState,
  TaskEntry,
  TerminalEntry,
  ToolEntry,
} from "@/lib/desktop/model";

// ── Shared ──────────────────────────────────────────────────────────────────

function EmptyApp({ icon, children }: { icon: string; children: ReactNode }) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center text-xs text-muted-foreground">
      <Icon name={icon} className="size-8 opacity-40" aria-hidden />
      <p>{children}</p>
    </div>
  );
}

/**
 * Shows the newest entry until the user picks an older one. The next arrival
 * takes the view back: a window exists to show what the agent is doing now.
 */
function useFollowLatest<T extends { key: string }>(list: readonly T[]) {
  const [picked, setPicked] = useState<string | null>(null);
  const tipKey = list[list.length - 1]?.key ?? null;
  useEffect(() => {
    setPicked(null);
  }, [tipKey]);
  const pickedIndex = picked === null ? -1 : list.findIndex((entry) => entry.key === picked);
  const index = pickedIndex === -1 ? list.length - 1 : pickedIndex;
  return {
    current: list[index] ?? null,
    index,
    pick: setPicked,
    step: (delta: number) => {
      const next = list[index + delta];
      if (next !== undefined) setPicked(next.key);
    },
  };
}

/** Keeps a log pinned to the bottom unless the user scrolled up to read. */
function useStickToBottom(dependency: unknown) {
  const ref = useRef<HTMLDivElement | null>(null);
  const pinned = useRef(true);
  useLayoutEffect(() => {
    const node = ref.current;
    if (node !== null && pinned.current) node.scrollTop = node.scrollHeight;
  }, [dependency]);
  const onScroll = () => {
    const node = ref.current;
    if (node === null) return;
    pinned.current = node.scrollHeight - node.scrollTop - node.clientHeight < 48;
  };
  return { ref, onScroll };
}

function basename(path: string): string {
  return path.replace(/\/$/, "").split("/").pop() || path;
}

function ToolbarButton({
  label,
  icon,
  disabled,
  pressed,
  onClick,
}: {
  label: string;
  icon: string;
  disabled?: boolean;
  pressed?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={pressed}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-35",
        pressed === true && "bg-accent text-accent-foreground",
      )}
    >
      <Icon name={icon} className="size-3.5" aria-hidden />
    </button>
  );
}

// ── Messenger ───────────────────────────────────────────────────────────────

function clock(at: number, intlTag: string): string {
  return new Date(at).toLocaleTimeString(intlTag, { hour: "2-digit", minute: "2-digit" });
}

/** A message the user sent that the thread's feed has not echoed back yet. */
export interface OutboxEntry {
  key: string;
  text: string;
  at: number;
  /** The feed's tip when it was sent; the echo is a user event after it. */
  afterSeq: number;
}

export function MessengerApp({
  chat,
  outbox,
  running,
  canSend,
  onSend,
}: {
  chat: readonly ChatEntry[];
  outbox: readonly OutboxEntry[];
  running: boolean;
  canSend: boolean;
  onSend: (text: string) => Promise<void>;
}) {
  const s = useStrings();
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const last = chat[chat.length - 1];
  const scroll = useStickToBottom(`${chat.length}:${last?.text.length ?? 0}:${running}:${outbox.length}`);
  const waiting = running && !(last?.role === "assistant" && last.streaming);

  const submit = async () => {
    const text = draft.trim();
    if (text === "" || sending || !canSend) return;
    setSending(true);
    try {
      await onSend(text);
      setDraft("");
    } finally {
      setSending(false);
    }
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    // Enter also confirms an IME composition (Korean, Japanese); that Enter
    // must not send the half-composed message.
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    void submit();
  };

  return (
    <div className="flex h-full flex-col">
      <div className="flex shrink-0 items-center gap-2 border-b border-border px-3 py-2">
        <div className="flex size-7 items-center justify-center rounded-full bg-primary text-primary-foreground">
          <Icon name="Bot" className="size-4" aria-hidden />
        </div>
        <div className="min-w-0 leading-tight">
          <p className="truncate text-xs font-medium">Agent</p>
          <p className="flex items-center gap-1 text-[11px] text-muted-foreground">
            <span className={cn("size-1.5 rounded-full", running ? "bg-success" : "bg-muted-foreground/50")} />
            {running ? s.status.working : s.status.waiting}
          </p>
        </div>
      </div>
      <div
        ref={scroll.ref}
        onScroll={scroll.onScroll}
        className="min-h-0 flex-1 space-y-2 overflow-y-auto px-3 py-3"
      >
        {chat.length === 0 && outbox.length === 0 ? (
          <EmptyApp icon="MessageSquare">{s.messenger.empty}</EmptyApp>
        ) : (
          groupThoughts(chat).map((block) =>
            Array.isArray(block) ? (
              <ThoughtPill key={block[0].key} thoughts={block} />
            ) : (
              <ChatBubble key={block.key} entry={block} />
            ),
          )
        )}
        {outbox.map((entry) => (
          <div key={entry.key} className="flex flex-col items-end gap-0.5">
            <div className="max-w-[88%] whitespace-pre-wrap rounded-2xl rounded-br-sm bg-primary px-3 py-2 text-sm text-primary-foreground opacity-70">
              {entry.text}
            </div>
            <span className="px-1 text-[10px] text-muted-foreground">
              {/* BB holds a message sent mid-turn until the agent can take it. */}
              {running ? s.messenger.queued : s.messenger.sending}
            </span>
          </div>
        ))}
        {waiting ? (
          <div
            role="status"
            aria-label={s.messenger.agentWorking}
            className="flex w-fit items-center gap-1 rounded-2xl rounded-bl-sm bg-muted px-3 py-2.5 text-muted-foreground"
          >
            <span className="agent-desktop-dot" />
            <span className="agent-desktop-dot" />
            <span className="agent-desktop-dot" />
          </div>
        ) : null}
      </div>
      <div className="flex shrink-0 items-end gap-2 border-t border-border p-2">
        <textarea
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={onKeyDown}
          rows={1}
          disabled={!canSend}
          aria-label={s.messenger.inputLabel}
          placeholder={canSend ? s.messenger.placeholder : s.messenger.placeholderNoThread}
          className="max-h-28 min-h-8 flex-1 resize-none rounded-2xl border border-input bg-background px-3 py-1.5 text-sm outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
        />
        <button
          type="button"
          aria-label={s.messenger.send}
          disabled={draft.trim() === "" || sending || !canSend}
          onClick={() => void submit()}
          className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40"
        >
          <Icon name={sending ? "Loading" : "ArrowUp"} className={cn("size-4", sending && "animate-spin")} aria-hidden />
        </button>
      </div>
    </div>
  );
}

/**
 * An agent thinks between every tool call, so a working turn would otherwise
 * bury the conversation under a column of pills. A run of thoughts is one pill.
 */
function groupThoughts(chat: readonly ChatEntry[]): (ChatEntry | ChatEntry[])[] {
  const blocks: (ChatEntry | ChatEntry[])[] = [];
  for (const entry of chat) {
    const last = blocks[blocks.length - 1];
    if (entry.role !== "thought") blocks.push(entry);
    else if (Array.isArray(last)) last.push(entry);
    else blocks.push([entry]);
  }
  return blocks;
}

function ThoughtPill({ thoughts }: { thoughts: readonly ChatEntry[] }) {
  const s = useStrings();
  const streaming = thoughts[thoughts.length - 1].streaming;
  return (
    <details className="group w-fit max-w-[92%] text-xs text-muted-foreground">
      <summary className="flex cursor-pointer list-none items-center gap-1 rounded-full px-2 py-0.5 outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring">
        <Icon name="Brain" className="size-3" aria-hidden />
        {streaming
          ? s.messenger.thinking
          : thoughts.length > 1
            ? s.messenger.thoughts(thoughts.length)
            : s.messenger.thought}
        <Icon name="ChevronRight" className="size-3 transition-transform group-open:rotate-90" aria-hidden />
      </summary>
      <div className="mt-1 space-y-1.5 border-l-2 border-border pl-2 italic">
        {thoughts.map((thought) => (
          <p key={thought.key} className="whitespace-pre-wrap">{thought.text}</p>
        ))}
      </div>
    </details>
  );
}

function ChatBubble({ entry }: { entry: ChatEntry }) {
  const s = useStrings();
  const intlTag = INTL_TAG[useLocale()];
  if (entry.role === "system") {
    return (
      <p className="mx-auto w-fit max-w-[90%] whitespace-pre-wrap rounded-lg bg-muted/60 px-2.5 py-1 text-center text-[11px] text-muted-foreground">
        {entry.text}
      </p>
    );
  }
  const mine = entry.role === "user";
  return (
    <div className={cn("flex flex-col gap-0.5", mine ? "items-end" : "items-start")}>
      <div
        className={cn(
          "max-w-[88%] overflow-hidden rounded-2xl px-3 py-2 text-sm",
          mine
            ? "whitespace-pre-wrap rounded-br-sm bg-primary text-primary-foreground"
            : "rounded-bl-sm bg-muted text-foreground",
        )}
      >
        {mine ? entry.text : <Markdown content={entry.text} />}
        {entry.streaming ? <span className="agent-desktop-caret ml-0.5 opacity-60" aria-hidden /> : null}
      </div>
      <span className="px-1 text-[10px] text-muted-foreground">
        {entry.nested ? s.messenger.subAgent : ""}
        {clock(entry.at, intlTag)}
      </span>
    </div>
  );
}

// ── Explorer ────────────────────────────────────────────────────────────────

export function ExplorerApp({
  views,
  onOpenFile,
}: {
  views: readonly ExplorerView[];
  onOpenFile: (path: string) => void;
}) {
  const s = useStrings();
  const { current, index, pick, step } = useFollowLatest(views);
  const [layout, setLayout] = useState<"grid" | "list">("grid");
  const [selected, setSelected] = useState<string | null>(null);
  useEffect(() => setSelected(null), [current?.key]);

  if (current === null) {
    return <EmptyApp icon="FolderOpen">{s.explorer.empty}</EmptyApp>;
  }
  const matchCount = current.groups.reduce((sum, group) => sum + group.lines.length, 0);
  const selectedEntry = current.entries.find((entry) => entry.path === selected) ?? null;

  return (
    <div className="@container flex h-full flex-col text-xs">
      <div className="flex shrink-0 items-center gap-1 border-b border-border px-2 py-1.5">
        <ToolbarButton label={s.explorer.previousListing} icon="ChevronLeft" disabled={index <= 0} onClick={() => step(-1)} />
        <ToolbarButton label={s.explorer.nextListing} icon="ChevronRight" disabled={index >= views.length - 1} onClick={() => step(1)} />
        <div className="mx-1 flex min-w-0 flex-1 items-center gap-1.5 rounded-md border border-border bg-background px-2 py-1">
          <Icon name={current.mode === "search" ? "Search" : "Folder"} className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
          <span className="truncate font-mono text-[11px]" title={current.location}>{current.location}</span>
        </div>
        {current.mode === "list" ? (
          <>
            <ToolbarButton label={s.explorer.iconView} icon="GridView" pressed={layout === "grid"} onClick={() => setLayout("grid")} />
            <ToolbarButton label={s.explorer.listView} icon="ListView" pressed={layout === "list"} onClick={() => setLayout("list")} />
          </>
        ) : null}
      </div>
      <div className="flex min-h-0 flex-1">
        <nav aria-label={s.explorer.recentListings} className="hidden w-36 shrink-0 overflow-y-auto border-r border-border bg-muted/40 p-1.5 @[420px]:block">
          <p className="px-1.5 pb-1 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">{s.explorer.recent}</p>
          {[...views].reverse().map((view) => (
            <button
              key={view.key}
              type="button"
              onClick={() => pick(view.key)}
              title={view.title}
              className={cn(
                "flex w-full items-center gap-1.5 rounded-md px-1.5 py-1 text-left outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring",
                view.key === current.key && "bg-accent text-accent-foreground",
              )}
            >
              <Icon name={view.mode === "search" ? "Search" : "Folder"} className="size-3 shrink-0 text-muted-foreground" aria-hidden />
              <span className="truncate">{view.mode === "search" ? view.title : basename(view.location)}</span>
            </button>
          ))}
        </nav>
        <div className="min-w-0 flex-1 overflow-y-auto">
          <p className="truncate border-b border-border bg-muted/30 px-2.5 py-1 font-mono text-[11px] text-muted-foreground" title={current.title}>
            $ {current.title}
          </p>
          {current.running ? (
            <p role="status" className="flex items-center gap-1.5 p-3 text-muted-foreground">
              <Icon name="Loading" className="size-3.5 animate-spin" aria-hidden />
              {current.mode === "search" ? s.explorer.searching : s.status.loadingEllipsis}
            </p>
          ) : null}
          {current.entries.length > 0 ? (
            <FileEntries entries={current.entries} layout={layout} selected={selected} onSelect={setSelected} onOpen={onOpenFile} />
          ) : null}
          {current.groups.map((group) => (
            <div key={group.path} className="border-b border-border/60">
              <button
                type="button"
                onDoubleClick={() => onOpenFile(group.path)}
                title={s.explorer.openInEditor}
                className="flex w-full items-center gap-1.5 bg-muted/40 px-2.5 py-1 text-left font-medium outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
              >
                <Icon name="FileText" className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                <span className="truncate">{group.path}</span>
                {group.lines.length > 0 ? (
                  <span className="ml-auto shrink-0 rounded-full bg-muted px-1.5 text-[10px] text-muted-foreground">{group.lines.length}</span>
                ) : null}
              </button>
              {group.lines.map((line, lineIndex) => (
                <p key={lineIndex} className="flex gap-2 px-2.5 py-0.5 font-mono text-[11px]">
                  <span className="w-8 shrink-0 text-right text-muted-foreground">{line.line ?? ""}</span>
                  <span className="min-w-0 whitespace-pre-wrap break-all">{line.text}</span>
                </p>
              ))}
            </div>
          ))}
          {current.raw.trim() === "" ? null : (
            <pre className="whitespace-pre-wrap break-all p-2.5 font-mono text-[11px] text-muted-foreground">{current.raw}</pre>
          )}
          {!current.running && current.entries.length === 0 && current.groups.length === 0 && current.raw.trim() === "" ? (
            <p className="p-3 text-muted-foreground">
              {current.mode === "search" ? s.explorer.noSearchResults : s.explorer.noEntries}
            </p>
          ) : null}
        </div>
      </div>
      <p className="shrink-0 truncate border-t border-border bg-muted/40 px-2.5 py-1 text-[11px] text-muted-foreground">
        {selectedEntry !== null
          ? [selectedEntry.path, selectedEntry.size, selectedEntry.modified].filter(Boolean).join(" · ")
          : current.mode === "search"
            ? s.explorer.matchSummary(current.groups.length, matchCount)
            : s.explorer.entrySummary(current.entries.length)}
        {current.failed ? s.explorer.failedSuffix : ""}
      </p>
    </div>
  );
}

function FileEntries({
  entries,
  layout,
  selected,
  onSelect,
  onOpen,
}: {
  entries: readonly FileEntry[];
  layout: "grid" | "list";
  selected: string | null;
  onSelect: (path: string) => void;
  onOpen: (path: string) => void;
}) {
  const s = useStrings();
  return (
    <ul
      className={cn(
        "p-2",
        layout === "grid" ? "grid grid-cols-[repeat(auto-fill,minmax(76px,1fr))] gap-1" : "space-y-px",
      )}
    >
      {entries.map((entry) => (
        <li key={entry.path}>
          <button
            type="button"
            onClick={() => onSelect(entry.path)}
            onDoubleClick={() => (entry.isDir ? undefined : onOpen(entry.path))}
            title={entry.isDir ? entry.path : `${entry.path}\n${s.explorer.openInEditor}`}
            className={cn(
              "w-full rounded-md outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring",
              layout === "grid" ? "flex flex-col items-center gap-1 p-1.5 text-center" : "flex items-center gap-2 px-2 py-1 text-left",
              selected === entry.path && "bg-accent text-accent-foreground",
            )}
          >
            <Icon
              name={entry.isDir ? "Folder" : "FileText"}
              className={cn("shrink-0", layout === "grid" ? "size-8" : "size-4", entry.isDir ? "text-file-accent" : "text-muted-foreground")}
              aria-hidden
            />
            <span className={cn("min-w-0 break-all", layout === "grid" ? "line-clamp-2 text-[11px] leading-tight" : "flex-1 truncate")}>
              {entry.name}
            </span>
            {layout === "list" ? (
              <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                {[entry.size, entry.modified].filter(Boolean).join("  ")}
              </span>
            ) : null}
          </button>
        </li>
      ))}
    </ul>
  );
}

// ── Terminal ────────────────────────────────────────────────────────────────

export function TerminalApp({ entries }: { entries: readonly TerminalEntry[] }) {
  const s = useStrings();
  const last = entries[entries.length - 1];
  const scroll = useStickToBottom(`${entries.length}:${last?.output.length ?? 0}:${last?.running}`);
  return (
    <div
      ref={scroll.ref}
      onScroll={scroll.onScroll}
      className="h-full overflow-y-auto bg-background p-2.5 font-mono text-[11px] leading-relaxed"
      style={{ fontFamily: "var(--font-terminal, var(--font-mono))" }}
    >
      {entries.length === 0 ? <p className="text-muted-foreground">Last login: agent on ttys000</p> : null}
      {entries.map((entry) => (
        <div key={entry.key} className="mb-2">
          <p className="whitespace-pre-wrap break-all">
            <span className="text-success">{entry.cwd === "" ? "~" : basename(entry.cwd)}</span>
            <span className="text-muted-foreground"> $ </span>
            <span className="font-semibold">{entry.command}</span>
          </p>
          {entry.output === "" ? null : (
            <pre className="whitespace-pre-wrap break-all text-muted-foreground" style={{ fontFamily: "inherit" }}>{entry.output}</pre>
          )}
          {entry.running ? <span className="agent-desktop-caret" aria-label={s.status.running} /> : null}
          {!entry.running && entry.failed ? (
            <p className="text-destructive-text">
              {s.terminal.exitCode(entry.exitCode ?? "?")}
            </p>
          ) : null}
        </div>
      ))}
      {last === undefined || !last.running ? (
        <p>
          <span className="text-success">~</span>
          <span className="text-muted-foreground"> $ </span>
          <span className="agent-desktop-caret" aria-hidden />
        </p>
      ) : null}
    </div>
  );
}

// ── Editor ──────────────────────────────────────────────────────────────────

export interface LoadedFile {
  content: string | null;
  truncated: boolean;
  /** A cause with wording of its own; `error` carries anything else. */
  errorCode: "not-text" | null;
  error: string | null;
}

const MAX_TABS = 8;

export function EditorApp({
  docs,
  loadFile,
}: {
  docs: readonly EditorDoc[];
  loadFile: (path: string) => Promise<LoadedFile>;
}) {
  const s = useStrings();
  // The newest document per path and kind; older reads of the same file would
  // only repeat the tab.
  const tabs: EditorDoc[] = [];
  for (const doc of docs) {
    const existing = tabs.findIndex((tab) => tab.path === doc.path && tab.kind === doc.kind);
    if (existing !== -1) tabs.splice(existing, 1);
    tabs.push(doc);
  }
  const visible = tabs.slice(-MAX_TABS);
  const { current, pick } = useFollowLatest(visible);

  if (current === null) {
    return <EmptyApp icon="Code">{s.editor.empty}</EmptyApp>;
  }
  return (
    <div className="flex h-full flex-col text-xs">
      <div role="tablist" aria-label={s.editor.openFiles} className="flex shrink-0 overflow-x-auto border-b border-border bg-muted/40">
        {visible.map((doc) => (
          <button
            key={doc.key}
            type="button"
            role="tab"
            aria-selected={doc.key === current.key}
            title={doc.path}
            onClick={() => pick(doc.key)}
            className={cn(
              "flex max-w-44 shrink-0 items-center gap-1.5 border-r border-border px-2.5 py-1.5 outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
              doc.key === current.key ? "bg-card text-foreground" : "text-muted-foreground",
            )}
          >
            <Icon name={doc.kind === "diff" ? "FileDiff" : "FileText"} className="size-3.5 shrink-0" aria-hidden />
            <span className="truncate">{basename(doc.path)}</span>
            {doc.kind === "diff" ? <span className="size-1.5 shrink-0 rounded-full bg-warning" aria-label={s.editor.modified} /> : null}
          </button>
        ))}
      </div>
      <p className="shrink-0 truncate border-b border-border px-2.5 py-1 font-mono text-[11px] text-muted-foreground" title={current.path}>
        {current.path}
        {current.kind === "diff" ? ` · ${changeLabel(current.changeKind, s)}` : ""}
      </p>
      <div className="min-h-0 flex-1 overflow-auto">
        <EditorBody key={current.key} doc={current} loadFile={loadFile} />
      </div>
    </div>
  );
}

function changeLabel(kind: string | null, s: Strings): string {
  if (kind === "add") return s.editor.addKind;
  if (kind === "delete") return s.editor.deleteKind;
  return s.editor.editKind;
}

function EditorBody({
  doc,
  loadFile,
}: {
  doc: EditorDoc;
  loadFile: (path: string) => Promise<LoadedFile>;
}) {
  const s = useStrings();
  const [file, setFile] = useState<LoadedFile | null>(null);
  const needsLoad = doc.kind === "read" && !doc.running;
  useEffect(() => {
    if (!needsLoad) return;
    let cancelled = false;
    void loadFile(doc.path).then((loaded) => {
      if (!cancelled) setFile(loaded);
    });
    return () => {
      cancelled = true;
    };
  }, [needsLoad, doc.path, loadFile]);

  if (doc.kind === "diff") {
    return doc.body === null || doc.body === "" ? (
      <p className="p-3 text-muted-foreground">{s.editor.noDiff}</p>
    ) : (
      // The recorded hunks carry no positions, so line numbers would be invented.
      <Diff patch={normalizePatch(doc.body)} path={doc.path} showLineNumbers={false} />
    );
  }
  if (doc.kind === "output") {
    return doc.running && (doc.body ?? "") === "" ? <Loading label={s.editor.opening} /> : <SourceCode content={doc.body ?? ""} path={doc.path} />;
  }
  if (doc.running || file === null) return <Loading label={s.editor.opening} />;
  if (file.content === null) {
    return (
      <p className="p-3 text-muted-foreground">
        {s.editor.openFailed(file.errorCode === "not-text" ? s.editor.notText : (file.error ?? ""))}
      </p>
    );
  }
  return (
    <>
      <SourceCode content={file.content} path={doc.path} />
      {file.truncated ? <p className="p-2 text-center text-muted-foreground">{s.editor.truncated}</p> : null}
    </>
  );
}

function Loading({ label }: { label: string }) {
  return (
    <p role="status" className="flex items-center gap-1.5 p-3 text-xs text-muted-foreground">
      <Icon name="Loading" className="size-3.5 animate-spin" aria-hidden />
      {label}
    </p>
  );
}

// ── Image viewer ───────────────────────────────────────────────────────────

export interface LoadedImage {
  dataUrl: string | null;
  mimeType: string | null;
  sizeBytes: number | null;
  errorCode: "not-image" | "too-large" | null;
  error: string | null;
}

export function ImageViewerApp({
  images,
  loadImage,
}: {
  images: readonly ImageView[];
  loadImage: (path: string) => Promise<LoadedImage>;
}) {
  const s = useStrings();
  const { current, index, step } = useFollowLatest(images);
  const [zoom, setZoom] = useState(1);
  const [loaded, setLoaded] = useState<LoadedImage | null>(null);
  const [imageFailed, setImageFailed] = useState(false);

  useEffect(() => {
    setZoom(1);
    setLoaded(null);
    setImageFailed(false);
    if (current === null || current.path === null || current.source !== null || current.running || current.failed || current.error !== null) return;
    let cancelled = false;
    void loadImage(current.path).then((image) => {
      if (!cancelled) setLoaded(image);
    });
    return () => {
      cancelled = true;
    };
  }, [current?.key, current?.path, current?.source, current?.running, current?.failed, current?.error, loadImage]);

  if (current === null) {
    return <EmptyApp icon="Image">{s.imageViewer.empty}</EmptyApp>;
  }

  const kind = current.kind === "generation" ? s.imageViewer.generated : s.imageViewer.viewed;
  const label = current.path ?? current.prompt ?? s.imageViewer.noPath;
  const source = current.error === null ? current.source ?? loaded?.dataUrl ?? null : null;
  const loading = current.running || (current.path !== null && loaded === null && !current.failed && current.error === null && source === null);
  const errorMessage =
    current.error ??
    (loaded?.errorCode === "not-image"
      ? s.imageViewer.notImage
      : loaded?.errorCode === "too-large"
        ? s.imageViewer.tooLarge
        : loaded?.error === null || loaded?.error === undefined
          ? s.imageViewer.previewUnavailable
          : s.imageViewer.openFailed(loaded.error));
  const canZoomOut = zoom > 0.5;
  const canZoomIn = zoom < 3;

  return (
    <div className="flex h-full min-h-0 flex-col text-xs">
      <div className="flex shrink-0 items-center gap-1 border-b border-border px-2 py-1.5">
        <ToolbarButton label={s.imageViewer.previousImage} icon="ChevronLeft" disabled={index <= 0} onClick={() => step(-1)} />
        <ToolbarButton label={s.imageViewer.nextImage} icon="ChevronRight" disabled={index >= images.length - 1} onClick={() => step(1)} />
        <div className="mx-1 flex min-w-0 flex-1 items-center gap-1.5 rounded-md border border-border bg-background px-2 py-1">
          <Icon name="Image" className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
          <span className="truncate font-mono text-[11px]" title={label}>{label}</span>
        </div>
        <ToolbarButton label={s.imageViewer.zoomOut} icon="ZoomOut" disabled={!canZoomOut} onClick={() => setZoom((value) => Math.max(0.5, value - 0.25))} />
        <button
          type="button"
          aria-label={s.imageViewer.resetZoom}
          title={s.imageViewer.resetZoom}
          onClick={() => setZoom(1)}
          className="h-6 min-w-10 rounded-md px-1.5 text-[11px] tabular-nums text-muted-foreground outline-none hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring"
        >
          {s.imageViewer.zoom(Math.round(zoom * 100))}
        </button>
        <ToolbarButton label={s.imageViewer.zoomIn} icon="ZoomIn" disabled={!canZoomIn} onClick={() => setZoom((value) => Math.min(3, value + 0.25))} />
      </div>
      <div className="min-h-0 flex-1 overflow-auto bg-muted/30 p-3">
        {loading ? (
          <div className="flex h-full items-center justify-center">
            <Loading label={s.imageViewer.opening} />
          </div>
        ) : source !== null && !imageFailed ? (
          <div className="flex min-h-full min-w-full items-center justify-center">
            <img
              src={source}
              alt={s.imageViewer.imageAlt(kind, label)}
              loading="lazy"
              decoding="async"
              onError={() => setImageFailed(true)}
              className={cn("block object-contain transition-transform duration-150", zoom === 1 ? "max-h-full max-w-full" : "max-h-none max-w-none")}
              style={{ transform: `scale(${zoom})`, transformOrigin: "center" }}
            />
          </div>
        ) : (
          <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center text-muted-foreground">
            <Icon name={current.path === null ? "Image" : "ImageOff"} className="size-9 opacity-45" aria-hidden />
            <p className="max-w-sm">{current.path === null && current.error === null ? s.imageViewer.noPath : errorMessage}</p>
            <p className="max-w-full break-all font-mono text-[11px]">{label}</p>
          </div>
        )}
      </div>
      <p className="shrink-0 truncate border-t border-border bg-muted/40 px-2.5 py-1 text-[11px] text-muted-foreground" title={label}>
        {kind} · {label}{current.prompt === null ? "" : ` · ${s.imageViewer.prompt}: ${current.prompt}`}
      </p>
    </div>
  );
}

// ── Browser ─────────────────────────────────────────────────────────────────

export function BrowserApp({ pages }: { pages: readonly BrowserPage[] }) {
  const s = useStrings();
  const { current, index, step } = useFollowLatest(pages);
  if (current === null) {
    return <EmptyApp icon="Globe">{s.browser.empty}</EmptyApp>;
  }
  return (
    <div className="flex h-full flex-col text-xs">
      <div className="flex shrink-0 items-center gap-1 border-b border-border px-2 py-1.5">
        <ToolbarButton label={s.browser.back} icon="ChevronLeft" disabled={index <= 0} onClick={() => step(-1)} />
        <ToolbarButton label={s.browser.forward} icon="ChevronRight" disabled={index >= pages.length - 1} onClick={() => step(1)} />
        <div className="mx-1 flex min-w-0 flex-1 items-center gap-1.5 rounded-full border border-border bg-background px-2.5 py-1">
          <Icon name={current.kind === "search" ? "Search" : "Lock"} className="size-3 shrink-0 text-muted-foreground" aria-hidden />
          <span className="truncate text-[11px]" title={current.address}>{current.address}</span>
        </div>
        {current.running ? <Icon name="Loading" className="size-3.5 animate-spin text-muted-foreground" aria-label={s.status.loading} /> : null}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        {current.kind === "search" ? (
          <p className="mb-2 flex items-center gap-1.5 text-sm font-medium">
            <Icon name="Search" className="size-4 text-muted-foreground" aria-hidden />
            {s.browser.searchResults}
          </p>
        ) : null}
        {current.note === null ? null : (
          <p className="mb-2 rounded-md bg-muted/60 px-2 py-1 text-[11px] text-muted-foreground">{current.note}</p>
        )}
        {current.body.trim() === "" ? (
          current.running ? <Loading label={s.browser.loadingPage} /> : <p className="text-muted-foreground">{current.failed ? s.browser.pageFailed : s.browser.nothingToShow}</p>
        ) : (
          <Markdown content={current.body} />
        )}
      </div>
    </div>
  );
}

// ── Task manager ────────────────────────────────────────────────────────────

function StatusGlyph({ status }: { status: string }) {
  const s = useStrings();
  if (status === "completed") return <Icon name="CircleCheck" className="size-4 shrink-0 text-success" aria-label={s.status.completed} />;
  if (status === "failed") return <Icon name="CircleX" className="size-4 shrink-0 text-destructive-text" aria-label={s.status.failed} />;
  if (status === "interrupted") return <Icon name="Unavailable" className="size-4 shrink-0 text-muted-foreground" aria-label={s.status.interrupted} />;
  if (status === "pending") return <Icon name="Circle" className="size-4 shrink-0 text-muted-foreground" aria-label={s.status.pending} />;
  return <Icon name="Loading" className="size-4 shrink-0 animate-spin text-foreground" aria-label={s.status.inProgress} />;
}

export function TasksApp({ plan, tasks }: { plan: PlanState | null; tasks: readonly TaskEntry[] }) {
  const s = useStrings();
  if (plan === null && tasks.length === 0) {
    return <EmptyApp icon="ListTodo">{s.tasks.empty}</EmptyApp>;
  }
  const done = plan?.steps.filter((step) => step.status === "completed").length ?? 0;
  const total = plan?.steps.length ?? 0;
  return (
    <div className="h-full space-y-3 overflow-y-auto p-3 text-xs">
      {plan === null ? null : (
        <section aria-label={s.tasks.plan}>
          <div className="mb-1.5 flex items-center justify-between">
            <h3 className="font-medium">{s.tasks.plan}</h3>
            {total > 0 ? <span className="text-muted-foreground">{done}/{total}</span> : null}
          </div>
          {total > 0 ? (
            <div className="mb-2 h-1 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={done}>
              <div className="h-full rounded-full bg-success transition-[width]" style={{ width: `${(done / total) * 100}%` }} />
            </div>
          ) : null}
          {plan.explanation === null || plan.explanation === "" ? null : (
            <p className="mb-2 whitespace-pre-wrap text-muted-foreground">{plan.explanation}</p>
          )}
          <ul className="space-y-1">
            {plan.steps.map((step, stepIndex) => (
              <li key={stepIndex} className="flex items-start gap-2">
                {/* A plan step's "pending" means not started; anything else unfinished is in progress. */}
                <StatusGlyph status={step.status === "pending" || step.status === "completed" ? step.status : "running"} />
                <span className={cn(step.status === "completed" && "text-muted-foreground line-through")}>{step.step}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {tasks.length === 0 ? null : (
        <section aria-label={s.tasks.processes}>
          <h3 className="mb-1.5 font-medium">{s.tasks.processes}</h3>
          <ul className="divide-y divide-border rounded-lg border border-border">
            {tasks.map((task) => (
              <li key={task.key} className="flex items-start gap-2 p-2">
                {/* A task's "pending" means still running. */}
                <StatusGlyph status={task.status === "pending" ? "running" : task.status} />
                <div className="min-w-0 flex-1">
                  <p className="flex items-center gap-1.5 font-medium">
                    <Icon name={task.kind === "agent" ? "Bot" : "Layers"} className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                    <span className="truncate">{task.title ?? s.tasks.untitled}</span>
                  </p>
                  {task.detail === null || task.detail === "" ? null : (
                    <p className="mt-0.5 line-clamp-4 whitespace-pre-wrap text-muted-foreground">{task.detail}</p>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

// ── Toolbox ─────────────────────────────────────────────────────────────────

export function ToolsApp({ tools }: { tools: readonly ToolEntry[] }) {
  const s = useStrings();
  const { current, pick } = useFollowLatest(tools);
  if (current === null) {
    return <EmptyApp icon="Toolbox">{s.tools.empty}</EmptyApp>;
  }
  return (
    <div className="flex h-full text-xs">
      <nav aria-label={s.tools.calls} className="w-2/5 max-w-56 shrink-0 overflow-y-auto border-r border-border bg-muted/40 p-1.5">
        {[...tools].reverse().map((tool) => (
          <button
            key={tool.key}
            type="button"
            onClick={() => pick(tool.key)}
            title={tool.name ?? s.tools.untitled}
            className={cn(
              "flex w-full items-center gap-1.5 rounded-md px-1.5 py-1 text-left outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring",
              tool.key === current.key && "bg-accent text-accent-foreground",
            )}
          >
            <StatusGlyph status={tool.status === "pending" ? "running" : tool.status} />
            <span className="truncate">{tool.name ?? s.tools.untitled}</span>
          </button>
        ))}
      </nav>
      <div className="min-w-0 flex-1 space-y-2 overflow-y-auto p-2.5">
        <p className="font-medium">
          {current.name ?? s.tools.untitled}
          {current.server === null ? null : <span className="ml-1.5 font-normal text-muted-foreground">{current.server}</span>}
        </p>
        {current.args === null ? null : <ToolBlock label={s.tools.input}>{current.args}</ToolBlock>}
        {current.result === null ? (
          current.status === "pending" ? <Loading label={s.tools.running} /> : null
        ) : (
          <ToolBlock label={current.status === "failed" ? s.tools.error : s.tools.result}>{current.result}</ToolBlock>
        )}
      </div>
    </div>
  );
}

function ToolBlock({ label, children }: { label: string; children: string }) {
  return (
    <div>
      <p className="mb-0.5 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">{label}</p>
      <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-all rounded-md border border-border bg-background p-2 font-mono text-[11px]">{children}</pre>
    </div>
  );
}
