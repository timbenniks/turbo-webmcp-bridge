import { DEFAULT_BRIDGE_PORT } from "@webmcp-bridge/protocol/messages";
import { parseToolId } from "@webmcp-bridge/protocol/ids";
import type {
  BridgeRequest,
  ContextGetResult,
  TabsListResult,
  ToolsCallParams,
  ToolsCallResult,
  ToolsListResult,
} from "@webmcp-bridge/protocol/messages";
import { BridgeSocket, type ConnectionState } from "./connection.js";
import { KEEPALIVE_PORT } from "./keepalive.js";
import {
  callToolInTab,
  getTabContext,
  getTargetTab,
  listBridgeTabs,
  listToolsForTab,
} from "./webmcp.js";

const OFFSCREEN_PATH = "offscreen/offscreen.html";
const keepalivePorts = new Set<chrome.runtime.Port>();

interface StoredSettings {
  token: string;
  port: number;
  agentAccess: "allow" | "ask" | "deny";
  /** When set, agents use this tab instead of whatever Chrome has focused. */
  pinnedTabId: number | null;
  recent: Array<{
    tool: string;
    origin: string;
    at: number;
    ok: boolean;
  }>;
}

const DEFAULT_SETTINGS: StoredSettings = {
  token: "",
  port: DEFAULT_BRIDGE_PORT,
  agentAccess: "allow",
  pinnedTabId: null,
  recent: [],
};

let settings: StoredSettings = { ...DEFAULT_SETTINGS };
let socket: BridgeSocket | null = null;
let connectionState: ConnectionState = {
  status: "disconnected",
  authenticated: false,
  port: DEFAULT_BRIDGE_PORT,
};

async function loadSettings(): Promise<StoredSettings> {
  const stored = await chrome.storage.local.get([
    "token",
    "port",
    "agentAccess",
    "pinnedTabId",
    "recent",
  ]);
  settings = {
    token: typeof stored.token === "string" ? stored.token : "",
    port:
      typeof stored.port === "number" ? stored.port : DEFAULT_BRIDGE_PORT,
    agentAccess:
      stored.agentAccess === "ask" ||
      stored.agentAccess === "deny" ||
      stored.agentAccess === "allow"
        ? stored.agentAccess
        : "allow",
    pinnedTabId:
      typeof stored.pinnedTabId === "number" ? stored.pinnedTabId : null,
    recent: Array.isArray(stored.recent) ? stored.recent : [],
  };
  return settings;
}

function notifyTargetChanged(tabId: number) {
  socket?.sendEvent("browser.tabs.changed", {});
  socket?.sendEvent("webmcp.tools.changed", {
    tabId,
    reason: "refresh",
  });
}

async function resolveTargetTab() {
  const resolved = await getTargetTab(settings.pinnedTabId);
  if (settings.pinnedTabId != null && resolved.pinnedTabId == null) {
    // Pinned tab disappeared — clear stale pin.
    await saveSettings({ pinnedTabId: null });
  }
  return resolved;
}

async function saveSettings(partial: Partial<StoredSettings>) {
  settings = { ...settings, ...partial };
  await chrome.storage.local.set(settings);
}

function pushRecent(entry: {
  tool: string;
  origin: string;
  ok: boolean;
}) {
  const recent = [
    { ...entry, at: Date.now() },
    ...settings.recent.filter((r) => r.tool !== entry.tool),
  ].slice(0, 8);
  void saveSettings({ recent });
}

async function handleBridgeRequest(request: BridgeRequest): Promise<unknown> {
  if (settings.agentAccess === "deny") {
    throw Object.assign(new Error("Agent access denied in extension"), {
      code: "PERMISSION_DENIED",
    });
  }

  switch (request.method) {
    case "browser.tabs.list":
      return listBridgeTabs(settings.pinnedTabId) satisfies Promise<TabsListResult>;

    case "browser.tab.activate": {
      const tabId = (request.params as { tabId: number }).tabId;
      await chrome.tabs.update(tabId, { active: true });
      const tab = await chrome.tabs.get(tabId);
      if (tab.windowId != null) {
        await chrome.windows.update(tab.windowId, { focused: true });
      }
      return { ok: true };
    }

    case "webmcp.tools.list": {
      const params = (request.params ?? {}) as {
        tabId?: number;
        activeOnly?: boolean;
      };
      let tabId = params.tabId;
      if (tabId == null || params.activeOnly) {
        const { tab } = await resolveTargetTab();
        tabId = tab?.id;
      }
      if (tabId == null) {
        const empty: ToolsListResult = { tabId: null, tools: [] };
        return empty;
      }
      const tools = await listToolsForTab(tabId);
      const result: ToolsListResult = { tabId, tools };
      return result;
    }

    case "webmcp.tools.call": {
      const params = request.params as ToolsCallParams;
      return callTool(params);
    }

    case "webmcp.context.get": {
      const params = (request.params ?? {}) as { tabId?: number };
      let tabId = params.tabId;
      if (tabId == null) {
        const { tab } = await resolveTargetTab();
        tabId = tab?.id;
      }
      if (tabId == null) {
        const empty: ContextGetResult = {
          tabId: null,
          url: null,
          title: null,
          origin: null,
          webmcp: false,
        };
        return empty;
      }
      const tab = await chrome.tabs.get(tabId);
      let pageCtx: Awaited<ReturnType<typeof getTabContext>> | null = null;
      try {
        pageCtx = await getTabContext(tabId);
      } catch {
        pageCtx = null;
      }
      const tools = pageCtx?.webmcp ? await listToolsForTab(tabId) : [];
      const result: ContextGetResult = {
        tabId,
        url: pageCtx?.url ?? tab.url ?? null,
        title: pageCtx?.title ?? tab.title ?? null,
        origin: pageCtx?.origin ?? null,
        webmcp: Boolean(pageCtx?.webmcp),
        selection: (pageCtx?.selection as ContextGetResult["selection"]) ?? null,
        tools,
      };
      return result;
    }

    default:
      throw Object.assign(new Error(`Unknown method: ${request.method}`), {
        code: "INVALID_PARAMS",
      });
  }
}

