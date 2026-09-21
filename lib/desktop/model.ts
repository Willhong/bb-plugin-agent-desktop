// The desktop is a pure function of the thread's events up to a cursor. Live
// mode keeps the cursor at the tip; replay moves it. Nothing here touches
// React, so scrubbing backwards is just deriving again with a smaller cursor.
import type { DeskEvent, DeskItem } from "../../server";

export const APP_IDS = [
  "messenger",
  "explorer",
  "terminal",
  "editor",
  "imageViewer",
  "browser",
  "tasks",
  "tools",
] as const;

export type AppId = (typeof APP_IDS)[number];

/** Window titles are language-dependent and live in lib/desktop/i18n. */
export const APP_ICONS: Readonly<Record<AppId, string>> = {
  messenger: "MessageSquare",
  explorer: "FolderOpen",
  terminal: "Terminal",
  editor: "Code",
  imageViewer: "Image",
  browser: "Globe",
  tasks: "ListTodo",
  tools: "Toolbox",
};

export interface ChatEntry {
  key: string;
  seq: number;
  at: number;
  role: "user" | "system" | "assistant" | "thought";
  text: string;
  streaming: boolean;
  /** Set when the message was written by a sub-agent. */
  nested: boolean;
}

export interface FileEntry {
  name: string;
  path: string;
  isDir: boolean;
  size: string | null;
  modified: string | null;
}

export interface SearchGroup {
  path: string;
  lines: { line: number | null; text: string }[];
}

export interface ExplorerView {
  key: string;
  seq: number;
  mode: "list" | "search";
  /** What the agent typed: the command line or the search query. */
  title: string;
  /** mode "search": the pattern searched for. */
  query: string | null;
  location: string;
  entries: FileEntry[];
  groups: SearchGroup[];
  /** Output that parsed into neither entries nor groups. */
  raw: string;
  running: boolean;
  failed: boolean;
}

export interface TerminalEntry {
  key: string;
  seq: number;
  command: string;
  cwd: string;
  output: string;
  exitCode: number | null;
  running: boolean;
  failed: boolean;
}

export interface EditorDoc {
  key: string;
  seq: number;
  path: string;
  kind: "read" | "output" | "diff";
  changeKind: string | null;
  /** kind "output": the command's stdout. kind "diff": the unified patch. */
  body: string | null;
  running: boolean;
}

export interface ImageView {
  key: string;
  seq: number;
  path: string | null;
  prompt: string | null;
  kind: "view" | "generation";
  /** A retained data URL or remote URL, when the provider included one. */
  source: string | null;
  error: string | null;
  running: boolean;
  failed: boolean;
}

export interface BrowserPage {
  key: string;
  seq: number;
  kind: "search" | "page";
  address: string;
  note: string | null;
  body: string;
  running: boolean;
  failed: boolean;
}

export interface TaskEntry {
  key: string;
  seq: number;
  kind: "agent" | "background";
  /** Null when the item carried no name; the view supplies one. */
  title: string | null;
  detail: string | null;
  status: DeskItem["status"];
}

export interface PlanState {
  seq: number;
  explanation: string | null;
  steps: { step: string; status: string }[];
}

export interface ToolEntry {
  key: string;
  seq: number;
  /** Null when the item carried no name; the view supplies one. */
  name: string | null;
  server: string | null;
  args: string | null;
  result: string | null;
  status: DeskItem["status"];
}

export interface DesktopState {
  chat: ChatEntry[];
  explorer: ExplorerView[];
  terminal: TerminalEntry[];
  editor: EditorDoc[];
  imageViewer: ImageView[];
  browser: BrowserPage[];
  plan: PlanState | null;
  tasks: TaskEntry[];
  tools: ToolEntry[];
  /** True between turn-start and turn-end. */
  running: boolean;
  /** The app the latest event belongs to; the desktop raises its window. */
  focus: AppId | null;
  /** The seq of that event, so a repeat visit to the same app still raises it. */
  focusSeq: number;
  /** Events per app, for dock badges. */
  counts: Record<AppId, number>;
  /** When each app was last used (0 = never), for stacking windows by recency. */
  lastSeq: Record<AppId, number>;
}

