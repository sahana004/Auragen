// HTTP routes that hand compiled wizard code to the browser.
//   GET  /api/sample-wizard   compiles a saved component (no AI call, instant)
//   GET  /api/cache/stats     returns LRU cache hit/miss statistics
//   GET  /api/latency         returns recent stage-by-stage latency measurements
//   POST /api/prewarm         pre-generates wizards for common high-friction fields
//   POST /api/generate        returns cached wizard if available, else asks LLM + validates + compiles

const express = require("express");
const fs = require("fs");
const path = require("path");
const { compileWizard } = require("./security/compile");
const { generateValidatedWizard } = require("./codegen/agent");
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

function createWizardRoutes(sessions = new Map(), { cache = defaultWizardCache } = {}) {
  const router = express.Router();
  const latencyLog = [];

  function recordLatency(entry) {
    latencyLog.push({ at: new Date().toISOString(), ...entry });
    if (latencyLog.length > 50) latencyLog.shift();
    console.log(
      `[LATENCY] cached=${entry.cached} model=${entry.model} total=${entry.totalMs}ms ` +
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

  router.post("/prewarm", async (req, res) => {
    const fields = Array.isArray(req.body?.fields) ? req.body.fields : undefined;
    const modelOverride = req.body?.model || process.env.GROQ_FAST_MODEL || null;
    const results = await prewarmCommonFriction({ fields, cache, modelOverride });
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
    } = req.body || {};
    let session = null;

    try {
      const ctxStart = Date.now();
      let input = { schema: loanFormSchema, values, friction };

      if (sessionId) {
        session = sessions.get(sessionId);
        if (!session) {
          return res.status(404).json({ ok: false, error: "Active session not found" });
        }
        if (!session.lastContext) {
          return res.status(400).json({ ok: false, error: "No friction trigger recorded for this session yet" });
        }
        if (session.generating) {
          return res.status(409).json({ ok: false, error: "Wizard generation already in progress" });
        }
        session.generating = true;
        input = { schema: loanFormSchema, context: session.lastContext };
      } else if (formState) {
        const clean = cleanFormState(formState);
        if (!clean) return res.status(400).json({ ok: false, error: "formState is not valid" });
        input = { schema: loanFormSchema, context: buildContext({ formState: clean, trigger }) };
      }
      const contextMs = Date.now() - ctxStart;

      const cacheStart = Date.now();
      const cacheKey = buildCacheKey({ context: input.context, friction: input.friction });
      if (!bypassCache) {
        const hit = cache.get(cacheKey);
        const cacheMs = Date.now() - cacheStart;
        if (hit) {
          const totalMs = Math.max(1, Date.now() - reqStart);
          const timings = {
            contextMs,
            cacheMs,
            llmMs: 0,
            validateCompileMs: 0,
            totalMs,
          };
          recordLatency({ cached: true, model: hit.model, ...timings });
          return res.json({
            ok: true,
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

      const modelOverride =
        model || (fast ? process.env.GROQ_FAST_MODEL || "openai/gpt-oss-20b" : null);

      const result = await generateValidatedWizard({ ...input, modelOverride });
      if (!result.ok) {
        return res.status(422).json({
          ok: false,
          error: `No safe wizard after ${result.attempts} attempts`,
          attempts: result.attempts,
          timings: {
            contextMs,
            cacheMs,
            llmMs: result.timings?.llmMs || 0,
            validateCompileMs: result.timings?.validateCompileMs || 0,
            totalMs: Date.now() - reqStart,
          },
          violations: result.problems.map((message) => ({ rule: "retry", message })),
        });
      }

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
      recordLatency({ cached: false, model: result.model, ...timings });

      res.json({
        ok: true,
        js: result.js,
        provider: result.provider,
        model: result.model,
        ms: totalMs,
        attempts: result.attempts,
        cached: false,
        timings,
      });
    } catch (err) {
      res.status(500).json({ ok: false, error: String(err.message || err).split("\n")[0] });
    } finally {
      if (session) session.generating = false;
    }
  });

  return router;
}

module.exports = createWizardRoutes;