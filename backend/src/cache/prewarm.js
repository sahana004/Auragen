// Pre-generates and caches validated wizards for the highest-friction fields
// so real users hit the < 2s cached path on common bottlenecks.

const { buildContext } = require("../context");
const { loanFormSchema } = require("../codegen/loanFormSchema");
const { generateValidatedWizard } = require("../codegen/agent");
const { buildCacheKey, defaultWizardCache } = require("./wizardCache");

const DEFAULT_PREWARM_FIELDS = ["pan", "monthlyIncome", "loanAmount"];

function buildSyntheticContext(fieldId) {
  const sampleValues = {
    fullName: "Applicant",
    email: "user@example.com",
    phone: "9876543210",
    dob: "1995-05-15",
  };

  if (fieldId === "monthlyIncome" || fieldId === "loanAmount") {
    sampleValues.pan = "ABCDE1234F";
    sampleValues.address = "12 MG Road";
    sampleValues.employmentType = "Salaried";
    sampleValues.employerName = "Acme Corp";
    sampleValues.jobTitle = "Engineer";
    sampleValues.yearsEmployed = "3";
  }

  return buildContext({
    formState: {
      values: sampleValues,
      errors: { [fieldId]: "Validation check failed" },
      activeFieldId: fieldId,
    },
    trigger: {
      score: 68,
      frictionPoint: { fieldId, points: 5, errors: 2, hesitations: 1, dwellSeconds: 8 },
      reasons: [{ label: "Repeated validation errors" }, { label: "Field hesitation" }],
    },
  });
}

async function prewarmCommonFriction({
  fields = DEFAULT_PREWARM_FIELDS,
  cache = defaultWizardCache,
  generate = undefined,
  modelOverride = process.env.GROQ_FAST_MODEL || null,
} = {}) {
  const results = [];

  for (const fieldId of fields) {
    const context = buildSyntheticContext(fieldId);
    const key = buildCacheKey({ context });

    if (cache.get(key)) {
      results.push({ fieldId, status: "already_cached", ms: 0 });
      continue;
    }

    const started = Date.now();
    try {
      const res = await generateValidatedWizard({
        schema: loanFormSchema,
        context,
        modelOverride,
        ...(generate ? { generate } : {}),
      });

      if (res.ok && res.js) {
        cache.set(key, {
          js: res.js,
          provider: res.provider,
          model: res.model,
          attempts: res.attempts,
        });
        results.push({
          fieldId,
          status: "warmed",
          model: res.model,
          ms: Date.now() - started,
          attempts: res.attempts,
        });
      } else {
        results.push({ fieldId, status: "failed", ms: Date.now() - started });
      }
    } catch (err) {
      results.push({
        fieldId,
        status: "error",
        error: String(err.message || err).split("\n")[0],
        ms: Date.now() - started,
      });
    }
  }

  return results;
}

module.exports = { DEFAULT_PREWARM_FIELDS, buildSyntheticContext, prewarmCommonFriction };