# Agent Desktop

**English** · [한국어](./README.ko.md)

Shows a BB thread as a simulated OS instead of a chat log. Each kind of event
opens the window a person would have used for it, and every window can be
dragged, resized, minimized, maximized and used.

| The agent…                                      | Window                     |
| ----------------------------------------------- | -------------------------- |
| sends a message, you send a message, it thinks  | Messenger                  |
| runs `ls`, `find`, `tree`, `grep`, `rg`, search | Explorer                   |
| runs any other command                          | Terminal                   |
| reads a file, `cat`s one, edits or creates one  | Editor, with diff          |
| views or generates an image                    | Image Viewer               |
| searches or fetches the web, `curl`s a URL      | Browser                    |
| plans, delegates to sub-agents, background jobs | Task manager               |
| calls any other tool (MCP, skills, …)           | Toolbox                    |

The terminal logs every command, including the ones the explorer visualizes.

## Where it appears

- **Sidebar → Agent Desktop** — the full-page desktop at
  `/plugins/agent-desktop/desktop/<threadId>`. Without a thread it shows the
  login screen: pick a BB project on the left (or **All projects**), then open
  one of its sessions or start a new chat in it. The last project is
  remembered. `/desktop/new` is the same screen with the new-chat prompt
  focused; the menu bar's **New chat** button goes there.
- **Thread header → laptop button** — opens the current thread as a desktop.
- **Thread side panel → Agent Desktop**, or the palette command
  _Agent Desktop: open this thread as a desktop panel_ — the same desktop
  beside the chat.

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
- **Tile windows** (the grid button in the menu bar) arranges the windows on
  screen the way a freshly loaded session is arranged, and that arrangement is
  remembered too.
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
  the editor. Back/forward and the recents list walk earlier listings.
- **Image Viewer**: image-view and image-generation events open the image in a
  dedicated window. Browse earlier images and adjust the preview from 50% to
  300%; previews are limited to image files up to 8 MiB.
- Windows: drag the title bar, resize from any edge or bottom corner,
  double-click the title bar to maximize, use the dock to restore.

## Language

English and Korean. **Tools → Agent Desktop → Language / 언어** picks one;
`auto`, the default, follows the browser. The setting covers everything the
desktop renders — window titles, the menu bar, the login screen, timestamps —
and switching it re-reads the thread, because a few strings (an image
placeholder, the "text elided" suffix) are written into the feed as it is
flattened.

Two titles — the sidebar entry and the command palette's _open this thread as
a desktop panel_ — are registered before the plugin's settings can load, so
they use the locale the last mounted desktop resolved and cached. They follow
the setting one load behind a change to it.

The plugin's own description, the one BB reads from `package.json` before any
of this code runs, is in English only. The settings picker names itself in
both languages: BB takes a setting's label once, so it cannot follow the value
it sets, and a control only a Korean reader can find is no way out of an
English desktop.

`lib/desktop/i18n.ts` holds both tables. `EN` is the source of truth and
`Strings` is derived from it, so a key added there does not compile until `KO`
has it too.

## How it works

`server.ts` reads raw thread events with `bb.sdk.threads.events.list` and
`lib/desktop/feed.ts` flattens every provider item into one bounded `DeskEvent`
shape. The frontend polls that feed (0.9 s while the thread is active, 2.5 s
idle). `lib/desktop/model.ts` derives the whole desktop as a pure function of
`(events, cursor)`, which is what makes replay free: scrubbing only moves the
cursor. Command routing and `ls`/`grep` output parsing live there too.
`lib/desktop/layout.ts` is the window geometry: the cascade, the tiling, and
the fraction conversion behind the remembered layout. The backend keeps no
wording of its own: an unnamed thread comes back as a null title and a file it
cannot read as an error code, and the frontend names both in its language.

Colors come from host theme tokens, so the desktop follows the active BB palette.

## Limits

- A `search` item records the query and path but not its results; the explorer
  shows the search without matches. `grep`/`rg` run as commands do show matches.
- A plain `ls` prints names only, so folder vs file is guessed from the name.
- The editor shows a read file's **current** content, not what it was at read time.
- Recorded edits carry no line positions, so diffs are shown without line numbers.
- Image previews are limited to files up to 8 MiB; images without a recorded path
  can only be shown when the provider retained a usable image URL.

## Develop

```
npm install --include=dev
npm test            # vitest: routing, parsers, derivation, replay cursor, layout
npm run typecheck
bb plugin build
bb plugin install . --yes     # or: bb plugin dev
```

`@get-bb/plugin-sdk` 0.4.98 is not on npm, so it is vendored under `vendor/`.
