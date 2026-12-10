const express = require("express");
const { produceKeepalivePing } = require("../config/kafka");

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

module.exports = router;
