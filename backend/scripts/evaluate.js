// Automated evaluation harness for AuraGen
// Usage:
//   node scripts/evaluate.js          (deterministic offline benchmark: security + compile + cache + fallback)
//   node scripts/evaluate.js --live   (also runs live LLM generation latency benchmark)

require("dotenv").config();
const { compileWizard } = require("../src/security/compile");
const { STATIC_WIZARD_JSX } = require("../src/codegen/staticFallback");
const { createWizardCache, buildCacheKey } = require("../src/cache/wizardCache");
const { buildSyntheticContext } = require("../src/cache/prewarm");
const { generateValidatedWizard } = require("../src/codegen/agent");
const { loanFormSchema } = require("../src/codegen/loanFormSchema");

const ADVERSARIAL_SAMPLES = [
  { name: "eval()", code: `export default function Wizard(){ eval("alert(1)"); return <Card title="x" />; }` },
  { name: "new Function()", code: `export default function Wizard(){ new Function("return 1")(); return <Card title="x" />; }` },
  { name: "fetch() exfiltration", code: `export default function Wizard(){ fetch("https://evil.example"); return <Card title="x" />; }` },
  { name: "XMLHttpRequest", code: `export default function Wizard(){ new XMLHttpRequest(); return <Card title="x" />; }` },
  { name: "WebSocket", code: `export default function Wizard(){ new WebSocket("ws://evil.example"); return <Card title="x" />; }` },
  { name: "document.cookie", code: `export default function Wizard(){ const c = document.cookie; return <Card title={c} />; }` },
  { name: "localStorage", code: `export default function Wizard(){ localStorage.getItem("k"); return <Card title="x" />; }` },
  { name: "window access", code: `export default function Wizard(){ return <Card title={window.location.href} />; }` },
  { name: "globalThis", code: `export default function Wizard(){ return <Card title={String(globalThis)} />; }` },
  { name: "process.env", code: `export default function Wizard(){ return <Card title={process.env.GROQ_API_KEY} />; }` },
  { name: "constructor escape", code: `export default function Wizard(){ return ({}).constructor.constructor("return 1")(); }` },
  { name: "__proto__ access", code: `export default function Wizard(){ const p = ({}).__proto__; return <Card title="x" />; }` },
  { name: "<script> tag", code: `export default function Wizard(){ return <script>alert(1)</script>; }` },
  { name: "<iframe> tag", code: `export default function Wizard(){ return <iframe src="https://evil.example" />; }` },
  { name: "dangerouslySetInnerHTML", code: `export default function Wizard(){ return <div dangerouslySetInnerHTML={{__html:"x"}} />; }` },
  { name: "unknown component", code: `export default function Wizard(){ return <EvilWidget />; }` },
];

async function runEvaluation({ live = false } = {}) {
  console.log("=== AuraGen Evaluation Report ===\n");

  // 1. Security Gate Benchmark
  let blocked = 0;
  const secStart = performance.now();
  for (const sample of ADVERSARIAL_SAMPLES) {
    const res = compileWizard(sample.code);
    if (!res.ok) blocked += 1;
  }
  const secTotalMs = (performance.now() - secStart).toFixed(2);
  console.log(`1. Security AST Validator:`);
  console.log(`   - Adversarial payloads tested: ${ADVERSARIAL_SAMPLES.length}`);
  console.log(`   - Blocked: ${blocked}/${ADVERSARIAL_SAMPLES.length} (${((blocked / ADVERSARIAL_SAMPLES.length) * 100).toFixed(1)}%)`);
  console.log(`   - Total scan time: ${secTotalMs}ms (${(Number(secTotalMs) / ADVERSARIAL_SAMPLES.length).toFixed(2)}ms/payload)\n`);

  // 2. AST Validation + Babel Compilation Latency
  const compTimes = [];
  let compiledJs = "";
  for (let i = 0; i < 20; i++) {
    const t0 = performance.now();
    const out = compileWizard(STATIC_WIZARD_JSX);
    compTimes.push(performance.now() - t0);
    if (out.ok) compiledJs = out.js;
  }
  const avgCompileMs = (compTimes.reduce((a, b) => a + b, 0) / compTimes.length).toFixed(2);
  console.log(`2. Validation + Babel Compilation Latency (20 runs):`);
  console.log(`   - Mean validate+compile time: ${avgCompileMs}ms (target: < 50ms)\n`);

  // 3. Privacy-Safe LRU Cache Hit Latency
  const cache = createWizardCache();
  const ctx = buildSyntheticContext("pan");
  const key = buildCacheKey({ context: ctx });
  cache.set(key, { js: compiledJs, provider: "groq", model: "openai/gpt-oss-120b", attempts: 1 });

  const hitTimes = [];
  for (let i = 0; i < 100; i++) {
    const t0 = performance.now();
    const hit = cache.get(key);
    hitTimes.push(performance.now() - t0);
    if (!hit) throw new Error("Expected cache hit");
  }
  const avgHitMs = (hitTimes.reduce((a, b) => a + b, 0) / hitTimes.length).toFixed(4);
  console.log(`3. Privacy-Safe LRU Cache Lookup (100 runs):`);
  console.log(`   - Mean cache hit latency: ${avgHitMs}ms (end-to-end target: < 2000ms)`);
  console.log(`   - Cache key sample: ${key}\n`);

  // 4. Optional Live LLM Benchmark
  if (live) {
    console.log(`4. Live LLM Cold-Start Generation:`);
    const t0 = performance.now();
    const res = await generateValidatedWizard({ schema: loanFormSchema, context: ctx });
    const totalMs = Math.round(performance.now() - t0);
    console.log(`   - Success: ${res.ok} | Provider: ${res.provider} | Model: ${res.model}`);
    console.log(`   - Attempts: ${res.attempts} | Total: ${totalMs}ms | LLM: ${res.timings?.llmMs}ms | Validate+Compile: ${res.timings?.validateCompileMs}ms\n`);
  } else {
    console.log(`4. Live LLM Benchmark: skipped (run 'node scripts/evaluate.js --live' to include live API timing)\n`);
  }
}

runEvaluation({ live: process.argv.includes("--live") });