# WebMCP Bridge

**Select something in your browser. Tell Claude Code “change this.” Watch the page update.**

WebMCP Bridge connects MCP clients (Claude Code, Codex, Cursor, Pi) to [WebMCP](https://developer.chrome.com/docs/ai/webmcp/imperative-api) tools exposed by websites in **your real Chrome session**.

```
Your AI client
    │  MCP (stdio)
    ▼
webmcp-bridge (local server)
    │  WebSocket → 127.0.0.1 only
    ▼
Chrome extension
    │  document.modelContext
    ▼
The site you already have open
(authenticated, visible, stateful)
```

This is **not** Playwright, screenshots, or DOM clicking.  
If a website does not expose a WebMCP tool, the bridge does not invent one.

---

## What you need

| Requirement | Notes |
| --- | --- |
| **Node.js 20+** | For the local MCP bridge |
| **pnpm** | `corepack enable && corepack prepare pnpm@latest --activate` |
| **Chrome** | With WebMCP available (flag or origin trial — see below) |
| **An MCP client** | Claude Code, Cursor, Codex, or Pi |

---

## Setup on your laptop (from this repo)

Do these once. After that, start your MCP client and work as usual.

### 1. Clone and build

```bash
git clone https://github.com/timbenniks/turbo-webmcp-bridge.git
cd turbo-webmcp-bridge
pnpm install
pnpm build
```

That builds:

- the MCP server → `packages/server/dist/`
- the Chrome extension → `packages/chrome/dist/`

### 2. Enable WebMCP in Chrome

WebMCP is still rolling out in Chromium.

1. Open `chrome://flags/#enable-webmcp-testing`
2. Set it to **Enabled**
3. Relaunch Chrome

Confirm on any page in DevTools:

```js
Boolean(document.modelContext)
// true
```

### 3. Load the Chrome extension

1. Open `chrome://extensions`
2. Turn on **Developer mode** (top right)
3. Click **Load unpacked**
4. Select this folder:

   ```text
   /absolute/path/to/turbo-webmcp-bridge/packages/chrome/dist
   ```

5. Pin **WebMCP Bridge** from the puzzle-piece menu so the popup is easy to open

### 4. Pair the extension with the local bridge

The bridge only listens on `127.0.0.1`. The extension must share a pairing token.

**Option A — let your MCP client start the bridge** (recommended)

Add the server to your client (examples below). The first launch creates:

```text
~/.webmcp-bridge/token
```

Then:

```bash
cat ~/.webmcp-bridge/token
```

Open the extension popup → paste the token → **Save & connect**.  
The status dot should turn green: *Connected to local MCP bridge*.

**Option B — start the bridge yourself**

Only if your MCP client is **not** already launching the same CLI. This command *is* the MCP+WS process; two copies will fight for port `9382`.

```bash
pnpm --filter @webmcp-bridge/server start
```

Watch stderr for the token path / fingerprint, then paste the token into the popup as above.

### 5. Wire your MCP client

Use the **built** CLI from this checkout.

#### Claude Code

```bash
claude mcp add webmcp -- node "$PWD/packages/server/dist/cli.js"
```

Run that from the repo root (so `$PWD` is correct), or substitute the absolute path.

#### Cursor

In MCP settings / `mcp.json`:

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

#### Codex / Pi / other stdio MCP clients

Same command:

```text
node /absolute/path/to/turbo-webmcp-bridge/packages/server/dist/cli.js
```

More client notes: [docs/clients.md](./docs/clients.md).

### 6. Smoke-test with the demo site

```bash
pnpm --filter @webmcp-bridge/test-site start
```

Open [http://127.0.0.1:4173](http://127.0.0.1:4173) in the Chrome profile that has the extension.

1. Select the **Headline** field in the visual editor sidebar  
2. Confirm the extension popup shows WebMCP tools on that origin  
3. In Claude Code / Cursor, ask:

   > Change the selected headline to "Building the web, one weird idea at a time."

Expected tools:

- `web.get_visual_editor_context`
- `web.update_selected_field`

You should see the headline change **in the open tab** while the agent is still running in the terminal. That is the v0.1 moment.

---

## Day-to-day checklist

Whenever you want agents to talk to the browser:

1. Chrome is open (same profile as the extension)  
2. Extension shows **Connected**  
3. Pin the tab you care about in the extension popup (or keep it focused — dynamic `web.*` tools come from the **pinned target**, else the focused tab)  
4. Your MCP client is running with `webmcp` configured  

Then talk normally:

> What’s selected in the visual editor?  
> Make this headline shorter and more playful.  
> Restore the original and edit the subcopy instead.

---

## What the agent can call

### Always available (stable)

| Tool | Purpose |
| --- | --- |
| `browser_list_tabs` | List http(s) tabs + whether they expose WebMCP |
| `browser_get_context` | URL, title, origin, selection context when available |
| `webmcp_list_tools` | List WebMCP tools for the active (or given) tab |
| `webmcp_call_tool` | Call a tool by name / id on a specific tab |

### Preferred (dynamic)

Whatever the **target** page registers (pinned tab, or focused tab when none is pinned), namespaced as:

```text
web.<toolName>
```

Examples from the demo / a visual editor:

- `web.get_visual_editor_context`
- `web.update_selected_field`
- `web.list_editable_fields`

When the page’s tool set changes, the bridge sends MCP `tools/list_changed`.

---

## Security (short version)

- Listens only on **localhost** (`127.0.0.1:9382`)  
- Extension ↔ bridge requires a **pairing token**  
- Cookies and CMS credentials stay in the browser  
- Tool results are treated as **untrusted webpage content**  
- Mutating tools can be limited via extension “Agent access” and `WEBMCP_BRIDGE_MUTATING_MODE`

Details: [docs/security.md](./docs/security.md).

---

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| Extension Errors: bfcache / “message channel is closed” | Reload extension after this build; keepalive is offscreen-only now (content scripts no longer hold ports) |
| Extension Errors: `ERR_CONNECTION_REFUSED` on `:9382` | Should stop after this build — extension HTTP-probes first. Still means the MCP client has not started the bridge yet |
| Extension stuck on “Not connected” / “Waiting for MCP client…” | Start Cursor/Claude with `webmcp` configured so it spawns `cli.js`; then open the popup (or Save & connect) |
| `Chrome extension is not connected` in the agent | Reload the unpacked extension after a rebuild, then Save & connect once. The popup does not need to stay open — keep-alive holds the socket. |
| `Boolean(document.modelContext)` is false | Enable `#enable-webmcp-testing` and relaunch Chrome |
| Demo shows “WebMCP unavailable” | Same flag; hard-refresh the demo tab |
| Agent sees no `web.*` tools | Pin the WebMCP tab in the extension popup (or focus it); call `webmcp_list_tools` or `browser_list_tabs` |
| Agent targets the wrong tab (Meet, slides, etc.) | Open the extension popup → **Target tab** → pick the demo/site tab (pins it so focus no longer matters) |
| Tools feel “stale” after navigation | Expected — registry invalidates on navigation / `toolchange`; ask the client to refresh tools |
| MCP tool discovery failed / `Connection closed` | Another bridge already owns `9382`. Do not run `pnpm start:bridge` while Cursor (or Claude) also launches the CLI. `lsof -nP -iTCP:9382 -sTCP:LISTEN` then stop that PID and restart the MCP server in settings |
| Port in use | Stop the extra process, or `WEBMCP_BRIDGE_PORT=9383` (match the port in the extension popup) |

Rebuild after pulling:

```bash
pnpm build
```

Then click **Reload** on the extension card in `chrome://extensions`.

---

## Repo layout

```text
packages/
  protocol/   shared WS protocol (no duplication)
  server/     MCP server + localhost hub
  chrome/     MV3 extension source → dist/
examples/
  test-site/  visual editor demo
docs/
  protocol.md
  security.md
  clients.md
  distribution.md   how we make install easy for everyone else
```

---

## Making this easy for other people

Today (from git) is fine for you. The install story we want for everyone else is:

```bash
# one command for the MCP server
npx -y webmcp-bridge

# plus a one-click Chrome extension (Web Store or release zip)
```

That plan — npm package, GitHub Release extension zip, Chrome Web Store, auto-pairing — lives in:

**[docs/distribution.md](./docs/distribution.md)**

Local helpers already in this repo:

```bash
pnpm extension:pack   # writes a loadable chrome zip under dist-release/
```

---

## Principles

1. **Tiny** — a developer can read the whole bridge  
2. **Transparent** — you always know which origin the agent is talking to  
3. **Browser-native** — WebMCP, not UI automation  
4. **Agent-agnostic** — Claude Code / Codex / Cursor / Pi are just clients  
5. **Site-controlled** — the website decides what exists  
6. **Human-visible** — actions run in the real UI  
7. **Local-first** — no cloud service required  

---

## License

MIT
