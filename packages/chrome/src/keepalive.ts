/** Port name used by content scripts and the offscreen page to hold the SW. */
export const KEEPALIVE_PORT = "webmcp-keepalive";

const RETRY_MS = 1500;
const TICK_MS = 20_000;

/**
 * Open a long-lived runtime port. When the service worker dies the port
 * disconnects; reconnecting wakes the worker so it can restore the hub socket.
 * Periodic ticks reset Chrome's idle timer while the port is up.
 *
 * Acknowledges chrome.runtime.lastError on disconnect (bfcache / navigation)
 * so Chrome does not report "Unchecked runtime.lastError".
 */
export function connectKeepalivePort() {
  let port: chrome.runtime.Port | null = null;
  let tick: ReturnType<typeof setInterval> | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let paused = false;

  const clearTick = () => {
    if (tick != null) {
      clearInterval(tick);
      tick = null;
    }
  };

  const clearRetry = () => {
    if (retryTimer != null) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
  };

  const dropPort = () => {
    clearTick();
    if (!port) return;
    const closing = port;
    port = null;
    try {
      closing.disconnect();
    } catch {
      // already closed
    }
  };

  const connect = () => {
    if (paused) return;
    clearRetry();
    dropPort();
    try {
      const next = chrome.runtime.connect({ name: KEEPALIVE_PORT });
      port = next;
      tick = setInterval(() => {
        try {
          next.postMessage({ t: Date.now() });
        } catch {
          clearTick();
        }
      }, TICK_MS);
      next.onDisconnect.addListener(() => {
        // Required: clears "Unchecked runtime.lastError" when the page that
        // owned this port enters bfcache or the channel otherwise closes.
        void chrome.runtime.lastError;
        if (port === next) port = null;
        clearTick();
        if (!paused) {
          retryTimer = setTimeout(connect, RETRY_MS);
        }
      });
    } catch {
      // Extension context invalidated (reload). A new content script will connect.
    }
  };

  // Pages that go into back/forward cache must drop the port; Chrome closes it
  // and reconnecting while frozen only generates more lastError noise.
  if (typeof window !== "undefined") {
    window.addEventListener("pagehide", (event) => {
      if (!event.persisted) return;
      paused = true;
      clearRetry();
      dropPort();
    });
    window.addEventListener("pageshow", (event) => {
      if (!event.persisted && !paused) return;
      paused = false;
      connect();
    });
  }

  connect();
}
