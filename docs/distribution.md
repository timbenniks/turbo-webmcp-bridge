# Distribution plan

Goal: **someone who has never seen this repo can install WebMCP Bridge in under two minutes.**

Target experience:

```bash
claude mcp add webmcp -- npx -y webmcp-bridge
```

Plus: install the Chrome extension from the **Chrome Web Store** (or one downloadable zip), open the popup, click **Connect** — done.

No clone. No `pnpm build`. No hunting for paths.

---

## What “easy” means

| Piece | Easy install looks like |
| --- | --- |
| MCP server | `npx -y webmcp-bridge` (or a global `npm i -g webmcp-bridge`) |
| Chrome extension | Chrome Web Store listing, or a release zip opened via “Load unpacked” / drag-install |
| Pairing | Extension discovers the local bridge and confirms with one click — no copy/paste token in the happy path |
| Updates | npm + Web Store auto-update |
| Trust | MIT, auditable source, localhost-only, no telemetry in v0.1 |

---

## Phased rollout

### Phase 0 — Developer install (done in this repo)

What we have now:

- Monorepo build → `packages/server/dist` + `packages/chrome/dist`
- Pairing token file at `~/.webmcp-bridge/token`
- Manual “Load unpacked”
- Docs for Claude Code / Cursor / Codex

This is correct for contributors and for Tim’s laptop while the product is young.

```bash
pnpm install && pnpm build
pnpm extension:pack   # → dist-release/webmcp-bridge-chrome-vX.Y.Z.zip
```

### Phase 1 — `npx webmcp-bridge` (highest leverage)

Publish a **user-facing** npm package named exactly `webmcp-bridge`.

Recommended publish graph:

1. `@webmcp-bridge/protocol` (public)
2. `@webmcp-bridge/server` (public, depends on protocol)
3. `webmcp-bridge` (public thin package — the one people `npx`)

`webmcp-bridge` should:

- expose bin `webmcp-bridge` → MCP stdio entrypoint
- pin compatible dependency versions
- print pairing instructions on first run (stderr only — never stdout; stdout is MCP)
- support env overrides: `WEBMCP_BRIDGE_PORT`, `WEBMCP_BRIDGE_TOKEN`, …

Client configs then become identical everywhere:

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

```bash
claude mcp add webmcp -- npx -y webmcp-bridge
```

**Why this phase first:** every MCP client already knows how to spawn stdio servers. One npm name unlocks Claude Code, Cursor, Codex, and Pi at once.

Implementation checklist:

- [ ] Add publishable package `packages/webmcp-bridge` (name: `webmcp-bridge`)
- [ ] Replace `workspace:*` with semver ranges in published artifacts (use `pnpm publish -r` / changesets)
- [ ] Ensure `files` only includes `dist` (no tests, no source maps required)
- [ ] Add `prepublishOnly` build
- [ ] CI: publish on GitHub Release / tag `v*`
- [ ] Verify `npx -y webmcp-bridge@0.1.0` speaks MCP initialize on stdio

### Phase 2 — Extension zip on every GitHub Release

Until the Web Store listing is live, ship a zip:

```text
webmcp-bridge-chrome-v0.1.0.zip
└── manifest.json, background.js, content.js, page-bridge.js, popup/, icons/
```

Users:

1. Download zip from Releases  
2. Unzip  
3. `chrome://extensions` → Load unpacked → that folder  

Automation:

- [x] `pnpm extension:pack` locally  
- [ ] GitHub Action on tag: build + upload zip as release asset  
- [ ] README “Install extension” points at the latest release asset  

Optional nicer path: a tiny landing page (`https://webmcpbridge.dev/install`) with the latest zip + `npx` snippet.

### Phase 3 — Chrome Web Store

This is the real “extremely easy” extension install.

Listing checklist:

- [ ] Privacy policy (localhost-only; no browsing history uploaded; token stays local)
- [ ] Single-purpose description: bridge WebMCP tools to a local MCP server
- [ ] Screenshots of the popup (connected state, tool count, recent calls)
- [ ] Minimal permissions justification (`tabs`, `storage`, `scripting`, host access for http/https pages)
- [ ] Packed CRX via Web Store dashboard (not self-distributed CRX)
- [ ] Update URL / version bumps tied to the same semver as npm when possible

Store listing copy (draft):

> WebMCP Bridge connects websites that expose WebMCP tools to local AI coding clients such as Claude Code, Cursor, and Codex. Tools run in your existing browser tab so sessions and UI stay intact. The companion local server speaks standard MCP over stdio and only listens on localhost.

### Phase 4 — One-click pairing (remove token paste)

Token paste is secure but not delightful. Happy path:

1. User starts `webmcp-bridge` (via MCP client)  
2. Bridge listens on `127.0.0.1:9382` and serves a tiny localhost pairing page / handshake  
3. Extension tries `ws://127.0.0.1:9382` on startup  
4. If unpaired, popup shows **Connect to local bridge**  
5. User confirms once → secret stored in `chrome.storage.local`  

Design constraints (keep security properties):

- Still localhost-only  
- Still require explicit user confirmation in the extension UI  
- Do not accept unauthenticated tool calls  
- Prefer short-lived pairing codes over long-lived world-readable tokens when possible  

Possible UX:

```text
Popup
  ● Bridge found on port 9382
  [ Connect ]
```

Fallback remains: paste token from `~/.webmcp-bridge/token`.

### Phase 5 — Discoverability in agent ecosystems

Once `npx webmcp-bridge` works:

- [ ] Claude Code plugin / marketplace entry (if/when applicable)
- [ ] Cursor MCP directory / docs snippet
- [ ] Codex example config in OpenAI docs-style gists
- [ ] `brew install webmcp-bridge` (optional; npm is enough for a long time)
- [ ] Demo video: visual editor + “change this headline”

---

## Packaging decisions (keep it tiny)

| Decision | Choice | Why |
| --- | --- | --- |
| Public npm name | `webmcp-bridge` | Matches what people type in `npx` |
| Scoped packages | `@webmcp-bridge/*` | Internal / advanced imports |
| Extension distribution | Web Store primary, GitHub zip secondary | Easy + auditable fallback |
| Transport | stdio first; Streamable HTTP later | Matches current coding agents |
| Telemetry | None in v0.x | Trust / auditability |
| Versioning | Shared semver across server + extension when shipping together | Support matrix stays simple |

---

## Suggested release checklist

For each `vX.Y.Z`:

1. `pnpm test && pnpm typecheck && pnpm build`  
2. `pnpm extension:pack`  
3. Publish npm packages (`protocol` → `server` → `webmcp-bridge`)  
4. GitHub Release with notes + chrome zip attached  
5. Upload / submit extension update to Chrome Web Store (once listed)  
6. Smoke: fresh machine, `npx -y webmcp-bridge@X.Y.Z`, install extension, run demo prompt  

---

## Metrics of “easy enough”

We are done with distribution when a friend can:

1. Install the extension from the Store (or unzip a release)  
2. Run `claude mcp add webmcp -- npx -y webmcp-bridge`  
3. Click **Connect** in the popup  
4. Open a WebMCP site and successfully call one tool  

…without reading the monorepo README.

Until then, this repo’s laptop setup guide remains the source of truth.
