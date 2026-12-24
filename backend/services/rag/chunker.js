function getChunkConfig() {
  const rawSize = process.env.RAG_CHUNK_SIZE;
  const rawOverlap = process.env.RAG_CHUNK_OVERLAP;

  const chunkSize = rawSize ? parseInt(rawSize, 10) : 800;
  const chunkOverlap = rawOverlap ? parseInt(rawOverlap, 10) : 100;

  if (!Number.isFinite(chunkSize) || chunkSize <= 0) {
    throw new Error("Invalid RAG_CHUNK_SIZE: must be a positive number");
  }
  if (!Number.isFinite(chunkOverlap) || chunkOverlap < 0) {
    throw new Error("Invalid RAG_CHUNK_OVERLAP: must be >= 0");
  }
  if (chunkOverlap >= chunkSize) {
    throw new Error("Invalid RAG_CHUNK_OVERLAP: must be smaller than RAG_CHUNK_SIZE");
  }

  return { chunkSize, chunkOverlap };
}

function normalizeForChunking(text) {
  if (!text) return "";
  let t = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  t = t.replace(/[ \t]+/g, " ");
  t = t.replace(/\n{3,}/g, "\n\n");
  t = t
    .split("\n")
    .map((l) => l.trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return t;
}

/**
 * Find best split point near `end` to avoid cutting words/sentences.
 * Search window: end - 200 to end
 */
function findBoundary(text, start, end) {
  if (end >= text.length) return end;

  const windowStart = Math.max(start + 100, end - 200);
  const slice = text.slice(windowStart, end);

  // Prefer paragraph break
  let idx = slice.lastIndexOf("\n\n");
  if (idx !== -1) return windowStart + idx + 2;

  idx = slice.lastIndexOf("\n");
  if (idx !== -1) return windowStart + idx + 1;

  // Prefer sentence boundary ". "
  idx = slice.lastIndexOf(". ");
  if (idx !== -1) return windowStart + idx + 2;

  // Prefer space
  idx = slice.lastIndexOf(" ");
  if (idx !== -1) return windowStart + idx + 1;

  // Fallback to hard cut
  return end;
}

/**
 * Chunk text into overlapping pieces.
 * @param {string} inputText
 * @param {object} options - optional override {chunkSize, chunkOverlap}
 * @returns {Array<{index:number, text:string, page:null}>}
 */
function chunkText(inputText, options = {}) {
  let chunkSize, chunkOverlap;

  if (options.chunkSize || options.chunkOverlap) {
    chunkSize = options.chunkSize;
    chunkOverlap = options.chunkOverlap;
    if (!Number.isFinite(chunkSize) || chunkSize <= 0) {
      throw new Error("Invalid chunkSize: must be positive");
    }
    if (!Number.isFinite(chunkOverlap) || chunkOverlap < 0) {
      throw new Error("Invalid chunkOverlap: must be >= 0");
    }
    if (chunkOverlap >= chunkSize) {
      throw new Error("Invalid chunkOverlap: must be smaller than chunkSize");
    }
  } else {
    const cfg = getChunkConfig();
    chunkSize = cfg.chunkSize;
    chunkOverlap = cfg.chunkOverlap;
  }

  if (typeof inputText !== "string") {
    throw new Error("chunkText expects a string");
  }

  const text = normalizeForChunking(inputText);

  if (!text || text.trim().length === 0) {
    return [];
  }

  if (text.length <= chunkSize) {
    return [{ index: 0, text, page: null }];
  }

  const chunks = [];
  let start = 0;
  let index = 0;
  let prevStart = -1;

  while (start < text.length) {
    // Safety: prevent infinite loop
    if (start === prevStart) {
      break;
    }
    prevStart = start;

    let end = Math.min(start + chunkSize, text.length);
    if (end < text.length) {
      end = findBoundary(text, start, end);
      // Ensure at least 50% progress even if boundary too early
      if (end <= start + chunkSize * 0.5) {
        end = Math.min(start + chunkSize, text.length);
      }
    }

    let chunkStr = text.slice(start, end).trim();

    // Avoid empty chunks due to trimming
    if (chunkStr.length === 0) {
      start = end - chunkOverlap;
      if (start <= prevStart) start = prevStart + chunkSize - chunkOverlap;
      if (start >= text.length) break;
      continue;
    }

    chunks.push({ index, text: chunkStr, page: null });
    index += 1;

    if (end >= text.length) break;

    const nextStart = end - chunkOverlap;
    // Ensure forward progress
    if (nextStart <= start) {
      start = start + chunkSize - chunkOverlap;
    } else {
      start = nextStart;
    }

    // Guard against negative start
    if (start < 0) start = 0;
  }

  return chunks;
}

module.exports = { chunkText, getChunkConfig, normalizeForChunking };
