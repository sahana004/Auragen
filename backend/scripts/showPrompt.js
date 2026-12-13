// Shows what the user typed versus what the AI is actually told.
// Usage (from the backend folder):  node scripts/showPrompt.js

const { buildMessages } = require("../src/codegen/prompt");
const { loanFormSchema } = require("../src/codegen/loanFormSchema");
const { buildContext, cleanFormState } = require("../src/context");

const typed = {
  values: { fullName: "Sahana PM", email: "sahana@example.com", pan: "ZZZZZ99", loanType: "Home loan" },
  errors: { pan: "Format: ABCDE1234F (capital letters)" },
  activeFieldId: "pan",
};
const trigger = {
  score: 64,
  reasons: [{ signal: "rage", label: "rage clicks", points: 20 }],
  frictionPoint: { fieldId: "pan", points: 9, errors: 4, hesitations: 3, dwellSeconds: 21 },
};

const context = buildContext({ formState: cleanFormState(typed), trigger });
const messages = buildMessages({ schema: loanFormSchema, context });
const request = messages[messages.length - 1][1];

console.log("WHAT THE USER TYPED (stays in the browser):");
console.log(JSON.stringify(typed.values, null, 2));
console.log("\nWHAT THE AI IS TOLD:\n");
console.log(request.slice(request.indexOf("USER CONTEXT")));

const leaked = Object.values(typed.values).filter(
  (v) => v !== "Home loan" && messages.some(([, text]) => text.includes(v))
);
console.log(leaked.length ? `\nLEAK: ${leaked.join(", ")}` : "\nCheck passed: no personal value appears anywhere in the prompt.");