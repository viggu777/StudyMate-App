/**
 * Embeddings with pluggable provider.
 *
 * PROVIDERS:
 *  - "gemini" (RECOMMENDED, free tier): Google AI Studio key, no credits needed.
 *      Model: gemini-embedding-001 (768-dim via outputDimensionality) → 768 dims
 *      Get key: https://aistudio.google.com/apikey
 *  - "hf" (legacy fallback): Hugging Face Inference Providers (paid/credits).
 *      Model: sentence-transformers/all-MiniLM-L6-v2 → 384 dims
 *
 * Provider selection:
 *   EMBEDDING_PROVIDER=gemini|hf  (explicit wins)
 *   else auto: gemini if GEMINI_API_KEY is set, otherwise hf.
 *
 * IMPORTANT: VECTOR_DIMENSIONS must match the provider's output:
 *   gemini → 768, hf (MiniLM) → 384
 * Old chunks stored with a different dimension are skipped at search time
 * (see vectorStore.js), so switching providers does NOT crash — but old
 * PDFs should be re-uploaded for best RAG quality.
 */
const HF_DEFAULT_MODEL = "sentence-transformers/all-MiniLM-L6-v2";
const HF_DEFAULT_DIMENSIONS = 384;
const GEMINI_DEFAULT_MODEL = "gemini-embedding-001";
const GEMINI_DEFAULT_DIMENSIONS = 768;
const DEFAULT_TIMEOUT_MS = 30000;
const BATCH_SIZE = 8;
const RETRY_DELAY_MS = 2000;

function getProvider() {
  const explicit = (process.env.EMBEDDING_PROVIDER || "").trim().toLowerCase();
  if (explicit === "gemini" || explicit === "hf") return explicit;
  const gemKey = process.env.GEMINI_API_KEY;
  if (gemKey && gemKey.trim().length > 0) return "gemini";
  return "hf";
}

function getEmbeddingConfig() {
  const provider = getProvider();
  if (provider === "gemini") {
    const model = (process.env.GEMINI_EMBEDDING_MODEL || GEMINI_DEFAULT_MODEL).trim();
    const dimRaw = process.env.VECTOR_DIMENSIONS;
    const dimensions = dimRaw ? parseInt(dimRaw, 10) : GEMINI_DEFAULT_DIMENSIONS;
    if (!model) throw new Error("GEMINI_EMBEDDING_MODEL is not configured");
    if (!Number.isFinite(dimensions) || dimensions <= 0) {
      throw new Error("Invalid VECTOR_DIMENSIONS: must be a positive number");
    }
    return { provider, model, dimensions };
  }
  const model = (process.env.HF_EMBEDDING_MODEL || HF_DEFAULT_MODEL).trim();
  const dimRaw = process.env.VECTOR_DIMENSIONS;
  const dimensions = dimRaw ? parseInt(dimRaw, 10) : HF_DEFAULT_DIMENSIONS;
  if (!model) throw new Error("HF_EMBEDDING_MODEL is not configured");
  if (!Number.isFinite(dimensions) || dimensions <= 0) {
    throw new Error("Invalid VECTOR_DIMENSIONS: must be a positive number");
  }
  return { provider, model, dimensions };
}

function getApiKey() {
  const { provider } = getEmbeddingConfig();
  if (provider === "gemini") {
    const key = process.env.GEMINI_API_KEY;
    if (!key || key.trim().length === 0) {
      throw new Error("GEMINI_API_KEY is not configured. Get a free key at https://aistudio.google.com/apikey");
    }
    return key.trim();
  }
  const key = process.env.HF_API_KEY;
  if (!key || key.trim().length === 0) {
    throw new Error("HF_API_KEY is not configured");
  }
  return key.trim();
}

function validateEmbedding(embedding, expectedDim) {
  if (!Array.isArray(embedding)) {
    throw new Error("Invalid embedding: expected array");
  }
  if (embedding.length !== expectedDim) {
    throw new Error(`Invalid embedding dimension: expected ${expectedDim}, got ${embedding.length}`);
  }
  for (let i = 0; i < embedding.length; i++) {
    if (typeof embedding[i] !== "number" || !Number.isFinite(embedding[i])) {
      throw new Error("Invalid embedding: contains non-finite number");
    }
  }
}

function validateEmbeddingsBatch(embeddings, expectedDim) {
  if (!Array.isArray(embeddings) || embeddings.length === 0) {
    throw new Error("Invalid embeddings response: empty");
  }
  embeddings.forEach((e) => validateEmbedding(e, expectedDim));
}

