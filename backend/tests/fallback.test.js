const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const http = require("http");
const createWizardRoutes = require("../src/wizardRoutes");
const { createWizardCache } = require("../src/cache/wizardCache");
const { STATIC_WIZARD_JSX, getStaticFallbackWizard } = require("../src/codegen/staticFallback");

function startTestServer(routes) {
  const app = express();
  app.use(express.json());
  app.use("/api", routes);
  const server = http.createServer(app);
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      resolve({
        url: `http://127.0.0.1:${port}/api`,
        close: () => new Promise((r) => server.close(r)),
      });
    });
  });
}

test("getStaticFallbackWizard compiles cleanly through AST security validator", () => {
  const fb = getStaticFallbackWizard();
  assert.equal(fb.provider, "static-fallback");
  assert.ok(fb.js.includes("Wizard"));
});

test("4-tier fallback ladder serves llm -> cache -> static_fallback -> original_form", async () => {
  const cache = createWizardCache();
  let mode = "llm_ok";

  const mockGenerate = async () => {
    if (mode === "llm_ok") {
      return { code: STATIC_WIZARD_JSX, provider: "groq", model: "test-model", ms: 50 };
    }
    if (mode === "llm_invalid") {
      return { code: "window.location = 'http://evil.com';", provider: "groq", model: "test-model", ms: 20 };
    }
    throw new Error("Simulated LLM network outage");
  };

  const srv = await startTestServer(createWizardRoutes(new Map(), { cache, generate: mockGenerate }));
  const sampleBody = {
    formState: { values: { fullName: "Test User" }, errors: { pan: "Invalid" }, activeFieldId: "pan" },
    trigger: { score: 65, frictionPoint: { fieldId: "pan", points: 4 }, reasons: [] },
  };

  try {
    // 1. Fresh LLM generation -> tier: "llm"
    const res1 = await fetch(`${srv.url}/generate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(sampleBody),
    }).then((r) => r.json());
    assert.equal(res1.ok, true);
    assert.equal(res1.tier, "llm");
    assert.equal(res1.cached, false);

    // 2. Identical request -> tier: "cache"
    const res2 = await fetch(`${srv.url}/generate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(sampleBody),
    }).then((r) => r.json());
    assert.equal(res2.ok, true);
    assert.equal(res2.tier, "cache");
    assert.equal(res2.cached, true);

    // 3. Bypass cache while LLM throws error -> tier: "static_fallback"
    mode = "llm_outage";
    const res3 = await fetch(`${srv.url}/generate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...sampleBody, bypassCache: true }),
    }).then((r) => r.json());
    assert.equal(res3.ok, true);
    assert.equal(res3.tier, "static_fallback");
    assert.equal(res3.provider, "static-fallback");

    // 4. Bypass cache with unsafe LLM code & static fallback disabled -> tier: "original_form" (422)
    mode = "llm_invalid";
    const raw4 = await fetch(`${srv.url}/generate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...sampleBody, bypassCache: true, allowStaticFallback: false }),
    });
    const res4 = await raw4.json();
    assert.equal(raw4.status, 422);
    assert.equal(res4.ok, false);
    assert.equal(res4.tier, "original_form");
  } finally {
    await srv.close();
  }
});