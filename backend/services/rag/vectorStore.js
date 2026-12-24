const mongoose = require("mongoose");
const PDF = require("../../models/PDF.js");
const PDFChunk = require("../../models/PDFChunk.js");

const DEFAULT_INDEX = "vector_index";
const DEFAULT_DIMENSIONS = 384;
const DEFAULT_TOP_K = 5;
const MAX_TOP_K = 20;
const NUM_CANDIDATES = 100;
const FALLBACK_CANDIDATE_LIMIT = 500;

function getVectorConfig() {
  const indexName = process.env.VECTOR_INDEX_NAME || DEFAULT_INDEX;
  const dimRaw = process.env.VECTOR_DIMENSIONS;
  const dimensions = dimRaw ? parseInt(dimRaw, 10) : DEFAULT_DIMENSIONS;
  const topKRaw = process.env.RAG_TOP_K;
  const topKDefault = topKRaw ? parseInt(topKRaw, 10) : DEFAULT_TOP_K;
  if (!Number.isFinite(dimensions) || dimensions <= 0) {
    throw new Error("Invalid VECTOR_DIMENSIONS");
  }
  return {
    indexName: indexName.trim(),
    dimensions,
    topKDefault: Number.isFinite(topKDefault) && topKDefault > 0 ? Math.min(topKDefault, MAX_TOP_K) : DEFAULT_TOP_K,
  };
}

function sanitizeFilters(filters) {
  if (!filters || typeof filters !== "object") return {};
  const out = {};
  if (typeof filters.subject === "string" && filters.subject.trim().length > 0) {
    out.subject = filters.subject.trim();
  }
  if (typeof filters.unit === "string" && filters.unit.trim().length > 0) {
    out.unit = filters.unit.trim();
  }
  if (filters.pdfId) {
    const idStr = String(filters.pdfId).trim();
    if (idStr) {
      if (mongoose.Types.ObjectId.isValid(idStr)) {
        out.pdfId = new mongoose.Types.ObjectId(idStr);
      } else {
        // Invalid pdfId format -> treat as no match; return impossible filter
        // We keep as string to cause zero results rather than throwing
        out.pdfId = null;
      }
    }
  }
  return out;
}

function validateQueryEmbedding(queryEmbedding, expectedDim) {
  if (!Array.isArray(queryEmbedding)) {
    throw new Error("queryEmbedding must be an array");
  }
  if (queryEmbedding.length !== expectedDim) {
    throw new Error(`Invalid query embedding dimension: expected ${expectedDim}, got ${queryEmbedding.length}`);
  }
  for (let i = 0; i < queryEmbedding.length; i++) {
    if (typeof queryEmbedding[i] !== "number" || !Number.isFinite(queryEmbedding[i])) {
      throw new Error("Invalid query embedding: contains non-finite number");
    }
  }
}

