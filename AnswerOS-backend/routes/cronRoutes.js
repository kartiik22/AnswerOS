const express = require("express");
const { produceKeepalivePing } = require("../config/kafka");
const { connectDB } = require("../config/db");
const { seedDemoData } = require("../services/demoSeed");

const router = express.Router();

/**
 * Vercel Cron → GET /cron/kafka-keepalive (2×/day)
 * Wakes Aiven Kafka with a harmless ping on topic kafka.keepalive.
 * Does not touch Mongo, Pinecone, docs.uploaded, or the RAG worker.
 */
router.get("/kafka-keepalive", async (req, res) => {
  const secret = process.env.CRON_SECRET;
  if (secret) {
    const auth = req.headers.authorization || "";
    if (auth !== `Bearer ${secret}`) {
      return res.status(401).json({ error: "Unauthorized cron request" });
    }
  }

  if (!process.env.KAFKA_BROKERS) {
    return res.status(503).json({ error: "KAFKA_BROKERS not configured" });
  }

  try {
    const result = await produceKeepalivePing();
    res.json({
      ok: true,
      message: "Kafka keepalive ping sent",
      topic: result.topic,
      key: result.key,
      at: new Date().toISOString(),
    });
  } catch (err) {
    console.error("Kafka keepalive failed:", err.message);
    res.status(500).json({ error: err.message });
  }
});

/**
 * Vercel Cron → GET /cron/seed-demo-data (every 3 days)
 * Adds a few sample conversations with star ratings and hallucination reports
 * so the admin dashboard always has data. Rows are tagged isDemo and pruned after 45 days.
 * Opt-in: does nothing unless DEMO_SEED_ENABLED=true. Add ?force=1 to bypass the 20h guard.
 */
router.get("/seed-demo-data", async (req, res) => {
  const secret = process.env.CRON_SECRET;
  if (secret) {
    const auth = req.headers.authorization || "";
    if (auth !== `Bearer ${secret}`) {
      return res.status(401).json({ error: "Unauthorized cron request" });
    }
  }

  if (process.env.DEMO_SEED_ENABLED !== "true") {
    return res.json({ ok: true, skipped: "DEMO_SEED_ENABLED is not 'true'" });
  }

  try {
    await connectDB();
    const result = await seedDemoData({ force: req.query.force === "1" });
    res.json({ ok: true, at: new Date().toISOString(), ...result });
  } catch (err) {
    console.error("Demo seed failed:", err.message);
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
