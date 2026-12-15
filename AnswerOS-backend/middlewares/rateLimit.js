const { rateLimit, ipKeyGenerator } = require("express-rate-limit");
const RateLimitHit = require("../models/RateLimitHit");

const WINDOW_MS = Number(process.env.RATE_LIMIT_WINDOW_MS) || 60 * 60 * 1000; // 1 hour
const MAX_REQUESTS = Number(process.env.RATE_LIMIT_MAX) || 10; // 10 req / IP / hour

/**
 * Mongo-backed store so the limit holds across Vercel cold starts / instances.
 * Fixed windows of WINDOW_MS keyed by client IP.
 */
class MongoRateLimitStore {
  constructor(windowMs, prefix) {
    this.windowMs = windowMs;
    this.prefix = prefix || "rl:";
  }

  init(options) {
    if (options?.windowMs) this.windowMs = options.windowMs;
  }

  #ids(key) {
    const windowStart = Math.floor(Date.now() / this.windowMs) * this.windowMs;
    const id = `${this.prefix}${key}:${windowStart}`;
    const resetTime = new Date(windowStart + this.windowMs);
    const expiresAt = new Date(windowStart + this.windowMs + 5 * 60 * 1000); // TTL buffer
    return { id, resetTime, expiresAt };
  }

  async increment(key) {
    const { id, resetTime, expiresAt } = this.#ids(key);
    const doc = await RateLimitHit.findOneAndUpdate(
      { _id: id },
      { $inc: { count: 1 }, $setOnInsert: { expiresAt } },
      { upsert: true, returnDocument: "after" }
    );
    return { totalHits: doc.count, resetTime };
  }

  async decrement(key) {
    const { id } = this.#ids(key);
    await RateLimitHit.updateOne({ _id: id, count: { $gt: 0 } }, { $inc: { count: -1 } });
  }

  async resetKey(key) {
    const { id } = this.#ids(key);
    await RateLimitHit.deleteOne({ _id: id });
  }
}

function buildLimiter(prefix, label) {
  return rateLimit({
    windowMs: WINDOW_MS,
    limit: MAX_REQUESTS,
    standardHeaders: true,
    legacyHeaders: false,
    store: new MongoRateLimitStore(WINDOW_MS, prefix),
    keyGenerator: (req) => ipKeyGenerator(req.ip || req.socket?.remoteAddress || "unknown"),
    skip: (req) => req.method === "OPTIONS",
    handler: (req, res) => {
      const reset = req.rateLimit?.resetTime;
      const retryAfterSec = reset
        ? Math.max(1, Math.ceil((new Date(reset).getTime() - Date.now()) / 1000))
        : Math.ceil(WINDOW_MS / 1000);
      res.setHeader("Retry-After", String(retryAfterSec));
      res.status(429).json({
        error: `Too many ${label} requests. Limit is ${MAX_REQUESTS} per hour per IP.`,
        limit: MAX_REQUESTS,
        windowMs: WINDOW_MS,
        retryAfterSeconds: retryAfterSec,
      });
    },
  });
}

// Only expensive / abuse-prone routes — not dashboard analytics or auth
const chatRateLimiter = buildLimiter("rl:chat:", "chat");
const uploadRateLimiter = buildLimiter("rl:upload:", "document upload");

module.exports = {
  chatRateLimiter,
  uploadRateLimiter,
  RATE_LIMIT_WINDOW_MS: WINDOW_MS,
  RATE_LIMIT_MAX: MAX_REQUESTS,
};
