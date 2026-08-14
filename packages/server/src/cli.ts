#!/usr/bin/env node
import { loadConfig } from "./config.js";
import { WebMcpBridgeMcpServer } from "./mcp.js";

async function main() {
  const config = loadConfig();
  const bridge = new WebMcpBridgeMcpServer(config);

  const shutdown = async () => {
    try {
      await bridge.connection.stop();
    } finally {
      process.exit(0);
    }
  };

  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());

  await bridge.start();
}

main().catch((err) => {
  process.stderr.write(
    `[webmcp-bridge] fatal: ${err instanceof Error ? err.message : String(err)}\n`,
  );
  process.exit(1);
});
