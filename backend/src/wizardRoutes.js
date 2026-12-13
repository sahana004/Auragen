// HTTP routes that hand compiled wizard code to the browser.
//   GET  /api/sample-wizard   compiles a saved component (no AI call, instant)
//   GET  /api/cache/stats     returns LRU cache hit/miss statistics
//   POST /api/generate        returns cached wizard if available, else asks LLM + validates + compiles

const express = require("express");
const fs = require("fs");
const path = require("path");
const { compileWizard } = require("./security/compile");
const { generateValidatedWizard } = require("./codegen/agent");
const { loanFormSchema } = require("./codegen/loanFormSchema");
const { buildContext, cleanFormState } = require("./context");
const { buildCacheKey, defaultWizardCache } = require("./cache/wizardCache");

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

  router.post("/generate", async (req, res) => {
    const startMs = Date.now();
    const {
      sessionId = null,
      formState = null,
      trigger = null,
      values = {},
      friction = null,
      bypassCache = false,
    } = req.body || {};
    let session = null;

    try {
      let input = { schema: loanFormSchema, values, friction };

      // Preferred path: use the session's trusted, server-stored context from the WebSocket trigger.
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
        // Fallback path for direct API calls / testing without WebSocket session
        const clean = cleanFormState(formState);
        if (!clean) return res.status(400).json({ ok: false, error: "formState is not valid" });
        input = { schema: loanFormSchema, context: buildContext({ formState: clean, trigger }) };
      }

      const cacheKey = buildCacheKey({ context: input.context, friction: input.friction });
      if (!bypassCache) {
        const hit = cache.get(cacheKey);
        if (hit) {
          return res.json({
            ok: true,
            js: hit.js,
            provider: hit.provider,
            model: hit.model,
            ms: Math.max(1, Date.now() - startMs),
            attempts: 0,
            cached: true,
          });
        }
      }

      const result = await generateValidatedWizard(input);
      if (!result.ok) {
        return res.status(422).json({
          ok: false,
          error: `No safe wizard after ${result.attempts} attempts`,
          attempts: result.attempts,
          violations: result.problems.map((message) => ({ rule: "retry", message })),
        });
      }

      cache.set(cacheKey, {
        js: result.js,
        provider: result.provider,
        model: result.model,
        attempts: result.attempts,
      });

      res.json({
        ok: true,
        js: result.js,
        provider: result.provider,
        model: result.model,
        ms: result.ms,
        attempts: result.attempts,
        cached: false,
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