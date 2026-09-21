// Every string the desktop shows, in one place per language.
//
// Nothing here touches React or the BB SDK: the frontend picks a locale once
// (hooks/useStrings.ts) and the backend takes one as an argument, so the same
// table serves both. `EN` is the source of truth — `Strings` is derived from
// it, so a key added there fails to compile until `KO` has it too.

export const LOCALES = ["en", "ko"] as const;
export type Locale = (typeof LOCALES)[number];

/**
 * Values the `language` plugin setting can hold. Stored verbatim, so each
 * option is written the way it should read in the settings picker.
 */
export const LANGUAGE_OPTIONS = ["auto", "English", "한국어"] as const;
export const LANGUAGE_DEFAULT = "auto";

/**
 * `auto` follows the browser; anything else is the user's explicit choice.
 * Unknown values (an older build, a hand-edited setting) fall back to the
 * browser too, so the desktop never renders with an empty table.
 */
export function resolveLocale(
  setting: string | undefined,
  browserLanguage: string | undefined,
): Locale {
  if (setting === "English") return "en";
  if (setting === "한국어") return "ko";
  return (browserLanguage ?? "").toLowerCase().startsWith("ko") ? "ko" : "en";
}

/** Locale tag for `toLocaleString` and friends. */
export const INTL_TAG: Readonly<Record<Locale, string>> = { en: "en-US", ko: "ko-KR" };

