const mongoose = require("mongoose");

/**
 * Per-IP rate-limit counters (shared across Vercel serverless instances).
 * TTL index auto-deletes expired windows.
 */
const rateLimitHitSchema = new mongoose.Schema(
  {
    _id: { type: String }, // `${ip}:${windowStartMs}`
    count: { type: Number, default: 0 },
    expiresAt: { type: Date, required: true },
  },
  { versionKey: false }
);

rateLimitHitSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

module.exports =
  mongoose.models.RateLimitHit || mongoose.model("RateLimitHit", rateLimitHitSchema);
