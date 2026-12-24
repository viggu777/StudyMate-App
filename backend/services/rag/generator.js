/**
 * Answer generation with pluggable provider.
 *
 * PROVIDERS:
 *  - "gemini" (RECOMMENDED, free tier): Google AI Studio key.
 *      Model: gemini-flash-latest (alias — auto-tracks the newest stable
 *      flash so Google retiring versioned models can't break us again)
 *      Get key: https://aistudio.google.com/apikey
 *  - "hf" (legacy fallback): Hugging Face Inference Providers (paid/credits).
 *      Model: mistralai/Mistral-7B-Instruct-v0.1
 *
 * Provider selection:
 *   LLM_PROVIDER=gemini|hf  (explicit wins)
 *   else auto: gemini if GEMINI_API_KEY is set, otherwise hf.
 */
const HF_DEFAULT_LLM_MODEL = "mistralai/Mistral-7B-Instruct-v0.1";
const GEMINI_DEFAULT_LLM_MODEL = "gemini-flash-latest";
const DEFAULT_TIMEOUT_MS = 30000;
const DEFAULT_MAX_TOKENS = 512;

function getProvider() {
  const explicit = (process.env.LLM_PROVIDER || "").trim().toLowerCase();
  if (explicit === "gemini" || explicit === "hf") return explicit;
  const gemKey = process.env.GEMINI_API_KEY;
  if (gemKey && gemKey.trim().length > 0) return "gemini";
  return "hf";
}

function getLLMConfig() {
  const provider = getProvider();
  if (provider === "gemini") {
    const model = (process.env.GEMINI_LLM_MODEL || GEMINI_DEFAULT_LLM_MODEL).trim();
    if (!model) throw new Error("GEMINI_LLM_MODEL is not configured");
    return { provider, model };
  }
  const model = (process.env.HF_LLM_MODEL || HF_DEFAULT_LLM_MODEL).trim();
  if (!model) throw new Error("HF_LLM_MODEL is not configured");
  return { provider, model };
}

function getApiKey() {
  const { provider } = getLLMConfig();
  if (provider === "gemini") {
    const key = process.env.GEMINI_API_KEY;
    if (!key || key.trim().length === 0) {
      throw new Error("GEMINI_API_KEY is not configured. Get a free key at https://aistudio.google.com/apikey");
    }
    return key.trim();
  }
  const key = process.env.HF_API_KEY;
  if (!key || key.trim().length === 0) throw new Error("HF_API_KEY is not configured");
  return key.trim();
}

async function delay(ms) {
  return new Promise((r) => setTimeout(r, ms));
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

function normalizePrompt(promptOrMessages) {
  if (typeof promptOrMessages === "string") return promptOrMessages;
  if (promptOrMessages && Array.isArray(promptOrMessages.messages)) {
    return promptOrMessages.messages.map((m) => `${m.role.toUpperCase()}: ${m.content}`).join("\n\n");
  }
  if (promptOrMessages && promptOrMessages.prompt) return promptOrMessages.prompt;
  return String(promptOrMessages);
}

function extractGeminiText(result) {
  if (!result) throw new Error("Empty generation response");
  if (typeof result.text === "string" && result.text.trim().length > 0) return result.text.trim();
  // Fallback: candidates shape
  const parts = result?.candidates?.[0]?.content?.parts;
  if (Array.isArray(parts)) {
    const text = parts.map((p) => (typeof p.text === "string" ? p.text : "")).join("").trim();
    if (text.length > 0) return text;
  }
  throw new Error("Empty generation response");
}

async function generateWithGemini(prompt, options = {}) {
  const { model } = getLLMConfig();
  const ai = getGeminiClient();
  const timeoutMs = options.timeoutMs || DEFAULT_TIMEOUT_MS;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const result = await ai.models.generateContent({
      model,
      contents: prompt,
      config: {
        maxOutputTokens: options.maxTokens || DEFAULT_MAX_TOKENS,
        temperature: options.temperature != null ? options.temperature : 0.2,
        abortSignal: controller.signal,
        httpOptions: { timeout: timeoutMs },
      },
    });
    return extractGeminiText(result);
  } catch (err) {
    if (err && err.name === "AbortError") throw new Error("LLM request timed out");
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
      await delay(2000);
      return generateWithGemini(prompt, { ...options, _retry: true });
    }
    if (msg.includes("GEMINI_API_KEY is not configured")) throw err;
    throw new Error(`Gemini LLM error: ${msg.slice(0, 400)}`);
  } finally {
    clearTimeout(timeout);
  }
}

