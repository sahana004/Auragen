// Turns the raw form state and a friction trigger into one clean "context" object for the code generator.
// Raw personal data stays out: sensitive fields are reported as "[filled]".

const { loanFormSchema } = require("./codegen/loanFormSchema");

const allFields = loanFormSchema.sections.flatMap((s) => s.fields);
const allFieldIds = allFields.map((f) => f.id);

// Values the AI should only know "exist", never read.
const SENSITIVE_FIELDS = new Set([
  "fullName", "email", "phone", "dob", "pan", "address",
  "monthlyIncome", "otherIncome", "monthlyExpenses", "existingEmi", "loanAmount",
]);

const isFilled = (v) => (typeof v === "boolean" ? v : String(v ?? "").trim() !== "");

// Accepts only known fields and sane sizes from the browser.
function cleanFormState(state) {
  if (!state || typeof state !== "object") return null;
  const values = {};
  const errors = {};

  for (const id of allFieldIds) {
    const v = state.values && state.values[id];
    if (typeof v === "string") values[id] = v.slice(0, 500);
    else if (typeof v === "boolean") values[id] = v;
    else if (typeof v === "number") values[id] = String(v);

    const e = state.errors && state.errors[id];
    if (typeof e === "string" && e) errors[id] = e.slice(0, 200);
  }

  const active =
    typeof state.activeFieldId === "string" && allFieldIds.includes(state.activeFieldId)
      ? state.activeFieldId
      : null;

  return { values, errors, activeFieldId: active };
}

// Combine the telemetry's guess with the form's own errors and the field the cursor is in.
function chooseFrictionField(point, errors, activeFieldId) {
  const scores = new Map();
  const bump = (id, n) => scores.set(id, (scores.get(id) || 0) + n);

  if (point && allFieldIds.includes(point.fieldId)) bump(point.fieldId, Number(point.points) || 1);
  Object.keys(errors).forEach((id) => bump(id, 2));
  if (activeFieldId) bump(activeFieldId, 1);

  let best = null;
  for (const [id, s] of scores) if (!best || s > best.s) best = { id, s };
  return best ? best.id : null;
}

function buildContext({ formState = {}, trigger = null } = {}) {
  const values = formState.values || {};
  const errors = formState.errors || {};
  const point = trigger && trigger.frictionPoint ? trigger.frictionPoint : null;

  const filledFields = allFields.filter((f) => isFilled(values[f.id])).map((f) => f.id);
  const emptyFields = allFields.filter((f) => f.required && !isFilled(values[f.id])).map((f) => f.id);

  const required = allFields.filter((f) => f.required);
  const requiredFilled = required.filter((f) => isFilled(values[f.id])).length;

  const fieldId = chooseFrictionField(point, errors, formState.activeFieldId);
  const field = fieldId ? allFields.find((f) => f.id === fieldId) : null;
  const sameField = point && point.fieldId === fieldId;

  const friction = fieldId
    ? {
        fieldId,
        label: field ? field.label : fieldId,
        type: field ? field.type : null,
        errors: sameField ? Number(point.errors) || 0 : 0,
        hesitations: sameField ? Number(point.hesitations) || 0 : 0,
        dwellSeconds: sameField ? Number(point.dwellSeconds) || 0 : 0,
        currentError: errors[fieldId] || null,
      }
    : null;

  // What the AI is allowed to see about the values
  const promptValues = {};
  for (const f of allFields) {
    if (!isFilled(values[f.id])) continue;
    promptValues[f.id] = SENSITIVE_FIELDS.has(f.id) ? "[filled]" : values[f.id];
  }

  return {
    friction,
    errors: { ...errors },
    filledFields,
    emptyFields,
    progress: {
      filled: requiredFilled,
      total: required.length,
      percent: required.length ? Math.round((requiredFilled / required.length) * 100) : 0,
    },
    promptValues,
    score: trigger ? trigger.score : null,
    reasons: trigger && trigger.reasons ? trigger.reasons.map((r) => r.label) : [],
  };
}

module.exports = { buildContext, cleanFormState, allFieldIds };