/** Protocol version negotiated between server and extension. */
export const PROTOCOL_VERSION = 1 as const;

/** Default localhost-only WebSocket port. */
export const DEFAULT_BRIDGE_PORT = 9382 as const;

/** Host binding — never 0.0.0.0. */
export const DEFAULT_BRIDGE_HOST = "127.0.0.1" as const;

export type MessageType = "request" | "response" | "event" | "error";

export type BridgeMethod =
  | "bridge.hello"
  | "browser.tabs.list"
  | "browser.tab.activate"
  | "webmcp.tools.list"
  | "webmcp.tools.call"
  | "webmcp.context.get";

export type BridgeEventName =
  | "bridge.ready"
  | "webmcp.tools.changed"
  | "browser.tabs.changed"
  | "browser.connection.state";

export interface BridgeRequest<P = unknown> {
  id: string;
  type: "request";
  method: BridgeMethod;
  params?: P;
}

export interface BridgeResponse<R = unknown> {
  id: string;
  type: "response";
  result: R;
}

export interface BridgeError {
  id: string;
  type: "error";
  error: {
    code: BridgeErrorCode;
    message: string;
    data?: unknown;
  };
}

export interface BridgeEvent<P = unknown> {
  type: "event";
  event: BridgeEventName;
  payload: P;
}

export type BridgeMessage =
  | BridgeRequest
  | BridgeResponse
  | BridgeError
  | BridgeEvent;

export type BridgeErrorCode =
  | "UNAUTHORIZED"
  | "NOT_CONNECTED"
  | "TAB_NOT_FOUND"
  | "FRAME_NOT_FOUND"
  | "TOOL_NOT_FOUND"
  | "WEBMCP_UNAVAILABLE"
  | "EXECUTION_FAILED"
  | "PERMISSION_DENIED"
  | "INVALID_PARAMS"
  | "INTERNAL_ERROR"
  | "TIMEOUT";

export interface HelloParams {
  protocolVersion: number;
  role: "extension" | "server";
  extensionVersion?: string;
  token: string;
}

export interface HelloResult {
  protocolVersion: number;
  authenticated: true;
  serverVersion: string;
}

export interface TabInfo {
  id: number;
  windowId: number;
  active: boolean;
  focused: boolean;
  /** True when this tab is the extension's pinned agent target. */
  pinned?: boolean;
  title: string;
  url: string;
  origin: string | null;
  webmcp: boolean;
  toolCount?: number;
}

export interface TabsListResult {
  tabs: TabInfo[];
  /** Resolved default target: pinned tab if set, otherwise focused active tab. */
  activeTabId: number | null;
  /** Explicit pin from the extension popup; null when following focus. */
  pinnedTabId?: number | null;
}

export interface TabActivateParams {
  tabId: number;
}

export interface ToolAnnotations {
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
  openWorldHint?: boolean;
  untrustedContentHint?: boolean;
}

export interface WebMcpToolDescriptor {
  /** Internal unique id: tabId:frameId:origin:name */
  id: string;
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  origin: string;
  frameId: number;
  tabId: number;
  annotations?: ToolAnnotations;
  title?: string;
}

export interface ToolsListParams {
  tabId?: number;
  /** When true (default), use the pinned or focused target tab if tabId omitted. */
  activeOnly?: boolean;
}

export interface ToolsListResult {
  tabId: number | null;
  tools: WebMcpToolDescriptor[];
}

export interface ToolsCallParams {
  tabId: number;
  frameId?: number;
  /** Internal tool id or WebMCP tool name. */
  toolId?: string;
  tool?: string;
  arguments?: Record<string, unknown>;
}

export interface ToolsCallResult {
  tabId: number;
  tool: string;
  origin: string;
  result: unknown;
}

export interface ContextGetParams {
  tabId?: number;
}

export interface SelectionContext {
  type?: string;
  entryId?: string;
  fieldId?: string;
  fieldPath?: string;
  contentType?: string;
  locale?: string;
  previewUrl?: string;
  label?: string;
  [key: string]: unknown;
}

export interface ContextGetResult {
  tabId: number | null;
  url: string | null;
  title: string | null;
  origin: string | null;
  webmcp: boolean;
  selection?: SelectionContext | null;
  tools?: WebMcpToolDescriptor[];
}

export interface ToolsChangedPayload {
  tabId: number;
  reason: "toolchange" | "navigation" | "tab_closed" | "refresh";
}

export interface ConnectionStatePayload {
  connected: boolean;
  authenticated: boolean;
  port: number;
}

export type MutatingPermissionMode = "ask" | "allow" | "deny";
