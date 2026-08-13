interface PopupState {
  settings: {
    token: string;
    port: number;
    agentAccess: "allow" | "ask" | "deny";
    recent: Array<{ tool: string; origin: string; at: number; ok: boolean }>;
  };
  connectionState: {
    status: string;
    authenticated: boolean;
    lastError?: string;
  };
  currentTab: {
    id?: number;
    title?: string;
    url?: string;
    origin: string | null;
    webmcp: boolean;
    toolCount: number;
  } | null;
}

const statusDot = document.getElementById("status-dot")!;
const statusText = document.getElementById("status-text")!;
const tabOrigin = document.getElementById("tab-origin")!;
const tabTools = document.getElementById("tab-tools")!;
const agentAccess = document.getElementById("agent-access") as HTMLSelectElement;
const tokenInput = document.getElementById("token") as HTMLInputElement;
const portInput = document.getElementById("port") as HTMLInputElement;
const saveBtn = document.getElementById("save") as HTMLButtonElement;
const errorEl = document.getElementById("error")!;
const recentEl = document.getElementById("recent")!;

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

  const tab = state.currentTab;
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

void refresh();
setInterval(() => void refresh(), 1500);
