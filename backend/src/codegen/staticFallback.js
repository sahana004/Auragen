// Hand-written, AST-validated static fallback wizard (Tier 3 of the fallback ladder).
// Used when the cache misses AND the LLM is unavailable, rate-limited, or fails AST/quality checks.

const { compileWizard } = require("../security/compile");

const STATIC_WIZARD_JSX = `
export default function Wizard({ initialValues, onSubmit }) {
  const [step, setStep] = React.useState(0);
  const [values, setValues] = React.useState({
    fullName: initialValues.fullName || "",
    email: initialValues.email || "",
    phone: initialValues.phone || "",
    dob: initialValues.dob || "",
    pan: initialValues.pan || "",
    address: initialValues.address || "",
    employmentType: initialValues.employmentType || "",
    employerName: initialValues.employerName || "",
    jobTitle: initialValues.jobTitle || "",
    yearsEmployed: initialValues.yearsEmployed || "",
    monthlyIncome: initialValues.monthlyIncome || "",
    otherIncome: initialValues.otherIncome || "",
    monthlyExpenses: initialValues.monthlyExpenses || "",
    existingEmi: initialValues.existingEmi || "",
    loanType: initialValues.loanType || "",
    loanAmount: initialValues.loanAmount || "",
    tenure: initialValues.tenure || "",
    purpose: initialValues.purpose || "",
    agree: Boolean(initialValues.agree),
  });

  const set = (id, val) => setValues((prev) => ({ ...prev, [id]: val }));
  const steps = [
    { title: "1. Identity", fields: ["fullName", "email", "phone", "dob", "pan", "address"] },
    { title: "2. Work & Income", fields: ["employmentType", "employerName", "jobTitle", "yearsEmployed", "monthlyIncome", "otherIncome", "monthlyExpenses", "existingEmi"] },
    { title: "3. Loan & Confirm", fields: ["loanType", "loanAmount", "tenure", "purpose", "agree"] },
  ];

  return (
    <div className="space-y-6">
      <Stepper steps={steps.map((s) => s.title)} current={step} />

      {step === 0 && (
        <Card title="Identity & contact" subtitle="Step 1 of 3 — Essential applicant details">
          <div className="space-y-4">
            <Input id="fullName" label="Full name" value={values.fullName} onChange={(e) => set("fullName", e.target.value)} required />
            <Input id="email" label="Email address" type="email" value={values.email} onChange={(e) => set("email", e.target.value)} required />
            <Input id="phone" label="Mobile number" type="tel" hint="10 digits starting with 6-9" value={values.phone} onChange={(e) => set("phone", e.target.value)} required />
            <Input id="dob" label="Date of birth" type="date" value={values.dob} onChange={(e) => set("dob", e.target.value)} required />
            <Input id="pan" label="PAN number" hint="Format: ABCDE1234F (capital letters)" value={values.pan} onChange={(e) => set("pan", e.target.value.toUpperCase())} required />
            <div>
              <label htmlFor="address" className="mb-1 block text-sm font-medium text-gray-800">Residential address</label>
              <textarea id="address" rows={3} value={values.address} onChange={(e) => set("address", e.target.value)} className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-900 outline-none focus:ring-2 focus:ring-blue-500" />
            </div>
            <div className="flex justify-end">
              <Button variant="primary" onClick={() => setStep(1)}>Next: Work & Income</Button>
            </div>
          </div>
        </Card>
      )}

      {step === 1 && (
        <Card title="Employment & monthly finances" subtitle="Step 2 of 3 — Help us assess repayment capacity">
          <div className="space-y-4">
            <Select id="employmentType" label="Employment type" options={["Salaried", "Self-employed", "Business owner", "Student", "Retired"]} value={values.employmentType} onChange={(e) => set("employmentType", e.target.value)} required />
            <Input id="employerName" label="Employer / business name" value={values.employerName} onChange={(e) => set("employerName", e.target.value)} required />
            <Input id="jobTitle" label="Job title" value={values.jobTitle} onChange={(e) => set("jobTitle", e.target.value)} required />
            <Input id="yearsEmployed" label="Years in current job" type="number" value={values.yearsEmployed} onChange={(e) => set("yearsEmployed", e.target.value)} required />
            <Input id="monthlyIncome" label="Monthly income (₹)" type="number" value={values.monthlyIncome} onChange={(e) => set("monthlyIncome", e.target.value)} required />
            <Input id="otherIncome" label="Other monthly income (₹)" type="number" value={values.otherIncome} onChange={(e) => set("otherIncome", e.target.value)} />
            <Input id="monthlyExpenses" label="Monthly expenses (₹)" type="number" value={values.monthlyExpenses} onChange={(e) => set("monthlyExpenses", e.target.value)} required />
            <Input id="existingEmi" label="Existing EMIs per month (₹)" type="number" value={values.existingEmi} onChange={(e) => set("existingEmi", e.target.value)} required />
            <div className="flex justify-between">
              <Button variant="secondary" onClick={() => setStep(0)}>Back</Button>
              <Button variant="primary" onClick={() => setStep(2)}>Next: Loan Details</Button>
            </div>
          </div>
        </Card>
      )}

      {step === 2 && (
        <Card title="Loan request & declaration" subtitle="Step 3 of 3 — Review and submit">
          <div className="space-y-4">
            <Select id="loanType" label="Loan type" options={["Personal loan", "Home loan", "Car loan", "Education loan", "Business loan"]} value={values.loanType} onChange={(e) => set("loanType", e.target.value)} required />
            <Input id="loanAmount" label="Loan amount (₹)" type="number" hint="Between ₹10,000 and ₹1,00,00,000" value={values.loanAmount} onChange={(e) => set("loanAmount", e.target.value)} required />
            <Select id="tenure" label="Tenure" options={["12 months", "24 months", "36 months", "60 months", "84 months"]} value={values.tenure} onChange={(e) => set("tenure", e.target.value)} required />
            <div>
              <label htmlFor="purpose" className="mb-1 block text-sm font-medium text-gray-800">Purpose of loan</label>
              <textarea id="purpose" rows={3} value={values.purpose} onChange={(e) => set("purpose", e.target.value)} className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-900 outline-none focus:ring-2 focus:ring-blue-500" />
            </div>
            <label className="flex items-start gap-2 text-sm text-gray-800">
              <input type="checkbox" id="agree" checked={values.agree} onChange={(e) => set("agree", e.target.checked)} className="mt-1" />
              <span>I confirm the details above are correct and I accept the terms and conditions</span>
            </label>
            <div className="flex justify-between">
              <Button variant="secondary" onClick={() => setStep(1)}>Back</Button>
              <Button variant="primary" onClick={() => onSubmit(values)}>Submit application</Button>
            </div>
          </div>
        </Card>
      )}
    </div>
  );
}
`;

let cachedCompiled = null;

function getStaticFallbackWizard() {
  if (cachedCompiled) return cachedCompiled;
  const compiled = compileWizard(STATIC_WIZARD_JSX);
  if (!compiled.ok) {
    throw new Error(`Static fallback wizard failed AST validation: ${compiled.violations.map((v) => v.message).join("; ")}`);
  }
  cachedCompiled = {
    js: compiled.js,
    jsx: STATIC_WIZARD_JSX,
    provider: "static-fallback",
    model: "guided-3-step-v1",
  };
  return cachedCompiled;
}

module.exports = { STATIC_WIZARD_JSX, getStaticFallbackWizard };