const mongoose = require("mongoose");

const hallucinationReportSchema = new mongoose.Schema(
  {
    isDemo: {
      type: Boolean,
      default: false,
      index: true,
    },
    conversationId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Conversation",
      required: true,
      index: true,
    },
    messageId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Message",
      required: true,
      index: true,
    },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      required: true,
      index: true,
    },
    userName: { type: String, default: "" },
    userEmail: { type: String, default: "" },
    description: {
      type: String,
      required: true,
      trim: true,
      minlength: 10,
      maxlength: 2000,
    },
    question: { type: String, default: "" },
    answer: { type: String, default: "" },
    citations: { type: Array, default: [] },
    status: {
      type: String,
      enum: ["open", "reviewed", "dismissed"],
      default: "open",
      index: true,
    },
    adminNote: { type: String, trim: true, default: "" },
    reviewedBy: { type: String, default: "" },
    reviewedAt: { type: Date, default: null },
  },
  {
    timestamps: true,
  }
);

hallucinationReportSchema.index({ messageId: 1, userId: 1 }, { unique: true });

const HallucinationReport = mongoose.model("HallucinationReport", hallucinationReportSchema);

module.exports = HallucinationReport;
