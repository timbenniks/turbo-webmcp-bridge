import assert from "node:assert/strict";
import { test } from "node:test";
import {
  makeToolId,
  parseToolId,
  toMcpToolName,
  fromMcpToolName,
  parseBridgeMessage,
  PROTOCOL_VERSION,
} from "../dist/index.js";

test("tool id round-trip preserves origin with special chars", () => {
  const id = makeToolId(
    128,
    0,
    "https://timbenniks.com",
    "update_selected_field",
  );
  const parsed = parseToolId(id);
  assert.deepEqual(parsed, {
    tabId: 128,
    frameId: 0,
    origin: "https://timbenniks.com",
    toolName: "update_selected_field",
  });
});

test("mcp name mapping", () => {
  assert.equal(toMcpToolName("update_selected_field"), "web.update_selected_field");
  assert.equal(fromMcpToolName("web.update_selected_field"), "update_selected_field");
  assert.equal(fromMcpToolName("browser_list_tabs"), null);
});

test("parses bridge request messages", () => {
  const result = parseBridgeMessage({
    id: "1",
    type: "request",
    method: "webmcp.tools.list",
    params: { tabId: 1 },
  });
  assert.equal(result.success, true);
  assert.equal(PROTOCOL_VERSION, 1);
});