const EN = {
  /** The picker on the plugin's own settings page. */
  setting: {
    label: "Language",
    description: "Language of the desktop's own labels. `auto` follows the browser.",
  },
  app: {
    messenger: "Messenger",
    explorer: "Explorer",
    terminal: "Terminal",
    editor: "Editor",
    imageViewer: "Image Viewer",
    browser: "Browser",
    tasks: "Task manager",
    tools: "Toolbox",
  },
  status: {
    running: "Running",
    idle: "Idle",
    working: "Working",
    waiting: "Waiting",
    completed: "Completed",
    failed: "Failed",
    interrupted: "Interrupted",
    pending: "Pending",
    inProgress: "In progress",
    loading: "Loading",
    loadingEllipsis: "Loading…",
  },
  shell: {
    openDesktop: "View as desktop",
    openDesktopLong: "View this thread as a desktop",
    openPanelCommand: "Agent Desktop: open this thread as a desktop panel",
    desktopIcons: "Desktop",
    iconHint: (title: string) => `${title} — double-click to open`,
    dockLabel: (title: string, count: number) => (count > 0 ? `${title}, ${count}` : title),
    autoOpen: (on: boolean) => `Open windows as the agent works: ${on ? "on" : "off"}`,
    tileWindows: "Tile windows",
    newChat: "New chat",
    switchSession: "Open another session",
    openFullScreen: "Open full screen",
    backToChat: "Back to chat",
    loadingSession: "Loading the session…",
    sessionFailed: (cause: string) => `Could not load the session: ${cause}`,
    layoutSaveFailed: (cause: string) => `Could not save the window position: ${cause}`,
    sendFailed: "Could not send the message.",
    untitledThread: "Untitled thread",
  },
  replay: {
    previousStep: "Previous step",
    nextStep: "Next step",
    pause: "Pause",
    playFromStart: "Play from the start",
    play: "Play",
    timeline: "Session timeline",
    speed: (speed: number) => `Playback speed ${speed}×`,
  },
  window: {
    close: (title: string) => `Close ${title}`,
    minimize: (title: string) => `Minimize ${title}`,
    maximize: (title: string) => `Maximize ${title}`,
    restore: (title: string) => `Restore ${title}`,
  },
  login: {
    chooseSession: "Choose a session",
    heading: "Which session do you want to log in to?",
    subheading: "Pick a project, then open an existing session or start a new chat.",
    projects: "Projects",
    allProjects: "All projects",
    recentSessions: "Recent sessions",
    noSessions: "This project has no sessions yet. Start a new chat above.",
    newChatMessage: "New chat message",
    newChatPlaceholder: "Start a new chat — what can I help with?",
    newChatProject: "Project for the new chat",
    starting: "Starting…",
    spawnFailed: (cause: string) => `Could not start a new chat: ${cause}`,
    spawnNoId: "BB did not return an id for the new thread.",
    justNow: "just now",
    minutesAgo: (n: number) => `${n}m ago`,
    hoursAgo: (n: number) => `${n}h ago`,
    daysAgo: (n: number) => `${n}d ago`,
  },
  messenger: {
    empty: "No conversation yet.",
    queued: "Sent · waiting for the agent to take it",
    sending: "Sending…",
    agentWorking: "The agent is working",
    inputLabel: "Message",
    placeholder: "Send a message (Enter to send · Shift+Enter for a newline)",
    placeholderNoThread: "Choose a thread first",
    send: "Send",
    thinking: "Thinking…",
    thoughts: (n: number) => `${n} thoughts`,
    thought: "Thought",
    subAgent: "Sub-agent · ",
  },
  explorer: {
    empty: "Shows here when the agent browses files.",
    previousListing: "Previous listing",
    nextListing: "Next listing",
    iconView: "Icon view",
    listView: "List view",
    recentListings: "Recent listings",
    recent: "Recent",
    searching: "Searching…",
    openInEditor: "Double-click to open in the editor",
    noSearchResults: "The results were not recorded.",
    noEntries: "No entries.",
    matchSummary: (files: number, matches: number) => `${files} files · ${matches} matches`,
    entrySummary: (n: number) => `${n} entries`,
    failedSuffix: " · failed",
  },
  terminal: {
    exitCode: (code: number | "?") => `[exit code ${code}]`,
  },
  editor: {
    empty: "Opens here when the agent reads or edits a file.",
    openFiles: "Open files",
    modified: "Modified",
    addKind: "New file",
    deleteKind: "Deleted",
    editKind: "Modified",
    noDiff: "The change was not recorded.",
    opening: "Opening…",
    openFailed: (cause: string) => `Could not open the file: ${cause}`,
    notText: "Not a text file.",
    truncated: "The file is large; only the beginning is shown.",
  },
  imageViewer: {
    empty: "Shows here when the agent views or generates an image.",
    previousImage: "Previous image",
    nextImage: "Next image",
    zoomIn: "Zoom in",
    zoomOut: "Zoom out",
    resetZoom: "Reset zoom",
    opening: "Opening the image…",
    previewUnavailable: "Image preview unavailable.",
    notImage: "This file is not an image.",
    tooLarge: "This image is too large to preview.",
    openFailed: (cause: string) => `Could not open the image: ${cause}`,
    noPath: "The image path was not recorded.",
    viewed: "Viewed image",
    generated: "Generated image",
    prompt: "Prompt",
    imageAlt: (kind: string, path: string) => `${kind}: ${path}`,
    zoom: (percent: number) => `${percent}%`,
  },
  browser: {
    empty: "Shows here when the agent searches the web or opens a page.",
    back: "Back",
    forward: "Forward",
    searchResults: "Search results",
    loadingPage: "Loading the page…",
    pageFailed: "Could not load the page.",
    nothingToShow: "Nothing to show.",
  },
  tasks: {
    empty: "Shows here when the agent plans or runs sub-agents.",
    plan: "Plan",
    processes: "Processes",
    untitled: "Task",
  },
  tools: {
    empty: "Shows here when the agent calls any other tool.",
    calls: "Tool calls",
    input: "Input",
    running: "Running…",
    error: "Error",
    result: "Result",
    untitled: "Tool",
  },
  feed: {
    elided: (n: number) => `… (${n} more characters)`,
    image: "[image]",
    file: (path: string) => `[file] ${path}`,
  },
};

/** The shape every locale must fill, taken from `EN`. */
export type Strings = typeof EN;

