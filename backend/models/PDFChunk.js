const mongoose = require("mongoose");

const PDFChunkSchema = new mongoose.Schema(
  {
    user_uid: {
      type: String,
      required: true,
      index: true,
    },
    pdfId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "PDF",
      required: true,
      index: true,
    },
    subject: {
      type: String,
      default: "General",
      index: true,
    },
    unit: {
      type: String,
      default: "Uncategorized",
      index: true,
    },
    chunkIndex: {
      type: Number,
      required: true,
    },
    text: {
      type: String,
      required: true,
    },
    embedding: {
      type: [Number],
      required: true,
    },
    page: {
      type: Number,
      default: null,
    },
    tokenEstimate: {
      type: Number,
      default: 0,
    },
  },
  {
    timestamps: { createdAt: true, updatedAt: false },
  },
);

// Unique compound index: one chunkIndex per pdf per user
PDFChunkSchema.index({ user_uid: 1, pdfId: 1, chunkIndex: 1 }, { unique: true });

// Helper indexes for filtered retrieval (user + subject/unit)
PDFChunkSchema.index({ user_uid: 1, subject: 1 });
PDFChunkSchema.index({ user_uid: 1, unit: 1 });

module.exports = mongoose.model("PDFChunk", PDFChunkSchema);
