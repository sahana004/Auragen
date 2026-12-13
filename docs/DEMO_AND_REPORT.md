# AuraGen — 3-Minute Demo Script, Report Outline & PPT Deck

## 3-Minute Live Demo Script

1. **0:00–0:30 — Problem & Baseline Form:**
   - Open `http://localhost:3000/form`.
   - Point out the 20-field loan application and the live **Friction Debug HUD** in the corner (`score = 0, level = calm`).
2. **0:30–1:15 — Entering Data & Triggering Cognitive Friction:**
   - Fill in `Full name`, `Email`, and `Mobile number`.
   - Click into `PAN number`, type an invalid value (`1234`), blur to trigger validation errors, and move the cursor back and forth rapidly.
   - Watch the cognitive load score climb past `60` (`high`), firing `friction_trigger`.
3. **1:15–2:00 — Self-Healing Morph & Privacy Guarantee:**
   - Show the skeleton progress indicator morph smoothly into the **3-step guided wizard** with **PAN number** surfaced in Step 1 alongside a clear formatting hint (`Format: ABCDE1234F`).
   - Point out that `Full name`, `Email`, and `Mobile number` are already preserved in the wizard—and show the backend terminal log proving personal values were masked as `"[filled]"`.
4. **2:00–2:30 — Bi-Directional Sync & Cache Speed:**
   - Fix `PAN number` inside the wizard, click **"Back to the full form"** to show the updated value synced back to the main form, then click **"Resume guided wizard"** and submit.
   - Mention Tier 1 LRU cache (`< 50ms` repeat latency) and Tier 3 static fallback resilience.
5. **2:30–3:00 — Security & Test Proof:**
   - Run `node --test` (`64/64 passing`) and `node scripts/evaluate.js` (`100%` adversarial payload block rate) in the terminal.

---

## Final Internship Report Outline
1. **Abstract & Problem Statement:** Form abandonment and cognitive overload in multi-section financial workflows.
2. **System Architecture:** Real-time WebSocket behavioral telemetry, rolling cognitive load scorer, and privacy redaction layer.
3. **Generative UI Pipeline:** Schema-grounded prompt engineering, LangChain multi-provider routing (`Groq` / `Ollama`), and agentic AST-feedback retries.
4. **Defense-in-Depth Security:** 6-layer Babel AST allowlist, server compilation, and scoped `new Function` runtime sandbox.
5. **Performance & Resilience:** Privacy-safe LRU/TTL cache, background pre-warming, and 4-tier fallback ladder.
6. **Evaluation Results:** 64 automated tests, 100% security rejection across 16 attack vectors, and `< 50ms` cached UI adaptation.
7. **Conclusion & Future Work:** Multi-form schema generalization and federated telemetry tuning.

---

## 10-Slide Presentation (PPT) Outline
1. **Title Slide:** AuraGen — Self-Healing Generative UI for High-Friction Forms (Infotact Solutions)
2. **The Problem:** Why users abandon complex 20-field loan forms
3. **Solution Overview:** Adaptive UI that reshapes itself around real-time user struggle
4. **End-to-End Architecture:** Next.js 16 + WebSockets + Node.js + LangChain + Babel AST
5. **Cognitive Load Detection:** Velocity, reversals, hesitation, rage clicks, and hysteresis scoring
6. **Privacy-By-Design:** How PII stays out of LLM prompts and cache keys
7. **6-Layer Security Sandbox:** Blocking XSS, network calls, and prototype escapes in generated JSX
8. **Performance & 4-Tier Fallback:** Achieving `< 50ms` cache hits and zero-downtime resilience
9. **Evaluation & Benchmarks:** 64/64 unit tests, 100% AST attack block rate, latency breakdown
10. **Live Demo & Takeaways**