function cosineSimilarity(a, b) {
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

function isAtlasUnavailableError(err) {
  const msg = (err && err.message ? err.message : String(err)).toLowerCase();
  return (
    msg.includes("vectorsearch") ||
    msg.includes("vector_search") ||
    msg.includes("index not found") ||
    msg.includes("index-not-found") ||
    msg.includes("unsupported") ||
    msg.includes("unknown operation") ||
    msg.includes("needs index") ||
    msg.includes("atlas") ||
    msg.includes("search index") ||
    msg.includes("$vectorsearch") ||
    msg.includes("vector index not found") ||
    // Dimension mismatch (e.g. old 384-dim HF chunks vs new 768-dim
    // Gemini query vectors, or a misconfigured Atlas index) → fall back
    // to in-memory cosine over compatible chunks instead of crashing.
    msg.includes("dimension") ||
    msg.includes("vector dimension") ||
    msg.includes("query vector")
  );
}

async function hasVectorIndex() {
  try {
    const { indexName } = getVectorConfig();
    const indexes = await PDFChunk.collection.listSearchIndexes().toArray();
    return indexes.some((idx) => idx.name === indexName);
  } catch (_) {
    return false;
  }
}

/**
 * Primary Atlas Vector Search
 */
async function atlasSearch({ userUid, queryEmbedding, topK, filters }) {
  const { indexName } = getVectorConfig();
  const clean = sanitizeFilters(filters);

  // If pdfId was invalid format, return empty
  if (clean.pdfId === null) return [];

  const vectorFilter = {
    user_uid: { $eq: userUid },
  };
  if (clean.subject) vectorFilter.subject = { $eq: clean.subject };
  if (clean.unit) vectorFilter.unit = { $eq: clean.unit };
  if (clean.pdfId) vectorFilter.pdfId = { $eq: clean.pdfId };

  // Use larger limit to allow filtering ready status post-lookup
  const limit = Math.min(topK * 3, MAX_TOP_K * 2);

  const pipeline = [
    {
      $vectorSearch: {
        index: indexName,
        path: "embedding",
        queryVector: queryEmbedding,
        numCandidates: NUM_CANDIDATES,
        limit,
        filter: vectorFilter,
      },
    },
    {
      $project: {
        pdfId: 1,
        subject: 1,
        unit: 1,
        chunkIndex: 1,
        text: 1,
        page: 1,
        score: { $meta: "vectorSearchScore" },
      },
    },
    {
      $lookup: {
        from: "pdfs",
        localField: "pdfId",
        foreignField: "_id",
        as: "pdf",
      },
    },
    { $unwind: { path: "$pdf", preserveNullAndEmptyArrays: false } },
    { $match: { "pdf.status": "ready" } },
    { $limit: topK },
    {
      $project: {
        pdfId: 1,
        subject: 1,
        unit: 1,
        chunkIndex: 1,
        text: 1,
        page: 1,
        score: 1,
        originalname: "$pdf.originalname",
      },
    },
  ];

  console.log("Using Atlas Vector Search");
  const results = await PDFChunk.aggregate(pipeline);
  // Normalize to common format
  return results.map((r) => ({
    pdfId: r.pdfId,
    originalname: r.originalname,
    subject: r.subject,
    unit: r.unit,
    chunkIndex: r.chunkIndex,
    page: r.page ?? null,
    text: r.text,
    score: typeof r.score === "number" ? r.score : 0,
  }));
}

/**
 * Fallback cosine similarity
 */
async function fallbackSearch({ userUid, queryEmbedding, topK, filters }) {
  console.log("Atlas Vector Search unavailable, using cosine fallback");
  const clean = sanitizeFilters(filters);
  if (clean.pdfId === null) return [];

  const query = { user_uid: userUid };
  if (clean.subject) query.subject = clean.subject;
  if (clean.unit) query.unit = clean.unit;
  if (clean.pdfId) query.pdfId = clean.pdfId;

  // Fetch candidates (exclude embedding from initial? Need embedding for similarity, so include)
  const candidates = await PDFChunk.find(query)
    .select("pdfId subject unit chunkIndex text page embedding")
    .limit(FALLBACK_CANDIDATE_LIMIT)
    .lean();

  if (candidates.length === 0) return [];

  // Filter ready PDFs efficiently: fetch ready pdfIds for this user
  const pdfIds = [...new Set(candidates.map((c) => c.pdfId.toString()))];
  const readyPdfs = await PDF.find({
    _id: { $in: pdfIds },
    user_uid: userUid,
    status: "ready",
  })
    .select("_id originalname")
    .lean();
  const readyMap = new Map(readyPdfs.map((p) => [p._id.toString(), p.originalname]));
  // Filter candidates to ready only
  const readyCandidates = candidates.filter((c) => readyMap.has(c.pdfId.toString()));
  if (readyCandidates.length === 0) return [];

  // Compute cosine (skip chunks stored with a different embedding
  // dimension, e.g. old 384-dim HF vectors after switching to 768-dim
  // Gemini — those need re-upload, they must not crash search)
  const scored = [];
  let skippedStale = 0;
  for (const c of readyCandidates) {
    if (!Array.isArray(c.embedding) || c.embedding.length !== queryEmbedding.length) {
      skippedStale += 1;
      continue;
    }
    scored.push({
      pdfId: c.pdfId,
      originalname: readyMap.get(c.pdfId.toString()) || "unknown",
      subject: c.subject,
      unit: c.unit,
      chunkIndex: c.chunkIndex,
      page: c.page ?? null,
      text: c.text,
      score: cosineSimilarity(queryEmbedding, c.embedding),
    });
  }
  if (skippedStale > 0) {
    console.log(
      `Skipped ${skippedStale} chunk(s) with stale embedding dimension (re-upload those PDFs to re-index).`,
    );
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, topK);
}

/**
 * Main search entry point
 * @param {object} params
 * @param {string} params.userUid - authenticated user uid (req.user.uid)
 * @param {number[]} params.queryEmbedding - 384-dim vector
 * @param {number} [params.topK] - optional override, defaults to RAG_TOP_K
 * @param {object} [params.filters] - optional {subject, unit, pdfId}
 * @returns {Promise<Array<{pdfId, originalname, subject, unit, chunkIndex, page, text, score}>>}
 */
async function search({ userUid, queryEmbedding, topK, filters }) {
  if (typeof userUid !== "string" || userUid.trim().length === 0) {
    throw new Error("userUid is required");
  }
  const { dimensions, topKDefault } = getVectorConfig();
  validateQueryEmbedding(queryEmbedding, dimensions);

  let effectiveTopK = topK != null ? parseInt(topK, 10) : topKDefault;
  if (!Number.isFinite(effectiveTopK) || effectiveTopK <= 0) effectiveTopK = topKDefault;
  effectiveTopK = Math.min(Math.max(effectiveTopK, 1), MAX_TOP_K);

  const cleanFilters = sanitizeFilters(filters);

  // Prefer Atlas if index exists; otherwise fallback directly
  try {
    const hasIndex = await hasVectorIndex();
    if (!hasIndex) {
      throw new Error("Atlas vector index not found");
    }
    const atlasResults = await atlasSearch({
      userUid: userUid.trim(),
      queryEmbedding,
      topK: effectiveTopK,
      filters: cleanFilters,
    });
    // If Atlas returned results, use them; if empty but fallback would have data, still return Atlas (empty is valid for no match)
    // To avoid hiding data when index is misconfigured (empty but should have), check if we had candidates via fallback existence check
    // For current small project, trust Atlas; fallback only on error
    return atlasResults;
  } catch (err) {
    if (isAtlasUnavailableError(err)) {
      // Fallback
      try {
        return await fallbackSearch({
          userUid: userUid.trim(),
          queryEmbedding,
          topK: effectiveTopK,
          filters: cleanFilters,
        });
      } catch (fallbackErr) {
        console.error("Fallback search failed:", fallbackErr.message);
        throw fallbackErr;
      }
    }
    // Genuine programming error, rethrow
    console.error("Atlas search failed with non-fallback error:", err.message);
    throw err;
  }
}

module.exports = { search, cosineSimilarity, getVectorConfig, sanitizeFilters };
