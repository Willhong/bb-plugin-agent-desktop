import { describe, expect, it } from "vitest";
import { coalesceDeltas, toDeskEvent, type DeskEvent, type RawEvent } from "../lib/desktop/feed";
import { strings, type Locale } from "../lib/desktop/i18n";
import {
  deriveDesktop,
  normalizePatch,
  parseListing,
  parseMatches,
  replaySteps,
  routeCommand,
} from "../lib/desktop/model";

let seq = 0;
function raw(type: string, data: unknown): RawEvent {
  seq += 1;
  return { seq, createdAt: 1_700_000_000_000 + seq, type, data };
}
function feed(events: RawEvent[], locale: Locale = "en"): DeskEvent[] {
  const s = strings(locale).feed;
  return coalesceDeltas(
    events
      .map((event) => toDeskEvent(event, s))
      .filter((event): event is DeskEvent => event !== null),
  );
}

describe("routeCommand", () => {
  it("opens the explorer for listings and searches", () => {
    expect(routeCommand("ls -la /repo")).toMatchObject({ app: "explorer", mode: "list", args: ["/repo"] });
    expect(routeCommand("FOO=1 rg -n 'a b' src")).toMatchObject({ app: "explorer", mode: "search", args: ["a b", "src"] });
  });

  it("looks past a leading cd and remembers where it went", () => {
    expect(routeCommand("cd /repo && ls")).toMatchObject({ app: "explorer", mode: "list", cwd: "/repo" });
  });

  it("treats a pipe inside a quoted pattern as part of the pattern", () => {
    expect(routeCommand(`grep -nE 'foo|bar' notes.md`)).toMatchObject({
      app: "explorer",
      mode: "search",
      args: ["foo|bar", "notes.md"],
    });
  });

  it("keeps a listing piped through a shape-changing command in the terminal", () => {
    expect(routeCommand("ls | wc -l")).toEqual({ app: "terminal" });
    expect(routeCommand("ls | head -5")).toMatchObject({ app: "explorer" });
  });

  it("opens viewers in the editor, fetches in the browser, the rest in the terminal", () => {
    expect(routeCommand("cat src/a.ts")).toEqual({ app: "editor", path: "src/a.ts" });
    expect(routeCommand("cat a | head")).toEqual({ app: "terminal" });
    expect(routeCommand("curl -s https://example.dev/x")).toEqual({ app: "browser", url: "https://example.dev/x" });
    expect(routeCommand("git status")).toEqual({ app: "terminal" });
  });
});

describe("parseListing", () => {
  it("reads long-format ls and stops where the next command's output begins", () => {
    const output = [
      "total 24",
      "drwxr-xr-x@  19 me  staff   608 Sep 17 12:40 .",
      "drwxr-xr-x  180 me  staff  5760 Sep 18 19:33 ..",
      "drwxr-xr-x@   3 me  staff    96 Aug 14 15:13 .claude",
      "-rw-r--r--@   1 me  staff  8208 Aug 14 16:18 preview.html",
      "Project: bb-plugins (proj_x)",
    ].join("\n");
    expect(parseListing(output, "/repo")).toEqual([
      { name: ".claude", path: "/repo/.claude", isDir: true, size: null, modified: "Aug 14 15:13" },
      { name: "preview.html", path: "/repo/preview.html", isDir: false, size: "8208", modified: "Aug 14 16:18" },
    ]);
  });

  it("guesses kinds for a plain ls and drops a following cat", () => {
    const entries = parseListing(["README.md", "src", ".gitignore", ".git", "{", '  "name": "x"'].join("\n"), ".");
    expect(entries.map((entry) => [entry.name, entry.isDir])).toEqual([
      ["README.md", false],
      ["src", true],
      [".gitignore", false],
      [".git", true],
    ]);
  });
});

describe("parseMatches", () => {
  it("groups by file and ignores shell errors", () => {
    const { groups, raw: rest } = parseMatches(
      ["src/a.ts:12:const a = 1;", "src/a.ts:30:a += 1;", "src/b.ts:4:import a", "(eval):1: no matches found: *.css"].join("\n"),
    );
    expect(groups.map((group) => [group.path, group.lines.length])).toEqual([
      ["src/a.ts", 2],
      ["src/b.ts", 1],
    ]);
    expect(rest).toContain("no matches found");
  });

  it("files path-less lines under the one file searched", () => {
    const { groups } = parseMatches("7:hello\n9:world", "notes.md");
    expect(groups).toEqual([
      { path: "notes.md", lines: [{ line: 7, text: "hello" }, { line: 9, text: "world" }] },
    ]);
  });
});

describe("normalizePatch", () => {
  it("adds the hunk header a recorded edit leaves out", () => {
    expect(normalizePatch("--- a/x.ts\n+++ b/x.ts\n-const a = 1;\n+const a = 2;\n+const b = 3;\n")).toBe(
      "--- a/x.ts\n+++ b/x.ts\n@@ -1,1 +1,2 @@\n-const a = 1;\n+const a = 2;\n+const b = 3;",
    );
    expect(normalizePatch("--- /dev/null\n+++ b/new.ts\n+hello")).toContain("@@ -0,0 +1,1 @@");
  });

  it("leaves a real unified diff alone", () => {
    const patch = "--- a/x\n+++ b/x\n@@ -3,1 +3,1 @@\n-a\n+b";
    expect(normalizePatch(patch)).toBe(patch);
  });
});