async function callTool(params: ToolsCallParams): Promise<ToolsCallResult> {
  let toolName = params.tool;
  let frameId = params.frameId ?? 0;
  let expectedOrigin: string | undefined;

  if (params.toolId) {
    const parsed = parseToolId(params.toolId);
    if (!parsed) {
      throw Object.assign(new Error("Invalid toolId"), {
        code: "INVALID_PARAMS",
      });
    }
    if (parsed.tabId !== params.tabId) {
      throw Object.assign(
        new Error("toolId tabId does not match request tabId"),
        { code: "INVALID_PARAMS" },
      );
    }
    toolName = parsed.toolName;
    frameId = params.frameId ?? parsed.frameId;
    expectedOrigin = parsed.origin;
  }

  if (!toolName) {
    throw Object.assign(new Error("tool or toolId required"), {
      code: "INVALID_PARAMS",
    });
  }

  // Verify tool still lives on this tab/frame before executing
  const tools = await listToolsForTab(params.tabId);
  const match = tools.find(
    (t) =>
      t.name === toolName &&
      t.frameId === frameId &&
      (expectedOrigin ? t.origin === expectedOrigin : true),
  );
  if (!match) {
    throw Object.assign(
      new Error(
        `Tool ${toolName} is not available on tab ${params.tabId} (stale registry?)`,
      ),
      { code: "TOOL_NOT_FOUND" },
    );
  }

  if (settings.agentAccess === "ask" && match.annotations?.readOnlyHint !== true) {
    // v0.1: surface via recent list; still allow (MCP client owns confirmation).
    // Future: block until popup confirms.
  }

  try {
    const executed = await callToolInTab({
      tabId: params.tabId,
      frameId: match.frameId,
      name: match.name,
      arguments: params.arguments ?? {},
    });

    // Origin safeguard — refuse if page reports a different origin
    if (executed.origin && executed.origin !== match.origin) {
      throw Object.assign(
        new Error("Tool origin mismatch — refusing result"),
        { code: "PERMISSION_DENIED" },
      );
    }

    pushRecent({ tool: match.name, origin: match.origin, ok: true });

    return {
      tabId: params.tabId,
      tool: match.name,
      origin: match.origin,
      result: executed.result,
    };
  } catch (err) {
    pushRecent({ tool: match.name, origin: match.origin, ok: false });
    throw err;
  }
}

function ensureSocket() {
  if (socket) {
    socket.updateCredentials(settings.port, settings.token);
    return;
  }
  socket = new BridgeSocket({
    port: settings.port,
    token: settings.token,
    handler: handleBridgeRequest,
    onState: (state) => {
      connectionState = state;
      void chrome.storage.session.set({ connectionState: state });
      void updateBadge(state);
    },
  });
  if (settings.token) {
    socket.start();
  }
}

