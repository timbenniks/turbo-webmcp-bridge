# `webmcp-bridge` (npm)

This is the **user-facing** package people will run as:

```bash
npx -y webmcp-bridge
```

It is a thin bin wrapper around `@webmcp-bridge/server`.

## Local monorepo use

```bash
pnpm build
pnpm --filter webmcp-bridge start
# or:
node packages/webmcp-bridge/bin.js
```

## Publishing (see docs/distribution.md)

Before the first public release:

1. Publish `@webmcp-bridge/protocol`
2. Publish `@webmcp-bridge/server` (with a real semver dep on protocol, not `workspace:*`)
3. Publish `webmcp-bridge` with a real semver dep on `@webmcp-bridge/server`

Until then, point MCP clients at:

```bash
node /path/to/turbo-webmcp-bridge/packages/server/dist/cli.js
```
