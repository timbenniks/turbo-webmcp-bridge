/**
 * Runs in the page MAIN world so it can access document.modelContext.
 * Speaks with the isolated content script via window postMessage.
 */

const CHANNEL = "webmcp-bridge/page";

type PageRequest =
  | { id: string; type: "ping" }
  | { id: string; type: "hasWebmcp" }
  | { id: string; type: "listTools" }
  | {
      id: string;
      type: "callTool";
      name: string;
      arguments?: Record<string, unknown>;
    }
  | { id: string; type: "getContext" };

interface ModelContextLike {
  getTools: (options?: { fromOrigins?: string[] }) => Promise<RegisteredTool[]>;
  executeTool: (
    tool: RegisteredTool,
    inputJson: string,
    options?: { signal?: AbortSignal },
  ) => Promise<unknown>;
  addEventListener: (type: string, listener: EventListener) => void;
  removeEventListener: (type: string, listener: EventListener) => void;
}

interface RegisteredTool {
  name: string;
  description?: string;
  title?: string;
  inputSchema?: unknown;
  origin?: string;
  annotations?: Record<string, unknown>;
  window?: Window;
}

function getModelContext(): ModelContextLike | null {
  const doc = document as Document & { modelContext?: ModelContextLike };
  const nav = navigator as Navigator & { modelContext?: ModelContextLike };
  return doc.modelContext ?? nav.modelContext ?? null;
}

function parseInputSchema(schema: unknown): Record<string, unknown> {
  if (typeof schema === "string") {
    try {
      const parsed = JSON.parse(schema) as unknown;
      if (parsed && typeof parsed === "object") {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // ignore
    }
  }
  if (schema && typeof schema === "object") {
    return schema as Record<string, unknown>;
  }
  return { type: "object", properties: {} };
}

function reply(id: string, result: unknown) {
  window.postMessage({ channel: CHANNEL, direction: "response", id, result }, "*");
}

function replyError(id: string, error: { code: string; message: string }) {
  window.postMessage({ channel: CHANNEL, direction: "error", id, error }, "*");
}

function emit(event: string, payload: unknown) {
  window.postMessage({ channel: CHANNEL, direction: "event", event, payload }, "*");
}

async function handle(req: PageRequest) {
  try {
    switch (req.type) {
      case "ping":
        reply(req.id, { ok: true });
        return;
      case "hasWebmcp": {
        reply(req.id, { webmcp: Boolean(getModelContext()) });
        return;
      }
      case "listTools": {
        const ctx = getModelContext();
        if (!ctx) {
          reply(req.id, { tools: [] });
          return;
        }
        const tools = await ctx.getTools();
        reply(req.id, {
          tools: tools.map((t) => ({
            name: t.name,
            description: t.description ?? "",
            title: t.title,
            inputSchema: parseInputSchema(t.inputSchema),
            origin: t.origin ?? location.origin,
            annotations: t.annotations ?? {},
          })),
        });
        return;
      }
      case "callTool": {
        const ctx = getModelContext();
        if (!ctx?.executeTool) {
          replyError(req.id, {
            code: "WEBMCP_UNAVAILABLE",
            message: "document.modelContext is not available on this page",
          });
          return;
        }
        const tools = await ctx.getTools();
        const tool = tools.find((t) => t.name === req.name);
        if (!tool) {
          replyError(req.id, {
            code: "TOOL_NOT_FOUND",
            message: `WebMCP tool not found: ${req.name}`,
          });
          return;
        }
        const inputJson = JSON.stringify(req.arguments ?? {});
        const result = await ctx.executeTool(tool, inputJson);
        reply(req.id, {
          result,
          origin: tool.origin ?? location.origin,
          tool: tool.name,
        });
        return;
      }
      case "getContext": {
        const ctx = getModelContext();
        let selection: unknown = null;
        let tools: unknown[] = [];
        if (ctx) {
          tools = await ctx.getTools();
          // Convention: if the page exposes get_visual_editor_context, call it
          const contextTool = (tools as RegisteredTool[]).find(
            (t) =>
              t.name === "get_visual_editor_context" ||
              t.name === "get_selected_entry" ||
              t.name === "get_editor_context",
          );
          if (contextTool && ctx.executeTool) {
            try {
              const raw = await ctx.executeTool(contextTool, "{}");
              selection =
                typeof raw === "string"
                  ? (() => {
                      try {
                        return JSON.parse(raw);
                      } catch {
                        return { raw };
                      }
                    })()
                  : raw;
            } catch {
              selection = null;
            }
          }
        }
        reply(req.id, {
          url: location.href,
          title: document.title,
          origin: location.origin,
          webmcp: Boolean(ctx),
          selection,
          toolCount: tools.length,
        });
        return;
      }
      default:
        replyError((req as PageRequest).id, {
          code: "INVALID_PARAMS",
          message: "Unknown page bridge request",
        });
    }
  } catch (err) {
    replyError(req.id, {
      code: "EXECUTION_FAILED",
      message: err instanceof Error ? err.message : String(err),
    });
  }
}

window.addEventListener("message", (event) => {
  if (event.source !== window) return;
  const data = event.data;
  if (!data || data.channel !== CHANNEL || data.direction !== "request") return;
  void handle(data as PageRequest);
});

function watchToolChanges() {
  const ctx = getModelContext();
  if (!ctx?.addEventListener) return;
  ctx.addEventListener("toolchange", () => {
    emit("toolchange", { href: location.href, origin: location.origin });
  });
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", () => watchToolChanges(), {
    once: true,
  });
} else {
  watchToolChanges();
}

// Also retry shortly after load — pages often register tools async
setTimeout(() => watchToolChanges(), 500);
setTimeout(() => watchToolChanges(), 2000);

emit("ready", { href: location.href, origin: location.origin });
