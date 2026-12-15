const express = require("express");
const { produceKeepalivePing } = require("../config/kafka");
const { connectDB } = require("../config/db");
const { seedDemoData } = require("../services/demoSeed");
const { resetWeeklyKnowledgeBase } = require("../services/weeklyKnowledgeReset");

const router = express.Router();

function assertCronAuth(req, res) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return true;
  const auth = req.headers.authorization || "";
  if (auth === `Bearer ${secret}`) return true;
  res.status(401).json({ error: "Unauthorized cron request" });
  return false;
}

/**
 * Vercel Cron → GET /cron/kafka-keepalive (2×/day)
 * Wakes Aiven Kafka with a harmless ping on topic kafka.keepalive.
 * Does not touch Mongo, Pinecone, docs.uploaded, or the RAG worker.
 */
router.get("/kafka-keepalive", async (req, res) => {
  if (!assertCronAuth(req, res)) return;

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
  if (!assertCronAuth(req, res)) return;

  if (process.env.DEMO_SEED_ENABLED !== "true") {
    console.warn(
      "[cron/seed-demo-data] skipped — set DEMO_SEED_ENABLED=true in Vercel env (got %j)",
      process.env.DEMO_SEED_ENABLED ?? null
    );
    return res.json({
      ok: true,
      skipped: "DEMO_SEED_ENABLED is not 'true'",
      hint: "Add DEMO_SEED_ENABLED=true in the Vercel project Environment Variables, then redeploy.",
    });
  }

  try {
    await connectDB();
    const result = await seedDemoData({ force: req.query.force === "1" });
    if (result.skipped) {
      console.log("[cron/seed-demo-data] skipped:", result.skipped);
    } else {
      console.log("[cron/seed-demo-data] seeded:", JSON.stringify(result.seeded || result));
    }
    res.json({ ok: true, at: new Date().toISOString(), ...result });
  } catch (err) {
    console.error("Demo seed failed:", err.message);
    res.status(500).json({ error: err.message });
  }
});

/**
 * Vercel Cron → GET /cron/weekly-knowledge-reset (Sunday 00:00 UTC)
 * Clears Pinecone + Cloudinary folder, then re-indexes
 * assets/Customer_Support_AI_Agent_Playbook.docx into tenant "default".
 */
router.get("/weekly-knowledge-reset", async (req, res) => {
  if (!assertCronAuth(req, res)) return;

  try {
    console.log("[cron/weekly-knowledge-reset] starting wipe + playbook seed...");
    const result = await resetWeeklyKnowledgeBase({ tenantId: "default" });
    console.log("[cron/weekly-knowledge-reset] done:", JSON.stringify(result.seeded));
    res.json({ ok: true, at: new Date().toISOString(), ...result });
  } catch (err) {
    console.error("Weekly knowledge reset failed:", err.message);
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