async function generateWithHf(promptOrMessages, options = {}) {
  const { model } = getLLMConfig();
  const apiKey = getApiKey();
  const timeoutMs = options.timeoutMs || DEFAULT_TIMEOUT_MS;

  let InferenceClient;
  try {
    ({ InferenceClient } = require("@huggingface/inference"));
  } catch (_) {
    throw new Error("Missing @huggingface/inference package");
  }
  const client = new InferenceClient(apiKey);

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);

  // Build prompt handling
  let prompt;
  let messages;
  if (typeof promptOrMessages === "string") {
    prompt = promptOrMessages;
  } else if (promptOrMessages && Array.isArray(promptOrMessages.messages)) {
    messages = promptOrMessages.messages;
    // Build fallback prompt if needed
    prompt = messages.map((m) => `${m.role.toUpperCase()}: ${m.content}`).join("\n\n");
  } else if (promptOrMessages && promptOrMessages.prompt) {
    prompt = promptOrMessages.prompt;
  } else {
    prompt = String(promptOrMessages);
  }

  const isSinglePrompt = typeof prompt === "string" && prompt.length > 0;

  try {
    // Prefer chatCompletion when messages provided
    if (messages && messages.length > 0) {
      try {
        const result = await client.chatCompletion(
          {
            model,
            messages,
            provider: "auto",
            max_tokens: options.maxTokens || DEFAULT_MAX_TOKENS,
            temperature: options.temperature != null ? options.temperature : 0.2,
          },
          { signal: controller.signal },
        );
        const text = result?.choices?.[0]?.message?.content || result?.choices?.[0]?.message?.content === "" ? result.choices[0].message.content : null;
        if (typeof text === "string" && text.trim().length > 0) {
          return text.trim();
        }
        throw new Error("Empty chat completion response");
      } catch (chatErr) {
        // Fallback to textGeneration if chat not supported
        const msg = chatErr.message ? chatErr.message.toLowerCase() : "";
        if (msg.includes("429") || msg.includes("503") || msg.toLowerCase().includes("rate limit") || msg.toLowerCase().includes("loading")) {
          throw chatErr;
        }
        // else fallback to text generation
      }
    }

    // For single prompt, first try chatCompletion (many instruct models are conversational-only)
    if (isSinglePrompt) {
      try {
        const chatResult = await client.chatCompletion(
          {
            model,
            messages: [{ role: "user", content: prompt }],
            provider: "auto",
            max_tokens: options.maxTokens || DEFAULT_MAX_TOKENS,
            temperature: options.temperature != null ? options.temperature : 0.2,
          },
          { signal: controller.signal },
        );
        const text = chatResult?.choices?.[0]?.message?.content;
        if (typeof text === "string" && text.trim().length > 0) {
          return text.trim();
        }
      } catch (chatErr) {
        const msg = chatErr.message ? chatErr.message.toLowerCase() : "";
        if (msg.includes("429") || msg.includes("503") || msg.toLowerCase().includes("rate limit") || msg.toLowerCase().includes("loading")) {
          throw chatErr;
        }
        // else fall through to textGeneration
      }
    }

    if (!isSinglePrompt) throw new Error("Prompt is required for generation");

    const result = await client.textGeneration(
      {
        model,
        inputs: prompt,
        parameters: {
          max_new_tokens: options.maxTokens || DEFAULT_MAX_TOKENS,
          temperature: options.temperature != null ? options.temperature : 0.2,
          return_full_text: false,
        },
        provider: "auto",
      },
      { signal: controller.signal },
    );

    let generated = "";
    if (typeof result === "string") generated = result;
    else if (result && typeof result.generated_text === "string") generated = result.generated_text;
    else if (Array.isArray(result) && result[0] && typeof result[0].generated_text === "string") generated = result[0].generated_text;
    else throw new Error("Invalid generation response");

    generated = generated.trim();
    if (generated.length === 0) throw new Error("Empty generation response");
    return generated;
  } catch (err) {
    if (err && err.name === "AbortError") throw new Error("LLM request timed out");
    const msg = err && err.message ? err.message : String(err);
    const isTransient =
      msg.includes("429") ||
      msg.toLowerCase().includes("rate limit") ||
      msg.includes("503") ||
      msg.toLowerCase().includes("loading") ||
      msg.toLowerCase().includes("model is currently loading");
    if (isTransient && !options._retry) {
      await delay(msg.includes("503") || msg.toLowerCase().includes("loading") ? 4000 : 2000);
      return generateWithHf(promptOrMessages, { ...options, _retry: true });
    }
    if (msg.includes("HF_API_KEY") || msg.includes("HF_LLM_MODEL")) throw err;
    throw new Error(`Hugging Face LLM error: ${msg.slice(0, 400)}`);
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Generate answer from the configured LLM provider.
 * @param {string} prompt - full prompt with delimiters
 * @param {object} options - { systemPrompt, userPrompt } alternative
 * @returns {Promise<string>}
 */
async function generateAnswer(promptOrMessages, options = {}) {
  const { provider } = getLLMConfig();
  if (provider === "gemini") {
    return generateWithGemini(normalizePrompt(promptOrMessages), options);
  }
  return generateWithHf(promptOrMessages, options);
}

module.exports = { generateAnswer, getLLMConfig, getProvider };
