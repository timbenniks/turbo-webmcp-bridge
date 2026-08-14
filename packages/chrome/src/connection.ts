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

type Handler = (
  request: BridgeRequest,
) => Promise<unknown>;

/**
 * Maintains a reconnecting WebSocket to the local MCP bridge.
 */
export class BridgeSocket {
  #port: number;
  #token: string;
  #ws: WebSocket | null = null;
  #handler: Handler;
  #reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  #shouldRun = false;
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
    if (
      this.#ws &&
      (this.#ws.readyState === WebSocket.OPEN ||
        this.#ws.readyState === WebSocket.CONNECTING)
    ) {
      return;
    }
    this.#connect();
  }

  stop() {
    this.#shouldRun = false;
    if (this.#reconnectTimer) clearTimeout(this.#reconnectTimer);
    this.#reconnectTimer = null;
    this.#ws?.close();
    this.#ws = null;
    this.#setState({ status: "disconnected", authenticated: false });
  }

  updateCredentials(port: number, token: string) {
    const same = this.#port === port && this.#token === token;
    this.#port = port;
    this.#token = token;
    if (!this.#shouldRun) return;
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
    this.#connect();
  }

  #setState(partial: Partial<ConnectionState>) {
    this.#state = {
      ...this.#state,
      ...partial,
      port: this.#port,
    };
    this.#onState?.(this.state);
  }

  #connect() {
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

    this.#setState({ status: "connecting", authenticated: false });
    const url = `ws://127.0.0.1:${this.#port}?token=${encodeURIComponent(this.#token)}`;
    const previous = this.#ws;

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
      void this.#hello();
    });

    ws.addEventListener("message", (event) => {
      if (this.#ws !== ws) return;
      void this.#onMessage(String(event.data));
    });

    ws.addEventListener("close", () => {
      if (this.#ws !== ws) return;
      this.#ws = null;
      this.#setState({ status: "disconnected", authenticated: false });
      this.#scheduleReconnect();
    });

    ws.addEventListener("error", () => {
      // close will follow
    });
  }

  #scheduleReconnect() {
    if (!this.#shouldRun) return;
    if (this.#reconnectTimer) return;
    this.#reconnectTimer = setTimeout(() => {
      this.#reconnectTimer = null;
      this.#connect();
    }, 1500);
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
      // bridge.ready etc. — state already handled via hello response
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
