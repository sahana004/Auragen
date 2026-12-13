// In-memory LRU + TTL cache for compiled, privacy-safe wizard components.
// Keyed by: schemaVersion + frictionField + emptyFieldSet + progressBucket.
// Never stores personal user values — only compiled JS code and model metadata.

const { SCHEMA_VERSION } = require("../codegen/loanFormSchema");

const DEFAULT_MAX_ENTRIES = 50;
const DEFAULT_TTL_MS = 30 * 60 * 1000; // 30 minutes

function progressBucket(percent) {
  const n = Math.max(0, Math.min(100, Number(percent) || 0));
  if (n === 0) return "0";
  if (n <= 25) return "1-25";
  if (n <= 50) return "26-50";
  if (n <= 75) return "51-75";
  if (n < 100) return "76-99";
  return "100";
}

function buildCacheKey({ context = null, friction = null, schemaVersion = SCHEMA_VERSION } = {}) {
  if (context && typeof context === "object") {
    const field = context.friction?.fieldId || "none";
    const empty = Array.isArray(context.emptyFields)
      ? [...new Set(context.emptyFields)].sort().join(",")
      : "none";
    const bucket = progressBucket(context.progress?.percent ?? 0);
    return `${schemaVersion}|f:${field}|e:${empty}|p:${bucket}`;
  }

  // Legacy fallback key when only friction object is supplied
  const field = friction?.fieldId || "none";
  return `${schemaVersion}|f:${field}|e:legacy|p:0`;
}

// Guard against accidentally caching any personal values inside a cache entry.
function sanitizeCachePayload(entry) {
  if (!entry || typeof entry.js !== "string" || !entry.js.trim()) {
    throw new Error("Cache entry requires non-empty compiled js string");
  }
  return {
    js: entry.js,
    provider: String(entry.provider || "unknown"),
    model: String(entry.model || "unknown"),
    attempts: Number(entry.attempts) || 1,
  };
}

function createWizardCache({
  maxEntries = DEFAULT_MAX_ENTRIES,
  ttlMs = DEFAULT_TTL_MS,
  now = () => Date.now(),
} = {}) {
  const store = new Map(); // Map preserves insertion order for O(1) LRU updates
  const metrics = {
    hits: 0,
    misses: 0,
    sets: 0,
    evictions: 0,
    expirations: 0,
  };

  function get(key) {
    const item = store.get(key);
    if (!item) {
      metrics.misses += 1;
      return null;
    }

    if (now() - item.createdAt > ttlMs) {
      store.delete(key);
      metrics.expirations += 1;
      metrics.misses += 1;
      return null;
    }

    // Refresh recency (move to end of Map)
    store.delete(key);
    store.set(key, item);
    metrics.hits += 1;
    return { ...item.value, cachedAt: item.createdAt };
  }

  function set(key, rawValue) {
    const clean = sanitizeCachePayload(rawValue);
    if (store.has(key)) {
      store.delete(key);
    } else if (store.size >= maxEntries) {
      const oldestKey = store.keys().next().value;
      if (oldestKey !== undefined) {
        store.delete(oldestKey);
        metrics.evictions += 1;
      }
    }
    store.set(key, { value: clean, createdAt: now() });
    metrics.sets += 1;
    return clean;
  }

  function clear() {
    store.clear();
  }

  function stats() {
    const totalLookups = metrics.hits + metrics.misses;
    return {
      size: store.size,
      maxEntries,
      ttlMs,
      hits: metrics.hits,
      misses: metrics.misses,
      sets: metrics.sets,
      evictions: metrics.evictions,
      expirations: metrics.expirations,
      hitRate: totalLookups ? Number((metrics.hits / totalLookups).toFixed(3)) : 0,
    };
  }

  return { get, set, clear, stats };
}

const defaultWizardCache = createWizardCache();

module.exports = {
  buildCacheKey,
  progressBucket,
  createWizardCache,
  defaultWizardCache,
};