// ── Command classification ──────────────────────────────────────────────────

const LIST_COMMANDS = new Set(["ls", "tree", "find", "fd", "du", "exa", "eza"]);
const SEARCH_COMMANDS = new Set(["grep", "rg", "ag", "ack", "egrep", "fgrep"]);
const VIEW_COMMANDS = new Set(["cat", "head", "tail", "bat", "less", "more", "nl"]);
const FETCH_COMMANDS = new Set(["curl", "wget", "http", "https"]);

export type CommandRoute =
  | { app: "terminal" }
  | {
      app: "explorer";
      mode: "list" | "search";
      tool: string;
      args: string[];
      /** The directory a leading `cd` moved into, if any. */
      cwd: string | null;
    }
  | { app: "editor"; path: string }
  | { app: "browser"; url: string };

/**
 * Splits a command line on unquoted separators. A `|` inside a grep pattern
 * is part of the pattern, not a pipe, so a plain `split` would cut it in half.
 */
function splitUnquoted(command: string, separators: readonly string[]): string[] {
  const parts: string[] = [];
  let current = "";
  let quote: string | null = null;
  for (let index = 0; index < command.length; index += 1) {
    const char = command[index];
    if (quote !== null) {
      current += char;
      if (char === "\\" && quote === '"' && index + 1 < command.length) {
        current += command[(index += 1)];
      } else if (char === quote) {
        quote = null;
      }
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      current += char;
      continue;
    }
    const separator = separators.find((candidate) => command.startsWith(candidate, index));
    if (separator === undefined) {
      current += char;
      continue;
    }
    parts.push(current);
    current = "";
    index += separator.length - 1;
  }
  parts.push(current);
  return parts.map((part) => part.trim());
}

/** Filters that keep a listing a listing; `wc` or `sed` would not. */
const PASSTHROUGH_FILTERS = new Set([
  "head",
  "tail",
  "sort",
  "uniq",
  "grep",
  "egrep",
  "rg",
  "column",
  "less",
  "cat",
]);

/** Splits on whitespace, keeping quoted runs together and unquoting them. */
function tokenize(segment: string): string[] {
  const tokens: string[] = [];
  const pattern = /"((?:[^"\\]|\\.)*)"|'([^']*)'|(\S+)/g;
  for (const match of segment.matchAll(pattern)) {
    tokens.push(match[1] ?? match[2] ?? match[3] ?? "");
  }
  return tokens;
}

/**
 * Routes by the first real command. `cd x && ls` is an `ls`; leading
 * `FOO=bar` assignments and `sudo`/`command` wrappers are skipped.
 */
export function routeCommand(command: string): CommandRoute {
  const segments = splitUnquoted(command, ["&&", "||", ";", "\n"]);
  const first = segments.find(
    (segment) => segment !== "" && !/^(cd|pushd|export|set|source)\b/.test(segment),
  );
  if (first === undefined) return { app: "terminal" };
  const changedDir = segments
    .slice(0, segments.indexOf(first))
    .reverse()
    .find((segment) => /^cd\s/.test(segment));
  const cwd = changedDir === undefined ? null : (tokenize(changedDir)[1] ?? null);

  const stages = splitUnquoted(first, ["|"]);
  const piped = stages.length > 1;
  // `ls | wc -l` prints a number, not a listing: only filters keep the shape.
  const shapeKept = stages
    .slice(1)
    .every((stage) => PASSTHROUGH_FILTERS.has(tokenize(stage)[0] ?? ""));
  const tokens = tokenize(stages[0] ?? "");
  while (
    tokens.length > 0 &&
    (/^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[0]) ||
      tokens[0] === "sudo" ||
      tokens[0] === "command")
  ) {
    tokens.shift();
  }
  const tool = (tokens.shift() ?? "").split("/").pop() ?? "";
  const positional = tokens.filter((token) => !token.startsWith("-"));

  if (LIST_COMMANDS.has(tool) && shapeKept) {
    return { app: "explorer", mode: "list", tool, args: positional, cwd };
  }
  if (SEARCH_COMMANDS.has(tool) && shapeKept) {
    return { app: "explorer", mode: "search", tool, args: positional, cwd };
  }
  if (VIEW_COMMANDS.has(tool) && !piped && positional.length > 0) {
    return { app: "editor", path: positional[positional.length - 1] };
  }
  if (FETCH_COMMANDS.has(tool)) {
    const url = positional.find((token) => /^https?:\/\//.test(token));
    if (url !== undefined) return { app: "browser", url };
  }
  return { app: "terminal" };
}

