import {
  fromMcpToolName,
  makeToolId,
  toMcpToolName,
  type WebMcpToolDescriptor,
} from "@webmcp-bridge/protocol";

export interface RegistrySnapshot {
  tabId: number | null;
  origin: string | null;
  tools: WebMcpToolDescriptor[];
  updatedAt: number;
}

/**
 * Maps human-friendly MCP names (web.foo) to concrete WebMCP tools
 * from the active browser tab. Invalidated on navigation / toolchange.
 */
export class ToolRegistry {
  #snapshot: RegistrySnapshot = {
    tabId: null,
    origin: null,
    tools: [],
    updatedAt: 0,
  };

  get snapshot(): RegistrySnapshot {
    return this.#snapshot;
  }

  replace(tools: WebMcpToolDescriptor[], tabId: number | null, origin: string | null) {
    this.#snapshot = {
      tabId,
      origin,
      tools: tools.map((t) => ({
        ...t,
        id:
          t.id ||
          makeToolId(t.tabId, t.frameId, t.origin, t.name),
      })),
      updatedAt: Date.now(),
    };
  }

  clear(reason?: string) {
    void reason;
    this.#snapshot = {
      tabId: null,
      origin: null,
      tools: [],
      updatedAt: Date.now(),
    };
  }

  list(): WebMcpToolDescriptor[] {
    return [...this.#snapshot.tools];
  }

  findByMcpName(mcpName: string): WebMcpToolDescriptor | undefined {
    const webName = fromMcpToolName(mcpName);
    if (!webName) return undefined;
    return this.#snapshot.tools.find((t) => t.name === webName);
  }

  findByWebmcpName(name: string): WebMcpToolDescriptor | undefined {
    return this.#snapshot.tools.find((t) => t.name === name);
  }

  findById(id: string): WebMcpToolDescriptor | undefined {
    return this.#snapshot.tools.find((t) => t.id === id);
  }

  toMcpDefinitions(): Array<{
    name: string;
    description: string;
    inputSchema: Record<string, unknown>;
    annotations?: WebMcpToolDescriptor["annotations"];
  }> {
    return this.#snapshot.tools.map((t) => ({
      name: toMcpToolName(t.name),
      description: `[${t.origin}] ${t.description}`,
      inputSchema: normalizeInputSchema(t.inputSchema),
      annotations: {
        ...t.annotations,
        // All WebMCP content is untrusted external content
        openWorldHint: true,
      },
    }));
  }
}

export function normalizeInputSchema(
  schema: unknown,
): Record<string, unknown> {
  if (typeof schema === "string") {
    try {
      const parsed = JSON.parse(schema) as unknown;
      if (parsed && typeof parsed === "object") {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // fall through
    }
  }
  if (schema && typeof schema === "object") {
    return schema as Record<string, unknown>;
  }
  return { type: "object", properties: {} };
}
