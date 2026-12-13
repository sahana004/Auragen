# AuraGen — Self-Healing Generative UI for High-Friction Forms

**AuraGen** is a real-time cognitive-load detection and self-healing Generative UI system built for the **Infotact Solutions Internship**. When a user struggles on a dense 20-field loan application form (hesitation, rapid cursor reversals, rage clicks, or repeated validation errors), AuraGen automatically synthesizes, security-verifies, compiles, and morphs the form into a simplified multi-step guided wizard—preserving every value the user already entered and keeping cached transitions well under **2 seconds**.

---

## Core Architecture
┌───────────────────────────┐    WebSocket (/ws)     ┌──────────────────────────────┐
│   Next.js 16 Frontend     │ ─────────────────────► │   Node.js / Express Backend  │
│  • 20-field Loan Form     │   telemetry & state    │  • Cognitive Load Scorer     │
│  • useFrictionTracker     │ ◄───────────────────── │  • Privacy Redactor          │
│  • Framer Motion Morph    │   friction_trigger     │  • 4-Tier Fallback Ladder    │
│  • Sandboxed Runtime      │                        │  • Babel AST Security Gate   │
└───────────────────────────┘                        └──────────────────────────────┘
### 4-Tier Self-Healing Fallback Ladder
1. **Tier 1 — Privacy-Safe LRU Cache (`< 5ms`):** Keyed by `schemaVersion + frictionField + emptyFields + progressBucket` with zero personal user data.
2. **Tier 2 — Agentic LLM Codegen (`Groq` / `Ollama` / `OpenAI`):** Generates a tailored multi-step React wizard putting the user's bottleneck field first with contextual hints, with automatic AST-feedback retry loop.
3. **Tier 3 — AST-Validated Static Fallback Wizard:** Hand-written 3-step guided wizard compiled through the exact same Babel security pipeline if the LLM is offline or rate-limited.
4. **Tier 4 — Original Form Preservation:** Seamless fallback to the standard 20-field form if any unexpected runtime issue occurs.

---

## Quickstart

### 1. Backend (`http://localhost:4000`)
```powershell
cd backend
npm install
# Configure backend/.env (see backend/.env.example)
npm start
2. Frontend (http://localhost:3000/form)
PowerShell
cd frontend
npm install
npm run dev
3. Run Automated Tests & Evaluation
PowerShell
cd backend
node --test
node scripts/evaluate.js
Project Structure
Auragen/
├── backend/
│   ├── src/
│   │   ├── cache/          # Privacy-safe LRU + TTL cache & pre-warming
│   │   ├── codegen/        # LangChain prompt, agent retry loop, static fallback
│   │   ├── security/       # Babel AST allowlist validator & JSX compiler
│   │   ├── cognitiveLoad.js# Rolling friction scorer (0–100) + hysteresis
│   │   ├── context.js      # PII redaction & friction context builder
│   │   ├── wizardRoutes.js # REST API (/generate, /cache/stats, /latency, /providers)
│   │   └── server.js       # Express + WebSocket telemetry server
│   ├── scripts/            # Evaluation, audit, and provider comparison scripts
│   └── tests/              # 64 unit & integration tests (node --test)
├── frontend/
│   ├── app/form/           # 20-field loan form, validation, morph transitions
│   ├── components/         # Sandboxed DynamicWizard, design system, debug HUD
│   └── hooks/              # Real-time mouse/keyboard/error telemetry hook
└── docs/                   # Architecture, Security, Evaluation, and Demo guides
---

#### 2. `docs\ARCHITECTURE.md` (Path: `C:\Users\user\Desktop\Internship\Auragen\docs\ARCHITECTURE.md`)
Create a new file named `ARCHITECTURE.md` inside the `docs` folder and paste:

```markdown
# AuraGen System Architecture

## 1. Real-Time Telemetry & Cognitive Load Scoring
- **Frontend (`useFrictionTracker.js`):** Samples pointer velocity, direction reversals, idle hesitation (`> 2.5s`), rage clicks (`>= 3` rapid clicks), and field-level validation errors, streaming compact JSON packets over WebSocket (`/ws`) every 500ms.
- **Backend (`cognitiveLoad.js`):** Computes a weighted rolling friction score (`0–100`) mapped to `calm` (`0–34`), `elevated` (`35–59`), and `high` (`60–100`). A `friction_trigger` fires when score crosses `>= 60` with cooldown and hysteresis protection so the UI never flickers.

## 2. Privacy-Preserving Context Builder (`context.js`)
Before any context reaches an LLM prompt or cache key:
- 11 sensitive fields (`fullName`, `email`, `phone`, `dob`, `pan`, `address`, `monthlyIncome`, `otherIncome`, `monthlyExpenses`, `existingEmi`, `loanAmount`) are masked as `"[filled]"`.
- Only non-sensitive categorical selections (e.g., `loanType: "Home loan"`), field completion status, validation error messages, and the primary `frictionPoint` are forwarded.

## 3. Bi-Directional Data Sync (`formSchema.js` + `DynamicWizard.jsx`)
- Canonical state lives in `LoanFormPage`.
- Every edit inside the generated wizard emits `onValuesChange` back to `LoanFormPage` via `mergeWizardValues` (preserving pre-filled fields the wizard omitted and normalizing types).
- Clicking **"Back to the full form"** or **"Resume guided wizard"** switches views with zero data loss.