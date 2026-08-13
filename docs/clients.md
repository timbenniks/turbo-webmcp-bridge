# MCP clients

WebMCP Bridge speaks standard MCP over stdio. No client-specific logic lives in the server.

## Claude Code

```bash
claude mcp add webmcp -- npx -y webmcp-bridge
```

Or point at a local checkout:

```bash
claude mcp add webmcp -- node /path/to/webmcp-bridge/packages/server/dist/cli.js
```

## Codex

Configure the same stdio command in Codex MCP settings / CLI:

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

## Cursor

Add an MCP server entry:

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

## Pi

Any MCP-compatible client that can launch a stdio server can use the same command.

## Stable tools

Always available once the extension is paired:

- `browser_list_tabs`
- `browser_get_context`
- `webmcp_list_tools`
- `webmcp_call_tool`

## Dynamic tools

When the active tab exposes WebMCP tools, they also appear as:

- `web.<toolName>`

Tool list updates flow:

```
WebMCP toolchange → extension → bridge → notifications/tools/list_changed
```
