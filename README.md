# Agent Desktop

**English** · [한국어](./README.ko.md)

Shows a BB thread as a simulated OS instead of a chat log. Each kind of event
opens the window a person would have used for it, and every window can be
dragged, resized, minimized, maximized and used.

The interface itself is in Korean; the in-app labels are given in parentheses
below.

| The agent…                                      | Window                        |
| ----------------------------------------------- | ----------------------------- |
| sends a message, you send a message, it thinks  | Messenger (메신저)            |
| runs `ls`, `find`, `tree`, `grep`, `rg`, search | Explorer (탐색기)             |
| runs any other command                          | Terminal (터미널)             |
| reads a file, `cat`s one, edits or creates one  | Editor, with diff (편집기)    |
| searches or fetches the web, `curl`s a URL      | Browser (브라우저)            |
| plans, delegates to sub-agents, background jobs | Task manager (작업 관리자)    |
| calls any other tool (MCP, skills, …)           | Toolbox (도구 상자)           |

The terminal logs every command, including the ones the explorer visualizes.

## Where it appears

- **Sidebar → Agent Desktop** — the full-page desktop at
  `/plugins/agent-desktop/desktop/<threadId>`. Without a thread it shows the
  login screen: pick a BB project on the left (or "All projects" / 모든 프로젝트),
  then open one of its sessions or start a new chat in it. The last project is
  remembered. `/desktop/new` is the same screen with the new-chat prompt
  focused; the menu bar's **New chat** (새 채팅) button goes there.
- **Thread header → laptop button** — opens the current thread as a desktop.
- **Thread side panel → Agent Desktop**, or the palette command
  _Agent Desktop: 이 스레드를 데스크톱 패널로 열기_ ("open this thread as a desktop
  panel") — the same desktop beside the chat.

## Using it

- **Loading a session** opens every app that session used, stacked
  most-recently-used on top, so a finished session does not start as a bare
  desktop. The messenger runs down the right edge, the other apps tile beside
  it, and the desktop icons sit on the left.
- **Window positions are remembered globally.** Drag or resize a window and
  that app opens there in every session from then on. The layout is stored on
  the BB server (plugin kv) as fractions of the desktop, so it follows you
  across clients and scales to each one's size; the full page and the narrow
  side panel keep separate layouts. Windows the agent merely opened at their
  default spot are not recorded — only your own placements are.
- **Tile windows** (창 정렬, the grid button in the menu bar) arranges the windows
  on screen the way a freshly loaded session is arranged, and that arrangement
  is remembered too.
- **Live**: while the thread runs, the window for the agent's latest action opens
  and comes forward with a ring pulse. The eye button in the menu bar turns that
  off; the dock icon still bounces.
- **Replay**: the bar under the menu scrubs through the session. Play from `LIVE`
  restarts from a bare desktop so windows appear in the order the agent used them.
  1×/2×/4× speed; reaching the end rejoins the live thread.
- **Messenger** sends to the thread (Enter to send, Shift+Enter for a newline).
  The message shows at once and the feed refreshes immediately; when the agent
  is mid-turn BB queues it, and the bubble says so until the agent takes it.
- **Explorer**: double-click a file, or a file in search results, to open it in
  the editor. Back/forward and the recents list (최근) walk earlier listings.
- Windows: drag the title bar, resize from any edge or bottom corner,
  double-click the title bar to maximize, use the dock to restore.

## How it works

`server.ts` reads raw thread events with `bb.sdk.threads.events.list` and
`lib/desktop/feed.ts` flattens every provider item into one bounded `DeskEvent`
shape. The frontend polls that feed (0.9 s while the thread is active, 2.5 s
idle). `lib/desktop/model.ts` derives the whole desktop as a pure function of
`(events, cursor)`, which is what makes replay free: scrubbing only moves the
cursor. Command routing and `ls`/`grep` output parsing live there too.
`lib/desktop/layout.ts` is the window geometry: the cascade, the tiling, and
the fraction conversion behind the remembered layout.

Colors come from host theme tokens, so the desktop follows the active BB palette.

## Limits

- A `search` item records the query and path but not its results; the explorer
  shows the search without matches. `grep`/`rg` run as commands do show matches.
- A plain `ls` prints names only, so folder vs file is guessed from the name.
- The editor shows a read file's **current** content, not what it was at read time.
- Recorded edits carry no line positions, so diffs are shown without line numbers.

## Develop

```
npm install --include=dev
npm test            # vitest: routing, parsers, derivation, replay cursor, layout
npm run typecheck
bb plugin build
bb plugin install . --yes     # or: bb plugin dev
```

`@get-bb/plugin-sdk` 0.4.98 is not on npm, so it is vendored under `vendor/`.
