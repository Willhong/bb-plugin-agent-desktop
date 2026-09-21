// bb-plugin-agent-desktop — backend entry.
//
// The desktop frontend replays a thread as windows on a simulated OS. It needs
// the thread's history as a flat, bounded stream: who said what, which command
// ran, which file was read. This backend reads BB's raw thread events, keeps
// only the ones a window can show, and flattens every provider item into one
// `DeskItem` shape so the frontend never touches provider payloads.
import { defineRpcContract, type BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";
import {
  coalesceDeltas,
  deskEventSchema,
  isObject,
  num,
  projectSummarySchema,
  str,
  threadSummarySchema,
  toDeskEvent,
  type DeskEvent,
  type ProjectSummary,
  type RawEvent,
  type ThreadSummary,
} from "./lib/desktop/feed";

import { APP_IDS } from "./lib/desktop/model";
import {
  LANGUAGE_DEFAULT,
  LANGUAGE_OPTIONS,
  LOCALES,
  settingDescriptor,
  strings,
} from "./lib/desktop/i18n";

export type {
  DeskEvent,
  DeskItem,
  ProjectSummary,
  ThreadSummary,
} from "./lib/desktop/feed";

/** Raw event types a window can show. Everything else is never fetched. */
const FEED_TYPES = [
  "client/turn/requested",
  "turn/started",
  "turn/completed",
  "item/started",
  "item/completed",
  "item/agentMessage/delta",
  "item/commandExecution/outputDelta",
] as const;

/** The most `threads.events.list` returns per call. */
const PAGE_LIMIT = 100;
/** Pages read per `feed` call; the frontend calls again while `hasMore`. */
const MAX_PAGES_PER_CALL = 10;

const MAX_FILE_BYTES = 200_000;
/** Base64 travels through RPC, so keep image previews bounded. */
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;

/** A window rect as fractions of the desktop, so one layout fits any size. */
const fractionRectSchema = z.object({
  x: z.number().min(-4).max(4),
  y: z.number().min(-4).max(4),
  w: z.number().min(0).max(4),
  h: z.number().min(0).max(4),
});
const savedLayoutSchema = z.partialRecord(z.enum(APP_IDS), fractionRectSchema);
/** The full page and the narrow side panel are different desktops. */
const layoutVariantSchema = z.enum(["page", "panel"]);

export const rpcContract = defineRpcContract({
  feed: {
    input: z
      .object({
        threadId: z.string().min(1),
        afterSeq: z.number().int().min(0),
        /** The caller's resolved language, for the text the flattener writes. */
        locale: z.enum(LOCALES),
      })
      .strict(),
    output: z.object({
      threadId: z.string(),
      events: z.array(deskEventSchema),
      lastSeq: z.number(),
      hasMore: z.boolean(),
      thread: threadSummarySchema.nullable(),
    }),
  },
  projects: {
    input: z.object({}).strict(),
    output: z.object({ projects: z.array(projectSummarySchema) }),
  },
  threads: {
    input: z.object({ projectId: z.string().nullable().optional() }).strict(),
    output: z.object({ threads: z.array(threadSummarySchema) }),
  },
  /** Starts a new thread in a project; the desktop then opens on it. */
  spawn: {
    input: z
      .object({
        projectId: z.string().min(1),
        prompt: z.string().min(1).max(20_000),
      })
      .strict(),
    output: z.object({ threadId: z.string().nullable() }),
  },
  send: {
    input: z
      .object({
        threadId: z.string().min(1),
        text: z.string().min(1).max(20_000),
      })
      .strict(),
    output: z.object({ ok: z.boolean() }),
  },
  /** Where the user left each app's window. One layout for every session. */
  layout_get: {
    input: z.object({ variant: layoutVariantSchema }).strict(),
    output: z.object({ layout: savedLayoutSchema }),
  },
  layout_set: {
    input: z.object({ variant: layoutVariantSchema, layout: savedLayoutSchema }).strict(),
    output: z.object({ ok: z.boolean() }),
  },
  read_file: {
    input: z
      .object({
        path: z.string().min(1).max(4_096),
        /** Resolves a relative path against this thread's workspace. */
        threadId: z.string().min(1).nullable(),
      })
      .strict(),
    output: z.object({
      path: z.string(),
      content: z.string().nullable(),
      truncated: z.boolean(),
      /** A cause the frontend has wording for. */
      errorCode: z.enum(["not-text"]).nullable(),
      /** A raw system message, shown as-is when there is no code for it. */
      error: z.string().nullable(),
    }),
  },
  read_image: {
    input: z
      .object({
        path: z.string().min(1).max(4_096),
        /** Resolves a relative path against this thread's workspace. */
        threadId: z.string().min(1).nullable(),
      })
      .strict(),
    output: z.object({
      path: z.string(),
      dataUrl: z.string().nullable(),
      mimeType: z.string().nullable(),
      sizeBytes: z.number().nullable(),
      errorCode: z.enum(["not-image", "too-large"]).nullable(),
      error: z.string().nullable(),
    }),
  },
});

function describe(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

export default async function plugin(bb: BbPluginApi) {
  // Declared so BB renders the picker on the plugin's page. The frontend reads
  // the effective value itself; nothing on this side needs it.
  //
  // This one control names itself in both languages. BB takes a setting's
  // label once — a second `define` fails with "already defined" — so it cannot
  // follow the value it sets, and a picker only a Korean reader can find is no
  // way out of an English desktop.
  bb.settings.define({
    language: {
      type: "select",
      ...settingDescriptor(undefined),
      options: [...LANGUAGE_OPTIONS],
      default: LANGUAGE_DEFAULT,
    },
  });

  function summarize(thread: unknown): ThreadSummary | null {
    if (!isObject(thread)) return null;
    const id = str(thread.id);
    if (id === null) return null;
    return {
      id,
      // An unnamed thread still carries the start of its first prompt.
      title: str(thread.title) || str(thread.titleFallback) || null,
      status: str(thread.status) ?? "unknown",
      projectId: str(thread.projectId),
      updatedAt: num(thread.updatedAt) ?? num(thread.createdAt),
    };
  }

  /** `list` calls answer with a bare array or wrap it under a named key. */
  function rowsOf(listed: unknown, key: string): unknown[] {
    if (Array.isArray(listed)) return listed;
    return isObject(listed) && Array.isArray(listed[key]) ? listed[key] : [];
  }

  const workspaceRoots = new Map<string, string | null>();
  async function workspaceRoot(threadId: string): Promise<string | null> {
    const known = workspaceRoots.get(threadId);
    if (known !== undefined) return known;
    const thread = (await bb.sdk.threads.get({ threadId })) as unknown;
    const environmentId = isObject(thread) ? str(thread.environmentId) : null;
    const environment =
      environmentId === null
        ? null
        : ((await bb.sdk.environments.get({ environmentId })) as unknown);
    const root = isObject(environment) ? str(environment.path) : null;
    workspaceRoots.set(threadId, root);
    return root;
  }

  async function resolveWorkspacePath(requested: string, threadId: string | null): Promise<string> {
    if (requested.startsWith("/") || threadId === null) return requested;
    const root = await workspaceRoot(threadId);
    return root === null
      ? requested
      : `${root.replace(/\/$/, "")}/${requested.replace(/^\.\//, "")}`;
  }

  bb.rpc.register(rpcContract, {
    feed: async ({ threadId, afterSeq, locale }) => {
      const feedStrings = strings(locale).feed;
      const events: DeskEvent[] = [];
      let cursor = afterSeq;
      let hasMore = false;
      for (let page = 0; page < MAX_PAGES_PER_CALL; page += 1) {
        const rows = (await bb.sdk.threads.events.list({
          threadId,
          afterSeq: String(cursor),
          limit: String(PAGE_LIMIT),
          types: FEED_TYPES,
        })) as unknown as RawEvent[];
        for (const row of rows) {
          const event = toDeskEvent(row, feedStrings);
          if (event !== null) events.push(event);
        }
        if (rows.length > 0) cursor = rows[rows.length - 1].seq;
        hasMore = rows.length >= PAGE_LIMIT;
        if (!hasMore) break;
      }
      let thread: ThreadSummary | null = null;
      try {
        thread = summarize(await bb.sdk.threads.get({ threadId }));
      } catch (cause) {
        bb.log.debug(`could not read thread ${threadId}: ${describe(cause)}`);
      }
      return {
        threadId,
        events: coalesceDeltas(events),
        lastSeq: cursor,
        hasMore,
        thread,
      };
    },

    projects: async () => {
      const listed = (await bb.sdk.projects.list({})) as unknown;
      const projects: ProjectSummary[] = [];
      for (const row of rowsOf(listed, "projects")) {
        const id = isObject(row) ? str(row.id) : null;
        if (id !== null && isObject(row)) projects.push({ id, name: str(row.name) || id });
      }
      return { projects };
    },

    threads: async ({ projectId }) => {
      const listed = (await bb.sdk.threads.list({
        ...(typeof projectId === "string" ? { projectId } : {}),
        limit: 60,
      })) as unknown;
      return {
        threads: rowsOf(listed, "threads")
          .map(summarize)
          .filter((thread): thread is ThreadSummary => thread !== null),
      };
    },

    spawn: async ({ projectId, prompt }) => {
      const thread = (await bb.sdk.threads.spawn({
        projectId,
        environment: { type: "project-default" },
        prompt,
      })) as unknown;
      return { threadId: isObject(thread) ? str(thread.id) : null };
    },

    send: async ({ threadId, text }) => {
      await bb.sdk.threads.send({
        threadId,
        mode: "auto",
        input: [{ type: "text", text, mentions: [] }],
      });
      return { ok: true };
    },

    layout_get: async ({ variant }) => {
      // Stored state is untrusted: an older build may have written another shape.
      const stored = savedLayoutSchema.safeParse(await bb.storage.kv.get(`layout:${variant}`));
      return { layout: stored.success ? stored.data : {} };
    },

    layout_set: async ({ variant, layout }) => {
      await bb.storage.kv.set(`layout:${variant}`, layout);
      return { ok: true };
    },

    // The editor window shows what the agent read; the content is
    // size-bounded. A plain `ls` names files relative to the workspace.
    read_file: async ({ path: requested, threadId }) => {
      let path = requested;
      try {
        path = await resolveWorkspacePath(requested, threadId);
        const file = await bb.sdk.files.read({ path });
        if (file.contentEncoding !== "utf8") {
          return { path, content: null, truncated: false, errorCode: "not-text" as const, error: null };
        }
        const truncated = file.content.length > MAX_FILE_BYTES;
        return {
          path,
          content: truncated ? file.content.slice(0, MAX_FILE_BYTES) : file.content,
          truncated,
          errorCode: null,
          error: null,
        };
      } catch (cause) {
        return { path, content: null, truncated: false, errorCode: null, error: describe(cause) };
      }
    },

    read_image: async ({ path: requested, threadId }) => {
      let path = requested;
      try {
        path = await resolveWorkspacePath(requested, threadId);
        const file = await bb.sdk.files.read({ path });
        const mimeType = file.mimeType ?? null;
        if (mimeType === null || !mimeType.startsWith("image/")) {
          return { path, dataUrl: null, mimeType, sizeBytes: file.sizeBytes, errorCode: "not-image" as const, error: null };
        }
        if (file.sizeBytes > MAX_IMAGE_BYTES) {
          return { path, dataUrl: null, mimeType, sizeBytes: file.sizeBytes, errorCode: "too-large" as const, error: null };
        }
        const base64 =
          file.contentEncoding === "base64"
            ? file.content
            : Buffer.from(file.content, "utf8").toString("base64");
        return {
          path,
          dataUrl: `data:${mimeType};base64,${base64}`,
          mimeType,
          sizeBytes: file.sizeBytes,
          errorCode: null,
          error: null,
        };
      } catch (cause) {
        return { path, dataUrl: null, mimeType: null, sizeBytes: null, errorCode: null, error: describe(cause) };
      }
    },
  });

  bb.onDispose(() => {
    bb.log.info("disposed");
  });
}
