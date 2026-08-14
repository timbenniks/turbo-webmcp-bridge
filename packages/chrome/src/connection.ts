import {
  DEFAULT_BRIDGE_PORT,
  PROTOCOL_VERSION,
  type BridgeError,
  type BridgeEvent,
  type BridgeMessage,
  type BridgeRequest,
  type BridgeResponse,
  type HelloParams,
} from "@webmcp-bridge/protocol/messages";

export interface ConnectionState {
  status: "disconnected" | "connecting" | "connected" | "error";
  authenticated: boolean;
  port: number;
  lastError?: string;
  connectedAt?: number;
}

type Handler = (request: BridgeRequest) => Promise<unknown>;

const PROBE_TIMEOUT_MS = 800;
const BACKOFF_MIN_MS = 2_000;
const BACKOFF_MAX_MS = 60_000;

/**
 * Maintains a reconnecting WebSocket to the local MCP bridge.
 *
 * The MCP client (Cursor / Claude / …) owns starting the bridge process.
 * Before opening a WebSocket we HTTP-probe the hub so Chrome does not spam
 * ERR_CONNECTION_REFUSED when nothing is listening yet.
 */
export class BridgeSocket {
  #port: number;
  #token: string;
  #ws: WebSocket | null = null;
  #handler: Handler;
  #reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  #shouldRun = false;
  #backoffMs = BACKOFF_MIN_MS;
  #opened = false;
  #connectGen = 0;
  #state: ConnectionState = {
    status: "disconnected",
    authenticated: false,
    port: DEFAULT_BRIDGE_PORT,
  };
  #onState?: (state: ConnectionState) => void;

  constructor(opts: {
    port: number;
    token: string;
    handler: Handler;
    onState?: (state: ConnectionState) => void;
  }) {
    this.#port = opts.port;
    this.#token = opts.token;
    this.#handler = opts.handler;
    this.#onState = opts.onState;
  }

  get state(): ConnectionState {
    return { ...this.#state };
  }

  start() {
    this.#shouldRun = true;
    this.#backoffMs = BACKOFF_MIN_MS;
    if (
      this.#ws &&
      (this.#ws.readyState === WebSocket.OPEN ||
        this.#ws.readyState === WebSocket.CONNECTING)
    ) {
      return;
    }
    void this.#connect();
  }

  /** Reset backoff and try again (popup open / Save & connect). */
  kick() {
    if (!this.#shouldRun && !this.#token) return;
    this.#shouldRun = true;
    this.#backoffMs = BACKOFF_MIN_MS;
    if (this.#reconnectTimer) {
      clearTimeout(this.#reconnectTimer);
      this.#reconnectTimer = null;
    }
    void this.#connect();
  }

  stop() {
    this.#shouldRun = false;
    this.#connectGen += 1;
    if (this.#reconnectTimer) clearTimeout(this.#reconnectTimer);
    this.#reconnectTimer = null;
    this.#backoffMs = BACKOFF_MIN_MS;
    this.#ws?.close();
    this.#ws = null;
    this.#setState({ status: "disconnected", authenticated: false });
  }

  updateCredentials(port: number, token: string) {
    const same = this.#port === port && this.#token === token;
    this.#port = port;
    this.#token = token;
    if (!token) {
      this.stop();
      return;
    }
    if (
      same &&
      this.#ws &&
      (this.#ws.readyState === WebSocket.OPEN ||
        this.#ws.readyState === WebSocket.CONNECTING)
    ) {
      return;
    }
    this.stop();
    this.#shouldRun = true;
    this.#backoffMs = BACKOFF_MIN_MS;
    void this.#connect();
  }

  #setState(partial: Partial<ConnectionState>) {
    this.#state = {
      ...this.#state,
      ...partial,
      port: this.#port,
    };
    this.#onState?.(this.state);
  }

  async #probeHub(): Promise<boolean> {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), PROBE_TIMEOUT_MS);
    try {
      const res = await fetch(`http://127.0.0.1:${this.#port}/`, {
        method: "GET",
        cache: "no-store",
        signal: ctrl.signal,
      });
      return res.ok;
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
    }
  }

  async #connect() {
    if (!this.#shouldRun) return;
    if (!this.#token) {
      this.#setState({
        status: "error",
        authenticated: false,
        lastError: "Missing pairing token",
      });
      return;
    }

    if (this.#reconnectTimer) {
      clearTimeout(this.#reconnectTimer);
      this.#reconnectTimer = null;
    }

    const gen = ++this.#connectGen;
    this.#setState({ status: "connecting", authenticated: false });

    const hubUp = await this.#probeHub();
    if (gen !== this.#connectGen || !this.#shouldRun) return;

    if (!hubUp) {
      this.#setState({
        status: "disconnected",
        authenticated: false,
        lastError: `Waiting for MCP client to start the bridge on 127.0.0.1:${this.#port}`,
      });
      this.#scheduleReconnect();
      return;
    }

    const url = `ws://127.0.0.1:${this.#port}?token=${encodeURIComponent(this.#token)}`;
    const previous = this.#ws;
    this.#opened = false;

    try {
      this.#ws = new WebSocket(url);
    } catch (err) {
      this.#setState({
        status: "error",
        lastError: err instanceof Error ? err.message : String(err),
      });
      this.#scheduleReconnect();
      return;
    }

    if (previous && previous !== this.#ws) {
      previous.close();
    }

    const ws = this.#ws;

    ws.addEventListener("open", () => {
      if (this.#ws !== ws) return;
      this.#opened = true;
      this.#backoffMs = BACKOFF_MIN_MS;
      void this.#hello();
    });

    ws.addEventListener("message", (event) => {
      if (this.#ws !== ws) return;
      void this.#onMessage(String(event.data));
    });

    ws.addEventListener("close", () => {
      if (this.#ws !== ws) return;
      this.#ws = null;
      if (!this.#opened) {
        this.#setState({
          status: "disconnected",
          authenticated: false,
          lastError: `Waiting for MCP client to start the bridge on 127.0.0.1:${this.#port}`,
        });
      } else {
        this.#setState({ status: "disconnected", authenticated: false });
      }
      this.#scheduleReconnect();
    });

    ws.addEventListener("error", () => {
      // close will follow
    });
  }

  #scheduleReconnect() {
    if (!this.#shouldRun) return;
    if (this.#reconnectTimer) return;
    const delay = this.#backoffMs;
    this.#backoffMs = Math.min(this.#backoffMs * 2, BACKOFF_MAX_MS);
    this.#reconnectTimer = setTimeout(() => {
      this.#reconnectTimer = null;
      void this.#connect();
    }, delay);
  }

  async #hello() {
    const id = `hello_${Date.now()}`;
    const params: HelloParams = {
      protocolVersion: PROTOCOL_VERSION,
      role: "extension",
      extensionVersion: chrome.runtime.getManifest().version,
      token: this.#token,
    };
    const request: BridgeRequest<HelloParams> = {
      id,
      type: "request",
      method: "bridge.hello",
      params,
    };
    this.#send(request);
  }

  async #onMessage(raw: string) {
    let parsed: BridgeMessage;
    try {
      parsed = JSON.parse(raw) as BridgeMessage;
    } catch {
      return;
    }

    if (parsed.type === "response" && parsed.id.startsWith("hello_")) {
      const result = parsed.result as { authenticated?: boolean };
      if (result?.authenticated) {
        this.#setState({
          status: "connected",
          authenticated: true,
          connectedAt: Date.now(),
          lastError: undefined,
        });
      }
      return;
    }

    if (parsed.type === "error" && parsed.id.startsWith("hello_")) {
      this.#setState({
        status: "error",
        authenticated: false,
        lastError: parsed.error.message,
      });
      this.#ws?.close();
      return;
    }

    if (parsed.type === "event") {
      return;
    }

    if (parsed.type === "request") {
      await this.#handleRequest(parsed);
    }
  }

  async #handleRequest(request: BridgeRequest) {
    try {
      const result = await this.#handler(request);
      const response: BridgeResponse = {
        id: request.id,
        type: "response",
        result,
      };
      this.#send(response);
    } catch (err) {
      const code =
        err && typeof err === "object" && "code" in err
          ? String((err as { code: unknown }).code)
          : "INTERNAL_ERROR";
      const error: BridgeError = {
        id: request.id,
        type: "error",
        error: {
          code: code as BridgeError["error"]["code"],
          message: err instanceof Error ? err.message : String(err),
        },
      };
      this.#send(error);
    }
  }

  sendEvent(event: BridgeEvent["event"], payload: unknown) {
    const msg: BridgeEvent = { type: "event", event, payload };
    this.#send(msg);
  }

  #send(msg: BridgeMessage) {
    if (this.#ws?.readyState === WebSocket.OPEN) {
      this.#ws.send(JSON.stringify(msg));
    }
  }
}
