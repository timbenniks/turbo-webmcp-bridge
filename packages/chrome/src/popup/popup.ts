interface PopupTab {
  id: number;
  title: string;
  url: string;
  origin: string | null;
  webmcp: boolean;
  toolCount?: number;
  focused?: boolean;
  pinned?: boolean;
}

interface PopupState {
  settings: {
    token: string;
    port: number;
    agentAccess: "allow" | "ask" | "deny";
    pinnedTabId: number | null;
    recent: Array<{ tool: string; origin: string; at: number; ok: boolean }>;
  };
  connectionState: {
    status: string;
    authenticated: boolean;
    lastError?: string;
  };
  tabs: PopupTab[];
  pinnedTabId: number | null;
  currentTab: {
    id?: number;
    title?: string;
    url?: string;
    origin: string | null;
    webmcp: boolean;
    toolCount: number;
    pinned?: boolean;
  } | null;
}

const statusDot = document.getElementById("status-dot")!;
const statusText = document.getElementById("status-text")!;
const targetTab = document.getElementById("target-tab") as HTMLSelectElement;
const tabMode = document.getElementById("tab-mode")!;
const tabOrigin = document.getElementById("tab-origin")!;
const tabTools = document.getElementById("tab-tools")!;
const agentAccess = document.getElementById("agent-access") as HTMLSelectElement;
const tokenInput = document.getElementById("token") as HTMLInputElement;
const portInput = document.getElementById("port") as HTMLInputElement;
const saveBtn = document.getElementById("save") as HTMLButtonElement;
const errorEl = document.getElementById("error")!;
const recentEl = document.getElementById("recent")!;

let suppressTargetChange = false;

function truncate(text: string, max = 42): string {
  if (text.length <= max) return text;
  return `${text.slice(0, max - 1)}…`;
}

function tabLabel(tab: PopupTab): string {
  const title = truncate(tab.title || tab.origin || tab.url || `Tab ${tab.id}`);
  const mark = tab.webmcp ? "● " : "○ ";
  return `${mark}${title}`;
}

function renderTargetOptions(state: PopupState) {
  const selected =
    state.pinnedTabId != null ? String(state.pinnedTabId) : "";
  suppressTargetChange = true;
  targetTab.innerHTML = "";

  const follow = document.createElement("option");
  follow.value = "";
  follow.textContent = "Follow focused tab";
  targetTab.appendChild(follow);

  for (const tab of state.tabs) {
    const opt = document.createElement("option");
    opt.value = String(tab.id);
    opt.textContent = tabLabel(tab);
    opt.title = tab.url;
    targetTab.appendChild(opt);
  }

  // Keep a stale pin visible until storage clears it.
  if (
    selected &&
    !state.tabs.some((t) => String(t.id) === selected)
  ) {
    const stale = document.createElement("option");
    stale.value = selected;
    stale.textContent = `○ Tab ${selected} (closed)`;
    targetTab.appendChild(stale);
  }

  targetTab.value = selected;
  suppressTargetChange = false;
}

function render(state: PopupState) {
  const cs = state.connectionState;
  statusDot.className =
    "dot " +
    (cs.status === "connected"
      ? "on"
      : cs.status === "connecting"
        ? "wait"
        : "off");

  if (cs.status === "connected") {
    statusText.textContent = "Connected to local MCP bridge";
  } else if (cs.status === "connecting") {
    statusText.textContent = "Connecting…";
  } else if (cs.lastError) {
    statusText.textContent = cs.lastError;
  } else {
    statusText.textContent = "Not connected — paste pairing token";
  }

  renderTargetOptions(state);

  const tab = state.currentTab;
  const pinned = state.pinnedTabId != null;
  tabMode.textContent = pinned
    ? "Pinned — agents ignore Chrome focus"
    : "Following focused tab";
  tabOrigin.textContent = tab?.origin ?? tab?.url ?? "—";
  tabTools.textContent = tab?.webmcp
    ? `${tab.toolCount} WebMCP tool${tab.toolCount === 1 ? "" : "s"}`
    : "No WebMCP tools on this tab";

  agentAccess.value = state.settings.agentAccess;
  if (!tokenInput.value) tokenInput.value = state.settings.token;
  portInput.value = String(state.settings.port);

  recentEl.innerHTML = "";
  for (const item of state.settings.recent) {
    const li = document.createElement("li");
    li.className = item.ok ? "ok" : "bad";
    li.textContent = item.tool;
    li.title = item.origin;
    recentEl.appendChild(li);
  }
}

async function refresh() {
  const state = (await chrome.runtime.sendMessage({
    type: "get-popup-state",
  })) as PopupState;
  render(state);
}

targetTab.addEventListener("change", () => {
  if (suppressTargetChange) return;
  void (async () => {
    const value = targetTab.value;
    const pinnedTabId = value ? Number(value) : null;
    await chrome.runtime.sendMessage({
      type: "save-settings",
      settings: { pinnedTabId },
    });
    await refresh();
  })();
});

saveBtn.addEventListener("click", () => {
  void (async () => {
    errorEl.hidden = true;
    try {
      await chrome.runtime.sendMessage({
        type: "save-settings",
        settings: {
          token: tokenInput.value.trim(),
          port: Number(portInput.value) || 9382,
          agentAccess: agentAccess.value,
        },
      });
      await refresh();
    } catch (err) {
      errorEl.hidden = false;
      errorEl.textContent =
        err instanceof Error ? err.message : "Failed to save settings";
    }
  })();
});

agentAccess.addEventListener("change", () => {
  void chrome.runtime.sendMessage({
    type: "save-settings",
    settings: { agentAccess: agentAccess.value },
  });
});

void chrome.runtime.sendMessage({ type: "nudge-connection" }).catch(() => {});
void refresh();
setInterval(() => void refresh(), 1500);