// ── Output parsing ──────────────────────────────────────────────────────────

const LONG_LS =
  /^([-dlcbps])[rwxsStT-]{9}[@+.]?\s+\d+\s+\S+\s+\S+\s+([\d.,]+[KMGTB]?)\s+(\w+\s+\d+\s+[\d:]+)\s+(.+)$/;

const EXTENSIONLESS_FILES = new Set([
  "Makefile",
  "Dockerfile",
  "LICENSE",
  "README",
  "CHANGELOG",
  "Procfile",
  "Gemfile",
  "Rakefile",
  "Jenkinsfile",
]);

const DOT_DIRS = new Set([
  ".git",
  ".github",
  ".vscode",
  ".idea",
  ".claude",
  ".husky",
  ".cache",
  ".config",
  ".next",
  ".turbo",
]);

/** A plain `ls` prints names only, so the kind is a guess from the name. */
function looksLikeDir(name: string): boolean {
  if (name.endsWith("/")) return true;
  const base = name.split("/").pop() ?? name;
  if (EXTENSIONLESS_FILES.has(base)) return false;
  // `.gitignore` and `.env` are files; only well-known dot names are folders.
  if (base.startsWith(".")) return DOT_DIRS.has(base);
  return !/\.[A-Za-z0-9]{1,8}$/.test(base);
}

function joinPath(location: string, name: string): string {
  if (name.startsWith("/") || location === "" || location === ".") return name;
  return `${location.replace(/\/$/, "")}/${name}`;
}

