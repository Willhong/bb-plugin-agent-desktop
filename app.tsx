// bb-plugin-agent-desktop — frontend entry.
//
// Shows a thread as a simulated OS instead of a chat log: the conversation is a
// messenger window, `ls`/`grep` open the explorer, other commands the terminal,
// file reads and edits the editor, web access the browser. The desktop itself
// lives in components/desktop; this file only places it on BB's surfaces.
import {
  definePluginApp,
  useBbNavigate,
  type PluginNavPanelProps,
  type PluginThreadHeaderActionProps,
  type PluginThreadPanelProps,
} from "@get-bb/plugin-sdk/app";
import { Desktop } from "@/components/desktop/desktop";
import { Icon } from "@/components/ui/icon";
import { browserLanguage, useStrings } from "@/hooks/useStrings";
import { resolveLocale, strings } from "@/lib/desktop/i18n";
import "./app.css";

// Slot and command titles are registered once, before the plugin's settings
// have loaded, so they follow the browser alone. Everything the desktop itself
// renders reads the `language` setting and can differ from these.
const registered = strings(resolveLocale(undefined, browserLanguage()));

const PANEL_PATH = "desktop";
const PANEL_ACTION_ID = "desktop";
const NEW_CHAT_PATH = "new";

/** The whole route: `/plugins/agent-desktop/desktop/<threadId>`. */
function DesktopPage({ subPath }: PluginNavPanelProps) {
  const first = subPath.split("/")[0] ?? "";
  // `/desktop` is the login screen and `/desktop/new` the same with the
  // new-chat prompt focused; anything else names the thread to open.
  const threadId = first === "" || first === NEW_CHAT_PATH ? null : first;
  return <Desktop threadId={threadId} variant="page" newChat={first === NEW_CHAT_PATH} />;
}

/** The same desktop beside the chat, in the thread's side panel. */
function DesktopPanel({ threadId }: PluginThreadPanelProps) {
  return <Desktop threadId={threadId} variant="panel" />;
}

function OpenDesktopButton({ threadId }: PluginThreadHeaderActionProps) {
  const navigate = useBbNavigate();
  const s = useStrings();
  return (
    <button
      type="button"
      aria-label={s.shell.openDesktopLong}
      title={s.shell.openDesktop}
      onClick={() => navigate.toPluginPanel(PANEL_PATH, { subPath: threadId })}
      className="flex size-7 items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring"
    >
      <Icon name="Laptop" className="size-4" aria-hidden />
    </button>
  );
}

export default definePluginApp((app) => {
  app.slots.navPanel({
    id: "desktop",
    title: "Agent Desktop",
    icon: "Laptop",
    path: PANEL_PATH,
    component: DesktopPage,
  });
  app.slots.threadPanelAction({
    id: PANEL_ACTION_ID,
    title: "Agent Desktop",
    icon: "Laptop",
    component: DesktopPanel,
    // The desktop owns its own layout and scrolling.
    layout: "flush",
  });
  app.slots.experimental_threadHeaderAction({
    id: "open-desktop",
    title: "Agent Desktop",
    component: OpenDesktopButton,
  });
  app.commands.register({
    id: "open-desktop-panel",
    title: registered.shell.openPanelCommand,
    isAvailable: ({ threadId }) => threadId !== null,
    run: ({ openPanel }) => {
      openPanel({ actionId: PANEL_ACTION_ID, title: "Agent Desktop" });
    },
  });
});
