"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence, MotionConfig, motion } from "framer-motion";
import {
  formSchema,
  initialValues,
  mergeWizardValues,
  validateAllFields,
  validateField,
} from "./formSchema";
import useFrictionTracker from "../../hooks/useFrictionTracker";
import FrictionDebugPanel from "../../components/FrictionDebugPanel";
import DynamicWizard from "../../components/DynamicWizard";

const API_BASE = process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000";

const inputClass = (hasError) =>
  `w-full rounded-lg border px-3 py-2 text-sm text-gray-900 outline-none focus:ring-2 focus:ring-blue-500 ${
    hasError ? "border-red-500" : "border-gray-300"
  }`;

const stageTransition = {
  duration: 0.28,
  ease: [0.22, 1, 0.36, 1],
};

const PROGRESS_STEPS = [
  "Reading form progress & friction context",
  "Generating simplified UI & verifying Babel AST safety",
  "Compiling & mounting validated wizard",
];

function WizardGeneratingSkeleton({ frictionLabel, stepIndex }) {
  return (
    <motion.div
      key="generating"
      layout
      initial={{ opacity: 0, y: 12, scale: 0.99 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: -10, scale: 0.99 }}
      transition={stageTransition}
      className="rounded-xl border border-blue-200 bg-blue-50/40 p-6"
    >
      <div className="mb-3 flex items-center gap-3">
        <span className="h-3 w-3 animate-ping rounded-full bg-blue-600" />
        <p className="text-sm font-medium text-blue-900">
          Simplifying the form{frictionLabel ? ` around "${frictionLabel}"` : ""}...
        </p>
      </div>

      <ul className="mb-4 space-y-1.5 text-xs">
        {PROGRESS_STEPS.map((label, idx) => {
          const done = idx < stepIndex;
          const active = idx === stepIndex;
          return (
            <li
              key={label}
              className={`flex items-center gap-2 ${
                done ? "text-green-700" : active ? "font-semibold text-blue-800" : "text-gray-400"
              }`}
            >
              <span>{done ? "✓" : active ? "●" : "○"}</span>
              <span>{label}</span>
            </li>
          );
        })}
      </ul>

      <div className="animate-pulse space-y-4">
        <div className="h-6 w-2/5 rounded bg-blue-100" />
        <div className="h-36 rounded-xl bg-white/80" />
        <div className="flex gap-3">
          <div className="h-10 w-28 rounded-lg bg-blue-200" />
          <div className="h-10 w-24 rounded-lg bg-gray-200" />
        </div>
      </div>
    </motion.div>
  );
}