async function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getGeminiClient() {
  let GoogleGenAI;
  try {
    ({ GoogleGenAI } = require("@google/genai"));
  } catch (_) {
    throw new Error("Missing @google/genai package (run: npm install @google/genai)");
  }
  return new GoogleGenAI({ apiKey: getApiKey() });
}

function extractGeminiValues(response) {
  // SDK shape: { embeddings: [{ values: [...] }] }
  if (response && Array.isArray(response.embeddings) && response.embeddings.length > 0) {
    const first = response.embeddings[0];
    if (Array.isArray(first)) return first; // already number[]
    if (first && Array.isArray(first.values)) return first.values;
  }
  // Single embedContent shape: { embedding: { values: [...] } }
  if (response && response.embedding && Array.isArray(response.embedding.values)) {
    return response.embedding.values;
  }
  if (response && Array.isArray(response.values)) return response.values;
  if (Array.isArray(response) && typeof response[0] === "number") return response;
  throw new Error("Invalid Gemini embedding response shape");
}

async function callGemini(inputs, options = {}) {
  const { model, dimensions } = getEmbeddingConfig();
  const ai = getGeminiClient();
  const timeoutMs = options.timeoutMs || DEFAULT_TIMEOUT_MS;
  const isSingle = typeof inputs === "string";
  const texts = isSingle ? [inputs] : inputs;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);

  try {
    // Batch endpoint handles up to ~100 texts; we send our own small batches.
    // outputDimensionality pins gemini-embedding-001 (native 3072-dim) to our
    // configured VECTOR_DIMENSIONS so stored chunks stay consistent.
    const response = await ai.models.embedContent({
      model,
      contents: texts,
      config: {
        outputDimensionality: dimensions,
        abortSignal: controller.signal,
        httpOptions: { timeout: timeoutMs },
      },
    });

    const all = response && Array.isArray(response.embeddings) ? response.embeddings : null;
    if (!all || all.length === 0) {
      // Fall back to single-shape parsing (SDK version differences)
      const single = extractGeminiValues(response);
      return isSingle ? single : [single];
    }
    const vectors = all.map((e) => (Array.isArray(e) ? e : e.values));
    if (isSingle) return vectors[0];
    return vectors;
  } catch (err) {
    if (err && err.name === "AbortError") {
      throw new Error("Embedding request timed out");
    }
    const msg = err && err.message ? err.message : String(err);
    const lower = msg.toLowerCase();
    const isTransient =
      msg.includes("429") ||
      lower.includes("rate limit") ||
      lower.includes("quota") ||
      msg.includes("503") ||
      lower.includes("overloaded") ||
      lower.includes("temporarily");
    if (isTransient && !options._retry) {
      await delay(RETRY_DELAY_MS);
      return callGemini(inputs, { ...options, _retry: true });
    }
    if (msg.includes("GEMINI_API_KEY is not configured")) throw err;
    throw new Error(`Gemini embedding error: ${msg.slice(0, 400)}`);
  } finally {
    clearTimeout(timeout);
  }
}

