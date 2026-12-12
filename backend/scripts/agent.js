// Runs the retry loop once with the real model and prints every attempt.
// Usage (from the backend folder):  node scripts/agent.js

const fs = require("fs");
const path = require("path");
const { generateValidatedWizard } = require("../src/codegen/agent");

const values = { fullName: "Sahana PM", email: "sahana@example.com", pan: "ABCDE12" };
const friction = { fieldId: "pan", errors: 4, hesitations: 3, dwellSeconds: 21 };

(async () => {
  console.log("Running the agent loop (up to 3 attempts). A retry can take about a minute because of the free-tier limit.\n");
  try {
    const r = await generateValidatedWizard({
      values,
      friction,
      onAttempt: (a) => {
        console.log(`Attempt ${a.attempt}: ${a.ok ? "VALID" : "REJECTED"}`);
        a.problems.forEach((p) => console.log(`   - ${p}`));
      },
    });

    console.log(`\nResult: ${r.ok ? "SUCCESS" : "FAILED"} after ${r.attempts} attempt(s), ${(r.ms / 1000).toFixed(1)} s total (${r.provider} / ${r.model})`);
    if (r.ok) {
      const out = path.join(__dirname, "..", "generated", "agent-wizard.jsx");
      fs.mkdirSync(path.dirname(out), { recursive: true });
      fs.writeFileSync(out, r.code + "\n");
      console.log("Saved: backend/generated/agent-wizard.jsx");
    }
  } catch (err) {
    console.error("Agent failed:", String(err.message || err).split("\n")[0]);
    process.exit(1);
  }
})();