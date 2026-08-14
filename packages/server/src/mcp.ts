import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  type CallToolResult,
} from "@modelcontextprotocol/sdk/types.js";
import {
  fromMcpToolName,
  toMcpToolName,
  type WebMcpToolDescriptor,
} from "@webmcp-bridge/protocol";
import type { BridgeConfig } from "./config.js";
import { BrowserConnectionManager } from "./browser-connection.js";
import { isMutatingAllowed } from "./permissions.js";
import { normalizeInputSchema, ToolRegistry } from "./tool-registry.js";

const STABLE_TOOLS = [
  {
    name: "browser_list_tabs",
    description:
      "List open Chrome tabs visible to WebMCP Bridge, including whether each tab exposes WebMCP tools and which tab is pinned as the agent target. Prefer the pinned target (or focused tab when none is pinned).",
    inputSchema: {
      type: "object" as const,
      properties: {},
    },
  },
  {
    name: "browser_get_context",
    description:
      "Get context for the target (or specified) browser tab: URL, title, origin, WebMCP availability, and selection context when the page exposes it. Defaults to the pinned tab when set.",
    inputSchema: {
      type: "object" as const,
      properties: {
        tabId: {
          type: "number",
          description: "Optional Chrome tab id. Defaults to the pinned target tab, or the focused tab when none is pinned.",
        },
      },
    },
  },
  {
    name: "webmcp_list_tools",
    description:
      "List WebMCP tools exposed by the target browser tab (or a specific tab). Defaults to the pinned tab when set. Prefer dynamic web.* tools when available.",
    inputSchema: {
      type: "object" as const,
      properties: {
        tabId: {
          type: "number",
          description: "Optional Chrome tab id. Defaults to the pinned target tab, or the focused tab when none is pinned.",
        },
      },
    },
  },
  {
    name: "webmcp_call_tool",
    description:
      "Invoke a WebMCP tool in a specific browser tab. Execution happens in the real page with the user's session. Prefer dynamic web.* tools when the client supports list_changed.",
    inputSchema: {
      type: "object" as const,
      properties: {
        tabId: {
          type: "number",
          description: "Chrome tab id that owns the tool.",
        },
        tool: {
          type: "string",
          description: "WebMCP tool name (e.g. update_selected_field).",
        },
        toolId: {
          type: "string",
          description: "Internal tool id from webmcp_list_tools (optional).",
        },
        frameId: {
          type: "number",
          description: "Frame id if known (defaults to tool's frame).",
        },
        arguments: {
          type: "object",
          description: "JSON arguments for the WebMCP tool.",
          additionalProperties: true,
        },
      },
      required: ["tabId"],
    },
  },
] as const;

function textResult(data: unknown, isError = false): CallToolResult {
  const text =
    typeof data === "string" ? data : JSON.stringify(data, null, 2);
  return {
    content: [{ type: "text", text }],
    isError,
  };
}

export class WebMcpBridgeMcpServer {
  readonly server: Server;
  readonly connection: BrowserConnectionManager;
  readonly registry: ToolRegistry;
  readonly #config: BridgeConfig;
  #refreshing = false;
  #refreshQueued = false;
  #hubError: Error | null = null;

  constructor(config: BridgeConfig) {
    this.#config = config;
    this.connection = new BrowserConnectionManager(config);
    this.registry = new ToolRegistry();

    this.server = new Server(
      {
        name: "webmcp-bridge",
        version: "0.1.0",
      },
      {
        capabilities: {
          tools: {
            listChanged: true,
          },
        },
      },
    );

    this.#registerHandlers();
    this.#wireBrowserEvents();
  }

  #registerHandlers() {
    this.server.setRequestHandler(ListToolsRequestSchema, async () => {
      await this.#ensureRegistryFresh();
      const dynamic = this.registry.toMcpDefinitions();
      return {
        tools: [
          ...STABLE_TOOLS.map((t) => ({
            name: t.name,
            description: t.description,
            inputSchema: t.inputSchema,
          })),
          ...dynamic.map((t) => ({
            name: t.name,
            description: t.description,
            inputSchema: t.inputSchema,
            ...(t.annotations
              ? {
                  annotations: {
                    readOnlyHint: t.annotations.readOnlyHint,
                    destructiveHint: t.annotations.destructiveHint,
                    idempotentHint: t.annotations.idempotentHint,
                    openWorldHint: t.annotations.openWorldHint ?? true,
                  },
                }
              : {}),
          })),
        ],
      };
    });