const KO: Strings = {
  setting: {
    label: "언어",
    description: "데스크톱 자체 문구의 언어. `auto` 는 브라우저를 따릅니다.",
  },
  app: {
    messenger: "메신저",
    explorer: "탐색기",
    terminal: "터미널",
    editor: "편집기",
    imageViewer: "이미지 뷰어",
    browser: "브라우저",
    tasks: "작업 관리자",
    tools: "도구 상자",
  },
  status: {
    running: "실행 중",
    idle: "대기",
    working: "작업 중",
    waiting: "대기 중",
    completed: "완료",
    failed: "실패",
    interrupted: "중단됨",
    pending: "대기",
    inProgress: "진행 중",
    loading: "불러오는 중",
    loadingEllipsis: "불러오는 중…",
  },
  shell: {
    openDesktop: "데스크톱으로 보기",
    openDesktopLong: "이 스레드를 데스크톱으로 보기",
    openPanelCommand: "Agent Desktop: 이 스레드를 데스크톱 패널로 열기",
    desktopIcons: "바탕 화면",
    iconHint: (title: string) => `${title} — 두 번 눌러 열기`,
    dockLabel: (title: string, count: number) => (count > 0 ? `${title}, ${count}건` : title),
    autoOpen: (on: boolean) => `에이전트 동작에 따라 창 자동으로 열기: ${on ? "켜짐" : "꺼짐"}`,
    tileWindows: "창 정렬",
    newChat: "새 채팅",
    switchSession: "다른 세션 열기",
    openFullScreen: "전체 화면으로 열기",
    backToChat: "채팅 화면으로 돌아가기",
    loadingSession: "세션을 불러오는 중…",
    sessionFailed: (cause: string) => `세션을 불러오지 못했습니다: ${cause}`,
    layoutSaveFailed: (cause: string) => `창 위치를 저장하지 못했습니다: ${cause}`,
    sendFailed: "메시지를 보내지 못했습니다.",
    untitledThread: "제목 없는 스레드",
  },
  replay: {
    previousStep: "이전 단계",
    nextStep: "다음 단계",
    pause: "일시정지",
    playFromStart: "처음부터 재생",
    play: "재생",
    timeline: "세션 타임라인",
    speed: (speed: number) => `재생 속도 ${speed}배`,
  },
  window: {
    close: (title: string) => `${title} 닫기`,
    minimize: (title: string) => `${title} 최소화`,
    maximize: (title: string) => `${title} 최대화`,
    restore: (title: string) => `${title} 원래 크기로`,
  },
  login: {
    chooseSession: "세션 선택",
    heading: "어느 세션으로 로그인할까요?",
    subheading: "프로젝트를 고른 뒤 기존 세션을 열거나 새 채팅을 시작하세요.",
    projects: "프로젝트",
    allProjects: "모든 프로젝트",
    recentSessions: "최근 세션",
    noSessions: "이 프로젝트에는 아직 세션이 없습니다. 위에서 새 채팅을 시작해 보세요.",
    newChatMessage: "새 채팅 메시지",
    newChatPlaceholder: "새 채팅 시작하기 — 무엇을 도와드릴까요?",
    newChatProject: "새 채팅을 만들 프로젝트",
    starting: "시작하는 중…",
    spawnFailed: (cause: string) => `새 채팅을 시작하지 못했습니다: ${cause}`,
    spawnNoId: "BB가 새 스레드의 id를 돌려주지 않았습니다.",
    justNow: "방금",
    minutesAgo: (n: number) => `${n}분 전`,
    hoursAgo: (n: number) => `${n}시간 전`,
    daysAgo: (n: number) => `${n}일 전`,
  },
  messenger: {
    empty: "아직 대화가 없습니다.",
    queued: "전송됨 · 에이전트가 받을 차례를 기다리는 중",
    sending: "보내는 중…",
    agentWorking: "에이전트가 작업 중입니다",
    inputLabel: "메시지 입력",
    placeholder: "메시지 보내기 (Enter 전송 · Shift+Enter 줄바꿈)",
    placeholderNoThread: "스레드를 먼저 선택하세요",
    send: "보내기",
    thinking: "생각하는 중…",
    thoughts: (n: number) => `생각 ${n}개`,
    thought: "생각",
    subAgent: "하위 에이전트 · ",
  },
  explorer: {
    empty: "에이전트가 파일을 탐색하면 여기에 표시됩니다.",
    previousListing: "이전 탐색",
    nextListing: "다음 탐색",
    iconView: "아이콘 보기",
    listView: "목록 보기",
    recentListings: "최근 탐색",
    recent: "최근",
    searching: "검색 중…",
    openInEditor: "두 번 눌러 편집기에서 열기",
    noSearchResults: "결과 내용은 기록되지 않았습니다.",
    noEntries: "항목이 없습니다.",
    matchSummary: (files: number, matches: number) => `${files}개 파일 · ${matches}건 일치`,
    entrySummary: (n: number) => `${n}개 항목`,
    failedSuffix: " · 실패",
  },
  terminal: {
    exitCode: (code: number | "?") => `[종료 코드 ${code}]`,
  },
  editor: {
    empty: "에이전트가 파일을 읽거나 수정하면 여기에 열립니다.",
    openFiles: "열린 파일",
    modified: "수정됨",
    addKind: "새 파일",
    deleteKind: "삭제",
    editKind: "수정",
    noDiff: "변경 내용이 기록되지 않았습니다.",
    opening: "여는 중…",
    openFailed: (cause: string) => `파일을 열 수 없습니다: ${cause}`,
    notText: "텍스트 파일이 아닙니다.",
    truncated: "파일이 커서 앞부분만 표시합니다.",
  },
  imageViewer: {
    empty: "에이전트가 이미지를 확인하거나 생성하면 여기에 표시됩니다.",
    previousImage: "이전 이미지",
    nextImage: "다음 이미지",
    zoomIn: "확대",
    zoomOut: "축소",
    resetZoom: "확대/축소 초기화",
    opening: "이미지를 여는 중…",
    previewUnavailable: "이미지 미리보기를 사용할 수 없습니다.",
    notImage: "이미지 파일이 아닙니다.",
    tooLarge: "이미지가 너무 커서 미리 볼 수 없습니다.",
    openFailed: (cause: string) => `이미지를 열지 못했습니다: ${cause}`,
    noPath: "이미지 경로가 기록되지 않았습니다.",
    viewed: "확인한 이미지",
    generated: "생성한 이미지",
    prompt: "프롬프트",
    imageAlt: (kind: string, path: string) => `${kind}: ${path}`,
    zoom: (percent: number) => `${percent}%`,
  },
  browser: {
    empty: "에이전트가 웹을 검색하거나 페이지를 열면 여기에 표시됩니다.",
    back: "뒤로",
    forward: "앞으로",
    searchResults: "검색 결과",
    loadingPage: "페이지를 불러오는 중…",
    pageFailed: "페이지를 불러오지 못했습니다.",
    nothingToShow: "표시할 내용이 없습니다.",
  },
  tasks: {
    empty: "에이전트가 계획을 세우거나 하위 에이전트를 실행하면 여기에 표시됩니다.",
    plan: "계획",
    processes: "프로세스",
    untitled: "작업",
  },
  tools: {
    empty: "에이전트가 그 밖의 도구를 호출하면 여기에 표시됩니다.",
    calls: "도구 호출",
    input: "입력",
    running: "실행 중…",
    error: "오류",
    result: "결과",
    untitled: "도구",
  },
  feed: {
    elided: (n: number) => `… (${n}자 생략)`,
    image: "[이미지]",
    file: (path: string) => `[파일] ${path}`,
  },
};

const TABLES: Readonly<Record<Locale, Strings>> = { en: EN, ko: KO };

/**
 * The settings picker labels itself in the language it is currently set to.
 * `auto` is the exception: it names itself in both, because a reader of either
 * language has to be able to find the control that changes the language.
 */
export function settingDescriptor(setting: string | undefined): {
  label: string;
  description: string;
} {
  if (setting === "English") return EN.setting;
  if (setting === "한국어") return KO.setting;
  return {
    label: `${EN.setting.label} / ${KO.setting.label}`,
    description: `${EN.setting.description} / ${KO.setting.description}`,
  };
}

export function strings(locale: Locale): Strings {
  return TABLES[locale];
}
