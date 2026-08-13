import assert from "node:assert/strict";
import { test } from "node:test";
import { normalizeInputSchema, ToolRegistry } from "../dist/tool-registry.js";
import { isMutatingAllowed } from "../dist/permissions.js";

test("normalizeInputSchema accepts JSON strings from Chrome", () => {
  const schema = normalizeInputSchema(
    '{"type":"object","properties":{"value":{"type":"string"}}}',
  );
  assert.equal(schema.type, "object");
});

test("registry maps web.* names to descriptors", () => {
  const registry = new ToolRegistry();
  registry.replace(
    [
      {
        id: "1:0:https%3A%2F%2Fexample.com:update_selected_field",
        name: "update_selected_field",
        description: "Update field",
        inputSchema: { type: "object", properties: {} },
        origin: "https://example.com",
        frameId: 0,
        tabId: 1,
      },
    ],
    1,
    "https://example.com",
  );
  const found = registry.findByMcpName("web.update_selected_field");
  assert.equal(found?.name, "update_selected_field");
  assert.equal(registry.toMcpDefinitions()[0]?.name, "web.update_selected_field");
});

test("registry finds tools whose WebMCP names sanitize in toMcpToolName", () => {
  const registry = new ToolRegistry();
  registry.replace(
    [
      {
        id: "1:0:https%3A%2F%2Fexample.com:editor.update",
        name: "editor.update",
        description: "Update editor",
        inputSchema: { type: "object", properties: {} },
        origin: "https://example.com",
        frameId: 0,
        tabId: 1,
      },
    ],
    1,
    "https://example.com",
  );
  const found = registry.findByMcpName("web.editor_update");
  assert.equal(found?.name, "editor.update");
  assert.equal(registry.toMcpDefinitions()[0]?.name, "web.editor_update");
});

test("mutating permission deny mode", () => {
  assert.equal(isMutatingAllowed({ readOnlyHint: true }, "deny").allowed, true);
  assert.equal(isMutatingAllowed({ readOnlyHint: false }, "deny").allowed, false);
  assert.equal(isMutatingAllowed({}, "allow").allowed, true);
});
