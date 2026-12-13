# AuraGen Security Model (6-Layer Defense-in-Depth)

Executing LLM-generated UI code in a browser requires strict static and runtime isolation:

1. **PII Redaction Gate (`context.js`):** Raw personal/financial values never leave the server to external LLM APIs and are never stored in cache keys or cache payloads.
2. **Babel AST Allowlist Validator (`validate.js`):** Parses generated JSX into an AST and rejects:
   - Any `import` or `require()` statements
   - Network/storage/execution APIs (`fetch`, `XMLHttpRequest`, `WebSocket`, `eval`, `Function`, `localStorage`, `sessionStorage`, `document`, `window`, `globalThis`, `process`)
   - Prototype-chain escapes (`constructor`, `__proto__`, computed property lookups like `obj["cons" + "tructor"]`)
   - Dangerous JSX tags/props (`<script>`, `<iframe>`, `<img>`, `dangerouslySetInnerHTML`, JSX spread props `{...}`)
   - Components outside the 5 approved design-system primitives (`Button`, `Input`, `Select`, `Card`, `Stepper`) plus safe `<textarea>` and `<input type="checkbox">`.
3. **Server-Side Babel Compilation (`compile.js`):** Transforms validated JSX into plain ES5/ES2015 CommonJS code on the backend so the browser never parses raw JSX.
4. **Scoped `new Function` Sandbox (`DynamicWizard.jsx`):** Executes compiled code with shadowed `window`, `document`, `globalThis`, `fetch`, `localStorage`, `Function`, and `eval` bound to `undefined`, exposing only `React` and the 5 approved UI components.
5. **React Error Boundary:** Catches any runtime render exception inside the generated wizard and automatically falls back to the original form.
6. **Canonical Form Validation:** Final submission always runs through the host form's `validateAllFields()` rules before accepting an application.