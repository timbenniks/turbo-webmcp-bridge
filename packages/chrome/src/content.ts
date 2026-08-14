/**
 * Isolated-world content script.
 * Relays messages between the page MAIN bridge and the extension background.
 */

import { connectKeepalivePort } from "./keepalive.js";

const PAGE_CHANNEL = "webmcp-bridge/page";

try {
  if (window === window.top) connectKeepalivePort();
} catch {
  // Cross-origin iframe — skip keep-alive.
}

type Pending = {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
  timer: number;
};

const pending = new Map<string, Pending>();
let reqCounter = 0;

function pageRequest(type: string, extra: Record<string, unknown> = {}) {
  const id = `page_${++reqCounter}_${Date.now()}`;
  return new Promise<unknown>((resolve, reject) => {
    const timer = window.setTimeout(() => {
      pending.delete(id);
      reject(new Error(`Page bridge timeout: ${type}`));
    }, 20_000);
    pending.set(id, { resolve, reject, timer });
    window.postMessage(
      { channel: PAGE_CHANNEL, direction: "request", id, type, ...extra },
      "*",
    );
  });
}

window.addEventListener("message", (event) => {
  if (event.source !== window) return;
  const data = event.data;
  if (!data || data.channel !== PAGE_CHANNEL) return;

  if (data.direction === "response" || data.direction === "error") {
    const p = pending.get(data.id);
    if (!p) return;
    window.clearTimeout(p.timer);
    pending.delete(data.id);
    if (data.direction === "error") {
      p.reject(
        Object.assign(new Error(data.error?.message ?? "Page error"), {
          code: data.error?.code,
        }),
      );
    } else {
      p.resolve(data.result);
    }
    return;
  }

  if (data.direction === "event") {
    void chrome.runtime
      .sendMessage({
        type: "page-event",
        event: data.event,
        payload: data.payload,
        frameId: undefined,
      })
      .catch(() => {
        // extension context invalidated
      });
  }
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || typeof message !== "object") return;

  if (message.type === "page-rpc") {
    void pageRequest(message.method, message.params ?? {})
      .then((result) => sendResponse({ ok: true, result }))
      .catch((err: Error & { code?: string }) =>
        sendResponse({
          ok: false,
          error: { code: err.code ?? "EXECUTION_FAILED", message: err.message },
        }),
      );
    return true;
  }

  return false;
});
