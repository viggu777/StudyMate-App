const fs = require("fs").promises;
const path = require("path");

// pdf-parse v2 exports PDFParse from cjs bundle
const { PDFParse } = require("pdf-parse");

const MIN_MEANINGFUL_LENGTH = 20;

/**
 * Normalize whitespace while preserving paragraph boundaries.
 * - Convert CRLF to LF
 * - Collapse horizontal whitespace
 * - Collapse 3+ newlines to 2
 * - Trim
 */
function normalizeText(text) {
  if (!text) return "";
  let t = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  // Collapse spaces/tabs but keep newlines
  t = t.replace(/[ \t]+/g, " ");
  // Collapse 3+ newlines to double newline to keep paragraph separation
  t = t.replace(/\n{3,}/g, "\n\n");
  // Trim lines: remove trailing spaces before newline, leading spaces after
  t = t
    .split("\n")
    .map((line) => line.trim())
    .join("\n")
    // re-collapse double newlines that may have extra spaces
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  // Final: collapse single newlines followed by spaces? Keep as is
  return t;
}

/**
 * Parse PDF from file path or Buffer.
 * @param {string|Buffer} input - file path or Buffer/Uint8Array
 * @returns {Promise<{text: string, pageCount: number}>}
 * @throws {Error} controlled error without exposing paths/secrets
 */
async function parsePdf(input) {
  let buffer;
  if (Buffer.isBuffer(input)) {
    buffer = input;
  } else if (input instanceof Uint8Array) {
    buffer = Buffer.from(input);
  } else if (typeof input === "string") {
    // treat as file path
    try {
      // Prevent leaking absolute path in error; validate basic checks
      if (!input || input.trim().length === 0) {
        throw new Error("Invalid PDF input");
      }
      buffer = await fs.readFile(input);
    } catch (err) {
      // Distinguish file-not-found vs generic read error without leaking path
      if (err.code === "ENOENT") {
        throw new Error("PDF file not found");
      }
      // If already a meaningful error from above, rethrow, else generic
      if (err.message === "Invalid PDF input" || err.message === "PDF file not found") {
        throw err;
      }
      throw new Error("Failed to read PDF file");
    }
  } else {
    throw new Error("Invalid PDF input: expected file path or Buffer");
  }

  if (!buffer || buffer.length === 0) {
    throw new Error("Invalid PDF: empty file");
  }

  let parser;
  try {
    parser = new PDFParse({ data: buffer });
    const result = await parser.getText();
    // result: { text, total, pages }
    const rawText = result.text || "";
    const pageCount = typeof result.total === "number" ? result.total : 0;

    const normalized = normalizeText(rawText);

    // Check meaningful content: overall length + alphabetic content + marker-stripped length
    const meaningful = normalized.replace(/\s+/g, "");
    // Strip common scanned page markers like "-- 1 of 5 --" to avoid false positives
    const withoutMarkers = normalized.replace(/--\s*\d+\s*of\s*\d+\s*--/gi, "").replace(/\s+/g, "");
    const alphabetic = normalized.replace(/[^A-Za-z]/g, "");
    if (
      normalized.length < MIN_MEANINGFUL_LENGTH ||
      meaningful.length < MIN_MEANINGFUL_LENGTH ||
      withoutMarkers.length < MIN_MEANINGFUL_LENGTH ||
      alphabetic.length < MIN_MEANINGFUL_LENGTH
    ) {
      // Distinguish: parsing succeeded but no meaningful text (scanned PDF)
      const err = new Error("PDF contains no extractable text");
      err.code = "NO_TEXT";
      err.pageCount = pageCount;
      throw err;
    }

    return {
      text: normalized,
      pageCount,
    };
  } catch (err) {
    // Already a controlled NO_TEXT error, rethrow
    if (err.code === "NO_TEXT") {
      throw err;
    }
    // Known pdf-parse errors: avoid leaking internal details/paths
    const msg = err && err.message ? err.message : "";
    // Password protected or invalid PDF - give generic but distinguishable message
    if (msg.toLowerCase().includes("password")) {
      throw new Error("PDF is password protected");
    }
    if (msg.toLowerCase().includes("invalid") && msg.toLowerCase().includes("pdf")) {
      throw new Error("Invalid PDF file");
    }
    // Generic parse failure
    throw new Error("Failed to parse PDF");
  } finally {
    if (parser) {
      try {
        await parser.destroy();
      } catch (_) {
        // ignore destroy errors
      }
    }
  }
}

module.exports = { parsePdf, normalizeText, MIN_MEANINGFUL_LENGTH };
