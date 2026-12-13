// Benchmark script comparing configured LLM providers (Groq vs local Ollama)
// Usage: node scripts/compareProviders.js

require("dotenv").config();
const { buildSyntheticContext } = require("../src/cache/prewarm");
const { generateValidatedWizard } = require("../src/codegen/agent");
const { loanFormSchema } = require("../src/codegen/loanFormSchema");

async function testProvider(label, envOverrides) {
  const prev = {};
  for (const [k, v] of Object.entries(envOverrides)) {
    prev[k] = process.env[k];
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }

  try {
    const context = buildSyntheticContext("pan");
    const started = Date.now();
    const res = await generateValidatedWizard({ schema: loanFormSchema, context });
    return {
      provider: label,
      ok: res.ok,
      model: res.model,
      attempts: res.attempts,
      totalMs: Date.now() - started,
      llmMs: res.timings?.llmMs || 0,
      validateCompileMs: res.timings?.validateCompileMs || 0,
    };
  } catch (err) {
    return {
      provider: label,
      ok: false,
      error: String(err.message || err).split("\n")[0],
    };
  } finally {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

async function main() {
  console.log("Running provider comparison benchmark (PAN friction scenario)...\n");
  const rows = [];

  if ((process.env.GROQ_API_KEY || "").startsWith("gsk_")) {
    rows.push(
      await testProvider("groq-120b", {
        LLM_PROVIDER: "groq",
        GROQ_MODEL: "openai/gpt-oss-120b",
      })
    );
  } else {
    rows.push({ provider: "groq-120b", ok: false, error: "GROQ_API_KEY not set" });
  }

  rows.push(
    await testProvider("ollama-local", {
      LLM_PROVIDER: "ollama",
      OLLAMA_MODEL: process.env.OLLAMA_MODEL || "llama3.1",
    })
  );

  console.table(rows);
}

main();