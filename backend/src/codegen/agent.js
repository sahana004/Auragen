// Agentic generation loop:
// generate -> security check + quality checks -> if problems, send them back to the model -> try again.

const { generateWizard } = require("./generate");
const { compileWizard } = require("../security/compile");
const { runChecks } = require("./checks");
const { loanFormSchema, allFieldIds } = require("./loanFormSchema");

const DEFAULT_MAX_ATTEMPTS = Number(process.env.CODEGEN_MAX_ATTEMPTS) || 3;
const MAX_PROBLEMS = 8;

function fieldTypeOf(id) {
  for (const section of loanFormSchema.sections) {
    for (const field of section.fields) if (field.id === id) return field.type;
  }
  return null;
}

// Returns { problems: [string], js }.  problems is empty when the code is safe and complete.
function collectProblems(code, friction) {
  const compiled = compileWizard(code);
  const problems = [];

  if (!compiled.ok) {
    for (const v of compiled.violations) {
      problems.push(`${v.message}${v.line ? ` (line ${v.line})` : ""}`);
    }
    // Broken syntax almost always means the answer was cut off, and the other checks would just be noise.
    if (compiled.violations.some((v) => v.rule === "syntax")) {
      return { problems: problems.slice(0, MAX_PROBLEMS), js: null };
    }
  }

  // The validator already reported these, so don't repeat them.
  const covered = new Set(compiled.ok ? [] : ["export", "imports", "forbidden", "components"]);
  // The Select component has no hint prop, so only ask for a hint when the friction field is not a dropdown.
  const hintNeeded = friction && fieldTypeOf(friction.fieldId) !== "select";
  const frictionFieldId = friction ? friction.fieldId : null;

  for (const c of runChecks(code, allFieldIds, { frictionFieldId })) {
    if (c.ok || c.id === "syntax" || covered.has(c.id)) continue;
    if (c.id === "hint" && !hintNeeded) continue;
    problems.push(`${c.label} FAILED${c.detail ? ` (${c.detail})` : ""}`);
  }

  return { problems: problems.slice(0, MAX_PROBLEMS), js: compiled.ok ? compiled.js : null };
}

// Pass either `context` (from a friction trigger) or the older `values` + `friction`.
// `generate` can be replaced in tests so no real AI call is needed.
async function generateValidatedWizard({
  schema = loanFormSchema,
  values = {},
  friction = null,
  context = null,
  modelOverride = null,
  maxAttempts = DEFAULT_MAX_ATTEMPTS,
  onAttempt = null,
  generate = generateWizard,
} = {}) {
  const effectiveFriction = context ? context.friction : friction;
  const history = [];
  let feedback = [];
  let llmMs = 0;
  let validateCompileMs = 0;
  let meta = {};

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const genStart = Date.now();
    const gen = await generate({ schema, values, friction, context, feedback, modelOverride });
    const stepLlmMs = typeof gen.ms === "number" ? gen.ms : Date.now() - genStart;
    llmMs += stepLlmMs;
    meta = { provider: gen.provider, model: gen.model };

    const checkStart = Date.now();
    const { problems, js } = collectProblems(gen.code, effectiveFriction);
    const stepCheckMs = Date.now() - checkStart;
    validateCompileMs += stepCheckMs;

    const entry = {
      attempt,
      ok: problems.length === 0,
      problems,
      llmMs: stepLlmMs,
      validateCompileMs: stepCheckMs,
    };
    history.push(entry);
    if (onAttempt) onAttempt(entry);

    if (entry.ok) {
      return {
        ok: true,
        code: gen.code,
        js,
        attempts: attempt,
        history,
        ms: llmMs + validateCompileMs,
        timings: { llmMs, validateCompileMs },
        ...meta,
      };
    }
    feedback = problems;
  }

  return {
    ok: false,
    attempts: maxAttempts,
    history,
    problems: feedback,
    ms: llmMs + validateCompileMs,
    timings: { llmMs, validateCompileMs },
    ...meta,
  };
}

module.exports = { generateValidatedWizard, collectProblems };