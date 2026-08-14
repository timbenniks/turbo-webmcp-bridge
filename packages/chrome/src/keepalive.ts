/** Port name used by content scripts and the offscreen page to hold the SW. */
export const KEEPALIVE_PORT = "webmcp-keepalive";

const RETRY_MS = 1500;
const TICK_MS = 20_000;

/**
 * Open a long-lived runtime port. When the service worker dies the port
 * disconnects; reconnecting wakes the worker so it can restore the hub socket.
 * Periodic ticks reset Chrome's idle timer while the port is up.
 */
export function connectKeepalivePort() {
  const connect = () => {
    try {
      const port = chrome.runtime.connect({ name: KEEPALIVE_PORT });
      const tick = setInterval(() => {
        try {
          port.postMessage({ t: Date.now() });
        } catch {
          clearInterval(tick);
        }
      }, TICK_MS);
      port.onDisconnect.addListener(() => {
        clearInterval(tick);
        setTimeout(connect, RETRY_MS);
      });
    } catch {
      // Extension context invalidated (reload). A new content script will connect.
    }
  };
  connect();
}