async function ensureOffscreen() {
  if (!chrome.offscreen?.createDocument) return;
  try {
    const existing = await chrome.runtime.getContexts({
      contextTypes: ["OFFSCREEN_DOCUMENT"],
      documentUrls: [chrome.runtime.getURL(OFFSCREEN_PATH)],
    });
    if (existing.length > 0) return;
    await chrome.offscreen.createDocument({
      url: OFFSCREEN_PATH,
      reasons: ["BLOBS"],
      justification:
        "Keep the service worker alive so the local MCP WebSocket stays connected",
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (/already exists|Only a single offscreen/i.test(message)) return;
    console.warn("[webmcp-bridge] offscreen keep-alive failed:", message);
  }
}

async function boot() {
  await loadSettings();
  ensureSocket();
  void ensureOffscreen();
}

async function updateBadge(state: ConnectionState) {
  const color =
    state.status === "connected"
      ? "#16a34a"
      : state.status === "connecting"
        ? "#ca8a04"
        : "#dc2626";
  await chrome.action.setBadgeBackgroundColor({ color });
  await chrome.action.setBadgeText({
    text: state.status === "connected" ? "●" : state.status === "connecting" ? "…" : "○",
  });
}

// --- lifecycle ---

chrome.runtime.onInstalled.addListener(() => {
  void boot();
});

chrome.runtime.onStartup.addListener(() => {
  void boot();
});

void boot();

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== KEEPALIVE_PORT) return;
  keepalivePorts.add(port);
  port.onMessage.addListener(() => {
    // Incoming ticks reset the service worker idle timer.
  });
  port.onDisconnect.addListener(() => {
    void chrome.runtime.lastError;
    keepalivePorts.delete(port);
  });
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === "page-event" && message.event === "toolchange") {
    const tabId = sender.tab?.id;
    if (tabId != null && socket) {
      socket.sendEvent("webmcp.tools.changed", {
        tabId,
        reason: "toolchange",
      });
    }
    sendResponse({ ok: true });
    return;
  }

  if (message?.type === "nudge-connection") {
    void (async () => {
      await loadSettings();
      if (settings.token) {
        ensureSocket();
        socket?.kick();
      }
      sendResponse({ ok: true, connectionState });
    })();
    return true;
  }

  if (message?.type === "get-popup-state") {
    void (async () => {
      await loadSettings();
      const listed = await listBridgeTabs(settings.pinnedTabId);
      if (
        settings.pinnedTabId != null &&
        listed.pinnedTabId == null
      ) {
        await saveSettings({ pinnedTabId: null });
      }
      const targetId = listed.activeTabId;
      const targetInfo = listed.tabs.find((t) => t.id === targetId) ?? null;
      let toolCount = targetInfo?.toolCount ?? 0;
      let origin = targetInfo?.origin ?? null;
      let webmcp = Boolean(targetInfo?.webmcp);
      let title = targetInfo?.title;
      let url = targetInfo?.url;
      if (targetId != null && !targetInfo) {
        try {
          const tab = await chrome.tabs.get(targetId);
          title = tab.title;
          url = tab.url;
          const tools = await listToolsForTab(targetId);
          toolCount = tools.length;
          webmcp = tools.length > 0;
          origin = tools[0]?.origin ?? null;
          if (!origin && tab.url) {
            try {
              origin = new URL(tab.url).origin;
            } catch {
              origin = null;
            }
          }
        } catch {
          // ignore
        }
      }
      sendResponse({
        settings,
        connectionState,
        tabs: listed.tabs,
        pinnedTabId: listed.pinnedTabId,
        currentTab: targetId != null
          ? {
              id: targetId,
              title,
              url,
              origin,
              webmcp,
              toolCount,
              pinned: listed.pinnedTabId === targetId,
            }
          : null,
      });
    })();
    return true;
  }

  if (message?.type === "save-settings") {
    void (async () => {
      const next = { ...(message.settings ?? {}) } as Partial<StoredSettings>;
      if ("pinnedTabId" in next) {
        const raw = next.pinnedTabId;
        next.pinnedTabId =
          typeof raw === "number" && Number.isFinite(raw) ? raw : null;
      }
      const pinChanged = "pinnedTabId" in next;
      await saveSettings(next);
      ensureSocket();
      if (settings.token) {
        socket?.start();
      } else {
        socket?.stop();
      }
      if (pinChanged) {
        notifyTargetChanged(settings.pinnedTabId ?? -1);
      }
      if (settings.token) {
        socket?.kick();
      }
      sendResponse({ ok: true, settings, connectionState });
    })();
    return true;
  }

  return false;
});

chrome.tabs.onActivated.addListener(() => {
  // Focus changes only matter when not pinned.
  if (settings.pinnedTabId != null) return;
  socket?.sendEvent("browser.tabs.changed", {});
  socket?.sendEvent("webmcp.tools.changed", {
    tabId: -1,
    reason: "refresh",
  });
});

chrome.tabs.onRemoved.addListener((tabId) => {
  if (settings.pinnedTabId === tabId) {
    void saveSettings({ pinnedTabId: null }).then(() => {
      notifyTargetChanged(-1);
    });
  }
  socket?.sendEvent("webmcp.tools.changed", {
    tabId,
    reason: "tab_closed",
  });
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo.status === "complete" || changeInfo.url) {
    socket?.sendEvent("webmcp.tools.changed", {
      tabId,
      reason: "navigation",
    });
  }
});
