# Security

Security is a product feature of WebMCP Bridge.

## Local only

- WebSocket binds to `127.0.0.1`
- No internet-facing endpoint by default
- No telemetry in v0.1
- Cookies and auth tokens stay in the browser
- Tool execution stays in the page

## Pairing

1. Bridge starts and writes a random token to `~/.webmcp-bridge/token`
2. Token fingerprint is printed on stderr
3. User pastes the token into the Chrome extension popup
4. Extension connects with `ws://127.0.0.1:9382?token=…`
5. `bridge.hello` confirms protocol version + token

Override with `WEBMCP_BRIDGE_TOKEN` if needed.

## Origin visibility

Every tool retains its page origin. Dynamic MCP tool descriptions are prefixed with `[origin]`. Call results include `_meta.origin` and `_meta.untrusted: true`.

## Mutating actions

`readOnlyHint === true` → execute normally.

Otherwise the bridge respects `WEBMCP_BRIDGE_MUTATING_MODE`:

- `allow` (default)
- `ask` (logged in extension UI; MCP client still owns confirmation in v0.1)
- `deny`

The extension popup also has an Agent access control: Allow / Ask / Deny.

## Prompt injection

WebMCP tool descriptions and results come from webpages. Treat them as untrusted external content. The bridge does not turn page text into MCP server instructions.

## What the extension will not do

- Arbitrary JavaScript evaluation for agents
- DOM scraping / selector automation
- Cookie or credential export
- Cross-tab silent redirects of tool calls
