// Flattens BB's raw thread events into the bounded `DeskEvent` stream the
// desktop replays. Pure: no `bb` handle, so it runs under a plain test runner.
import { z } from "zod";
import type { Strings } from "./i18n";

/** Only the few strings the flattener itself writes into item text. */
type FeedStrings = Strings["feed"];

const MAX_TEXT = 24_000;
const MAX_OUTPUT = 16_000;
const MAX_DIFF = 20_000;
const MAX_ARGS = 6_000;

const itemTypeSchema = z.enum([
  "message",
  "reasoning",
  "command",
  "read",
  "change",
  "search",
  "webSearch",
  "webFetch",
  "tool",
  "delegation",
  "plan",
  "task",
  "image",
  "other",
]);
export type DeskItemType = z.infer<typeof itemTypeSchema>;

const itemStatusSchema = z.enum([
  "pending",
  "completed",
  "failed",
  "interrupted",
]);

export const deskItemSchema = z.object({
  id: z.string(),
  type: itemTypeSchema,
  status: itemStatusSchema,
  /** The tool call (usually a delegation) this item ran inside, if any. */
  parentId: z.string().nullable(),
  /** The bridge's short headline for the row, e.g. a file name. */
  title: z.string().nullable(),
  label: z.string().nullable(),
  /** Message / reasoning / plan text, tool result, or fetched page text. */
  text: z.string().nullable(),
  /** Provider error text, when an item failed. */
  error: z.string().nullable(),
  command: z.string().nullable(),
  cwd: z.string().nullable(),
  output: z.string().nullable(),
  exitCode: z.number().nullable(),
  path: z.string().nullable(),
  changes: z
    .array(
      z.object({
        path: z.string(),
        kind: z.string(),
        diff: z.string().nullable(),
      }),
    )
    .nullable(),
  query: z.string().nullable(),
  searchMode: z.string().nullable(),
  queries: z.array(z.string()).nullable(),
  url: z.string().nullable(),
  tool: z.string().nullable(),
  server: z.string().nullable(),
  /** Tool arguments, pretty-printed JSON. */
  args: z.string().nullable(),
  steps: z
    .array(z.object({ step: z.string(), status: z.string() }))
    .nullable(),
});
export type DeskItem = z.infer<typeof deskItemSchema>;

export const deskEventSchema = z.object({
  seq: z.number(),
  at: z.number(),
  kind: z.enum(["user", "turn-start", "turn-end", "item", "delta"]),
  /** kind "user": the prompt text. kind "delta": the appended chunk. */
  text: z.string().nullable(),
  /** kind "user": who sent it. */
  sender: z.enum(["user", "system"]).nullable(),
  /** kind "item". */
  phase: z.enum(["started", "completed"]).nullable(),
  item: deskItemSchema.nullable(),
  /** kind "delta". */
  itemId: z.string().nullable(),
  channel: z.enum(["message", "output"]).nullable(),
});
export type DeskEvent = z.infer<typeof deskEventSchema>;

export const threadSummarySchema = z.object({
  id: z.string(),
  /** Null when the thread has no name yet; the frontend names it in its language. */
  title: z.string().nullable(),
  status: z.string(),
  projectId: z.string().nullable(),
  updatedAt: z.number().nullable(),
});
export type ThreadSummary = z.infer<typeof threadSummarySchema>;

export const projectSummarySchema = z.object({
  id: z.string(),
  name: z.string(),
});
export type ProjectSummary = z.infer<typeof projectSummarySchema>;

type Json = Record<string, unknown>;

export function isObject(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
export function str(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}
export function num(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** Keep the head: listings and search results read top-down. */
function clip(value: string | null, max: number, s: FeedStrings): string | null {
  if (value === null || value.length <= max) return value;
  return `${value.slice(0, max)}\n${s.elided(value.length - max)}`;
}

function stringify(value: unknown, max: number, s: FeedStrings): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value === "string") return clip(value, max, s);
  try {
    return clip(JSON.stringify(value, null, 2), max, s);
  } catch {
    return null;
  }
}

