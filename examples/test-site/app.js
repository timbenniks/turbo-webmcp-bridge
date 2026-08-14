const state = {
  entryId: "homepage",
  contentType: "page",
  locale: "en-us",
  previewUrl: location.href,
  fields: {
    "hero.eyebrow": "Demo",
    "hero.headline": "Building something small",
    "hero.subcopy": "A playground for WebMCP tools.",
  },
  selectedField: "hero.headline",
};

const els = {
  eyebrow: document.getElementById("eyebrow"),
  headline: document.getElementById("headline"),
  subcopy: document.getElementById("subcopy"),
  status: document.getElementById("status"),
  btnEyebrow: document.getElementById("btn-eyebrow"),
  btnHeadline: document.getElementById("btn-headline"),
  btnSubcopy: document.getElementById("btn-subcopy"),
};

function render() {
  els.eyebrow.textContent = state.fields["hero.eyebrow"];
  els.headline.textContent = state.fields["hero.headline"];
  els.subcopy.textContent = state.fields["hero.subcopy"];
  els.btnEyebrow.textContent = state.fields["hero.eyebrow"];
  els.btnHeadline.textContent = state.fields["hero.headline"];
  els.btnSubcopy.textContent = state.fields["hero.subcopy"];

  for (const node of [els.eyebrow, els.headline, els.subcopy]) {
    node.classList.remove("is-selected");
  }
  const map = {
    "hero.eyebrow": els.eyebrow,
    "hero.headline": els.headline,
    "hero.subcopy": els.subcopy,
  };
  map[state.selectedField]?.classList.add("is-selected");

  for (const btn of document.querySelectorAll(".field-btn")) {
    btn.setAttribute(
      "aria-pressed",
      btn.dataset.field === state.selectedField ? "true" : "false",
    );
  }
}

function selectField(fieldPath) {
  state.selectedField = fieldPath;
  render();
}

for (const btn of document.querySelectorAll(".field-btn")) {
  btn.addEventListener("click", () => selectField(btn.dataset.field));
}

function getModelContext() {
  return document.modelContext ?? navigator.modelContext ?? null;
}

async function registerTools() {
  const ctx = getModelContext();
  if (!ctx?.registerTool) {
    els.status.textContent = "WebMCP unavailable — enable #enable-webmcp-testing";
    els.status.classList.remove("ok");
    return;
  }

  // Clear prior registrations by using abort controllers held on window
  if (window.__webmcpAbort) window.__webmcpAbort.abort();
  window.__webmcpAbort = new AbortController();
  const { signal } = window.__webmcpAbort;

  await ctx.registerTool(
    {
      name: "get_visual_editor_context",
      description:
        "Return the currently selected visual editor field and entry metadata.",
      inputSchema: { type: "object", properties: {} },
      annotations: { readOnlyHint: true },
      execute: async () => ({
        entryId: state.entryId,
        contentType: state.contentType,
        fieldPath: state.selectedField,
        locale: state.locale,
        previewUrl: state.previewUrl,
        label: labelFor(state.selectedField),
        value: state.fields[state.selectedField],
      }),
    },
    { signal },
  );

  await ctx.registerTool(
    {
      name: "update_selected_field",
      description:
        "Update the currently selected visual editor field. Pass { value: string }.",
      inputSchema: {
        type: "object",
        properties: {
          value: { type: "string", description: "New field value" },
        },
        required: ["value"],
      },
      annotations: { readOnlyHint: false },
      execute: async ({ value }) => {
        if (typeof value !== "string") {
          throw new Error("value must be a string");
        }
        state.fields[state.selectedField] = value;
        render();
        return {
          ok: true,
          fieldPath: state.selectedField,
          value,
        };
      },
    },
    { signal },
  );

  await ctx.registerTool(
    {
      name: "list_editable_fields",
      description: "List editable fields on the current entry.",
      inputSchema: { type: "object", properties: {} },
      annotations: { readOnlyHint: true },
      execute: async () =>
        Object.entries(state.fields).map(([fieldPath, value]) => ({
          fieldPath,
          value,
          selected: fieldPath === state.selectedField,
          label: labelFor(fieldPath),
        })),
    },
    { signal },
  );

  els.status.textContent = "WebMCP tools registered";
  els.status.classList.add("ok");
}

function labelFor(fieldPath) {
  return (
    {
      "hero.eyebrow": "Hero eyebrow",
      "hero.headline": "Hero headline",
      "hero.subcopy": "Hero subcopy",
    }[fieldPath] ?? fieldPath
  );
}

render();
void registerTools();
// Pages often need a moment after flag-enabled APIs appear
setTimeout(() => void registerTools(), 500);
