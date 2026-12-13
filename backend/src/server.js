require("dotenv").config();
const express = require("express");
const http = require("http");
const cors = require("cors");
const { WebSocketServer } = require("ws");
const { createScorer } = require("./cognitiveLoad");
const { buildContext, cleanFormState } = require("./context");
const createWizardRoutes = require("./wizardRoutes");
const { prewarmCommonFriction } = require("./cache/prewarm");

const app = express();
app.use(cors());
app.use(express.json());

// Latest data per browser session, and one scorer per session.
const sessions = new Map();
const scorers = new Map();

app.use("/api", createWizardRoutes(sessions));

// What users typed must never leave through the HTTP endpoint.
function publicSession(s) {
  const { formState, ...rest } = s;
  return {
    ...rest,
    formState: formState
      ? {
          fieldsFilled: Object.values(formState.values).filter(
            (v) => v === true || (typeof v === "string" && v.trim() !== "")
          ).length,
          errors: formState.errors,
          activeFieldId: formState.activeFieldId,
        }
      : null,
  };
}

app.get("/health", (req, res) => {
  res.json({ status: "ok", service: "auragen-backend" });
});

app.get("/sessions", (req, res) => {
  res.json([...sessions.values()].map(publicSession));
});

const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: "/ws" });

wss.on("connection", (socket) => {
  let sessionId = null;
  console.log("Client connected");
  socket.send(JSON.stringify({ type: "connected", message: "AuraGen backend ready" }));

  socket.on("message", (raw) => {
    if (raw.length > 100000) return; // ignore oversized messages

    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return;
    }

    if (msg.type === "hello") {
      sessionId = msg.sessionId;
      sessions.set(sessionId, {
        sessionId,
        page: msg.page,
        connectedAt: Date.now(),
        packets: 0,
        metrics: null,
        fields: {},
        formState: null,
        score: 0,
        level: "calm",
        triggerCount: 0,
        lastTrigger: null,
        lastContext: null,
        generating: false,
      });
      scorers.set(sessionId, createScorer());
      console.log(`[${sessionId.slice(0, 8)}] session started on ${msg.page}`);
    }

    // The form's own state: what is filled, which fields show errors, where the cursor is
    if (msg.type === "form_state" && sessions.has(msg.sessionId)) {
      const clean = cleanFormState(msg.state);
      if (clean) sessions.get(msg.sessionId).formState = clean;
    }

    if (msg.type === "telemetry" && sessions.has(msg.sessionId) && msg.metrics) {
      const s = sessions.get(msg.sessionId);
      const result = scorers.get(msg.sessionId).update(msg.metrics, msg.fields || {});

      s.packets += 1;
      s.metrics = msg.metrics;
      s.fields = msg.fields || {};
      s.score = result.score;
      s.level = result.level;
      s.updatedAt = Date.now();

      socket.send(JSON.stringify({ type: "score", score: result.score, level: result.level }));

      const m = msg.metrics;
      console.log(
        `[${msg.sessionId.slice(0, 8)}] score=${String(result.score).padStart(3)} (${result.level}) ` +
          `speed=${m.avgVelocity} turns=${m.directionChanges} rage=${m.rageClicksRecent} ` +
          `errors=${m.clickErrorsRecent} field=${m.activeFieldId || "-"}`
      );

      if (result.trigger) {
        const context = buildContext({ formState: s.formState || {}, trigger: result.trigger });
        s.triggerCount += 1;
        s.lastTrigger = result.trigger;
        s.lastContext = context;

        const f = context.friction;
        console.log(
          `\n>>> FRICTION TRIGGER [${msg.sessionId.slice(0, 8)}] score=${result.trigger.score}\n` +
            `    struggling with: ${f ? `${f.fieldId} (${f.label})` : "unknown"}${
              f && f.currentError ? ` | error: ${f.currentError}` : ""
            }\n` +
            `    progress: ${context.progress.filled}/${context.progress.total} required fields | reasons: ${
              context.reasons.join(", ") || "-"
            }\n`
        );

        socket.send(JSON.stringify({ type: "friction_trigger", ...result.trigger, context }));
      }
    }
  });

  socket.on("close", () => {
    console.log("Client disconnected");
    if (sessionId) {
      sessions.delete(sessionId);
      scorers.delete(sessionId);
    }
  });
});

const PORT = process.env.PORT || 4000;
server.listen(PORT, () => {
  console.log(`Backend running on http://localhost:${PORT}`);
  if (String(process.env.PREWARM_ON_START || "").toLowerCase() === "true") {
    prewarmCommonFriction()
      .then((res) => console.log("[PREWARM] complete:", res))
      .catch((err) => console.warn("[PREWARM] skipped:", err.message));
  }
});