function toStatus(value: unknown): DeskItem["status"] {
  const parsed = itemStatusSchema.safeParse(value);
  return parsed.success ? parsed.data : "completed";
}

const ITEM_TYPES: Readonly<Record<string, DeskItemType>> = {
  agentMessage: "message",
  reasoning: "reasoning",
  commandExecution: "command",
  fileRead: "read",
  fileChange: "change",
  search: "search",
  webSearch: "webSearch",
  webFetch: "webFetch",
  toolCall: "tool",
  delegation: "delegation",
  plan: "plan",
  planSteps: "plan",
  backgroundTask: "task",
  imageView: "image",
  imageGeneration: "image",
};

function toDeskItem(raw: unknown, phase: "started" | "completed", s: FeedStrings): DeskItem | null {
  if (!isObject(raw)) return null;
  const id = str(raw.id);
  const rawType = str(raw.type);
  // A user message item repeats `client/turn/requested`, and a compaction
  // marker has nothing to show.
  if (id === null || rawType === null) return null;
  if (rawType === "userMessage" || rawType === "contextCompaction") return null;

  const presentation = isObject(raw.presentation) ? raw.presentation : null;
  if (presentation?.suppress === true) return null;
  const labels = isObject(presentation?.label) ? presentation.label : null;

  const item: DeskItem = {
    id,
    type: ITEM_TYPES[rawType] ?? "other",
    // Items without their own status (messages, reasoning) follow the phase.
    status:
      raw.status === undefined
        ? phase === "started"
          ? "pending"
          : "completed"
        : toStatus(raw.status),
    parentId: str(raw.parentToolCallId),
    title: str(presentation?.title),
    label: str(phase === "started" ? labels?.pending : labels?.completed),
    text: null,
    error: clip(str(raw.error), MAX_TEXT, s),
    command: null,
    cwd: null,
    output: null,
    exitCode: null,
    path: str(raw.path),
    changes: null,
    query: null,
    searchMode: null,
    queries: null,
    url: null,
    tool: null,
    server: null,
    args: null,
    steps: null,
  };

  switch (rawType) {
    case "agentMessage":
    case "plan":
      item.text = clip(str(raw.text), MAX_TEXT, s);
      break;
    case "reasoning": {
      const parts = [raw.summary, raw.content].flatMap((part) =>
        Array.isArray(part) ? part.filter((p) => typeof p === "string") : [],
      );
      item.text = clip(parts.join("\n").trim(), MAX_TEXT, s);
      break;
    }
    case "commandExecution":
      item.command = clip(str(raw.command), MAX_ARGS, s);
      item.cwd = str(raw.cwd);
      item.output = clip(str(raw.aggregatedOutput), MAX_OUTPUT, s);
      item.exitCode = num(raw.exitCode);
      break;
    case "fileRead":
      item.command = str(raw.cmd);
      break;
    case "fileChange":
      item.changes = Array.isArray(raw.changes)
        ? raw.changes.filter(isObject).map((change) => ({
            path: str(change.path) ?? "",
            kind: str(change.kind) ?? "update",
            diff: clip(str(change.diff), MAX_DIFF, s),
          }))
        : [];
      item.path = item.changes[0]?.path ?? null;
      break;
    case "search":
      item.query = str(raw.query);
      item.searchMode = str(raw.mode);
      item.command = str(raw.cmd);
      break;
    case "webSearch":
      item.queries = Array.isArray(raw.queries)
        ? raw.queries.filter((q): q is string => typeof q === "string")
        : [];
      item.text = clip(str(raw.resultText), MAX_TEXT, s);
      break;
    case "webFetch":
      item.url = str(raw.url);
      item.query = str(raw.prompt) ?? str(raw.pattern);
      item.text = clip(str(raw.resultText), MAX_TEXT, s);
      break;
    case "toolCall":
      item.tool = str(raw.tool);
      item.server = str(raw.server);
      item.args = stringify(raw.arguments, MAX_ARGS, s);
      item.text = stringify(raw.error ?? raw.result, MAX_TEXT, s);
      if (typeof raw.error === "string") item.status = "failed";
      break;
    case "delegation":
      item.title = item.title ?? str(raw.label);
      item.text = clip(str(raw.summary), MAX_TEXT, s);
      break;
    case "planSteps":
      item.text = clip(str(raw.explanation), MAX_TEXT, s);
      item.steps = Array.isArray(raw.steps)
        ? raw.steps.filter(isObject).map((step) => ({
            step: str(step.step) ?? "",
            status: str(step.status) ?? "pending",
          }))
        : [];
      break;
    case "backgroundTask":
      item.title = item.title ?? str(raw.description);
      item.text = clip(str(raw.error) ?? str(raw.summary), MAX_TEXT, s);
      item.tool = str(raw.taskType);
      break;
    case "imageGeneration":
      item.query = str(raw.prompt);
      item.text = clip(str(raw.result), MAX_TEXT, s);
      break;
    default:
      if (item.type === "other") item.tool = rawType;
  }
  return item;
}

