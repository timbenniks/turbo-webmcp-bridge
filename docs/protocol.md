# Protocol

WebMCP Bridge uses a small JSON message protocol over a localhost WebSocket.

## Transport

- Host: `127.0.0.1` only
- Default port: `9382`
- Auth: pairing token in `?token=` query and/or `bridge.hello`
- Hub ping: WebSocket ping every 20s; a missed pong drops the socket

Never bind to `0.0.0.0`.

## Message shapes

### Request

```json
{
  "id": "req_1",
  "type": "request",
  "method": "webmcp.tools.list",
  "params": { "tabId": 128 }
}
```

### Response

```json
{
  "id": "req_1",
  "type": "response",
  "result": { "tabId": 128, "tools": [] }
}
```

### Error

```json
{
  "id": "req_1",
  "type": "error",
  "error": { "code": "TOOL_NOT_FOUND", "message": "…" }
}
```

### Event

```json
{
  "type": "event",
  "event": "webmcp.tools.changed",
  "payload": { "tabId": 128, "reason": "toolchange" }
}
```

## Methods

| Method | Direction | Purpose |
| --- | --- | --- |
| `bridge.hello` | extension → server | Pairing + protocol negotiation |
| `browser.tabs.list` | server → extension | List http(s) tabs + WebMCP detection |
| `browser.tab.activate` | server → extension | Focus a tab |
| `webmcp.tools.list` | server → extension | Discover tools for a tab |
| `webmcp.tools.call` | server → extension | Execute a WebMCP tool in-page |
| `webmcp.context.get` | server → extension | Tab URL/title + selection context |

## Events

| Event | Meaning |
| --- | --- |
| `bridge.ready` | Pairing complete |
| `webmcp.tools.changed` | Tool set invalidated |
| `browser.tabs.changed` | Active tab / tab list changed |

## Tool identity

Internal id:

```
{tabId}:{frameId}:{urlencodedOrigin}:{toolName}
```

MCP-facing dynamic names use the `web.` namespace, e.g. `web.update_selected_field`.
