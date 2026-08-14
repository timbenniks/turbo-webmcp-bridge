import { timingSafeEqual as cryptoTimingSafeEqual } from "node:crypto";
import { createServer, type Server as HttpServer } from "node:http";
import { WebSocketServer, WebSocket } from "ws";
import {
  PROTOCOL_VERSION,
  parseBridgeMessage,
  type BridgeError,
  type BridgeEvent,
  type BridgeEventName,
  type BridgeMethod,
  type BridgeRequest,
  type BridgeResponse,
  type ConnectionStatePayload,
  type ContextGetParams,
  type ContextGetResult,
  type HelloParams,
  type HelloResult,
  type TabActivateParams,
  type TabsListResult,
  type ToolsCallParams,
  type ToolsCallResult,
  type ToolsChangedPayload,
  type ToolsListParams,
  type ToolsListResult,
} from "@webmcp-bridge/protocol";
import type { BridgeConfig } from "./config.js";
import { tokenFingerprint } from "./config.js";

type Pending = {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout;
};

export type BrowserConnectionEvents = {
  connected: () => void;
  disconnected: () => void;
  toolsChanged: (payload: ToolsChangedPayload) => void;
  tabsChanged: () => void;
};

/**
 * Localhost-only WebSocket hub. Exactly one authenticated Chrome
 * extension connection is active at a time.
 */
