# MCP clients

WebMCP Bridge speaks standard MCP over **stdio**. No client-specific logic lives in the server.

One process owns the localhost WebSocket hub (`127.0.0.1:9382`). Let **one** MCP client spawn the CLI. Do not also run `pnpm start:bridge` — that is the same binary and will fail with `EADDRINUSE`.

## From this repo (today)

After `pnpm build`:

```bash
node /absolute/path/to/turbo-webmcp-bridge/packages/server/dist/cli.js
```

Or the thin wrapper:

```bash
node /absolute/path/to/turbo-webmcp-bridge/packages/webmcp-bridge/bin.js
```

### Claude Code

```bash
cd /path/to/turbo-webmcp-bridge
claude mcp add webmcp -- node "$PWD/packages/server/dist/cli.js"
```

### Cursor

```json
{
  "mcpServers": {
    "webmcp": {
      "command": "node",
      "args": ["/absolute/path/to/turbo-webmcp-bridge/packages/server/dist/cli.js"]
    }
  }
}
```

### Codex / Pi

Same `command` + `args` as Cursor.

## After npm publish (planned)

See [distribution.md](./distribution.md). Then every client uses the same install:

```bash
claude mcp add webmcp -- npx -y webmcp-bridge
```

```json
{
  "mcpServers": {
    "webmcp": {
      "command": "npx",
      "args": ["-y", "webmcp-bridge"]
    }
  }
}
```

## Stable tools

Always available once the extension is paired:

- `browser_list_tabs`
- `browser_get_context`
- `webmcp_list_tools`
- `webmcp_call_tool`

## Dynamic tools

When the target tab (pinned in the extension, or focused when none is pinned) exposes WebMCP tools, they also appear as:

- `web.<toolName>`

Tool list updates flow:

```
WebMCP toolchange → extension → bridge → notifications/tools/list_changed
```
