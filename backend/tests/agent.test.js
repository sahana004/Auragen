const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { generateValidatedWizard, collectProblems } = require("../src/codegen/agent");

// Find a real generated component that passes every check, to use as the "good" answer.
function findGoodSample() {
  const dir = path.join(__dirname, "..", "results", "audit-samples");
  if (!fs.existsSync(dir)) return null;
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".jsx"))) {
    const code = fs.readFileSync(path.join(dir, f), "utf8");
    if (collectProblems(code, null).problems.length === 0) return code;
  }
  return null;
}

const GOOD = findGoodSample();
const opts = { skip: GOOD ? false : "no valid sample in results/audit-samples (run the audit first)" };

const TRUNCATED = GOOD ? GOOD.slice(0, 500) : "";
const UNSAFE = `export default function Wizard() { eval("1"); return <div />; }`;

// A fake model that returns the given answers one after another and records what it was asked.
function fakeModel(answers) {
  const calls = [];
  const generate = async (input) => {
    calls.push(input);
    const code = answers[Math.min(calls.length - 1, answers.length - 1)];
    return { code, provider: "fake", model: "fake-1", ms: 1 };
  };
  return { generate, calls };
}

test("does not retry when the first attempt is valid", opts, async () => {
  const m = fakeModel([GOOD]);
  const r = await generateValidatedWizard({ generate: m.generate });
  assert.equal(r.ok, true);
  assert.equal(r.attempts, 1);
  assert.equal(m.calls.length, 1);
});

test("retries after truncated output and sends feedback", opts, async () => {
  const m = fakeModel([TRUNCATED, GOOD]);
  const r = await generateValidatedWizard({ generate: m.generate });
  assert.equal(r.ok, true);
  assert.equal(r.attempts, 2);
  assert.equal(m.calls[0].feedback.length, 0);
  assert.ok(m.calls[1].feedback.length > 0, "second attempt should receive feedback");
});

test("retries after unsafe code and names the problem", opts, async () => {
  const m = fakeModel([UNSAFE, GOOD]);
  const r = await generateValidatedWizard({ generate: m.generate });
  assert.equal(r.ok, true);
  assert.equal(r.attempts, 2);
  assert.ok(r.history[0].problems.some((p) => p.includes("eval")), JSON.stringify(r.history[0].problems));
});

test("gives up after the maximum number of attempts", opts, async () => {
  const m = fakeModel([TRUNCATED]);
  const r = await generateValidatedWizard({ generate: m.generate, maxAttempts: 3 });
  assert.equal(r.ok, false);
  assert.equal(r.attempts, 3);
  assert.equal(m.calls.length, 3);
  assert.ok(r.problems.length > 0);
});