export class BrowserConnectionManager {
  readonly #config: BridgeConfig;
  #http: HttpServer | null = null;
  #wss: WebSocketServer | null = null;
  #socket: WebSocket | null = null;
  #authenticated = false;
  #pending = new Map<string, Pending>();
  #reqCounter = 0;
  #heartbeat: NodeJS.Timeout | null = null;
  #heartbeatAlive = false;
  #listeners: {
    [K in keyof BrowserConnectionEvents]: Set<BrowserConnectionEvents[K]>;
  } = {
    connected: new Set(),
    disconnected: new Set(),
    toolsChanged: new Set(),
    tabsChanged: new Set(),
  };

  constructor(config: BridgeConfig) {
    this.#config = config;
  }

  get isConnected(): boolean {
    return this.#socket?.readyState === WebSocket.OPEN && this.#authenticated;
  }

  on<K extends keyof BrowserConnectionEvents>(
    event: K,
    listener: BrowserConnectionEvents[K],
  ): () => void {
    this.#listeners[event].add(listener);
    return () => this.#listeners[event].delete(listener);
  }

  #emit<K extends keyof BrowserConnectionEvents>(
    event: K,
    ...args: Parameters<BrowserConnectionEvents[K]>
  ) {
    for (const listener of this.#listeners[event]) {
      (listener as (...a: unknown[]) => void)(...args);
    }
  }

  async start(): Promise<void> {
    if (this.#wss) return;

    this.#http = createServer((_req, res) => {
      res.writeHead(200, { "Content-Type": "text/plain" });
      res.end("WebMCP Bridge — localhost only\n");
    });

    this.#wss = new WebSocketServer({
      server: this.#http,
      // Only accept from our HTTP server bound to 127.0.0.1
    });

    this.#wss.on("connection", (socket, req) => {
      this.#handleConnection(socket, req.url ?? "");
    });
    // `ws` re-emits the HTTP server's listen errors. Without a listener,
    // Node treats that as unhandled and the MCP process dies before stdio.
    this.#wss.on("error", (err: NodeJS.ErrnoException) => {
      if (err.code === "EADDRINUSE") return;
      process.stderr.write(
        `[webmcp-bridge] websocket error: ${err.message}\n`,
      );
    });

    try {
      await new Promise<void>((resolve, reject) => {
        const onError = (err: Error) => reject(err);
        this.#http!.once("error", onError);
        this.#http!.listen(this.#config.port, this.#config.host, () => {
          this.#http!.off("error", onError);
          this.#http!.on("error", (err) => {
            process.stderr.write(
              `[webmcp-bridge] http error: ${err.message}\n`,
            );
          });
          resolve();
        });
      });
    } catch (err) {
      const wrapped = await wrapListenError(err, this.#config);
      this.#discardUnstartedServers();
      throw wrapped;
    }

    const fp = tokenFingerprint(this.#config.token);
    process.stderr.write(
      `[webmcp-bridge] listening on ws://${this.#config.host}:${this.#config.port}\n`,
    );
    process.stderr.write(
      `[webmcp-bridge] pairing token fingerprint: ${fp}\n`,
    );
    process.stderr.write(
      `[webmcp-bridge] token stored at: ${this.#config.tokenPath}\n`,
    );
  }

  #discardUnstartedServers() {
    this.#wss?.removeAllListeners("connection");
    this.#wss?.on("error", () => {});
    this.#http?.removeAllListeners("listening");
    this.#http?.on("error", () => {});
    this.#wss = null;
    this.#http = null;
  }

  async stop(): Promise<void> {
    for (const [, pending] of this.#pending) {
      clearTimeout(pending.timer);
      pending.reject(new Error("Bridge shutting down"));
    }
    this.#pending.clear();
    this.#stopHeartbeat();
    this.#socket?.close();
    this.#socket = null;
    this.#authenticated = false;

    await new Promise<void>((resolve) => {
      if (!this.#wss) return resolve();
      this.#wss.close(() => resolve());
      this.#wss = null;
    });
    await new Promise<void>((resolve) => {
      if (!this.#http) return resolve();
      this.#http.close(() => resolve());
      this.#http = null;
    });
  }

  #handleConnection(socket: WebSocket, url: string) {
    const tokenFromQuery = new URL(url, "http://127.0.0.1").searchParams.get(
      "token",
    );

    // Replace any prior connection. Reject in-flight RPCs before the old
    // close handler sees a different #socket and skips cleanup.
    const previous =
      this.#socket && this.#socket !== socket ? this.#socket : null;
    if (previous) {
      this.#stopHeartbeat();
      this.#rejectAllPending("Extension connection replaced");
    }
    this.#socket = socket;
    this.#authenticated = false;
    if (previous) {
      try {
        previous.close(4000, "replaced");
      } catch {
        // ignore
      }
    }

    socket.on("message", (data) => {
      void this.#onMessage(socket, data.toString(), tokenFromQuery);
    });

    socket.on("close", () => {
      if (this.#socket === socket) {
        this.#stopHeartbeat();
        this.#socket = null;
        this.#authenticated = false;
        this.#emit("disconnected");
        this.#rejectAllPending("Extension disconnected");
      }
    });

    socket.on("error", () => {
      // close handler will clean up
    });
  }

  #rejectAllPending(message: string) {
    for (const [, pending] of this.#pending) {
      clearTimeout(pending.timer);
      pending.reject(new Error(message));
    }
    this.#pending.clear();
  }

  async #onMessage(
    socket: WebSocket,
    raw: string,
    tokenFromQuery: string | null,
  ) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return;
    }

    const result = parseBridgeMessage(parsed);
    if (!result.success) return;

    const msg = result.data;

    if (msg.type === "response" || msg.type === "error") {
      if (socket !== this.#socket || !this.#authenticated) return;
      const pending = this.#pending.get(msg.id);
      if (!pending) return;
      clearTimeout(pending.timer);
      this.#pending.delete(msg.id);
      if (msg.type === "error") {
        pending.reject(
          Object.assign(new Error(msg.error.message), {
            code: msg.error.code,
            data: msg.error.data,
          }),
        );
      } else {
        pending.resolve(msg.result);
      }
      return;
    }

    if (msg.type === "event") {
      if (socket !== this.#socket || !this.#authenticated) return;
      this.#onEvent(msg as BridgeEvent);
      return;
    }

    if (msg.type === "request" && msg.method === "bridge.hello") {
      await this.#handleHello(socket, msg as BridgeRequest<HelloParams>, tokenFromQuery);
    }
  }

  async #handleHello(
    socket: WebSocket,
    msg: BridgeRequest<HelloParams>,
    tokenFromQuery: string | null,
  ) {
    const params = msg.params;
    const token = params?.token ?? tokenFromQuery ?? "";
    const ok =
      token.length > 0 &&
      timingSafeEqual(token, this.#config.token) &&
      params?.protocolVersion === PROTOCOL_VERSION &&
      params?.role === "extension";

    if (!ok) {
      const err: BridgeError = {
        id: msg.id,
        type: "error",
        error: {
          code: "UNAUTHORIZED",
          message: "Invalid pairing token or protocol version",
        },
      };
      socket.send(JSON.stringify(err));
      socket.close(4001, "unauthorized");
      return;
    }

    if (this.#socket !== socket) {
      return;
    }

    this.#authenticated = true;
    const helloResult: HelloResult = {
      protocolVersion: PROTOCOL_VERSION,
      authenticated: true,
      serverVersion: "0.1.0",
    };
    const response: BridgeResponse<HelloResult> = {
      id: msg.id,
      type: "response",
      result: helloResult,
    };
    socket.send(JSON.stringify(response));

    const ready: BridgeEvent<ConnectionStatePayload> = {
      type: "event",
      event: "bridge.ready",
      payload: {
        connected: true,
        authenticated: true,
        port: this.#config.port,
      },
    };
    socket.send(JSON.stringify(ready));
    this.#startHeartbeat(socket);
    this.#emit("connected");
  }

  #stopHeartbeat() {
    if (this.#heartbeat) {
      clearInterval(this.#heartbeat);
      this.#heartbeat = null;
    }
    this.#heartbeatAlive = false;
  }

  #startHeartbeat(socket: WebSocket) {
    this.#stopHeartbeat();
    const interval = this.#config.heartbeatIntervalMs;
    if (!interval || interval <= 0) return;

    this.#heartbeatAlive = true;
    socket.on("pong", () => {
      if (this.#socket === socket) this.#heartbeatAlive = true;
    });
    this.#heartbeat = setInterval(() => {
      if (this.#socket !== socket || socket.readyState !== WebSocket.OPEN) {
        this.#stopHeartbeat();
        return;
      }
      if (!this.#heartbeatAlive) {
        socket.terminate();
        return;
      }
      this.#heartbeatAlive = false;
      socket.ping();
    }, interval);
  }

  #onEvent(msg: BridgeEvent) {
    if (msg.event === "webmcp.tools.changed") {
      this.#emit("toolsChanged", msg.payload as ToolsChangedPayload);
    } else if (msg.event === "browser.tabs.changed") {
      this.#emit("tabsChanged");
    }
  }

  async request<P, R>(method: BridgeMethod, params?: P): Promise<R> {
    if (!this.isConnected || !this.#socket) {
      throw Object.assign(new Error("Chrome extension is not connected"), {
        code: "NOT_CONNECTED",
      });
    }

    const id = `req_${++this.#reqCounter}_${Date.now()}`;
    const request: BridgeRequest<P> = {
      id,
      type: "request",
      method,
      params,
    };

    const result = await new Promise<unknown>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#pending.delete(id);
        reject(
          Object.assign(new Error(`Request timed out: ${method}`), {
            code: "TIMEOUT",
          }),
        );
      }, this.#config.requestTimeoutMs);

      this.#pending.set(id, { resolve, reject, timer });
      this.#socket!.send(JSON.stringify(request));
    });

    return result as R;
  }

  listTabs(): Promise<TabsListResult> {
    return this.request("browser.tabs.list", {});
  }

  activateTab(params: TabActivateParams): Promise<{ ok: true }> {
    return this.request("browser.tab.activate", params);
  }

  listTools(params: ToolsListParams = {}): Promise<ToolsListResult> {
    return this.request("webmcp.tools.list", params);
  }

  callTool(params: ToolsCallParams): Promise<ToolsCallResult> {
    return this.request("webmcp.tools.call", params);
  }

  getContext(params: ContextGetParams = {}): Promise<ContextGetResult> {
    return this.request("webmcp.context.get", params);
  }

  sendEvent(event: BridgeEventName, payload: unknown) {
    if (!this.#socket || this.#socket.readyState !== WebSocket.OPEN) return;
    const msg: BridgeEvent = { type: "event", event, payload };
    this.#socket.send(JSON.stringify(msg));
  }
}

function timingSafeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) {
    // Compare against self to keep timing closer when lengths differ.
    cryptoTimingSafeEqual(bufA, bufA);
    return false;
  }
  return cryptoTimingSafeEqual(bufA, bufB);
}

const BRIDGE_HTTP_BANNER = "WebMCP Bridge — localhost only";

export class BridgeListenError extends Error {
  readonly code: string;
  readonly port: number;
  readonly existingBridge: boolean;

  constructor(
    cause: NodeJS.ErrnoException,
    host: string,
    port: number,
    existingBridge = false,
  ) {
    super(formatListenMessage(cause, host, port, existingBridge));
    this.name = "BridgeListenError";
    this.code = cause.code ?? "LISTEN_FAILED";
    this.port = port;
    this.existingBridge = existingBridge;
    this.cause = cause;
  }
}

function formatListenMessage(
  cause: NodeJS.ErrnoException,
  host: string,
  port: number,
  existingBridge: boolean,
): string {
  if (cause.code === "EADDRINUSE") {
    if (existingBridge) {
      return (
        `Port ${port} is already in use by another webmcp-bridge on ${host}. ` +
        `Stop \`pnpm start:bridge\` (or the extra MCP client) so this process can own the hub. ` +
        `Cursor already spawns this CLI — do not also run it in a terminal. ` +
        `Or set WEBMCP_BRIDGE_PORT to a free port and match it in the extension popup.`
      );
    }
    return (
      `Port ${port} is already in use on ${host}. ` +
      `Stop whatever is bound there, or set WEBMCP_BRIDGE_PORT to a free port ` +
      `(and match it in the extension popup).`
    );
  }
  return `Failed to bind WebMCP hub on ${host}:${port}: ${cause.message}`;
}

async function probeExistingBridge(
  host: string,
  port: number,
): Promise<boolean> {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 250);
  try {
    const res = await fetch(`http://${host}:${port}/`, { signal: ac.signal });
    const text = await res.text();
    return text.includes(BRIDGE_HTTP_BANNER);
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export async function wrapListenError(
  err: unknown,
  config: { host: string; port: number },
): Promise<BridgeListenError> {
  const cause =
    err instanceof Error
      ? (err as NodeJS.ErrnoException)
      : Object.assign(new Error(String(err)), { code: "LISTEN_FAILED" });
  const existing =
    cause.code === "EADDRINUSE"
      ? await probeExistingBridge(config.host, config.port)
      : false;
  return new BridgeListenError(cause, config.host, config.port, existing);
}
