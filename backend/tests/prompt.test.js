const test = require("node:test");
const assert = require("node:assert/strict");
const { buildMessages } = require("../src/codegen/prompt");
const { loanFormSchema } = require("../src/codegen/loanFormSchema");
const { buildContext, cleanFormState } = require("../src/context");

const rawState = {
  values: {
    fullName: "Zorro Quentin",
    email: "zorro@secret-mail.test",
    pan: "ZZZZZ99",
    phone: "9123456780",
    loanType: "Home loan",
  },
  errors: { pan: "Format: ABCDE1234F (capital letters)" },
  activeFieldId: "pan",
};

const trigger = {
  score: 64,
  reasons: [{ signal: "rage", label: "rage clicks", points: 20 }],
  frictionPoint: { fieldId: "pan", points: 9, errors: 4, hesitations: 3, dwellSeconds: 21 },
};

const context = buildContext({ formState: cleanFormState(rawState), trigger });

const promptText = (extra = {}) =>
  buildMessages({ schema: loanFormSchema, context, ...extra })
    .map(([, text]) => text)
    .join("\n---\n");

test("the prompt never contains the user's personal values", () => {
  const text = promptText();
  for (const secret of ["Zorro Quentin", "zorro@secret-mail.test", "ZZZZZ99", "9123456780"]) {
    assert.ok(!text.includes(secret), `leaked: ${secret}`);
  }
});

test("the prompt names the friction field and its error", () => {
  const text = promptText();
  assert.ok(text.includes('"fieldId":"pan"'));
  assert.ok(text.includes('"label":"PAN number"'));
  assert.ok(text.includes("Format: ABCDE1234F (capital letters)"));
});

test("non-personal values are shared, personal ones are only marked as filled", () => {
  const text = promptText();
  assert.ok(text.includes('"knownNonPersonalValues":{"loanType":"Home loan"}'));
  assert.ok(text.includes('"alreadyFilledFields"'));
  assert.ok(text.includes('"fullName"'));
});

test("feedback from a rejected attempt is added to the request", () => {
  const text = promptText({ feedback: ["Uses the Stepper component FAILED"] });
  assert.ok(text.includes("PREVIOUS ATTEMPT WAS REJECTED"));
  assert.ok(text.includes("Uses the Stepper component FAILED"));
});

test("no rejection notice appears on the first attempt", () => {
  assert.ok(!promptText().includes("PREVIOUS ATTEMPT WAS REJECTED"));
});

test("the older values + friction input still works", () => {
  const text = buildMessages({
    schema: loanFormSchema,
    values: { fullName: "A" },
    friction: { fieldId: "pan" },
  })
    .map(([, t]) => t)
    .join("\n");
  assert.ok(text.includes("VALUES THE USER HAS ALREADY TYPED"));
});