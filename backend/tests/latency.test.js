const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { generateValidatedWizard, collectProblems } = require("../src/codegen/agent");
const { createWizardCache } = require("../src/cache/wizardCache");
const { prewarmCommonFriction } = require("../src/cache/prewarm");
const { allFieldIds } = require("../src/codegen/loanFormSchema");
const { prewarmCommonFriction, buildSyntheticContext } = require("../src/cache/prewarm");
function findGoodSample() {
  const dir = path.join(__dirname, "..", "results", "audit-samples");
  if (!fs.existsSync(dir)) return null;
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".jsx"))) {
    const code = fs.readFileSync(path.join(dir, f), "utf8");
    if (collectProblems(code, null).problems.length === 0) {
      // Find a field ID that passes collectProblems for this specific sample
      const matchedField =
        allFieldIds.find((id) => collectProblems(code, { fieldId: id }).problems.length === 0) ||
        null;
      return { code, matchedField };
    }
  }
  return null;
}

const SAMPLE = findGoodSample();
const opts = {
  skip: SAMPLE && SAMPLE.matchedField ? false : "no valid sample with matched field in results/audit-samples",
};

test("generateValidatedWizard reports separate llmMs and validateCompileMs timings", opts, async () => {
  const res = await generateValidatedWizard({
    generate: async () => ({
      code: SAMPLE.code,
      provider: "groq",
      model: "openai/gpt-oss-20b",
      ms: 420,
    }),
  });

  assert.equal(res.ok, true);
  assert.equal(res.model, "openai/gpt-oss-20b");
  assert.equal(res.timings.llmMs, 420);
  assert.equal(typeof res.timings.validateCompileMs, "number");
  assert.ok(res.ms >= 420);
});

test("prewarmCommonFriction populates cache and skips already-cached fields", opts, async () => {
  const cache = createWizardCache();
  let calls = 0;

  const mockGenerate = async () => {
    calls += 1;
    return {
      code: SAMPLE.code,
      provider: "groq",
      model: "openai/gpt-oss-20b",
      ms: 150,
    };
  };

  const first = await prewarmCommonFriction({
    fields: [SAMPLE.matchedField],
    cache,
    generate: mockGenerate,
  });

  assert.equal(calls, 1);
  assert.equal(first[0].status, "warmed");

  const second = await prewarmCommonFriction({
    fields: [SAMPLE.matchedField],
    cache,
    generate: mockGenerate,
  });

  assert.equal(calls, 1); // zero extra LLM calls
  assert.equal(second[0].status, "already_cached");
});
test("buildSyntheticContext populates earlier sections for later-stage fields like loanAmount", () => {
  const ctx = buildSyntheticContext("loanAmount");
  assert.equal(ctx.friction.fieldId, "loanAmount");
  assert.equal(ctx.promptValues.pan, "[filled]");
  assert.equal(ctx.promptValues.monthlyIncome, "[filled]");
  assert.equal(ctx.promptValues.employmentType, "Salaried");
});