export default function LoanFormPage() {
  const { sessionId, metrics, fieldStats, connection, load, trigger, reportValidationError, sendFormState } =
    useFrictionTracker();
  const [values, setValues] = useState(initialValues());
  const [errors, setErrors] = useState({});
  const [touched, setTouched] = useState({});
  const [submitted, setSubmitted] = useState(false);

  // Self-healing wizard state
  const [mode, setMode] = useState("form"); // "form" | "generating" | "wizard"
  const [genStep, setGenStep] = useState(0);
  const [wizardCode, setWizardCode] = useState(null);
  const [wizardMeta, setWizardMeta] = useState(null);
  const [genError, setGenError] = useState(null);
  const handledTriggerId = useRef(null);
  const inFlight = useRef(false);

  // Tell the backend what the form looks like right now (a moment after the user stops changing it).
  useEffect(() => {
    const timer = setTimeout(() => {
      const shown = {};
      Object.keys(errors).forEach((id) => {
        if (touched[id] && errors[id]) shown[id] = errors[id];
      });
      sendFormState({ values, errors: shown, activeFieldId: metrics.activeFieldId });
    }, 400);
    return () => clearTimeout(timer);
  }, [values, errors, touched, metrics.activeFieldId, sendFormState]);

  // When a friction_trigger arrives, generate a simplified wizard once per trigger.
  useEffect(() => {
    if (!trigger || !trigger.triggerId || !sessionId) return;
    if (handledTriggerId.current === trigger.triggerId) return;
    if (inFlight.current || mode === "wizard") return;

    handledTriggerId.current = trigger.triggerId;
    inFlight.current = true;
    setGenError(null);
    setGenStep(0);
    setMode("generating");

    const clientStart = performance.now();
    const stepTimer = setTimeout(() => setGenStep(1), 180);
    const controller = new AbortController();

    fetch(`${API_BASE}/api/generate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sessionId }),
      signal: controller.signal,
    })
      .then(async (res) => {
        const data = await res.json();
        if (!res.ok || !data.ok || !data.js) {
          throw new Error(data.error || "Could not generate simplified form");
        }
        setGenStep(2);
        const roundTripMs = Math.round(performance.now() - clientStart);
        setWizardCode(data.js);
        setWizardMeta({
          tier: data.tier || (data.cached ? "cache" : "llm"),
          provider: data.provider,
          model: data.model,
          ms: data.ms,
          roundTripMs,
          cached: Boolean(data.cached),
          attempts: data.attempts,
          timings: data.timings || null,
          frictionLabel: trigger.context?.friction?.label || null,
        });
        setMode("wizard");
      })
      .catch((err) => {
        if (err.name === "AbortError") return;
        setGenError(err.message || "Simplified form unavailable");
        setMode("form");
      })
      .finally(() => {
        clearTimeout(stepTimer);
        inFlight.current = false;
      });

    return () => {
      clearTimeout(stepTimer);
      controller.abort();
    };
  }, [trigger, sessionId, mode]);

  const handleChange = (field, value) => {
    setValues((prev) => ({ ...prev, [field.id]: value }));
    if (touched[field.id]) {
      setErrors((prev) => ({ ...prev, [field.id]: validateField(field, value) }));
    }
  };

  const handleBlur = (field) => {
    const message = validateField(field, values[field.id]);
    setTouched((prev) => ({ ...prev, [field.id]: true }));
    setErrors((prev) => ({ ...prev, [field.id]: message }));
    if (message) reportValidationError(field.id);
  };

  // Live sync from DynamicWizard back into canonical form values.
  const handleWizardValuesChange = useCallback((patch) => {
    setValues((prev) => {
      const merged = mergeWizardValues(prev, patch);
      setErrors((prevErr) => {
        const nextErr = { ...prevErr };
        Object.keys(patch || {}).forEach((id) => {
          if (nextErr[id]) nextErr[id] = "";
        });
        return nextErr;
      });
      return merged;
    });
  }, []);

  // Shared submission path for both the standard form and the generated wizard.
  const completeSubmission = (candidateValues) => {
    const { errors: nextErrors, touched: nextTouched, firstInvalid, isValid } =
      validateAllFields(candidateValues);
    setValues(candidateValues);
    setTouched(nextTouched);
    setErrors(nextErrors);

    if (!isValid && firstInvalid) {
      reportValidationError("submit");
      setGenError(`Please complete "${firstInvalid.label}" before submitting.`);
      setMode("form");
      setTimeout(() => document.getElementById(firstInvalid.id)?.focus(), 80);
      return;
    }

    setGenError(null);
    setSubmitted(true);
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    completeSubmission(values);
  };

  const handleWizardSubmit = (wizardValues) => {
    const merged = mergeWizardValues(values, wizardValues);
    completeSubmission(merged);
  };

  const handleBackToForm = () => {
    setMode("form");
  };

  const handleResumeWizard = () => {
    if (wizardCode) {
      setGenError(null);
      setMode("wizard");
    }
  };

  if (submitted) {
    return (
      <MotionConfig reducedMotion="user">
        <main className="mx-auto max-w-2xl p-8">
          <motion.div
            initial={{ opacity: 0, scale: 0.96 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={stageTransition}
            className="rounded-xl border border-green-300 bg-green-50 p-6"
          >
            <h1 className="text-xl font-bold text-green-800">Application submitted</h1>
            <p className="mt-2 text-sm text-green-700">
              Thank you, {values.fullName || "Applicant"}. Your {(values.loanType || "loan").toLowerCase()} request
              {values.loanAmount ? ` for ₹${Number(values.loanAmount).toLocaleString("en-IN")}` : ""} is under review.
            </p>
          </motion.div>
        </main>
      </MotionConfig>
    );
  }

  return (
    <MotionConfig reducedMotion="user">
      <main className="mx-auto max-w-3xl p-6">
        <FrictionDebugPanel
          metrics={metrics}
          fieldStats={fieldStats}
          connection={connection}
          load={load}
          trigger={trigger}
        />

        <motion.div layout className="mb-6 flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold">Loan application</h1>
            <AnimatePresence mode="wait" initial={false}>
              <motion.p
                key={mode}
                initial={{ opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: 0.18 }}
                className="text-sm text-gray-600"
              >
                {mode === "wizard"
                  ? "Guided step-by-step mode tailored to your progress."
                  : mode === "generating"
                  ? "Adapting the interface to reduce cognitive load..."
                  : "Infotact portal: please complete all sections."}
              </motion.p>
            </AnimatePresence>
          </div>

          <AnimatePresence mode="wait">
            {mode === "wizard" && (
              <motion.button
                key="back-btn"
                type="button"
                initial={{ opacity: 0, scale: 0.92 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.92 }}
                transition={{ duration: 0.2 }}
                onClick={handleBackToForm}
                className="rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50"
              >
                Back to the full form
              </motion.button>
            )}
            {mode === "form" && wizardCode && (
              <motion.button
                key="resume-btn"
                type="button"
                initial={{ opacity: 0, scale: 0.92 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.92 }}
                transition={{ duration: 0.2 }}
                onClick={handleResumeWizard}
                className="rounded-lg border border-blue-200 bg-blue-50 px-4 py-2 text-sm font-medium text-blue-700 hover:bg-blue-100"
              >
                Resume guided wizard
              </motion.button>
            )}
          </AnimatePresence>
        </motion.div>

        <AnimatePresence>
          {genError && mode === "form" && (
            <motion.div
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: "auto" }}
              exit={{ opacity: 0, height: 0 }}
              className="mb-4 overflow-hidden rounded-lg border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-800"
            >
              {genError}
            </motion.div>
          )}
        </AnimatePresence>

        <motion.div layout transition={stageTransition}>
          <AnimatePresence mode="wait" initial={false}>
            {mode === "generating" && (
              <WizardGeneratingSkeleton
                frictionLabel={trigger?.context?.friction?.label}
                stepIndex={genStep}
              />
            )}

            {mode === "wizard" && wizardCode && (
              <motion.div
                key="wizard"
                layout
                initial={{ opacity: 0, y: 16, scale: 0.985 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -12, scale: 0.985 }}
                transition={stageTransition}
                className="space-y-4"
              >
                {wizardMeta && (
                  <motion.div
                    initial={{ opacity: 0, y: -6 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ delay: 0.08, duration: 0.22 }}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-blue-100 bg-blue-50/60 px-4 py-2 text-xs text-blue-800"
                  >
                    <span>
                      Simplified wizard active
                      {wizardMeta.frictionLabel ? ` • Focused on ${wizardMeta.frictionLabel}` : ""}
                    </span>
                    <span>
                      {wizardMeta.tier === "cache"
                        ? "Cache hit • "
                        : wizardMeta.tier === "static_fallback"
                        ? "Static fallback • "
                        : "AI generated • "}
                      {wizardMeta.model} • {wizardMeta.roundTripMs}ms
                    </span>
                  </motion.div>
                )}
                <DynamicWizard
                  code={wizardCode}
                  initialValues={values}
                  onValuesChange={handleWizardValuesChange}
                  onSubmit={handleWizardSubmit}
                  onError={(err) => {
                    setGenError(err?.message || "Simplified form crashed");
                    setMode("form");
                  }}
                />
              </motion.div>
            )}

            {mode === "form" && (
              <motion.form
                key="form"
                layout
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -12 }}
                transition={stageTransition}
                onSubmit={handleSubmit}
                noValidate
                className="space-y-6"
                data-form="loan-application"
              >
                {formSchema.map((section) => (
                  <section
                    key={section.id}
                    data-section={section.id}
                    className="rounded-xl border border-gray-200 p-5"
                  >
                    <h2 className="mb-4 text-lg font-semibold">{section.title}</h2>
                    <div className="grid gap-4 sm:grid-cols-2">
                      {section.fields.map((field) => {
                        const error = touched[field.id] ? errors[field.id] : "";
                        const common = {
                          id: field.id,
                          name: field.id,
                          "aria-invalid": !!error,
                          onBlur: () => handleBlur(field),
                        };

                        return (
                          <div
                            key={field.id}
                            data-field-id={field.id}
                            className={field.wide ? "sm:col-span-2" : ""}
                          >
                            {field.type === "checkbox" ? (
                              <label className="flex items-start gap-2 text-sm">
                                <input
                                  type="checkbox"
                                  {...common}
                                  checked={values[field.id]}
                                  onChange={(e) => handleChange(field, e.target.checked)}
                                  className="mt-1"
                                />
                                <span>{field.label}</span>
                              </label>
                            ) : (
                              <>
                                <label htmlFor={field.id} className="mb-1 block text-sm font-medium">
                                  {field.label}
                                  {field.required && <span className="text-red-500"> *</span>}
                                </label>

                                {field.type === "select" ? (
                                  <select
                                    {...common}
                                    value={values[field.id]}
                                    onChange={(e) => handleChange(field, e.target.value)}
                                    className={inputClass(error)}
                                  >
                                    <option value="">Select...</option>
                                    {field.options.map((o) => (
                                      <option key={o} value={o}>
                                        {o}
                                      </option>
                                    ))}
                                  </select>
                                ) : field.type === "textarea" ? (
                                  <textarea
                                    {...common}
                                    rows={3}
                                    value={values[field.id]}
                                    onChange={(e) => handleChange(field, e.target.value)}
                                    className={inputClass(error)}
                                  />
                                ) : (
                                  <input
                                    {...common}
                                    type={field.type}
                                    value={values[field.id]}
                                    onChange={(e) =>
                                      handleChange(
                                        field,
                                        field.id === "pan" ? e.target.value.toUpperCase() : e.target.value
                                      )
                                    }
                                    className={inputClass(error)}
                                  />
                                )}
                              </>
                            )}
                            {error && <p className="mt-1 text-xs text-red-600">{error}</p>}
                          </div>
                        );
                      })}
                    </div>
                  </section>
                ))}

                <button
                  type="submit"
                  className="rounded-lg bg-blue-600 px-6 py-2.5 text-sm font-semibold text-white hover:bg-blue-700"
                >
                  Submit application
                </button>
              </motion.form>
            )}
          </AnimatePresence>
        </motion.div>
      </main>
    </MotionConfig>
  );
}