    this.server.setRequestHandler(CallToolRequestSchema, async (request) => {
      const { name, arguments: args } = request.params;
      try {
        if (name === "browser_list_tabs") {
          return await this.#handleListTabs();
        }
        if (name === "browser_get_context") {
          return await this.#handleGetContext(args as { tabId?: number });
        }
        if (name === "webmcp_list_tools") {
          return await this.#handleListWebmcpTools(args as { tabId?: number });
        }
        if (name === "webmcp_call_tool") {
          return await this.#handleCallWebmcpTool(
            args as {
              tabId: number;
              tool?: string;
              toolId?: string;
              frameId?: number;
              arguments?: Record<string, unknown>;
            },
          );
        }

        // Dynamic web.* tools from the active tab
        if (name.startsWith("web.")) {
          return await this.#handleDynamicTool(
            name,
            (args ?? {}) as Record<string, unknown>,
          );
        }

        return textResult({ error: `Unknown tool: ${name}` }, true);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        const code =
          err && typeof err === "object" && "code" in err
            ? String((err as { code: unknown }).code)
            : undefined;
        return textResult({ error: message, code }, true);
      }
    });
  }

  #wireBrowserEvents() {
    this.connection.on("connected", () => {
      void this.#refreshRegistry("refresh");
    });

    this.connection.on("disconnected", () => {
      this.registry.clear("disconnected");
      void this.#notifyToolsChanged();
    });

    this.connection.on("toolsChanged", (payload) => {
      void this.#refreshRegistry(payload.reason);
    });

    this.connection.on("tabsChanged", () => {
      void this.#refreshRegistry("refresh");
    });
  }

  async #ensureRegistryFresh() {
    if (!this.connection.isConnected) return;
    if (this.registry.snapshot.tools.length > 0) return;
    await this.#refreshRegistry("refresh");
  }

  async #refreshRegistry(reason: string) {
    if (this.#refreshing) {
      this.#refreshQueued = true;
      return;
    }
    this.#refreshing = true;
    try {
      do {
        this.#refreshQueued = false;
        try {
          if (!this.connection.isConnected) {
            this.registry.clear(reason);
            await this.#notifyToolsChanged();
          } else {
            const listed = await this.connection.listTools({ activeOnly: true });
            if (this.#refreshQueued) continue;
            const origin = listed.tools[0]?.origin ?? null;
            this.registry.replace(listed.tools, listed.tabId, origin);
            await this.#notifyToolsChanged();
          }
        } catch {
          if (this.#refreshQueued) continue;
          this.registry.clear(reason);
          await this.#notifyToolsChanged();
        }
      } while (this.#refreshQueued);
    } finally {
      this.#refreshing = false;
    }
  }

  async #notifyToolsChanged() {
    try {
      await this.server.sendToolListChanged();
    } catch {
      // Client may not be connected yet (stdio handshake)
    }
  }

  async #handleListTabs() {
    this.#assertConnected();
    const result = await this.connection.listTabs();
    return textResult(result);
  }

  async #handleGetContext(args: { tabId?: number }) {
    this.#assertConnected();
    const result = await this.connection.getContext({ tabId: args.tabId });
    return textResult(result);
  }

  async #handleListWebmcpTools(args: { tabId?: number }) {
    this.#assertConnected();
    const result = await this.connection.listTools({
      tabId: args.tabId,
      activeOnly: args.tabId === undefined,
    });
    if (args.tabId === undefined || args.tabId === result.tabId) {
      this.registry.replace(
        result.tools,
        result.tabId,
        result.tools[0]?.origin ?? null,
      );
    }
    return textResult({
      tabId: result.tabId,
      tools: result.tools.map((t) => ({
        ...t,
        mcpName: toMcpToolName(t.name),
      })),
    });
  }

  async #handleCallWebmcpTool(args: {
    tabId: number;
    tool?: string;
    toolId?: string;
    frameId?: number;
    arguments?: Record<string, unknown>;
  }) {
    this.#assertConnected();
    if (!args.tool && !args.toolId) {
      return textResult({ error: "Either tool or toolId is required" }, true);
    }

    // Guard: refuse silently redirecting to a different tab than mapped
    const mapped = args.toolId
      ? this.registry.findById(args.toolId)
      : args.tool
        ? this.registry.findByWebmcpName(args.tool)
        : undefined;

    if (mapped && mapped.tabId !== args.tabId) {
      return textResult(
        {
          error:
            "Tool tabId does not match the registered tool. Refusing to redirect the call.",
          registeredTabId: mapped.tabId,
          requestedTabId: args.tabId,
        },
        true,
      );
    }

    const annotations = mapped?.annotations;
    const permission = isMutatingAllowed(
      annotations,
      this.#config.mutatingPermissionMode,
    );
    if (!permission.allowed) {
      return textResult({ error: permission.reason }, true);
    }

    const result = await this.connection.callTool({
      tabId: args.tabId,
      frameId: args.frameId ?? mapped?.frameId,
      toolId: args.toolId,
      tool: args.tool,
      arguments: args.arguments ?? {},
    });

    return textResult({
      ...result,
      // Provenance: tool results originate from untrusted webpage content
      _meta: {
        untrusted: true,
        origin: result.origin,
        source: "webmcp",
      },
    });
  }

  async #handleDynamicTool(
    mcpName: string,
    args: Record<string, unknown>,
  ): Promise<CallToolResult> {
    this.#assertConnected();
    await this.#ensureRegistryFresh();

    const tool = this.registry.findByMcpName(mcpName);
    if (!tool) {
      const webName = fromMcpToolName(mcpName);
      return textResult(
        {
          error: `Tool ${mcpName} is not available on the target tab`,
          webmcpName: webName,
          activeTabId: this.registry.snapshot.tabId,
          available: this.registry.list().map((t) => toMcpToolName(t.name)),
        },
        true,
      );
    }

    return this.#invokeDescriptor(tool, args);
  }

  async #invokeDescriptor(
    tool: WebMcpToolDescriptor,
    args: Record<string, unknown>,
  ): Promise<CallToolResult> {
    const permission = isMutatingAllowed(
      tool.annotations,
      this.#config.mutatingPermissionMode,
    );
    if (!permission.allowed) {
      return textResult({ error: permission.reason }, true);
    }

    // Always use the registry's tabId — never allow silent redirect
    const result = await this.connection.callTool({
      tabId: tool.tabId,
      frameId: tool.frameId,
      toolId: tool.id,
      tool: tool.name,
      arguments: args,
    });

    return textResult({
      ...result,
      _meta: {
        untrusted: true,
        origin: tool.origin,
        source: "webmcp",
        mcpName: toMcpToolName(tool.name),
      },
    });
  }

  #assertConnected() {
    if (this.#hubError) {
      throw Object.assign(new Error(this.#hubError.message), {
        code: "HUB_UNAVAILABLE",
      });
    }
    if (!this.connection.isConnected) {
      throw Object.assign(
        new Error(
          "Chrome extension is not connected. Open the WebMCP Bridge extension popup and confirm pairing.",
        ),
        { code: "NOT_CONNECTED" },
      );
    }
  }

  async start(): Promise<void> {
    // Piped stdin = an MCP client (Cursor, Claude Code, …) owns this process.
    // Bind stdio first so a busy hub port cannot kill tool discovery.
    const piped = process.stdin.isTTY !== true;
    if (piped) {
      await this.#connectStdio();
      try {
        await this.connection.start();
        this.#hubError = null;
      } catch (err) {
        this.#hubError = err instanceof Error ? err : new Error(String(err));
        process.stderr.write(
          `[webmcp-bridge] hub unavailable: ${this.#hubError.message}\n`,
        );
      }
      return;
    }

    await this.connection.start();
    await this.#connectStdio();
  }

  async #connectStdio() {
    const transport = new StdioServerTransport();
    await this.server.connect(transport);
    process.stderr.write("[webmcp-bridge] MCP stdio transport ready\n");
  }
}

export { normalizeInputSchema };
