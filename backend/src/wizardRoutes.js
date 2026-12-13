// HTTP routes that hand compiled wizard code to the browser.
//   GET  /api/sample-wizard   compiles a saved component (no AI call, instant)
//   GET  /api/cache/stats     returns LRU cache hit/miss statistics
//   GET  /api/latency         returns recent stage-by-stage latency measurements
//   GET  /api/providers       checks active provider & local Ollama reachability
//   POST /api/prewarm         pre-generates wizards for common high-friction fields
//   POST /api/generate        4-tier ladder: cache -> LLM with retries -> static fallback wizard -> original form

const express = require("express");
const fs = require("fs");
const path = require("path");
const { compileWizard } = require("./security/compile");
const { generateValidatedWizard } = require("./codegen/agent");
const { getStaticFallbackWizard } = require("./codegen/staticFallback");
const { loanFormSchema } = require("./codegen/loanFormSchema");
const { buildContext, cleanFormState } = require("./context");
const { buildCacheKey, defaultWizardCache } = require("./cache/wizardCache");
const { prewarmCommonFriction } = require("./cache/prewarm");

const backendRoot = path.join(__dirname, "..");

function savedWizardFiles() {
  const files = [path.join(backendRoot, "generated", "wizard.jsx")];
  const dir = path.join(backendRoot, "results", "audit-samples");
  if (fs.existsSync(dir)) {
    fs.readdirSync(dir)
      .filter((f) => f.endsWith(".jsx"))
      .sort()
      .forEach((f) => files.push(path.join(dir, f)));
  }
  return files.filter((f) => fs.existsSync(f));
}

async function checkOllamaStatus() {
  const baseUrl = process.env.OLLAMA_BASE_URL || "http://localhost:11434";
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1500);
    const res = await fetch(`${baseUrl}/api/tags`, { signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) return { reachable: false, baseUrl, models: [] };
    const data = await res.json();
    const models = Array.isArray(data.models) ? data.models.map((m) => m.name) : [];
    return { reachable: true, baseUrl, models };
  } catch {
    return { reachable: false, baseUrl, models: [] };
  }
}

