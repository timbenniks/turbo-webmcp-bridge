import { makeToolId, originFromUrl } from "@webmcp-bridge/protocol/ids";
import type { TabInfo, WebMcpToolDescriptor } from "@webmcp-bridge/protocol/messages";

export interface PageTool {
  name: string;
  description: string;
  title?: string;
  inputSchema: Record<string, unknown>;
  origin: string;
  annotations?: Record<string, unknown>;
}

export async function getFocusedActiveTab(): Promise<chrome.tabs.Tab | null> {
  const windows = await chrome.windows.getAll({ populate: true });
  const focused = windows.find((w) => w.focused) ?? windows[0];
  if (!focused?.tabs) return null;
  return focused.tabs.find((t) => t.active) ?? null;
}

function isHttpTab(tab: chrome.tabs.Tab | null | undefined): tab is chrome.tabs.Tab {
  const url = tab?.url ?? "";
  return Boolean(tab && (url.startsWith("http://") || url.startsWith("https://")));
}

/** Resolve the tab agents should use: pinned target if still open, else focused active. */
export async function getTargetTab(
  pinnedTabId: number | null,
): Promise<{ tab: chrome.tabs.Tab | null; pinnedTabId: number | null }> {
  if (pinnedTabId != null) {
    try {
      const pinned = await chrome.tabs.get(pinnedTabId);
      if (isHttpTab(pinned)) {
        return { tab: pinned, pinnedTabId };
      }
    } catch {
      // Tab closed or inaccessible — fall through to focus.
    }
  }
  const focused = await getFocusedActiveTab();
  return { tab: focused, pinnedTabId: null };
}

export async function listBridgeTabs(
  pinnedTabId: number | null = null,
): Promise<{
  tabs: TabInfo[];
  activeTabId: number | null;
  pinnedTabId: number | null;
}> {
  const chromeTabs = await chrome.tabs.query({});
  const focused = await getFocusedActiveTab();
  const { tab: target, pinnedTabId: resolvedPin } =
    await getTargetTab(pinnedTabId);
  const tabs: TabInfo[] = [];

  for (const tab of chromeTabs) {
    if (tab.id == null) continue;
    const url = tab.url ?? "";
    if (!url.startsWith("http://") && !url.startsWith("https://")) continue;

    let webmcp = false;
    let toolCount: number | undefined;
    try {
      const probe = await sendToTab<{ webmcp?: boolean; tools?: unknown[] }>(
        tab.id,
        0,
        "hasWebmcp",
      );
      webmcp = Boolean(probe.webmcp);
      if (webmcp) {
        const listed = await sendToTab<{ tools: PageTool[] }>(
          tab.id,
          0,
          "listTools",
        );
        toolCount = listed.tools?.length ?? 0;
      }
    } catch {
      webmcp = false;
    }

    tabs.push({
      id: tab.id,
      windowId: tab.windowId,
      active: Boolean(tab.active),
      focused: focused?.id === tab.id,
      pinned: resolvedPin === tab.id,
      title: tab.title ?? "",
      url,
      origin: originFromUrl(url),
      webmcp,
      toolCount,
    });
  }

  // WebMCP-capable tabs first, then title — easier to pick in the popup.
  tabs.sort((a, b) => {
    if (a.webmcp !== b.webmcp) return a.webmcp ? -1 : 1;
    return a.title.localeCompare(b.title);
  });

  return {
    tabs,
    activeTabId: target?.id ?? null,
    pinnedTabId: resolvedPin,
  };
}

export async function listToolsForTab(
  tabId: number,
): Promise<WebMcpToolDescriptor[]> {
  const tab = await chrome.tabs.get(tabId);
  const tabOrigin = originFromUrl(tab.url ?? "");
  // v0.1: top frame only (same-origin child frames via getTools defaults)
  const frameId = 0;
  const tools: WebMcpToolDescriptor[] = [];

  try {
    const result = await sendToTab<{ tools: PageTool[] }>(
      tabId,
      frameId,
      "listTools",
    );
    for (const t of result.tools ?? []) {
      const origin = t.origin || tabOrigin || "null";
      tools.push({
        id: makeToolId(tabId, frameId, origin, t.name),
        name: t.name,
        description: t.description,
        title: t.title,
        inputSchema: t.inputSchema ?? { type: "object", properties: {} },
        origin,
        frameId,
        tabId,
        annotations: t.annotations as WebMcpToolDescriptor["annotations"],
      });
    }
  } catch {
    // content script may be unavailable
  }

  return tools;
}

export async function callToolInTab(opts: {
  tabId: number;
  frameId?: number;
  name: string;
  arguments?: Record<string, unknown>;
}): Promise<{ result: unknown; origin: string; tool: string }> {
  const frameId = opts.frameId ?? 0;
  const result = await sendToTab<{
    result: unknown;
    origin: string;
    tool: string;
  }>(opts.tabId, frameId, "callTool", {
    name: opts.name,
    arguments: opts.arguments ?? {},
  });
  return result;
}

export async function getTabContext(tabId: number) {
  return sendToTab<{
    url: string;
    title: string;
    origin: string;
    webmcp: boolean;
    selection: unknown;
    toolCount: number;
  }>(tabId, 0, "getContext");
}

async function sendToTab<T>(
  tabId: number,
  frameId: number,
  method: string,
  params: Record<string, unknown> = {},
): Promise<T> {
  try {
    const response = await chrome.tabs.sendMessage(
      tabId,
      { type: "page-rpc", method, params },
      { frameId },
    );
    if (!response?.ok) {
      throw Object.assign(
        new Error(response?.error?.message ?? "Page RPC failed"),
        { code: response?.error?.code ?? "EXECUTION_FAILED" },
      );
    }
    return response.result as T;
  } catch (err) {
    // Content script may not be injected yet — try scripting injection once
    if (
      err instanceof Error &&
      /Receiving end does not exist|Could not establish connection/i.test(
        err.message,
      )
    ) {
      await ensureContentScripts(tabId, frameId);
      const response = await chrome.tabs.sendMessage(
        tabId,
        { type: "page-rpc", method, params },
        { frameId },
      );
      if (!response?.ok) {
        throw Object.assign(
          new Error(response?.error?.message ?? "Page RPC failed"),
          { code: response?.error?.code ?? "EXECUTION_FAILED" },
        );
      }
      return response.result as T;
    }
    throw err;
  }
}

async function ensureContentScripts(tabId: number, frameId: number) {
  // Inject MAIN world page bridge then isolated content relay
  await chrome.scripting.executeScript({
    target: { tabId, frameIds: [frameId] },
    files: ["page-bridge.js"],
    world: "MAIN",
  });
  await chrome.scripting.executeScript({
    target: { tabId, frameIds: [frameId] },
    files: ["content.js"],
    world: "ISOLATED",
  });
}
