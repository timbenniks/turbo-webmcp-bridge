import assert from "node:assert/strict";
import { test } from "node:test";
import { WebSocket } from "ws";
import { loadConfig } from "../dist/config.js";
import { BrowserConnectionManager } from "../dist/browser-connection.js";
import { PROTOCOL_VERSION } from "@webmcp-bridge/protocol";

test("extension can pair and answer browser.tabs.list", async () => {
  const port = 19382;
  const token = "integration-test-token";
  const config = {
    ...loadConfig({
      ...process.env,
      WEBMCP_BRIDGE_TOKEN: token,
      WEBMCP_BRIDGE_PORT: String(port),
      WEBMCP_BRIDGE_TOKEN_PATH: "/tmp/webmcp-bridge-integration-token",
    }),
    port,
    token,
  };

  const manager = new BrowserConnectionManager(config);
  await manager.start();

  try {
    const ws = new WebSocket(`ws://127.0.0.1:${port}?token=${token}`);
    await new Promise((resolve, reject) => {
      ws.once("open", resolve);
      ws.once("error", reject);
    });

    // hello
    ws.send(
      JSON.stringify({
        id: "hello_1",
        type: "request",
        method: "bridge.hello",
        params: {
          protocolVersion: PROTOCOL_VERSION,
          role: "extension",
          extensionVersion: "0.1.0",
          token,
        },
      }),
    );

    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("hello timeout")), 3000);
      ws.on("message", (data) => {
        const msg = JSON.parse(String(data));
        if (msg.type === "response" && msg.id === "hello_1") {
          clearTimeout(timer);
          assert.equal(msg.result.authenticated, true);
          resolve(undefined);
        }
        if (msg.type === "error" && msg.id === "hello_1") {
          clearTimeout(timer);
          reject(new Error(msg.error.message));
        }
      });
    });

    // Wait until manager marks connected
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(manager.isConnected, true);

    // Respond to tabs.list from a concurrent request
    const tabsPromise = manager.listTabs();

    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("tabs request timeout")), 3000);
      ws.on("message", (data) => {
        const msg = JSON.parse(String(data));
        if (msg.type === "request" && msg.method === "browser.tabs.list") {
          clearTimeout(timer);
          ws.send(
            JSON.stringify({
              id: msg.id,
              type: "response",
              result: {
                tabs: [
                  {
                    id: 7,
                    windowId: 1,
                    active: true,
                    focused: true,
                    title: "Demo",
                    url: "http://127.0.0.1:4173/",
                    origin: "http://127.0.0.1:4173",
                    webmcp: true,
                    toolCount: 2,
                  },
                ],
                activeTabId: 7,
              },
            }),
          );
          resolve(undefined);
        }
      });
    });

    const tabs = await tabsPromise;
    assert.equal(tabs.activeTabId, 7);
    assert.equal(tabs.tabs[0]?.webmcp, true);

    ws.close();
  } finally {
    await manager.stop();
  }
});

function testConfig(port, token) {
  return {
    ...loadConfig({
      ...process.env,
      WEBMCP_BRIDGE_TOKEN: token,
      WEBMCP_BRIDGE_PORT: String(port),
      WEBMCP_BRIDGE_TOKEN_PATH: `/tmp/webmcp-bridge-test-token-${port}`,
    }),
    port,
    token,
  };
}

async function pairExtension(port, token) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}?token=${token}`);
  await new Promise((resolve, reject) => {
    ws.once("open", resolve);
    ws.once("error", reject);
  });
  ws.send(
    JSON.stringify({
      id: "hello_1",
      type: "request",
      method: "bridge.hello",
      params: {
        protocolVersion: PROTOCOL_VERSION,
        role: "extension",
        extensionVersion: "0.1.0",
        token,
      },
    }),
  );
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("hello timeout")), 3000);
    ws.on("message", (data) => {
      const msg = JSON.parse(String(data));
      if (msg.type === "response" && msg.id === "hello_1") {
        clearTimeout(timer);
        resolve(undefined);
      }
      if (msg.type === "error" && msg.id === "hello_1") {
        clearTimeout(timer);
        reject(new Error(msg.error.message));
      }
    });
  });
  return ws;
}

test("replacing the extension socket rejects in-flight RPCs", async () => {
  const port = 19383;
  const token = "replace-test-token";
  const manager = new BrowserConnectionManager(testConfig(port, token));
  await manager.start();

  try {
    const ws = await pairExtension(port, token);
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(manager.isConnected, true);

    const pending = assert.rejects(manager.listTabs(), /replaced|disconnected/i);
    const replacement = new WebSocket(`ws://127.0.0.1:${port}?token=${token}`);
    await new Promise((resolve, reject) => {
      replacement.once("open", resolve);
      replacement.once("error", reject);
    });
    await pending;
    replacement.close();
    ws.close();
  } finally {
    await manager.stop();
  }
});

test("unauthenticated sockets cannot emit registry events", async () => {
  const port = 19384;
  const token = "event-auth-test-token";
  const manager = new BrowserConnectionManager(testConfig(port, token));
  await manager.start();

  try {
    let toolsChanged = 0;
    manager.on("toolsChanged", () => {
      toolsChanged += 1;
    });

    const ws = new WebSocket(`ws://127.0.0.1:${port}?token=${token}`);
    await new Promise((resolve, reject) => {
      ws.once("open", resolve);
      ws.once("error", reject);
    });

    ws.send(
      JSON.stringify({
        type: "event",
        event: "webmcp.tools.changed",
        payload: { tabId: 1, reason: "toolchange" },
      }),
    );
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(toolsChanged, 0);

    ws.send(
      JSON.stringify({
        id: "hello_1",
        type: "request",
        method: "bridge.hello",
        params: {
          protocolVersion: PROTOCOL_VERSION,
          role: "extension",
          extensionVersion: "0.1.0",
          token,
        },
      }),
    );
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("hello timeout")), 3000);
      ws.on("message", (data) => {
        const msg = JSON.parse(String(data));
        if (msg.type === "response" && msg.id === "hello_1") {
          clearTimeout(timer);
          resolve(undefined);
        }
      });
    });

    ws.send(
      JSON.stringify({
        type: "event",
        event: "webmcp.tools.changed",
        payload: { tabId: 1, reason: "toolchange" },
      }),
    );
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(toolsChanged, 1);
    ws.close();
  } finally {
    await manager.stop();
  }
});