function createWizardRoutes(
  sessions = new Map(),
  { cache = defaultWizardCache, generate = undefined } = {}
) {
  const router = express.Router();
  const latencyLog = [];

  function recordLatency(entry) {
    latencyLog.push({ at: new Date().toISOString(), ...entry });
    if (latencyLog.length > 50) latencyLog.shift();
    console.log(
      `[LATENCY] tier=${entry.tier} cached=${entry.cached} model=${entry.model} total=${entry.totalMs}ms ` +
        `(context=${entry.contextMs}ms, cache=${entry.cacheMs}ms, llm=${entry.llmMs}ms, validate+compile=${entry.validateCompileMs}ms)`
    );
  }

  router.get("/sample-wizard", (req, res) => {
    for (const file of savedWizardFiles()) {
      const result = compileWizard(fs.readFileSync(file, "utf8"));
      if (result.ok) {
        return res.json({
          ok: true,
          js: result.js,
          source: path.relative(backendRoot, file).replace(/\\/g, "/"),
        });
      }
    }
    res.status(404).json({ ok: false, error: "No valid saved wizard found. Run: node scripts/generate.js" });
  });

  router.get("/cache/stats", (req, res) => {
    res.json({ ok: true, cache: cache.stats() });
  });

  router.get("/latency", (req, res) => {
    res.json({ ok: true, recent: latencyLog });
  });

  router.get("/providers", async (req, res) => {
    const ollama = await checkOllamaStatus();
    res.json({
      ok: true,
      activeProvider: process.env.LLM_PROVIDER || "auto",
      groqConfigured: Boolean((process.env.GROQ_API_KEY || "").startsWith("gsk_")),
      groqModel: process.env.GROQ_MODEL || "openai/gpt-oss-120b",
      groqFastModel: process.env.GROQ_FAST_MODEL || "openai/gpt-oss-20b",
      ollama,
    });
  });

  router.post("/prewarm", async (req, res) => {
    const fields = Array.isArray(req.body?.fields) ? req.body.fields : undefined;
    const modelOverride = req.body?.model || process.env.GROQ_FAST_MODEL || null;
    const results = await prewarmCommonFriction({ fields, cache, modelOverride, generate });
    res.json({ ok: true, results, cache: cache.stats() });
  });

  router.post("/generate", async (req, res) => {
    const reqStart = Date.now();
    const {
      sessionId = null,
      formState = null,
      trigger = null,
      values = {},
      friction = null,
      bypassCache = false,
      fast = false,
      model = null,
      allowStaticFallback = true,
    } = req.body || {};
    let session = null;

    try {
      const ctxStart = Date.now();
      let input = { schema: loanFormSchema, values, friction };

      if (sessionId) {
        session = sessions.get(sessionId);
        if (!session) {
          return res.status(404).json({ ok: false, error: "Active session not found", tier: "original_form" });
        }
        if (!session.lastContext) {
          return res
            .status(400)
            .json({ ok: false, error: "No friction trigger recorded for this session yet", tier: "original_form" });
        }
        if (session.generating) {
          return res.status(409).json({ ok: false, error: "Wizard generation already in progress" });
        }
        session.generating = true;
        input = { schema: loanFormSchema, context: session.lastContext };
      } else if (formState) {
        const clean = cleanFormState(formState);
        if (!clean) return res.status(400).json({ ok: false, error: "formState is not valid", tier: "original_form" });
        input = { schema: loanFormSchema, context: buildContext({ formState: clean, trigger }) };
      }
      const contextMs = Date.now() - ctxStart;

      // Tier 1: LRU Cache hit
      const cacheStart = Date.now();
      const cacheKey = buildCacheKey({ context: input.context, friction: input.friction });
      if (!bypassCache) {
        const hit = cache.get(cacheKey);
        const cacheMs = Date.now() - cacheStart;
        if (hit) {
          const totalMs = Math.max(1, Date.now() - reqStart);
          const timings = { contextMs, cacheMs, llmMs: 0, validateCompileMs: 0, totalMs };
          recordLatency({ tier: "cache", cached: true, model: hit.model, ...timings });
          return res.json({
            ok: true,
            tier: "cache",
            js: hit.js,
            provider: hit.provider,
            model: hit.model,
            ms: totalMs,
            attempts: 0,
            cached: true,
            timings,
          });
        }
      }
      const cacheMs = Date.now() - cacheStart;

      // Tier 2: Fresh LLM generation with retry loop
      const modelOverride =
        model || (fast ? process.env.GROQ_FAST_MODEL || "openai/gpt-oss-20b" : null);

      let result = null;
      let llmFailureReason = null;

      try {
        result = await generateValidatedWizard({
          ...input,
          modelOverride,
          ...(generate ? { generate } : {}),
        });
        if (!result.ok) {
          llmFailureReason = `No safe wizard after ${result.attempts} attempts`;
        }
      } catch (err) {
        llmFailureReason = String(err.message || err).split("\n")[0];
      }

      if (result && result.ok) {
        cache.set(cacheKey, {
          js: result.js,
          provider: result.provider,
          model: result.model,
          attempts: result.attempts,
        });

        const totalMs = Date.now() - reqStart;
        const timings = {
          contextMs,
          cacheMs,
          llmMs: result.timings?.llmMs || result.ms,
          validateCompileMs: result.timings?.validateCompileMs || 0,
          totalMs,
        };
        recordLatency({ tier: "llm", cached: false, model: result.model, ...timings });

        return res.json({
          ok: true,
          tier: "llm",
          js: result.js,
          provider: result.provider,
          model: result.model,
          ms: totalMs,
          attempts: result.attempts,
          cached: false,
          timings,
        });
      }

      // Tier 3: Hand-written AST-validated static fallback wizard
      if (allowStaticFallback) {
        try {
          const fb = getStaticFallbackWizard();
          const totalMs = Math.max(1, Date.now() - reqStart);
          const timings = {
            contextMs,
            cacheMs,
            llmMs: result?.timings?.llmMs || 0,
            validateCompileMs: result?.timings?.validateCompileMs || 0,
            totalMs,
          };
          recordLatency({ tier: "static_fallback", cached: false, model: fb.model, ...timings });

          return res.json({
            ok: true,
            tier: "static_fallback",
            fallbackReason: llmFailureReason,
            js: fb.js,
            provider: fb.provider,
            model: fb.model,
            ms: totalMs,
            attempts: result?.attempts || 0,
            cached: false,
            timings,
          });
        } catch (fbErr) {
          llmFailureReason = `${llmFailureReason}; static fallback failed: ${fbErr.message}`;
        }
      }

      // Tier 4: Original form preserved (422 tells browser to keep standard form)
      return res.status(422).json({
        ok: false,
        tier: "original_form",
        error: llmFailureReason || "Wizard generation failed",
        attempts: result?.attempts || 0,
        violations: (result?.problems || []).map((message) => ({ rule: "retry", message })),
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        tier: "original_form",
        error: String(err.message || err).split("\n")[0],
      });
    } finally {
      if (session) session.generating = false;
    }
  });

  return router;
}

module.exports = createWizardRoutes;