# WebMCP Bridge

**Let Claude Code, Codex, Cursor and other MCP clients use the tools exposed by websites in your real browser — with your existing session and visible UI.**

WebMCP Bridge is a tiny open-source bridge between WebMCP-enabled pages and MCP clients.

```
AI client (Claude Code / Codex / Cursor / Pi)
        │ MCP (stdio)
        ▼
WebMCP Bridge server
        │ localhost WebSocket (127.0.0.1:9382)
        ▼
Chrome extension
        │ document.modelContext
        ▼
Website WebMCP tools (visible UI, real session)
```

This is **not** browser automation. If a site does not expose a capability through WebMCP, the bridge does not invent one.

## Packages

| Package | Role |
| --- | --- |
| `@webmcp-bridge/protocol` | Shared message types + validation |
| `@webmcp-bridge/server` | MCP server + localhost WebSocket hub |
| `@webmcp-bridge/chrome` | MV3 extension (page bridge + popup) |

## Quick start

### 1. Install & build

```bash
pnpm install
pnpm build
```

### 2. Start the MCP server

```bash
pnpm --filter @webmcp-bridge/server start
```

On first run the server writes a pairing token to `~/.webmcp-bridge/token` and prints a fingerprint on stderr.

Add it to your MCP client:

```bash
claude mcp add webmcp -- node ./packages/server/dist/cli.js
```

### 3. Load the Chrome extension

1. Open `chrome://extensions`
2. Enable Developer mode
3. Load unpacked → `packages/chrome/dist`
4. Open the popup, paste the token from `~/.webmcp-bridge/token`, click **Save & connect**

### 4. Open a WebMCP page

Use the demo site:

```bash
pnpm --filter @webmcp-bridge/test-site start
```

Open `http://127.0.0.1:4173` in Chrome with WebMCP enabled (`chrome://flags/#enable-webmcp-testing`).

Select the headline, then in Claude Code:

> Change the selected headline to "Building the web, one weird idea at a time."

Expected tools: `web.get_visual_editor_context`, `web.update_selected_field`.

## MCP tools

**Stable**

- `browser_list_tabs`
- `browser_get_context`
- `webmcp_list_tools`
- `webmcp_call_tool`

**Dynamic** (from the focused tab)

- `web.<webmcpToolName>`

## Principles

1. **Tiny** — understandable end to end  
2. **Transparent** — origin + tab stay visible  
3. **Browser-native** — WebMCP, not UI automation  
4. **Agent-agnostic** — clients are interchangeable  
5. **Site-controlled** — the page decides what exists  
6. **Human-visible** — actions run in the real UI  
7. **Local-first** — no cloud service required  

## Docs

- [Protocol](./docs/protocol.md)
- [Security](./docs/security.md)
- [Clients](./docs/clients.md)

## License

MIT