/** True for a line that can be a file name rather than some command's prose. */
function isNameLike(text: string): boolean {
  return text.length <= 160 && !/[{}"<>=;]|: /.test(text);
}

export function parseListing(output: string, location: string): FileEntry[] {
  const entries: FileEntry[] = [];
  let section = location;
  let longFormat = false;
  for (const line of output.split("\n")) {
    const text = line.trimEnd();
    if (text === "" || /^total \d+/.test(text)) continue;
    // In `ls && cat x`, what follows the listing belongs to the next command.
    if ((longFormat && !LONG_LS.test(text)) || !isNameLike(text)) {
      if (entries.length > 0) break;
      continue;
    }
    // `ls a b` and `ls -R` print a `dir:` header before each listing.
    const header = /^(\S.*):$/.exec(text);
    if (header !== null) {
      section = header[1];
      continue;
    }
    const long = LONG_LS.exec(text);
    if (long !== null) {
      longFormat = true;
      const name = long[4].replace(/ -> .*$/, "");
      if (name === "." || name === "..") continue;
      entries.push({
        name,
        path: joinPath(section, name),
        isDir: long[1] === "d",
        size: long[1] === "d" ? null : long[2],
        modified: long[3],
      });
      continue;
    }
    // tree draws branches; find and fd print one path per line.
    const name = text.replace(/^[│├└─\s|`-]+/, "").trim();
    if (name === "" || /^\d+ director(y|ies)/.test(name)) continue;
    if (name.includes(" ") && !name.includes("/")) {
      // A plain multi-column `ls`.
      for (const cell of name.split(/\s{2,}|\t/)) {
        if (cell === "") continue;
        entries.push({
          name: cell,
          path: joinPath(section, cell),
          isDir: looksLikeDir(cell),
          size: null,
          modified: null,
        });
      }
      continue;
    }
    entries.push({
      name: name.replace(/\/$/, "").split("/").pop() ?? name,
      path: joinPath(section, name),
      isDir: looksLikeDir(name),
      size: null,
      modified: null,
    });
    if (entries.length >= 400) break;
  }
  return entries;
}

export function parseMatches(
  output: string,
  /** The one file searched, for `grep -n pattern file` output without paths. */
  singleFile: string | null = null,
): { groups: SearchGroup[]; raw: string } {
  const groups = new Map<string, SearchGroup>();
  const rest: string[] = [];
  const group = (path: string) => {
    let found = groups.get(path);
    if (found === undefined) {
      found = { path, lines: [] };
      groups.set(path, found);
    }
    return found;
  };
  for (const line of output.split("\n")) {
    if (line.trim() === "" || line === "--") continue;
    const bare = singleFile === null ? null : /^(\d+)[:-](.*)$/.exec(line);
    if (bare !== null && singleFile !== null) {
      group(singleFile).lines.push({ line: Number(bare[1]), text: bare[2] });
      continue;
    }
    // A path has no spaces or parentheses here, which keeps shell errors such
    // as `(eval):1: no matches found` out of the results.
    const numbered = /^([^\s:()]+):(\d+)[:-](.*)$/.exec(line);
    if (numbered !== null) {
      group(numbered[1]).lines.push({
        line: Number(numbered[2]),
        text: numbered[3],
      });
      continue;
    }
    const plain = /^([^\s:()]+\.[A-Za-z0-9]+):(.*)$/.exec(line);
    if (plain !== null) {
      group(plain[1]).lines.push({ line: null, text: plain[2] });
      continue;
    }
    // `rg -l` and `grep -l` print only paths.
    if (/^[\w./@-]+$/.test(line.trim()) && line.includes(".")) {
      group(line.trim());
      continue;
    }
    rest.push(line);
  }
  return { groups: [...groups.values()], raw: rest.join("\n") };
}

/**
 * A recorded change may carry `---`/`+++` file headers and the changed lines
 * but no `@@` hunk header, which a diff viewer cannot parse. The hunk range is
 * recoverable from the lines themselves.
 */
export function normalizePatch(diff: string): string {
  if (/^@@ /m.test(diff)) return diff;
  const lines = diff.split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  let bodyStart = 0;
  while (bodyStart < 2 && /^(--- |\+\+\+ )/.test(lines[bodyStart] ?? "")) bodyStart += 1;
  const body = lines.slice(bodyStart);
  const oldCount = body.filter((line) => !line.startsWith("+")).length;
  const newCount = body.filter((line) => !line.startsWith("-")).length;
  const hunk = `@@ -${oldCount === 0 ? 0 : 1},${oldCount} +${newCount === 0 ? 0 : 1},${newCount} @@`;
  return [...lines.slice(0, bodyStart), hunk, ...body].join("\n");
}

// ── Derivation ──────────────────────────────────────────────────────────────

interface LiveItem {
  item: DeskItem;
  seq: number;
  at: number;
  done: boolean;
}

function appForItem(item: DeskItem): AppId {
  switch (item.type) {
    case "message":
    case "reasoning":
      return "messenger";
    case "command": {
      const route = routeCommand(item.command ?? "");
      return route.app;
    }
    case "read":
    case "change":
      return "editor";
    case "image":
      return "imageViewer";
    case "search":
      return "explorer";
    case "webSearch":
    case "webFetch":
      return "browser";
    case "delegation":
    case "plan":
    case "task":
      return "tasks";
    default:
      return "tools";
  }
}

function imageSource(value: string | null): string | null {
  if (value === null) return null;
  const source = value.trim();
  return /^data:image\//i.test(source) || /^https?:\/\//i.test(source) ? source : null;
}

function emptyCounts(): Record<AppId, number> {
  return {
    messenger: 0,
    explorer: 0,
    terminal: 0,
    editor: 0,
    imageViewer: 0,
    browser: 0,
    tasks: 0,
    tools: 0,
  };
}

export function deriveDesktop(events: readonly DeskEvent[], cursor: number): DesktopState {
  const state: DesktopState = {
    chat: [],
    explorer: [],
    terminal: [],
    editor: [],
    imageViewer: [],
    browser: [],
    plan: null,
    tasks: [],
    tools: [],
    running: false,
    focus: null,
    focusSeq: 0,
    counts: emptyCounts(),
    lastSeq: emptyCounts(),
  };

  const items = new Map<string, LiveItem>();
  const order: ({ user: DeskEvent } | { itemId: string })[] = [];

  for (const event of events) {
    if (event.seq > cursor) break;
    if (event.kind === "turn-start") state.running = true;
    else if (event.kind === "turn-end") state.running = false;
    else if (event.kind === "user") {
      order.push({ user: event });
      state.focus = "messenger";
      state.focusSeq = event.seq;
      state.lastSeq.messenger = event.seq;
    } else if (event.kind === "item" && event.item !== null) {
      const known = items.get(event.item.id);
      const done = event.phase === "completed";
      if (known === undefined) {
        items.set(event.item.id, { item: event.item, seq: event.seq, at: event.at, done });
        order.push({ itemId: event.item.id });
      } else {
        // A completed item is authoritative; a repeated start keeps what the
        // deltas already streamed in.
        known.item = done
          ? event.item
          : { ...event.item, text: known.item.text, output: known.item.output };
        known.done = done;
      }
      state.focus = appForItem(event.item);
      state.focusSeq = event.seq;
      state.lastSeq[state.focus] = event.seq;
    } else if (event.kind === "delta" && event.itemId !== null) {
      const known = items.get(event.itemId);
      if (known === undefined || known.done) continue;
      if (event.channel === "message") {
        known.item = { ...known.item, text: `${known.item.text ?? ""}${event.text ?? ""}` };
      } else {
        known.item = { ...known.item, output: `${known.item.output ?? ""}${event.text ?? ""}` };
      }
    }
  }

  for (const entry of order) {
    if ("user" in entry) {
      const event = entry.user;
      state.chat.push({
        key: `u${event.seq}`,
        seq: event.seq,
        at: event.at,
        role: event.sender === "user" ? "user" : "system",
        text: event.text ?? "",
        streaming: false,
        nested: false,
      });
      state.counts.messenger += 1;
      continue;
    }
    const live = items.get(entry.itemId);
    if (live === undefined) continue;
    place(state, live);
  }
  return state;
}

function place(state: DesktopState, live: LiveItem): void {
  const { item, seq, at, done } = live;
  const running = !done || item.status === "pending";
  const failed = item.status === "failed";
  const app = appForItem(item);
  state.counts[app] += 1;

  switch (item.type) {
    case "message":
    case "reasoning": {
      const text = item.text ?? "";
      if (text.trim() === "") {
        // Nothing to show yet; an empty thought would be a blank pill.
        if (done || item.type === "reasoning") {
          state.counts.messenger -= 1;
          return;
        }
      }
      if (item.type === "reasoning") state.counts.messenger -= 1;
      state.chat.push({
        key: item.id,
        seq,
        at,
        role: item.type === "message" ? "assistant" : "thought",
        text,
        streaming: !done,
        nested: item.parentId !== null,
      });
      return;
    }
    case "command": {
      const command = item.command ?? "";
      const output = item.output ?? "";
      const cwd = item.cwd ?? "";
      // The terminal logs every command, whichever window visualizes it.
      state.terminal.push({
        key: item.id,
        seq,
        command,
        cwd,
        output,
        exitCode: item.exitCode,
        running,
        failed: failed || (item.exitCode !== null && item.exitCode !== 0),
      });
      const route = routeCommand(command);
      if (route.app === "explorer") {
        const target = route.mode === "list" ? route.args[0] : route.args[1];
        const location = target ?? route.cwd ?? (cwd === "" ? "." : cwd);
        const parsed =
          route.mode === "search"
            ? parseMatches(output, route.args.length === 2 ? route.args[1] : null)
            : { groups: [], raw: "" };
        const entries = route.mode === "list" ? parseListing(output, location) : [];
        state.explorer.push({
          key: item.id,
          seq,
          mode: route.mode,
          title: command,
          query: route.mode === "search" ? (route.args[0] ?? null) : null,
          location,
          entries,
          groups: parsed.groups,
          raw:
            route.mode === "list"
              ? entries.length === 0
                ? output
                : ""
              : parsed.groups.length === 0
                ? output
                : parsed.raw,
          running,
          failed,
        });
      } else if (route.app === "editor") {
        state.editor.push({
          key: item.id,
          seq,
          path: route.path,
          kind: "output",
          changeKind: null,
          body: output,
          running,
        });
      } else if (route.app === "browser") {
        state.browser.push({
          key: item.id,
          seq,
          kind: "page",
          address: route.url,
          note: command,
          body: output,
          running,
          failed,
        });
      }
      return;
    }
    case "read":
      state.editor.push({
        key: item.id,
        seq,
        path: item.path ?? item.title ?? "",
        kind: "read",
        changeKind: null,
        body: null,
        running,
      });
      return;
    case "change":
      for (const [index, change] of (item.changes ?? []).entries()) {
        state.editor.push({
          key: `${item.id}:${index}`,
          seq,
          path: change.path,
          kind: "diff",
          changeKind: change.kind,
          body: change.diff,
          running,
        });
      }
      return;
    case "image":
      state.imageViewer.push({
        key: item.id,
        seq,
        path: item.path,
        prompt: item.query,
        kind: item.query === null ? "view" : "generation",
        source: imageSource(item.text),
        error: item.error,
        running,
        failed,
      });
      return;
    case "search":
      state.explorer.push({
        key: item.id,
        seq,
        mode: "search",
        title: item.command ?? item.query ?? item.title ?? "",
        query: item.query,
        location: item.path ?? ".",
        entries: [],
        groups: [],
        raw: "",
        running,
        failed,
      });
      return;
    case "webSearch":
      state.browser.push({
        key: item.id,
        seq,
        kind: "search",
        address: (item.queries ?? []).join(" · ") || (item.title ?? ""),
        note: null,
        body: item.text ?? "",
        running,
        failed,
      });
      return;
    case "webFetch":
      state.browser.push({
        key: item.id,
        seq,
        kind: "page",
        address: item.url ?? "",
        note: item.query,
        body: item.text ?? "",
        running,
        failed,
      });
      return;
    case "plan":
      if (item.steps !== null) {
        state.plan = { seq, explanation: item.text, steps: item.steps };
      } else if (item.text !== null) {
        state.plan = { seq, explanation: item.text, steps: state.plan?.steps ?? [] };
      }
      return;
    case "delegation":
    case "task":
      state.tasks.push({
        key: item.id,
        seq,
        kind: item.type === "delegation" ? "agent" : "background",
        title: item.title ?? item.label,
        detail: item.text,
        status: running ? "pending" : item.status,
      });
      return;
    default:
      state.tools.push({
        key: item.id,
        seq,
        name: item.tool ?? item.title ?? item.label,
        server: item.server,
        args: item.args ?? item.path ?? item.query,
        result: item.text,
        status: running ? "pending" : item.status,
      });
  }
}

/**
 * The seqs a replay can stop on. Deltas only fill text in, so stepping through
 * them would stall the playhead on one window for dozens of clicks.
 */
export function replaySteps(events: readonly DeskEvent[]): number[] {
  const steps: number[] = [];
  for (const event of events) {
    if (event.kind === "delta" || event.kind === "turn-start") continue;
    steps.push(event.seq);
  }
  return steps;
}
