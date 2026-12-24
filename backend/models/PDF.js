const mongoose = require("mongoose");

const PDFSchema = new mongoose.Schema(
  {
    user_uid: {
      type: String,
      required: true,
    },
    filename: {
      type: String,
      required: true,
    },
    filepath: {
      type: String,
      required: true,
    },
    originalname: {
      type: String,
      required: true,
    },
    filesize: {
      type: Number,
      required: true,
    },
    subject: {
      type: String,
      default: "General",
    },
    unit: {
      type: String,
      default: "Uncategorized",
    },
    status: {
      type: String,
      enum: ["pending", "processing", "ready", "failed"],
      default: "pending",
      index: true,
    },
    pageCount: {
      type: Number,
      default: 0,
    },
    extractedTextLength: {
      type: Number,
      default: 0,
    },
    embeddingModel: {
      type: String,
      default: "sentence-transformers/all-MiniLM-L6-v2",
    },
  },
  {
    timestamps: true,
  },
);

module.exports = mongoose.model("PDF", PDFSchema);
