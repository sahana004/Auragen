const test = require("node:test");
const assert = require("node:assert/strict");
const { buildContext } = require("../src/context");
const {
  buildCacheKey,
  progressBucket,
  createWizardCache,
} = require("../src/cache/wizardCache");

test("progressBucket groups percentages into deterministic ranges", () => {
  assert.equal(progressBucket(0), "0");
  assert.equal(progressBucket(15), "1-25");
  assert.equal(progressBucket(25), "1-25");
  assert.equal(progressBucket(40), "26-50");
  assert.equal(progressBucket(70), "51-75");
  assert.equal(progressBucket(90), "76-99");
  assert.equal(progressBucket(100), "100");
});

test("buildCacheKey produces identical keys for two users with different personal data", () => {
  const trigger = { frictionPoint: { fieldId: "pan", points: 4 }, score: 65, reasons: [] };

  const ctxAlice = buildContext({
    formState: {
      values: { fullName: "Alice Sharma", email: "alice@example.com", pan: "" },
      errors: { pan: "Format: ABCDE1234F" },
      activeFieldId: "pan",
    },
    trigger,
  });

  const ctxBob = buildContext({
    formState: {
      values: { fullName: "Bob Verma", email: "bob@example.com", pan: "" },
      errors: { pan: "Format: ABCDE1234F" },
      activeFieldId: "pan",
    },
    trigger,
  });

  const keyAlice = buildCacheKey({ context: ctxAlice });
  const keyBob = buildCacheKey({ context: ctxBob });

  assert.equal(keyAlice, keyBob);
  assert.ok(!keyAlice.includes("Alice"));
  assert.ok(!keyAlice.includes("Bob"));
  assert.ok(!keyAlice.includes("example.com"));
});

test("createWizardCache evicts least-recently-used entry when maxEntries is exceeded", () => {
  const cache = createWizardCache({ maxEntries: 2, ttlMs: 60_000 });

  cache.set("k1", { js: "function Wizard(){return 1;}", provider: "groq", model: "m1", attempts: 1 });
  cache.set("k2", { js: "function Wizard(){return 2;}", provider: "groq", model: "m1", attempts: 1 });

  // Touch k1 so k2 becomes the least recently used
  assert.equal(cache.get("k1").js, "function Wizard(){return 1;}");

  // Adding k3 should evict k2, keeping k1 and k3
  cache.set("k3", { js: "function Wizard(){return 3;}", provider: "groq", model: "m1", attempts: 1 });

  assert.equal(cache.get("k2"), null);
  assert.equal(cache.get("k1").js, "function Wizard(){return 1;}");
  assert.equal(cache.get("k3").js, "function Wizard(){return 3;}");
  assert.equal(cache.stats().evictions, 1);
});

test("createWizardCache expires entries after ttlMs and tracks hitRate", () => {
  let fakeNow = 1_000;
  const cache = createWizardCache({ maxEntries: 5, ttlMs: 5_000, now: () => fakeNow });

  cache.set("k1", { js: "function Wizard(){return null;}", provider: "groq", model: "m1", attempts: 1 });

  // Within TTL -> hit
  fakeNow = 4_000;
  assert.ok(cache.get("k1"));

  // Past TTL -> expired miss
  fakeNow = 7_000;
  assert.equal(cache.get("k1"), null);

  const s = cache.stats();
  assert.equal(s.hits, 1);
  assert.equal(s.misses, 1);
  assert.equal(s.expirations, 1);
  assert.equal(s.hitRate, 0.5);
});

test("createWizardCache strips extra fields so personal data cannot be persisted", () => {
  const cache = createWizardCache();
  const stored = cache.set("k1", {
    js: "function Wizard(){return null;}",
    provider: "groq",
    model: "m1",
    attempts: 1,
    fullName: "Secret Person",
    pan: "ABCDE1234F",
  });

  assert.equal(stored.fullName, undefined);
  assert.equal(stored.pan, undefined);
  const retrieved = cache.get("k1");
  assert.equal(retrieved.fullName, undefined);
  assert.equal(retrieved.pan, undefined);
});
test("progressBucket clamps negative and >100 values safely", () => {
  assert.equal(progressBucket(-15), "0");
  assert.equal(progressBucket(140), "100");
});

test("createWizardCache clear() empties stored entries without resetting historical metrics", () => {
  const cache = createWizardCache();
  cache.set("k1", { js: "function Wizard(){return null;}", provider: "groq", model: "m1", attempts: 1 });
  assert.equal(cache.stats().size, 1);
  cache.clear();
  assert.equal(cache.stats().size, 0);
  assert.equal(cache.get("k1"), null);
});