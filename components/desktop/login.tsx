// The login screen: pick a project, then sit down at one of its sessions or
// start a new one. Shown on the desktop whenever no thread is selected.
import { useEffect, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import { useRpc } from "@get-bb/plugin-sdk/app";
import type { ProjectSummary, ThreadSummary, rpcContract } from "../../server";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";
import { useLocale, useStrings } from "@/hooks/useStrings";
import { INTL_TAG, type Strings } from "@/lib/desktop/i18n";

const ALL_PROJECTS = "all";
const REMEMBERED_PROJECT_KEY = "agent-desktop:login-project";

function describe(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

function ago(at: number | null, s: Strings, intlTag: string): string {
  if (at === null) return "";
  const minutes = Math.floor((Date.now() - at) / 60_000);
  if (minutes < 1) return s.login.justNow;
  if (minutes < 60) return s.login.minutesAgo(minutes);
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return s.login.hoursAgo(hours);
  const days = Math.floor(hours / 24);
  return days < 30 ? s.login.daysAgo(days) : new Date(at).toLocaleDateString(intlTag);
}

function readRememberedProject(): string {
  try {
    return window.localStorage.getItem(REMEMBERED_PROJECT_KEY) ?? ALL_PROJECTS;
  } catch {
    return ALL_PROJECTS;
  }
}

export function LoginScreen({
  focusNewChat,
  onOpen,
}: {
  /** True when the user asked for a new chat, so the prompt takes focus. */
  focusNewChat: boolean;
  onOpen: (threadId: string) => void;
}) {
  const rpc = useRpc<typeof rpcContract>();
  const s = useStrings();
  const intlTag = INTL_TAG[useLocale()];
  const [projects, setProjects] = useState<ProjectSummary[] | null>(null);
  const [selected, setSelected] = useState<string>(readRememberedProject);
  const [threads, setThreads] = useState<ThreadSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    rpc.call("projects", {}).then(
      (result) => {
        if (cancelled) return;
        setProjects(result.projects);
        // A remembered project may have been deleted since.
        setSelected((current) =>
          current === ALL_PROJECTS || result.projects.some((project) => project.id === current)
            ? current
            : ALL_PROJECTS,
        );
      },
      (cause: unknown) => {
        if (!cancelled) setError(describe(cause));
      },
    );
    return () => {
      cancelled = true;
    };
  }, [rpc]);

  useEffect(() => {
    let cancelled = false;
    setThreads(null);
    rpc.call("threads", { projectId: selected === ALL_PROJECTS ? null : selected }).then(
      (result) => {
        if (cancelled) return;
        setError(null);
        setThreads([...result.threads].sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0)));
      },
      (cause: unknown) => {
        if (!cancelled) setError(describe(cause));
      },
    );
    return () => {
      cancelled = true;
    };
  }, [rpc, selected]);

  const choose = (projectId: string) => {
    setSelected(projectId);
    try {
      window.localStorage.setItem(REMEMBERED_PROJECT_KEY, projectId);
    } catch {
      // Remembering the choice is a convenience; private mode may forbid it.
    }
  };

  const projectName = (projectId: string | null) =>
    projects?.find((project) => project.id === projectId)?.name ?? null;

  return (
    <div className="flex h-full items-center justify-center p-4">
      <section
        aria-label={s.login.chooseSession}
        className="agent-desktop-glass @container flex max-h-full w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-border/60 shadow-xl"
      >
        <header className="flex shrink-0 flex-col items-center gap-1.5 px-5 pb-3 pt-5 text-center">
          <span className="flex size-12 items-center justify-center rounded-full bg-primary text-primary-foreground">
            <Icon name="UserRound" className="size-6" aria-hidden />
          </span>
          <h2 className="text-sm font-semibold">{s.login.heading}</h2>
          <p className="text-xs text-muted-foreground">{s.login.subheading}</p>
        </header>
        <div className="flex min-h-0 flex-1 flex-col border-t border-border/60 @[520px]:flex-row">
          <nav
            aria-label={s.login.projects}
            className="flex shrink-0 gap-1 overflow-x-auto border-b border-border/60 p-2 text-xs @[520px]:w-44 @[520px]:flex-col @[520px]:overflow-y-auto @[520px]:overflow-x-hidden @[520px]:border-b-0 @[520px]:border-r"
          >
            <ProjectButton
              label={s.login.allProjects}
              icon="Layers"
              active={selected === ALL_PROJECTS}
              onClick={() => choose(ALL_PROJECTS)}
            />
            {projects?.map((project) => (
              <ProjectButton
                key={project.id}
                label={project.name}
                icon="Folder"
                active={selected === project.id}
                onClick={() => choose(project.id)}
              />
            ))}
          </nav>
          <div className="flex min-h-0 min-w-0 flex-1 flex-col">
            <NewChat
              projects={projects ?? []}
              fixedProjectId={selected === ALL_PROJECTS ? null : selected}
              autoFocus={focusNewChat}
              onStarted={onOpen}
            />
            <div className="min-h-0 flex-1 overflow-y-auto p-2">
              <p className="px-2 pb-1 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                {s.login.recentSessions}
              </p>
              {error !== null ? (
                <p role="alert" className="p-3 text-center text-xs text-destructive-text">{error}</p>
              ) : threads === null ? (
                <p role="status" className="p-3 text-center text-xs text-muted-foreground">{s.status.loadingEllipsis}</p>
              ) : threads.length === 0 ? (
                <p className="p-3 text-center text-xs text-muted-foreground">{s.login.noSessions}</p>
              ) : (
                <ul>
                  {threads.map((thread) => (
                    <li key={thread.id}>
                      <button
                        type="button"
                        onClick={() => onOpen(thread.id)}
                        className="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-xs outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <span
                          aria-label={thread.status === "active" || thread.status === "starting" ? s.status.running : undefined}
                          className={cn(
                            "size-2 shrink-0 rounded-full",
                            thread.status === "active" || thread.status === "starting"
                              ? "animate-pulse bg-success"
                              : "bg-muted-foreground/40",
                          )}
                        />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate font-medium">{thread.title ?? s.shell.untitledThread}</span>
                          {selected === ALL_PROJECTS && projectName(thread.projectId) !== null ? (
                            <span className="block truncate text-[11px] text-muted-foreground">
                              {projectName(thread.projectId)}
                            </span>
                          ) : null}
                        </span>
                        <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">
                          {/* A running thread's `updatedAt` is when it started, not its latest activity. */}
                          {thread.status === "active" || thread.status === "starting" ? s.status.running : ago(thread.updatedAt, s, intlTag)}
                        </span>
                        <Icon name="ChevronRight" className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}

function ProjectButton({
  label,
  icon,
  active,
  onClick,
}: {
  label: string;
  icon: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      title={label}
      className={cn(
        "flex shrink-0 items-center gap-1.5 rounded-lg px-2 py-1.5 text-left outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring @[520px]:w-full",
        active && "bg-accent font-medium text-accent-foreground",
      )}
    >
      <Icon name={icon} className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
      <span className="max-w-32 truncate @[520px]:max-w-none">{label}</span>
    </button>
  );
}

function NewChat({
  projects,
  fixedProjectId,
  autoFocus,
  onStarted,
}: {
  projects: readonly ProjectSummary[];
  /** The project picked on the left; null lets the user choose here. */
  fixedProjectId: string | null;
  autoFocus: boolean;
  onStarted: (threadId: string) => void;
}) {
  const rpc = useRpc<typeof rpcContract>();
  const s = useStrings();
  const [draft, setDraft] = useState("");
  const [pickedProjectId, setPickedProjectId] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLTextAreaElement | null>(null);
  useEffect(() => {
    if (autoFocus) input.current?.focus();
  }, [autoFocus]);

  const projectId = fixedProjectId ?? pickedProjectId ?? projects[0]?.id ?? null;
  const ready = draft.trim() !== "" && projectId !== null && !starting;

  const start = async () => {
    if (!ready || projectId === null) return;
    setStarting(true);
    setError(null);
    try {
      const { threadId } = await rpc.call("spawn", { projectId, prompt: draft.trim() });
      // BB answering without an id is not an exception, so say so here.
      if (threadId === null) throw new Error(s.login.spawnNoId);
      onStarted(threadId);
    } catch (cause) {
      setError(describe(cause));
      setStarting(false);
    }
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    // Enter also confirms an IME composition; that Enter must not submit.
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    void start();
  };

  return (
    <div className="shrink-0 border-b border-border/60 p-2">
      <div className="rounded-xl border border-input bg-background p-1.5 focus-within:ring-2 focus-within:ring-ring">
        <textarea
          ref={input}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={onKeyDown}
          rows={2}
          disabled={starting}
          aria-label={s.login.newChatMessage}
          placeholder={s.login.newChatPlaceholder}
          className="block w-full resize-none bg-transparent px-1.5 py-1 text-sm outline-none placeholder:text-muted-foreground disabled:opacity-60"
        />
        <div className="flex items-center gap-2">
          {fixedProjectId === null ? (
            <label className="flex min-w-0 items-center gap-1 text-[11px] text-muted-foreground">
              <Icon name="Folder" className="size-3.5 shrink-0" aria-hidden />
              <span className="sr-only">{s.login.newChatProject}</span>
              <select
                value={projectId ?? ""}
                onChange={(event) => setPickedProjectId(event.target.value)}
                disabled={starting || projects.length === 0}
                className="min-w-0 max-w-44 truncate rounded-md bg-transparent py-0.5 text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {projects.map((project) => (
                  <option key={project.id} value={project.id}>
                    {project.name}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <span className="flex min-w-0 items-center gap-1 text-[11px] text-muted-foreground">
              <Icon name="Folder" className="size-3.5 shrink-0" aria-hidden />
              <span className="truncate">{projects.find((project) => project.id === fixedProjectId)?.name ?? ""}</span>
            </span>
          )}
          <button
            type="button"
            disabled={!ready}
            onClick={() => void start()}
            className="ml-auto flex h-7 shrink-0 items-center gap-1 rounded-full bg-primary px-3 text-xs font-medium text-primary-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40"
          >
            <Icon name={starting ? "Loading" : "MessageSquarePlus"} className={cn("size-3.5", starting && "animate-spin")} aria-hidden />
            {starting ? s.login.starting : s.shell.newChat}
          </button>
        </div>
      </div>
      {error === null ? null : (
        <p role="alert" className="px-1.5 pt-1.5 text-xs text-destructive-text">{s.login.spawnFailed(error)}</p>
      )}
    </div>
  );
}
