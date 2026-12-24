const express = require("express");
const router = express.Router();
const multer = require("multer");
const path = require("path");
const fs = require("fs");
const PDF = require("../models/PDF.js");
const PDFChunk = require("../models/PDFChunk.js");
const { protect } = require("../middleware/authMiddleware.js");
const { parsePdf } = require("../services/rag/pdfParser.js");
const { chunkText } = require("../services/rag/chunker.js");
const { embedTexts, getEmbeddingConfig } = require("../services/rag/embeddings.js");

// Create uploads directory if it doesn't exist
const uploadsDir = path.join(__dirname, "../uploads");
if (!fs.existsSync(uploadsDir)) {
  fs.mkdirSync(uploadsDir, { recursive: true });
}

// Configure multer for PDF uploads
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, uploadsDir);
  },
  filename: (req, file, cb) => {
    const timestamp = Date.now();
    const filename = `${timestamp}-${file.originalname}`;
    cb(null, filename);
  },
});

// File filter - allow common study file types (PDFs get RAG-indexed,
// other types are stored + listed but skipped for RAG).
// Matches the "Supported File Types" table in docs.
const ALLOWED_EXTENSIONS = new Set([
  "pdf",
  "doc",
  "docx",
  "txt",
  "jpg",
  "jpeg",
  "png",
  "gif",
  "webp",
  "xls",
  "xlsx",
  "csv",
  "ppt",
  "pptx",
  "zip",
  "rar",
  "7z",
]);

const isPdfFile = (originalname, mimetype) =>
  mimetype === "application/pdf" ||
  (originalname && originalname.toLowerCase().endsWith(".pdf"));

const fileFilter = (req, file, cb) => {
  const ext = (file.originalname.split(".").pop() || "").toLowerCase();
  if (ALLOWED_EXTENSIONS.has(ext)) {
    cb(null, true);
  } else {
    cb(
      new Error(
        `File type .${ext || "?"} not supported. Allowed: PDF, DOC(X), TXT, images, sheets, slides, archives.`,
      ),
      false,
    );
  }
};

const upload = multer({
  storage,
  fileFilter,
  limits: {
    fileSize: 10 * 1024 * 1024, // 10MB limit
  },
});

// Apply auth middleware to all PDF routes
router.use(protect);

// --- API Endpoints for PDFs ---

// GET /api/pdfs - Get all PDFs for logged-in user
router.get("/", async (req, res) => {
  try {
    const pdfs = await PDF.find({ user_uid: req.user.uid }).sort({
      createdAt: -1,
    });
    res.json(pdfs);
  } catch (error) {
    console.error("Error fetching PDFs:", error);
    res.status(500).json({ message: "Server Error" });
  }
});