export interface RawEvent {
  seq: number;
  createdAt: number;
  type: string;
  data: unknown;
}

function promptText(input: unknown, s: FeedStrings): string {
  if (!Array.isArray(input)) return "";
  return input
    .filter(isObject)
    .map((block) => {
      if (block.type === "text") return str(block.text) ?? "";
      if (block.type === "image" || block.type === "localImage") return s.image;
      if (block.type === "localFile") return s.file(str(block.path) ?? "");
      return "";
    })
    .filter((part) => part !== "")
    .join("\n");
}

export function toDeskEvent(raw: RawEvent, s: FeedStrings): DeskEvent | null {
  const data = isObject(raw.data) ? raw.data : {};
  const base = {
    seq: raw.seq,
    at: raw.createdAt,
    text: null,
    sender: null,
    phase: null,
    item: null,
    itemId: null,
    channel: null,
  } satisfies Omit<DeskEvent, "kind">;

  switch (raw.type) {
    case "client/turn/requested": {
      const text = clip(promptText(data.input, s), MAX_TEXT, s);
      if (text === null || text === "") return null;
      return {
        ...base,
        kind: "user",
        text,
        sender: data.initiator === "user" ? "user" : "system",
      };
    }
    case "turn/started":
      return { ...base, kind: "turn-start" };
    case "turn/completed":
      return { ...base, kind: "turn-end" };
    case "item/started":
    case "item/completed": {
      const phase = raw.type === "item/started" ? "started" : "completed";
      const item = toDeskItem(data.item, phase, s);
      return item === null ? null : { ...base, kind: "item", phase, item };
    }
    case "item/agentMessage/delta":
    case "item/commandExecution/outputDelta": {
      const itemId = str(data.itemId);
      const delta = str(data.delta);
      if (itemId === null || delta === null || delta === "") return null;
      return {
        ...base,
        kind: "delta",
        text: delta,
        itemId,
        channel: raw.type === "item/agentMessage/delta" ? "message" : "output",
      };
    }
    default:
      return null;
  }
}

/** Streaming emits a delta per token; one event per run reads the same. */
export function coalesceDeltas(events: DeskEvent[]): DeskEvent[] {
  const merged: DeskEvent[] = [];
  for (const event of events) {
    const last = merged[merged.length - 1];
    if (
      event.kind === "delta" &&
      last?.kind === "delta" &&
      last.itemId === event.itemId &&
      last.channel === event.channel
    ) {
      merged[merged.length - 1] = {
        ...last,
        seq: event.seq,
        text: `${last.text ?? ""}${event.text ?? ""}`,
      };
    } else {
      merged.push(event);
    }
  }
  return merged;
}
