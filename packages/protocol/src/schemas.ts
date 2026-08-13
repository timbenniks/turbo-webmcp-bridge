import { z } from "zod";
import { PROTOCOL_VERSION } from "./messages.js";

export const bridgeRequestSchema = z.object({
  id: z.string().min(1),
  type: z.literal("request"),
  method: z.enum([
    "bridge.hello",
    "browser.tabs.list",
    "browser.tab.activate",
    "webmcp.tools.list",
    "webmcp.tools.call",
    "webmcp.context.get",
  ]),
  params: z.unknown().optional(),
});

export const bridgeResponseSchema = z.object({
  id: z.string().min(1),
  type: z.literal("response"),
  result: z.unknown(),
});

export const bridgeErrorSchema = z.object({
  id: z.string().min(1),
  type: z.literal("error"),
  error: z.object({
    code: z.enum([
      "UNAUTHORIZED",
      "NOT_CONNECTED",
      "TAB_NOT_FOUND",
      "FRAME_NOT_FOUND",
      "TOOL_NOT_FOUND",
      "WEBMCP_UNAVAILABLE",
      "EXECUTION_FAILED",
      "PERMISSION_DENIED",
      "INVALID_PARAMS",
      "INTERNAL_ERROR",
      "TIMEOUT",
    ]),
    message: z.string(),
    data: z.unknown().optional(),
  }),
});

export const bridgeEventSchema = z.object({
  type: z.literal("event"),
  event: z.enum([
    "bridge.ready",
    "webmcp.tools.changed",
    "browser.tabs.changed",
    "browser.connection.state",
  ]),
  payload: z.unknown(),
});

export const bridgeMessageSchema = z.discriminatedUnion("type", [
  bridgeRequestSchema,
  bridgeResponseSchema,
  bridgeErrorSchema,
  bridgeEventSchema,
]);

export const helloParamsSchema = z.object({
  protocolVersion: z.number().int().positive(),
  role: z.enum(["extension", "server"]),
  extensionVersion: z.string().optional(),
  token: z.string().min(1),
});

export const toolsListParamsSchema = z.object({
  tabId: z.number().int().optional(),
  activeOnly: z.boolean().optional(),
});

export const toolsCallParamsSchema = z
  .object({
    tabId: z.number().int(),
    frameId: z.number().int().optional(),
    toolId: z.string().optional(),
    tool: z.string().optional(),
    arguments: z.record(z.string(), z.unknown()).optional(),
  })
  .refine((v) => Boolean(v.toolId || v.tool), {
    message: "Either toolId or tool is required",
  });

export const contextGetParamsSchema = z.object({
  tabId: z.number().int().optional(),
});

export const tabActivateParamsSchema = z.object({
  tabId: z.number().int(),
});

export function parseBridgeMessage(raw: unknown) {
  return bridgeMessageSchema.safeParse(raw);
}

export function assertCompatibleProtocol(version: number): boolean {
  return version === PROTOCOL_VERSION;
}