// POST /api/pdfs - Upload new PDF
router.post("/", (req, res, next) => {
  upload.single("pdf")(req, res, async (err) => {
    if (err) {
      if (err.message && err.message.startsWith("File type")) {
        return res.status(400).json({ message: err.message });
      }
      if (err.code === "LIMIT_FILE_SIZE") {
        return res.status(400).json({ message: "File too large. Max 10MB allowed." });
      }
      return res.status(400).json({ message: err.message || "Error uploading file" });
    }

    try {
      if (!req.file) {
        return res.status(400).json({ message: "No file provided" });
      }

      const { subject = "General", unit = "Uncategorized" } = req.body;
      // Record the active embedding model so stale-dimension chunks can be
      // identified after a provider switch (see vectorStore.js).
      let embeddingModel = "sentence-transformers/all-MiniLM-L6-v2";
      try {
        embeddingModel = getEmbeddingConfig().model;
      } catch (_) {}
      const cleanSubject = String(subject || "General").trim() || "General";
      const cleanUnit = String(unit || "Uncategorized").trim() || "Uncategorized";

      const newPDF = await PDF.create({
        user_uid: req.user.uid,
        filename: req.file.filename,
        filepath: `/uploads/${req.file.filename}`,
        originalname: req.file.originalname,
        filesize: req.file.size,
        subject: cleanSubject,
        unit: cleanUnit,
        status: "processing",
        pageCount: 0,
        extractedTextLength: 0,
        embeddingModel,
      });

      // Non-PDF files: store + mark ready immediately (no RAG indexing).
      // Only PDFs go through parse/chunk/embed.
      if (!isPdfFile(req.file.originalname, req.file.mimetype)) {
        const readyDoc = await PDF.findByIdAndUpdate(
          newPDF._id,
          { status: "ready", pageCount: 0, extractedTextLength: 0 },
          { new: true },
        );
        return res.status(201).json(readyDoc);
      }

      // Synchronous RAG indexing pipeline (PDFs only)
      try {
        const filePath = path.join(uploadsDir, req.file.filename);
        const { text, pageCount } = await parsePdf(filePath);

        const chunks = chunkText(text);

        if (!chunks || chunks.length === 0) {
          throw new Error("No chunks created from PDF");
        }

        const texts = chunks.map((c) => c.text);
        const embeddings = await embedTexts(texts);

        if (!Array.isArray(embeddings) || embeddings.length !== chunks.length) {
          throw new Error("Embedding count mismatch");
        }

        const chunkDocs = chunks.map((c, i) => ({
          user_uid: req.user.uid,
          pdfId: newPDF._id,
          subject: newPDF.subject,
          unit: newPDF.unit,
          chunkIndex: c.index,
          text: c.text,
          embedding: embeddings[i],
          page: c.page,
          tokenEstimate: Math.ceil(c.text.length / 4),
        }));

        // Insert chunks (ordered)
        if (chunkDocs.length > 0) {
          await PDFChunk.insertMany(chunkDocs, { ordered: true });
        }

        const updatedPDF = await PDF.findByIdAndUpdate(
          newPDF._id,
          {
            status: "ready",
            pageCount,
            extractedTextLength: text.length,
            embeddingModel,
          },
          { new: true },
        );

        return res.status(201).json(updatedPDF);
      } catch (ragError) {
        // Cleanup partial chunks
        try {
          await PDFChunk.deleteMany({ pdfId: newPDF._id, user_uid: req.user.uid });
        } catch (cleanupErr) {
          console.error("Error cleaning up chunks after failure:", cleanupErr.message);
        }

        const pageCount = ragError.pageCount || 0;
        const failedPDF = await PDF.findByIdAndUpdate(
          newPDF._id,
          {
            status: "failed",
            pageCount,
            extractedTextLength: 0,
            embeddingModel,
          },
          { new: true },
        );

        console.error("RAG indexing failed for PDF", newPDF._id.toString(), ":", ragError.message);

        // Do not silently report success; return failed status but keep file
        return res.status(201).json(failedPDF);
      }
    } catch (error) {
      console.error("Error uploading PDF:", error);
      // If file was saved but DB failed, try to remove file to avoid orphan
      if (req.file) {
        const filePath = path.join(uploadsDir, req.file.filename);
        if (fs.existsSync(filePath)) {
          try {
            fs.unlinkSync(filePath);
          } catch (_) {}
        }
      }
      res.status(400).json({ message: "Error uploading PDF" });
    }
  });
});

// GET /api/pdfs/:id/download - Download a file (authenticated, owner only)
// Replaces the previously public /uploads static serving.
router.get("/:id/download", async (req, res) => {
  try {
    const pdf = await PDF.findById(req.params.id);

    if (!pdf) {
      return res.status(404).json({ message: "File not found" });
    }

    // Security check: only the owner may download
    if (pdf.user_uid !== req.user.uid) {
      return res.status(403).json({ message: "User not authorized" });
    }

    // Guard against path traversal via a tampered filename in the DB
    const safeFilename = path.basename(pdf.filename || "");
    const filePath = path.join(uploadsDir, safeFilename);
    if (
      !safeFilename ||
      !filePath.startsWith(uploadsDir) ||
      !fs.existsSync(filePath)
    ) {
      return res.status(404).json({ message: "File not found on server" });
    }

    return res.download(filePath, pdf.originalname || safeFilename);
  } catch (error) {
    if (error.name === "CastError") {
      return res.status(404).json({ message: "File not found" });
    }
    console.error("Error downloading file:", error);
    return res.status(500).json({ message: "Server Error" });
  }
});

// DELETE /api/pdfs/:id - Delete a PDF
router.delete("/:id", async (req, res) => {
  try {
    const pdf = await PDF.findById(req.params.id);

    if (!pdf) {
      return res.status(404).json({ message: "PDF not found" });
    }

    // Security check: Make sure user owns this PDF
    if (pdf.user_uid !== req.user.uid) {
      return res.status(401).json({ message: "User not authorized" });
    }

    // Delete associated chunks first (user-isolated)
    try {
      await PDFChunk.deleteMany({ pdfId: pdf._id, user_uid: req.user.uid });
    } catch (chunkErr) {
      console.error("Error deleting chunks for PDF", pdf._id.toString(), ":", chunkErr.message);
    }

    // Delete file from disk
    const filePath = path.join(__dirname, "../uploads", pdf.filename);
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }

    // Delete from database
    await pdf.deleteOne();

    res.json({ message: "PDF deleted" });
  } catch (error) {
    console.error("Error deleting PDF:", error);
    res.status(500).json({ message: "Server Error" });
  }
});

module.exports = router;
