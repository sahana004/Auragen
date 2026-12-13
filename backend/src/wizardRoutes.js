// HTTP routes that hand compiled wizard code to the browser.
//   GET  /api/sample-wizard   compiles a saved component (no AI call, instant)
//   POST /api/generate        asks the LLM for a new wizard, then validates and compiles it

const express = require("express");
const fs = require("fs");
const path = require("path");
const { compileWizard } = require("./security/compile");
const { generateValidatedWizard } = require("./codegen/agent");
const { loanFormSchema } = require("./codegen/loanFormSchema");
const { buildContext, cleanFormState } = require("./context");
const router = express.Router();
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

router.post("/generate", async (req, res) => {
  const { formState = null, trigger = null, values = {}, friction = null } = req.body || {};
  try {
    let input = { schema: loanFormSchema, values, friction };

    // New path: build the privacy-safe context here on the server.
    if (formState) {
      const clean = cleanFormState(formState);
      if (!clean) return res.status(400).json({ ok: false, error: "formState is not valid" });
      input = { schema: loanFormSchema, context: buildContext({ formState: clean, trigger }) };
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
    res.json({
      ok: true,
      js: result.js,
      provider: result.provider,
      model: result.model,
      ms: result.ms,
      attempts: result.attempts,
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: String(err.message || err).split("\n")[0] });
  }
});

module.exports = router;