describe("deriveDesktop", () => {
  const events = feed([
    raw("client/turn/requested", { initiator: "user", input: [{ type: "text", text: "구조 좀 봐줘" }] }),
    raw("turn/started", {}),
    raw("item/started", { item: { type: "commandExecution", id: "c1", command: "ls /repo", cwd: "/repo", status: "pending" } }),
    raw("item/completed", {
      item: { type: "commandExecution", id: "c1", command: "ls /repo", cwd: "/repo", status: "completed", aggregatedOutput: "src\nREADME.md\n", exitCode: 0 },
    }),
    raw("item/completed", { item: { type: "fileRead", id: "r1", path: "/repo/README.md", status: "completed" } }),
    raw("item/started", { item: { type: "agentMessage", id: "m1", text: "" } }),
    raw("item/agentMessage/delta", { itemId: "m1", delta: "폴더는 " }),
    raw("item/agentMessage/delta", { itemId: "m1", delta: "두 개입니다." }),
    raw("item/completed", { item: { type: "agentMessage", id: "m1", text: "폴더는 두 개입니다." } }),
    raw("turn/completed", {}),
  ]);

  it("sends each item to its window", () => {
    const state = deriveDesktop(events, Number.POSITIVE_INFINITY);
    expect(state.chat.map((entry) => [entry.role, entry.text])).toEqual([
      ["user", "구조 좀 봐줘"],
      ["assistant", "폴더는 두 개입니다."],
    ]);
    expect(state.explorer[0]).toMatchObject({ mode: "list", location: "/repo", running: false });
    expect(state.explorer[0].entries.map((entry) => entry.name)).toEqual(["src", "README.md"]);
    // The terminal logs every command, including the ones the explorer shows.
    expect(state.terminal).toHaveLength(1);
    expect(state.editor).toMatchObject([{ kind: "read", path: "/repo/README.md" }]);
    expect(state.running).toBe(false);
    expect(state.focus).toBe("messenger");
  });

  it("records when each app was last used, so a loaded session can stack windows by recency", () => {
    const { lastSeq } = deriveDesktop(events, Number.POSITIVE_INFINITY);
    expect(lastSeq.browser).toBe(0);
    expect(lastSeq.explorer).toBeGreaterThan(0);
    expect(lastSeq.editor).toBeGreaterThan(lastSeq.explorer);
    expect(lastSeq.messenger).toBeGreaterThan(lastSeq.editor);
  });

  it("replays to a cursor: a started command is still running, a streamed message is partial", () => {
    const started = events.find((event) => event.item?.id === "c1" && event.phase === "started");
    const midCommand = deriveDesktop(events, started?.seq ?? 0);
    expect(midCommand.explorer[0]).toMatchObject({ running: true, entries: [] });
    expect(midCommand.focus).toBe("explorer");
    expect(midCommand.running).toBe(true);

    const delta = events.find((event) => event.kind === "delta");
    const midMessage = deriveDesktop(events, delta?.seq ?? 0);
    expect(midMessage.chat.at(-1)).toMatchObject({ role: "assistant", text: "폴더는 두 개입니다.", streaming: true });
  });

  it("merges a token stream into one delta and keeps deltas out of the replay steps", () => {
    expect(events.filter((event) => event.kind === "delta")).toHaveLength(1);
    const steps = replaySteps(events);
    expect(steps).toHaveLength(events.length - 2); // minus the delta and turn-start
  });

  it("routes viewed and generated images to the image viewer", () => {
    const imageEvents = feed([
      raw("item/started", {
        item: { type: "imageView", id: "v1", path: "/repo/design.png", status: "pending" },
      }),
      raw("item/completed", {
        item: { type: "imageView", id: "v1", path: "/repo/design.png", status: "completed" },
      }),
      raw("item/completed", {
        item: {
          type: "imageGeneration",
          id: "g1",
          path: "/repo/generated.png",
          prompt: "A blue circle",
          result: "data:image/png;base64,AA==",
          status: "completed",
        },
      }),
    ]);
    const state = deriveDesktop(imageEvents, Number.POSITIVE_INFINITY);

    expect(state.imageViewer).toMatchObject([
      { kind: "view", path: "/repo/design.png", running: false },
      { kind: "generation", path: "/repo/generated.png", prompt: "A blue circle", running: false },
    ]);
    expect(state.imageViewer[1]?.source).toBe("data:image/png;base64,AA==");
    expect(state.tools).toHaveLength(0);
    expect(state.counts.imageViewer).toBe(2);
    expect(state.focus).toBe("imageViewer");
  });
});

describe("locale", () => {
  it("writes the flattener's own text in the caller's language", () => {
    const prompt = (locale: Locale) =>
      feed(
        [
          raw("client/turn/requested", {
            initiator: "user",
            input: [{ type: "text", text: "see this" }, { type: "image" }],
          }),
        ],
        locale,
      )[0].text;

    expect(prompt("en")).toBe("see this\n[image]");
    expect(prompt("ko")).toBe("see this\n[이미지]");
  });

  it("says how much it elided in the caller's language", () => {
    const long = "x".repeat(24_010);
    const elided = (locale: Locale) =>
      feed(
        [raw("item/completed", { item: { type: "agentMessage", id: "m1", text: long } })],
        locale,
      )[0].item?.text;

    expect(elided("en")?.endsWith("… (10 more characters)")).toBe(true);
    expect(elided("ko")?.endsWith("… (10자 생략)")).toBe(true);
  });
});
