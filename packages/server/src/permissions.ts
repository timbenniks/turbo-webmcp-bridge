import type {
  MutatingPermissionMode,
  ToolAnnotations,
} from "@webmcp-bridge/protocol";

/**
 * Annotations are hints. Mutating tools (readOnlyHint !== true) follow
 * the configured mode. "ask" is treated as allow in v0.1 server path
 * because MCP clients own human-in-the-loop confirmation; the extension
 * UI surfaces recent mutating calls.
 */
export function isMutatingAllowed(
  annotations: ToolAnnotations | undefined,
  mode: MutatingPermissionMode,
): { allowed: boolean; reason?: string } {
  const readOnly = annotations?.readOnlyHint === true;
  if (readOnly) return { allowed: true };
  if (mode === "deny") {
    return {
      allowed: false,
      reason: "Mutating WebMCP tools are denied by bridge config",
    };
  }
  // ask + allow both proceed; clients / extension UI keep humans in the loop
  return { allowed: true };
}