async function callHuggingFace(inputs, options = {}) {
  const { model } = getEmbeddingConfig();
  const apiKey = getApiKey();
  const timeoutMs = options.timeoutMs || DEFAULT_TIMEOUT_MS;
  const isSingle = typeof inputs === "string";

  // Use @huggingface/inference InferenceClient (hf-inference via router.huggingface.co)
  let HfInference;
  try {
    ({ HfInference } = require("@huggingface/inference"));
  } catch (_) {
    throw new Error("Missing @huggingface/inference package");
  }
  const hf = new HfInference(apiKey);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);

  try {
    // hf.featureExtraction handles provider routing and wait_for_model
    const result = await hf.featureExtraction(
      {
        model,
        inputs,
      },
      {
        signal: controller.signal,
        // wait_for_model is handled via options; SDK passes through
        // Explicitly ensure hf-inference provider
        provider: "hf-inference",
      },
    );

    // Normalize response:
    // Single string -> number[] (or [number[]] wrapped)
    // Array -> number[][]
    if (isSingle) {
      if (Array.isArray(result) && result.length > 0 && typeof result[0] === "number") {
        return result;
      }
      if (Array.isArray(result) && Array.isArray(result[0]) && typeof result[0][0] === "number") {
        // [[0.1,...]] -> take first
        if (result.length === 1) return result[0];
        return result[0];
      }
      if (Array.isArray(result) && Array.isArray(result[0]) && Array.isArray(result[0][0])) {
        return result[0][0];
      }
      throw new Error("Invalid embedding response for single query");
    } else {
      if (!Array.isArray(result) || result.length === 0) {
        throw new Error("Invalid embeddings response: expected array");
      }
      if (typeof result[0] === "number") {
        // Single embedding for batch of 1
        return [result];
      }
      if (Array.isArray(result[0]) && typeof result[0][0] === "number") {
        return result;
      }
      if (Array.isArray(result[0]) && Array.isArray(result[0][0])) {
        return result.map((item) => (Array.isArray(item) && Array.isArray(item[0]) ? item[0] : item));
      }
      throw new Error("Invalid embeddings response shape");
    }
  } catch (err) {
    // Handle abort
    if (err && err.name === "AbortError") {
      throw new Error("Embedding request timed out");
    }
    // Sanitize: never include apiKey
    const msg = err && err.message ? err.message : String(err);
    // Retry once for 429/503 transient errors
    const isTransient =
      msg.includes("429") ||
      msg.toLowerCase().includes("rate limit") ||
      msg.includes("503") ||
      msg.toLowerCase().includes("loading") ||
      msg.toLowerCase().includes("model is currently loading");
    if (isTransient && !options._retry) {
      const waitMs = msg.includes("503") || msg.toLowerCase().includes("loading") ? 4000 : RETRY_DELAY_MS;
      await delay(waitMs);
      return callHuggingFace(inputs, { ...options, _retry: true });
    }
    // Preserve controlled validation errors
    if (msg.startsWith("Invalid embedding") || msg.startsWith("Invalid embeddings")) {
      throw err;
    }
    if (msg.includes("HF_API_KEY") || msg.includes("HF_EMBEDDING_MODEL")) {
      throw err;
    }
    // Generic sanitized error without exposing key/headers
    // Do not log full inputs
    throw new Error(`Hugging Face API error: ${msg.slice(0, 400)}`);
  } finally {
    clearTimeout(timeout);
  }
}

async function callProvider(inputs, options = {}) {
  const { provider } = getEmbeddingConfig();
  if (provider === "gemini") return callGemini(inputs, options);
  return callHuggingFace(inputs, options);
}

/**
 * Generate embeddings for array of texts.
 * @param {string[]} texts
 * @returns {Promise<number[][]>}
 */
async function embedTexts(texts) {
  if (!Array.isArray(texts)) {
    throw new Error("embedTexts expects an array of strings");
  }
  if (texts.length === 0) {
    return [];
  }
  texts.forEach((t, i) => {
    if (typeof t !== "string") throw new Error(`embedTexts: item at index ${i} is not a string`);
    if (t.trim().length === 0) throw new Error(`embedTexts: item at index ${i} is empty`);
  });

  const { dimensions, provider } = getEmbeddingConfig();
  // Batch processing (smaller batches for Gemini rate limits on free tier)
  const batchSize = provider === "gemini" ? 5 : BATCH_SIZE;
  const results = [];
  for (let i = 0; i < texts.length; i += batchSize) {
    const batch = texts.slice(i, i + batchSize);
    const batchEmbeddings = await callProvider(batch);
    // Validate batch
    if (!Array.isArray(batchEmbeddings) || batchEmbeddings.length !== batch.length) {
      // If single item batch returned flat, handle
      if (batch.length === 1 && Array.isArray(batchEmbeddings) && typeof batchEmbeddings[0] === "number") {
        validateEmbedding(batchEmbeddings, dimensions);
        results.push(batchEmbeddings);
        continue;
      }
      throw new Error(`Embedding count mismatch: expected ${batch.length}, got ${Array.isArray(batchEmbeddings) ? batchEmbeddings.length : "unknown"}`);
    }
    validateEmbeddingsBatch(batchEmbeddings, dimensions);
    results.push(...batchEmbeddings);
  }
  if (results.length !== texts.length) {
    throw new Error("Embedding order/length mismatch after batching");
  }
  return results;
}

/**
 * Generate embedding for single query.
 * @param {string} query
 * @returns {Promise<number[]>}
 */
async function embedQuery(query) {
  if (typeof query !== "string" || query.trim().length === 0) {
    throw new Error("embedQuery expects a non-empty string");
  }
  const { dimensions } = getEmbeddingConfig();
  const embedding = await callProvider(query.trim());
  if (!Array.isArray(embedding) || typeof embedding[0] !== "number") {
    throw new Error("Invalid query embedding response");
  }
  validateEmbedding(embedding, dimensions);
  return embedding;
}

module.exports = { embedTexts, embedQuery, getEmbeddingConfig, getProvider };
