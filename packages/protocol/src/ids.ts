/**
 * Build a stable internal tool identity.
 * Format: tabId:frameId:urlencoded(origin):toolName
 */
export function makeToolId(
  tabId: number,
  frameId: number,
  origin: string,
  toolName: string,
): string {
  return `${tabId}:${frameId}:${encodeURIComponent(origin)}:${toolName}`;
}

export function parseToolId(id: string): {
  tabId: number;
  frameId: number;
  origin: string;
  toolName: string;
} | null {
  const parts = id.split(":");
  if (parts.length < 4) return null;
  const tabId = Number(parts[0]);
  const frameId = Number(parts[1]);
  if (!Number.isFinite(tabId) || !Number.isFinite(frameId)) return null;
  const toolName = parts[parts.length - 1]!;
  const originEncoded = parts.slice(2, -1).join(":");
  try {
    return {
      tabId,
      frameId,
      origin: decodeURIComponent(originEncoded),
      toolName,
    };
  } catch {
    return null;
  }
}

/** MCP-facing dynamic tool name: web.<webmcpName> */
export function toMcpToolName(webmcpName: string): string {
  const safe = webmcpName.replace(/[^a-zA-Z0-9_-]/g, "_");
  return `web.${safe}`;
}

export function fromMcpToolName(mcpName: string): string | null {
  if (!mcpName.startsWith("web.")) return null;
  return mcpName.slice(4);
}

export function originFromUrl(url: string | undefined | null): string | null {
  if (!url) return null;
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}
